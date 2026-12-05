// Where models come from. Both keep a library of models (library.ts): the browser in IndexedDB,
// where saving a library model writes it back; the desktop app (Tauri) in a folder on disk. The
// browser also opens files the user picks or drops (it cannot reopen them or watch them, and
// saves them as downloads); the desktop app reads files by path, keeps the recent files list and
// watches the open file for changes by other programs. The Tauri host is loaded only inside the
// desktop app, so the browser build never runs Tauri code.
import { BrowserLibrary } from './browserLibrary';
import { isMac } from './actions';
import { baseName, fileStem, type Library } from './library';

/** A file's bytes, as read: line endings and encoding untouched. */
export interface OpenedFile {
  /** File name, for the toolbar and window title. */
  name: string;
  /** Full path on disk (desktop), or the path in the library (browser); null for a file the
   *  browser was handed, or the sample. */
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
  /** The browser downloaded a copy (Save As); the model still saves where it did. */
  downloaded?: boolean;
  /** The browser added the model to its library (it had no place there before). */
  added?: boolean;
}

/** A file an export writes (a picture, or a ZIP of several). */
export interface ExportFile {
  name: string;
  bytes: Uint8Array;
  /** Its media type (`image/png`), for the browser's download. */
  type: string;
}

/** Where an export went: the file's path (desktop), or null when the browser downloaded it. */
export interface Exported {
  path: string | null;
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
  /** Files dropped on the window, by path (desktop: the window takes drops, not the page). */
  dropped(paths: string[]): void;
  /** Something failed; already worded for the user. */
  error(message: string): void;
}

export interface Host {
  kind: 'browser' | 'desktop';
  library: Library;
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
  /** The app now shows `file` (null: the library). The desktop watches it, lists it in its
   *  recent files and names the window after it. */
  showing(file: OpenedFile | null): void;
  /** Starts delivering events; returns the unsubscribe. */
  connect(events: HostEvents): () => void;
  /** Saves the model. Desktop: atomically to the file's path, or, for Save As or a file
   *  without one, to a path the user picks; beside a `.git` folder, `source.folder()` when it
   *  has one. Browser: a library model back into the library, any other file into the library
   *  as a new model; Save As downloads a copy of `source.bytes()` under the file's name. Returns where it went (the file to show
   *  from now on), or null when the user cancelled. */
  save(file: Pick<OpenedFile, 'name' | 'path'>, source: SaveSource, saveAs: boolean): Promise<Saved | null>;
  /** Desktop: an image a plain model refers to, from the `images` folder beside it; null when
   *  it is not there. */
  readImage?(modelPath: string, imagePath: string): Promise<Uint8Array | null>;
  /** The model has (or no longer has) unsaved changes: a dot in the window title. */
  setDirty(dirty: boolean): void;
  /** What the window shows ("Business Process View — Archisurance", the view and the file), for its title; null on
   *  the library. The desktop titles its window with it (the browser sets
   *  `document.title`). */
  setTitle(title: string | null): void;
  /** Close the window or quit after the user answered a close request (desktop). */
  close(kind: 'close' | 'quit'): void;
  /** Writes an export. Desktop: into `folder` under the file's name (replacing a file of that
   *  name), or, without a folder, where the user picks (null when cancelled). Browser: downloads
   *  it. */
  writeExport(file: ExportFile, folder: string | null): Promise<Exported | null>;
  /** Desktop: asks for the folder exports go to; null when cancelled. */
  pickFolder?(): Promise<string | null>;
  /** Desktop: shows a file in the system's file manager. */
  reveal?(path: string): void;
}

export { baseName } from './library';

/** The name of `Host.reveal` in menus and toasts. */
export const revealLabel = isMac ? 'Reveal in Finder' : 'Show in folder';

/** What the open dialogs offer: models, and Archi templates (opened as a new model). */
export const EXTENSIONS = ['archimate', 'xml', 'architemplate'];

/** Reads a dropped or picked browser File. */
export async function readFile(file: File): Promise<OpenedFile> {
  return { name: file.name, path: null, bytes: new Uint8Array(await file.arrayBuffer()) };
}

function createBrowserHost(library: BrowserLibrary): Host {
  return {
    kind: 'browser',
    library,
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
    save: async (file, source, saveAs) => {
      if (saveAs) {
        // The browser cannot write files where the user picks: hand a copy over as a download.
        // The model stays where it was (a library model still saves back into the library). An
        // archive model (a ZIP with images) stays one; see core.ts.
        download(file.name, source.bytes());
        return { name: file.name, path: file.path, downloaded: true };
      }
      if (file.path) {
        await library.write(file.path, source.bytes());
        return { name: file.name, path: file.path };
      }
      // A file the browser was handed, or an example: it has nowhere to go back to, so the
      // library keeps it from now on.
      const path = await library.createModel('', fileStem(file.name.replace(/\.[^.]*$/, '')), source.bytes());
      return { name: baseName(path), path, added: true };
    },
    setDirty: () => {},
    setTitle: () => {},
    close: () => {},
    writeExport: async (file) => {
      download(file.name, file.bytes, file.type);
      return { path: null };
    },
  };
}

export async function createHost(): Promise<Host> {
  if ('__TAURI_INTERNALS__' in window) {
    const { createTauriHost } = await import('./tauriHost');
    return createTauriHost();
  }
  return createBrowserHost(await BrowserLibrary.open());
}

/** Hands `bytes` to the user as a download named `name` (browser): a model (XML, or a ZIP
 *  archive) unless `type` says otherwise. */
export function download(name: string, bytes: Uint8Array, type?: string) {
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: type ?? (zip ? 'application/zip' : 'application/xml') }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
