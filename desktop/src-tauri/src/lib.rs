//! strata desktop: the web app in native windows, each editing one `.archimate` file on disk.
//!
//! Each window's web app owns its model and decides what to open, save or discard (it asks the user). This
//! side owns the files: reading them as bytes and saving the bytes the web app hands over exactly
//! (line endings untouched), atomically, so a failed save never leaves a half-written model; it
//! watches the open file for changes by other programs (our own saves are not reported), keeps the
//! recent files list, the menus and the window title (with a dot for unsaved changes), and holds
//! back closing the window or quitting while there are unsaved changes, letting the web app ask.
//! Several models open in several windows; see [`windows`] for which window a model opens in.
//! A window that shows no model shows the library, a folder of models on disk ([`library`]).

mod document;
mod images;
mod json_file;
mod library;
mod recent;
mod save;
mod watch;
mod windows;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::menu::{Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, Runtime, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

use document::Document;
use library::{Library, Listing};
use recent::Recent;
use watch::FileWatch;
use windows::{Route, Windows};

/// The window the app starts with (`tauri.conf.json`); later ones are `window-<n>`.
const MAIN: &str = "main";
const RECENT_MENU: &str = "recent";

#[derive(Default)]
struct Shared {
    windows: Windows,
    recent: Recent,
    recent_file: PathBuf,
    library: Library,
}

type AppState = Mutex<Shared>;

fn lock<R: Runtime>(app: &AppHandle<R>) -> std::sync::MutexGuard<'_, Shared> {
    app.state::<AppState>()
        .inner()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// Called by a window's web app once it listens for events. Returns the file to open first: one
/// given on the command line, by the OS or for a new window, or, when the page was reloaded, the
/// file that was shown.
#[tauri::command]
fn startup(app: AppHandle, window: WebviewWindow) -> Option<PathBuf> {
    let mut s = lock(&app);
    let w = s.windows.get(window.label())?;
    w.started = true;
    w.pending
        .take()
        .or_else(|| w.doc.path().map(Path::to_path_buf))
}

/// Asks to open `path` from a window (its Open dialog, a recent file, a drop): true when that
/// window should read and show it; otherwise the window already showing it comes to the front,
/// or a new window opens it. Async: a window is built off the main thread (a synchronous
/// command building one deadlocks on Windows).
#[tauri::command]
async fn request_open(app: AppHandle, window: WebviewWindow, path: PathBuf) -> bool {
    route(&app, &path, Some(window.label())) == Route::Here
}

/// The file's bytes, as a raw response (not JSON): a 20 MB model crosses as 20 MB. Async, so
/// reading a large file runs off the main thread.
#[tauri::command]
async fn read_file(app: AppHandle, path: PathBuf) -> Result<Response, String> {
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

/// The window's web app now shows a model (`open`), from this file (`None`: one without a file,
/// such as the sample), or the library: watch the file, list it in the recent files and name
/// the window after it.
#[tauri::command]
fn show_file(app: AppHandle, window: WebviewWindow, path: Option<PathBuf>, open: bool) {
    let label = window.label();
    let mut s = lock(&app);
    let watch = path.as_deref().and_then(|p| start_watch(&app, label, p));
    let Some(w) = s.windows.get(label) else {
        return;
    };
    w.doc.show(path.as_deref());
    w.watch = watch;
    w.open = open;
    set_title_of(&window, &w.doc);
    if let Some(p) = &path {
        s.recent.add(p);
        save_recent(&app, &s);
    }
}

/// Saves the model: the body is the file's bytes (raw, not JSON: a 20 MB model crosses as 20 MB)
/// and the `path` header the target, URI-encoded (`encodeURIComponent`) since headers are ASCII.
/// The path is the open file, or a new one for "Save As", which then becomes the open file.
///
/// The state lock is held while writing: the watcher's callback takes it too, so it sees the bytes
/// we wrote and does not report our own save as a change by another program. Async, so a large
/// write runs off the main thread.
#[tauri::command]
async fn save_file(
    app: AppHandle,
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<(), String> {
    let path = header(&request, "path")
        .map(PathBuf::from)
        .ok_or("Could not save: no file name was given.")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(format!(
            "Could not save {}: the model did not arrive as bytes.",
            path.display()
        ));
    };
    let label = window.label();
    let mut s = lock(&app);
    let w = s
        .windows
        .get(label)
        .ok_or("Could not save: the window has closed.")?;
    let moved = w.doc.path() != Some(path.as_path());
    w.doc
        .save(&path, bytes)
        .map_err(|e| format!("Could not save {}: {e}", path.display()))?;
    if moved {
        w.watch = start_watch(&app, label, &path);
    }
    set_title_of(&window, &w.doc);
    s.recent.add(&path);
    save_recent(&app, &s);
    Ok(())
}

/// Whether a `.git` folder sits beside `path`: a plain model with images is saved there as
/// plain XML with an `images` folder beside it (see [`images`]).
#[tauri::command]
fn beside_git(path: PathBuf) -> bool {
    images::beside_git(&path)
}

/// Writes an image into the `images` folder beside a model: the bytes raw in the body, the
/// model's path and the image's (`images/_….png`) in the `path` and `image` headers.
#[tauri::command]
async fn write_image(request: Request<'_>) -> Result<(), String> {
    let (Some(path), Some(image)) = (header(&request, "path"), header(&request, "image")) else {
        return Err("Could not save an image: no file name was given.".into());
    };
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(format!(
            "Could not save {image}: it did not arrive as bytes."
        ));
    };
    images::write(Path::new(&path), &image, bytes)
        .map_err(|e| format!("Could not save {image} beside {path}: {e}"))
}

/// An image from the `images` folder beside a plain model, raw; empty when it is not there.
#[tauri::command]
fn read_image(path: PathBuf, image: String) -> Response {
    Response::new(images::read(&path, &image).unwrap_or_default())
}

/// Writes an export (a picture, or a ZIP of pictures): the bytes raw in the body, the target in
/// the `path` header. Written atomically, replacing a file of that name: "Export again" writes
/// over the last export.
#[tauri::command]
async fn write_export(request: Request<'_>) -> Result<(), String> {
    let path = header(&request, "path")
        .map(PathBuf::from)
        .ok_or("Could not export: no file name was given.")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(format!(
            "Could not write {}: the export did not arrive as bytes.",
            path.display()
        ));
    };
    save::write_atomic(&path, bytes).map_err(|e| format!("Could not write {}: {e}", path.display()))
}

