//! An open model with its undo history: what the app edits. Every command, undo and redo
//! returns an [`Outcome`]: what changed ([`Delta`]), the history's state and any notes.

use serde::Serialize;

use crate::commands::{self, Command, CommandError, Created, Delta};
use crate::history::{History, HistoryState};
use crate::ids::IdGen;
use crate::model::{LoadError, Model};

/// The result of a command, undo or redo (`Outcome` in `web/src/model.ts`).
#[derive(Debug, Clone, Serialize)]
pub struct Outcome {
    pub delta: Delta,
    pub history: HistoryState,
    /// What the command did that the user should know about.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub diagnostics: Vec<String>,
    /// What the command created (never set on undo or redo).
    #[serde(skip_serializing_if = "Created::is_empty")]
    pub created: Created,
}

#[derive(Debug)]
pub struct Editor {
    model: Model,
    history: History,
    ids: IdGen,
}

impl Editor {
    pub fn load(bytes: Vec<u8>) -> Result<Editor, LoadError> {
        Ok(Editor::new(Model::load(bytes)?))
    }

    pub fn new(model: Model) -> Editor {
        Editor {
            model,
            history: History::new(),
            ids: IdGen::from_entropy(),
        }
    }

    /// Seeds the generator of new ids (the app passes random bits; tests a constant).
    pub fn seed_ids(&mut self, seed: u64) {
        self.ids = IdGen::new(seed);
    }

    pub fn model(&self) -> &Model {
        &self.model
    }

    /// Runs a command and records it for undo. `now` is the caller's clock in milliseconds
    /// (it decides whether arrow-key nudges merge). On error nothing changed.
    pub fn execute(&mut self, command: &Command, now: f64) -> Result<Outcome, CommandError> {
        let change = commands::execute(&mut self.model, &mut self.ids, command)?;
        let pairs: Vec<_> = change
            .forward
            .iter()
            .copied()
            .zip(change.inverse.iter().copied())
            .collect();
        let delta = commands::delta(&self.model, &pairs);
        let diagnostics = change.diagnostics.clone();
        let created = change.created.clone();
        if command_ends_merge(command) {
            self.history.seal();
        }
        self.history.record(change, now);
        Ok(Outcome {
            delta,
            history: self.history.state(),
            diagnostics,
            created,
        })
    }

    /// Undoes the last command; `None` when there is nothing to undo.
    pub fn undo(&mut self) -> Option<Outcome> {
        let entry = self.history.undo()?.clone();
        for &inverse in entry.inverse.iter().rev() {
            self.model.apply_edit(inverse).expect("an undo applies");
        }
        Some(self.outcome(&entry.pairs()))
    }

    /// Redoes the last undone command; `None` when there is nothing to redo.
    pub fn redo(&mut self) -> Option<Outcome> {
        let entry = self.history.redo()?.clone();
        for &edit in &entry.forward {
            self.model.apply_edit(edit).expect("a redo applies");
        }
        Some(self.outcome(&entry.pairs()))
    }

    fn outcome(&mut self, pairs: &[(crate::xml::Edit, crate::xml::Edit)]) -> Outcome {
        // An undo or redo ends a run of nudges.
        self.history.seal();
        Outcome {
            delta: commands::delta(&self.model, pairs),
            history: self.history.state(),
            diagnostics: Vec::new(),
            created: Created::default(),
        }
    }

    /// The file's bytes: identical to the loaded bytes until something is edited.
    pub fn save(&self) -> Vec<u8> {
        self.model.save()
    }

    /// Streams the file's bytes (see [`crate::xml::Document::write_to`]).
    pub fn write_to(&self, w: &mut impl std::io::Write) -> std::io::Result<()> {
        self.model.doc().write_to(w)
    }

    /// What was saved is now what is on disk: the model is clean.
    pub fn mark_saved(&mut self) -> HistoryState {
        self.history.mark_saved();
        self.history.state()
    }

    pub fn history(&self) -> HistoryState {
        self.history.state()
    }
}

/// Anything but a nudge ends a run of nudges.
fn command_ends_merge(command: &Command) -> bool {
    !matches!(command, Command::SetBounds { nudge: true, .. })
}
