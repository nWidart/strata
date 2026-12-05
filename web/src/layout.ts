// Auto-layout of a view, or of some of its objects, with elkjs (PLAN.md section 12). ELK runs in
// its own worker; its result reaches the file only through the core's `applyLayout` command:
// bounds and bendpoints, one undo step.
import ELK, { type ELK as Elk, type ElkNode } from 'elkjs/lib/elk-api.js';
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { Store } from './store';
import type { WorkspaceState } from './workspaceState';
import type { BendpointsOverride, BoundsChange, Command, Layer, Metamodel, RelationshipTypeName, ViewData, ViewNode } from './model';

/** ELK's algorithms offered: layered (ELK `layered`), tree (`mrtree`), organic (`stress`, then
 *  `sporeOverlap` to pull overlapping boxes apart) and grid (`rectpacking`). */
export type LayoutAlgorithm = 'layered' | 'tree' | 'organic' | 'grid';
export type LayoutDirection = 'down' | 'right' | 'up' | 'left';
/** Orthogonal and polyline are ELK's routes, written as bendpoints; straight removes them. */
export type LayoutLines = 'orthogonal' | 'polyline' | 'straight';
export type LayoutSpacing = 'compact' | 'normal' | 'roomy';

export interface LayoutOptions {
  algorithm: LayoutAlgorithm;
  /** Layered and tree only. */
  direction: LayoutDirection;
  /** Layered only; the other algorithms draw straight lines. */
  lines: LayoutLines;
  /** Layered only: ArchiMate's layers in bands, in the layout's direction. */
  bands: boolean;
  spacing: LayoutSpacing;
}

export const DEFAULT_LAYOUT: LayoutOptions = { algorithm: 'layered', direction: 'down', lines: 'orthogonal', bands: true, spacing: 'normal' };

/** Each option's choices, in the order the options popover shows them. */
export const LAYOUT_CHOICES = {
  algorithm: ['layered', 'tree', 'organic', 'grid'],
  direction: ['down', 'right', 'up', 'left'],
  lines: ['orthogonal', 'polyline', 'straight'],
  spacing: ['compact', 'normal', 'roomy'],
} as const satisfies { [K in keyof LayoutOptions]?: readonly LayoutOptions[K][] };

/** Whether the algorithm takes a direction. */
export const directed = (o: LayoutOptions) => o.algorithm === 'layered' || o.algorithm === 'tree';
/** The layered algorithm is the only one that routes lines, across containers, in bands. */
export const isLayered = (o: LayoutOptions) => o.algorithm === 'layered';

const storageKey = (modelId: string) => `strata.layout.${modelId}`;