/// Shows a file (an export) in Finder (Explorer, the file manager).
#[tauri::command]
fn reveal_file(path: PathBuf) -> Result<(), String> {
    library::reveal(&path).map_err(|e| e.to_string())
}

/// A request header sent URI-encoded (`encodeURIComponent`), decoded.
fn header(request: &Request<'_>, name: &str) -> Option<String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .and_then(percent_decode)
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

fn with_library<T>(
    app: &AppHandle,
    f: impl FnOnce(&mut Library) -> std::io::Result<T>,
) -> Result<T, String> {
    f(&mut lock(app).library).map_err(|e| e.to_string())
}

/// Runs `f` on the library unless a window shows `rel` (or, for a folder, a model inside it).
fn with_closed(
    app: &AppHandle,
    rel: &str,
    f: impl FnOnce(&mut Library) -> std::io::Result<()>,
) -> Result<(), String> {
    let mut s = lock(app);
    let path = s.library.resolve(rel).map_err(|e| e.to_string())?;
    if s.windows.shows_within(&path) {
        return Err("It is open in a window. Close it first.".into());
    }
    f(&mut s.library).map_err(|e| e.to_string())
}

/// Every folder and model in the library. Async, so walking the folder runs off the main
/// thread, and without the state lock.
#[tauri::command]
async fn library_list(app: AppHandle) -> Result<Listing, String> {
    let root = with_library(&app, |l| l.prepare_root())?;
    let entries = library::scan(&root).map_err(|e| e.to_string())?;
    with_library(&app, |l| l.listing(&root, entries))
}

/// Uses another folder (chosen by the user in the web app's folder dialog) as the library.
#[tauri::command]
fn library_set_root(app: AppHandle, path: PathBuf) -> Result<(), String> {
    with_library(&app, |l| l.set_root(&path))
}

#[tauri::command]
fn library_create_folder(app: AppHandle, path: String) -> Result<(), String> {
    with_library(&app, |l| l.create_folder(&path))
}

/// Creates a model in a library folder: the bytes raw in the body, the folder and the name
/// (without `.archimate`) URI-encoded in the `folder` and `name` headers. Returns its path.
#[tauri::command]
async fn library_create_model(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let (Some(folder), Some(name)) = (header(&request, "folder"), header(&request, "name")) else {
        return Err("Could not add the model: no name was given.".into());
    };
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(format!("Could not add {name}: it did not arrive as bytes."));
    };
    with_library(&app, |l| l.create_model(&folder, &name, bytes))
}

/// Replaces a library model's bytes (raw in the body; its path URI-encoded in the `path`
/// header), unless a window shows it: that window's model would no longer match the file.
#[tauri::command]
async fn library_write(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let path = header(&request, "path").ok_or("Could not save: no file name was given.")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(format!(
            "Could not save {path}: it did not arrive as bytes."
        ));
    };
    with_closed(&app, &path, |l| l.write(&path, bytes))
}

