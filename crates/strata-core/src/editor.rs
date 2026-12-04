//! An open model with its undo history: what the app edits. Every command, undo and redo
//! returns an [`Outcome`]: what changed ([`Delta`]), the history's state and any notes.
//!
//! The validator's report is kept between edits: a command that cannot change it (moving,
//! resizing, nudging, properties, appearance; see [`crate::validate::may_change_report`]) keeps
//! it, so the app revalidates only when something it checks changed.

use serde::Serialize;

use crate::archive::{Archive, ArchiveImage, DosTime};
use crate::commands::{self, Command, CommandError, Created, Delta};
use crate::history::{History, HistoryState};
use crate::ids::IdGen;
use crate::model::{LoadError, Model};
use crate::validate::{Report, may_change_report};
use crate::xml::Edit;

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
    /// The validator's report may have changed: ask for [`Editor::problems`] again.
    pub revalidate: bool,
}

#[derive(Debug)]
pub struct Editor {
    model: Model,
    history: History,
    ids: IdGen,
    /// The validator's report, while still current.
    report: Option<Report>,
    /// For an archive model: the ZIP container, with its images.
    archive: Option<Archive>,
}

impl Editor {
    /// Opens a model file: plain XML, or Archi's archive format (a ZIP holding `model.xml` and
    /// images; see [`crate::archive`]).
    pub fn load(bytes: Vec<u8>) -> Result<Editor, LoadError> {
        if !crate::model::is_archive(&bytes) {
            return Ok(Editor::new(Model::load(bytes)?));
        }
        let (archive, xml) = Archive::read(bytes).map_err(LoadError::BadArchive)?;
        let model = Model::load(xml).map_err(|e| LoadError::InArchive(Box::new(e)))?;
        let mut editor = Editor::new(model);
        editor.archive = Some(archive);
        Ok(editor)
    }

    pub fn new(model: Model) -> Editor {
        Editor {
            model,
            history: History::new(),
            ids: IdGen::from_entropy(),
            report: None,
            archive: None,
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
        let revalidate = self.invalidate(&pairs);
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
            revalidate,
        })
    }

    /// Drops the cached report when the applied primitives may change it; returns whether.
    fn invalidate(&mut self, pairs: &[(Edit, Edit)]) -> bool {
        let changed = may_change_report(&self.model, pairs);
        if changed {
            self.report = None;
        }
        changed
    }

    /// The validator's report on the model as it is now, computed only when an edit may have
    /// changed it since it was last asked for.
    pub fn problems(&mut self) -> &Report {
        self.report.get_or_insert_with(|| self.model.validate())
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

    fn outcome(&mut self, pairs: &[(Edit, Edit)]) -> Outcome {
        // An undo or redo ends a run of nudges.
        self.history.seal();
        Outcome {
            delta: commands::delta(&self.model, pairs),
            history: self.history.state(),
            diagnostics: Vec::new(),
            created: Created::default(),
            revalidate: self.invalidate(pairs),
        }
    }

    /// The file's bytes: identical to the loaded bytes until something is edited. An archive
    /// model saves as Archi would save it: the archive with the images the model shows, or
    /// plain XML once it shows none (see [`Archive::write`]).
    pub fn save(&self) -> Vec<u8> {
        self.save_at(None)
    }

    /// [`Editor::save`], dating a rewritten `model.xml` in an archive `now`, as Archi dates the
    /// entries it writes with the save time (plain XML has no date to set).
    pub fn save_at(&self, now: Option<DosTime>) -> Vec<u8> {
        match &self.archive {
            Some(a) => a.write(&self.model.save(), &self.model.image_paths(), now),
            None => self.model.save(),
        }
    }

    /// Streams the file's bytes (see [`crate::xml::Document::write_to`]).
    pub fn write_to(&self, w: &mut impl std::io::Write) -> std::io::Result<()> {
        match &self.archive {
            Some(_) => w.write_all(&self.save()),
            None => self.model.doc().write_to(w),
        }
    }

    /// Whether the model came from an archive (a ZIP with images).
    pub fn is_archive(&self) -> bool {
        self.archive.is_some()
    }

    /// The archive's images (none for plain XML).
    pub fn images(&self) -> Vec<ArchiveImage> {
        self.archive
            .as_ref()
            .map(Archive::images)
            .unwrap_or_default()
    }

    /// An image's bytes from the archive.
    pub fn image(&self, path: &str) -> Option<Vec<u8>> {
        self.archive.as_ref()?.image(path)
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
