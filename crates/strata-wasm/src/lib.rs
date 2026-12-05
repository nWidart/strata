//! wasm-bindgen surface for the web app. JSON out, bytes in and out (see web/src/model.ts).

use serde::Serialize;
use strata_core::archive::DosTime;
use strata_core::commands::End;
use strata_core::view::{BendpointsOverride, BoundsOverride};
use strata_core::{Command, Editor, Model};
use wasm_bindgen::prelude::*;

fn json<T: Serialize>(value: &T) -> String {
    serde_json::to_string(value).expect("query results serialize")
}

/// The element and relationship types, with their layers and aspects.
#[wasm_bindgen]
pub fn metamodel() -> String {
    json(&strata_core::metamodel())
}

/// The core's version, shown by the app.
#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// What the library shows of a model's file (`Overview`), read without keeping it open. Throws as `Session.load` does when the bytes
/// are not a model strata opens.
#[wasm_bindgen]
pub fn overview(bytes: Vec<u8>) -> Result<String, JsError> {
    Ok(json(&Editor::load(bytes).map_err(error)?.overview()))
}

/// The file's bytes with one of the model's own properties set (an empty value removes it): how
/// the library edits a model's status, owner and tags without opening it.
#[wasm_bindgen(js_name = setModelProperty)]
pub fn set_model_property(bytes: Vec<u8>, key: &str, value: &str) -> Result<Vec<u8>, JsError> {
    let mut editor = Editor::load(bytes).map_err(error)?;
    editor.set_model_property(key, value).map_err(error)?;
    Ok(editor.save())
}

/// An open model. The core keeps the document, its index and the undo history between calls;
/// queries return JSON, `null` when an id is not what the query needs. Commands, undo and redo
/// return an `Outcome` (what changed, the history's state).
#[wasm_bindgen]
pub struct Session {
    editor: Editor,
}

/// An image's bytes and media type (`Session.image`).
#[wasm_bindgen]
pub struct Image {
    bytes: Vec<u8>,
    media_type: &'static str,
}

#[wasm_bindgen]
impl Image {
    #[wasm_bindgen(getter)]
    pub fn bytes(&self) -> Vec<u8> {
        self.bytes.clone()
    }

    #[wasm_bindgen(getter, js_name = mediaType)]
    pub fn media_type(&self) -> String {
        self.media_type.to_string()
    }
}

/// Any ZIP file, read for its files: a vendor's icon set the user downloaded.
#[wasm_bindgen]
pub struct Zip {
    zip: strata_core::archive::Zip,
}

#[wasm_bindgen]
impl Zip {
    /// Throws when the bytes are not a ZIP file strata reads.
    pub fn read(bytes: Vec<u8>) -> Result<Zip, JsError> {
        Ok(Zip {
            zip: strata_core::archive::Zip::read(bytes).map_err(error)?,
        })
    }

    /// Its files' names (`string[]`), in file order.
    pub fn names(&self) -> String {
        json(&self.zip.names())
    }

    /// A file's bytes; `undefined` when there is none or it does not inflate.
    pub fn file(&self, name: &str) -> Option<Vec<u8>> {
        self.zip.file(name)
    }
}

/// A ZIP file being written: files added in order, then `finish` gives its bytes (the exported
/// pictures of every view).
#[wasm_bindgen]
#[derive(Default)]
pub struct ZipWriter {
    entries: Vec<(String, Vec<u8>)>,
}

/// `[year, month, day, hour, minute, second]` from the web as a ZIP date; None when empty.
fn dos_time(now: &[u32]) -> Option<DosTime> {
    match *now {
        [y, mo, d, h, mi, s] => Some(DosTime::new(y, mo, d, h, mi, s)),
        _ => None,
    }
}

#[wasm_bindgen]
impl ZipWriter {
    #[wasm_bindgen(constructor)]
    pub fn new() -> ZipWriter {
        ZipWriter::default()
    }

    /// Adds a file; `name` may hold folders (`views/one.png`).
    pub fn add(&mut self, name: &str, bytes: Vec<u8>) {
        self.entries.push((name.to_string(), bytes));
    }

    /// The ZIP file, its entries dated `now` (year, month, day, hour, minute, second; empty for
    /// 1980-01-01, as `Session.save` takes it).
    pub fn finish(&self, now: &[u32]) -> Vec<u8> {
        let entries: Vec<(&str, &[u8])> = self
            .entries
            .iter()
            .map(|(n, b)| (n.as_str(), b.as_slice()))
            .collect();
        strata_core::archive::zip(&entries, dos_time(now))
    }
}

