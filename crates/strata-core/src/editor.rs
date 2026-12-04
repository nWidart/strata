//! An open model with its undo history: what the app edits. Every command, undo and redo
//! returns an [`Outcome`]: what changed ([`Delta`]), the history's state and any notes.
//!
//! The validator's report is kept between edits: a command that cannot change it (moving,
//! resizing, nudging, properties, appearance; see [`crate::validate::may_change_report`]) keeps
//! it, so the app revalidates only when something it checks changed.
//!
//! The editor also holds the model's images: an archive's, and those added in this session
//! ([`Editor::add_image`]) or read from an `images` folder ([`Editor::load_image`]). Adding an
//! image changes no byte of the model: it is saved only once something refers to it, so undoing
//! the command that used it gives the original bytes back.

use serde::Serialize;

use crate::archive::{self, Archive, ArchiveImage, DosTime};
use crate::commands::{self, Command, CommandError, Created, Delta, NewProfile};
use crate::history::{History, HistoryState};
use crate::ids::IdGen;
use crate::model::{LoadError, Model};
use crate::template;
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
    /// Images added in this session or read from an `images` folder: (path, bytes).
    added: Vec<(String, Vec<u8>)>,
}

/// What [`Editor::import_profiles`] did (`ImportResult` in `web/src/model.ts`): the command's
/// outcome (none when nothing was new), and the names added and skipped as already present.
#[derive(Debug, Clone, Serialize)]
pub struct Imported {
    pub outcome: Option<Outcome>,
    pub added: Vec<String>,
    pub skipped: Vec<String>,
}

/// Why an image was not added.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageError(pub String);

