//! The model library: a folder on disk. Its subfolders are the library's folders and its
//! `.archimate` files the models, so the library stays plain files (and works with Git, a sync
//! folder or Archi). Which folder it is, and which models are starred, is kept in a small JSON
//! config file. Ported from umlaut's diagram library.
//!
//! The web app addresses everything by a path relative to the library folder, with `/` between
//! names. Every such path is checked before use, so the web app cannot reach outside the folder.

use std::collections::HashSet;
use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use crate::json_file;
use crate::save::write_atomic;

/// The extension of the files listed as models.
const EXTENSION: &str = "archimate";

#[derive(Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Config {
    root: Option<PathBuf>,
    #[serde(default)]
    starred: Vec<String>,
}

#[derive(Debug, Default)]
pub struct Library {
    config_file: PathBuf,
    default_root: PathBuf,
    config: Config,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Folder,
    Model,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Entry {
    /// Relative to the library folder, `/` between names.
    pub path: String,
    pub kind: Kind,
    /// Milliseconds since the Unix epoch.
    pub modified: f64,
    pub created: f64,
    /// Bytes; 0 for folders.
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Listing {
    /// The library folder, absolute.
    pub root: String,
    pub entries: Vec<Entry>,
    pub starred: Vec<String>,
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(ErrorKind::InvalidInput, message.into())
}

/// A name the library accepts for a folder or file: not empty, not hidden, no separators.
fn check_name(name: &str) -> io::Result<()> {
    if name.trim().is_empty() {
        return Err(invalid("Enter a name."));
    }
    if name.starts_with('.') {
        return Err(invalid("A name cannot start with a dot."));
    }
    if name.contains(['/', '\\', ':', '\0']) {
        return Err(invalid("A name cannot contain / \\ or :"));
    }
    Ok(())
}

fn millis(t: io::Result<SystemTime>) -> Option<f64> {
    let d = t.ok()?.duration_since(SystemTime::UNIX_EPOCH).ok()?;
    Some(d.as_millis() as f64)
}

fn is_model(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(EXTENSION))
}

impl Library {
    /// Loads the config; a missing or unreadable one means the default folder and nothing starred.
    pub fn load(config_file: PathBuf, default_root: PathBuf) -> Self {
        let config = json_file::load(&config_file);
        Library {
            config_file,
            default_root,
            config,
        }
    }

    pub fn root(&self) -> &Path {
        self.config.root.as_deref().unwrap_or(&self.default_root)
    }

    fn save_config(&self) -> io::Result<()> {
        json_file::save(&self.config_file, &self.config)
    }

    /// Uses another folder as the library. Stars belong to the old folder's files and are dropped.
    pub fn set_root(&mut self, root: &Path) -> io::Result<()> {
        if !root.is_dir() {
            return Err(invalid(format!("{} is not a folder.", root.display())));
        }
        self.config = Config {
            root: Some(root.to_owned()),
            starred: Vec::new(),
        };
        self.save_config()
    }

    /// The file or folder at `rel` inside the library. Rejects anything that could leave it.
    pub fn resolve(&self, rel: &str) -> io::Result<PathBuf> {
        let mut path = self.root().to_owned();
        if rel.is_empty() {
            return Ok(path);
        }
        for name in rel.split('/') {
            check_name(name)?;
            path.push(name);
        }
        Ok(path)
    }

    /// The library folder. The default one is created on first use; a chosen one that is gone
    /// is an error (from [`scan`]).
    pub fn prepare_root(&self) -> io::Result<PathBuf> {
        let root = self.root().to_owned();
        if self.config.root.is_none() {
            fs::create_dir_all(&root)?;
        }
        Ok(root)
    }

    /// The listing of `entries` (a [`scan`] of `root`) with its stars. Stars of files deleted or
    /// renamed by other programs are dropped.
    pub fn listing(&mut self, root: &Path, entries: Vec<Entry>) -> io::Result<Listing> {
        let models: HashSet<&str> = entries
            .iter()
            .filter(|e| e.kind == Kind::Model)
            .map(|e| e.path.as_str())
            .collect();
        let before = self.config.starred.len();
        self.config.starred.retain(|s| models.contains(s.as_str()));
        if self.config.starred.len() != before {
            self.save_config()?;
        }
        Ok(Listing {
            root: root.display().to_string(),
            starred: self.config.starred.clone(),
            entries,
        })
    }

