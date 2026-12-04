// Creating on the canvas (PLAN.md §4, "Element creation" and "Connection creation with rule
// filtering"): elements from the dock, the E picker, a double-click or a drag from the model
// tree; notes and groups; and the connect gesture, from a node's knob (drag) or R (click).
//
// - New objects go where the pointer is (else in a free spot of the visible canvas), inside the
//   element box or group under it, snapped to the grid; a new element is named right away.
// - While connecting, the core says what each object and connection of the view may be joined
//   with (`OpenModel.connectOptions`): those with no relationship either way dim, the others
//   get the accent ring. The drop opens the relationship popover, or on empty canvas the
//   element picker (only types that can be related), then the popover; both ends in one step.
// - Reconnecting (Archi's reconnect, from a selected connection's end handle) is the same gesture
//   with one end fixed: the core lists what the moving end may go to (`reconnectOptions`), and
//   a release there moves it (`reconnect`); anywhere else nothing changes.
// - Classes and attributes on the DOM do the dimming and the line follows the pointer outside
//   React, so a gesture never re-renders the canvas.
import { useCallback, useEffect, useRef, useState, type DragEvent, type MutableRefObject, type ReactNode } from 'react';
import type { ReactFlowInstance } from '@xyflow/react';
import { ConnectPopover, type ConnectRequest } from './ConnectPopover';
import { ElementPicker, type Picked, type PickerRequest } from './ElementPicker';
import type { Command, ConnectionEnd, ConnectOptions, ElementTypeName, Masks, Metamodel, NewEnd, Place, Point, RelationshipTypeName, ViewData } from './model';
import { creationOf, type PackKind } from './packs';
import { kindKey, noteUsed } from './recentTypes';
import { allowsElement } from './viewpoints';
import type { Workspace } from './workspaceState';
import { holders, topmostAt, type ConnectionEdge } from './viewGraph';

/** The data type of a concept dragged from the model tree. */
export const TREE_DRAG = 'application/x-strata-item';

const GRID = 12;
const snap = (v: number) => Math.round(v / GRID) * GRID;

/** Archi's default size for a new object (ArchimateDiagramModelFactory). */
export function defaultSize(kind: ElementTypeName | 'Note' | 'Group'): { width: number; height: number } {
  switch (kind) {
    case 'Junction': return { width: 15, height: 15 };
    case 'Grouping': case 'Group': return { width: 400, height: 140 };
    case 'Note': return { width: 185, height: 80 };
    default: return { width: 120, height: 55 };
  }
}

type Connecting = {
  /** The object or connection the line starts from; when reconnecting, the connection. */
  source: string;
  /** Where the line starts, in surface pixels. */
  from: Point;
  /** `drag`: from the knob, ends on release; `click`: from R, ends on the next click. */
  mode: 'drag' | 'click';
  start: Point;
} & (
  /** Connecting: the relationship types allowed to each part. */
  | { kind: 'connect'; options: ConnectOptions }
  /** Reconnecting: the parts the moving `end` may go to, and the part it is on now. */
  | { kind: 'reconnect'; parts: Set<string>; end: ConnectionEnd; current: string }
);

type Flow = ReactFlowInstance;