/// Whether the bytes are an Archi template (`.architemplate`), to open with
/// `Session.fromTemplate`.
#[wasm_bindgen(js_name = isTemplate)]
pub fn is_template(bytes: &[u8]) -> bool {
    strata_core::template::is_template(bytes)
}

fn seed(hi: u32, lo: u32) -> u64 {
    (u64::from(hi) << 32) | u64::from(lo)
}

fn error(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

#[wasm_bindgen]
impl Session {
    /// Opens a model from a file's bytes: plain XML or Archi's archive format. Throws with a
    /// readable message (with line and column for malformed XML) for damaged archives, pre-4.0
    /// models and anything not a model.
    /// `seed_hi` and `seed_lo` seed the generator of new ids: pass random bits
    /// (`crypto.getRandomValues`), so two sessions never make the same id.
    pub fn load(bytes: Vec<u8>, seed_hi: u32, seed_lo: u32) -> Result<Session, JsError> {
        let mut editor = Editor::load(bytes).map_err(error)?;
        editor.seed_ids(seed(seed_hi, seed_lo));
        Ok(Session { editor })
    }

    /// A new empty model, as Archi's File › New › Empty Model makes it: unsaved and clean.
    #[wasm_bindgen(js_name = newModel)]
    pub fn new_model(seed_hi: u32, seed_lo: u32) -> Session {
        Session {
            editor: Editor::new_model(seed(seed_hi, seed_lo)),
        }
    }

    /// A copy of a model file (a starter) with new ids for everything, as Archi copies a
    /// template: unsaved and clean. Throws as `load` does.
    #[wasm_bindgen(js_name = copyOf)]
    pub fn copy_of(bytes: Vec<u8>, seed_hi: u32, seed_lo: u32) -> Result<Session, JsError> {
        Ok(Session {
            editor: Editor::copy_of(bytes, seed(seed_hi, seed_lo)).map_err(error)?,
        })
    }

    /// A new model from an Archi template (`.architemplate`), as Archi makes one: the
    /// template's model with new ids and "(new) " before its name. Throws with a readable
    /// message when the template or its model cannot be read.
    #[wasm_bindgen(js_name = fromTemplate)]
    pub fn from_template(bytes: Vec<u8>, seed_hi: u32, seed_lo: u32) -> Result<Session, JsError> {
        Ok(Session {
            editor: Editor::from_template(bytes, seed(seed_hi, seed_lo)).map_err(error)?,
        })
    }

    fn model(&self) -> &Model {
        self.editor.model()
    }

    /// Whether the file was opened as Archi's archive format (a ZIP with `model.xml` and
    /// images). It is saved as one again, even with no image left.
    #[wasm_bindgen(js_name = isArchive)]
    pub fn is_archive(&self) -> bool {
        self.editor.is_archive()
    }

    /// Whether `save` writes an archive: the file was one, or the model now refers to an image
    /// it holds (a plain model that gains its first image becomes an archive, as in Archi).
    #[wasm_bindgen(js_name = savesAsArchive)]
    pub fn saves_as_archive(&self) -> bool {
        self.editor.saves_as_archive()
    }

    /// The images the model holds (`ArchiveImage[]`): the archive's and those added.
    pub fn images(&self) -> String {
        json(&self.editor.images())
    }

    /// Adds an image file's bytes (as Archi's "Choose image" does) and returns its path,
    /// `images/_….png`, to give a specialization (`setProfileImage`). Bytes the model already
    /// holds give that image's path. Throws when the bytes are not an image Archi shows. No
    /// byte of the model changes until something refers to it.
    #[wasm_bindgen(js_name = addImage)]
    pub fn add_image(&mut self, bytes: Vec<u8>, file_name: &str) -> Result<String, JsError> {
        let name = (!file_name.is_empty()).then_some(file_name);
        self.editor.add_image(bytes, name).map_err(error)
    }

    /// Imports specializations (`picks`, a JSON `ProfilePick[]`: name, concept type and,
    /// optionally, an image this session holds to use instead) from another model's bytes, a
    /// pack or any model, merged by name and type in one undo step (`ImportResult`). Throws
    /// when the source is not a model or lacks a pick.
    #[wasm_bindgen(js_name = importProfiles)]
    pub fn import_profiles(&mut self, source: Vec<u8>, picks: &str) -> Result<String, JsError> {
        let picks: Vec<strata_core::commands::NewProfile> =
            serde_json::from_str(picks).map_err(error)?;
        Ok(json(
            &self.editor.import_profiles(source, &picks).map_err(error)?,
        ))
    }

    /// Holds an image read from the `images` folder beside a plain model, under the path the
    /// model refers to it by (desktop). False when ignored.
    #[wasm_bindgen(js_name = loadImage)]
    pub fn load_image(&mut self, path: &str, bytes: Vec<u8>) -> bool {
        self.editor.load_image(path, bytes)
    }

    /// The images the model refers to (`string[]`), for reading them from an `images` folder.
    #[wasm_bindgen(js_name = imagePaths)]
    pub fn image_paths(&self) -> String {
        json(&self.model().image_paths())
    }

    /// For a model beside a `.git` folder: the plain XML (as `save` would write it without
    /// images); write the images (`imagePaths`, bytes from `image`) under `images/` beside it.
    #[wasm_bindgen(js_name = savePlain)]
    pub fn save_plain(&self) -> Vec<u8> {
        self.editor.save_with_images_folder().0
    }

    /// An image the model refers to (an archive entry, as `ViewNode.image` and
    /// `ProfileData.image` name it): its bytes and media type. `undefined` when the archive has
    /// no such entry or it is not an image a browser shows.
    pub fn image(&self, path: &str) -> Option<Image> {
        let bytes = self.editor.image(path)?;
        let media_type = strata_core::archive::media_type(&bytes)?;
        Some(Image { bytes, media_type })
    }

    /// The model's specializations (`ProfileData[]`), in file order.
    pub fn profiles(&self) -> String {
        json(&self.model().profile_list())
    }

    /// The concepts that have a specialization (`ItemRef[]`); `null` for another id.
    #[wasm_bindgen(js_name = profileUses)]
    pub fn profile_uses(&self, id: &str) -> String {
        json(&self.model().profile_uses(id))
    }

    /// The model's name, version and counts (`ModelSummary`).
    pub fn summary(&self) -> String {
        json(&self.model().summary())
    }

    /// The metamodel (`Metamodel`); the same for every model.
    pub fn metamodel(&self) -> String {
        metamodel()
    }

    /// The rows inside a folder (`TreeItem[]`); the top-level folders for an empty id.
    #[wasm_bindgen(js_name = folderChildren)]
    pub fn folder_children(&self, id: &str) -> String {
        json(&self.model().folder_children((!id.is_empty()).then_some(id)))
    }

    /// A view ready to draw (`ViewData`).
    pub fn view(&self, id: &str) -> String {
        json(&self.model().view(id))
    }

    /// An element or relationship for the inspector (`ConceptData`).
    pub fn concept(&self, id: &str) -> String {
        json(&self.model().concept(id))
    }

    /// Concepts and views by name, best first (`SearchHit[]`).
    pub fn search(&self, query: &str, limit: usize) -> String {
        json(&self.model().search(query, limit))
    }

    /// The relationship matrix `query` (a JSON `MatrixQuery`) asks for (`Matrix`).
    pub fn matrix(&self, query: &str) -> Result<String, JsError> {
        let query: strata_core::matrix::MatrixQuery = serde_json::from_str(query).map_err(error)?;
        Ok(json(&self.model().matrix(&query)))
    }

    /// The names a find matches (`query`: a JSON `FindQuery`), in tree or view order
    /// (`FindHit[]`).
    pub fn find(&self, query: &str) -> Result<String, JsError> {
        let query: strata_core::find::FindQuery = serde_json::from_str(query).map_err(error)?;
        Ok(json(&self.model().find(&query)))
    }

    /// The folder ids from the top level down to the one holding `id` (`string[]`).
    pub fn locate(&self, id: &str) -> String {
        json(&self.model().locate(id))
    }

    /// The validator's report (`Report`): invalid relationships, broken references and
    /// connections, misplaced concepts, empty views, specialization problems with their fixes. Kept between edits that cannot change it
    /// (an outcome's `revalidate` says whether one may have).
    pub fn problems(&mut self) -> String {
        json(self.editor.problems())
    }

    /// What a connection from the diagram object or connection `part` may reach in `view`
    /// (`ConnectOptions`): the relationship types allowed to and from every other object and
    /// connection, and to and from a new element of each type. `null` for a part that cannot
    /// start a relationship.
    #[wasm_bindgen(js_name = connectOptions)]
    pub fn connect_options(&self, view: &str, part: &str) -> String {
        json(&self.model().connect_options(view, part))
    }

    /// The objects and connections of its view that one end (`"source"` or `"target"`) of
    /// `connection` may be moved to (`string[]`); `null` when it is not a connection.
    #[wasm_bindgen(js_name = reconnectOptions)]
    pub fn reconnect_options(&self, connection: &str, end: &str) -> Result<String, JsError> {
        let end: End =
            serde_json::from_value(serde_json::Value::String(end.into())).map_err(error)?;
        Ok(json(&self.model().reconnect_options(connection, end)))
    }

    /// The nested relationships Archi offers when the diagram objects `children` (a JSON
    /// `string[]`) are put inside the element box `parent` (`NestedChoice[]`): only the children
    /// that are offered one.
    #[wasm_bindgen(js_name = nestedChoices)]
    pub fn nested_choices(&self, parent: &str, children: &str) -> String {
        let children: Vec<String> = serde_json::from_str(children).unwrap_or_default();
        json(&self.model().nested_choices(parent, &children))
    }

    /// Archi's copy of diagram objects and connections (`ids`, a JSON `string[]`) of one view,
    /// with the connections between them and the concepts they show (`Snapshot`), to hand to a
    /// `paste` command later, in this model or another; `null` when nothing can be copied.
    #[wasm_bindgen(js_name = copySnapshot)]
    pub fn copy_snapshot(&self, ids: &str) -> Result<String, JsError> {
        let ids: Vec<String> = serde_json::from_str(ids).map_err(error)?;
        Ok(json(&self.model().copy_snapshot(&ids)))
    }

    /// The relationship types allowed between two concepts (or the concepts two diagram parts
    /// show), each way (`Masks`); `null` when either is not a concept.
    #[wasm_bindgen(js_name = relationshipsBetween)]
    pub fn relationships_between(&self, a: &str, b: &str) -> String {
        let m = self.model();
        let concept = |id: &str| {
            let n = m.by_id(id)?;
            m.concept_type(n)
                .map(|_| n)
                .or_else(|| m.connectable_concept(n))
        };
        json(
            &concept(a)
                .zip(concept(b))
                .map(|(a, b)| m.masks_between(a, b)),
        )
    }

    /// The file's bytes: identical to the loaded bytes until something is edited. `now` is the
    /// local date and time `[year, month, day, hour, minute, second]` (month from 1), which
    /// dates a rewritten `model.xml` in an archive as Archi dates it; empty leaves the date.
    pub fn save(&self, now: &[u32]) -> Vec<u8> {
        self.editor.save_at(dos_time(now))
    }

    /// Runs a command (`Command` as JSON) and returns its `Outcome`. `now` is `Date.now()`:
    /// arrow-key nudges within 500 ms of each other merge into one undo entry. Throws with a
    /// readable message when the command is refused; nothing changed then.
    pub fn execute(&mut self, command: &str, now: f64) -> Result<String, JsError> {
        let command: Command = serde_json::from_str(command).map_err(error)?;
        Ok(json(&self.editor.execute(&command, now).map_err(error)?))
    }

    /// Undoes the last command: its `Outcome`, or `null` when there is nothing to undo.
    pub fn undo(&mut self) -> String {
        json(&self.editor.undo())
    }

    /// Redoes the last undone command: its `Outcome`, or `null`.
    pub fn redo(&mut self) -> String {
        json(&self.editor.redo())
    }

    /// The undo history's state (`HistoryState`).
    pub fn history(&self) -> String {
        json(&self.editor.history())
    }

    /// The bytes from `save` are now on disk: the model is clean. Returns `HistoryState`.
    #[wasm_bindgen(js_name = markSaved)]
    pub fn mark_saved(&mut self) -> String {
        json(&self.editor.mark_saved())
    }

    /// What deleting these concepts or views (`string[]`) would take with it (`DeleteImpact`).
    #[wasm_bindgen(js_name = deleteImpact)]
    pub fn delete_impact(&self, ids: &str) -> Result<String, JsError> {
        let ids: Vec<String> = serde_json::from_str(ids).map_err(error)?;
        Ok(json(&self.model().delete_impact(&ids).map_err(error)?))
    }

    /// Routes of the connections that move while objects (`BoundsOverride[]`) are dragged or
    /// resized in a view, or connections' bendpoints (`BendpointsOverride[]`) are
    /// (`RouteUpdate[]`). Called every frame of a drag.
    pub fn routes(&self, view: &str, moved: &str, bent: &str) -> Result<String, JsError> {
        let moved: Vec<BoundsOverride> = serde_json::from_str(moved).map_err(error)?;
        let bent: Vec<BendpointsOverride> = serde_json::from_str(bent).map_err(error)?;
        Ok(json(&self.model().routes(view, &moved, &bent)))
    }
}
