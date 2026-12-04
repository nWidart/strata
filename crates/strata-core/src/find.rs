//! Find and replace, ported from Archi's Find/Replace dialog (`FindReplaceDialog`) and its two
//! providers: the model tree's (`TreeModelViewerFindReplaceProvider`) and the diagram editor's
//! (`DiagramEditorFindReplaceProvider`), with the matching of `AbstractFindReplaceProvider`.
//!
//! - **What is searched**: names. In the model: elements, views, and optionally relationships
//!   and the folders the user made (Archi's "Include Relations" and "Include Folders"; the
//!   top-level folders cannot be renamed). In a view: its objects (the element's name, a
//!   group's, a note's text, a view reference's view name) and optionally its connections.
//!   Documentation is not searched, as in Archi.
//! - **Matching**: the text anywhere in the name, ignoring case unless asked (Unicode case, as
//!   `(?iu:)`), and with "whole word" only where it starts and ends at a word boundary (`\b`).
//! - **Replacing** changes every occurrence of the text in the matching names, ignoring case as
//!   the search does, and only whole words when that is on (Archi replaces every occurrence
//!   even then). The replacement is taken literally (Archi's `String.replaceAll` would read `$`
//!   and `\` in it). Every name changed is one command, so one undo step.

use serde::{Deserialize, Serialize};

use crate::commands::subject_of;
use crate::model::Model;
use crate::query::ItemKind;
use crate::xml::NodeId;

/// What to find, and where (`FindQuery` in `web/src/model.ts`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FindQuery {
    pub text: String,
    pub case_sensitive: bool,
    pub whole_word: bool,
    /// Search this view's objects instead of the model.
    pub view: Option<String>,
    /// Include relationships (in a view: connections).
    pub relations: bool,
    /// Include the folders the user made (the model only).
    pub folders: bool,
}

/// A name that matches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FindHit {
    /// What was found: a concept, view or folder; in a view, the object or connection.
    pub id: String,
    /// What a replace renames: the concept, view or folder, or the group or note itself.
    pub subject: String,
    /// The subject's kind; none for a group or a note.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<ItemKind>,
    /// The subject's type (`BusinessActor`, `ArchimateDiagramModel`).
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub ty: Option<String>,
    /// The name (a note's text).
    pub text: String,
    /// Where the text occurs in it, as `[start, end)` offsets in UTF-16 code units (JavaScript
    /// string indices), for highlighting.
    pub marks: Vec<[usize; 2]>,
}

fn same(a: char, b: char) -> bool {
    a == b || a.to_lowercase().eq(b.to_lowercase())
}

fn is_word(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_alphanumeric() || c == '_')
}

impl FindQuery {
    /// Where the text occurs in `name`, as char ranges, leftmost first and not overlapping.
    pub fn occurrences(&self, name: &str) -> Vec<(usize, usize)> {
        let q: Vec<char> = self.text.chars().collect();
        let s: Vec<char> = name.chars().collect();
        let mut out = Vec::new();
        if q.is_empty() || q.len() > s.len() {
            return out;
        }
        let boundary = |i: usize| {
            is_word(i.checked_sub(1).and_then(|j| s.get(j).copied())) != is_word(s.get(i).copied())
        };
        let mut i = 0;
        while i + q.len() <= s.len() {
            let hit = s[i..i + q.len()].iter().zip(&q).all(|(&a, &b)| {
                if self.case_sensitive {
                    a == b
                } else {
                    same(a, b)
                }
            });
            if hit && (!self.whole_word || (boundary(i) && boundary(i + q.len()))) {
                out.push((i, i + q.len()));
                i += q.len();
            } else {
                i += 1;
            }
        }
        out
    }

    /// `name` with every occurrence of the text replaced by `with`, taken literally.
    pub fn replace(&self, name: &str, with: &str) -> String {
        let s: Vec<char> = name.chars().collect();
        let mut out = String::with_capacity(name.len());
        let mut at = 0;
        for (start, end) in self.occurrences(name) {
            out.extend(&s[at..start]);
            out.push_str(with);
            at = end;
        }
        out.extend(&s[at..]);
        out
    }

