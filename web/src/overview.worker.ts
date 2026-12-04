// Reads and edits library models off the main thread: a model's overview
// (crates/strata-core/src/overview.rs) takes as long as opening it, and so does setting its status,
// owner or tags, which for a large model would stall the library page.
import init, { overview, setModelProperty } from './wasm/strata_wasm.js';

const ready = init();

/** `set` given: the bytes with that model property set (`{ bytes }`); else the overview. */
self.onmessage = async ({ data }: MessageEvent<{ id: number; bytes: Uint8Array; set?: { key: string; value: string } }>) => {
  await ready;
  try {
    if (data.set) {
      const bytes = setModelProperty(data.bytes, data.set.key, data.set.value);
      self.postMessage({ id: data.id, bytes }, { transfer: [bytes.buffer] });
    } else {
      self.postMessage({ id: data.id, overview: JSON.parse(overview(data.bytes)) });
    }
  } catch (e) {
    self.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) });
  }
};
