// The model library: folders and models, addressed by paths relative to the library with `/`
// between names. The desktop app keeps it in a folder on disk (desktop/src-tauri/src/library.rs);
// the browser keeps it in IndexedDB (browserLibrary.ts). Both behave the same as seen from here.
// Ported from umlaut's diagram library (web/src/library.ts there).
import type { OpenedFile } from './host';

export interface LibraryEntry {
  path: string;
  kind: 'folder' | 'model';
  /** Milliseconds since the epoch. */
  modified: number;
  created: number;
  /** Bytes; 0 for folders. */
  size: number;
}

export interface Listing {
  /** The library folder on disk, or null in the browser. */
  root: string | null;
  entries: LibraryEntry[];
  starred: string[];
}

/** Every method rejects with a message for the user when it fails. */
export interface Library {
  list(): Promise<Listing>;
  createFolder(path: string): Promise<void>;
  /** Adds a model holding `bytes` to `folder`, named `name.archimate` (numbered if taken);
   *  returns its path. The bytes are kept as they are. */
  createModel(folder: string, name: string, bytes: Uint8Array): Promise<string>;
  /** A model's bytes. */
  read(path: string): Promise<Uint8Array>;
  /** Opens a model: its file, or null when it opens elsewhere (desktop: another window). */
  open(path: string): Promise<OpenedFile | null>;
  /** Renames or moves; never replaces an existing entry. */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  setStarred(path: string, starred: boolean): Promise<void>;
  /** Removing moves to the system trash (desktop) rather than deleting for good (browser). */
  readonly trash: boolean;
  /** Lets the user pick another library folder; resolves true when it changed. Desktop only. */
  changeLocation?(): Promise<boolean>;
  /** Shows the entry in the file manager. Desktop only. */
  reveal?(path: string): Promise<void>;
}

export const EXTENSION = '.archimate';

/** The last name in a path, a library path (`/`) or a file's (`/` or `\\`). */
export const baseName = (path: string) => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
export const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const isInside = (path: string, folder: string) => !folder || path.startsWith(`${folder}/`);

/** Whether a file name is a model the library lists. */
export const isModelFile = (name: string) => name.toLowerCase().endsWith(EXTENSION) && !name.startsWith('.');

/** Archi templates: imported as a new model made from them, as Archi does. */
export const TEMPLATE_EXTENSION = '.architemplate';
export const isTemplateFile = (name: string) => name.toLowerCase().endsWith(TEMPLATE_EXTENSION) && !name.startsWith('.');

/** A model's name made a file name (without `.archimate`): without the characters file systems
 *  refuse or the library does not take. */
export const fileStem = (modelName: string) => modelName.replace(/[\\/:*?"<>|\0]/g, '').replace(/^\.+/, '').trim() || 'Model';

/** A file or entry name without `.archimate`. */
export function displayName(path: string): string {
  const name = baseName(path);
  return isModelFile(name) ? name.slice(0, -EXTENSION.length) : name;
}

/** Why `name` cannot name a folder or model, or null. Mirrors library.rs. */
export function nameError(name: string): string | null {
  if (!name.trim()) return 'Enter a name.';
  if (name.startsWith('.')) return 'A name cannot start with a dot.';
  if (/[/\\:\0]/.test(name)) return 'A name cannot contain / \\ or :';
  return null;
}

/** Why `path` cannot name a folder or model (the first bad name in it), or null. */
export const pathError = (path: string) => path.split('/').map(nameError).find(Boolean) ?? null;

export type SortKey = 'modified' | 'name' | 'created';
export const SORTS: { key: SortKey; label: string }[] = [
  { key: 'modified', label: 'Last edited' },
  { key: 'name', label: 'Name' },
  { key: 'created', label: 'Date created' },
];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Names A to Z, dates newest first. */
export function sortEntries(entries: LibraryEntry[], key: SortKey): LibraryEntry[] {
  const byName = (a: LibraryEntry, b: LibraryEntry) => collator.compare(displayName(a.path), displayName(b.path));
  return [...entries].sort((a, b) => (key === 'name' ? byName(a, b) : b[key] - a[key] || byName(a, b)));
}

/** Whether `text` contains every word of `query`, ignoring case. */
export function matches(text: string, query: string): boolean {
  const hay = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}
