// The only caller of the wasm core. Call `initCore` once before anything else here.
import init, * as wasm from './wasm/strata_wasm.js';
import type {
  ArchiveImage, BendpointsOverride, BoundsOverride, Command, ConceptData, ConnectionEnd, ConnectOptions, DeleteImpact, FindHit, FindQuery, HistoryState, ImportResult, ItemRef, Masks, Matrix, MatrixQuery, Metamodel, ModelSummary, NestedChoice, Outcome,
  ProfileData, ProfilePick, Report, RouteUpdate, SearchHit, Snapshot, TreeItem, ViewData,
} from './model';

let cachedMetamodel: Metamodel | null = null;

/** How long edits must pause before the problems are recomputed. Validating a 20 MB model
 *  takes over 100 ms, which commands (under 5 ms) must not pay each time. */
export const PROBLEMS_DELAY_MS = 300;

export async function initCore() {
  await init();
}

/** Element and relationship types, layers and aspects (computed once). */
export function metamodel(): Metamodel {
  return (cachedMetamodel ??= JSON.parse(wasm.metamodel()) as Metamodel);
}

export const coreVersion = () => wasm.version();

/** A model held by the core: the lossless document, its index, its undo history and the queries
 *  over them. Query results are cached until a command, undo or redo changes what they show (the
 *  outcome's delta says what); `rev()` counts those changes, for re-rendering. */
export interface OpenModel {
  readonly summary: ModelSummary;
  /** Opened in Archi's archive format (a ZIP with `model.xml` and images): saved as one again,
   *  even once no image is left (Archi would write plain XML; it reads both). */
  readonly isArchive: boolean;
  /** `save()` writes an archive: it was one, or the model now refers to an image (a plain model
   *  that gains its first image becomes an archive, as in Archi). */
  savesAsArchive(): boolean;
  /** The images the model holds: the archive's, those added and those read from a folder. */
  readonly images: ArchiveImage[];
  /** Adds an image file's bytes (Archi's "Choose image") and returns the path to refer to it by
   *  (`images/_….png`); bytes already held give that image's path. Throws an `Error` worded for
   *  the user when they are not an image. Nothing is saved until something refers to it. */
  addImage(bytes: Uint8Array, fileName: string): string;
  /** Images a plain model refers to, to read from the `images` folder beside it (desktop). */
  imagePaths(): string[];
  /** Holds an image read from that folder under `path`; false when ignored. */
  loadImage(path: string, bytes: Uint8Array): boolean;
  /** For a plain model kept beside a `.git` folder: the plain XML, and the images it refers to,
   *  for an `images` folder beside it (as Archi saves there). */
  savePlain(): { xml: Uint8Array; images: { path: string; bytes: Uint8Array }[] };
  /** The model's specializations, in file order (kept until an edit may change them). */
  profiles(): ProfileData[];
  /** The concepts that have a specialization; null for another id. */
  profileUses(id: string): ItemRef[] | null;
  /** Imports specializations from another model's bytes (a pack or any model), merged by name
   *  and type in one undo step, their images copied and stored once. Throws an `Error` worded
   *  for the user when the source is not a model or lacks a pick. */
  importProfiles(source: Uint8Array, picks: ProfilePick[]): ImportResult;
  /** A blob URL showing an image the model refers to (`ViewNode.image`, `ProfileData.image`),
   *  made once and revoked on `close()`; null when the file does not hold it or it is not an
   *  image a browser shows. */
  imageUrl(path: string): string | null;
  /** The bytes of an image the model holds; null otherwise. */
  imageBytes(path: string): Uint8Array | null;
  /** Rows inside a folder; the top-level folders for null. Null when `id` is not a folder. */
  folderChildren(id: string | null): TreeItem[] | null;
  /** A view ready to draw; null when `id` is not a view. The same object until the view changes. */
  view(id: string): ViewData | null;
  /** An element or relationship; null otherwise. */
  concept(id: string): ConceptData | null;
  search(query: string, limit: number): SearchHit[];
  find(query: FindQuery): FindHit[];
  /** The relationship matrix `query` asks for: its rows, columns and filled cells. */
  matrix(query: MatrixQuery): Matrix;
  /** Folder ids from the top level down to the one holding `id`; null when unknown. */
  locate(id: string): string[] | null;
  /** The validator's report on the model as it is now (computed here if an edit may have
   *  changed it). */
  problems(): Report;
  /** The last report, without waiting: after an edit that may change it, it is recomputed
   *  once edits pause (`PROBLEMS_DELAY_MS`), so commands never wait for the validator.
   *  `subscribeProblems` is told when it is replaced. */
  latestProblems(): Report;
  subscribeProblems(listener: () => void): () => void;
  /** What a connection from a diagram object or connection may reach; null when it cannot
   *  start a relationship. */
  connectOptions(view: string, part: string): ConnectOptions | null;
  /** The objects and connections one end of `connection` may be moved to (`reconnect`);
   *  null when it is not a connection. */
  reconnectOptions(connection: string, end: ConnectionEnd): string[] | null;
  /** Relationship types allowed between two concepts (or the concepts two diagram parts show). */
  relationshipsBetween(a: string, b: string): Masks | null;
  /** The nested relationships Archi offers when diagram objects are put inside the element box
   *  `parent`: only the children offered one. */
  nestedChoices(parent: string, children: string[]): NestedChoice[];
  /** Archi's copy of diagram objects of one view (`null`: nothing to copy). */
  copySnapshot(ids: string[]): Snapshot | null;
  /** Runs a command. Throws an `Error` worded for the user when it is refused (nothing changed). */
  execute(command: Command): Outcome;
  /** Null when there is nothing to undo or redo. */
  undo(): Outcome | null;
  redo(): Outcome | null;
  history(): HistoryState;
  /** What `save()` returned is now on disk (or downloaded): the model is clean. */
  markSaved(): HistoryState;
  deleteImpact(ids: string[]): DeleteImpact;
  /** Routes of the connections that move while objects are dragged, or a connection's
   *  bendpoints are (no change to the model). */
  routes(view: string, moved: BoundsOverride[], bent: BendpointsOverride[]): RouteUpdate[];
  /** The file's bytes; identical to the opened bytes until something is edited. */
  save(): Uint8Array;
  /** Changes so far; `subscribe` is told about each. */
  rev(): number;
  subscribe(listener: () => void): () => void;
  /** Frees the core's memory for this model. */
  close(): void;
}

