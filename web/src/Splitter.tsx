// A side pane's width and visibility, and the hairline splitter that resizes it (umlaut's
// Splitter.tsx, made to serve a pane on either side).
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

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
  try {
    const v = JSON.parse(localStorage.getItem(spec.key) ?? 'null');
    if (typeof v?.width === 'number' && typeof v?.open === 'boolean') return { width: Math.min(Math.max(v.width, spec.min), spec.max), open: v.open };
  } catch {
    // storage unavailable: defaults
  }
  return { width: spec.width, open: true };
}

/** A pane remembered per browser. */
export function usePane(spec: PaneSpec) {
  const [pane, setPane] = useState<PaneState>(() => load(spec));
  // Remembered once the user changes it, and only where the pane does not overlay the canvas:
  // closing it on load, or opening it for a moment on a narrow window, is not a choice for wide ones.
  const loaded = useRef(pane);
  useEffect(() => {
    if (pane === loaded.current || (spec.overlays && matchMedia(spec.overlays).matches)) return;
    try {
      localStorage.setItem(spec.key, JSON.stringify(pane));
    } catch {
      // storage unavailable: not remembered
    }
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
  return { pane, setPane, toggle };
}

/** Drag to resize (within min and max), double-click to hide. `side` is where the pane is. */
export function Splitter({ side, pane, setPane, toggle, min, max, label }: {
  side: 'left' | 'right';
  pane: PaneState;
  setPane: Dispatch<SetStateAction<PaneState>>;
  toggle(): void;
  min: number;
  max: number;
  label: string;
}) {
  if (!pane.open) return null;
  return (
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize the ${label}`}
      aria-valuenow={pane.width}
      aria-valuemin={min}
      aria-valuemax={max}
      data-tip="Drag to resize · double-click to hide"
      onDoubleClick={toggle}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const startX = e.clientX;
        const startW = pane.width;
        document.body.classList.add('resizing');
        const move = (ev: PointerEvent) => {
          const dx = ev.clientX - startX;
          const w = side === 'left' ? startW + dx : startW - dx;
          setPane((p) => ({ ...p, width: Math.round(Math.min(Math.max(w, min), max)) }));
        };
        const up = () => {
          document.body.classList.remove('resizing');
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    />
  );
}
