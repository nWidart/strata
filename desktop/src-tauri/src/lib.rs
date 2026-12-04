//! strata desktop: the web app in a native window, editing one `.archimate` file on disk.
//!
//! The web app owns the model and decides what to open, save or discard (it asks the user). This
//! side owns the files: reading them as bytes and saving the bytes the web app hands over exactly
//! (line endings untouched), atomically, so a failed save never leaves a half-written model; it
//! watches the open file for changes by other programs (our own saves are not reported), keeps the
//! recent files list, the menus and the window title (with a dot for unsaved changes), and holds
//! back closing the window or quitting while there are unsaved changes, letting the web app ask.

mod document;
mod json_file;
mod recent;
mod save;
mod watch;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::menu::{Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, WindowEvent};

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
    /// The web app has asked about unsaved changes: close or quit without asking again.
    force_close: bool,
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
    set_title_of(&app, &s.doc);
}

/// Saves the model: the body is the file's bytes (raw, not JSON: a 20 MB model crosses as 20 MB)
/// and the `path` header the target, URI-encoded (`encodeURIComponent`) since headers are ASCII.
/// The path is the open file, or a new one for "Save As", which then becomes the open file.
///
/// The state lock is held while writing: the watcher's callback takes it too, so it sees the bytes
/// we wrote and does not report our own save as a change by another program. Async, so a large
/// write runs off the main thread.
#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let path = request
        .headers()
        .get("path")
        .and_then(|v| v.to_str().ok())
        .and_then(percent_decode)
        .map(PathBuf::from)
        .ok_or("Could not save: no file name was given.")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(format!(
            "Could not save {}: the model did not arrive as bytes.",
            path.display()
        ));
    };
    let mut s = lock(&app);
    let moved = s.doc.path() != Some(path.as_path());
    s.doc
        .save(&path, bytes)
        .map_err(|e| format!("Could not save {}: {e}", path.display()))?;
    if moved {
        s.watch = start_watch(&app, &path);
    }
    s.recent.add(&path);
    save_recent(&app, &s);
    set_title_of(&app, &s.doc);
    Ok(())
}

/// Decodes `encodeURIComponent` output: `%XX` escapes are bytes of UTF-8. `None` for a malformed
/// escape or bytes that are not UTF-8.
fn percent_decode(s: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(s.len());
    let mut rest = s.as_bytes();
    while let Some((&b, tail)) = rest.split_first() {
        if b == b'%' {
            let hex = std::str::from_utf8(tail.get(..2)?).ok()?;
            bytes.push(u8::from_str_radix(hex, 16).ok()?);
            rest = &tail[2..];
        } else {
            bytes.push(b);
            rest = tail;
        }
    }
    String::from_utf8(bytes).ok()
}

/// The web app's model has (or no longer has) unsaved changes.
#[tauri::command]
fn set_dirty(app: AppHandle, dirty: bool) {
    let mut s = lock(&app);
    s.doc.dirty = dirty;
    set_title_of(&app, &s.doc);
}

/// What the web app shows, for the window title (`None`: the start screen).
#[tauri::command]
fn set_title(app: AppHandle, title: Option<String>) {
    let mut s = lock(&app);
    s.doc.name = title;
    set_title_of(&app, &s.doc);
}

/// Closes the window without asking again (the web app has asked already).
#[tauri::command]
fn close_window(app: AppHandle) {
    lock(&app).force_close = true;
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.close();
    }
}

/// Quits without asking again (the web app has asked already).
#[tauri::command]
fn quit_app(app: AppHandle) {
    lock(&app).force_close = true;
    app.exit(0);
}

