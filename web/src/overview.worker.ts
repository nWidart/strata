// Reads library models off the main thread: a model's overview (crates/strata-core/src/overview.rs)
// takes as long as opening it, which for a large model would stall the library page.
import init, { overview } from './wasm/strata_wasm.js';

const ready = init();

self.onmessage = async ({ data }: MessageEvent<{ id: number; bytes: Uint8Array }>) => {
  await ready;
  try {
    self.postMessage({ id: data.id, overview: JSON.parse(overview(data.bytes)) });
  } catch (e) {
    self.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) });
  }
};
