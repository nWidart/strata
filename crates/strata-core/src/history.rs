//! The undo journal: one labelled entry per command, holding the primitives it applied and
//! their inverses. Nodes are never freed, so undoing a delete puts back the same nodes and the
//! same bytes, and redo re-applies the same primitives.
//!
//! - Undo applies an entry's inverses last to first; redo applies its primitives in order.
//! - Repeated arrow-key nudges of the same objects within [`MERGE_WINDOW_MS`] merge into one
//!   entry, so one ⌘Z undoes the whole nudge.
//! - The model is dirty when the journal position differs from the position of the last save.
//!   A save point lost to a new branch (undo, then edit) can never be reached again.

use serde::Serialize;

use crate::commands::Change;
use crate::xml::Edit;

/// Nudges closer together than this merge.
pub const MERGE_WINDOW_MS: f64 = 500.0;

#[derive(Debug, Clone)]
pub struct Entry {
    pub label: String,
    pub forward: Vec<Edit>,
    pub inverse: Vec<Edit>,
    merge: Option<String>,
    /// When the entry was last extended (ms, the caller's clock).
    at: f64,
}

impl Entry {
    /// The primitives with their inverses, for [`crate::commands::delta`].
    pub fn pairs(&self) -> Vec<(Edit, Edit)> {
        self.forward
            .iter()
            .copied()
            .zip(self.inverse.iter().copied())
            .collect()
    }
}

/// What the app shows: the next undo and redo, and whether there are unsaved changes
/// (`HistoryState` in `web/src/model.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HistoryState {
    /// Label of the entry ⌘Z would undo.
    pub undo: Option<String>,
    pub redo: Option<String>,
    pub dirty: bool,
}

#[derive(Debug, Clone, Default)]
pub struct History {
    entries: Vec<Entry>,
    /// Entries `0..position` are applied.
    position: usize,
    /// The position when last saved (or loaded); `None` once unreachable.
    saved: Option<usize>,
}

impl History {
    pub fn new() -> History {
        History {
            entries: Vec::new(),
            position: 0,
            saved: Some(0),
        }
    }

    /// Records an applied change; drops anything that could be redone. Merges with the last
    /// entry when both carry the same merge key, the last is less than [`MERGE_WINDOW_MS`] old
    /// and the model was not saved in between.
    pub fn record(&mut self, change: Change, now: f64) {
        if change.is_empty() {
            return;
        }
        self.entries.truncate(self.position);
        if self.saved.is_some_and(|s| s > self.position) {
            self.saved = None;
        }
        if let Some(last) = self.entries.last_mut()
            && change.merge.is_some()
            && last.merge == change.merge
            && now - last.at <= MERGE_WINDOW_MS
            && self.saved != Some(self.position)
        {
            // The new inverses come after the old: undo applies them last to first, so the
            // newest nudge is undone first.
            last.forward.extend(change.forward);
            last.inverse.extend(change.inverse);
            last.at = now;
            last.label = change.label;
            return;
        }
        self.entries.push(Entry {
            label: change.label,
            forward: change.forward,
            inverse: change.inverse,
            merge: change.merge,
            at: now,
        });
        self.position = self.entries.len();
    }

    /// The entry to undo, moving the position back. The caller applies its inverses.
    pub fn undo(&mut self) -> Option<&Entry> {
        if self.position == 0 {
            return None;
        }
        self.position -= 1;
        Some(&self.entries[self.position])
    }

    /// The entry to redo, moving the position forward. The caller applies its primitives.
    pub fn redo(&mut self) -> Option<&Entry> {
        if self.position == self.entries.len() {
            return None;
        }
        self.position += 1;
        Some(&self.entries[self.position - 1])
    }

    /// The current position is what is on disk now.
    pub fn mark_saved(&mut self) {
        self.saved = Some(self.position);
    }

    pub fn dirty(&self) -> bool {
        self.saved != Some(self.position)
    }

    pub fn state(&self) -> HistoryState {
        HistoryState {
            undo: self
                .position
                .checked_sub(1)
                .map(|i| self.entries[i].label.clone()),
            redo: self.entries.get(self.position).map(|e| e.label.clone()),
            dirty: self.dirty(),
        }
    }

    /// Ends any merge in progress: the next nudge starts a new entry.
    pub fn seal(&mut self) {
        if let Some(last) = self.entries.last_mut() {
            last.merge = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::xml::{Edit, NodeId};

    fn change(label: &str, merge: Option<&str>, n: u32) -> Change {
        let e = Edit::RemoveAttr {
            node: NodeId(n),
            index: 0,
        };
        Change {
            label: label.into(),
            forward: vec![e],
            inverse: vec![e],
            merge: merge.map(str::to_string),
            diagnostics: vec![],
            created: Default::default(),
        }
    }

    #[test]
    fn dirty_follows_the_save_point() {
        let mut h = History::new();
        assert!(!h.dirty());
        h.record(change("a", None, 1), 0.0);
        assert!(h.dirty());
        h.undo();
        assert!(!h.dirty(), "back at the save point");
        h.redo();
        h.mark_saved();
        assert!(!h.dirty());
        h.undo();
        assert!(h.dirty());
        // A new branch makes the save point unreachable.
        h.record(change("b", None, 2), 1.0);
        h.undo();
        h.undo();
        assert!(h.dirty());
        assert_eq!(
            h.state(),
            HistoryState {
                undo: None,
                redo: Some("b".into()),
                dirty: true
            }
        );
    }

    #[test]
    fn nudges_merge_within_the_window() {
        let mut h = History::new();
        h.record(change("Move", Some("nudge:x"), 1), 0.0);
        h.record(change("Move", Some("nudge:x"), 2), 400.0);
        h.record(change("Move", Some("nudge:x"), 3), 800.0);
        assert_eq!(h.entries.len(), 1, "each nudge within 500 ms of the last");
        assert_eq!(h.entries[0].forward.len(), 3);
        h.record(change("Move", Some("nudge:x"), 4), 1400.0);
        assert_eq!(h.entries.len(), 2, "600 ms later: a new entry");
        h.record(change("Move", Some("nudge:y"), 5), 1450.0);
        assert_eq!(h.entries.len(), 3, "other objects: a new entry");
        h.mark_saved();
        h.record(change("Move", Some("nudge:y"), 6), 1500.0);
        assert_eq!(h.entries.len(), 4, "a save in between: a new entry");
        h.seal();
        h.record(change("Move", Some("nudge:y"), 7), 1550.0);
        assert_eq!(h.entries.len(), 5, "sealed");
    }
}
