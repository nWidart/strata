//! A lossless XML document: every byte of the file lives in exactly one span of an arena, so
//! saving an unmodified document concatenates the spans back into the same bytes.
//!
//! - [`lexer`] splits the bytes into tokens (tags with attribute spans, text, comments, ...).
//! - [`tree`] builds the arena ([`Document`]) and reads it: names, attributes, decoded text.
//! - [`write`] saves the document and edits it through six reversible primitives.
//!
//! This is not a general XML parser. It reads what Archi (EMF) writes and what a person might
//! hand-edit into it: UTF-8, the five predefined entities and character references, comments,
//! processing instructions and CDATA. A DOCTYPE is refused, as Archi refuses it.

pub mod lexer;
pub mod tree;
pub mod write;

use std::borrow::Cow;
use std::fmt;

pub use tree::{Attr, Document, NodeId, NodeKind};
pub use write::{Edit, EditError};

/// A byte range in the document's address space: the source bytes, then the added buffer
/// (offsets at or past the source length point into the added buffer).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Span {
    pub start: u32,
    pub len: u32,
}

impl Span {
    pub fn new(start: usize, end: usize) -> Span {
        Span {
            start: start as u32,
            len: (end - start) as u32,
        }
    }

    pub fn end(self) -> u32 {
        self.start + self.len
    }

    pub fn is_empty(self) -> bool {
        self.len == 0
    }
}

/// Why a document could not be read: a message and where, as a byte offset and a 1-based line
/// and column (the column counts characters).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError {
    pub message: String,
    pub offset: usize,
    pub line: usize,
    pub column: usize,
}

impl ParseError {
    pub(crate) fn at(src: &[u8], offset: usize, message: impl Into<String>) -> ParseError {
        let offset = offset.min(src.len());
        let before = &src[..offset];
        let line_start = before
            .iter()
            .rposition(|&b| b == b'\n')
            .map_or(0, |i| i + 1);
        let line = before.iter().filter(|&&b| b == b'\n').count() + 1;
        // Count characters, not bytes: UTF-8 continuation bytes do not start a character.
        let column = before[line_start..]
            .iter()
            .filter(|&&b| b & 0xC0 != 0x80)
            .count()
            + 1;
        ParseError {
            message: message.into(),
            offset,
            line,
            column,
        }
    }
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "line {}, column {}: {}",
            self.line, self.column, self.message
        )
    }
}

impl std::error::Error for ParseError {}

/// Decodes entity and character references in raw text that the lexer has already checked.
/// Attribute values are also normalised as XML requires: a literal tab, newline or carriage
/// return (or CR LF) reads as one space. In text, CR LF and a lone CR read as LF.
pub fn decode(raw: &str, attribute: bool) -> Cow<'_, str> {
    if !raw
        .bytes()
        .any(|b| b == b'&' || b == b'\r' || (attribute && (b == b'\n' || b == b'\t')))
    {
        return Cow::Borrowed(raw);
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(i) = rest.find(['&', '\r', '\n', '\t']) {
        out.push_str(&rest[..i]);
        let c = rest.as_bytes()[i];
        rest = &rest[i + 1..];
        match c {
            b'&' => {
                let end = rest.find(';').unwrap_or(rest.len());
                let name = &rest[..end];
                rest = rest.get(end + 1..).unwrap_or("");
                match entity(name) {
                    Some(ch) => out.push(ch),
                    None => {
                        out.push('&');
                        out.push_str(name);
                        out.push(';');
                    }
                }
            }
            b'\r' => {
                rest = rest.strip_prefix('\n').unwrap_or(rest);
                out.push(if attribute { ' ' } else { '\n' });
            }
            b'\n' | b'\t' if attribute => out.push(' '),
            other => out.push(other as char),
        }
    }
    out.push_str(rest);
    Cow::Owned(out)
}

/// The character an entity or character reference (`amp`, `#38`, `#x26`) stands for.
pub(crate) fn entity(name: &str) -> Option<char> {
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        _ => {
            let num = name.strip_prefix('#')?;
            let code = match num.strip_prefix('x') {
                Some(hex) if !hex.is_empty() && hex.len() <= 8 => u32::from_str_radix(hex, 16),
                Some(_) => return None,
                None if !num.is_empty() && num.len() <= 10 => num.parse::<u32>(),
                None => return None,
            };
            char::from_u32(code.ok()?).filter(|&c| is_xml_char(c))
        }
    }
}

fn is_xml_char(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\r' | '\u{20}'..='\u{D7FF}' | '\u{E000}'..='\u{FFFD}' | '\u{10000}'..)
}

/// Escapes an attribute value as EMF writes it (`XMLSaveImpl.Escape.convert`): `&`, `<` and the
/// quote become entities, and so do tab, newline and carriage return, which an XML parser would
/// otherwise read back as spaces. `>` stays literal, as EMF leaves it. EMF always writes double
/// quotes; a single-quoted value (hand-edited) escapes `'` instead.
pub fn escape_attr(value: &str, quote: u8) -> Cow<'_, str> {
    escape(value, |c, _| match c {
        '&' => Some("&amp;"),
        '<' => Some("&lt;"),
        '"' if quote == b'"' => Some("&quot;"),
        '\'' if quote == b'\'' => Some("&apos;"),
        '\n' => Some("&#xA;"),
        '\r' => Some("&#xD;"),
        '\t' => Some("&#x9;"),
        _ => None,
    })
}