/** A ZIP file's files (a vendor's icon set): names, and each one's bytes on demand. Throws an
 *  `Error` when the bytes are not a ZIP file. Call `close()` when done. */
export function openZip(bytes: Uint8Array): { names: string[]; file(name: string): Uint8Array | null; close(): void } {
  const zip = wasm.Zip.read(bytes);
  return {
    names: JSON.parse(zip.names()) as string[],
    file: (name) => (zip.file(name) as Uint8Array | undefined) ?? null,
    close: () => zip.free(),
  };
}

/** The local date and time as the core dates ZIP entries: year, month (from 1), day, hour,
 *  minute, second. */
function localNow(): Uint32Array {
  const d = new Date();
  return new Uint32Array([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()]);
}

/** A ZIP file of these entries, in order, written by the core (`archive::zip`), dated now. */
export function writeZip(entries: { name: string; bytes: Uint8Array }[]): Uint8Array {
  const zip = new wasm.ZipWriter();
  try {
    for (const e of entries) zip.add(e.name, e.bytes);
    return zip.finish(localNow());
  } finally {
    zip.free();
  }
}

/** How a file's bytes open: the file itself, a copy with new ids (a starter) or a new model
 *  from an Archi template (`.architemplate`). A copy and a template's model are unsaved. */
export type OpenAs = 'file' | 'copy' | 'template';

/** Whether the bytes are an Archi template (`.architemplate`). */
export const isTemplate = (bytes: Uint8Array) => wasm.isTemplate(bytes);

/** Opens a model from a file's bytes. Throws an `Error` with a readable message on failure. */
export function openModel(bytes: Uint8Array, as: OpenAs = 'file'): OpenModel {
  // New ids must not collide with another session's (models are merged in Git).
  const [hi, lo] = crypto.getRandomValues(new Uint32Array(2));
  const open = { file: wasm.Session.load, copy: wasm.Session.copyOf, template: wasm.Session.fromTemplate }[as];
  return wrap(open(bytes, hi, lo));
}

/** A new empty model, as Archi's File › New › Empty Model makes it (unsaved). */
export function newModel(): OpenModel {
  const [hi, lo] = crypto.getRandomValues(new Uint32Array(2));
  return wrap(wasm.Session.newModel(hi, lo));
}

