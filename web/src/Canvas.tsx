// One view on the canvas: select (click, shift-click, marquee), pan (space-drag, middle-drag,
// scroll), zoom (pinch, ⌘-scroll, ⌘0 / ⌘1), and edit: drag objects (several at once, nested
// objects carried with their parent), resize the selected one, rename in place, and create
// (canvasCreate.tsx: the dock, the element picker, notes, groups, drops from the tree, connect).
//
// - Objects come before connections under the pointer: a connection drawn across a box takes a
//   press only within a few pixels of its line, so dragging or connecting in a dense view grabs
//   the box (the M3 risk).
// - Snapping: the dragged object's top-left corner (or a resized edge) snaps to the 12 px grid in
//   view coordinates, as Archi snaps; the other dragged objects move by the same amount, so their
//   arrangement is kept. Hold ⌥ to move freely.
// - While an object moves, its connections follow: the core routes the ones that move
//   (`OpenModel.routes`, Archi's geometry in Rust) once per animation frame. Nothing is written
//   until the drop, which is one command; the core's delta then redraws the view.
// - Containers (Archi's drop on an element's box or a group): a drag dropped over another
//   container than the dragged objects' own puts them in it (or, over empty canvas, at the top
//   of the view), outlined while dragging. Dropped inside an element's box, a popover offers the
//   nested relationships Archi offers (NestedPopover); the move and the chosen relationships
//   are one command.
// - Bendpoints (Archi's ManualBendpointEditPolicy): a selected connection's handles drag a
//   bendpoint, or drag out a new one from the middle of a segment. The point snaps to the grid
//   (⌥ to place freely); a bendpoint dropped on the line through its neighbours, within 7 px on
//   screen, is removed (GEF's BendpointEditPolicy). The core routes the connection, and those
//   ending on it, as for a move.
// - Reconnecting (Archi's reconnect): a selected connection's end handles drag that end onto
//   another object or connection (canvasCreate.tsx), in any view, the Manhattan router's too.
import { clipboard } from './clipboard';
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background, ReactFlow, ReactFlowProvider, SelectionMode, applyEdgeChanges, applyNodeChanges, useReactFlow,
  type EdgeChange, type NodeChange, type Viewport,
} from '@xyflow/react';
import { CanvasEditContext, type BendHandle, type CanvasEdit } from './canvasEdit';
import { useCreate } from './canvasCreate';
import { CanvasDock, EmptyCanvas, useInsideCanvas } from './CanvasDock';
import { edgeTypes } from './diagramEdges';
import { nodeTypes } from './diagramNodes';
import { InlineEdit } from './InlineEdit';
import type { BendpointsOverride, BoundsChange, BoundsOverride, Command, ElementTypeName, NestedRelationship, Placement, Point, ViewData, ViewNode } from './model';
import { NestedPopover, type NestedRequest } from './NestedPopover';
import type { PackKind } from './packs';
import { MarkerDefs } from './relationships';
import { useStore } from './store';
import { useTheme } from './theme';
import { anchorId, holders, midpoint, topmostAt, viewGraph, type CanvasNode, type ConnectionEdge, type DiagramNode } from './viewGraph';
import { ViewportPill } from './ViewportPill';
import { useWorkspace } from './workspaceState';
import { isMac, type ActionContext } from './actions';

export interface CanvasApi {
  fit(): void;
  zoomTo(zoom: number): void;
  zoomBy(dir: 1 | -1): void;
  addElement(type?: ElementTypeName, profile?: string, pack?: PackKind): void;
  addNote(): void;
  addGroup(): void;
  connect(): void;
  /** The element picker for a new element named `name` (from ⌘P's "Create element"). */
  createNamed(name: string): void;
}

