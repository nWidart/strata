// What library cards show of each model (`Overview`), read once per version of a file: in a Web
// Worker (overview.worker.ts, which also makes the library's edits to a model's properties), one file at a time in the order asked, and kept in IndexedDB by
// source (a path) with the size and modification time it was read at. An unchanged file is
// never read twice, here or after a restart.
import { useEffect, useState } from 'react';
import { coreVersion } from './core';
import type { Overview } from './model';

export type OverviewResult = { overview: Overview; error?: undefined } | { overview?: undefined; error: string };

/** A file to read: where it is, its version, and how to get its bytes. */
export interface OverviewSource {
  /** A path naming the file for as long as it exists (desktop: absolute; browser: library path). */
  key: string;
  /** Changes whenever the file does: its size and modification time. */
  stamp: string;
  bytes(): Promise<Uint8Array>;
}

const STORE = 'overviews';
let db: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  return (db ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open('strata-overviews', 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      // Without the cache the library still works; files are just read again.
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}

async function cached(key: string, stamp: string): Promise<OverviewResult | null> {
  const d = await openDb();
  if (!d) return null;
  return new Promise((resolve) => {
    const r = d.transaction(STORE).objectStore(STORE).get(key);
    // Results of another core may have another shape: read again.
    r.onsuccess = () => resolve(r.result?.stamp === stamp && r.result.core === coreVersion() ? (r.result.result as OverviewResult) : null);
    r.onerror = () => resolve(null);
  });
}

async function keep(key: string, stamp: string, result: OverviewResult) {
  const d = await openDb();
  d?.transaction(STORE, 'readwrite').objectStore(STORE).put({ stamp, core: coreVersion(), result }, key);
}

type Reply = { overview?: Overview; bytes?: Uint8Array; error?: string };
let worker: Worker | null = null;
let lastId = 0;
const replies = new Map<number, (r: Reply) => void>();

function ask(bytes: Uint8Array, set?: { key: string; value: string }): Promise<Reply> {
  if (!worker) {
    worker = new Worker(new URL('./overview.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { id, ...reply } }: MessageEvent<{ id: number } & Reply>) => {
      replies.get(id)?.(reply);
      replies.delete(id);
    };
  }
  const id = ++lastId;
  return new Promise((resolve) => {
    replies.set(id, resolve);
    worker!.postMessage({ id, bytes, set }, [bytes.buffer]);
  });
}

const compute = async (bytes: Uint8Array): Promise<OverviewResult> => {
  const r = await ask(bytes);
  return r.error !== undefined ? { error: r.error } : { overview: r.overview! };
};

/** A model's bytes with one of its own properties set (an empty value removes it), changing
 *  that line only. Rejects with the core's message. */
export async function setModelProperty(bytes: Uint8Array, key: string, value: string): Promise<Uint8Array> {
  const r = await ask(bytes, { key, value });
  if (r.error !== undefined) throw r.error;
  return r.bytes!;
}

/** Results of this session by key, each with the stamp it was read at; and reads asked for, by
 *  key and stamp, run in order. */
const memory = new Map<string, { stamp: string; result: OverviewResult }>();
const pending = new Map<string, Promise<OverviewResult>>();
let queue: Promise<unknown> = Promise.resolve();

const idOf = (s: OverviewSource) => `${s.key}\n${s.stamp}`;
const remembered = (s: OverviewSource) => {
  const m = memory.get(s.key);
  return m?.stamp === s.stamp ? m.result : undefined;
};

export function overviewOf(source: OverviewSource): Promise<OverviewResult> {
  const known = remembered(source);
  if (known) return Promise.resolve(known);
  const id = idOf(source);
  let p = pending.get(id);
  if (!p) {
    p = (async () => {
      const hit = await cached(source.key, source.stamp);
      if (hit) return hit;
      // One file at a time: reading several large models at once would hold them all in memory.
      const run = queue.then(async () => {
        let result: OverviewResult;
        try {
          result = await compute(await source.bytes());
        } catch (e) {
          result = { error: e instanceof Error ? e.message : String(e) };
        }
        void keep(source.key, source.stamp, result);
        return result;
      });
      queue = run.catch(() => {});
      return run;
    })();
    pending.set(id, p);
    p.then((result) => { memory.set(source.key, { stamp: source.stamp, result }); pending.delete(id); });
  }
  return p;
}

/** The overviews of `sources` by key, each once read, in the order given. Meanwhile a source
 *  shows what an earlier version of its file held, if this session read one, else nothing. */
export function useOverviews(sources: OverviewSource[]): ReadonlyMap<string, OverviewResult> {
  const [found, setFound] = useState<ReadonlyMap<string, OverviewResult>>(new Map());
  // A source's identity is its key and stamp: a new list of the same files reads nothing again.
  const ids = sources.map(idOf).join('\0');
  useEffect(() => {
    let live = true;
    const next = new Map<string, OverviewResult>();
    const flush = () => { if (live) setFound(new Map(next)); };
    let scheduled = false;
    for (const s of sources) {
      const known = remembered(s);
      if (known) { next.set(s.key, known); continue; }
      const earlier = memory.get(s.key);
      if (earlier) next.set(s.key, earlier.result);
      void overviewOf(s).then((r) => {
        next.set(s.key, r);
        // Several results in a row update the page once.
        if (!scheduled) { scheduled = true; setTimeout(() => { scheduled = false; flush(); }, 30); }
      });
    }
    flush();
    return () => { live = false; };
  }, [ids]);
  return found;
}
