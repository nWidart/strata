//! The tokenizer: splits bytes into tags, text and other markup, each as spans. It never
//! allocates per token; attribute spans go straight into the arena's attribute pool.
//!
//! Every byte of the input ends up in exactly one token: a start tag's head (`<name`), its
//! attributes (each with its leading whitespace) and its tail (whitespace and `>` or `/>`), an
//! end tag, a text run, or one piece of other markup.

use super::tree::{Attr, NodeKind};
use super::{ParseError, Span, entity};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Token {
    /// `<name attrs... >` or `/>`. Its `attrs` attributes were pushed onto the pool.
    Start {
        head: Span,
        name: Span,
        attrs: u32,
        tail: Span,
        empty: bool,
    },
    /// `</name>`, with any whitespace before `>`.
    End { span: Span, name: Span },
    /// Character data; `blank` when it is only whitespace.
    Text { span: Span, blank: bool },
    /// A comment, processing instruction, XML declaration, CDATA section or byte-order mark.
    Other { kind: NodeKind, span: Span },
}

pub(crate) struct Lexer<'a> {
    src: &'a [u8],
    pos: usize,
    /// Added to every span, so a fragment parsed from the added buffer gets document offsets.
    base: u32,
}

const BOM: &[u8] = b"\xEF\xBB\xBF";

fn is_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r')
}

fn is_name_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_' || b == b':' || b >= 0x80
}

fn is_name_byte(b: u8) -> bool {
    is_name_start(b) || b.is_ascii_digit() || b == b'-' || b == b'.'
}

