//! The open model file: where it lives and the exact bytes we last read from it. Comparing the
//! disk with those bytes tells a real change by another program from a spurious watch event,
//! whatever order or number of events the OS delivers. Bytes are never converted: line endings
//! and encoding stay as they are (the web app's core needs them untouched).

use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Default)]
pub struct Document {
    path: Option<PathBuf>,
    /// Exact bytes we last read from `path`.
    disk: Option<Vec<u8>>,
}

impl Document {
    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    /// Window title: the file name and the app name.
    pub fn title(&self) -> String {
        match &self.path {
            Some(p) => format!("{} — strata", display_name(p)),
            None => "strata".to_owned(),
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
        };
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