export function useCreate({ view, mm, ws, flow, surface, edges }: {
  view: ViewData;
  mm: Metamodel;
  ws: Workspace;
  flow: Flow;
  surface: MutableRefObject<HTMLDivElement | null>;
  edges: MutableRefObject<ConnectionEdge[]>;
}) {
  const { model, store, run, toast } = ws;
  const [picker, setPicker] = useState<{ request: PickerRequest; pick(p: Picked): void } | null>(null);
  const [popover, setPopover] = useState<{ request: ConnectRequest; pick(t: RelationshipTypeName, reverse: boolean): void } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const pointer = useRef<{ x: number; y: number; at: number } | null>(null);
  const connecting = useRef<Connecting | null>(null);
  const choosing = useRef(false);
  /** A click that ended (or started) a gesture: its mouse events go nowhere else. */
  const swallowing = useRef(false);
  const line = useRef<SVGLineElement>(null);
  const hovered = useRef<Element | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const rect = () => surface.current!.getBoundingClientRect();
  const local = (clientX: number, clientY: number): Point => {
    const r = rect();
    return { x: clientX - r.left, y: clientY - r.top };
  };
  const bounds = () => {
    const r = surface.current?.getBoundingClientRect();
    return { width: r?.width ?? 800, height: r?.height ?? 600 };
  };

  /** Where the pointer is on the canvas, if it is there now (moved there in the last minute and
   *  not on the chrome); else null. */
  const pointerAt = useCallback((): { client: Point } | null => {
    const p = pointer.current;
    if (!p || Date.now() - p.at > 60_000) return null;
    const r = surface.current?.getBoundingClientRect();
    if (!r || p.x < r.left || p.y < r.top || p.x > r.right || p.y > r.bottom) return null;
    return { client: { x: p.x, y: p.y } };
  }, [surface]);

  /** A free spot in the middle of the visible canvas for an object of `size`. */
  const freeSpot = useCallback((size: { width: number; height: number }): Point => {
    const r = rect();
    const c = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    let x = snap(c.x - size.width / 2), y = snap(c.y - size.height / 2);
    const top = viewRef.current.nodes.filter((n) => !n.parent);
    const hits = (x: number, y: number) => top.some((n) => x < n.absolute.x + n.absolute.width && x + size.width > n.absolute.x && y < n.absolute.y + n.absolute.height && y + size.height > n.absolute.y);
    for (let i = 0; i < 40 && hits(x, y); i++) y += 2 * GRID;
    return { x: x + size.width / 2, y: y + size.height / 2 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow]);

  /** Where an object of `size` centred on `p` (view coordinates) goes: its parent and its corner
   *  relative to the parent, snapped to the grid in view coordinates, never left of or above the
   *  parent's origin (Archi puts a new object's corner at the click; the core clamps too). */
  const placeAt = useCallback((p: Point, size: { width: number; height: number }, inside = true) => {
    const parent = inside ? topmostAt(holders(viewRef.current), p) : null;
    const x = snap(p.x - size.width / 2), y = snap(p.y - size.height / 2);
    const ox = parent ? parent.absolute.x : 0, oy = parent ? parent.absolute.y : 0;
    return { parent: parent?.id ?? null, x: Math.max(0, Math.round(x - ox)), y: Math.max(0, Math.round(y - oy)) };
  }, []);

  /** The view point where a new object goes: the pointer (or `client`), else a free spot. */
  const target = useCallback((size: { width: number; height: number }, client?: Point): Point => {
    const at = client ?? pointerAt()?.client;
    return at ? flow.screenToFlowPosition(at) : freeSpot(size);
  }, [flow, pointerAt, freeSpot]);

  const select = useCallback((id: string | undefined, fresh?: { useExisting(concept: string): Command }) => {
    if (!id) return;
    store.set({ selection: [id], renaming: { id, where: 'canvas', fresh, created: true } });
  }, [store]);

  /** Creates an element of `type` (with the specialization `profile`, an id, or the pack kind
   *  `pack`, added on first use) at `p` (view coordinates), named right away. */
  const createAt = useCallback((type: ElementTypeName, p: Point, name?: string, profile?: string, pack?: PackKind) => {
    const size = defaultSize(type);
    const { parent, x, y } = placeAt(p, size);
    const place: Place = { view: viewRef.current.id, parent, x, y };
    const kind = creationOf(model, profile, pack);
    const o = run({ type: 'createElement', elementType: type, name, place, profile: kind.profile, preset: kind.preset });
    if (!o?.created) return;
    noteUsed(kindKey(type, kind.name));
    select(o.created.objects[0], { useExisting: (concept) => ({ type: 'addToView', concept, place }) });
  }, [placeAt, run, select, model]);

  const addExisting = useCallback((concept: string, p: Point, type?: ElementTypeName) => {
    const { parent, x, y } = placeAt(p, defaultSize(type ?? 'BusinessActor'));
    const o = run({ type: 'addToView', concept, place: { view: viewRef.current.id, parent, x, y } });
    const id = o?.created?.objects[0] ?? o?.created?.connections[0];
    if (id) store.set({ selection: [id] });
  }, [placeAt, run, store]);

  const openPicker = useCallback((client: Point | null, opts: { name?: string } = {}) => {
    const p = client ? flow.screenToFlowPosition(client) : freeSpot(defaultSize('BusinessActor'));
    const at = client ? local(client.x, client.y) : (() => {
      const s = flow.flowToScreenPosition(p);
      return local(s.x, s.y);
    })();
    setPicker({
      request: { at, name: opts.name, existing: !opts.name, types: (t) => allowsElement(mm, viewRef.current, t) },
      pick: (picked) => {
        setPicker(null);
        if (picked.concept) addExisting(picked.concept, p, picked.type);
        else createAt(picked.type, p, opts.name, picked.profile, picked.pack);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, freeSpot, addExisting, createAt]);

  const addElement = useCallback((type?: ElementTypeName, profile?: string, pack?: PackKind) => {
    if (!type) return openPicker(pointerAt()?.client ?? null);
    createAt(type, target(defaultSize(type)), undefined, profile, pack);
  }, [openPicker, pointerAt, createAt, target]);

  const addBox = useCallback((kind: 'Note' | 'Group') => {
    const size = defaultSize(kind);
    const { parent, x, y } = placeAt(target(size), size);
    const place: Place = { view: viewRef.current.id, parent, x, y };
    const o = run(kind === 'Note' ? { type: 'addNote', place } : { type: 'addGroup', place });
    select(o?.created?.objects[0]);
  }, [placeAt, target, run, select]);

  // ---- connecting ---------------------------------------------------------------------------

  /** The object or connection under a point: objects before connections (in a dense view a
   *  line crossing a box must not take the drop meant for the box). */
  const partAt = useCallback((client: Point, except?: string): string | null => {
    const els = document.elementsFromPoint(client.x, client.y);
    const ids = (sel: string) => els
      .map((el) => el.closest(sel))
      .filter((el): el is Element => !!el && !!surface.current?.contains(el))
      .map((el) => el.getAttribute('data-id'))
      .filter((id): id is string => !!id && id !== except);
    return ids('.react-flow__node:not(.react-flow__node-anchor)')[0] ?? ids('.react-flow__edge')[0] ?? null;
  }, [surface]);

  const nameOf = useCallback((id: string) => {
    const v = viewRef.current;
    const n = v.nodes.find((x) => x.id === id);
    if (n) return n.name || mm.elements.find((e) => e.name === n.type)?.label || 'Unnamed';
    const c = v.connections.find((x) => x.id === id);
    if (c) return c.name || `${mm.relationships.find((r) => r.name === c.type)?.label ?? 'Unnamed'} relationship`;
    return 'Unnamed';
  }, [mm]);

  const unmark = useCallback(() => {
    const root = surface.current;
    root?.classList.remove('connecting');
    root?.querySelectorAll('[data-connect]').forEach((el) => el.removeAttribute('data-connect'));
    root?.querySelector('.reconnecting')?.classList.remove('reconnecting');
    hovered.current?.classList.remove('connect-hover');
    hovered.current = null;
    if (line.current) line.current.style.display = 'none';
  }, [surface]);

  const cancel = useCallback(() => {
    connecting.current = null;
    choosing.current = false;
    unmark();
    setHint(null);
  }, [unmark]);

  const reachable = (m: Masks | undefined) => !!m && (m.forward | m.reverse) !== 0;
  const valid = (c: Connecting, id: string) =>
    c.kind === 'reconnect' ? c.parts.has(id) : reachable(c.options.targets[id]);

  /** Marks every object and connection: the source, what it may reach, and what it may not. */
  const mark = useCallback((c: Connecting) => {
    const root = surface.current;
    if (!root) return;
    root.classList.add('connecting');
    const fixed = c.kind === 'reconnect' ? c.current : null;
    root.querySelectorAll('.react-flow__node, .react-flow__edge').forEach((el) => {
      const id = el.getAttribute('data-id');
      if (!id || el.classList.contains('react-flow__node-anchor')) return;
      el.setAttribute('data-connect', id === c.source || id === fixed ? 'source' : valid(c, id) ? 'valid' : 'invalid');
      if (fixed !== null && id === c.source) el.classList.add('reconnecting');
    });
  }, [surface]);

  const centreOf = useCallback((id: string): Point | null => {
    const el = surface.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    if (el) {
      const r = el.getBoundingClientRect();
      return local(r.left + r.width / 2, r.top + r.height / 2);
    }
    const e = edges.current.find((x) => x.id === id);
    const pts = e?.data?.conn.points;
    if (!pts?.length) return null;
    const mid = pts[Math.floor(pts.length / 2)];
    const s = flow.flowToScreenPosition(mid);
    return local(s.x, s.y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surface, edges, flow]);

  /** Starts a gesture: closes the picker and popover, marks the canvas, shows the hint. */
  const enter = useCallback((c: Connecting, text: string) => {
    setPicker(null);
    setPopover(null);
    connecting.current = c;
    choosing.current = false;
    mark(c);
    setHint(text);
  }, [mark]);

  const begin = useCallback((source: string, mode: 'drag' | 'click', start: Point) => {
    const options = model.connectOptions(viewRef.current.id, source);
    if (!options) {
      toast('Only elements and relationships take relationships: notes and groups take plain connections, which strata cannot draw yet');
      return;
    }
    const from = centreOf(source);
    if (!from) return;
    enter({ kind: 'connect', source, options, from, mode, start },
      `Connecting from “${nameOf(source)}”: ${mode === 'drag' ? 'release on' : 'click'} a target, or empty canvas for a new element · Esc to cancel`);
  }, [model, toast, centreOf, enter, nameOf]);

  /** A drop target's box on the surface: an object's, or a small one around the drop point on a
   *  connection. */
  const boxOf = useCallback((id: string, at: Point) => {
    const root = surface.current;
    const el = root?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    if (!root || !el) return { x: at.x - 16, y: at.y - 16, width: 32, height: 32 };
    const r = el.getBoundingClientRect(), o = root.getBoundingClientRect();
    return { x: r.left - o.left, y: r.top - o.top, width: r.width, height: r.height };
  }, [surface]);

  /** Ends the gesture at a point: the popover on a target, the picker on empty canvas; when
   *  reconnecting, the end moves to the object or connection there (the core says why not). */
  const finish = useCallback((client: Point) => {
    const c = connecting.current;
    if (!c) return;
    connecting.current = null;
    unmark();
    setHint(null);
    const v = viewRef.current;
    const at = local(client.x, client.y);
    const target = partAt(client, c.source);
    if (c.kind === 'reconnect') {
      if (target && target !== c.current) run({ type: 'reconnect', id: c.source, end: c.end, to: target });
      return;
    }
    const { options } = c;
    if (target) {
      const masks = options.targets[target];
      if (!reachable(masks)) {
        const isConcept = v.nodes.some((n) => n.id === target && n.kind === 'element') || v.connections.some((x) => x.id === target && x.relationship);
        toast(isConcept
          ? `ArchiMate 3.2 allows no relationship between “${nameOf(c.source)}” and “${nameOf(target)}”`
          : 'Notes, groups and view references take plain connections, which strata cannot draw yet');
        return;
      }
      setPopover({
        request: { at, avoid: boxOf(target, at), source: nameOf(c.source), target: nameOf(target), masks: masks! },
        pick: (type, reverse) => {
          setPopover(null);
          const o = run({ type: 'connect', view: v.id, source: reverse ? target : c.source, target: reverse ? c.source : target, relationshipType: type });
          const id = o?.created?.connections[0];
          if (id) store.set({ selection: [id] });
        },
      });
      return;
    }
    // Empty canvas: a new (or existing) element, related to the source.
    const r = rect();
    if (client.x < r.left || client.y < r.top || client.x > r.right || client.y > r.bottom) return;
    const p = flow.screenToFlowPosition(client);
    const sourceConcept = (() => {
      const n = v.nodes.find((x) => x.id === c.source);
      return n?.concept ?? v.connections.find((x) => x.id === c.source)?.relationship ?? null;
    })();
    setPicker({
      request: {
        at,
        title: `New element related to “${nameOf(c.source)}”`,
        types: (t) => reachable(options.newElement[t]),
        existing: (id) => !!sourceConcept && id !== sourceConcept && reachable(model.relationshipsBetween(sourceConcept, id) ?? undefined),
      },
      pick: (picked) => {
        setPicker(null);
        const masks = picked.concept ? model.relationshipsBetween(sourceConcept!, picked.concept)! : options.newElement[picked.type];
        const label = picked.concept ? picked.name : mm.elements.find((e) => e.name === picked.type)!.label;
        const size = defaultSize(picked.type), z = flow.getZoom();
        setPopover({
          request: {
            at,
            avoid: { x: at.x - (size.width * z) / 2, y: at.y - (size.height * z) / 2, width: size.width * z, height: size.height * z },
            source: nameOf(c.source), target: label, masks,
          },
          pick: (type, reverse) => {
            setPopover(null);
            const { parent, x, y } = placeAt(p, size);
            const kind = picked.concept ? {} : creationOf(model, picked.profile, picked.pack);
            const newEnd: NewEnd = picked.concept ? { concept: picked.concept, parent, x, y } : { elementType: picked.type, profile: kind.profile, preset: kind.preset, parent, x, y };
            const o = run({ type: 'connect', view: v.id, ...(reverse ? { target: c.source } : { source: c.source }), newEnd, relationshipType: type });
            if (!o?.created) return;
            const obj = o.created.objects[0];
            if (picked.concept) return store.set({ selection: [obj] });
            noteUsed(kindKey(picked.type, kind.name));
            select(obj, {
              useExisting: (concept) => ({
                type: 'connect', view: v.id, ...(reverse ? { target: c.source } : { source: c.source }),
                newEnd: { concept, parent, x, y }, relationshipType: type,
              }),
            });
          },
        });
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unmark, partAt, toast, nameOf, run, store, flow, model, mm, placeAt, select, boxOf]);

  // The line follows the pointer; the target under it is ringed. Pointer and key listeners on
  // the window, while a gesture is on.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY, at: Date.now() };
      const c = connecting.current;
      if (!c) return;
      const l = line.current;
      if (l) {
        const p = local(e.clientX, e.clientY);
        l.setAttribute('x1', String(c.from.x));
        l.setAttribute('y1', String(c.from.y));
        l.setAttribute('x2', String(p.x));
        l.setAttribute('y2', String(p.y));
        l.style.display = '';
      }
      const id = partAt({ x: e.clientX, y: e.clientY }, c.source);
      const el = id ? surface.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"], .react-flow__edge[data-id="${CSS.escape(id)}"]`) ?? null : null;
      if (el !== hovered.current) {
        hovered.current?.classList.remove('connect-hover');
        el?.classList.add('connect-hover');
        hovered.current = el;
      }
    };
    const up = (e: PointerEvent) => {
      const c = connecting.current;
      if (!c || c.mode !== 'drag') return;
      const still = Math.hypot(e.clientX - c.start.x, e.clientY - c.start.y) < 4;
      // A click on an end handle (no drag) changes nothing.
      if (still && c.kind === 'reconnect') return cancel();
      // A click on the knob (no drag): carry on as with R, to the next click.
      if (still) {
        c.mode = 'click';
        setHint(`Connecting from “${nameOf(c.source)}”: click a target, or empty canvas for a new element · Esc to cancel`);
        return;
      }
      finish({ x: e.clientX, y: e.clientY });
    };
    // In click mode the next click ends the gesture and goes nowhere else (no selection, no
    // drag); with no source yet (R with nothing selected) it picks the source.
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !surface.current?.contains(e.target as Node)) return;
      const c = connecting.current;
      if (c?.mode === 'click') {
        e.preventDefault();
        e.stopPropagation();
        swallowing.current = true;
        finish({ x: e.clientX, y: e.clientY });
      } else if (choosing.current) {
        e.preventDefault();
        e.stopPropagation();
        swallowing.current = true;
        choosing.current = false;
        const id = partAt({ x: e.clientX, y: e.clientY });
        if (id) begin(id, 'click', { x: e.clientX, y: e.clientY });
        else cancel();
      }
    };
    const swallow = (e: MouseEvent) => {
      if (!swallowing.current) return;
      e.stopPropagation();
      e.preventDefault();
      if (e.type === 'click') swallowing.current = false;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (connecting.current || choosing.current)) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
    addEventListener('pointerdown', down, true);
    addEventListener('mousedown', swallow, true);
    addEventListener('click', swallow, true);
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('pointermove', move, true);
      removeEventListener('pointerup', up, true);
      removeEventListener('pointerdown', down, true);
      removeEventListener('mousedown', swallow, true);
      removeEventListener('click', swallow, true);
      removeEventListener('keydown', key, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finish, begin, cancel, partAt, nameOf, surface]);

  /** Drags one end of a selected connection (its end handle) onto another object or connection.
   *  The line runs from the end that stays. */
  const reconnectStart = useCallback((id: string, end: ConnectionEnd, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const conn = viewRef.current.connections.find((x) => x.id === id);
    const options = model.reconnectOptions(id, end);
    if (!conn || !options || conn.points.length < 2) return;
    const fixed = end === 'target' ? conn.points[0] : conn.points[conn.points.length - 1];
    const s = flow.flowToScreenPosition(fixed);
    enter({
      kind: 'reconnect', source: id, parts: new Set(options), end, current: end === 'target' ? conn.target : conn.source,
      from: local(s.x, s.y), mode: 'drag', start: { x: e.clientX, y: e.clientY },
    }, `Moving the ${end} of “${nameOf(id)}”: release on ${options.length ? 'a highlighted object or connection' : 'another object or connection (none fits)'} · Esc to cancel`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, flow, enter, nameOf]);

  // A view change (an edit, undo) ends a gesture.
  useEffect(() => () => cancel(), [view.id, cancel]);

  /** R: from the one selected object or connection, or ask for the source. */
  const connect = useCallback(() => {
    const sel = store.get().selection;
    const at = pointerAt()?.client ?? { x: 0, y: 0 };
    if (sel.length === 1) return begin(sel[0], 'click', at);
    cancel();
    choosing.current = true;
    setHint('Connect: click the element or relationship to start from · Esc to cancel');
  }, [store, begin, cancel, pointerAt]);

  const connectStart = useCallback((id: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    begin(id, 'drag', { x: e.clientX, y: e.clientY });
  }, [begin]);

  // ---- dropping concepts from the model tree ---------------------------------------------------

  const onDragOver = useCallback((e: DragEvent) => {
    if (!e.dataTransfer.types.includes(TREE_DRAG)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);
  const onDrop = useCallback((e: DragEvent) => {
    const raw = e.dataTransfer.getData(TREE_DRAG);
    if (!raw) return;
    e.preventDefault();
    const { id, type } = JSON.parse(raw) as { id: string; type?: string };
    const isElement = mm.elements.some((t) => t.name === type);
    addExisting(id, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }), isElement ? type as ElementTypeName : undefined);
  }, [mm, flow, addExisting]);

  const overlays: ReactNode = (
    <>
      <svg className="connect-line" aria-hidden="true"><line ref={line} style={{ display: 'none' }} /></svg>
      {picker && <ElementPicker request={picker.request} bounds={bounds()} onPick={picker.pick} onClose={() => setPicker(null)} />}
      {popover && <ConnectPopover request={popover.request} bounds={bounds()} onPick={popover.pick} onClose={() => setPopover(null)} />}
    </>
  );

  return {
    overlays,
    hint,
    addElement,
    addNote: () => addBox('Note'),
    addGroup: () => addBox('Group'),
    connect,
    connectStart,
    reconnectStart,
    openPicker,
    onDragOver,
    onDrop,
    nameOf,
    boxOf,
  };
}
