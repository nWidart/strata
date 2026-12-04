// The app's clipboard for diagram objects: Archi's LocalClipboard holding a CopySnapshot. The
// snapshot comes from the core (`copySnapshot`) and holds copies of everything copied, so a
// paste works after the originals change, are cut or deleted, or in another model. Where a
// paste goes follows Archi's `CopySnapshot.calculateXYOffset`: the copied objects' top-left at
// the last press on the canvas since the last copy or paste, else 10 px further than the last
// paste. Native copy and paste events (the desktop app's Edit menu) also carry the snapshot as
// MIME, so it reaches another window.
import type { Point, Snapshot } from './model';

export const SNAPSHOT_MIME = 'application/x-strata-snapshot';

let held: { snapshot: Snapshot; offset: Point } | null = null;
let press: { view: string; at: Point } | null = null;

export const clipboard = {
  get: (): Snapshot | null => held?.snapshot ?? null,
  /** A new copy: pastes start from where it was copied. */
  set(snapshot: Snapshot) {
    held = { snapshot, offset: { x: 0, y: 0 } };
    press = null;
  },
  /** A snapshot from the system clipboard; kept as it is when it is the one held. */
  adopt(snapshot: Snapshot) {
    if (held?.snapshot.xml !== snapshot.xml || held.snapshot.model !== snapshot.model) clipboard.set(snapshot);
  },
  /** A press on the canvas of `view`, in view coordinates: the next paste there goes to it. */
  pressed(view: string, at: Point) {
    press = { view, at: { x: Math.round(at.x), y: Math.round(at.y) } };
  },
  /** The offset of the next paste into `view` (Archi's `calculateXYOffset`). */
  nextOffset(view: string): Point | null {
    if (!held) return null;
    const { origin } = held.snapshot;
    held.offset = press?.view === view
      ? { x: press.at.x - origin.x, y: press.at.y - origin.y }
      : { x: held.offset.x + 10, y: held.offset.y + 10 };
    press = null;
    return held.offset;
  },
};
