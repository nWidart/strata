//! Recently opened files, newest first, persisted as a JSON list of paths. Paths are kept
//! canonical (symbolic links resolved: `/tmp/a` on macOS is `/private/tmp/a`), so one file is
//! listed once however it was reached.

use std::io;
use std::path::{Path, PathBuf};

/// The canonical form of a path, or the path itself when it cannot be resolved (a file that
/// is gone).
pub fn canonical(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_owned())
}

use crate::json_file;

const MAX: usize = 10;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Recent {
    paths: Vec<PathBuf>,
}

impl Recent {
    /// Loads the list; a missing or unreadable list is empty. Entries saved before paths were
    /// canonical are made so, keeping the newest of any that name the same file.
    pub fn load(file: &Path) -> Self {
        let mut r = Recent::default();
        for p in json_file::load::<Vec<PathBuf>>(file).iter().rev() {
            r.add(p);
        }
        r
    }

    pub fn save(&self, file: &Path) -> io::Result<()> {
        json_file::save(file, &self.paths)
    }

    pub fn paths(&self) -> &[PathBuf] {
        &self.paths
    }

    /// Moves `path` to the front, keeping at most `MAX` entries.
    pub fn add(&mut self, path: &Path) {
        let path = canonical(path);
        self.remove(&path);
        self.paths.insert(0, path);
        self.paths.truncate(MAX);
    }

    pub fn remove(&mut self, path: &Path) {
        let path = canonical(path);
        self.paths.retain(|p| *p != path);
    }

    /// What the Open Recent menu shows for each entry: the file name, followed by its folder
    /// when another entry has the same name (and the whole folder path when the folders' names
    /// are the same too), as macOS does.
    pub fn labels(&self) -> Vec<String> {
        let name = |p: &Path| {
            p.file_name().map_or_else(
                || p.display().to_string(),
                |n| n.to_string_lossy().into_owned(),
            )
        };
        let parent = |p: &Path| p.parent().map(Path::to_path_buf).unwrap_or_default();
        self.paths
            .iter()
            .map(|p| {
                let same: Vec<&PathBuf> = self
                    .paths
                    .iter()
                    .filter(|q| *q != p && name(q) == name(p))
                    .collect();
                if same.is_empty() {
                    return name(p);
                }
                let folder = parent(p);
                let short = same.iter().all(|q| name(&parent(q)) != name(&folder));
                let folder = if short {
                    name(&folder)
                } else {
                    folder.display().to_string()
                };
                format!("{} — {folder}", name(p))
            })
            .collect()
    }

    pub fn clear(&mut self) {
        self.paths.clear();
    }

    /// Drops files that no longer exist. Returns whether anything was dropped.
    pub fn prune(&mut self) -> bool {
        let before = self.paths.len();
        self.paths.retain(|p| p.is_file());
        self.paths.len() != before
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn paths(r: &Recent) -> Vec<&str> {
        r.paths().iter().map(|p| p.to_str().unwrap()).collect()
    }

    #[test]
    fn newest_first_without_duplicates() {
        let mut r = Recent::default();
        r.add(Path::new("/a.archimate"));
        r.add(Path::new("/b.archimate"));
        r.add(Path::new("/a.archimate"));
        assert_eq!(paths(&r), ["/a.archimate", "/b.archimate"]);
        r.remove(Path::new("/a.archimate"));
        assert_eq!(paths(&r), ["/b.archimate"]);
        r.clear();
        assert!(r.paths().is_empty());
    }

    #[test]
    #[cfg(unix)]
    fn one_file_reached_two_ways_is_listed_once_by_its_canonical_path() {
        // As /tmp/x and /private/tmp/x on macOS: a folder and a symbolic link to it.
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        fs::create_dir(&real).unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        fs::write(real.join("m.archimate"), "").unwrap();
        let mut r = Recent::default();
        r.add(&link.join("m.archimate"));
        r.add(&real.join("m.archimate"));
        r.add(&link.join("m.archimate"));
        let canonical = fs::canonicalize(real.join("m.archimate")).unwrap();
        assert_eq!(r.paths(), std::slice::from_ref(&canonical));
        r.remove(&link.join("m.archimate"));
        assert!(r.paths().is_empty());
        // A list saved before, with both spellings, loads as one entry.
        let file = dir.path().join("recent.json");
        fs::write(
            &file,
            serde_json::to_string(&[link.join("m.archimate"), real.join("m.archimate")]).unwrap(),
        )
        .unwrap();
        assert_eq!(Recent::load(&file).paths(), [canonical]);
    }

    #[test]
    fn menu_labels_are_file_names_with_the_folder_when_names_repeat() {
        let mut r = Recent::default();
        for p in [
            "/work/a/Model.archimate",
            "/demo/Model.archimate",
            "/x/Archisurance.archimate",
            "/y/a/Model.archimate",
        ] {
            r.add(Path::new(p));
        }
        assert_eq!(
            r.labels(),
            [
                "Model.archimate — /y/a",
                "Archisurance.archimate",
                "Model.archimate — demo",
                "Model.archimate — /work/a",
            ]
        );
    }

    #[test]
    fn keeps_the_ten_newest() {
        let mut r = Recent::default();
        for i in 0..12 {
            r.add(&PathBuf::from(format!("/{i}.archimate")));
        }
        assert_eq!(r.paths().len(), MAX);
        assert_eq!(r.paths()[0], Path::new("/11.archimate"));
        assert_eq!(r.paths()[9], Path::new("/2.archimate"));
    }

    #[test]
    fn prunes_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let kept = dir.path().join("kept.archimate");
        fs::write(&kept, "").unwrap();
        let mut r = Recent::default();
        r.add(&dir.path().join("gone.archimate"));
        r.add(&kept);
        assert!(r.prune());
        assert_eq!(r.paths(), [fs::canonicalize(&kept).unwrap()]);
        assert!(!r.prune());
    }

    #[test]
    fn round_trips_through_its_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("config").join("recent.json");
        assert_eq!(Recent::load(&file), Recent::default(), "missing file");

        let mut r = Recent::default();
        r.add(Path::new("/x/a.archimate"));
        r.add(Path::new("/y/b b.archimate"));
        r.save(&file).unwrap();
        assert_eq!(Recent::load(&file), r);

        fs::write(&file, "not json").unwrap();
        assert_eq!(Recent::load(&file), Recent::default(), "corrupt file");
    }
}
