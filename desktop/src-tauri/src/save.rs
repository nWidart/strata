//! Writing a model file so that it is never left half written.
//!
//! The bytes go to a temporary file next to the target (same directory, so same file system),
//! are flushed to disk, and only then renamed over the target. A crash, a full disk or a failed
//! write leaves the original file as it was; other programs (Archi, git, the watcher) only ever
//! see the old file or the complete new one. Bytes are written exactly as given.

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Makes temporary names unique within this process; the pid makes them unique across processes.
static COUNTER: AtomicU64 = AtomicU64::new(0);

/// Replaces `path` with `bytes`, atomically. An existing file keeps its permissions, and a
/// symbolic link keeps pointing to the saved file (the file it points to is replaced, not the
/// link). On error the temporary file is removed and the original is untouched.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_owned());
    let tmp = temp_path(&target)?;
    let result = write_new(&tmp, &target, bytes).and_then(|()| fs::rename(&tmp, &target));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// `.{name}.strata-{pid}-{n}.tmp` in the target's directory: hidden, and recognisably ours.
fn temp_path(target: &Path) -> io::Result<PathBuf> {
    let name = target.file_name().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "the path does not name a file")
    })?;
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp = format!(
        ".{}.strata-{}-{n}.tmp",
        name.to_string_lossy(),
        std::process::id()
    );
    Ok(target.with_file_name(tmp))
}

fn write_new(tmp: &Path, target: &Path, bytes: &[u8]) -> io::Result<()> {
    // `create_new`: never write through a file (or link) that happens to have this name.
    let file = OpenOptions::new().write(true).create_new(true).open(tmp)?;
    let mut out = BufWriter::new(file);
    out.write_all(bytes)?;
    let file = out.into_inner().map_err(io::IntoInnerError::into_error)?;
    keep_permissions(target, &file)?;
    file.sync_all()
}

/// The saved file keeps the original's mode (a model shared as 0o640 stays 0o640).
#[cfg(unix)]
fn keep_permissions(target: &Path, file: &File) -> io::Result<()> {
    match fs::metadata(target) {
        Ok(meta) => file.set_permissions(meta.permissions()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

#[cfg(not(unix))]
fn keep_permissions(_target: &Path, _file: &File) -> io::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// CRLF line endings and bytes that are not valid UTF-8 survive untouched.
    const BYTES: &[u8] = b"<?xml version=\"1.0\"?>\r\n<model name=\"caf\xe9\"/>\r\n\xff\xfe\0";

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn writes_a_new_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new.archimate");
        write_atomic(&path, BYTES).unwrap();
        assert_eq!(fs::read(&path).unwrap(), BYTES);
        assert_eq!(
            names(dir.path()),
            ["new.archimate"],
            "no temporary file left"
        );
    }

    #[test]
    fn replaces_a_file_with_the_exact_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.archimate");
        fs::write(&path, "old content, longer than the new one ............").unwrap();
        write_atomic(&path, BYTES).unwrap();
        assert_eq!(fs::read(&path).unwrap(), BYTES);
        write_atomic(&path, b"").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"");
        assert_eq!(names(dir.path()), ["a.archimate"], "no temporary file left");
    }

    #[test]
    fn fails_without_a_trace() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing").join("a.archimate");
        assert!(write_atomic(&missing, BYTES).is_err(), "folder missing");

        // Renaming a file over a folder fails after the temporary file is written.
        let folder = dir.path().join("folder.archimate");
        fs::create_dir(&folder).unwrap();
        assert!(write_atomic(&folder, BYTES).is_err(), "target is a folder");
        assert!(folder.is_dir());
        assert_eq!(
            names(dir.path()),
            ["folder.archimate"],
            "no temporary file left"
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_save_leaves_the_original_intact() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.archimate");
        fs::write(&path, BYTES).unwrap();
        // A read-only folder: the temporary file cannot be created.
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o555)).unwrap();
        let result = write_atomic(&path, b"new");
        fs::set_permissions(dir.path(), fs::Permissions::from_mode(0o755)).unwrap();
        assert!(result.is_err());
        assert_eq!(fs::read(&path).unwrap(), BYTES);
        assert_eq!(names(dir.path()), ["a.archimate"], "no temporary file left");
    }

    #[cfg(unix)]
    #[test]
    fn keeps_the_file_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.archimate");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        write_atomic(&path, BYTES).unwrap();
        let mode = fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o640);
    }

    #[cfg(unix)]
    #[test]
    fn saves_through_a_symbolic_link() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real.archimate");
        let link = dir.path().join("link.archimate");
        fs::write(&real, "old").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        write_atomic(&link, BYTES).unwrap();
        assert!(
            fs::symlink_metadata(&link)
                .unwrap()
                .file_type()
                .is_symlink()
        );
        assert_eq!(fs::read(&real).unwrap(), BYTES);
    }
}