/** The layout options last used on this model (they are not in the file). */
export function loadLayoutOptions(modelId: string): LayoutOptions {
  try {
    const saved: Partial<LayoutOptions> = JSON.parse(localStorage.getItem(storageKey(modelId)) ?? '{}') ?? {};
    const pick = <K extends keyof typeof LAYOUT_CHOICES>(k: K) =>
      ((LAYOUT_CHOICES[k] as readonly string[]).includes(saved[k] as string) ? saved[k] : DEFAULT_LAYOUT[k]) as LayoutOptions[K];
    return {
      algorithm: pick('algorithm'), direction: pick('direction'), lines: pick('lines'), spacing: pick('spacing'),
      bands: typeof saved.bands === 'boolean' ? saved.bands : DEFAULT_LAYOUT.bands,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

/** Keeps a workspace's layout options for the next time its model opens; returns the
 *  unsubscribe. */
export function keepLayoutOptions(store: Store<WorkspaceState>, modelId: string): () => void {
  let last = store.get().layout;
  return store.subscribe(() => {
    const { layout } = store.get();
    if (layout === last) return;
    last = layout;
    try {
      localStorage.setItem(storageKey(modelId), JSON.stringify(layout));
    } catch {
      // Storage full or blocked: the options are not kept, nothing else is lost.
    }
  });
}

/** ArchiMate's layers top to bottom, as architects draw a layered view. Partitions keep each
 *  band above the next; objects of other layers (location, grouping, junction), groups, notes
 *  and view references go wherever their lines take them. */
const BANDS: Partial<Record<Layer, number>> = {
  motivation: 0, strategy: 1, business: 2, application: 3, technology: 4, physical: 4, implementation: 5,
};

/** Lines drawn upward: the source supports the target (a component realizes the service above
 *  it, a service serves the process above it, the specific specializes the general above it).
 *  ELK puts an edge's source above its target, so these are given to it reversed. */
const UPWARD: ReadonlySet<RelationshipTypeName> = new Set(['ServingRelationship', 'RealizationRelationship', 'SpecializationRelationship']);

/** Spacing on the grid (12 px): between objects, and between bands of the layered layout. */
const SPACING: Record<LayoutSpacing, { node: number; layer: number }> = {
  compact: { node: 24, layer: 36 }, normal: { node: 36, layer: 48 }, roomy: { node: 48, layer: 60 },
};
/** Inside a container, room for its label at the top: a group's tab, or two lines of an
 *  element's name. */
const PADDING = { group: '[top=36,left=12,bottom=12,right=12]', element: '[top=48,left=12,bottom=12,right=12]' };
/** A container grown to hold objects laid out inside it keeps this much room at its right and
 *  bottom. */
const MARGIN = 12;
/** The ELK graph's own root, around the view's objects. */
const ROOT = '__root';
/** Above this many objects, ELK's crossing minimisation is cut short: a dense 500-object view
 *  takes about 1.5 s instead of 15 s. */
const LARGE = 150;

/** ELK's options for an algorithm, set on the root and on every container. */
function algorithmOptions(o: LayoutOptions, objects: number): Record<string, string> {
  const space = SPACING[o.spacing];
  const common = { 'elk.spacing.nodeNode': String(space.node), 'elk.spacing.componentComponent': String(space.layer) };
  const direction = o.direction.toUpperCase();
  switch (o.algorithm) {
    case 'layered':
      return {
        ...common,
        'elk.algorithm': 'layered',
        'elk.direction': direction,
        'elk.edgeRouting': o.lines === 'polyline' ? 'POLYLINE' : 'ORTHOGONAL',
        'elk.layered.spacing.nodeNodeBetweenLayers': String(space.layer),
        ...(o.bands ? { 'elk.partitioning.activate': 'true' } : {}),
        ...(objects > LARGE ? { 'elk.layered.thoroughness': '1' } : {}),
      };
    case 'tree':
      return { ...common, 'elk.algorithm': 'mrtree', 'elk.direction': direction };
    case 'organic':
      return { ...common, 'elk.algorithm': 'stress', 'elk.stress.desiredEdgeLength': String(3 * space.layer) };
    case 'grid':
      return { ...common, 'elk.algorithm': 'rectpacking', 'elk.aspectRatio': '1.6' };
  }
}

/** The objects on top of what is laid out: `scope`, or the view's top-level objects. */
export const topOf = (view: ViewData, scope: string[] | null) => scope ?? view.nodes.filter((n) => !n.parent).map((n) => n.id);

/** The right and bottom edges of `rects` with a margin: the size a container needs to hold them. */
const holding = (rects: { right: number; bottom: number }[]) =>
  ({ width: Math.max(...rects.map((r) => r.right)) + MARGIN, height: Math.max(...rects.map((r) => r.bottom)) + MARGIN });

/** The objects to lay out: `scope` (objects of one container) with everything inside them, or
 *  the whole view. */
function laidOut(view: ViewData, scope: string[] | null): ViewNode[] {
  if (!scope) return view.nodes;
  const ids = new Set(scope);
  // Parents come before children in `view.nodes`.
  for (const n of view.nodes) if (n.parent && ids.has(n.parent)) ids.add(n.id);
  return view.nodes.filter((n) => ids.has(n.id));
}

/** The ELK graph of a view, or of the objects `scope` and what they hold: objects nested as in
 *  the view, at their size (containers sized by ELK), with an edge for each connection between
 *  two of them that is not nested, a loop or inside its own end. Only the layered algorithm
 *  lays out lines across containers; the others get the lines between siblings. */
function elkGraph(view: ViewData, mm: Metamodel, options: LayoutOptions, scope: string[] | null): ElkNode {
  const objects = laidOut(view, scope);
  const algorithm = algorithmOptions(options, objects.length);
  const layered = isLayered(options);
  const root: ElkNode = {
    id: ROOT,
    children: [],
    edges: [],
    layoutOptions: {
      ...algorithm,
      // Other algorithms are run one container at a time (`byLevel`).
      ...(layered ? { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN', 'elk.json.edgeCoords': 'ROOT' } : {}),
      'elk.padding': '[top=0,left=0,bottom=0,right=0]',
    },
  };
  const top = new Set(topOf(view, scope));
  const parents = new Set(objects.map((n) => n.parent));
  const bands = layered && options.bands ? bandsOf(objects, mm) : new Map<string, number>();
  const nodes = new Map<string, ElkNode>();
  /** The ELK node each object is placed in. */
  const holder = new Map<string, ElkNode>();
  for (const n of objects) {
    const band = bands.get(n.id);
    const own: Record<string, string> = band === undefined ? {} : { 'elk.partitioning.partition': String(band) };
    const node: ElkNode = parents.has(n.id)
      ? { id: n.id, children: [], edges: [], layoutOptions: { ...(layered ? {} : algorithm), ...own, 'elk.padding': n.kind === 'element' ? PADDING.element : PADDING.group } }
      : { id: n.id, width: n.absolute.width, height: n.absolute.height, layoutOptions: own };
    nodes.set(n.id, node);
    const into = top.has(n.id) ? root : nodes.get(n.parent!)!;
    into.children!.push(node);
    holder.set(n.id, into);
  }
  for (const c of routed(view)) {
    const from = holder.get(c.source), to = holder.get(c.target);
    if (!from || !to || (!layered && from !== to)) continue;
    const owner = layered ? root : from;
    const up = c.type !== 'Connection' && UPWARD.has(c.type);
    owner.edges!.push({ id: c.id, sources: [up ? c.target : c.source], targets: [up ? c.source : c.target] });
  }
  return root;
}

/** Each element's band; a group (or an object of no layer) holding elements takes the topmost
 *  band among them, so a group of business processes sits with the business layer. */
function bandsOf(objects: ViewNode[], mm: Metamodel): Map<string, number> {
  const layer = new Map<string, Layer>(mm.elements.map((t) => [t.name, t.layer]));
  const bands = new Map<string, number>();
  for (const n of [...objects].reverse()) {
    const own = n.kind === 'element' && n.type ? BANDS[layer.get(n.type) ?? 'other'] : undefined;
    const band = own ?? bands.get(n.id);
    if (band === undefined) continue;
    bands.set(n.id, band);
    if (n.parent && !(bands.get(n.parent)! <= band)) bands.set(n.parent, band);
  }
  return bands;
}

/** The connections ELK routes: between two different objects, neither inside the other, not
 *  hidden as nested. */
function routed(view: ViewData) {
  const parent = new Map(view.nodes.map((n) => [n.id, n.parent]));
  const inside = (id: string, ancestor: string) => {
    for (let p = parent.get(id); p; p = parent.get(p)) if (p === ancestor) return true;
    return false;
  };
  return view.connections.filter((c) =>
    !c.hidden && !c.sourceIsConnection && !c.targetIsConnection && c.source !== c.target
    && parent.has(c.source) && parent.has(c.target) && !inside(c.source, c.target) && !inside(c.target, c.source));
}

/** The `applyLayout` command for ELK's result: every laid-out object's place relative to its
 *  parent (and a container's new size), their top-left kept where it was; the containers around
 *  `scope` grown to hold it; ELK's routes as bendpoints, or none for straight lines; other
 *  connections to a moved object made straight, except loops and hidden ones. In a view with
 *  the Manhattan router, Archi routes the lines: no bendpoints are sent. */
function layoutCommand(view: ViewData, laid: ElkNode, options: LayoutOptions, scope: string[] | null): Command {
  const abs = new Map<string, { x: number; y: number; width: number; height: number }>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0), y = oy + (c.y ?? 0);
      abs.set(c.id, { x, y, width: c.width ?? 0, height: c.height ?? 0 });
      walk(c, x, y);
    }
  };
  walk(laid, 0, 0);
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  // Keep the laid-out objects' top-left corner where it was.
  const top = topOf(view, scope).map((id) => byId.get(id)!);
  const min = (xs: number[]) => (xs.length ? Math.min(...xs) : 0);
  const dx = min(top.map((n) => n.absolute.x)) - min(top.map((n) => abs.get(n.id)!.x));
  const dy = min(top.map((n) => n.absolute.y)) - min(top.map((n) => abs.get(n.id)!.y));
  const at = (x: number, y: number) => ({ x: Math.round(x + dx), y: Math.round(y + dy) });

  const topIds = new Set(top.map((n) => n.id));
  const objects = view.nodes.filter((n) => abs.has(n.id));
  const holds = new Set(objects.map((n) => n.parent));
  const bounds: BoundsChange[] = objects.map((n) => {
    const a = abs.get(n.id)!;
    const { x, y } = at(a.x, a.y);
    // The objects on top sit in a container that does not move.
    const origin = !n.parent ? { x: 0, y: 0 } : topIds.has(n.id) ? byId.get(n.parent)!.absolute : at(abs.get(n.parent)!.x, abs.get(n.parent)!.y);
    const change: BoundsChange = { id: n.id, x: x - origin.x, y: y - origin.y };
    // Only containers change size; an object keeps Archi's default size (-1) otherwise.
    if (holds.has(n.id)) Object.assign(change, { width: Math.round(a.width), height: Math.round(a.height) });
    return change;
  });
  if (scope) bounds.push(...grown(byId, top, bounds));
  // With the Manhattan router, Archi draws the lines and keeps no bendpoints.
  if (view.router === 2) return { type: 'applyLayout', view: view.id, bounds, routes: [] };

  const moved = new Set(objects.map((n) => n.id));
  const straight = options.lines === 'straight' || !isLayered(options);
  const edges = new Map((laid.edges ?? []).map((e) => [e.id, e]));
  const lines: BendpointsOverride[] = [];
  for (const c of view.connections) {
    const e = edges.get(c.id);
    if (e && !straight) {
      const points = (e.sections?.[0]?.bendPoints ?? []).map((p) => at(p.x, p.y));
      // An edge given to ELK reversed comes back reversed.
      if (e.sources[0] !== c.source) points.reverse();
      lines.push({ id: c.id, points });
    } else if (c.bendpoints.length && !c.hidden && c.source !== c.target && (!scope || moved.has(c.source) || moved.has(c.target))) {
      lines.push({ id: c.id, points: [] });
    }
  }
  return { type: 'applyLayout', view: view.id, bounds, routes: lines };
}

/** The containers around objects laid out inside them, grown (never shrunk) to hold them with a
 *  margin, each container's own container in turn. */
function grown(byId: ReadonlyMap<string, ViewNode>, top: ViewNode[], bounds: BoundsChange[]): BoundsChange[] {
  const size = new Map(bounds.map((b) => [b.id, b]));
  const changes: BoundsChange[] = [];
  let id = top[0]?.parent ?? null;
  // The children's right and bottom edges, relative to the container `id`.
  let children = top.map((n) => {
    const b = size.get(n.id)!;
    return { right: b.x! + (b.width ?? n.absolute.width), bottom: b.y! + (b.height ?? n.absolute.height) };
  });
  while (id) {
    const p = byId.get(id)!;
    const need = holding(children);
    const width = Math.max(p.absolute.width, need.width), height = Math.max(p.absolute.height, need.height);
    if (width === p.absolute.width && height === p.absolute.height) break;
    changes.push({ id, x: p.bounds.x, y: p.bounds.y, width, height });
    children = [{ right: p.bounds.x + width, bottom: p.bounds.y + height }];
    id = p.parent;
  }
  return changes;
}

/** Lays out each container on its own, innermost first, as one level of objects at the size
 *  their contents need: ELK's `mrtree` reports a graph too short when its objects differ in
 *  height, and `stress` lets objects overlap, so `sporeOverlap` then pulls them apart. For the
 *  algorithms other than layered; places and sizes are written into `n`. */
async function byLevel(n: ElkNode, options: LayoutOptions, layout: (g: ElkNode) => Promise<ElkNode>): Promise<void> {
  const children = n.children ?? [];
  for (const c of children) if (c.children?.length) await byLevel(c, options, layout);
  const flat = (g: ElkNode, layoutOptions = g.layoutOptions): ElkNode => ({
    id: g.id, layoutOptions,
    // ELK fails on a coordinate given as undefined: a first pass gives none.
    children: (g.children ?? []).map((c) => ({ id: c.id, width: c.width, height: c.height, ...(c.x === undefined ? {} : { x: c.x, y: c.y }) })),
    edges: g.edges ?? [],
  });
  let laid = await layout(flat(n));
  if (options.algorithm === 'organic') {
    laid = await layout({ ...flat(laid, { ...n.layoutOptions, 'elk.algorithm': 'sporeOverlap' }), edges: [] });
  }
  const at = new Map((laid.children ?? []).map((c) => [c.id, c]));
  for (const c of children) Object.assign(c, { x: at.get(c.id)!.x, y: at.get(c.id)!.y });
  if (n.id !== ROOT && children.length) Object.assign(n, holding(children.map((c) => ({ right: c.x! + c.width!, bottom: c.y! + c.height! }))));
}

/** ELK in its worker (about 1.5 MB), started on the first layout. */
let elk: Elk | null = null;

/** Lays out a view, or the objects `scope` (of one container): the command to apply. Aborting
 *  `signal` stops ELK (its worker is dropped) and rejects. */
export async function layoutView(view: ViewData, mm: Metamodel, options: LayoutOptions, scope: string[] | null, signal: AbortSignal): Promise<Command> {
  const running = (elk ??= new ELK({ workerUrl }));
  const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => {
    running.terminateWorker();
    elk = null;
    reject(signal.reason);
  }, { once: true }));
  const layout = (g: ElkNode) => Promise.race([running.layout(g), aborted]);
  const graph = elkGraph(view, mm, options, scope);
  if (isLayered(options)) return layoutCommand(view, await layout(graph), options, scope);
  await byLevel(graph, options, layout);
  return layoutCommand(view, graph, options, scope);
}
