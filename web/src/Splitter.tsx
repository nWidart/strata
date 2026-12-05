// A side pane's width and visibility, a bottom panel's height, and the hairline splitter that
// resizes either (umlaut's Splitter.tsx, made to serve a pane on any side).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export interface PaneState {
  width: number;
  open: boolean;
}

interface PaneSpec {
  key: string;
  width: number;
  min: number;
  max: number;
  /** The media query under which the pane overlays the canvas (styles.css): there it starts
   *  closed, so the diagram and its dock are not covered until the user opens it. */
  overlays?: string;
  /** The pane's element, to commit a field being edited in it before it closes. */
  selector?: string;
}

function load(spec: PaneSpec): PaneState {
  const stored = remembered(spec);
  return spec.overlays && matchMedia(spec.overlays).matches ? { ...stored, open: false } : stored;
}

function remembered(spec: PaneSpec): PaneState {
  const v = recall(spec.key) as Partial<PaneState> | null;
  if (typeof v?.width === 'number' && typeof v?.open === 'boolean') return { width: clamp(v.width, spec.min, spec.max), open: v.open };
  return { width: spec.width, open: true };
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** What `remember` stored under `key`, or null. */
function recall(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null; // storage unavailable or unreadable: defaults
  }
}

function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable: not remembered
  }
}

/** A pane remembered per browser. */
export function usePane(spec: PaneSpec) {
  const [pane, setPane] = useState<PaneState>(() => load(spec));
  // Remembered once the user changes it, and only where the pane does not overlay the canvas:
  // closing it on load, or opening it for a moment on a narrow window, is not a choice for wide ones.
  const loaded = useRef(pane);
  useEffect(() => {
    if (pane === loaded.current || (spec.overlays && matchMedia(spec.overlays).matches)) return;
    remember(spec.key, pane);
  }, [pane, spec.key, spec.overlays]);
  // The window narrowing until the pane would overlay the canvas closes it, as on load; widening
  // again restores what was remembered. A field being edited in a pane that closes commits
  // first, on blur.
  useEffect(() => {
    if (!spec.overlays) return;
    const query = matchMedia(spec.overlays);
    const resized = () => {
      const next = load(spec);
      const editing = document.activeElement;
      if (!next.open && spec.selector && editing instanceof HTMLElement && editing.closest(spec.selector)) editing.blur();
      loaded.current = next;
      setPane(next);
    };
    query.addEventListener('change', resized);
    return () => query.removeEventListener('change', resized);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.overlays]);
  const toggle = useCallback(() => setPane((p) => ({ ...p, open: !p.open })), []);
  const resize = useCallback((width: number) => setPane((p) => (p.width === width ? p : { ...p, width })), []);
  return { pane, setPane, toggle, resize };
}

/** Drag to resize (within min and max), double-click to hide. `side` is where the pane is. */
export function Splitter({ side, size, setSize, hide, min, max, label }: {
  side: 'left' | 'right' | 'bottom';
  size: number;
  setSize(size: number): void;
  hide(): void;
  min: number;
  max: number;
  label: string;
}) {
  const rows = side === 'bottom';
  return (
    <div
      className={`splitter${rows ? ' rows' : ''}`}
      role="separator"
      aria-orientation={rows ? 'horizontal' : 'vertical'}
      aria-label={`Resize the ${label}`}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuemax={max}
      data-tip="Drag to resize · double-click to hide"
      onDoubleClick={hide}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const start = rows ? e.clientY : e.clientX;
        const startSize = size;
        document.body.classList.add('resizing');
        if (rows) document.body.classList.add('rows');
        const move = (ev: PointerEvent) => {
          const d = (rows ? ev.clientY : ev.clientX) - start;
          const next = side === 'left' ? startSize + d : startSize - d;
          setSize(Math.round(clamp(next, min, max)));
        };
        const up = () => {
          document.body.classList.remove('resizing', 'rows');
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    />
  );
}

const PANEL = { min: 90, max: 640 };

/** A panel under the canvas (problems, specializations) with a splitter above it; its height is
 *  remembered per browser once the user drags it. */
export function BottomPanel({ storageKey, height: initial, label, onClose, children }: {
  storageKey: string;
  height: number;
  label: string;
  onClose(): void;
  children: ReactNode;
}) {
  const [height, setHeight] = useState(() => {
    const v = recall(storageKey);
    return typeof v === 'number' ? clamp(v, PANEL.min, PANEL.max) : initial;
  });
  const loaded = useRef(height);
  useEffect(() => {
    if (height !== loaded.current) remember(storageKey, height);
  }, [height, storageKey]);
  return (
    <>
      <Splitter side="bottom" size={height} setSize={setHeight} hide={onClose} min={PANEL.min} max={PANEL.max} label={label} />
      <div className="bottom-panel" style={{ height }}>{children}</div>
    </>
  );
}