impl<'a> Lexer<'a> {
    pub(crate) fn new(src: &'a [u8], base: u32) -> Lexer<'a> {
        Lexer { src, pos: 0, base }
    }

    pub(crate) fn error(&self, offset: usize, message: impl Into<String>) -> ParseError {
        ParseError::at(self.src, offset, message)
    }

    fn span(&self, start: usize, end: usize) -> Span {
        Span {
            start: self.base + start as u32,
            len: (end - start) as u32,
        }
    }

    fn find(&self, from: usize, needle: &[u8]) -> Option<usize> {
        self.src
            .get(from..)?
            .windows(needle.len())
            .position(|w| w == needle)
            .map(|i| from + i)
    }

    /// The next token, `None` at the end of input.
    pub(crate) fn next(&mut self, attrs: &mut Vec<Attr>) -> Result<Option<Token>, ParseError> {
        let start = self.pos;
        let src = self.src;
        if start >= src.len() {
            return Ok(None);
        }
        if start == 0 && self.base == 0 && src.starts_with(BOM) {
            self.pos = BOM.len();
            return Ok(Some(Token::Other {
                kind: NodeKind::Bom,
                span: self.span(0, BOM.len()),
            }));
        }
        if src[start] != b'<' {
            return self.text(start).map(Some);
        }
        match src.get(start + 1) {
            None => Err(self.error(start, "unexpected end of file after `<`")),
            Some(b'?') => self.pi(start).map(Some),
            Some(b'!') => self.bang(start).map(Some),
            Some(b'/') => self.end_tag(start).map(Some),
            Some(_) => self.start_tag(start, attrs).map(Some),
        }
    }

    fn text(&mut self, start: usize) -> Result<Token, ParseError> {
        let src = self.src;
        let end = src[start..]
            .iter()
            .position(|&b| b == b'<')
            .map_or(src.len(), |i| start + i);
        self.check_refs(start, end)?;
        self.pos = end;
        Ok(Token::Text {
            span: self.span(start, end),
            blank: src[start..end].iter().all(|&b| is_space(b)),
        })
    }

    /// Checks that every `&` in `start..end` begins a known entity or a valid character reference.
    fn check_refs(&self, start: usize, end: usize) -> Result<(), ParseError> {
        let src = self.src;
        let mut at = start;
        while let Some(i) = src[at..end].iter().position(|&b| b == b'&') {
            let amp = at + i;
            let semi = src[amp + 1..end]
                .iter()
                .take(12)
                .position(|&b| b == b';')
                .map(|j| amp + 1 + j);
            let Some(semi) = semi else {
                return Err(self.error(amp, "`&` must start a reference such as `&amp;`"));
            };
            let name = std::str::from_utf8(&src[amp + 1..semi]).unwrap_or("");
            if entity(name).is_none() {
                return Err(self.error(
                    amp,
                    format!("unknown or invalid reference `&{name};` (no DTD is read)"),
                ));
            }
            at = semi + 1;
        }
        Ok(())
    }

    fn pi(&mut self, start: usize) -> Result<Token, ParseError> {
        let Some(close) = self.find(start + 2, b"?>") else {
            return Err(self.error(start, "unterminated processing instruction"));
        };
        let end = close + 2;
        let target = &self.src[start + 2..];
        let is_decl =
            target.len() > 3 && target[..3].eq_ignore_ascii_case(b"xml") && is_space(target[3]);
        self.pos = end;
        Ok(Token::Other {
            kind: if is_decl {
                NodeKind::XmlDecl
            } else {
                NodeKind::Pi
            },
            span: self.span(start, end),
        })
    }

    fn bang(&mut self, start: usize) -> Result<Token, ParseError> {
        let rest = &self.src[start..];
        let (kind, close, what) = if rest.starts_with(b"<!--") {
            (NodeKind::Comment, &b"-->"[..], "comment")
        } else if rest.starts_with(b"<![CDATA[") {
            (NodeKind::CData, &b"]]>"[..], "CDATA section")
        } else if rest.len() >= 9 && rest[2..9].eq_ignore_ascii_case(b"DOCTYPE") {
            return Err(self.error(
                start,
                "DOCTYPE declarations are not allowed (Archi refuses them too)",
            ));
        } else {
            return Err(self.error(start, "unexpected markup after `<!`"));
        };
        let open = if kind == NodeKind::Comment { 4 } else { 9 };
        let Some(at) = self.find(start + open, close) else {
            return Err(self.error(start, format!("unterminated {what}")));
        };
        let end = at + close.len();
        self.pos = end;
        Ok(Token::Other {
            kind,
            span: self.span(start, end),
        })
    }

    /// Scans a name at `at`; returns its end.
    fn name(&self, at: usize, what: &str) -> Result<usize, ParseError> {
        let src = self.src;
        match src.get(at) {
            Some(&b) if is_name_start(b) => {}
            Some(_) => return Err(self.error(at, format!("expected {what}"))),
            None => return Err(self.error(at, format!("unexpected end of file, expected {what}"))),
        }
        Ok(src[at..]
            .iter()
            .position(|&b| !is_name_byte(b))
            .map_or(src.len(), |i| at + i))
    }

    fn skip_space(&self, mut at: usize) -> usize {
        while at < self.src.len() && is_space(self.src[at]) {
            at += 1;
        }
        at
    }

    fn end_tag(&mut self, start: usize) -> Result<Token, ParseError> {
        let name_end = self.name(start + 2, "an element name after `</`")?;
        let at = self.skip_space(name_end);
        match self.src.get(at) {
            Some(b'>') => {}
            Some(_) => return Err(self.error(at, "expected `>` to close the end tag")),
            None => return Err(self.error(at, "unexpected end of file in an end tag")),
        }
        self.pos = at + 1;
        Ok(Token::End {
            span: self.span(start, at + 1),
            name: self.span(start + 2, name_end),
        })
    }

    fn start_tag(&mut self, start: usize, attrs: &mut Vec<Attr>) -> Result<Token, ParseError> {
        let src = self.src;
        let name_end = self.name(start + 1, "an element name after `<`")?;
        let first_attr = attrs.len();
        let mut at = name_end;
        loop {
            let lead = at;
            at = self.skip_space(at);
            match src.get(at) {
                None => return Err(self.error(start, "unterminated start tag")),
                Some(b'>') | Some(b'/') => {
                    let empty = src[at] == b'/';
                    if empty && src.get(at + 1) != Some(&b'>') {
                        return Err(self.error(at, "expected `/>`"));
                    }
                    let end = at + if empty { 2 } else { 1 };
                    self.pos = end;
                    return Ok(Token::Start {
                        head: self.span(start, name_end),
                        name: self.span(start + 1, name_end),
                        attrs: (attrs.len() - first_attr) as u32,
                        tail: self.span(lead, end),
                        empty,
                    });
                }
                Some(_) if at == lead => {
                    return Err(self.error(at, "expected whitespace, `>` or `/>`"));
                }
                Some(_) => {}
            }
            let name_start = at;
            let name_end = self.name(at, "an attribute name")?;
            at = self.skip_space(name_end);
            if src.get(at) != Some(&b'=') {
                return Err(self.error(at, "expected `=` after the attribute name"));
            }
            at = self.skip_space(at + 1);
            let quote = match src.get(at) {
                Some(&q @ (b'"' | b'\'')) => q,
                _ => return Err(self.error(at, "expected a quoted attribute value")),
            };
            let value_start = at + 1;
            let Some(len) = src[value_start..].iter().position(|&b| b == quote) else {
                return Err(self.error(at, "unterminated attribute value"));
            };
            let value_end = value_start + len;
            if let Some(i) = src[value_start..value_end].iter().position(|&b| b == b'<') {
                return Err(self.error(value_start + i, "`<` is not allowed in an attribute value"));
            }
            self.check_refs(value_start, value_end)?;
            at = value_end + 1;
            let field = |n: usize| {
                u16::try_from(n).map_err(|_| self.error(lead, "attribute name or spacing too long"))
            };
            let attr = Attr {
                full: self.span(lead, at),
                name_off: field(name_start - lead)?,
                name_len: field(name_end - name_start)?,
                value_off: field(value_start - lead)?,
            };
            let name = &src[name_start..name_end];
            let dup = attrs[first_attr..].iter().any(|a| {
                let s = (a.full.start - self.base) as usize + a.name_off as usize;
                &src[s..s + a.name_len as usize] == name
            });
            if dup {
                return Err(self.error(name_start, "duplicate attribute"));
            }
            attrs.push(attr);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tokens(src: &str) -> Result<Vec<(String, String)>, ParseError> {
        let mut attrs = Vec::new();
        let mut lexer = Lexer::new(src.as_bytes(), 0);
        let mut out = Vec::new();
        let s = |sp: Span| src[sp.start as usize..sp.end() as usize].to_string();
        while let Some(t) = lexer.next(&mut attrs)? {
            out.push(match t {
                Token::Start { head, tail, .. } => ("start".into(), s(head) + "|" + &s(tail)),
                Token::End { span, .. } => ("end".into(), s(span)),
                Token::Text { span, .. } => ("text".into(), s(span)),
                Token::Other { kind, span } => (format!("{kind:?}"), s(span)),
            });
        }
        Ok(out)
    }

    #[test]
    fn splits_tags_text_and_markup() {
        let t = tokens("<?xml version=\"1.0\"?><a x='1' >hi<!--c--><![CDATA[<z>]]></a >").unwrap();
        let kinds: Vec<_> = t.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(
            kinds,
            ["XmlDecl", "start", "text", "Comment", "CData", "end"]
        );
        assert_eq!(t[1].1, "<a| >");
        assert_eq!(t[5].1, "</a >");
    }

    #[test]
    fn attribute_spans_cover_leading_space() {
        let src = "<a  x = \"1\"\ty='&amp;'/>";
        let mut attrs = Vec::new();
        let t = Lexer::new(src.as_bytes(), 0)
            .next(&mut attrs)
            .unwrap()
            .unwrap();
        assert!(matches!(
            t,
            Token::Start {
                attrs: 2,
                empty: true,
                ..
            }
        ));
        let full = |a: &Attr| &src[a.full.start as usize..a.full.end() as usize];
        assert_eq!(full(&attrs[0]), "  x = \"1\"");
        assert_eq!(full(&attrs[1]), "\ty='&amp;'");
    }

    #[test]
    fn errors_are_clean() {
        for (src, want) in [
            ("<!DOCTYPE x><a/>", "DOCTYPE"),
            ("<a x=1/>", "quoted"),
            ("<a x='1'y='2'/>", "whitespace"),
            ("<a x='1' x='2'/>", "duplicate"),
            ("<a>&nbsp;</a>", "unknown or invalid reference"),
            ("<a>& b</a>", "must start a reference"),
            ("<a x='<'/>", "not allowed"),
            ("<!-- open", "unterminated comment"),
            ("<a", "unterminated start tag"),
            ("<1a/>", "expected an element name"),
            ("<", "end of file"),
        ] {
            let err = tokens(src).unwrap_err();
            assert!(err.message.contains(want), "{src}: {err}");
        }
    }
}