/** Distance from a point to a polyline. */
function distanceToLine(p: Point, points: Point[]): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** GEF's BendpointEditPolicy.lineContainsPoint: whether `p` lies on the segment `a`–`b`, within
 *  `tolerance` (inside the segment's box grown by it, and that close to the line). */
export function onLine(a: Point, b: Point, p: Point, tolerance: number): boolean {
  if (p.x < Math.min(a.x, b.x) - tolerance || p.x > Math.max(a.x, b.x) + tolerance) return false;
  if (p.y < Math.min(a.y, b.y) - tolerance || p.y > Math.max(a.y, b.y) + tolerance) return false;
  if (a.x === b.x || a.y === b.y) return true;
  const vx = b.x - a.x, vy = b.y - a.y;
  const cross = (p.x - a.x) * vy - vx * (p.y - a.y);
  return (cross * cross) / (vx * vx + vy * vy) <= tolerance * tolerance;
}

export type CanvasTarget = { kind: 'node' | 'edge' | 'pane'; id: string | null; x: number; y: number };

/** The grid objects snap to, as in Archi. */
export const GRID = 12;
const snap = (v: number) => Math.round(v / GRID) * GRID;
const MIN_SIZE = 10;

/** Fitting a view leaves the bottom clear of the creation dock and viewport pill. */
/** The canvas chrome along the bottom (the viewport pill and the dock) and its margin. */
const CHROME_HEIGHT = 64;
const FIT_PADDING = { top: '24px', left: '24px', right: '24px', bottom: `${CHROME_HEIGHT + 8}px` } as const;

/** Viewports by view, so a tab opens where it was left. */
const viewports = new Map<string, Viewport>();

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The next items, reusing a current item (same id, same content) instead of its new copy. */
function reconcile<T extends { id: string; selected?: boolean; zIndex?: number }>(current: T[], next: T[], selected: Set<string>, content: (item: T) => unknown): T[] {
  const old = new Map(current.map((c) => [c.id, c]));
  return next.map((n) => {
    const sel = selected.has(n.id);
    const o = old.get(n.id);
    // The stacking order changes when an object is inserted before others (a new group).
    if (o && !!o.selected === sel && o.zIndex === n.zIndex && JSON.stringify(content(o)) === JSON.stringify(content(n))) return o;
    return sel ? { ...n, selected: true } : n;
  });
}

export function Canvas(props: { view: ViewData; api: MutableRefObject<CanvasApi | null>; context: ActionContext; onMenu(t: CanvasTarget): void; onOpenView(id: string): void }) {
  return (
    <ReactFlowProvider key={props.view.id}>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

interface Drag {
  /** The object under the pointer: it snaps, the others follow. */
  primary: string;
  /** Positions (relative to the parent) when the drag started. */
  starts: Map<string, { x: number; y: number }>;
  /** The dragged objects not inside another dragged one: those a drop puts in a container. */
  tops: string[];
  /** Their parents (null: the view). */
  parents: Set<string | null>;
  /** Where they may drop: the containers outside what is dragged (`holders`). */
  holders: ViewNode[];
  dx: number;
  dy: number;
  /** The container under the pointer (null: the view), outlined while dragging. */
  over: string | null;
}

/** A bendpoint handle being dragged. */
interface Bend {
  id: string;
  handle: BendHandle;
  /** The connection's route when the drag started: anchors and bendpoints, absolute. */
  route: Point[];
  /** Where the pointer went down, on screen: a press that does not move is not a drag. */
  down: { x: number; y: number };
  /** The bendpoint's place now, once the pointer moved; whether it would be removed there. */
  at: Point | null;
  removing: boolean;
}

interface Resize {
  id: string;
  start: { x: number; y: number; width: number; height: number };
  /** The parent's top-left corner in view coordinates. */
  origin: { x: number; y: number };
}

function CanvasInner({ view, api, context, onMenu, onOpenView }: { view: ViewData; api: MutableRefObject<CanvasApi | null>; context: ActionContext; onMenu(t: CanvasTarget): void; onOpenView(id: string): void }) {
  const ws = useWorkspace();
  const { mm, store, model, run } = ws;
  const flow = useReactFlow();
  const { theme } = useTheme();
  const paper = useStore(store, (s) => s.paper).has(view.id);
  const selection = useStore(store, (s) => s.selection);
  const reveal = useStore(store, (s) => s.canvasReveal);
  const renaming = useStore(store, (s) => s.renaming);
  const graph = useMemo(() => viewGraph(view, mm), [view, mm]);
  const [nodes, setNodes] = useState<CanvasNode[]>(graph.nodes);
  const [edges, setEdges] = useState<ConnectionEdge[]>(graph.edges);
  const surface = useRef<HTMLDivElement>(null);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const viewNodes = useMemo(() => new Map(view.nodes.map((n) => [n.id, n])), [view]);

  const putNodes = useCallback((next: CanvasNode[]) => {
    nodesRef.current = next;
    setNodes(next);
  }, []);
  const putEdges = useCallback((next: ConnectionEdge[]) => {
    edgesRef.current = next;
    setEdges(next);
  }, []);

  // The view changed (an edit, undo or redo): draw it again, keeping the selection. Objects and
  // connections that did not change keep their identity, so only the changed ones re-render (a
  // drop on a 500-object view redraws a handful, not all).
  const shown = useRef(graph);
  useEffect(() => {
    if (shown.current === graph) return;
    shown.current = graph;
    const sel = new Set(store.get().selection);
    putNodes(reconcile(nodesRef.current, graph.nodes, sel, (n) => ('node' in n.data ? n.data.node : n.position)));
    putEdges(reconcile(edgesRef.current, graph.edges, sel, (e) => e.data?.conn));
  }, [graph, store, putNodes, putEdges]);

  // The store's selection is the truth: tree clicks and "Select all" change it too.
  useEffect(() => {
    const sel = new Set(selection);
    const ns = nodesRef.current, es = edgesRef.current;
    if (ns.some((n) => !!n.selected !== sel.has(n.id))) putNodes(ns.map((n) => (!!n.selected === sel.has(n.id) ? n : { ...n, selected: sel.has(n.id) })));
    if (es.some((e) => !!e.selected !== sel.has(e.id))) putEdges(es.map((e) => (!!e.selected === sel.has(e.id) ? e : { ...e, selected: sel.has(e.id) })));
  }, [selection, putNodes, putEdges]);

  // xyflow reports the user's selection as `select` changes; they update the store, which the
  // effect above mirrors back into the nodes. One direction each, so they cannot ping-pong.
  const publish = useCallback((ns: CanvasNode[], es: ConnectionEdge[]) => {
    const now = new Set([...ns.filter((n) => n.selected).map((n) => n.id), ...es.filter((e) => e.selected).map((e) => e.id)]);
    // In the order selected: the last is the primary selection, which the alignment tools
    // line the others up with (GEF's primary is the last selected).
    const before = store.get().selection;
    const ids = [...before.filter((id) => now.has(id)), ...[...now].filter((id) => !before.includes(id))];
    if (!sameIds(ids, before)) store.set({ selection: ids });
  }, [store]);

  // ---- live routes while objects move ---------------------------------------------------------

  const pending = useRef<{ moved: BoundsOverride[]; bent: BendpointsOverride[] } | null>(null);
  const frame = useRef(0);
  const flushRoutes = useCallback(() => {
    frame.current = 0;
    const next = pending.current;
    pending.current = null;
    if (!next || (!next.moved.length && !next.bent.length)) return;
    const updates = new Map(model.routes(view.id, next.moved, next.bent).map((r) => [r.id, r.points]));
    if (!updates.size) return;
    putEdges(edgesRef.current.map((e) => {
      const points = updates.get(e.id);
      return points && e.data ? { ...e, data: { ...e.data, conn: { ...e.data.conn, points } } } : e;
    }));
    // Ends on connections that moved follow their midpoint.
    if (nodesRef.current.some((n) => n.type === 'anchor' && updates.has(n.id.slice(anchorId('').length)))) {
      putNodes(nodesRef.current.map((n) => {
        const points = n.type === 'anchor' ? updates.get(n.id.slice(anchorId('').length)) : undefined;
        return points ? { ...n, position: midpoint(points) } : n;
      }));
    }
  }, [model, view.id, putEdges, putNodes]);
  const scheduleRoutes = useCallback((moved: BoundsOverride[], bent: BendpointsOverride[]) => {
    pending.current = { moved, bent };
    if (!frame.current) frame.current = requestAnimationFrame(flushRoutes);
  }, [flushRoutes]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // ---- drag and resize ------------------------------------------------------------------------

  const drag = useRef<Drag | null>(null);
  const resize = useRef<Resize | null>(null);
  const free = useRef(false);
  useEffect(() => {
    const track = (e: KeyboardEvent) => { free.current = e.altKey; };
    addEventListener('keydown', track);
    addEventListener('keyup', track);
    return () => { removeEventListener('keydown', track); removeEventListener('keyup', track); };
  }, []);

  /** Snaps the drag to the grid: the primary object's corner, in view coordinates. */
  const snapDrag = useCallback((changes: NodeChange<CanvasNode>[]) => {
    const d = drag.current;
    if (!d) return;
    const lead = changes.find((c) => c.type === 'position' && c.position && c.id === d.primary)
      ?? changes.find((c) => c.type === 'position' && c.position && d.starts.has(c.id));
    if (lead?.type !== 'position' || !lead.position) return;
    const start = d.starts.get(lead.id)!;
    let dx = lead.position.x - start.x, dy = lead.position.y - start.y;
    const abs = viewNodes.get(lead.id)?.absolute;
    if (abs && !free.current) {
      dx = snap(abs.x + dx) - abs.x;
      dy = snap(abs.y + dy) - abs.y;
    }
    d.dx = Math.round(dx);
    d.dy = Math.round(dy);
    for (const c of changes) {
      const s = c.type === 'position' && c.position ? d.starts.get(c.id) : undefined;
      if (s && c.type === 'position') c.position = { x: s.x + d.dx, y: s.y + d.dy };
    }
    scheduleRoutes([...d.starts].map(([id, s]) => ({ id, x: s.x + d.dx, y: s.y + d.dy })), []);
  }, [viewNodes, scheduleRoutes]);

  /** Snaps the edges a resize moves to the grid, in view coordinates. */
  const snapResize = useCallback((changes: NodeChange<CanvasNode>[]) => {
    const r = resize.current;
    if (!r) return;
    const node = nodesRef.current.find((n) => n.id === r.id);
    if (!node) return;
    let { x, y } = node.position;
    let width = node.width ?? r.start.width, height = node.height ?? r.start.height;
    for (const c of changes) {
      if (c.type === 'position' && c.id === r.id && c.position) ({ x, y } = c.position);
      if (c.type === 'dimensions' && c.id === r.id && c.dimensions) ({ width, height } = c.dimensions);
    }
    const s = r.start;
    let left = r.origin.x + x, top = r.origin.y + y, right = left + width, bottom = top + height;
    if (!free.current) {
      if (Math.abs(x - s.x) > 0.5) left = snap(left);
      if (Math.abs(x + width - (s.x + s.width)) > 0.5) right = snap(right);
      if (Math.abs(y - s.y) > 0.5) top = snap(top);
      if (Math.abs(y + height - (s.y + s.height)) > 0.5) bottom = snap(bottom);
    }
    x = Math.round(left - r.origin.x);
    y = Math.round(top - r.origin.y);
    width = Math.max(MIN_SIZE, Math.round(right - left));
    height = Math.max(MIN_SIZE, Math.round(bottom - top));
    for (const c of changes) {
      if (c.type === 'position' && c.id === r.id && c.position) c.position = { x, y };
      if (c.type === 'dimensions' && c.id === r.id && c.dimensions) c.dimensions = { width, height };
    }
    scheduleRoutes([{ id: r.id, x, y, width, height }], []);
  }, [scheduleRoutes]);

  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    const own = changes.filter((c) => c.type === 'select' || c.type === 'dimensions' || c.type === 'position');
    if (!own.length) return;
    if (drag.current) snapDrag(own);
    if (resize.current) snapResize(own);
    const next = applyNodeChanges(own, nodesRef.current);
    putNodes(next);
    if (own.some((c) => c.type === 'select')) publish(next, edgesRef.current);
  }, [publish, putNodes, snapDrag, snapResize]);
  const onEdgesChange = useCallback((changes: EdgeChange<ConnectionEdge>[]) => {
    const own = changes.filter((c) => c.type === 'select');
    if (!own.length) return;
    const next = applyEdgeChanges(own, edgesRef.current);
    putEdges(next);
    publish(nodesRef.current, next);
  }, [publish, putEdges]);

  /** Runs the command that ends a drag (none: the drag changed nothing); when there is none or
   *  it is refused, the view is drawn as it was. */
  const commit = useCallback((command: Command | null) => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    pending.current = null;
    if (!command || !run(command)) {
      shown.current = viewGraph(view, mm);
      putNodes(shown.current.nodes.map((n) => (store.get().selection.includes(n.id) ? { ...n, selected: true } : n)));
      putEdges(shown.current.edges.map((e) => (store.get().selection.includes(e.id) ? { ...e, selected: true } : e)));
    }
  }, [run, view, mm, store, putNodes, putEdges]);
  const commitBounds = useCallback((items: BoundsChange[]) => commit(items.length ? { type: 'setBounds', items } : null), [commit]);

  const create = useCreate({ view, mm, ws, flow, surface, edges: edgesRef });

  // ---- dropping into a container --------------------------------------------------------------

  const [nested, setNested] = useState<{ request: NestedRequest; command(r: NestedRelationship[]): Command } | null>(null);
  const outlined = useRef<{ id: string | null; el: Element | null }>({ id: null, el: null });
  const outline = useCallback((id: string | null) => {
    if (id === outlined.current.id) return;
    outlined.current.el?.classList.remove('drop-target');
    const el = id ? surface.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`) ?? null : null;
    el?.classList.add('drop-target');
    outlined.current = { id, el };
  }, []);
  /** The container a drag would drop into, with the pointer where `e` happened. */
  const dropTarget = useCallback((d: Drag, e: MouseEvent | TouchEvent) => {
    const at = 'touches' in e ? (e.touches[0] ?? e.changedTouches[0]) : e;
    if (!at) return d.over;
    return topmostAt(d.holders, flow.screenToFlowPosition({ x: at.clientX, y: at.clientY }))?.id ?? null;
  }, [flow]);

  /** Ends a drag: a move, or a drop into another container (asking for nested relationships
   *  first when there is one to offer). */
  const drop = useCallback((d: Drag) => {
    const parent = d.over;
    const into = d.tops.filter((id) => (viewNodes.get(id)?.parent ?? null) !== parent);
    if (!into.length) {
      if (d.dx || d.dy) commitBounds([...d.starts].map(([id, s]) => ({ id, x: s.x + d.dx, y: s.y + d.dy })));
      else commit(null);
      return;
    }
    const origin = parent ? viewNodes.get(parent)!.absolute : { x: 0, y: 0 };
    const items: Placement[] = d.tops.map((id) => {
      const a = viewNodes.get(id)!.absolute;
      return { id, x: Math.round(a.x + d.dx - origin.x), y: Math.round(a.y + d.dy - origin.y) };
    });
    const command = (relationships: NestedRelationship[]): Command =>
      ({ type: 'reparent', view: view.id, ...(parent ? { parent } : {}), items, relationships });
    const choices = parent ? model.nestedChoices(parent, into) : [];
    if (!choices.length) return commit(command([]));
    const avoid = create.boxOf(parent!, { x: 16, y: 16 });
    setNested({
      request: {
        at: { x: avoid.x + avoid.width, y: avoid.y },
        avoid,
        parent: create.nameOf(parent!),
        children: choices.map((c) => ({ id: c.child, name: create.nameOf(c.child), types: c.types })),
      },
      command,
    });
  }, [view.id, viewNodes, model, commit, commitBounds, create]);

  // ---- bendpoints -----------------------------------------------------------------------------

  const bend = useRef<Bend | null>(null);
  const bendStart = useCallback((id: string, handle: BendHandle, e: ReactPointerEvent) => {
    if (e.button !== 0 || bend.current) return;
    const conn = edgesRef.current.find((x) => x.id === id)?.data?.conn;
    if (!conn) return;
    e.stopPropagation();
    e.preventDefault();
    bend.current = {
      id,
      handle: { kind: handle.kind, index: handle.index },
      route: conn.points,
      down: { x: e.clientX, y: e.clientY },
      at: null,
      removing: false,
    };
    surface.current?.classList.add('bending');
    const move = (ev: PointerEvent) => {
      const b = bend.current;
      if (!b) return;
      if (!b.at && Math.hypot(ev.clientX - b.down.x, ev.clientY - b.down.y) < 3) return;
      const raw = flow.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      const p = ev.altKey ? { x: Math.round(raw.x), y: Math.round(raw.y) } : { x: snap(raw.x), y: snap(raw.y) };
      b.at = p;
      const { kind, index } = b.handle;
      const list = b.route.slice(1, -1);
      if (kind === 'create') list.splice(index, 0, p);
      else {
        // Dropped on the line through its neighbours, a bendpoint goes.
        b.removing = onLine(b.route[index], b.route[index + 2], p, 7 / flow.getZoom());
        if (b.removing) list.splice(index, 1);
        else list[index] = p;
      }
      scheduleRoutes([], [{ id: b.id, points: list }]);
    };
    const end = (ev: Event) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      removeEventListener('keydown', cancel, true);
      surface.current?.classList.remove('bending');
      const b = bend.current;
      bend.current = null;
      if (!b) return;
      const { id: conn, handle: { kind, index } } = b;
      const at = ev.type === 'pointerup' ? b.at : null;
      commit(!at ? null
        : kind === 'create' ? { type: 'createBendpoint', id: conn, index, x: at.x, y: at.y }
        : b.removing ? { type: 'deleteBendpoint', id: conn, index }
        : { type: 'moveBendpoint', id: conn, index, x: at.x, y: at.y });
    };
    const cancel = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      ev.preventDefault();
      end(ev);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    addEventListener('keydown', cancel, true);
  }, [flow, scheduleRoutes, commit]);

  const connectStart = useRef(create.connectStart);
  connectStart.current = create.connectStart;
  const reconnectStart = useRef(create.reconnectStart);
  reconnectStart.current = create.reconnectStart;

  const edit: CanvasEdit = useMemo(() => ({
    editable: true,
    bendable: view.router !== 2,
    bendStart,
    connectStart: (id, e) => connectStart.current(id, e),
    endStart: (id, end, e) => reconnectStart.current(id, end, e),
    resizeStart: (id) => {
      const n = viewNodes.get(id);
      const node = nodesRef.current.find((x) => x.id === id);
      if (!n || !node) return;
      resize.current = {
        id,
        start: { x: node.position.x, y: node.position.y, width: node.width ?? n.bounds.width, height: node.height ?? n.bounds.height },
        origin: { x: n.absolute.x - n.bounds.x, y: n.absolute.y - n.bounds.y },
      };
    },
    resizeEnd: (id) => {
      const r = resize.current;
      resize.current = null;
      const node = nodesRef.current.find((x) => x.id === id);
      if (!r || !node) return;
      const item: BoundsChange = { id };
      const { x, y } = node.position;
      const width = Math.round(node.width ?? r.start.width), height = Math.round(node.height ?? r.start.height);
      if (x !== r.start.x) item.x = Math.round(x);
      if (y !== r.start.y) item.y = Math.round(y);
      // A dimension the resize left alone keeps its stored value (Archi's default size stays).
      if (width !== Math.round(r.start.width)) item.width = width;
      if (height !== Math.round(r.start.height)) item.height = height;
      commitBounds(Object.keys(item).length > 1 ? [item] : []);
    },
  }), [viewNodes, commitBounds, bendStart, view.router]);

  const fit = useCallback((duration = 200) => flow.fitView({ padding: FIT_PADDING, duration, maxZoom: 1.5 }), [flow]);
  api.current = {
    fit: () => void fit(),
    zoomTo: (zoom) => void flow.zoomTo(zoom, { duration: 150 }),
    zoomBy: (dir) => void (dir > 0 ? flow.zoomIn({ duration: 150 }) : flow.zoomOut({ duration: 150 })),
    addElement: create.addElement,
    addNote: create.addNote,
    addGroup: create.addGroup,
    connect: create.connect,
    createNamed: (name) => create.openPicker(null, { name }),
  };

  // Objects before connections: over a box, connections take the pointer only near their line.
  // Decided on every move, before the next press is hit-tested.
  const preferNodes = useCallback((clientX: number, clientY: number) => {
    const root = surface.current;
    if (!root) return;
    const under = document.elementsFromPoint(clientX, clientY).filter((el) => root.contains(el));
    const overNode = under.some((el) => el.closest('.react-flow__node:not(.react-flow__node-anchor)'));
    // An object's connect knob always wins: connections often leave a box right where it sits.
    const onKnob = under.some((el) => el.matches('.dn-connect, .bend-handle, .end-handle'));
    let yieldEdges = overNode;
    if (overNode && !onKnob) {
      const p = flow.screenToFlowPosition({ x: clientX, y: clientY });
      const near = 4 / flow.getZoom();
      for (const e of edgesRef.current) {
        const pts = e.data?.conn.points;
        if (pts && distanceToLine(p, pts) <= near) {
          yieldEdges = false;
          break;
        }
      }
    }
    if (root.classList.contains('prefer-nodes') !== yieldEdges) root.classList.toggle('prefer-nodes', yieldEdges);
  }, [flow]);

  // Bring revealed objects into view, keeping the zoom unless they would not fit.
  useEffect(() => {
    if (!reveal) return;
    const rects = view.nodes.filter((n) => reveal.ids.includes(n.id)).map((n) => n.absolute);
    if (!rects.length) return;
    const x0 = Math.min(...rects.map((r) => r.x)), y0 = Math.min(...rects.map((r) => r.y));
    const x1 = Math.max(...rects.map((r) => r.x + r.width)), y1 = Math.max(...rects.map((r) => r.y + r.height));
    const el = surface.current?.getBoundingClientRect();
    const zoom = flow.getZoom();
    const fits = el ? (x1 - x0) * zoom < el.width * 0.8 && (y1 - y0) * zoom < el.height * 0.8 : true;
    if (fits) void flow.setCenter((x0 + x1) / 2, (y0 + y1) / 2, { zoom, duration: 250 });
    else void flow.fitBounds({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, { padding: 0.2, duration: 250 });
    // Only a new request moves the viewport, not a redraw of the same view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, flow]);

  // When the canvas gets shorter or taller (the problems panel opens or closes), lay the diagram
  // out again: one that was wholly in view (clear of the chrome along the bottom) is fitted
  // again, so the dock never covers it; otherwise the middle of what was shown stays in the
  // middle, instead of the bottom sliding under the dock and the panel.
  const viewNow = useRef(view);
  viewNow.current = view;
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    let last = el.clientHeight;
    const clear = (height: number) => {
      const tops = viewNow.current.nodes.filter((n) => !n.parent).map((n) => n.absolute);
      if (!tops.length) return false;
      const { x, y, zoom } = flow.getViewport();
      const x0 = Math.min(...tops.map((r) => r.x)), y0 = Math.min(...tops.map((r) => r.y));
      const x1 = Math.max(...tops.map((r) => r.x + r.width)), y1 = Math.max(...tops.map((r) => r.y + r.height));
      return x + x0 * zoom >= 0 && y + y0 * zoom >= 0 && x + x1 * zoom <= el.clientWidth && y + y1 * zoom <= height - CHROME_HEIGHT;
    };
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight, before = last;
      if (h === before || !h || !before) return void (last = h);
      last = h;
      if (clear(before)) {
        if (!clear(h)) void fit(150);
        return;
      }
      const vp = flow.getViewport();
      void flow.setViewport({ ...vp, y: vp.y + (h - before) / 2 });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [flow, fit]);

  // Hovering an object fades the connections that do not touch it (umlaut's `.dimmed`). Done on
  // the DOM, not in React state, so a hover never re-renders the canvas; skipped while the view
  // moves, when objects slide under a still pointer.
  const touching = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const e of graph.edges) for (const end of [e.source, e.target]) m.set(end, [...(m.get(end) ?? []), e.id]);
    return m;
  }, [graph]);
  const moving = useRef(false);
  const hovered = useRef<Element[]>([]);
  const unhover = useCallback(() => {
    surface.current?.classList.remove('hovering');
    hovered.current.forEach((el) => el.classList.remove('related'));
    hovered.current = [];
  }, []);
  const hover = useCallback((id: string) => {
    unhover();
    const root = surface.current;
    if (!root || moving.current || drag.current) return;
    hovered.current = (touching.get(id) ?? []).flatMap((e) => [...root.querySelectorAll(`.react-flow__edge[data-id="${CSS.escape(e)}"]`)]);
    hovered.current.forEach((el) => el.classList.add('related'));
    root.classList.add('hovering');
  }, [touching, unhover]);

  const renamed = renaming?.where === 'canvas' ? viewNodes.get(renaming.id) : undefined;
  const empty = view.nodes.length === 0;
  return (
    <div
      ref={surface}
      className={`canvas-surface${paper && theme === 'dark' ? ' paper' : ''}`}
      data-view={view.id}
      onPointerMove={(e) => preferNodes(e.clientX, e.clientY)}
      // A paste goes where the canvas was last pressed (Archi's PasteAction).
      onPointerDownCapture={(e) => clipboard.pressed(view.id, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }))}
      onDragOver={create.onDragOver}
      onDrop={create.onDrop}
    >
      <MarkerDefs />
      <MarkerDefs suffix="-accent" color="var(--accent)" />
      <CanvasEditContext value={edit}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onInit={(inst) => {
            const saved = viewports.get(view.id);
            if (saved) void inst.setViewport(saved);
            // An empty view has nothing to fit; a fit queued now would run on the first object
            // created, moving the view (and leaving its inline rename) after it was placed.
            else if (view.nodes.length) void inst.fitView({ padding: FIT_PADDING, maxZoom: 1.5 });
          }}
          onMoveStart={() => { moving.current = true; unhover(); }}
          onMoveEnd={(_, vp) => { moving.current = false; viewports.set(view.id, vp); }}
          onNodeMouseEnter={(_, n) => { if (n.type !== 'anchor') hover(n.id); }}
          onNodeMouseLeave={unhover}
          onNodeDragStart={(e, _node, dragged) => {
            unhover();
            free.current = e.altKey;
            const objects = dragged.filter((n) => n.type !== 'anchor');
            if (!objects.length) return;
            // Everything that moves: the dragged objects and what they hold (parents come first).
            const moving = new Set(objects.map((n) => n.id));
            for (const n of view.nodes) if (n.parent && moving.has(n.parent)) moving.add(n.id);
            const tops = objects.map((n) => n.id).filter((id) => !moving.has(viewNodes.get(id)?.parent ?? ''));
            drag.current = {
              primary: _node.id,
              starts: new Map(objects.map((n) => [n.id, { x: n.position.x, y: n.position.y }])),
              tops,
              parents: new Set(tops.map((id) => viewNodes.get(id)?.parent ?? null)),
              holders: holders(view, moving),
              dx: 0,
              dy: 0,
              over: viewNodes.get(_node.id)?.parent ?? null,
            };
            // What is dragged goes over everything else, so the container it is dropped in does
            // not hide it (Archi drags a ghost on top).
            const lift = view.nodes.length + 1;
            putNodes(nodesRef.current.map((n) => (moving.has(n.id) ? { ...n, zIndex: (n.zIndex ?? 0) + lift } : n)));
          }}
          onNodeDrag={(e) => {
            const d = drag.current;
            if (!d) return;
            d.over = dropTarget(d, e);
            // Only a drop into another container than the objects' own is outlined.
            outline(d.parents.size === 1 && d.parents.has(d.over) ? null : d.over);
          }}
          onNodeDragStop={(e) => {
            const d = drag.current;
            drag.current = null;
            outline(null);
            if (!d) return;
            d.over = dropTarget(d, e);
            drop(d);
          }}
          onNodeDoubleClick={(_, n) => {
            const ref = n.type === 'reference' ? (n as DiagramNode).data.node.viewRef : undefined;
            if (ref) onOpenView(ref);
            else if (n.type !== 'anchor' && n.type !== 'other') store.set({ selection: [n.id], renaming: { id: n.id, where: 'canvas' } });
          }}
          onNodeContextMenu={(e, n) => {
            e.preventDefault();
            if (n.type === 'anchor') return;
            if (!n.selected) store.set({ selection: [n.id] });
            onMenu({ kind: 'node', id: n.id, x: e.clientX, y: e.clientY });
          }}
          onEdgeContextMenu={(e, edge) => {
            e.preventDefault();
            if (!edge.selected) store.set({ selection: [edge.id] });
            onMenu({ kind: 'edge', id: edge.id, x: e.clientX, y: e.clientY });
          }}
          onPaneContextMenu={(e) => {
            e.preventDefault();
            onMenu({ kind: 'pane', id: null, x: e.clientX, y: e.clientY });
          }}
          onDoubleClick={(e) => {
            if (!(e.target instanceof Element) || !e.target.classList.contains('react-flow__pane')) return;
            create.openPicker({ x: e.clientX, y: e.clientY });
          }}
          nodesDraggable
          nodesConnectable={false}
          nodeDragThreshold={2}
          disableKeyboardA11y
          edgesFocusable
          elementsSelectable
          selectionOnDrag
          selectionMode={SelectionMode.Full}
          panOnDrag={[1]}
          panOnScroll
          zoomOnScroll={false}
          zoomOnPinch
          zoomOnDoubleClick={false}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          deleteKeyCode={null}
          selectionKeyCode={null}
          elevateNodesOnSelect={false}
          elevateEdgesOnSelect={false}
          onlyRenderVisibleElements
          minZoom={0.1}
          maxZoom={4}
          colorMode={paper ? 'light' : theme}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={24} />
        </ReactFlow>
      </CanvasEditContext>
      {renamed && <RenameOverlay node={renamed} surface={surface} />}
      {nested && (
        <NestedPopover
          request={nested.request}
          bounds={{ width: surface.current?.clientWidth ?? 800, height: surface.current?.clientHeight ?? 600 }}
          onDone={(relationships) => {
            setNested(null);
            commit(nested.command(relationships));
          }}
        />
      )}
      {empty && <EmptyCanvas context={context} mm={mm} name={view.name} />}
      <div className="canvas-chrome">
        <ViewportPill context={context} />
        <div className="canvas-center">
          <LayoutPill view={view.id} cancel={context.app.cancelLayout}>
            {create.hint && <CanvasHint hint={create.hint} />}
          </LayoutPill>
          <CanvasDock context={context} mm={mm} />
        </div>
      </div>
      {create.overlays}
    </div>
  );
}

/** While ELK lays `view` out, a pill in place of `children`: Cancel (or Esc, the
 *  `view.cancelLayout` action) stops it and nothing moves. Subscribes on its own, so the canvas
 *  does not redraw when a layout starts or ends. */
/** The pending command's hint above the dock, kept inside the canvas. Its own component so it is
 *  placed whenever it is drawn again, as after a layout's pill. */
function CanvasHint({ hint }: { hint: string }) {
  const above = useRef<HTMLDivElement>(null);
  useInsideCanvas(above, hint);
  return <div className="canvas-above" ref={above}><div className="hint-pill" role="status">{hint}</div></div>;
}

function LayoutPill({ view, cancel, children }: { view: string; cancel(): void; children: ReactNode }) {
  const { store } = useWorkspace();
  const layingOut = useStore(store, (s) => s.layingOut === view);
  if (!layingOut) return children;
  return (
    <div className="canvas-above">
      <div className="hint-pill layout-pill" role="status">
        Laying out…
        <button className="layout-cancel" onClick={cancel}>Cancel</button>
      </div>
    </div>
  );
}

/** Renames an object in place: a field over it, the note's text in a multi-line field. Right
 *  after an element is created, typing the name of an existing element of its type offers that
 *  one instead (⌘↵), so the model gets no duplicate. */
function RenameOverlay({ node, surface }: { node: ViewNode; surface: MutableRefObject<HTMLDivElement | null> }) {
  const { store, run, model, undo } = useWorkspace();
  const fresh = useStore(store, (s) => (s.renaming?.id === node.id ? s.renaming.fresh : undefined));
  const created = useStore(store, (s) => s.renaming?.id === node.id && !!s.renaming.created);
  /** The object's box on the surface, and the surface's size. */
  const [rect, setRect] = useState<{ x: number; y: number; width: number; height: number; areaW: number; areaH: number } | null>(null);
  const [text, setText] = useState(node.name);
  useEffect(() => {
    const root = surface.current;
    if (!root) return store.set({ renaming: null });
    /** Measures the object; false when it is not drawn (yet). */
    const measure = () => {
      const el = root.querySelector(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
      const o = root.getBoundingClientRect();
      if (!el) {
        // Not drawn any more (scrolled off a smaller canvas): keep the field inside the canvas.
        setRect((r) => r && { ...r, areaW: o.width, areaH: o.height });
        return false;
      }
      const r = el.getBoundingClientRect();
      setRect({ x: r.left - o.left, y: r.top - o.top, width: r.width, height: r.height, areaW: o.width, areaH: o.height });
      return true;
    };
    // A new object is drawn a frame or two after the command: wait for it.
    let frame = 0, tries = 0;
    const find = () => {
      if (measure()) return;
      if (++tries > 30) return store.set({ renaming: null });
      frame = requestAnimationFrame(find);
    };
    find();
    // The canvas changes size (the window narrows, a pane opens): follow the object.
    const observer = new ResizeObserver(() => measure());
    observer.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [node.id, surface, store]);
  const matches = useMemo(() => {
    const want = text.trim().toLowerCase();
    if (!fresh || !want || node.kind !== 'element') return [];
    return model.search(text, 30).filter((h) => h.kind === 'element' && h.type === node.type && h.id !== node.concept && h.name.trim().toLowerCase() === want).slice(0, 3);
  }, [fresh, text, node, model]);
  if (!rect) return null;
  const note = node.kind === 'note';
  // On the label line at the top of the object, as wide as the object (within limits), so a
  // container's contents stay visible; always inside the canvas, never over the panes beside it
  // (an object half off-screen gets its field moved in).
  const M = 8;
  const fit = (v: number, size: number, area: number) => Math.max(M, Math.min(v, area - size - M));
  const width = Math.min(note ? Math.max(rect.width, 220) : Math.min(Math.max(rect.width + 8, 180), 320), rect.areaW - 2 * M);
  const minHeight = note ? Math.min(Math.max(rect.height, 80), rect.areaH - 2 * M) : 28;
  const left = fit(note ? rect.x : rect.x + rect.width / 2 - width / 2, width, rect.areaW);
  const top = fit(note ? rect.y : rect.y - 4, minHeight, rect.areaH);
  const style = note
    ? { left, top, width, minHeight, maxHeight: rect.areaH - top - M }
    : { left, top, width };
  const done = () => {
    store.set({ renaming: null });
    surface.current?.querySelector<HTMLElement>('.react-flow')?.focus();
  };
  const useExisting = (concept: string) => {
    if (!fresh) return;
    store.set({ renaming: null });
    undo();
    const o = run(fresh.useExisting(concept));
    const id = o?.created?.objects[0];
    if (id) store.set({ selection: [id] });
  };
  return (
    <div
      className="rename-wrap"
      onInput={(e) => setText((e.target as HTMLInputElement).value)}
      onKeyDownCapture={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && matches.length) {
          e.preventDefault();
          e.stopPropagation();
          useExisting(matches[0].id);
        }
      }}
    >
      <InlineEdit
        className={`inline-edit canvas-rename${note ? ' note' : ''}`}
        style={style}
        value={node.name}
        multiline={note}
        escapeKeeps={created}
        label={note ? 'Note text' : 'Name'}
        onCommit={(name) => { done(); run({ type: 'rename', id: node.id, name }); }}
        onCancel={done}
      />
      {matches.length > 0 && (
        <ul className="use-existing" style={{ left: style.left, top: (style.top as number) + 32, width }} role="listbox" aria-label="Existing elements">
          {matches.map((m, i) => (
            <li key={m.id}>
              <button
                role="option"
                aria-selected={i === 0}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => useExisting(m.id)}
              >
                <span>Use existing “{m.name}”</span>
                <span className="use-existing-meta">{m.folder}</span>
                {i === 0 && <kbd>{isMac ? '⌘↵' : 'Ctrl+↵'}</kbd>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
