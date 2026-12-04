// The library in the browser: folders and models in IndexedDB, private to this browser. Entries
// and their bytes are kept apart, so listing the library reads no model. Ported from umlaut's
// browserLibrary.ts.
import { isInside, joinPath, EXTENSION, baseName, pathError, parentOf, type Library, type LibraryEntry, type Listing } from './library';
import type { OpenedFile } from './host';

const ENTRIES = 'entries';
const FILES = 'files';
const META = 'meta';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('The library could not be saved.'));
  });
}

function openDb(): Promise<IDBDatabase> {
  const r = indexedDB.open('strata-library', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore(ENTRIES, { keyPath: 'path' });
    r.result.createObjectStore(FILES);
    r.result.createObjectStore(META);
  };
  return request(r);
}

export class BrowserLibrary implements Library {
  readonly trash = false;
  private constructor(private db: IDBDatabase) {}

  static async open(): Promise<BrowserLibrary> {
    return new BrowserLibrary(await openDb());
  }

  async list(): Promise<Listing> {
    const tx = this.db.transaction([ENTRIES, META]);
    const [entries, starred] = await Promise.all([
      request<LibraryEntry[]>(tx.objectStore(ENTRIES).getAll()),
      request<string[] | undefined>(tx.objectStore(META).get('starred')),
    ]);
    return { root: null, entries, starred: starred ?? [] };
  }

  async read(path: string): Promise<Uint8Array> {
    const bytes: Uint8Array | undefined = await request(this.db.transaction(FILES).objectStore(FILES).get(path));
    if (!bytes) throw 'That model no longer exists.';
    return bytes;
  }

  async open(path: string): Promise<OpenedFile> {
    return { name: baseName(path), path, bytes: await this.read(path) };
  }

  /** Saves a model's bytes (the app's Save). */
  async write(path: string, bytes: Uint8Array): Promise<void> {
    const tx = this.db.transaction([ENTRIES, FILES], 'readwrite');
    const entries = tx.objectStore(ENTRIES);
    const e: LibraryEntry | undefined = await request(entries.get(path));
    if (!e) throw 'That model is no longer in the library.';
    entries.put({ ...e, size: bytes.length, modified: Date.now() } satisfies LibraryEntry);
    tx.objectStore(FILES).put(bytes, path);
    await done(tx);
  }

  /** Checks that `path` can be created: a valid name in an existing folder, not taken. */
  private async checkNew(store: IDBObjectStore, path: string) {
    const err = pathError(path);
    if (err) throw err;
    const parent = parentOf(path);
    if (parent && (await request(store.get(parent)))?.kind !== 'folder') throw 'That folder no longer exists.';
    const taken = (await request(store.getAllKeys())) as string[];
    if (taken.some((k) => k.toLowerCase() === path.toLowerCase())) throw 'A folder or model with that name already exists.';
  }

  async createFolder(path: string): Promise<void> {
    const tx = this.db.transaction(ENTRIES, 'readwrite');
    const store = tx.objectStore(ENTRIES);
    await this.checkNew(store, path);
    const now = Date.now();
    store.put({ path, kind: 'folder', modified: now, created: now, size: 0 } satisfies LibraryEntry);
    await done(tx);
  }

  async createModel(folder: string, name: string, bytes: Uint8Array): Promise<string> {
    const tx = this.db.transaction([ENTRIES, FILES], 'readwrite');
    const store = tx.objectStore(ENTRIES);
    const err = pathError(joinPath(folder, name));
    if (err) throw err;
    if (folder && (await request(store.get(folder)))?.kind !== 'folder') throw 'That folder no longer exists.';
    const path = freeName((await request(store.getAllKeys())) as string[], folder, name);
    const now = Date.now();
    store.put({ path, kind: 'model', modified: now, created: now, size: bytes.length } satisfies LibraryEntry);
    tx.objectStore(FILES).put(bytes, path);
    await done(tx);
    return path;
  }

  /** Applies `move` to the path of `path` and everything under it (null deletes), with their
   *  bytes and stars. */
  private async remap(path: string, move: ((p: string) => string) | null, check?: (store: IDBObjectStore) => Promise<void>) {
    const tx = this.db.transaction([ENTRIES, FILES, META], 'readwrite');
    const store = tx.objectStore(ENTRIES);
    const files = tx.objectStore(FILES);
    const meta = tx.objectStore(META);
    await check?.(store);
    const affected = (p: string) => p === path || isInside(p, path);
    const all: LibraryEntry[] = await request(store.getAll());
    if (!all.some((e) => e.path === path)) throw 'That folder or model no longer exists.';
    for (const e of all.filter((x) => affected(x.path))) {
      store.delete(e.path);
      if (move) store.put({ ...e, path: move(e.path) });
      if (e.kind === 'model') {
        const bytes = move && (await request(files.get(e.path)));
        files.delete(e.path);
        if (move && bytes) files.put(bytes, move(e.path));
      }
    }
    const starred: string[] = (await request(meta.get('starred'))) ?? [];
    meta.put(starred.flatMap((s) => (affected(s) ? (move ? [move(s)] : []) : [s])), 'starred');
    await done(tx);
  }

  rename(from: string, to: string): Promise<void> {
    if (to === from) return Promise.resolve();
    if (isInside(to, from)) return Promise.reject('A folder cannot move into itself.');
    return this.remap(from, (p) => to + p.slice(from.length), async (store) => {
      // A change of case only is the same entry.
      if (to.toLowerCase() !== from.toLowerCase()) await this.checkNew(store, to);
      else { const err = pathError(to); if (err) throw err; }
    });
  }

  remove(path: string): Promise<void> {
    return this.remap(path, null);
  }

  async setStarred(path: string, on: boolean): Promise<void> {
    const tx = this.db.transaction(META, 'readwrite');
    const meta = tx.objectStore(META);
    const starred: string[] = ((await request(meta.get('starred'))) ?? []).filter((s: string) => s !== path);
    meta.put(on ? [...starred, path] : starred, 'starred');
    await done(tx);
  }
}

/** A path in `folder` for `name.archimate` that none of `taken` uses: "name", "name 2", … */
function freeName(taken: string[], folder: string, name: string): string {
  const used = new Set(taken.map((p) => p.toLowerCase()));
  for (let n = 1; ; n++) {
    const path = joinPath(folder, `${n === 1 ? name : `${name} ${n}`}${EXTENSION}`);
    if (!used.has(path.toLowerCase())) return path;
  }
}
