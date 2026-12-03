// The only caller of the wasm core. Call `initCore` once before anything else here.
import init, * as wasm from './wasm/strata_wasm.js';
import type {
  BoundsOverride, Command, ConceptData, ConnectOptions, DeleteImpact, HistoryState, Masks, Metamodel, ModelSummary, Outcome,
  Report, RouteUpdate, SearchHit, TreeItem, ViewData,
} from './model';

let cachedMetamodel: Metamodel | null = null;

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
  /** Rows inside a folder; the top-level folders for null. Null when `id` is not a folder. */
  folderChildren(id: string | null): TreeItem[] | null;
  /** A view ready to draw; null when `id` is not a view. The same object until the view changes. */
  view(id: string): ViewData | null;
  /** An element or relationship; null otherwise. */
  concept(id: string): ConceptData | null;
  search(query: string, limit: number): SearchHit[];
  /** Folder ids from the top level down to the one holding `id`; null when unknown. */
  locate(id: string): string[] | null;
  /** The validator's report, cached until the model changes. */
  problems(): Report;
  /** What a connection from a diagram object or connection may reach; null when it cannot
   *  start a relationship. */
  connectOptions(view: string, part: string): ConnectOptions | null;
  /** Relationship types allowed between two concepts (or the concepts two diagram parts show). */
  relationshipsBetween(a: string, b: string): Masks | null;
  /** Runs a command. Throws an `Error` worded for the user when it is refused (nothing changed). */
  execute(command: Command): Outcome;
  /** Null when there is nothing to undo or redo. */
  undo(): Outcome | null;
  redo(): Outcome | null;
  history(): HistoryState;
  /** What `save()` returned is now on disk (or downloaded): the model is clean. */
  markSaved(): HistoryState;
  deleteImpact(ids: string[]): DeleteImpact;
  /** Routes of the connections that move while objects are dragged (no change to the model). */
  routes(view: string, moved: BoundsOverride[]): RouteUpdate[];
  /** The file's bytes; identical to the opened bytes until something is edited. */
  save(): Uint8Array;
  /** Changes so far; `subscribe` is told about each. */
  rev(): number;
  subscribe(listener: () => void): () => void;
  /** Frees the core's memory for this model. */
  close(): void;
}

/** Opens a model from a file's bytes. Throws an `Error` with a readable message on failure. */
export function openModel(bytes: Uint8Array): OpenModel {
  // New ids must not collide with another session's (models are merged in Git).
  const [hi, lo] = crypto.getRandomValues(new Uint32Array(2));
  const session = wasm.Session.load(bytes, hi, lo);
  const views = new Map<string, ViewData | null>();
  const folders = new Map<string, TreeItem[] | null>();
  let problems: Report | null = null;
  // Read now: callers may still read it after `close()`.
  let summary: ModelSummary | null = JSON.parse(session.summary());
  let rev = 0;
  const listeners = new Set<() => void>();

  const applied = (outcome: Outcome | null): Outcome | null => {
    if (!outcome) return null;
    const d = outcome.delta;
    for (const id of [...d.views, ...d.removed]) views.delete(id);
    if (d.tree || d.removed.length || d.upserted.length) {
      folders.clear();
      problems = null;
      summary = null;
    }
    rev++;
    listeners.forEach((l) => l());
    return outcome;
  };

  return {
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
    concept: (id) => JSON.parse(session.concept(id)),
    search: (query, limit) => JSON.parse(session.search(query, limit)),
    locate: (id) => JSON.parse(session.locate(id)),
    problems: () => (problems ??= JSON.parse(session.problems())),
    connectOptions: (view, part) => JSON.parse(session.connectOptions(view, part)),
    relationshipsBetween: (a, b) => JSON.parse(session.relationshipsBetween(a, b)),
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
    routes: (view, moved) => JSON.parse(session.routes(view, JSON.stringify(moved))),
    save: () => session.save(),
    rev: () => rev,
    subscribe: (l) => {
      listeners.add(l);
      return () => { listeners.delete(l); };
    },
    close: () => session.free(),
  };
}