/// Closing or quitting now would lose unsaved changes: hold it back and let the web app ask
/// (Save / Don't Save / Cancel). It answers with `close_window` or `quit_app`, or nothing.
fn ask_before_closing<R: Runtime>(app: &AppHandle<R>, action: &str) -> bool {
    let s = lock(app);
    let ask = s.doc.dirty && !s.force_close;
    drop(s);
    if ask {
        let _ = app.emit("close-requested", action);
    }
    ask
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

fn set_title_of<R: Runtime>(app: &AppHandle<R>, doc: &Document) {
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
        .item(&item("save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&item("save-as", "Save As…", Some("CmdOrCtrl+Shift+S"))?)
        .separator()
        .item(&item("close-model", "Close Model", None)?)
        .item(&item("close", "Close Window", Some("CmdOrCtrl+W"))?);
    // Quit goes through the exit request, which asks about unsaved changes (the predefined Quit
    // item would end the app without asking).
    let quit = item("quit", "Quit strata", Some("CmdOrCtrl+Q"))?;
    // Undo, redo, Select All and Delete are the web app's (its model history and canvas, or the
    // text field being edited), not the webview's: ⌘A selects every object on the canvas. Delete
    // has no key here: a menu key for ⌫ would take it from text fields; ⌫ itself is the web app's.
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&item("undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&item("redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?)
        .separator()
        .cut()
        .copy()
        .paste()
        .item(&item("delete", "Delete", None)?)
        .item(&item("select-all", "Select All", Some("CmdOrCtrl+A"))?)
        .build()?;
    // Items named `action:<id>` run the web app's action of that id (web/src/actions.ts), with
    // the same key: the menus show the registry's shortcuts, which the menu then handles.
    let view = SubmenuBuilder::new(app, "View")
        .item(&item("palette", "Command Palette…", Some("CmdOrCtrl+K"))?)
        .item(&item(
            "goto",
            "Go to Element or View…",
            Some("CmdOrCtrl+P"),
        )?)
        .separator()
        .item(&item(
            "action:layout.sidebar",
            "Toggle Sidebar",
            Some("CmdOrCtrl+\\"),
        )?)
        .item(&item(
            "action:layout.inspector",
            "Toggle Inspector",
            Some("CmdOrCtrl+I"),
        )?)
        .item(&item("action:layout.problems", "Toggle Problems", None)?)
        .separator()
        .item(&item(
            "action:view.fit",
            "Zoom to Fit",
            Some("CmdOrCtrl+0"),
        )?)
        .item(&item(
            "action:view.actualSize",
            "Actual Size",
            Some("CmdOrCtrl+1"),
        )?)
        .item(&item("action:view.zoomIn", "Zoom In", Some("CmdOrCtrl+="))?)
        .item(&item(
            "action:view.zoomOut",
            "Zoom Out",
            Some("CmdOrCtrl+-"),
        )?)
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .build()?;
    let help = SubmenuBuilder::new(app, "Help")
        .item(&item(
            "shortcuts",
            "Keyboard Shortcuts",
            Some("CmdOrCtrl+/"),
        )?)
        .item(&item("action:help.notation", "Notation Sheet", None)?);

    #[cfg(target_os = "macos")]
    let menu = {
        // The web app's About (its version, licence and notices), not the system panel.
        let app_menu = SubmenuBuilder::new(app, "strata")
            .item(&item("about", "About strata", None)?)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .item(&quit)
            .build()?;
        Menu::with_items(
            app,
            &[
                &app_menu,
                &file.build()?,
                &edit,
                &view,
                &window,
                &help.build()?,
            ],
        )?
    };
    #[cfg(not(target_os = "macos"))]
    let menu = Menu::with_items(
        app,
        &[
            &file.separator().item(&quit).build()?,
            &edit,
            &view,
            &window,
            &help
                .separator()
                .item(&item("about", "About strata", None)?)
                .build()?,
        ],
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
        for (i, label) in recent.labels().into_iter().enumerate() {
            menu.append(&MenuItem::with_id(
                app,
                format!("recent:{i}"),
                label,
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
        "open" | "save" | "save-as" | "close-model" | "undo" | "redo" | "select-all" | "delete"
        | "palette" | "goto" | "shortcuts" | "about" => {
            let _ = app.emit("menu", id);
        }
        _ if id.starts_with("action:") => {
            let _ = app.emit("menu", id);
        }
        "close" => {
            if let Some(w) = app.get_webview_window(WINDOW) {
                let _ = w.close();
            }
        }
        // Through `RunEvent::ExitRequested`, which asks about unsaved changes.
        "quit" => app.exit(0),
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
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event
                && ask_before_closing(window.app_handle(), "close")
            {
                api.prevent_close();
            }
        })
        .invoke_handler(tauri::generate_handler![
            startup,
            read_file,
            recent_files,
            show_file,
            save_file,
            set_dirty,
            set_title,
            close_window,
            quit_app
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
            set_title_of(handle, &s.doc);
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
            // Quit from the menu or `app.exit`; also after the last window closed, which has
            // asked already (or had nothing to ask).
            if let RunEvent::ExitRequested { api, .. } = &event
                && ask_before_closing(app, "quit")
            {
                api.prevent_exit();
            }
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::percent_decode;

    #[test]
    fn decodes_uri_encoded_paths() {
        assert_eq!(percent_decode("plain").as_deref(), Some("plain"));
        assert_eq!(
            percent_decode("%2FUsers%2Fme%2Fmy%20model%20(v2).archimate").as_deref(),
            Some("/Users/me/my model (v2).archimate")
        );
        // encodeURIComponent('C:\\Café ✓\\a+b%.archimate')
        assert_eq!(
            percent_decode("C%3A%5CCaf%C3%A9%20%E2%9C%93%5Ca%2Bb%25.archimate").as_deref(),
            Some("C:\\Café ✓\\a+b%.archimate")
        );
        assert_eq!(
            percent_decode("%e2%9c%93").as_deref(),
            Some("✓"),
            "lower case"
        );
        assert_eq!(percent_decode("a%2"), None, "cut short");
        assert_eq!(percent_decode("a%zz"), None, "not hex");
        assert_eq!(percent_decode("%C3"), None, "not UTF-8");
    }

    #[test]
    fn config_names_the_app() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("valid JSON");
        assert_eq!(conf["productName"], "strata");
        assert_eq!(conf["identifier"], "io.github.nwidart.strata");
    }
}