#[tauri::command]
fn library_rename(app: AppHandle, from: String, to: String) -> Result<(), String> {
    with_closed(&app, &from, |l| l.rename(&from, &to))
}

#[tauri::command]
fn library_trash(app: AppHandle, path: String) -> Result<(), String> {
    with_closed(&app, &path, |l| l.trash(&path))
}

#[tauri::command]
fn library_set_starred(app: AppHandle, path: String, starred: bool) -> Result<(), String> {
    with_library(&app, |l| l.set_starred(&path, starred))
}

/// Shows a library model or folder in Finder (Explorer, the file manager).
#[tauri::command]
fn library_reveal(app: AppHandle, path: String) -> Result<(), String> {
    let file = with_library(&app, |l| l.resolve(&path))?;
    library::reveal(&file).map_err(|e| e.to_string())
}

/// The window's model has (or no longer has) unsaved changes.
#[tauri::command]
fn set_dirty(app: AppHandle, window: WebviewWindow, dirty: bool) {
    if let Some(w) = lock(&app).windows.get(window.label()) {
        w.doc.dirty = dirty;
        set_title_of(&window, &w.doc);
    }
}

/// What the window's web app shows, for its title (`None`: the library).
#[tauri::command]
fn set_title(app: AppHandle, window: WebviewWindow, title: Option<String>) {
    if let Some(w) = lock(&app).windows.get(window.label()) {
        w.doc.name = title;
        set_title_of(&window, &w.doc);
    }
}

/// Closes the window without asking again (its web app has asked already).
#[tauri::command]
fn close_window(app: AppHandle, window: WebviewWindow) {
    force_close(&app, window.label());
    let _ = window.close();
}

/// Quitting, this window's web app has asked about its unsaved changes: close it and go on
/// quitting, which asks the next window with unsaved changes, if any.
#[tauri::command]
fn quit_app(app: AppHandle, window: WebviewWindow) {
    force_close(&app, window.label());
    let _ = window.destroy();
    app.exit(0);
}

/// The window `label`'s web app has asked about unsaved changes: close it without asking again.
fn force_close<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(w) = lock(app).windows.get(label) {
        w.force_close = true;
    }
}

/// Closing the window `label` now would lose unsaved changes: hold it back and let its web app
/// ask (Save / Don't Save / Cancel). It answers with `close_window`, or nothing.
fn ask_before_closing<R: Runtime>(app: &AppHandle<R>, label: &str) -> bool {
    let ask = lock(app)
        .windows
        .find(label)
        .is_some_and(|w| w.doc.dirty && !w.force_close);
    if ask {
        let _ = app.emit_to(label, "close-requested", "close");
    }
    ask
}

/// Quitting now would lose unsaved changes: hold it back and let the first window with some
/// ask. It answers with `quit_app`, which closes it and quits again, so each window is asked in
/// turn; Cancel stops there.
fn ask_before_quitting<R: Runtime>(app: &AppHandle<R>) -> bool {
    let label = lock(app).windows.next_unsaved().map(str::to_string);
    let Some(label) = label else { return false };
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.set_focus();
    }
    let _ = app.emit_to(label.as_str(), "close-requested", "quit");
    true
}

fn start_watch<R: Runtime>(app: &AppHandle<R>, label: &str, path: &Path) -> Option<FileWatch> {
    let handle = app.clone();
    let label = label.to_string();
    let watched = path.to_owned();
    let on_change = move || {
        let mut s = lock(&handle);
        // A change reported for a window that has closed, or a file it switched away from.
        let Some(w) = s.windows.get(&label) else {
            return;
        };
        if w.doc.path() != Some(watched.as_path()) {
            return;
        }
        if w.doc.disk_changed() {
            drop(s);
            let _ = handle.emit_to(label.as_str(), "file-changed", &watched);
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

fn set_title_of<R: Runtime>(window: &WebviewWindow<R>, doc: &Document) {
    let _ = window.set_title(&doc.title());
}

/// The focused window, which the menus act on.
fn focused<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    app.webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false))
}

/// Opens a new window like the first one (`tauri.conf.json`), in the library or opening
/// `pending` once its web app has started, a little below and right of the focused window.
fn open_window<R: Runtime>(app: &AppHandle<R>, pending: Option<PathBuf>) {
    let label = lock(app).windows.add(pending);
    let built = (|| {
        let mut config = app.config().app.windows[0].clone();
        config.label = label.clone();
        config.url = WebviewUrl::default();
        let mut builder = WebviewWindowBuilder::from_config(app, &config)?;
        if let Some(w) = focused(app) {
            let at = w.outer_position()?.to_logical::<f64>(w.scale_factor()?);
            builder = builder.position(at.x + 28.0, at.y + 28.0);
        }
        builder.build()
    })();
    if let Err(e) = built {
        eprintln!("cannot open a window: {e}");
        lock(app).windows.remove(&label);
    }
}

