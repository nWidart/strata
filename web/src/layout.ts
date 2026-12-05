// Auto-layout of a view with elkjs (PLAN.md section 12). ELK runs in its own worker; its result
// reaches the file only through the core's `applyLayout` command: bounds and bendpoints, one
// undo step.
import ELK, { type ELK as Elk, type ElkNode } from 'elkjs/lib/elk-api.js';
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { BendpointsOverride, BoundsChange, Command, Layer, Metamodel, RelationshipTypeName, ViewData } from './model';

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
const SPACING = { node: 36, layer: 48 };
/** Inside a container, room for its label at the top: a group's tab, or two lines of an
 *  element's name. */
const PADDING = { group: '[top=36,left=12,bottom=12,right=12]', element: '[top=48,left=12,bottom=12,right=12]' };
/** Above this many objects, ELK's crossing minimisation is cut short: a dense 500-object view
 *  takes about 1.5 s instead of 15 s. */
const LARGE = 150;

/** The ELK graph of a view: objects nested as in the view, at their size (containers sized by
 *  ELK), with an edge for each connection between two objects that is not nested, a loop or
 *  inside its own end. */
export function elkGraph(view: ViewData, mm: Metamodel): ElkNode {
  const layer = new Map<string, Layer>(mm.elements.map((t) => [t.name, t.layer]));
  const nodes = new Map<string, ElkNode>();
  const root: ElkNode = {
    id: '__root',
    children: [],
    edges: [],
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.json.edgeCoords': 'ROOT',
      'elk.partitioning.activate': 'true',
      'elk.padding': '[top=0,left=0,bottom=0,right=0]',
      'elk.spacing.nodeNode': String(SPACING.node),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(SPACING.layer),
      'elk.spacing.componentComponent': String(SPACING.layer),
      ...(view.nodes.length > LARGE ? { 'elk.layered.thoroughness': '1' } : {}),
    },
  };
  const parents = new Set(view.nodes.map((n) => n.parent));
  // Each element's band; a group (or an object of no layer) holding elements takes the topmost
  // band among them, so a group of business processes sits with the business layer.
  const bands = new Map<string, number>();
  for (const n of [...view.nodes].reverse()) {
    const own = n.kind === 'element' && n.type ? BANDS[layer.get(n.type) ?? 'other'] : undefined;
    const band = own ?? bands.get(n.id);
    if (band === undefined) continue;
    bands.set(n.id, band);
    if (n.parent && !(bands.get(n.parent)! <= band)) bands.set(n.parent, band);
  }
  for (const n of view.nodes) {
    const band = bands.get(n.id);
    const options: Record<string, string> = {};
    if (band !== undefined) options['elk.partitioning.partition'] = String(band);
    const node: ElkNode = parents.has(n.id)
      ? { id: n.id, children: [], layoutOptions: { ...options, 'elk.padding': n.kind === 'element' ? PADDING.element : PADDING.group } }
      : { id: n.id, width: n.bounds.width, height: n.bounds.height, layoutOptions: options };
    nodes.set(n.id, node);
    // Parents come before children in `view.nodes`.
    (n.parent ? nodes.get(n.parent)! : root).children!.push(node);
  }
  for (const c of routed(view)) {
    const up = c.type !== 'Connection' && UPWARD.has(c.type);
    root.edges!.push({ id: c.id, sources: [up ? c.target : c.source], targets: [up ? c.source : c.target] });
  }
  return root;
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

/** The `applyLayout` command for ELK's result: every object's place relative to its parent (and
 *  a container's new size), the view's top-left kept where it was; ELK's routes as bendpoints;
 *  connections ELK did not route made straight, except loops and hidden ones. In a view with
 *  the Manhattan router, Archi routes the lines: no bendpoints are sent. */
export function layoutCommand(view: ViewData, laid: ElkNode): Command {
  const abs = new Map<string, { x: number; y: number; width: number; height: number }>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0), y = oy + (c.y ?? 0);
      abs.set(c.id, { x, y, width: c.width ?? 0, height: c.height ?? 0 });
      walk(c, x, y);
    }
  };
  walk(laid, 0, 0);
  // Keep the view's top-left corner where it was.
  const top = view.nodes.filter((n) => !n.parent);
  const min = (xs: number[]) => (xs.length ? Math.min(...xs) : 0);
  const dx = min(top.map((n) => n.absolute.x)) - min(top.map((n) => abs.get(n.id)!.x));
  const dy = min(top.map((n) => n.absolute.y)) - min(top.map((n) => abs.get(n.id)!.y));
  const at = (x: number, y: number) => ({ x: Math.round(x + dx), y: Math.round(y + dy) });

  const holds = new Set(view.nodes.map((n) => n.parent));
  const bounds: BoundsChange[] = view.nodes.map((n) => {
    const a = abs.get(n.id)!;
    const p = n.parent ? abs.get(n.parent)! : null;
    const { x, y } = at(a.x, a.y);
    const origin = p ? at(p.x, p.y) : { x: 0, y: 0 };
    const change: BoundsChange = { id: n.id, x: x - origin.x, y: y - origin.y };
    // Only containers change size; an object keeps Archi's default size (-1) otherwise.
    if (holds.has(n.id)) Object.assign(change, { width: Math.round(a.width), height: Math.round(a.height) });
    return change;
  });

  if (view.router === 2) return { type: 'applyLayout', view: view.id, bounds, routes: [] };
  const edges = new Map((laid.edges ?? []).map((e) => [e.id, e]));
  const routes: BendpointsOverride[] = [];
  for (const c of view.connections) {
    const e = edges.get(c.id);
    if (e) {
      const points = (e.sections?.[0]?.bendPoints ?? []).map((p) => at(p.x, p.y));
      // An edge given to ELK reversed comes back reversed.
      if (e.sources[0] !== c.source) points.reverse();
      routes.push({ id: c.id, points });
    } else if (c.bendpoints.length && !c.hidden && c.source !== c.target) {
      routes.push({ id: c.id, points: [] });
    }
  }
  return { type: 'applyLayout', view: view.id, bounds, routes };
}

/** ELK in its worker (about 1.5 MB), started on the first layout. */
let elk: Elk | null = null;

/** Lays out a view: the command to apply. Aborting `signal` stops ELK (its worker is dropped)
 *  and rejects. */
export async function layoutView(view: ViewData, mm: Metamodel, signal: AbortSignal): Promise<Command> {
  const running = (elk ??= new ELK({ workerUrl }));
  const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => {
    running.terminateWorker();
    elk = null;
    reject(signal.reason);
  }, { once: true }));
  const laid = await Promise.race([running.layout(elkGraph(view, mm)), aborted]);
  return layoutCommand(view, laid);
}
