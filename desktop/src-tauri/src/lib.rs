//! strata desktop: the web app in a native window, viewing one `.archimate` file on disk.
//!
//! The web app decides what to open and asks the user; this side owns the files: reading them
//! as bytes (line endings untouched), watching the open one for changes by other programs, the
//! recent files list, the menus and the window title. Saving arrives in M3.

mod document;
mod json_file;
mod recent;
mod watch;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::Response;
use tauri::menu::{Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use document::Document;
use recent::Recent;
use watch::FileWatch;

const WINDOW: &str = "main";
const RECENT_MENU: &str = "recent";

#[derive(Default)]
struct Shared {
    doc: Document,
    watch: Option<FileWatch>,
    recent: Recent,
    recent_file: PathBuf,
    /// The web app has started and listens for events.
    started: bool,
    /// File to open once the web app has started (command line, or opened from the OS).
    pending: Option<PathBuf>,
}

type AppState = Mutex<Shared>;

fn lock<R: Runtime>(app: &AppHandle<R>) -> std::sync::MutexGuard<'_, Shared> {
    app.state::<AppState>()
        .inner()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// Called by the web app once it listens for events. Returns the file to open first: one given
/// on the command line or by the OS, or, when the page was reloaded, the file that was shown.
#[tauri::command]
fn startup(app: AppHandle) -> Option<PathBuf> {
    let mut s = lock(&app);
    s.started = true;
    s.pending
        .take()
        .or_else(|| s.doc.path().map(Path::to_path_buf))
}

/// The file's bytes, as a raw response (not JSON): a 20 MB model crosses as 20 MB.
#[tauri::command]
fn read_file(app: AppHandle, path: PathBuf) -> Result<Response, String> {
    match std::fs::read(&path) {
        Ok(bytes) => Ok(Response::new(bytes)),
        Err(e) => {
            // A recent file that is gone leaves the list.
            if e.kind() == std::io::ErrorKind::NotFound {
                let mut s = lock(&app);
                s.recent.remove(&path);
                save_recent(&app, &s);
            }
            Err(format!("Could not open {}: {e}", path.display()))
        }
    }
}

#[tauri::command]
fn recent_files(app: AppHandle) -> Vec<PathBuf> {
    lock(&app).recent.paths().to_vec()
}

/// The web app now shows this file (`None`: the start screen): watch it, list it in the recent
/// files and name the window after it.
#[tauri::command]
fn show_file(app: AppHandle, path: Option<PathBuf>) {
    let mut s = lock(&app);
    s.doc.show(path.as_deref());
    s.watch = path.as_deref().and_then(|p| start_watch(&app, p));
    if let Some(p) = &path {
        s.recent.add(p);
        save_recent(&app, &s);
    }
    set_title(&app, &s.doc);
}

fn start_watch<R: Runtime>(app: &AppHandle<R>, path: &Path) -> Option<FileWatch> {
    let handle = app.clone();
    let watched = path.to_owned();
    let on_change = move || {
        let mut s = lock(&handle);
        // A change reported for a file we switched away from.
        if s.doc.path() != Some(watched.as_path()) {
            return;
        }
        if s.doc.disk_changed() {
            drop(s);
            let _ = handle.emit("file-changed", &watched);
        }
    };
    // Without a watch the app still works; external changes are just not noticed.
    watch::watch(path, on_change)
        .map_err(|e| eprintln!("cannot watch {}: {e}", path.display()))
        .ok()
}

fn save_recent<R: Runtime>(app: &AppHandle<R>, s: &Shared) {
    if let Err(e) = s.recent.save(&s.recent_file) {
        eprintln!("cannot save the recent files list: {e}");
    }
    rebuild_recent_menu(app, &s.recent);
}

fn set_title<R: Runtime>(app: &AppHandle<R>, doc: &Document) {
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.set_title(&doc.title());
    }
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let item = |id: &str, label: &str, keys: Option<&str>| {
        let b = MenuItemBuilder::with_id(id, label);
        match keys {
            Some(k) => b.accelerator(k).build(app),
            None => b.build(app),
        }
    };
    let recent = SubmenuBuilder::with_id(app, RECENT_MENU, "Open Recent").build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("open", "Open…", Some("CmdOrCtrl+O"))?)
        .item(&recent)
        .separator()
        .item(&item("close-model", "Close Model", None)?)
        .item(&item("close", "Close Window", Some("CmdOrCtrl+W"))?);
    // No Select All: ⌘A selects every object on the canvas, which the web app handles.
    let edit = SubmenuBuilder::new(app, "Edit")
        .cut()
        .copy()
        .paste()
        .build()?;
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("palette", "Command Palette…", Some("CmdOrCtrl+K"))?)
        .item(&item(
            "goto",
            "Go to Element or View…",
            Some("CmdOrCtrl+P"),
        )?)
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .build()?;

    #[cfg(target_os = "macos")]
    let menu = {
        let app_menu = SubmenuBuilder::new(app, "strata")
            .about(None)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?;
        Menu::with_items(app, &[&app_menu, &file.build()?, &edit, &view, &window])?
    };
    #[cfg(not(target_os = "macos"))]
    let menu = Menu::with_items(
        app,
        &[&file.separator().quit().build()?, &edit, &view, &window],
    )?;
    Ok(menu)
}

