// The one place a view (ViewData from the core) becomes xyflow nodes and edges, so the renderer
// can be swapped without touching the rest of the app (PLAN.md, "Swap-out path").
//
// - Objects become nodes. Nesting maps to `parentId` with the file's relative bounds; the core
//   lists parents first, as xyflow requires. They stack in file order (the core's pre-order), as
//   Archi paints them: a later sibling, and everything in it, covers an earlier one.
// - Connections become one custom edge type drawing the route the core computed (Archi's anchors
//   and bendpoints, see crates/strata-core/src/geometry.rs). xyflow edges join nodes only, so an
//   end on another connection gets an invisible anchor node at that connection's midpoint.
// - Connections Archi hides (nested directly in their other end) are left out.
import type { Edge, Node } from '@xyflow/react';
import type { ElementType, Metamodel, Point, ViewConnection, ViewData, ViewNode } from './model';
import { notationOf, type Head, type Notation } from './relationships';

export type DiagramNodeType = 'element' | 'junction' | 'grouping' | 'group' | 'note' | 'reference' | 'other';

export type DiagramNodeData = { node: ViewNode; elementType?: ElementType };
export type DiagramNode = Node<DiagramNodeData, DiagramNodeType>;
export type AnchorNode = Node<Record<string, never>, 'anchor'>;
export type CanvasNode = DiagramNode | AnchorNode;

export type ConnectionEdgeData = { conn: ViewConnection; notation: Notation; label: string };
export type ConnectionEdge = Edge<ConnectionEdgeData, 'connection'>;

export const anchorId = (connection: string) => `anchor:${connection}`;

/** Edges draw above every object, as Archi's connection layer does (objects stack by their place
 *  in the file, so this is above any view's object count). */
export const EDGE_Z = 1_000_000;

function nodeType(n: ViewNode, t: ElementType | undefined): DiagramNodeType {
  if (n.kind !== 'element') return n.kind;
  if (t?.name === 'Junction') return 'junction';
  if (t?.name === 'Grouping') return 'grouping';
  return t ? 'element' : 'other';
}

/** The objects that can hold others (`holdsOthers`, from the core), in file order, leaving
 *  out `skip` (what is being dragged, with everything in it). */
export function holders(view: ViewData, skip: ReadonlySet<string> = new Set()): ViewNode[] {
  return view.nodes.filter((n) => n.holdsOthers && !skip.has(n.id));
}

/** Of `holders`, the one a drop at `p` (view coordinates) goes into: the topmost containing
 *  `p`, the last in the file's pre-order (a child, or a later sibling, is drawn over); null for
 *  the view itself. */
export function topmostAt(holders: readonly ViewNode[], p: Point): ViewNode | null {
  for (let i = holders.length - 1; i >= 0; i--) {
    const a = holders[i].absolute;
    if (p.x >= a.x && p.y >= a.y && p.x <= a.x + a.width && p.y <= a.y + a.height) return holders[i];
  }
  return null;
}

/** Draw2d's PointList.getMidpoint: the middle point, or the middle of the middle segment. */
export function midpoint(points: Point[]): Point {
  const n = points.length;
  if (n % 2 === 1) return points[(n - 1) / 2];
  const a = points[n / 2 - 1], b = points[n / 2];
  return { x: Math.floor((a.x + b.x) / 2), y: Math.floor((a.y + b.y) / 2) };
}

/** Line and arrows of a plain connection, from its `type` flags (IDiagramModelConnection). */
function plainNotation(flags: number): Notation {
  const head = (fill: number, hollow: number, line: number): Head =>
    flags & fill ? 'arrowFilled' : flags & hollow ? 'triangleHollow' : flags & line ? 'arrowOpen' : 'none';
  const dashed = flags & 2, dotted = flags & 4;
  return {
    line: dotted ? 'dotted' : dashed ? 'dashed' : 'solid',
    dash: dotted ? '0.1 3.2' : dashed ? '6 4' : undefined,
    source: head(8, 32, 128),
    target: head(1, 16, 64),
  };
}

export function notationOfConnection(c: ViewConnection): Notation {
  if (c.type === 'Connection') return plainNotation(c.figure);
  return notationOf(c.type, { accessType: c.accessType as 0 | 1 | 2 | 3 | undefined, directed: c.directed });
}

/** The label Archi draws: its label expression rendered, else the name and an influence's
 *  strength after it. */
export function connectionLabel(c: ViewConnection): string {
  return c.label ?? [c.name, c.strength].filter(Boolean).join(' ');
}

export function viewGraph(view: ViewData, mm: Metamodel): { nodes: CanvasNode[]; edges: ConnectionEdge[] } {
  const types = new Map(mm.elements.map((e) => [e.name as string, e]));
  const nodes: CanvasNode[] = view.nodes.map((n, i): DiagramNode => {
    const t = n.type ? types.get(n.type) : undefined;
    return {
      id: n.id,
      type: nodeType(n, t),
      position: { x: n.bounds.x, y: n.bounds.y },
      width: n.bounds.width,
      height: n.bounds.height,
      ...(n.parent ? { parentId: n.parent } : {}),
      data: { node: n, elementType: t },
      zIndex: i + 1,
      ...(n.ghost ? { className: 'ghost' } : {}),
      // Sketch and canvas objects inside an ArchiMate view are kept, not edited.
      draggable: n.kind !== 'other',
      connectable: false,
      ariaLabel: n.name || t?.label || n.kind,
    };
  });
  const byId = new Map(view.connections.map((c) => [c.id, c]));
  const nodeIds = new Set(view.nodes.map((n) => n.id));
  const anchors = new Set<string>();
  const edges: ConnectionEdge[] = [];
  for (const c of view.connections) {
    if (c.hidden) continue;
    const end = (id: string, isConnection: boolean) => {
      if (!isConnection) return nodeIds.has(id) ? id : null;
      const target = byId.get(id);
      if (!target || target.hidden) return null;
      if (!anchors.has(id)) {
        anchors.add(id);
        const p = midpoint(target.points);
        nodes.push({
          id: anchorId(id), type: 'anchor', position: p, width: 1, height: 1, data: {},
          selectable: false, focusable: false, draggable: false, connectable: false, zIndex: 0,
        });
      }
      return anchorId(id);
    };
    const source = end(c.source, c.sourceIsConnection);
    const target = end(c.target, c.targetIsConnection);
    if (!source || !target) continue;
    edges.push({
      id: c.id,
      type: 'connection',
      source,
      target,
      data: { conn: c, notation: notationOfConnection(c), label: connectionLabel(c) },
      zIndex: EDGE_Z,
      ...(c.ghost ? { className: 'ghost' } : {}),
      ariaLabel: `${c.type === 'Connection' ? 'Connection' : c.type.replace('Relationship', '')}${c.name ? `: ${c.name}` : ''}`,
    });
  }
  return { nodes, edges };
}
