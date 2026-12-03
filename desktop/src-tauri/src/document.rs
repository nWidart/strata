//! The open model file: where it lives and the exact bytes we last read from it. Comparing the
//! disk with those bytes tells a real change by another program from a spurious watch event,
//! whatever order or number of events the OS delivers. Bytes are never converted: line endings
//! and encoding stay as they are (the web app's core needs them untouched). Our own saves record
//! the bytes they write, so the watcher does not report them as changes by another program.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::save::write_atomic;

#[derive(Debug, Default)]
pub struct Document {
    path: Option<PathBuf>,
    /// Exact bytes we last read from or wrote to `path`.
    disk: Option<Vec<u8>>,
    /// The model has unsaved changes (the web app says so).
    pub dirty: bool,
    /// What the web app shows ("Business Process View — Archisurance"): the window's title,
    /// in place of the file name.
    pub name: Option<String>,
}

impl Document {
    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    /// Window title: what the web app shows (else the file name) and the app name, behind a
    /// dot when there are unsaved changes.
    pub fn title(&self) -> String {
        let mark = if self.dirty { "• " } else { "" };
        match (&self.name, &self.path) {
            (Some(n), _) if !n.is_empty() => format!("{mark}{n} — strata"),
            (_, Some(p)) => format!("{mark}{} — strata", display_name(p)),
            _ => format!("{mark}strata"),
        }
    }

    /// The web app shows another file (already read) or none.
    pub fn show(&mut self, path: Option<&Path>) {
        if self.path.as_deref() == path {
            return;
        }
        let disk = path.and_then(|p| fs::read(p).ok());
        *self = Document {
            path: path.map(Path::to_owned),
            disk,
            dirty: false,
            name: None,
        };
    }

    /// Writes `bytes` exactly to `path` (the open file, or a new one for "Save As", which then
    /// becomes the document). The caller holds the lock the watcher callback takes, so by the time
    /// the callback runs, `disk` holds these bytes and our own save is not reported as a change.
    /// On error nothing changes, on disk or here.
    pub fn save(&mut self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        write_atomic(path, bytes)?;
        self.path = Some(path.to_owned());
        self.disk = Some(bytes.to_owned());
        Ok(())
    }

    /// Called when the file may have changed on disk. True only when its bytes differ from what
    /// we last read, so repeated or spurious events are ignored. An unreadable file (deleted, or
    /// half way through another program's atomic save) is not a change: a later event brings
    /// the new content.
    pub fn disk_changed(&mut self) -> bool {
        let Some(path) = self.path.as_deref() else {
            return false;
        };
        let Ok(bytes) = fs::read(path) else {
            return false;
        };
        if self.disk.as_deref() == Some(bytes.as_slice()) {
            return false;
        }
        self.disk = Some(bytes);
        true
    }
}

pub fn display_name(path: &Path) -> String {
    path.file_name().map_or_else(
        || path.display().to_string(),
        |n| n.to_string_lossy().into_owned(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const MODEL: &[u8] = b"<?xml version=\"1.0\"?>\r\n<archimate:model/>\r\n";

    #[test]
    fn names_the_window_after_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("crlf.archimate");
        fs::write(&path, MODEL).unwrap();
        let mut doc = Document::default();
        doc.show(Some(&path));
        assert_eq!(doc.path(), Some(path.as_path()));
        assert_eq!(doc.title(), "crlf.archimate — strata");
        assert_eq!(Document::default().title(), "strata");
    }

    #[test]
    fn names_the_window_after_what_the_app_shows() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("archisurance.archimate");
        fs::write(&path, MODEL).unwrap();
        let mut doc = Document::default();
        doc.show(Some(&path));
        doc.name = Some("Business Process View — Archisurance".into());
        assert_eq!(doc.title(), "Business Process View — Archisurance — strata");
        doc.dirty = true;
        assert_eq!(
            doc.title(),
            "• Business Process View — Archisurance — strata"
        );
        doc.name = None;
        assert_eq!(doc.title(), "• archisurance.archimate — strata");
        // Another file starts without the old name.
        doc.name = Some("x".into());
        doc.show(None);
        assert_eq!(doc.title(), "strata");
    }

    #[test]
    fn reports_real_changes_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.archimate");
        fs::write(&path, MODEL).unwrap();
        let mut doc = Document::default();
        doc.show(Some(&path));
        assert!(!doc.disk_changed(), "nothing changed since opening");
        // CRLF bytes are compared as they are, never converted.
        fs::write(&path, MODEL).unwrap();
        assert!(!doc.disk_changed(), "same bytes rewritten");
        fs::write(&path, b"<changed/>").unwrap();
        assert!(doc.disk_changed());
        assert!(!doc.disk_changed(), "reported once");
        fs::remove_file(&path).unwrap();
        assert!(!doc.disk_changed(), "a missing file is not a change");
    }

    #[test]
    fn title_marks_unsaved_changes() {
        let mut doc = Document {
            dirty: true,
            ..Document::default()
        };
        assert_eq!(doc.title(), "• strata");
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.archimate");
        doc.save(&path, MODEL).unwrap();
        assert_eq!(doc.title(), "• a.archimate — strata");
        doc.dirty = false;
        assert_eq!(doc.title(), "a.archimate — strata");
    }

    #[test]
    fn own_saves_are_not_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.archimate");
        fs::write(&path, MODEL).unwrap();
        let mut doc = Document::default();
        doc.show(Some(&path));
        let saved = b"<?xml version=\"1.0\"?>\r\n<archimate:model name=\"x\"/>\r\n";
        doc.save(&path, saved).unwrap();
        assert_eq!(fs::read(&path).unwrap(), saved, "bytes written exactly");
        assert!(!doc.disk_changed(), "our own save");
        fs::write(&path, b"<changed/>").unwrap();
        assert!(doc.disk_changed(), "a later write by another program");
    }

    #[test]
    fn save_as_switches_to_the_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("a.archimate");
        let new = dir.path().join("b.archimate");
        fs::write(&old, MODEL).unwrap();
        let mut doc = Document::default();
        doc.show(Some(&old));
        doc.save(&new, b"<b/>").unwrap();
        assert_eq!(doc.path(), Some(new.as_path()));
        assert_eq!(doc.title(), "b.archimate — strata");
        assert_eq!(fs::read(&old).unwrap(), MODEL, "the old file is left alone");
        assert!(!doc.disk_changed());
        fs::write(&old, b"x").unwrap();
        assert!(
            !doc.disk_changed(),
            "the old file is no longer the document"
        );
    }

    #[test]
    fn a_failed_save_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.archimate");
        fs::write(&path, MODEL).unwrap();
        let mut doc = Document::default();
        doc.show(Some(&path));
        let nowhere = dir.path().join("missing").join("b.archimate");
        assert!(doc.save(&nowhere, b"<b/>").is_err());
        assert_eq!(doc.path(), Some(path.as_path()));
        fs::write(&path, b"<changed/>").unwrap();
        assert!(doc.disk_changed(), "still compares with what was read");
    }

    #[test]
    fn showing_another_file_or_none() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.archimate");
        fs::write(&path, MODEL).unwrap();
        let mut doc = Document::default();
        doc.show(Some(&path));
        assert!(!doc.disk_changed(), "read when shown");
        doc.show(None);
        assert_eq!(doc.path(), None);
        fs::write(&path, b"x").unwrap();
        assert!(!doc.disk_changed(), "nothing shown, nothing watched");
    }
}
