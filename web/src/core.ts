// The only caller of the wasm core. Call `initCore` once before anything else here.
import init, * as wasm from './wasm/strata_wasm.js';
import type { ConceptData, Metamodel, ModelSummary, Problem, SearchHit, TreeItem, ViewData } from './model';

let cachedMetamodel: Metamodel | null = null;

export async function initCore() {
  await init();
}

/** Element and relationship types, layers and aspects (computed once). */
export function metamodel(): Metamodel {
  return (cachedMetamodel ??= JSON.parse(wasm.metamodel()) as Metamodel);
}

export const coreVersion = () => wasm.version();

/** A model held by the core: the lossless document, its index and the queries over them. */
export interface OpenModel {
  summary: ModelSummary;
  /** Rows inside a folder; the top-level folders for null. Null when `id` is not a folder. */
  folderChildren(id: string | null): TreeItem[] | null;
  /** A view ready to draw; null when `id` is not a view. Cached: the model is read-only in M2. */
  view(id: string): ViewData | null;
  /** An element or relationship; null otherwise. */
  concept(id: string): ConceptData | null;
  search(query: string, limit: number): SearchHit[];
  /** Folder ids from the top level down to the one holding `id`; null when unknown. */
  locate(id: string): string[] | null;
  problems(): Problem[];
  /** The file's bytes; identical to the opened bytes until something is edited. */
  save(): Uint8Array;
  /** Frees the core's memory for this model. */
  close(): void;
}

/** Opens a model from a file's bytes. Throws an `Error` with a readable message on failure. */
export function openModel(bytes: Uint8Array): OpenModel {
  const session = wasm.Session.load(bytes);
  const views = new Map<string, ViewData | null>();
  const folders = new Map<string, TreeItem[] | null>();
  let problems: Problem[] | null = null;
  return {
    summary: JSON.parse(session.summary()) as ModelSummary,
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
    save: () => session.save(),
    close: () => session.free(),
  };
}
