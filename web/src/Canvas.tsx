// One view on the canvas: select (click, shift-click, marquee), pan (space-drag, middle-drag,
// scroll), zoom (pinch, ⌘-scroll, ⌘0 / ⌘1), and edit: drag objects (several at once, nested
// objects carried with their parent), resize the selected one, rename in place.
//
// - Snapping: the dragged object's top-left corner (or a resized edge) snaps to the 12 px grid in
//   view coordinates, as Archi snaps; the other dragged objects move by the same amount, so their
//   arrangement is kept. Hold ⌥ to move freely.
// - While an object moves, its connections follow: the core routes the ones that move
//   (`OpenModel.routes`, Archi's geometry in Rust) once per animation frame. Nothing is written
//   until the drop, which is one command; the core's delta then redraws the view.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  Background, ReactFlow, ReactFlowProvider, SelectionMode, applyEdgeChanges, applyNodeChanges, useReactFlow,
  type EdgeChange, type NodeChange, type Viewport,
} from '@xyflow/react';
import { CanvasEditContext, type CanvasEdit } from './canvasEdit';
import { edgeTypes } from './diagramEdges';
import { nodeTypes } from './diagramNodes';
import { InlineEdit } from './InlineEdit';
import type { BoundsChange, BoundsOverride, ViewData, ViewNode } from './model';
import { MarkerDefs } from './relationships';
import { useStore } from './store';
import { useTheme } from './theme';
import { anchorId, midpoint, viewGraph, type CanvasNode, type ConnectionEdge, type DiagramNode } from './viewGraph';
import { ViewportPill } from './ViewportPill';
import { useWorkspace } from './workspaceState';
import type { ActionContext } from './actions';

export interface CanvasApi {
  fit(): void;
  zoomTo(zoom: number): void;
  zoomBy(dir: 1 | -1): void;
}

export type CanvasTarget = { kind: 'node' | 'edge' | 'pane'; id: string | null; x: number; y: number };

/** The grid objects snap to, as in Archi. */
export const GRID = 12;
const snap = (v: number) => Math.round(v / GRID) * GRID;
const MIN_SIZE = 10;