    /// The occurrences in `name` as UTF-16 offsets.
    fn marks(&self, name: &str) -> Vec<[usize; 2]> {
        let found = self.occurrences(name);
        if found.is_empty() {
            return Vec::new();
        }
        let at: Vec<usize> = std::iter::once(0)
            .chain(name.chars().scan(0, |n, c| {
                *n += c.len_utf16();
                Some(*n)
            }))
            .collect();
        found.into_iter().map(|(a, b)| [at[a], at[b]]).collect()
    }
}

impl Model {
    /// The names that match `query`, in the order of the model tree (document order) or of the
    /// view (objects parents first, then connections). Nothing for an empty text.
    pub fn find(&self, query: &FindQuery) -> Vec<FindHit> {
        if query.text.is_empty() {
            return Vec::new();
        }
        match &query.view {
            Some(view) => self.find_in_view(view, query),
            None => {
                let mut out = Vec::new();
                self.find_in(self.doc().root(), query, &mut out);
                out
            }
        }
    }

    fn find_in(&self, node: NodeId, query: &FindQuery, out: &mut Vec<FindHit>) {
        let doc = self.doc();
        for child in doc.elements(node) {
            let kind = self.item_kind(child);
            let take = match kind {
                // A top-level folder (one with a `type`) cannot be renamed.
                Some(ItemKind::Folder) => query.folders && doc.attr_raw(child, "type").is_none(),
                Some(ItemKind::Element | ItemKind::View) => true,
                Some(ItemKind::Relationship) => query.relations,
                _ => false,
            };
            if take {
                self.hit(child, query, out);
            }
            if kind == Some(ItemKind::Folder) {
                self.find_in(child, query, out);
            }
        }
    }

    /// The view's objects and connections in document order, each standing for what a rename
    /// of it renames (`subject_of`): the concept or referenced view, else itself.
    fn find_in_view(&self, view: &str, query: &FindQuery) -> Vec<FindHit> {
        let Some(view) = self.by_id(view) else {
            return Vec::new();
        };
        let doc = self.doc();
        let mut out = Vec::new();
        for node in doc.descendants(view) {
            match doc.name(node) {
                "child" => {}
                "sourceConnection" if query.relations => {}
                _ => continue,
            }
            self.hit(node, query, &mut out);
        }
        out
    }

    /// `node` as a hit when its text matches: its subject's name, or a note's text.
    fn hit(&self, node: NodeId, query: &FindQuery, out: &mut Vec<FindHit>) {
        let doc = self.doc();
        let subject = subject_of(self, node);
        let text = match doc.child_named(node, "content") {
            Some(c) if subject == node => doc.text(c),
            _ => doc.attr(subject, "name").unwrap_or_default(),
        };
        if !query.case_sensitive || text.contains(query.text.as_str()) {
            let marks = query.marks(&text);
            if marks.is_empty() {
                return;
            }
            let (Some(id), Some(subject_id)) = (self.id(node), self.id(subject)) else {
                return;
            };
            out.push(FindHit {
                id: id.into_owned(),
                subject: subject_id.into_owned(),
                kind: self.item_kind(subject),
                ty: self.type_name(subject).map(str::to_string),
                text: text.into_owned(),
                marks,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(text: &str, case_sensitive: bool, whole_word: bool) -> FindQuery {
        FindQuery {
            text: text.into(),
            case_sensitive,
            whole_word,
            ..FindQuery::default()
        }
    }

    impl FindQuery {
        fn is_match(&self, name: &str) -> bool {
            !self.occurrences(name).is_empty()
        }
    }

    #[test]
    fn matching_follows_case_and_word_boundaries() {
        assert!(q("claim", false, false).is_match("Handle Claim"));
        assert!(!q("claim", true, false).is_match("Handle Claim"));
        assert!(q("Claim", false, true).is_match("Handle Claim"));
        assert!(!q("Claim", false, true).is_match("Claims"));
        assert!(q("ÉTÉ", false, false).is_match("un été"));
        assert!(!q("", false, false).is_match("x"));
        assert_eq!(q("b", false, false).marks("😀ab b"), vec![[3, 4], [5, 6]]);
    }

    #[test]
    fn replace_is_literal_and_follows_the_search() {
        assert_eq!(
            q("claim", false, false).replace("Claim a claim", "$1"),
            "$1 a $1"
        );
        assert_eq!(
            q("Claim", false, true).replace("Claims Claim", "Case"),
            "Claims Case"
        );
        assert_eq!(q("aa", false, false).replace("aaa", "b"), "ba");
        assert_eq!(q("x", false, false).replace("été x", "y"), "été y");
    }
}
