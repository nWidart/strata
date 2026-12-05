// Tooltips: one Base UI tooltip for the whole app, shown for any element with `data-tip`, in
// place of the native `title`, whose delay (about a second) the browser sets. One delegated
// listener drives it instead of a trigger per element: the canvas, the tree and the matrix
// have thousands, and a label set from the DOM (a cut canvas label) needs no React state.
import { Tooltip } from '@base-ui/react/tooltip';
import { useEffect, useState } from 'react';

/** Hover this long before the first tooltip shows. */
const DELAY = 400;
/** Within this long after one hides, the next shows at once: moving along a toolbar. */
const GRACE = 300;

const tipOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null);

/** Mounted once at the root. */
export function Tooltips() {
  const [open, setOpen] = useState(false);
  // The last anchor and label, kept while the tooltip fades out.
  const [shown, setShown] = useState<{ anchor: HTMLElement; label: string } | null>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    let showing = false;
    let hiddenAt = -Infinity;
    let timer: number | undefined;
    const show = (el: HTMLElement) => {
      showing = true;
      setShown({ anchor: el, label: el.dataset.tip! });
      setOpen(true);
    };
    const hide = () => {
      clearTimeout(timer);
      if (!showing) return;
      showing = false;
      hiddenAt = performance.now();
      setOpen(false);
    };
    // The pointer or keyboard focus is now on `el` (null: on nothing with a tooltip).
    const point = (el: HTMLElement | null) => {
      if (el === current) return;
      current = el;
      clearTimeout(timer);
      if (!el || !el.dataset.tip) return hide();
      if (showing || performance.now() - hiddenAt < GRACE) show(el);
      else timer = window.setTimeout(() => show(el), DELAY);
    };
    const listeners: [EventTarget, string, (e: never) => void, boolean?][] = [
      [document, 'pointerover', (e: PointerEvent) => { if (e.pointerType === 'mouse') point(tipOf(e.target)); }],
      [document, 'pointerout', (e: PointerEvent) => { if (!e.relatedTarget) point(null); }],
      [document, 'focusin', (e: FocusEvent) => { const el = tipOf(e.target); if (el?.matches(':focus-visible')) point(el); }],
      [document, 'focusout', () => point(null)],
      // A press, Esc or a scroll hides it until the pointer moves to something else. Esc goes
      // on to what it closes (a dialog, a menu, the selection): the tooltip takes no press.
      [document, 'pointerdown', hide, true],
      [document, 'keydown', (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); }, true],
      [document, 'scroll', hide, true],
    ];
    for (const [target, type, f, capture] of listeners) target.addEventListener(type, f as EventListener, capture);
    return () => {
      clearTimeout(timer);
      for (const [target, type, f, capture] of listeners) target.removeEventListener(type, f as EventListener, capture);
    };
  }, []);

  return (
    // Opening and closing are the listeners' alone: Base UI's own dismissals are refused, and
    // the Esc it would stop goes on.
    <Tooltip.Root open={open} onOpenChange={(_, details) => { details.cancel(); details.allowPropagation(); }}>
      <Tooltip.Portal>
        {/* A manual popover, so it shows in the top layer, above a modal <dialog> too. */}
        <Tooltip.Positioner
          className="tooltip-positioner"
          anchor={shown?.anchor}
          positionMethod="fixed"
          sideOffset={6}
          collisionPadding={8}
          popover="manual"
          ref={(el) => el?.showPopover()}
        >
          <Tooltip.Popup className="tooltip">{shown?.label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
