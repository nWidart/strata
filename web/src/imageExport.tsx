// Pictures of views (PLAN.md §11, E1). A view is drawn offscreen by the canvas's own components
// (viewGraph.ts, diagramNodes.tsx, diagramEdges.tsx, styles.css) inside the chosen colours, and
// the drawn DOM is read back as a standalone SVG (domToSvg.ts), so the export cannot draw the
// notation differently from the canvas. A PNG is that SVG drawn on a canvas.
import { ReactFlow } from '@xyflow/react';
import { createRoot } from 'react-dom/client';
import { nodeTypes } from './diagramNodes';
import { edgeTypes } from './diagramEdges';
import { domToSvg, type Box } from './domToSvg';
import type { OpenModel } from './core';
import type { ViewData } from './model';
import { MarkerDefs } from './relationships';
import type { Theme } from './theme';
import { viewGraph } from './viewGraph';
import { WorkspaceContext, type Workspace } from './workspaceState';

export type Colours = 'paper' | 'theme';

export interface DrawOptions {
  /** Paper (the light canvas with the model's exact colours) or the app's theme. */
  colours: Colours;
  theme: Theme;
  /** Space around the drawing, in px. */
  margin: number;
  transparent: boolean;
  /** Draw only these objects (and what they hold) and the connections between them. */
  only?: readonly string[];
}

export interface Drawing {
  /** The SVG file, its text in the app's font by name (`embedFonts` puts the font inside). */
  svg: string;
  /** The drawing's size at 100 %. */
  width: number;
  height: number;
}

export const viewName = (v: ViewData) => v.name || 'Unnamed view';

/** The objects `ids` (with everything inside them) and the connections between what is kept.
 *  Objects whose parent is left out move to the top level at their absolute place. */
function viewSubset(view: ViewData, ids: readonly string[]): ViewData {
  const chosen = new Set(ids);
  const kept = new Set<string>();
  for (const n of view.nodes) if (chosen.has(n.id) || (n.parent && kept.has(n.parent))) kept.add(n.id);
  const nodes = view.nodes.filter((n) => kept.has(n.id)).map((n) =>
    n.parent && !kept.has(n.parent) ? { ...n, parent: null, bounds: { ...n.absolute } } : n);
  const connections = [];
  for (const c of view.connections) {
    // Connections come after those they end on, so one pass sees them first.
    if (kept.has(c.source) && kept.has(c.target)) {
      connections.push(c);
      kept.add(c.id);
    }
  }
  return { ...view, nodes, connections };
}

/** What the view draws: its objects and connection routes. Null when it draws nothing. */
export function drawnBounds(view: ViewData): Box | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const n of view.nodes) {
    add(n.absolute.x, n.absolute.y);
    add(n.absolute.x + n.absolute.width, n.absolute.y + n.absolute.height);
  }
  for (const c of view.connections) if (!c.hidden) for (const p of c.points) add(p.x, p.y);
  return x0 === Infinity ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Waits until `ready()` or `ms` pass (xyflow draws edges once it has measured the nodes). */
async function until(ready: () => boolean, ms: number) {
  const end = performance.now() + ms;
  while (!ready()) {
    if (performance.now() > end) throw new Error('The view did not finish drawing.');
    await new Promise((r) => setTimeout(r, 4));
  }
}

const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result as string);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

let fontFaces: Promise<string> | null = null;

/** The app's text font as `@font-face` rules with the files inlined (all its subsets, so any
 *  label's characters draw in it). */
function embeddedFonts(): Promise<string> {
  fontFaces ??= (async () => {
    const rules: CSSFontFaceRule[] = [];
    for (const sheet of document.styleSheets) {
      let list: CSSRuleList;
      try {
        list = sheet.cssRules;
      } catch {
        continue; // another origin's sheet
      }
      for (const r of list) if (r instanceof CSSFontFaceRule && /Inter Variable/.test(r.style.getPropertyValue('font-family'))) rules.push(r);
    }
    const out = await Promise.all(rules.map(async (r) => {
      const src = r.style.getPropertyValue('src');
      const m = /url\(["']?([^"')]+)["']?\)/.exec(src);
      if (!m) return '';
      const url = new URL(m[1], r.parentStyleSheet?.href ?? document.baseURI).href;
      const data = await dataUrl(await (await fetch(url)).blob());
      return r.cssText.replace(src, `url(${data}) format("woff2")`);
    }));
    return out.join('\n');
  })();
  fontFaces.catch(() => { fontFaces = null; });
  return fontFaces;
}

/** The SVG with the app's font inside it: for files that must look the same without Inter
 *  installed, and for drawing as an image (which sees no page fonts). */
