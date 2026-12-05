// The popovers that open on a surface (the canvas, the matrix) on Base UI's Popover
// (docs/ui-components.md): beside a box (an object, a cell) or at a point, kept inside the
// surface. Keys stay inside, Esc closes the popover and nothing else, and a press outside
// dismisses it. Focus is not given back on close: a choice may focus something else (a rename
// field), and the owner puts it where it belongs (the matrix grid).
import { Popover } from '@base-ui/react/popover';
import { useCallback, useMemo, type KeyboardEvent, type ReactNode, type RefObject } from 'react';

/** A point or a box, in pixels from the surface's top left. */
export interface SurfaceBox { x: number; y: number; width?: number; height?: number }

export function SurfacePopover({ within, anchor, beside, label, className, width, initialFocus, onClose, onKeyDown, children }: {
  /** The surface: what the anchor is relative to, and what the popover stays inside. */
  within: HTMLElement | null;
  anchor: SurfaceBox;
  /** Right of the anchor (else left, below or above), not over it; otherwise below it. */
  beside?: boolean;
  label: string;
  className: string;
  width: number;
  /** What takes focus on open; the popover itself when absent. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Esc or a press outside. */
  onClose(): void;
  /** Keys other than Esc; they never reach the canvas or the global shortcuts. */
  onKeyDown?(e: KeyboardEvent<HTMLDivElement>): void;
  children: ReactNode;
}) {
  // Focus moves in as the popup mounts, not a frame later as Base UI's `initialFocus` would: a
  // key pressed right after the gesture (Esc, a number) belongs to the popover, not to the
  // canvas or the grid.
  const mounted = useCallback((el: HTMLDivElement | null) => {
    if (el) (initialFocus?.current ?? el).focus({ preventScroll: true });
  }, [initialFocus]);
  const { x, y, width: w = 0, height: h = 0 } = anchor;
  const virtual = useMemo(() => ({
    getBoundingClientRect: () => {
      const r = within?.getBoundingClientRect();
      return new DOMRect((r?.left ?? 0) + x, (r?.top ?? 0) + y, w, h);
    },
  }), [within, x, y, w, h]);
  return (
    <Popover.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Popover.Portal>
        <Popover.Positioner
          className="pop-positioner"
          anchor={virtual}
          collisionBoundary={within ?? undefined}
          collisionPadding={8}
          side={beside ? 'right' : 'bottom'}
          align="start"
          sideOffset={beside ? 12 : 0}
          collisionAvoidance={beside ? { side: 'flip', align: 'shift', fallbackAxisSide: 'end' } : { side: 'shift', align: 'shift' }}
        >
          <Popover.Popup
            ref={mounted}
            className={className}
            aria-label={label}
            tabIndex={-1}
            style={{ width }}
            initialFocus={false}
            finalFocus={false}
            // Base UI closes it on Esc; other keys stay here.
            onKeyDown={(e) => {
              e.stopPropagation();
              onKeyDown?.(e);
            }}
          >
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
