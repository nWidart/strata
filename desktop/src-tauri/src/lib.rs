//! strata desktop: the web app in a native window.
//!
//! M0 shell only. Opening, saving and watching `.archimate` files (as bytes, line endings
//! untouched), recents and the updater arrive with milestones M2 and M3, ported from umlaut's
//! desktop app (see POC-PLAN.md).

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .run(tauri::generate_context!())
        .expect("error while running the strata desktop app");
}

#[cfg(test)]
mod tests {
    #[test]
    fn config_names_the_app() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid JSON");
        assert_eq!(conf["productName"], "strata");
        assert_eq!(conf["identifier"], "io.github.nwidart.strata");
    }
}
