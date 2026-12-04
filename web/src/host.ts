// Where models come from. The browser opens files the user picks or drops (it cannot reopen them
// or watch them); the desktop app (Tauri) reads files by path, keeps the recent files list and
// watches the open file for changes by other programs. The Tauri host is loaded only inside the
// desktop app, so the browser build never runs Tauri code.

/** A file's bytes, as read: line endings and encoding untouched. */
export interface OpenedFile {
  /** File name, for the toolbar and window title. */
  name: string;
  /** Full path on disk (desktop only). */
  path: string | null;
  bytes: Uint8Array;
}

/** What a save writes: the core's bytes, or, for a plain model with images kept in a Git work
 *  tree, the plain XML and an `images` folder beside it (as Archi saves there). */
export interface SaveSource {
  bytes(): Uint8Array;
  /** Null when the model is not a plain one that now refers to images. */
  folder(): { xml: Uint8Array; images: { path: string; bytes: Uint8Array }[] } | null;
}

/** Where a save went, and how. */
export interface Saved {
  name: string;
  path: string | null;
  /** The images went to an `images` folder beside the file (a `.git` folder is there). */
  imagesFolder?: boolean;
}

/** What the host tells the app. */
export interface HostEvents {
  /** The OS, a menu, a recent file or a drop asks to open a file. */
  open(file: OpenedFile): void;
  /** Another program changed the open file (at `path`): the app asks whether to reload it.
   *  Desktop only. */
  changedOnDisk(path: string): void;
  /** A native menu command (`close-model`, `palette`, `goto`, `save`, `save-as`, `undo`, `redo`,
   *  `select-all`, `delete`, `shortcuts`, `about`), or `action:<id>` to run a registry action. */
  command(id: string): void;
  /** The window is closing (`close`) or the app quitting (`quit`) with unsaved changes: ask,
   *  then call `Host.close` (or do nothing to cancel). Desktop only. */
  closeRequested(kind: 'close' | 'quit'): void;
  /** Something failed; already worded for the user. */
  error(message: string): void;
}

export interface Host {
  kind: 'browser' | 'desktop';
  /** Asks the user for a model file; null when cancelled (desktop: or when it opens in another
   *  window, as `request`). */
  pickFile(): Promise<OpenedFile | null>;
  /** Reads a file by path (desktop: reloading the open file). */
  openPath(path: string): Promise<OpenedFile>;
  /** Asks to open a file by path (desktop: recent files): reads it when it opens in this window;
   *  null when another window shows it (and comes to the front) or a new window opens it. */
  request(path: string): Promise<OpenedFile | null>;
  /** Recently opened files, newest first (desktop only). */
  recents(): Promise<string[]>;
  /** The app now shows `file` (null: the start screen). The desktop watches it, lists it in its
   *  recent files and names the window after it. */
  showing(file: OpenedFile | null): void;
  /** Starts delivering events; returns the unsubscribe. */
  connect(events: HostEvents): () => void;
  /** Saves the model. Desktop: atomically to the file's path, or, for Save As or a file
   *  without one, to a path the user picks; beside a `.git` folder, `source.folder()` when it
   *  has one. Browser: downloads `source.bytes()` under the file's name. Returns where it went
   *  (the file to show from now on), or null when the user cancelled. */
  save(file: Pick<OpenedFile, 'name' | 'path'>, source: SaveSource, saveAs: boolean): Promise<Saved | null>;
  /** Desktop: an image a plain model refers to, from the `images` folder beside it; null when
   *  it is not there. */
  readImage?(modelPath: string, imagePath: string): Promise<Uint8Array | null>;
  /** The model has (or no longer has) unsaved changes: a dot in the window title. */
  setDirty(dirty: boolean): void;
  /** What the window shows ("Business Process View — Archisurance", the view and the file), for its title; null on
   *  the start screen. The desktop titles its window with it (the browser sets
   *  `document.title`). */
  setTitle(title: string | null): void;
  /** Close the window or quit after the user answered a close request (desktop). */
  close(kind: 'close' | 'quit'): void;
}

export const baseName = (path: string) => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

export const EXTENSIONS = ['archimate', 'xml'];

/** Reads a dropped or picked browser File. */
export async function readFile(file: File): Promise<OpenedFile> {
  return { name: file.name, path: null, bytes: new Uint8Array(await file.arrayBuffer()) };
}

function createBrowserHost(): Host {
  return {
    kind: 'browser',
    pickFile: () =>
      new Promise((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = EXTENSIONS.map((e) => `.${e}`).join(',');
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          if (file) readFile(file).then(resolve, reject);
          else resolve(null);
        });
        input.addEventListener('cancel', () => resolve(null));
        input.click();
      }),
    openPath: () => Promise.reject(new Error('The browser cannot open files by path.')),
    request: () => Promise.reject(new Error('The browser cannot open files by path.')),
    recents: async () => [],
    showing: () => {},
    connect: () => () => {},
    save: async (file, source) => {
      // The browser cannot write files in place: hand the bytes over as a download.
      // An archive model (a ZIP with images) stays one; see core.ts.
      const bytes = source.bytes();
      const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: zip ? 'application/zip' : 'application/xml' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return { name: file.name, path: null };
    },
    setDirty: () => {},
    setTitle: () => {},
    close: () => {},
  };
}

export async function createHost(): Promise<Host> {
  if ('__TAURI_INTERNALS__' in window) {
    const { createTauriHost } = await import('./tauriHost');
    return createTauriHost();
  }
  return createBrowserHost();
}
