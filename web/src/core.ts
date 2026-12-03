// The only caller of the wasm core. Call `initCore` once before anything else here.
import init, * as wasm from './wasm/strata_wasm.js';
import type { Metamodel } from './model';

let cachedMetamodel: Metamodel | null = null;

export async function initCore() {
  await init();
}

/** Element and relationship types, layers and aspects (computed once). */
export function metamodel(): Metamodel {
  return (cachedMetamodel ??= JSON.parse(wasm.metamodel()) as Metamodel);
}

export const coreVersion = () => wasm.version();
