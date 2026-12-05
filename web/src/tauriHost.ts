// The desktop app's host: files are read and watched by the Rust side (desktop/src-tauri), which
// also keeps the library folder, the recent files list, the menus and the window title; this side
// decides what to do and asks the user. Each window runs its own app and host; Rust decides which window a file
// opens in (see `request`). Loaded only inside the desktop app.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { open, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { baseName, EXTENSIONS, type Host, type HostEvents, type OpenedFile } from './host';
import { folderOf, joinPath, type Library, type Listing } from './library';

const FILTERS = [{ name: 'Archi model', extensions: EXTENSIONS }];

/** Reads a file as bytes (a raw IPC response, not JSON). Errors arrive worded for the user. */
async function read(path: string): Promise<OpenedFile> {
  const buffer = await invoke<ArrayBuffer>('read_file', { path });
  return { name: baseName(path), path, bytes: new Uint8Array(buffer) };
}

/** The library folder on disk (desktop/src-tauri/src/library.rs). Paths are relative to it. */
function createLibrary(request: (path: string) => Promise<OpenedFile | null>): Library {
  let root: string | null = null;
  const absolute = (path: string) => {
    if (root === null) throw new Error('The library is not ready.');
    return `${root}/${path}`;
  };
  return {
    trash: true,
    list: async () => {
      const listing = await invoke<Listing>('library_list');
      root = listing.root;
      return listing;
    },
    createFolder: (path) => invoke('library_create_folder', { path }),
    // Raw bytes in the body; the names in headers, which must be ASCII.
    createModel: (folder, name, bytes) =>
      invoke<string>('library_create_model', bytes, { headers: { folder: encodeURIComponent(folder), name: encodeURIComponent(name) } }),
    read: async (path) => (await read(absolute(path))).bytes,
    write: (path, bytes) => invoke('library_write', bytes, { headers: { path: encodeURIComponent(path) } }),
    open: (path) => request(absolute(path)),
    rename: (from, to) => invoke('library_rename', { from, to }),
    remove: (path) => invoke('library_trash', { path }),
    setStarred: (path, starred) => invoke('library_set_starred', { path, starred }),
    reveal: (path) => invoke('library_reveal', { path }),
    changeLocation: async () => {
      const path = await open({ directory: true, multiple: false, title: 'Choose the library folder' });
      if (!path) return false;
      await invoke('library_set_root', { path });
      return true;
    },
  };
}

export async function createTauriHost(): Promise<Host> {
  let events: HostEvents | null = null;
  /** Events that arrived before the app connected (a file given at launch). */
  const early: ((e: HostEvents) => void)[] = [];
  const emit = (f: (e: HostEvents) => void) => (events ? f(events) : early.push(f));
  let current: string | null = null;
  let dirty = false;

  // One thing at a time: a dialog waits for the previous one.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = (task: () => Promise<unknown>) => {
    queue = queue.then(task).catch((e) => emit((ev) => ev.error(String(e))));
  };

  /** Reads `path` when it opens in this window; null when it is open in another window, which
   *  comes to the front, or opens in a new window. */
  const request = async (path: string) => (await invoke<boolean>('request_open', { path })) ? read(path) : null;

  /** Shows the file `get` reads, if any. */
  const show = (get: () => Promise<OpenedFile | null>) => serial(async () => {
    const file = await get();
    if (file) emit((e) => e.open(file));
  });

  const pickFile = async (): Promise<OpenedFile | null> => {
    const path = await open({ multiple: false, directory: false, filters: FILTERS });
    return path ? request(path) : null;
  };

  // This window's events only: Rust sends each to one window.
  const win = getCurrentWebviewWindow();
  await Promise.all([
    // Rust has decided it opens here.
    win.listen<string>('open-path', (e) => show(() => read(e.payload))),
    win.listen<string>('menu', (e) => {
      if (e.payload === 'open') show(pickFile);
      else emit((ev) => ev.command(e.payload));
    }),
    // Another program changed the open file (our own saves are not reported). The app asks, in
    // its own dialog, so the safe answer can be the default (the native one makes OK the default).
    win.listen<string>('file-changed', (e) => {
      if (e.payload === current) emit((ev) => ev.changedOnDisk(e.payload));
    }),
    win.listen<'close' | 'quit'>('close-requested', (e) => emit((ev) => ev.closeRequested(e.payload))),
    // The app decides: the library imports the files, an open model gives way to the first.
    win.onDragDropEvent((e) => {
      if (e.payload.type === 'drop' && e.payload.paths.length) {
        const { paths } = e.payload;
        emit((ev) => ev.dropped(paths));
      }
    }),
  ]);

  // Listeners first: a file handed over by the OS after this point arrives as 'open-path'.
  const initial = await invoke<string | null>('startup').catch(() => null);
  if (initial) show(() => read(initial));

  return {
    kind: 'desktop',
    library: createLibrary(request),
    pickFile,
    openPath: read,
    request,
    recents: () => invoke<string[]>('recent_files'),
    showing: (file) => {
      current = file?.path ?? null;
      void invoke('show_file', { path: current, open: file !== null });
    },
    connect: (e) => {
      events = e;
      early.splice(0).forEach((f) => f(e));
      return () => { if (events === e) events = null; };
    },
    save: async (file, source, saveAs) => {
      let path = saveAs ? null : file.path;
      if (!path) {
        path = await saveDialog({ defaultPath: file.path ?? file.name, filters: FILTERS });
        if (!path) return null;
      }
      // Raw bytes in the body (not JSON); paths in headers, which must be ASCII.
      const headers = { path: encodeURIComponent(path) };
      // Beside a `.git` folder Archi keeps a model plain and its images in a folder next to it.
      const folder = source.folder();
      const inGit = folder !== null && (await invoke<boolean>('beside_git', { path }));
      if (folder && inGit) {
        for (const image of folder.images) {
          await invoke('write_image', image.bytes, { headers: { ...headers, image: encodeURIComponent(image.path) } });
        }
      }
      await invoke('save_file', folder && inGit ? folder.xml : source.bytes(), { headers });
      current = path;
      return { name: baseName(path), path, imagesFolder: inGit };
    },
    readImage: async (modelPath, imagePath) => {
      const buffer = await invoke<ArrayBuffer | null>('read_image', { path: modelPath, image: imagePath });
      return buffer && buffer.byteLength ? new Uint8Array(buffer) : null;
    },
    setDirty: (d) => {
      if (d === dirty) return;
      dirty = d;
      void invoke('set_dirty', { dirty: d });
    },
    setTitle: (title) => void invoke('set_title', { title }),
    close: (kind) => void invoke(kind === 'quit' ? 'quit_app' : 'close_window'),
    writeExport: async (file, folder) => {
      const ext = file.name.slice(file.name.lastIndexOf('.') + 1);
      const path = folder
        ? joinPath(folder, file.name)
        : await saveDialog({ defaultPath: current ? joinPath(folderOf(current), file.name) : file.name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
      if (!path) return null;
      await invoke('write_export', file.bytes, { headers: { path: encodeURIComponent(path) } });
      return { path };
    },
    pickFolder: async () => {
      const path = await open({ directory: true, multiple: false, title: 'Choose the folder exports go to' });
      return typeof path === 'string' ? path : null;
    },
    reveal: (path) => void invoke('reveal_file', { path }),
  };
}