    #[cfg(test)]
    fn list(&mut self) -> io::Result<Listing> {
        let root = self.prepare_root()?;
        let entries = scan(&root)?;
        self.listing(&root, entries)
    }

    pub fn create_folder(&self, rel: &str) -> io::Result<()> {
        if rel.is_empty() {
            return Err(invalid("Enter a name."));
        }
        let path = self.resolve(rel)?;
        fs::create_dir(&path).map_err(|e| match e.kind() {
            ErrorKind::AlreadyExists => invalid("A folder or file with that name already exists."),
            _ => e,
        })
    }

    /// Creates `<name>.archimate` in `folder` holding `bytes`, numbering the name if it is
    /// taken (`name 2`). Never replaces a file. Returns the new model's path.
    pub fn create_model(&self, folder: &str, name: &str, bytes: &[u8]) -> io::Result<String> {
        check_name(name)?;
        let dir = self.resolve(folder)?;
        for n in 1.. {
            let file = if n == 1 {
                format!("{name}.{EXTENSION}")
            } else {
                format!("{name} {n}.{EXTENSION}")
            };
            match fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(dir.join(&file))
            {
                Ok(mut f) => {
                    f.write_all(bytes)?;
                    return Ok(join(folder, &file));
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            }
        }
        unreachable!()
    }

    /// Replaces a model's bytes (an edit made from the library, such as its status).
    pub fn write(&self, rel: &str, bytes: &[u8]) -> io::Result<()> {
        let path = self.resolve(rel)?;
        if !path.is_file() || !is_model(&path) {
            return Err(invalid("That model no longer exists."));
        }
        write_atomic(&path, bytes)
    }

    /// Renames or moves a folder or model. Never replaces an existing one. Stars follow.
    pub fn rename(&mut self, from: &str, to: &str) -> io::Result<()> {
        if from.is_empty() || to.is_empty() {
            return Err(invalid("The library folder itself cannot be renamed."));
        }
        if to == from {
            return Ok(());
        }
        if to.starts_with(&format!("{from}/")) {
            return Err(invalid("A folder cannot move into itself."));
        }
        rename_new(&self.resolve(from)?, &self.resolve(to)?)?;
        self.move_stars(from, Some(to))
    }

    /// Moves a folder or model to the system trash, where it can be restored.
    pub fn trash(&mut self, rel: &str) -> io::Result<()> {
        if rel.is_empty() {
            return Err(invalid("The library folder itself cannot be deleted."));
        }
        let path = self.resolve(rel)?;
        trash::delete(&path).map_err(|e| io::Error::other(e.to_string()))?;
        self.move_stars(rel, None)
    }

    pub fn set_starred(&mut self, rel: &str, starred: bool) -> io::Result<()> {
        self.resolve(rel)?;
        self.config.starred.retain(|s| s != rel);
        if starred {
            self.config.starred.push(rel.to_owned());
        }
        self.save_config()
    }

    /// Stars of `from` and of everything under it move to `to`, or go with `None`.
    fn move_stars(&mut self, from: &str, to: Option<&str>) -> io::Result<()> {
        let prefix = format!("{from}/");
        let mut changed = false;
        self.config.starred = std::mem::take(&mut self.config.starred)
            .into_iter()
            .filter_map(|s| {
                let rest = if s == from {
                    Some("")
                } else {
                    s.strip_prefix(&prefix)
                };
                let Some(rest) = rest else { return Some(s) };
                changed = true;
                let to = to?;
                Some(if rest.is_empty() {
                    to.to_owned()
                } else {
                    format!("{to}/{rest}")
                })
            })
            .collect();
        if changed {
            self.save_config()?;
        }
        Ok(())
    }
}

/// Renames `src` to `dst`, never replacing another file or folder.
fn rename_new(src: &Path, dst: &Path) -> io::Result<()> {
    // Case-only renames on case-insensitive disks see the source as the target.
    let same_file = src
        .to_string_lossy()
        .eq_ignore_ascii_case(&dst.to_string_lossy());
    if !same_file && fs::symlink_metadata(dst).is_ok() {
        return Err(invalid("A folder or file with that name already exists."));
    }
    fs::rename(src, dst)
}

fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_owned()
    } else {
        format!("{folder}/{name}")
    }
}