/// Decides where `path` opens when `target` asks (see [`Windows::route`]) and acts on it: brings
/// the window showing it forward, or opens a new window with it. `Here` is left to the caller.
fn route<R: Runtime>(app: &AppHandle<R>, path: &Path, target: Option<&str>) -> Route {
    let route = lock(app).windows.route(path, target);
    match &route {
        Route::Focus(label) => {
            if let Some(w) = app.get_webview_window(label) {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }
        Route::New => open_window(app, Some(path.to_owned())),
        Route::Here => {}
    }
    route
}

/// Opens `path` from outside a window (the Open Recent menu, the OS): in the focused window when
/// it shows nothing yet, else as [`route`] decides.
fn open_from_app<R: Runtime>(app: &AppHandle<R>, path: PathBuf) {
    let Some(label) = focused(app).map(|w| w.label().to_string()) else {
        route(app, &path, None);
        return;
    };
    if route(app, &path, Some(&label)) == Route::Here {
        let mut s = lock(app);
        let Some(w) = s.windows.get(&label) else {
            return;
        };
        if w.started {
            drop(s);
            let _ = app.emit_to(label.as_str(), "open-path", path);
        } else {
            // Opened at launch, before the web app listens: it asks with `startup`.
            w.pending = Some(path);
        }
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
        .item(&item("action:file.new", "New Model", None)?)
        .item(&item("open", "Open…", Some("CmdOrCtrl+O"))?)
        .item(&recent)
        .item(&item("save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&item("save-as", "Save As…", Some("CmdOrCtrl+Shift+S"))?)
        .separator()
        .item(&item("action:file.export", "Export…", None)?)
        .item(&item(
            "action:file.exportAgain",
            "Export Again",
            Some("CmdOrCtrl+Shift+E"),
        )?)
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
        .item(&item("new-window", "New Window", Some("CmdOrCtrl+N"))?)
        .separator()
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

/// The focused window's web app runs menu command `id`.
fn send_menu<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match focused(app) {
        Some(w) => {
            let _ = app.emit_to(w.label(), "menu", id);
        }
        None if id == "open" => open_window(app, None),
        None => {}
    }
}

/// A menu command, for the focused window. With none focused, Open… opens a new window.
fn on_menu<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match id {
        "open" | "save" | "save-as" | "close-model" | "undo" | "redo" | "select-all" | "delete"
        | "palette" | "goto" | "shortcuts" | "about" => send_menu(app, id),
        _ if id.starts_with("action:") => send_menu(app, id),
        "new-window" => open_window(app, None),
        "close" => {
            if let Some(w) = focused(app) {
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
                open_from_app(app, path);
            }
        }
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
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. }
                if ask_before_closing(window.app_handle(), window.label()) =>
            {
                api.prevent_close();
            }
            WindowEvent::Destroyed => lock(window.app_handle()).windows.remove(window.label()),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            startup,
            request_open,
            read_file,
            recent_files,
            show_file,
            save_file,
            beside_git,
            write_image,
            read_image,
            write_export,
            reveal_file,
            library_list,
            library_set_root,
            library_create_folder,
            library_create_model,
            library_write,
            library_rename,
            library_trash,
            library_set_starred,
            library_reveal,
            set_dirty,
            set_title,
            close_window,
            quit_app
        ])
        .setup(|app| {
            let handle = app.handle();
            lock(handle).windows.insert(MAIN).pending = path_argument();
            let recent_file = app.path().app_config_dir()?.join("recent.json");
            let mut recent = Recent::load(&recent_file);
            recent.prune();
            let library = Library::load(
                app.path().app_config_dir()?.join("library.json"),
                app.path().document_dir()?.join("strata"),
            );
            let mut s = lock(handle);
            s.library = library;
            s.recent_file = recent_file;
            s.recent = recent;
            save_recent(handle, &s);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the strata desktop app")
        .run(|app, event| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = &event {
                for path in urls.iter().filter_map(|u| u.to_file_path().ok()) {
                    open_from_app(app, path);
                }
            }
            // Quit from the menu or `app.exit`; also after the last window closed, which has
            // asked already (or had nothing to ask).
            if let RunEvent::ExitRequested { api, .. } = &event
                && ask_before_quitting(app)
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