fn recent_submenu<R: Runtime>(app: &AppHandle<R>) -> Option<Submenu<R>> {
    app.menu()?
        .items()
        .ok()?
        .into_iter()
        .find_map(|top| top.as_submenu()?.get(RECENT_MENU)?.as_submenu().cloned())
}

fn rebuild_recent_menu<R: Runtime>(app: &AppHandle<R>, recent: &Recent) {
    let Some(menu) = recent_submenu(app) else {
        return;
    };
    let build = || -> tauri::Result<()> {
        for old in menu.items()? {
            menu.remove(&old)?;
        }
        for (i, path) in recent.paths().iter().enumerate() {
            menu.append(&MenuItem::with_id(
                app,
                format!("recent:{i}"),
                path.display().to_string(),
                true,
                None::<&str>,
            )?)?;
        }
        if recent.paths().is_empty() {
            menu.append(&MenuItem::with_id(
                app,
                "recent-none",
                "No Recent Models",
                false,
                None::<&str>,
            )?)?;
        }
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        menu.append(&MenuItem::with_id(
            app,
            "recent-clear",
            "Clear Menu",
            !recent.paths().is_empty(),
            None::<&str>,
        )?)?;
        Ok(())
    };
    if let Err(e) = build() {
        eprintln!("cannot update the recent files menu: {e}");
    }
}

fn on_menu<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match id {
        "open" | "close-model" | "palette" | "goto" => {
            let _ = app.emit("menu", id);
        }
        "close" => {
            if let Some(w) = app.get_webview_window(WINDOW) {
                let _ = w.close();
            }
        }
        "recent-clear" => {
            let mut s = lock(app);
            s.recent.clear();
            save_recent(app, &s);
        }
        _ => {
            let Some(i) = id
                .strip_prefix("recent:")
                .and_then(|i| i.parse::<usize>().ok())
            else {
                return;
            };
            let path = lock(app).recent.paths().get(i).cloned();
            if let Some(path) = path {
                let _ = app.emit("open-path", path);
            }
        }
    }
}

/// A file handed over by the OS ("Open With", double-click) or the command line.
fn open_external<R: Runtime>(app: &AppHandle<R>, path: PathBuf) {
    let mut s = lock(app);
    if s.started {
        drop(s);
        let _ = app.emit("open-path", path);
    } else {
        s.pending = Some(path);
    }
}

/// First command-line argument that is not a flag (macOS may pass `-psn_…`).
fn path_argument() -> Option<PathBuf> {
    let arg = std::env::args_os()
        .skip(1)
        .find(|a| !a.to_string_lossy().starts_with('-'))?;
    std::path::absolute(arg).ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .menu(build_menu)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            startup,
            read_file,
            recent_files,
            show_file
        ])
        .setup(|app| {
            let handle = app.handle();
            if let Some(path) = path_argument() {
                open_external(handle, path);
            }
            let recent_file = app.path().app_config_dir()?.join("recent.json");
            let mut recent = Recent::load(&recent_file);
            recent.prune();
            let mut s = lock(handle);
            s.recent_file = recent_file;
            s.recent = recent;
            save_recent(handle, &s);
            set_title(handle, &s.doc);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the strata desktop app")
        .run(|app, event| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = &event
                && let Some(path) = urls.iter().find_map(|u| u.to_file_path().ok())
            {
                open_external(app, path);
            }
            let _ = (app, event);
        });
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
