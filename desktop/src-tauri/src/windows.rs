//! The app's windows, one model each, as document apps on the Mac work: a model opens in the
//! window that asked when it shows nothing yet, else in a new window; a model already open in a
//! window brings that window to the front instead of opening a second copy. Each window has its
//! own editing session (the web app's core), file, watch, title and unsaved-changes state.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use crate::document::Document;
use crate::recent::canonical;
use crate::watch::FileWatch;

/// One window's state.
#[derive(Default)]
pub struct Window {
    pub doc: Document,
    pub watch: Option<FileWatch>,
    /// The web app shows a model (one without a file too, such as the sample), not the start
    /// screen.
    pub open: bool,
    /// The web app has started and listens for events.
    pub started: bool,
    /// File to open once the web app has started.
    pub pending: Option<PathBuf>,
    /// The web app has asked about unsaved changes: close without asking again.
    pub force_close: bool,
}

/// Where a model asked for opens.
#[derive(Debug, PartialEq, Eq)]
pub enum Route {
    /// Already open in this window: bring it to the front.
    Focus(String),
    /// In the window that asked, which shows nothing yet.
    Here,
    /// In a new window.
    New,
}

#[derive(Default)]
pub struct Windows {
    by_label: BTreeMap<String, Window>,
    /// Labels given so far, for the next one.
    count: u32,
}

impl Windows {
    /// Registers the window labelled `label`, as it is built.
    pub fn insert(&mut self, label: &str) -> &mut Window {
        self.by_label.entry(label.to_string()).or_default()
    }

    /// The window labelled `label`; `None` once it is gone.
    pub fn get(&mut self, label: &str) -> Option<&mut Window> {
        self.by_label.get_mut(label)
    }

    pub fn find(&self, label: &str) -> Option<&Window> {
        self.by_label.get(label)
    }

    pub fn remove(&mut self, label: &str) {
        self.by_label.remove(label);
    }

    /// Registers a new window, with the file it should open first, and returns its label
    /// (`window-<n>`, which `capabilities/default.json` lets call the app).
    pub fn add(&mut self, pending: Option<PathBuf>) -> String {
        self.count += 1;
        let label = format!("window-{}", self.count);
        self.insert(&label).pending = pending;
        label
    }

    /// Where `path` opens when `target` (the window that asked, or the focused one) asks. Paths
    /// are compared resolved (links, `..`), as the recent files keep them.
    pub fn route(&self, path: &Path, target: Option<&str>) -> Route {
        let path = canonical(path);
        let same = |p: Option<&Path>| p.is_some_and(|p| canonical(p) == path);
        let showing = self
            .by_label
            .iter()
            .find(|(_, w)| w.open && same(w.doc.path()) || same(w.pending.as_deref()));
        if let Some((label, _)) = showing {
            return Route::Focus(label.clone());
        }
        match target.and_then(|t| self.by_label.get(t)) {
            Some(w) if !w.open && w.pending.is_none() => Route::Here,
            _ => Route::New,
        }
    }

    /// Whether a window shows `path`, or a file inside it when it is a folder.
    pub fn shows_within(&self, path: &Path) -> bool {
        let path = canonical(path);
        self.by_label.values().any(|w| {
            w.doc
                .path()
                .is_some_and(|p| canonical(p).starts_with(&path))
        })
    }

    /// The first window with unsaved changes that has not been asked about them yet.
    pub fn next_unsaved(&self) -> Option<&str> {
        self.by_label
            .iter()
            .find(|(_, w)| w.doc.dirty && !w.force_close)
            .map(|(label, _)| label.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn showing(w: &mut Windows, label: &str, path: Option<&Path>) {
        let win = w.insert(label);
        win.doc.show(path);
        win.open = true;
    }

    #[test]
    fn a_model_opens_in_an_empty_window_else_a_new_one() {
        let mut w = Windows::default();
        w.insert("main");
        let a = Path::new("/nowhere/a.archimate");
        assert_eq!(w.route(a, Some("main")), Route::Here);
        showing(&mut w, "main", Some(a));
        let b = Path::new("/nowhere/b.archimate");
        assert_eq!(w.route(b, Some("main")), Route::New);
        assert_eq!(w.route(b, None), Route::New);
        // A model without a file (the sample) fills the window too.
        let mut w = Windows::default();
        showing(&mut w, "main", None);
        assert_eq!(w.route(b, Some("main")), Route::New);
    }

    #[test]
    fn a_model_already_open_brings_its_window_forward() {
        let mut w = Windows::default();
        let a = Path::new("/nowhere/a.archimate");
        showing(&mut w, "main", Some(a));
        let label = w.add(None);
        assert_eq!(label, "window-1");
        assert_eq!(w.route(a, Some(&label)), Route::Focus("main".into()));
        // Also while a new window is still starting with it.
        let b = Path::new("/nowhere/b.archimate");
        let next = w.add(Some(b.into()));
        assert_eq!(w.route(b, Some("window-1")), Route::Focus(next));
        // A window back in the library is free again.
        w.insert("main").open = false;
        assert_eq!(w.route(a, Some("main")), Route::Here);
    }

    #[test]
    fn the_same_file_reached_another_way_is_already_open() {
        let dir = std::env::temp_dir().join(format!("strata-windows-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let file = dir.join("m.archimate");
        std::fs::write(&file, b"x").unwrap();
        let mut w = Windows::default();
        showing(&mut w, "main", Some(&file));
        let other = w.add(None);
        let via = dir.join("sub/../m.archimate");
        assert_eq!(w.route(&via, Some(&other)), Route::Focus("main".into()));
        assert_eq!(w.route(&dir.join("n.archimate"), Some(&other)), Route::Here);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_shown_model_or_its_folder_is_in_use() {
        let mut w = Windows::default();
        showing(
            &mut w,
            "main",
            Some(Path::new("/nowhere/lib/payments/a.archimate")),
        );
        assert!(w.shows_within(Path::new("/nowhere/lib/payments/a.archimate")));
        assert!(w.shows_within(Path::new("/nowhere/lib/payments")));
        assert!(w.shows_within(Path::new("/nowhere/lib")));
        assert!(
            !w.shows_within(Path::new("/nowhere/lib/pay")),
            "whole names only"
        );
        assert!(!w.shows_within(Path::new("/nowhere/lib/payments/b.archimate")));
    }

    #[test]
    fn quitting_asks_each_unsaved_window_once() {
        let mut w = Windows::default();
        w.insert("main");
        w.insert("window-1").doc.dirty = true;
        w.insert("window-2").doc.dirty = true;
        assert_eq!(w.next_unsaved(), Some("window-1"));
        w.insert("window-1").force_close = true;
        assert_eq!(w.next_unsaved(), Some("window-2"));
        w.remove("window-2");
        assert_eq!(w.next_unsaved(), None);
    }
}
