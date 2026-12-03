// The element types created last, most recent first: the creation dock shows them. Kept in
// localStorage per browser (or desktop app), like the theme.
import { useSyncExternalStore } from 'react';
import type { ElementTypeName } from './model';

const KEY = 'strata.recentTypes';
const MAX = 5;
const DEFAULTS: ElementTypeName[] = ['BusinessActor', 'BusinessProcess', 'ApplicationComponent', 'Node'];

let recent: ElementTypeName[] = read();
const listeners = new Set<() => void>();

function read(): ElementTypeName[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(v) && v.every((t) => typeof t === 'string')) return (v as ElementTypeName[]).slice(0, MAX);
  } catch {
    // Unreadable: start over.
  }
  return DEFAULTS;
}

/** Puts a type first. */
export function noteUsed(type: ElementTypeName) {
  recent = [type, ...recent.filter((t) => t !== type)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(recent));
  } catch {
    // Private mode: kept for this session.
  }
  listeners.forEach((l) => l());
}

export function useRecentTypes(): ElementTypeName[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => { listeners.delete(l); };
    },
    () => recent,
  );
}