/// Escapes element text as EMF writes it (`XMLSaveImpl.Escape.convertText`): `&`, `<` and `"`
/// become entities, a carriage return becomes `&#xD;` so it survives, a newline is written as
/// `line_ending` (EMF writes the platform's line separator; we use the file's own) and `>` is
/// escaped only where it would close a CDATA-like `]]>`. Tabs stay literal.
pub fn escape_text<'a>(value: &'a str, line_ending: &str) -> Cow<'a, str> {
    let lf = if line_ending == "\r\n" {
        Some("\r\n")
    } else {
        None
    };
    escape(value, |c, before| match c {
        '&' => Some("&amp;"),
        '<' => Some("&lt;"),
        '"' => Some("&quot;"),
        '\r' => Some("&#xD;"),
        '\n' => lf,
        '>' if before.ends_with("]]") => Some("&gt;"),
        _ => None,
    })
}

/// Removes characters XML 1.0 cannot hold (control characters other than tab, newline and
/// carriage return). EMF refuses to save them, so user input is cleaned before it is written.
pub fn xml_safe(value: &str) -> Cow<'_, str> {
    if value.chars().all(is_xml_char) {
        return Cow::Borrowed(value);
    }
    Cow::Owned(value.chars().filter(|&c| is_xml_char(c)).collect())
}

/// Escapes `value` by `rule`, which sees each character and the text before it.
fn escape<'a>(value: &'a str, rule: impl Fn(char, &str) -> Option<&'static str>) -> Cow<'a, str> {
    if !value
        .char_indices()
        .any(|(i, c)| rule(c, &value[..i]).is_some())
    {
        return Cow::Borrowed(value);
    }
    let mut out = String::with_capacity(value.len() + 8);
    for (i, c) in value.char_indices() {
        match rule(c, &value[..i]) {
            Some(e) => out.push_str(e),
            None => out.push(c),
        }
    }
    Cow::Owned(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_entities_and_normalises() {
        assert_eq!(decode("a &amp; b", false), "a & b");
        assert_eq!(decode("&lt;&gt;&quot;&apos;", false), "<>\"'");
        assert_eq!(decode("&#233;&#xE9;&#x1F600;", false), "éé😀");
        assert_eq!(decode("l1\r\nl2\rl3\nl4", false), "l1\nl2\nl3\nl4");
        assert_eq!(decode("l1\r\nl2\tx\ny", true), "l1 l2 x y");
        assert_eq!(decode("&#xA;", true), "\n");
        assert!(matches!(decode("plain", true), Cow::Borrowed(_)));
    }

    #[test]
    fn escapes_round_trip_through_decode() {
        for s in ["a & b < c > d \"e\" 'f'", "line1\nline2\r\n\tx", "café 😀"] {
            assert_eq!(decode(&escape_attr(s, b'"'), true), s);
            assert_eq!(decode(&escape_attr(s, b'\''), true), s);
            assert_eq!(decode(&escape_text(s, "\n"), false), s);
        }
        assert_eq!(
            escape_attr("Technology & Physical", b'"'),
            "Technology &amp; Physical"
        );
        assert_eq!(escape_attr("a\nb", b'"'), "a&#xA;b");
    }

    #[test]
    fn escapes_like_emf() {
        // Attributes (`Escape.convert`): `>` and `'` stay literal.
        assert_eq!(
            escape_attr("a<b>c & \"d\" 'e'\t\r\n", b'"'),
            "a&lt;b>c &amp; &quot;d&quot; 'e'&#x9;&#xD;&#xA;"
        );
        // Text (`Escape.convertText`): quotes escaped, tabs literal, newlines in the file's line
        // ending, `>` only after `]]`.
        assert_eq!(
            escape_text("a<b>c & \"d\"\t]]>\r\nx", "\n"),
            "a&lt;b>c &amp; &quot;d&quot;\t]]&gt;&#xD;\nx"
        );
        assert_eq!(escape_text("l1\nl2", "\r\n"), "l1\r\nl2");
        assert_eq!(
            decode(&escape_text("l1\nl2\r\nl3", "\r\n"), false),
            "l1\nl2\r\nl3"
        );
        assert_eq!(xml_safe("a\u{1}b\tc\u{7f}"), "ab\tc\u{7f}");
    }

    #[test]
    fn rejects_bad_references() {
        assert_eq!(entity("nbsp"), None);
        assert_eq!(entity("#0"), None);
        assert_eq!(entity("#x"), None);
        assert_eq!(entity("#xD800"), None);
        assert_eq!(entity("#99999999999"), None);
    }

    #[test]
    fn error_positions_count_characters() {
        let e = ParseError::at("ab\ncé<".as_bytes(), 6, "boom");
        assert_eq!((e.line, e.column), (2, 3));
        assert_eq!(e.to_string(), "line 2, column 3: boom");
    }
}