export async function embedFonts(svg: string): Promise<string> {
  const faces = await embeddedFonts();
  return svg.replace('<defs>', `<defs><style>${faces}</style>`);
}

/** Draws `view` (or the objects `options.only`) as a standalone SVG. */
export async function drawView(ws: Workspace, view: ViewData, options: DrawOptions): Promise<Drawing> {
  const shown = options.only ? viewSubset(view, options.only) : view;
  const drawn = drawnBounds(shown);
  if (!drawn) throw new Error(`“${viewName(view)}” is empty: there is nothing to export.`);
  const m = Math.max(0, options.margin);
  const box: Box = { x: drawn.x - m, y: drawn.y - m, width: drawn.width + 2 * m, height: drawn.height + 2 * m };
  const graph = viewGraph(shown, ws.mm);
  const paper = options.colours === 'paper';
  const host = document.createElement('div');
  // Light theme is Paper already; in dark theme Paper is the light tokens in a `.paper` scope.
  // Not `.canvas-surface`: styles.css draws objects and connections the same in `.image-export`.
  host.className = `image-export${paper && options.theme === 'dark' ? ' paper' : ''}`;
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-${Math.ceil(box.width) + 10000}px;top:0;width:${Math.ceil(box.width)}px;height:${Math.ceil(box.height)}px;pointer-events:none;contain:layout;`;
  document.body.append(host);
  const root = createRoot(host);
  try {
    root.render(
      <WorkspaceContext value={ws}>
        <MarkerDefs />
        <ReactFlow
          nodes={graph.nodes}
          edges={graph.edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          defaultViewport={{ x: -box.x, y: -box.y, zoom: 1 }}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          panOnDrag={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          disableKeyboardA11y
          colorMode={paper ? 'light' : options.theme}
          proOptions={{ hideAttribution: true }}
        />
      </WorkspaceContext>,
    );
    const viewport = () => host.querySelector('.react-flow__viewport');
    await until(() => {
      const v = viewport();
      return !!v && v.querySelectorAll('.react-flow__node').length === graph.nodes.length
        && v.querySelectorAll('.react-flow__edge').length === graph.edges.length;
    }, 10_000);
    await document.fonts.ready;
    const imgs = [...host.querySelectorAll('img')];
    await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
    // Each picture once, however many objects show it.
    const sources = [...new Set(imgs.map((i) => i.currentSrc || i.src).filter(Boolean))];
    const images = new Map(await Promise.all(sources.map(async (src) => [src, await dataUrl(await (await fetch(src)).blob())] as const)));
    const background = options.transparent ? null : paper || options.theme === 'light' ? '#ffffff' : getComputedStyle(host).getPropertyValue('--bg-canvas');
    const svg = domToSvg(viewport()!, host.querySelector('.am-marker-defs'), { box, background, images });
    return { svg, width: box.width, height: box.height };
  } finally {
    root.unmount();
    host.remove();
  }
}

/** The largest canvas Chromium and WebKit draw: 16,384 px a side and that squared in area. */
const MAX_SIDE = 16_384;
const MAX_PIXELS = MAX_SIDE * MAX_SIDE;

/** The PNG size of a drawing at `scale`. */
export const pngSize = (d: { width: number; height: number }, scale: number) => ({
  width: Math.max(1, Math.round(d.width * scale)),
  height: Math.max(1, Math.round(d.height * scale)),
});

/** Why a drawing cannot be a PNG at `scale` (too large for a canvas), or null. */
export function pngLimit(d: { width: number; height: number }, scale: number): string | null {
  const { width, height } = pngSize(d, scale);
  return width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS
    ? `At ${Math.round(scale * 100)} % the picture would be ${width} × ${height} px, more than can be drawn. Choose a smaller scale.`
    : null;
}

/** Draws an SVG as a PNG at `scale`, in the app's font. */
export async function svgToPng(d: Drawing, scale: number): Promise<Blob> {
  const limit = pngLimit(d, scale);
  if (limit) throw new Error(limit);
  const { width, height } = pngSize(d, scale);
  const url = URL.createObjectURL(new Blob([await embedFonts(d.svg)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The picture could not be drawn.');
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be drawn.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The model's ArchiMate views, in the model tree's order. */
export function archimateViews(model: OpenModel): ViewData[] {
  const out: ViewData[] = [];
  const walk = (folder: string | null) => {
    for (const item of model.folderChildren(folder) ?? []) {
      if (item.kind === 'folder') walk(item.id);
      else if (item.kind === 'view') {
        const v = model.view(item.id);
        if (v?.kind === 'archimate') out.push(v);
      }
    }
  };
  walk(null);
  return out;
}
