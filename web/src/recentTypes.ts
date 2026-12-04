// The element types and specializations created last, most recent first: the creation dock
// shows them. Kept in localStorage per browser (or desktop app), like the theme. A
// specialization is kept by its type and name (`kindKey`), so another model's specialization of
// the same name shows too.
import { useSyncExternalStore } from 'react';
import type { ElementTypeName } from './model';

const KEY = 'strata.recentTypes';
const MAX = 5;
const DEFAULTS: string[] = ['BusinessActor', 'BusinessProcess', 'ApplicationComponent', 'Node'];

let recent: string[] = read();
const listeners = new Set<() => void>();

/** What the dock remembers: an element type, or `Type|Name` for a specialization of it. */
export const kindKey = (type: ElementTypeName, profile?: string) => (profile ? `${type}|${profile}` : type);

/** A remembered kind's type and specialization name. */
export function parseKind(key: string): { type: ElementTypeName; profile?: string } {
  const bar = key.indexOf('|');
  return bar < 0 ? { type: key as ElementTypeName } : { type: key.slice(0, bar) as ElementTypeName, profile: key.slice(bar + 1) };
}

function read(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(v) && v.every((t) => typeof t === 'string')) return (v as string[]).slice(0, MAX);
  } catch {
    // Unreadable: start over.
  }
  return DEFAULTS;
}

/** Puts a kind first. */
export function noteUsed(key: string) {
  recent = [key, ...recent.filter((t) => t !== key)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(recent));
  } catch {
    // Private mode: kept for this session.
  }
  listeners.forEach((l) => l());
}

export function useRecentTypes(): string[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => { listeners.delete(l); };
    },
    () => recent,
  );
}
