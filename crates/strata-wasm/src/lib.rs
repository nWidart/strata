//! wasm-bindgen surface for the web app. JSON out (see web/src/model.ts).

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
