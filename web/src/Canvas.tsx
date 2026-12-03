// One view on the canvas, read-only: select (click, shift-click, marquee), pan (space-drag,
// middle-drag, scroll) and zoom (pinch, ⌘-scroll, ⌘0 / ⌘1). Nothing moves until M3.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  Background, ReactFlow, ReactFlowProvider, SelectionMode, applyEdgeChanges, applyNodeChanges, useReactFlow,
  type EdgeChange, type NodeChange, type Viewport,
} from '@xyflow/react';
import { edgeTypes } from './diagramEdges';
import { nodeTypes } from './diagramNodes';
import type { ViewData } from './model';
import { MarkerDefs } from './relationships';
import { useStore } from './store';
import { useTheme } from './theme';
import { viewGraph, type CanvasNode, type ConnectionEdge, type DiagramNode } from './viewGraph';
import { ViewportPill } from './ViewportPill';
import { useWorkspace } from './workspaceState';
import type { ActionContext } from './actions';

export interface CanvasApi {
  fit(): void;
  zoomTo(zoom: number): void;
  zoomBy(dir: 1 | -1): void;
}

export type CanvasTarget = { kind: 'node' | 'edge' | 'pane'; id: string | null; x: number; y: number };

/** Viewports by view, so a tab opens where it was left. */
const viewports = new Map<string, Viewport>();

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function Canvas(props: { view: ViewData; api: MutableRefObject<CanvasApi | null>; context: ActionContext; onMenu(t: CanvasTarget): void; onOpenView(id: string): void }) {
  return (
    <ReactFlowProvider key={props.view.id}>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function CanvasInner({ view, api, context, onMenu, onOpenView }: { view: ViewData; api: MutableRefObject<CanvasApi | null>; context: ActionContext; onMenu(t: CanvasTarget): void; onOpenView(id: string): void }) {
  const { mm, store } = useWorkspace();
  const flow = useReactFlow();
  const { theme } = useTheme();
  const paper = useStore(store, (s) => s.paper).has(view.id);
  const selection = useStore(store, (s) => s.selection);
  const reveal = useStore(store, (s) => s.canvasReveal);
  const graph = useMemo(() => viewGraph(view, mm), [view, mm]);
  const [nodes, setNodes] = useState<CanvasNode[]>(graph.nodes);
  const [edges, setEdges] = useState<ConnectionEdge[]>(graph.edges);
  const surface = useRef<HTMLDivElement>(null);

  // The store's selection is the truth: tree clicks and "Select all" change it too.
  useEffect(() => {
    const sel = new Set(selection);
    setNodes((ns) => (ns.some((n) => !!n.selected !== sel.has(n.id)) ? ns.map((n) => (!!n.selected === sel.has(n.id) ? n : { ...n, selected: sel.has(n.id) })) : ns));
    setEdges((es) => (es.some((e) => !!e.selected !== sel.has(e.id)) ? es.map((e) => (!!e.selected === sel.has(e.id) ? e : { ...e, selected: sel.has(e.id) })) : es));
  }, [selection]);

  // xyflow reports the user's selection as `select` changes; they update the store, which the
  // effect above mirrors back into the nodes. One direction each, so they cannot ping-pong.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const publish = useCallback((ns: CanvasNode[], es: ConnectionEdge[]) => {
    const ids = [...ns.filter((n) => n.selected).map((n) => n.id), ...es.filter((e) => e.selected).map((e) => e.id)];
    if (!sameIds(ids, store.get().selection)) store.set({ selection: ids });
  }, [store]);
  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    const own = changes.filter((c) => c.type === 'select' || c.type === 'dimensions');
    if (!own.length) return;
    const next = applyNodeChanges(own, nodesRef.current);
    nodesRef.current = next;
    setNodes(next);
    if (own.some((c) => c.type === 'select')) publish(next, edgesRef.current);
  }, [publish]);
  const onEdgesChange = useCallback((changes: EdgeChange<ConnectionEdge>[]) => {
    const own = changes.filter((c) => c.type === 'select');
    if (!own.length) return;
    const next = applyEdgeChanges(own, edgesRef.current);
    edgesRef.current = next;
    setEdges(next);
    publish(nodesRef.current, next);
  }, [publish]);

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
  }, [reveal, view, flow]);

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
    if (!root || moving.current) return;
    hovered.current = (touching.get(id) ?? []).flatMap((e) => [...root.querySelectorAll(`.react-flow__edge[data-id="${CSS.escape(e)}"]`)]);
    hovered.current.forEach((el) => el.classList.add('related'));
    root.classList.add('hovering');
  }, [touching, unhover]);

  const empty = view.nodes.length === 0;
  return (
    <div ref={surface} className={`canvas-surface${paper && theme === 'dark' ? ' paper' : ''}`} data-view={view.id}>
      <MarkerDefs />
      <MarkerDefs suffix="-accent" color="var(--accent)" />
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
        onNodeDoubleClick={(_, n) => {
          const ref = n.type === 'reference' ? (n as DiagramNode).data.node.viewRef : undefined;
          if (ref) onOpenView(ref);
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
        nodesDraggable={false}
        nodesConnectable={false}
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
        proOptions={{ hideAttribution: false }}
      >
        <Background gap={24} />
      </ReactFlow>
      {empty && (
        <div className="canvas-empty" role="status">
          <h2>This view is empty</h2>
          <p>Nothing is drawn in “{view.name || 'Unnamed view'}” yet. Adding elements arrives with editing.</p>
        </div>
      )}
      <div className="canvas-chrome">
        <ViewportPill context={context} />
      </div>
    </div>
  );
}