/** Viewports by view, so a tab opens where it was left. */
const viewports = new Map<string, Viewport>();

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The next items, reusing a current item (same id, same content) instead of its new copy. */
function reconcile<T extends { id: string; selected?: boolean }>(current: T[], next: T[], selected: Set<string>, content: (item: T) => unknown): T[] {
  const old = new Map(current.map((c) => [c.id, c]));
  return next.map((n) => {
    const sel = selected.has(n.id);
    const o = old.get(n.id);
    if (o && !!o.selected === sel && JSON.stringify(content(o)) === JSON.stringify(content(n))) return o;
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
  dx: number;
  dy: number;
}

interface Resize {
  id: string;
  start: { x: number; y: number; width: number; height: number };
  /** The parent's top-left corner in view coordinates. */
  origin: { x: number; y: number };
}

function CanvasInner({ view, api, context, onMenu, onOpenView }: { view: ViewData; api: MutableRefObject<CanvasApi | null>; context: ActionContext; onMenu(t: CanvasTarget): void; onOpenView(id: string): void }) {
  const { mm, store, model, run } = useWorkspace();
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
    const ids = [...ns.filter((n) => n.selected).map((n) => n.id), ...es.filter((e) => e.selected).map((e) => e.id)];
    if (!sameIds(ids, store.get().selection)) store.set({ selection: ids });
  }, [store]);

  // ---- live routes while objects move ---------------------------------------------------------

  const pending = useRef<BoundsOverride[] | null>(null);
  const frame = useRef(0);
  const flushRoutes = useCallback(() => {
    frame.current = 0;
    const moved = pending.current;
    pending.current = null;
    if (!moved?.length) return;
    const updates = new Map(model.routes(view.id, moved).map((r) => [r.id, r.points]));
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
  const scheduleRoutes = useCallback((moved: BoundsOverride[]) => {
    pending.current = moved;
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
    scheduleRoutes([...d.starts].map(([id, s]) => ({ id, x: s.x + d.dx, y: s.y + d.dy })));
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
    scheduleRoutes([{ id: r.id, x, y, width, height }]);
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

  /** Commits bounds after a drag or resize; on refusal the view is drawn as it was. */
  const commit = useCallback((items: BoundsChange[]) => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    pending.current = null;
    if (!items.length || !run({ type: 'setBounds', items })) {
      shown.current = viewGraph(view, mm);
      putNodes(shown.current.nodes.map((n) => (store.get().selection.includes(n.id) ? { ...n, selected: true } : n)));
      putEdges(shown.current.edges.map((e) => (store.get().selection.includes(e.id) ? { ...e, selected: true } : e)));
    }
  }, [run, view, mm, store, putNodes, putEdges]);

  const edit: CanvasEdit = useMemo(() => ({
    editable: true,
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
      commit(Object.keys(item).length > 1 ? [item] : []);
    },
  }), [viewNodes, commit]);

  const fit = useCallback((duration = 200) => flow.fitView({ padding: 0.08, duration, maxZoom: 1.5 }), [flow]);
  api.current = {
    fit: () => void fit(),
    zoomTo: (zoom) => void flow.zoomTo(zoom, { duration: 150 }),
    zoomBy: (dir) => void (dir > 0 ? flow.zoomIn({ duration: 150 }) : flow.zoomOut({ duration: 150 })),
  };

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
    <div ref={surface} className={`canvas-surface${paper && theme === 'dark' ? ' paper' : ''}`} data-view={view.id}>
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
            else void inst.fitView({ padding: 0.08, maxZoom: 1.5 });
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
            drag.current = {
              primary: _node.id,
              starts: new Map(objects.map((n) => [n.id, { x: n.position.x, y: n.position.y }])),
              dx: 0,
              dy: 0,
            };
          }}
          onNodeDragStop={() => {
            const d = drag.current;
            drag.current = null;
            if (!d || (d.dx === 0 && d.dy === 0)) return;
            commit([...d.starts].map(([id, s]) => ({ id, x: s.x + d.dx, y: s.y + d.dy })));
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
      {empty && (
        <div className="canvas-empty" role="status">
          <h2>This view is empty</h2>
          <p>Nothing is drawn in “{view.name || 'Unnamed view'}” yet. Adding elements arrives with the next milestone.</p>
        </div>
      )}
      <div className="canvas-chrome">
        <ViewportPill context={context} />
      </div>
    </div>
  );
}

/** Renames an object in place: a field over it, the note's text in a multi-line field. */
function RenameOverlay({ node, surface }: { node: ViewNode; surface: MutableRefObject<HTMLDivElement | null> }) {
  const { store, run } = useWorkspace();
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    const root = surface.current;
    const el = root?.querySelector(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
    if (!root || !el) return store.set({ renaming: null });
    const r = el.getBoundingClientRect(), o = root.getBoundingClientRect();
    setRect(new DOMRect(r.left - o.left, r.top - o.top, r.width, r.height));
  }, [node.id, surface, store]);
  if (!rect) return null;
  const note = node.kind === 'note';
  // On the label line at the top of the object, as wide as the object (within limits), so a
  // container's contents stay visible.
  const width = note ? Math.max(rect.width, 220) : Math.min(Math.max(rect.width + 8, 180), 320);
  const style = note
    ? { left: rect.x, top: rect.y, width, minHeight: Math.max(rect.height, 80) }
    : { left: rect.x + rect.width / 2 - width / 2, top: rect.y - 4, width };
  const done = () => {
    store.set({ renaming: null });
    surface.current?.querySelector<HTMLElement>('.react-flow')?.focus();
  };
  return (
    <InlineEdit
      className={`inline-edit canvas-rename${note ? ' note' : ''}`}
      style={style}
      value={node.name}
      multiline={note}
      label={note ? 'Note text' : 'Name'}
      onCommit={(name) => { done(); run({ type: 'rename', id: node.id, name }); }}
      onCancel={done}
    />
  );
}