function wrap(session: wasm.Session): OpenModel {
  const views = new Map<string, ViewData | null>();
  const folders = new Map<string, TreeItem[] | null>();
  let profiles: ProfileData[] | null = null;
  const imageUrls = new Map<string, string | null>();
  let problems: Report | null = null;
  /** `problems` is from before an edit that may have changed it. */
  let stale = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const problemListeners = new Set<() => void>();
  let closed = false;
  const refreshProblems = () => {
    clearTimeout(timer);
    timer = undefined;
    if (closed) return;
    problems = JSON.parse(session.problems());
    stale = false;
    problemListeners.forEach((l) => l());
  };
  // Read now: callers may still read it after `close()`.
  let summary: ModelSummary | null = JSON.parse(session.summary());
  const modelId = summary!.id;
  let rev = 0;
  const listeners = new Set<() => void>();

  const applied = (outcome: Outcome | null): Outcome | null => {
    if (!outcome) return null;
    const d = outcome.delta;
    for (const id of [...d.views, ...d.removed]) views.delete(id);
    // Moving, resizing and editing diagram objects (upserted, `tree` false) changes neither the
    // tree nor the counts: recounting a 20 MB model would cost a nudge some 40 ms.
    if (d.tree || d.removed.length) {
      folders.clear();
      summary = null;
    }
    // The model's own name or properties.
    if (d.upserted.includes(modelId)) summary = null;
    if (d.profiles || d.tree || d.removed.length) profiles = null;
    if (outcome.revalidate && problems) {
      stale = true;
      clearTimeout(timer);
      timer = setTimeout(refreshProblems, PROBLEMS_DELAY_MS);
    }
    rev++;
    listeners.forEach((l) => l());
    return outcome;
  };

  const isArchive = session.isArchive();
  let images: ArchiveImage[] | null = null;
  const imageBytes = (path: string) => {
    const image = session.image(path);
    if (!image) return null;
    const bytes = image.bytes as Uint8Array;
    image.free();
    return bytes;
  };
  return {
    isArchive,
    savesAsArchive: () => session.savesAsArchive(),
    get images() {
      return (images ??= JSON.parse(session.images()) as ArchiveImage[]);
    },
    addImage: (bytes, fileName) => {
      const path = session.addImage(bytes, fileName);
      images = null;
      return path;
    },
    imagePaths: () => JSON.parse(session.imagePaths()),
    loadImage: (path, bytes) => {
      images = null;
      return session.loadImage(path, bytes);
    },
    savePlain: () => ({
      xml: session.savePlain(),
      images: (JSON.parse(session.imagePaths()) as string[]).flatMap((path) => {
        const bytes = imageBytes(path);
        return bytes ? [{ path, bytes }] : [];
      }),
    }),
    get summary() {
      return (summary ??= JSON.parse(session.summary()) as ModelSummary);
    },
    folderChildren: (id) => {
      const key = id ?? '';
      if (!folders.has(key)) folders.set(key, JSON.parse(session.folderChildren(key)));
      return folders.get(key)!;
    },
    view: (id) => {
      if (!views.has(id)) views.set(id, JSON.parse(session.view(id)));
      return views.get(id)!;
    },
    profiles: () => (profiles ??= JSON.parse(session.profiles()) as ProfileData[]),
    profileUses: (id) => JSON.parse(session.profileUses(id)),
    importProfiles: (source, picks) => {
      const result = JSON.parse(session.importProfiles(source, JSON.stringify(picks))) as ImportResult;
      images = null;
      applied(result.outcome);
      return result;
    },
    imageBytes,
    imageUrl: (path) => {
      if (!imageUrls.has(path)) {
        const image = closed ? undefined : session.image(path);
        let url: string | null = null;
        if (image) {
          url = URL.createObjectURL(new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: image.mediaType }));
          image.free();
        }
        imageUrls.set(path, url);
      }
      return imageUrls.get(path)!;
    },
    concept: (id) => JSON.parse(session.concept(id)),
    search: (query, limit) => JSON.parse(session.search(query, limit)),
    find: (query) => JSON.parse(session.find(JSON.stringify(query))),
    matrix: (query) => JSON.parse(session.matrix(JSON.stringify(query))),
    locate: (id) => JSON.parse(session.locate(id)),
    problems: () => {
      if (!problems || stale) refreshProblems();
      return problems!;
    },
    latestProblems: () => {
      if (!problems) refreshProblems();
      return problems!;
    },
    subscribeProblems: (l) => {
      problemListeners.add(l);
      return () => { problemListeners.delete(l); };
    },
    connectOptions: (view, part) => JSON.parse(session.connectOptions(view, part)),
    reconnectOptions: (connection, end) => JSON.parse(session.reconnectOptions(connection, end)),
    relationshipsBetween: (a, b) => JSON.parse(session.relationshipsBetween(a, b)),
    nestedChoices: (parent, children) => JSON.parse(session.nestedChoices(parent, JSON.stringify(children))),
    copySnapshot: (ids) => JSON.parse(session.copySnapshot(JSON.stringify(ids))),
    execute: (command) => applied(JSON.parse(session.execute(JSON.stringify(command), Date.now())))!,
    undo: () => applied(JSON.parse(session.undo())),
    redo: () => applied(JSON.parse(session.redo())),
    history: () => JSON.parse(session.history()),
    markSaved: () => {
      const h = JSON.parse(session.markSaved()) as HistoryState;
      rev++;
      listeners.forEach((l) => l());
      return h;
    },
    deleteImpact: (ids) => JSON.parse(session.deleteImpact(JSON.stringify(ids))),
    routes: (view, moved, bent) => JSON.parse(session.routes(view, JSON.stringify(moved), JSON.stringify(bent))),
    save: () => {
      // An archive's rewritten model.xml is dated with the save time, in local time, as Archi's
      // ZipOutputStream dates it.
      return session.save(localNow());
    },
    rev: () => rev,
    subscribe: (l) => {
      listeners.add(l);
      return () => { listeners.delete(l); };
    },
    close: () => {
      closed = true;
      for (const url of imageUrls.values()) if (url) URL.revokeObjectURL(url);
      imageUrls.clear();
      clearTimeout(timer);
      session.free();
    },
  };
}
