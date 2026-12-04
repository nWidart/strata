//! The `images` folder beside a plain model in a Git work tree. Archi keeps a model with images
//! as plain XML there, its images as files next to it (`images/_….png`), instead of an archive
//! (a ZIP): a `.git` folder beside the model file decides (Archi's `useArchiveFormat`).

use std::io;
use std::path::{Component, Path, PathBuf};

/// Whether a `.git` folder sits beside the model file.
pub fn beside_git(model: &Path) -> bool {
    model.parent().is_some_and(|dir| dir.join(".git").is_dir())
}

/// The file of an image a model refers to (`images/_….png`), in the folder beside the model.
/// `None` for anything else: the path must stay inside that `images` folder.
pub fn image_file(model: &Path, image: &str) -> Option<PathBuf> {
    let rest = image.strip_prefix("images/")?;
    let relative = Path::new(rest);
    let plain = relative.components().count() == 1
        && matches!(relative.components().next(), Some(Component::Normal(_)));
    plain.then(|| {
        model
            .parent()
            .unwrap_or(Path::new(""))
            .join("images")
            .join(rest)
    })
}

/// Writes an image beside the model, creating the `images` folder; atomically, as models are.
pub fn write(model: &Path, image: &str, bytes: &[u8]) -> io::Result<()> {
    let file = image_file(model, image).ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{image} is not an image path"),
        )
    })?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    crate::save::write_atomic(&file, bytes)
}

/// An image's bytes from the folder beside the model; `None` when it is not there.
pub fn read(model: &Path, image: &str) -> Option<Vec<u8>> {
    std::fs::read(image_file(model, image)?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("strata-images-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_paths_inside_the_images_folder() {
        let model = Path::new("/work/model.archimate");
        assert_eq!(
            image_file(model, "images/_abc.png"),
            Some(PathBuf::from("/work/images/_abc.png"))
        );
        for bad in [
            "_abc.png",
            "images/../x.png",
            "images/a/b.png",
            "images/",
            "images//etc",
        ] {
            assert_eq!(image_file(model, bad), None, "{bad}");
        }
    }

    #[test]
    fn a_git_folder_beside_the_model_keeps_images_in_a_folder() {
        let dir = temp_dir("git");
        let model = dir.join("model.archimate");
        assert!(!beside_git(&model));
        std::fs::write(dir.join(".git"), b"gitdir: elsewhere").unwrap();
        assert!(
            !beside_git(&model),
            "a .git file (a worktree) is not Archi's .git folder"
        );
        std::fs::remove_file(dir.join(".git")).unwrap();
        std::fs::create_dir(dir.join(".git")).unwrap();
        assert!(beside_git(&model));
        write(&model, "images/_abc.png", b"png bytes").unwrap();
        assert_eq!(
            read(&model, "images/_abc.png").as_deref(),
            Some(&b"png bytes"[..])
        );
        assert_eq!(read(&model, "images/_none.png"), None);
        assert!(write(&model, "images/../escape.png", b"x").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