/// Every folder and model under `root`, depth first. Hidden entries, symbolic links and the
/// `images` folder Archi keeps beside a plain model in a Git work tree are skipped.
pub fn scan(root: &Path) -> io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    walk(root, "", &mut entries)?;
    Ok(entries)
}

fn walk(dir: &Path, rel: &str, out: &mut Vec<Entry>) -> io::Result<()> {
    let mut children: Vec<_> = fs::read_dir(dir)?
        .filter_map(Result::ok)
        .map(|c| (c.file_name().to_string_lossy().into_owned(), c))
        .filter(|(name, _)| !name.starts_with('.'))
        .collect();
    children.sort_by(|a, b| a.0.cmp(&b.0));
    let has_model = children.iter().any(|(_, c)| is_model(&c.path()));
    for (name, child) in children {
        if has_model && name == "images" {
            continue;
        }
        // `DirEntry::metadata` does not follow links, which keeps the walk inside the library
        // and free of cycles.
        let Ok(meta) = child.metadata() else { continue };
        let (kind, size) = if meta.is_dir() {
            (Kind::Folder, 0)
        } else if meta.is_file() && is_model(&child.path()) {
            (Kind::Model, meta.len())
        } else {
            continue;
        };
        let path = join(rel, &name);
        let modified = millis(meta.modified()).unwrap_or(0.0);
        out.push(Entry {
            path: path.clone(),
            kind,
            modified,
            created: millis(meta.created()).unwrap_or(modified),
            size,
        });
        if kind == Kind::Folder {
            // An unreadable subfolder is listed, just empty.
            let _ = walk(&child.path(), &path, out);
        }
    }
    Ok(())
}

