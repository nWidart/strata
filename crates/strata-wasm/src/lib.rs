//! wasm-bindgen surface for the web app. JSON out, bytes in and out (see web/src/model.ts).

use serde::Serialize;
use strata_core::Model;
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

/// An open model. The core keeps the document and its index between calls; queries return
/// JSON, `null` when an id is not what the query needs.
#[wasm_bindgen]
pub struct Session {
    model: Model,
}

#[wasm_bindgen]
impl Session {
    /// Opens a model from a file's bytes. Throws with a readable message (with line and
    /// column for malformed XML) for archives, pre-4.0 models and anything not a model.
    pub fn load(bytes: Vec<u8>) -> Result<Session, JsError> {
        let model = Model::load(bytes).map_err(|e| JsError::new(&e.to_string()))?;
        Ok(Session { model })
    }

    /// The model's name, version and counts (`ModelSummary`).
    pub fn summary(&self) -> String {
        json(&self.model.summary())
    }

    /// The metamodel (`Metamodel`); the same for every model.
    pub fn metamodel(&self) -> String {
        metamodel()
    }

    /// The rows inside a folder (`TreeItem[]`); the top-level folders for an empty id.
    #[wasm_bindgen(js_name = folderChildren)]
    pub fn folder_children(&self, id: &str) -> String {
        json(&self.model.folder_children((!id.is_empty()).then_some(id)))
    }

    /// A view ready to draw (`ViewData`).
    pub fn view(&self, id: &str) -> String {
        json(&self.model.view(id))
    }

    /// An element or relationship for the inspector (`ConceptData`).
    pub fn concept(&self, id: &str) -> String {
        json(&self.model.concept(id))
    }

    /// Concepts and views by name, best first (`SearchHit[]`).
    pub fn search(&self, query: &str, limit: usize) -> String {
        json(&self.model.search(query, limit))
    }

    /// The folder ids from the top level down to the one holding `id` (`string[]`).
    pub fn locate(&self, id: &str) -> String {
        json(&self.model.locate(id))
    }

    /// Dangling references and duplicate ids (`Problem[]`).
    pub fn problems(&self) -> String {
        json(&self.model.problems())
    }

    /// The file's bytes: identical to the loaded bytes until something is edited.
    pub fn save(&self) -> Vec<u8> {
        self.model.save()
    }
}
