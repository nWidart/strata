// The only caller of the wasm core. Call `initCore` once before anything else here.
import init, * as wasm from './wasm/strata_wasm.js';
import type { Metamodel, ModelSummary } from './model';

let cachedMetamodel: Metamodel | null = null;

export async function initCore() {
  await init();
}

/** Element and relationship types, layers and aspects (computed once). */
export function metamodel(): Metamodel {
  return (cachedMetamodel ??= JSON.parse(wasm.metamodel()) as Metamodel);
}

export const coreVersion = () => wasm.version();

/** A model held by the core: the lossless document and its index. */
export interface OpenModel {
  summary: ModelSummary;
  /** The file's bytes; identical to the opened bytes until something is edited. */
  save(): Uint8Array;
  /** Frees the core's memory for this model. */
  close(): void;
}

/** Opens a model from a file's bytes. Throws an `Error` with a readable message on failure. */
export function openModel(bytes: Uint8Array): OpenModel {
  const session = wasm.Session.load(bytes);
  return {
    summary: JSON.parse(session.summary()) as ModelSummary,
    save: () => session.save(),
    close: () => session.free(),
  };
}