/// Shows `path` selected in the system's file manager.
pub fn reveal(path: &Path) -> io::Result<()> {
    use std::process::Command;
    #[cfg(target_os = "macos")]
    let status = Command::new("open").arg("-R").arg(path).status();
    #[cfg(target_os = "windows")]
    let status = Command::new("explorer")
        .arg(format!("/select,{}", path.display()))
        .status();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let status = Command::new("xdg-open")
        .arg(path.parent().unwrap_or(path))
        .status();
    status.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn library() -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::load(
            dir.path().join("config/library.json"),
            dir.path().join("lib"),
        );
        (dir, lib)
    }

    fn paths(lib: &mut Library) -> Vec<(String, Kind)> {
        lib.list()
            .unwrap()
            .entries
            .into_iter()
            .map(|e| (e.path, e.kind))
            .collect()
    }

    #[test]
    fn lists_folders_and_models_only() {
        let (_dir, mut lib) = library();
        assert_eq!(paths(&mut lib), [], "default folder created empty");
        let root = lib.root().to_owned();
        fs::create_dir_all(root.join("payments/target")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("payments/images")).unwrap();
        fs::create_dir_all(root.join("images")).unwrap();
        fs::write(root.join("payments/landscape.archimate"), "<model/>").unwrap();
        fs::write(root.join("payments/images/_1.png"), "").unwrap();
        fs::write(root.join("payments/target/Gateway.ARCHIMATE"), "").unwrap();
        fs::write(root.join("notes.txt"), "").unwrap();
        fs::write(root.join("model.xml"), "").unwrap();
        fs::write(root.join(".hidden.archimate"), "").unwrap();
        assert_eq!(
            paths(&mut lib),
            [
                ("images".into(), Kind::Folder),
                ("payments".into(), Kind::Folder),
                ("payments/landscape.archimate".into(), Kind::Model),
                ("payments/target".into(), Kind::Folder),
                ("payments/target/Gateway.ARCHIMATE".into(), Kind::Model),
            ],
            "an images folder beside a model is Archi's, not a library folder"
        );
        let listing = lib.list().unwrap();
        let model = listing
            .entries
            .iter()
            .find(|e| e.path == "payments/landscape.archimate")
            .unwrap();
        assert_eq!(model.size, 8);
        assert!(model.modified > 0.0);
    }

    #[test]
    fn paths_stay_inside_the_library() {
        let (_dir, lib) = library();
        for bad in [
            "..",
            "a/../../x",
            "/etc/passwd",
            "a//b",
            ".git/config",
            "a\\b",
            "C:x",
            ".",
        ] {
            assert!(lib.resolve(bad).is_err(), "{bad}");
        }
        assert_eq!(
            lib.resolve("a/b c.archimate").unwrap(),
            lib.root().join("a").join("b c.archimate")
        );
    }

    #[test]
    fn creates_models_with_unique_names_and_keeps_their_bytes() {
        let (_dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_folder("shop").unwrap();
        assert!(lib.create_folder("shop").is_err());
        assert!(lib.create_folder("").is_err());
        let bytes = b"<model>\r\n</model>\r\n";
        assert_eq!(
            lib.create_model("shop", "Landscape", bytes).unwrap(),
            "shop/Landscape.archimate"
        );
        assert_eq!(
            lib.create_model("shop", "Landscape", b"y").unwrap(),
            "shop/Landscape 2.archimate"
        );
        assert_eq!(lib.create_model("", "Top", b"z").unwrap(), "Top.archimate");
        assert_eq!(
            fs::read(lib.resolve("shop/Landscape.archimate").unwrap()).unwrap(),
            bytes,
            "line endings untouched"
        );
        lib.write("shop/Landscape 2.archimate", b"edited").unwrap();
        assert_eq!(
            fs::read(lib.resolve("shop/Landscape 2.archimate").unwrap()).unwrap(),
            b"edited"
        );
        assert!(
            lib.write("shop/Gone.archimate", b"x").is_err(),
            "never creates"
        );
        assert!(lib.write("shop", b"x").is_err(), "not a folder");
        assert!(lib.create_model("shop", "../x", b"").is_err());
        assert!(lib.create_model("nowhere", "x", b"").is_err());
    }

    #[test]
    fn rename_never_replaces_and_stars_follow() {
        let (_dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_folder("a").unwrap();
        lib.create_model("a", "one", b"1").unwrap();
        lib.create_model("", "two", b"2").unwrap();
        lib.set_starred("a/one.archimate", true).unwrap();
        lib.set_starred("two.archimate", true).unwrap();

        assert!(lib.rename("two.archimate", "a").is_err(), "taken");
        assert!(lib.rename("a", "a/b").is_err(), "into itself");
        assert!(lib.rename("", "x").is_err(), "the library itself");
        lib.rename("a", "b").unwrap();
        lib.rename("two.archimate", "b/two.archimate").unwrap();
        let listing = lib.list().unwrap();
        assert_eq!(listing.starred, ["b/one.archimate", "b/two.archimate"]);

        // Persisted.
        let mut again = Library::load(lib.config_file.clone(), lib.default_root.clone());
        assert_eq!(
            again.list().unwrap().starred,
            ["b/one.archimate", "b/two.archimate"]
        );
    }

    #[test]
    fn stars_of_files_gone_are_dropped() {
        let (_dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_model("", "x", b"").unwrap();
        lib.set_starred("x.archimate", true).unwrap();
        fs::remove_file(lib.resolve("x.archimate").unwrap()).unwrap();
        assert_eq!(lib.list().unwrap().starred, Vec::<String>::new());
    }

    #[test]
    fn another_root_starts_without_stars() {
        let (dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_model("", "x", b"").unwrap();
        lib.set_starred("x.archimate", true).unwrap();
        let other = dir.path().join("other");
        assert!(lib.set_root(&other).is_err(), "missing folder");
        fs::create_dir(&other).unwrap();
        lib.set_root(&other).unwrap();
        let listing = lib.list().unwrap();
        assert_eq!((listing.entries.len(), listing.starred.len()), (0, 0));
        fs::remove_dir(&other).unwrap();
        assert!(lib.list().is_err(), "a chosen folder is not recreated");
    }
}