impl std::fmt::Display for ImageError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ImageError {}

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

    /// A new empty model, as Archi's File › New › Empty Model makes it (see
    /// [`crate::template`]). `seed` seeds its ids and every id made later.
    pub fn new_model(seed: u64) -> Editor {
        let mut ids = IdGen::new(seed);
        let model = Model::load(template::empty_model(&mut ids)).expect("an empty model loads");
        let mut editor = Editor::new(model);
        editor.ids = ids;
        editor
    }

    /// A copy of a model file (a starter) as Archi copies a template: new ids for everything
    /// that has one, version 5.0.0, the images kept. The copy is unsaved and clean.
    pub fn copy_of(bytes: Vec<u8>, seed: u64) -> Result<Editor, LoadError> {
        Editor::renewed(bytes, seed, None)
    }

    /// A new model from an Archi template (`.architemplate`), as Archi's File › New › Model
    /// from Template makes it: the template's model (plain or an archive with images) with new
    /// ids, version 5.0.0 and "(new) " before its name.
    pub fn from_template(bytes: Vec<u8>, seed: u64) -> Result<Editor, LoadError> {
        let t = template::read_template(bytes).map_err(LoadError::Template)?;
        Editor::renewed(t.model, seed, Some(template::TEMPLATE_PREFIX))
            .map_err(|e| LoadError::InTemplate(Box::new(e)))
    }

    fn renewed(bytes: Vec<u8>, seed: u64, prefix: Option<&str>) -> Result<Editor, LoadError> {
        let source = Editor::load(bytes)?;
        let mut ids = IdGen::new(seed);
        let xml = template::renew_ids(source.model.doc(), &mut ids, prefix).into_bytes();
        let bytes = match &source.archive {
            Some(a) => a.write(&xml, &source.model.image_paths(), &[], None),
            None => xml,
        };
        let mut editor = Editor::load(bytes)?;
        editor.ids = ids;
        Ok(editor)
    }

    pub fn new(model: Model) -> Editor {
        Editor {
            model,
            history: History::new(),
            ids: IdGen::from_entropy(),
            report: None,
            archive: None,
            added: Vec::new(),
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
        // A specialization's image must be one the model holds, or the file would refer to an
        // image it does not have.
        if let Some(path) = command_images(command).find(|p| !p.is_empty() && !self.has_image(p)) {
            return Err(CommandError(format!("the model holds no image {path}")));
        }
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
    /// changed it since it was last asked for. Specialization images the model does not hold
    /// are reported too.
    pub fn problems(&mut self) -> &Report {
        if self.report.is_none() {
            let held = self.image_paths_held();
            self.report = Some(self.model.validate_with(&|p| held.iter().any(|h| h == p)));
        }
        self.report.as_ref().expect("computed")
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
    /// model saves as an archive, with the images the model refers to; a plain model saves as
    /// plain XML until it refers to an image it holds, then as an archive, as Archi saves it
    /// (see [`crate::archive`]).
    pub fn save(&self) -> Vec<u8> {
        self.save_at(None)
    }

    /// [`Editor::save`], dating a rewritten `model.xml` and new entries in an archive `now`, as
    /// Archi dates the entries it writes with the save time (plain XML has no date to set).
    pub fn save_at(&self, now: Option<DosTime>) -> Vec<u8> {
        let referenced = self.model.image_paths();
        let added: Vec<(&str, &[u8])> = self
            .added
            .iter()
            .filter(|(p, _)| referenced.contains(p))
            .map(|(p, b)| (p.as_str(), b.as_slice()))
            .collect();
        match &self.archive {
            Some(a) => a.write(&self.model.save(), &referenced, &added, now),
            None if added.is_empty() => self.model.save(),
            None => Archive::create(&self.model.save(), &added, now),
        }
    }

    /// For a model saved beside a `.git` folder, as Archi saves it there: the plain XML, and
    /// the images it refers to that the model holds, to write as files under `images/` next to
    /// it.
    pub fn save_with_images_folder(&self) -> (Vec<u8>, Vec<(String, Vec<u8>)>) {
        let images = self
            .model
            .image_paths()
            .into_iter()
            .filter_map(|p| self.image(&p).map(|b| (p, b)))
            .collect();
        (self.model.save(), images)
    }

    /// Streams the file's bytes (see [`crate::xml::Document::write_to`]).
    pub fn write_to(&self, w: &mut impl std::io::Write) -> std::io::Result<()> {
        if self.saves_as_archive() {
            w.write_all(&self.save())
        } else {
            self.model.doc().write_to(w)
        }
    }

    /// Whether the model came from an archive (a ZIP with images).
    pub fn is_archive(&self) -> bool {
        self.archive.is_some()
    }

    /// Whether [`Editor::save`] writes an archive: the model came from one, or it now refers
    /// to an image it holds.
    pub fn saves_as_archive(&self) -> bool {
        self.archive.is_some() || {
            let referenced = self.model.image_paths();
            self.added.iter().any(|(p, _)| referenced.contains(p))
        }
    }

    /// The images the model holds: the archive's, then those added or loaded.
    pub fn images(&self) -> Vec<ArchiveImage> {
        let mut out = self
            .archive
            .as_ref()
            .map(Archive::images)
            .unwrap_or_default();
        out.extend(self.added.iter().map(|(path, b)| ArchiveImage {
            path: path.clone(),
            size: b.len(),
        }));
        out
    }

    fn image_paths_held(&self) -> Vec<String> {
        self.images().into_iter().map(|i| i.path).collect()
    }

    /// Whether the model holds this image.
    pub fn has_image(&self, path: &str) -> bool {
        self.added.iter().any(|(p, _)| p == path)
            || self
                .archive
                .as_ref()
                .is_some_and(|a| a.images().iter().any(|i| i.path == path))
    }

    /// An image's bytes.
    pub fn image(&self, path: &str) -> Option<Vec<u8>> {
        if let Some((_, b)) = self.added.iter().find(|(p, _)| p == path) {
            return Some(b.clone());
        }
        self.archive.as_ref()?.image(path)
    }

    /// Adds an image, as Archi's `addByteContentEntry` does, and returns its path: the path of
    /// an image the model already holds with the same bytes, or a new `images/_….ext` (Archi's
    /// `EcoreUtil.generateUUID` and the lower-case extension of `file_name`, else of its type).
    /// Refused when the bytes do not decode as an image. Changes no byte of the model.
    pub fn add_image(
        &mut self,
        bytes: Vec<u8>,
        file_name: Option<&str>,
    ) -> Result<String, ImageError> {
        if let Some(same) = self
            .images()
            .into_iter()
            .find(|i| i.size == bytes.len() && self.image(&i.path).as_deref() == Some(&bytes[..]))
        {
            return Ok(same.path);
        }
        let Some(ty) =
            archive::media_type(&bytes).filter(|_| archive::image_size(&bytes).is_some())
        else {
            return Err(ImageError(
                "This file is not an image Archi can show (PNG, JPEG, GIF, BMP, ICO or TIFF)"
                    .into(),
            ));
        };
        let ext = file_name
            .and_then(|n| n.rfind('.').map(|i| n[i..].to_lowercase()))
            .filter(|e| e.len() > 1 && !e.contains(['/', '\\']))
            .unwrap_or_else(|| archive::extension(ty).to_string());
        let path = loop {
            let path = format!("{}{}{ext}", archive::IMAGES_PREFIX, self.ids.next_uuid());
            if !self.has_image(&path) {
                break path;
            }
        };
        self.added.push((path.clone(), bytes));
        Ok(path)
    }

    /// Holds an image read from the `images` folder beside a plain model (Archi's
    /// `loadImagesFromModelFolder`), under the path the model refers to it by. Ignored when the
    /// bytes are not an image or the model already holds that path.
    pub fn load_image(&mut self, path: &str, bytes: Vec<u8>) -> bool {
        if self.has_image(path) || archive::image_size(&bytes).is_none() {
            return false;
        }
        self.added.push((path.to_string(), bytes));
        self.report = None;
        true
    }

    /// Imports the specializations `picks` (by name and type) from another model's bytes (a
    /// pack or any model), as [`Command::ImportProfiles`]: those this model has by name and
    /// type are skipped; the others are added with their images, copied and stored once
    /// (bytes this model holds already give that image). A pick may name an image this session
    /// holds instead (a user's icon). Nothing changes when every pick is skipped.
    pub fn import_profiles(
        &mut self,
        source: Vec<u8>,
        picks: &[NewProfile],
    ) -> Result<Imported, CommandError> {
        let from = Editor::load(source).map_err(|e| CommandError(e.to_string()))?;
        let mut new: Vec<NewProfile> = Vec::new();
        let mut skipped = Vec::new();
        for pick in picks {
            let Some(p) = from.model.profile_by_name(&pick.name, &pick.concept_type) else {
                return Err(CommandError(format!(
                    "the model has no specialization “{}”",
                    pick.name
                )));
            };
            let name = from.model.name_of(p);
            let same = |n: &NewProfile| {
                n.concept_type == pick.concept_type && n.name.to_lowercase() == name.to_lowercase()
            };
            if self
                .model
                .profile_by_name(&name, &pick.concept_type)
                .is_some()
                || new.iter().any(same)
            {
                skipped.push(name);
                continue;
            }
            let image = match &pick.image {
                Some(own) => Some(own.clone()),
                None => from
                    .model
                    .doc()
                    .attr(p, "imagePath")
                    .and_then(|path| from.image(&path))
                    .map(|bytes| self.add_image(bytes, None))
                    .transpose()
                    .map_err(|e| CommandError(e.to_string()))?,
            };
            new.push(NewProfile {
                name,
                concept_type: pick.concept_type.clone(),
                image,
            });
        }
        let added = new.iter().map(|p| p.name.clone()).collect();
        let outcome = if new.is_empty() {
            None
        } else {
            Some(self.execute(&Command::ImportProfiles { profiles: new }, 0.0)?)
        };
        Ok(Imported {
            outcome,
            added,
            skipped,
        })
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

/// The images a command refers to, which the model must hold.
fn command_images(command: &Command) -> Box<dyn Iterator<Item = &str> + '_> {
    match command {
        Command::CreateProfile { image, .. } | Command::SetProfileImage { image, .. } => {
            Box::new(image.as_deref().into_iter())
        }
        Command::ImportProfiles { profiles } => {
            Box::new(profiles.iter().filter_map(|p| p.image.as_deref()))
        }
        Command::CreateElement { preset, .. } => {
            Box::new(preset.iter().filter_map(|p| p.image.as_deref()))
        }
        Command::Connect { new_end, .. } => Box::new(
            new_end
                .iter()
                .filter_map(|e| e.preset.as_ref()?.image.as_deref()),
        ),
        _ => Box::new(std::iter::empty()),
    }
}

/// Anything but a nudge ends a run of nudges.
fn command_ends_merge(command: &Command) -> bool {
    !matches!(command, Command::SetBounds { nudge: true, .. })
}
