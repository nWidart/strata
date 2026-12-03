//! wasm-bindgen surface for the web app. JSON out, bytes in and out (see web/src/model.ts).

use strata_core::Model;
use wasm_bindgen::prelude::*;

/// The element and relationship types, with their layers and aspects.
#[wasm_bindgen]
pub fn metamodel() -> String {
    serde_json::to_string(&strata_core::metamodel()).expect("metamodel serializes")
}

/// The core's version, shown by the app.
#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// An open model. The core keeps the document and its index between calls; later milestones
/// add queries and commands here.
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

    /// The model's name, version and counts, as JSON (`ModelSummary` in web/src/model.ts).
    pub fn summary(&self) -> String {
        serde_json::to_string(&self.model.summary()).expect("summary serializes")
    }

    /// The file's bytes: identical to the loaded bytes until something is edited.
    pub fn save(&self) -> Vec<u8> {
        self.model.save()
    }
}
