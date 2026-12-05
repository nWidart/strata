// Turns a drawn view (the canvas's own DOM, rendered offscreen by imageExport.tsx) into a
// standalone SVG: the browser has already laid out every object, label and connection with the
// app's components and styles.css, so this reads the result back instead of drawing the notation
// a second time. Boxes become paths from their computed backgrounds, borders, radii and
// clip-paths; inline SVG (glyphs, alternate figures, connections and markers) is copied with its
// computed paint; text becomes one `<text>` per line, broken where the browser broke it. Only the
// CSS the notation uses is read (solid and linear-gradient backgrounds, borders, border radii,
// polygon clip-paths, overflow, opacity and ::before/::after boxes); anything else is not drawn,
// which the export screenshot tests would show.

/** A box in view coordinates. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const n = (v: number) => String(Math.round(v * 100) / 100);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// ---- Colours -------------------------------------------------------------------------------

/** A colour as SVG 1.1 readers take it (Inkscape, PowerPoint): `#rrggbb` and an opacity. */
interface Rgba {
  hex: string;
  alpha: number;
}

const colours = new Map<string, Rgba | null>();
let probe: CanvasRenderingContext2D | null = null;

const hex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

/** Linear sRGB to gamma-encoded, 0–1. */
const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

function oklabToRgb(l: number, a: number, b: number): [number, number, number] {
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ].map((v) => encode(v) * 255) as [number, number, number];
}

/** Parses a computed colour: Chrome and WebKit give `rgb()`, `color(srgb …)` or `oklab()` for
 *  `color-mix`; anything else is asked of a canvas. Null for transparent. */
export function parseColour(css: string): Rgba | null {
  const cached = colours.get(css);
  if (cached !== undefined) return cached;
  let out: Rgba | null = null;
  const nums = (s: string) => s.split(/[\s,/]+/).filter(Boolean).map((p) => (p.endsWith('%') ? Number.parseFloat(p) / 100 : Number.parseFloat(p)));
  const m = /^(rgba?|color|oklab|oklch)\((.*)\)$/i.exec(css.trim());
  if (css === 'transparent' || css === 'none') out = null;
  else if (m) {
    const fn = m[1].toLowerCase();
    let body = m[2];
    let alpha = 1;
    if (fn === 'color') {
      const [space, ...rest] = body.trim().split(/\s+/);
      body = rest.join(' ');
      if (space !== 'srgb') out = viaCanvas(css);
    }
    const slash = body.split('/');
    let parts = nums(slash[0]);
    if (slash.length > 1) alpha = nums(slash[1])[0];
    else if (fn === 'rgba' || (fn === 'rgb' && parts.length === 4)) { alpha = parts[3]; parts = parts.slice(0, 3); }
    if (Number.isNaN(alpha)) alpha = 1;
    if (fn === 'rgb' || fn === 'rgba') out = { hex: hex(parts[0], parts[1], parts[2]), alpha };
    else if (fn === 'color' && !out) out = { hex: hex(parts[0] * 255, parts[1] * 255, parts[2] * 255), alpha };
    else if (fn === 'oklab') out = { hex: hex(...oklabToRgb(parts[0], parts[1], parts[2])), alpha };
    else if (fn === 'oklch') {
      const h = (parts[2] * Math.PI) / 180;
      out = { hex: hex(...oklabToRgb(parts[0], parts[1] * Math.cos(h), parts[1] * Math.sin(h))), alpha };
    }
  } else out = viaCanvas(css);
  if (out && out.alpha <= 0) out = null;
  colours.set(css, out);
  return out;
}

function viaCanvas(css: string): Rgba | null {
  probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!probe) return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = css;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return a ? { hex: hex(r, g, b), alpha: a / 255 } : null;
}

/** `fill="…" fill-opacity="…"` (or stroke, stop) for a computed colour; `none` when transparent. */
function paint(attr: 'fill' | 'stroke' | 'stop-color', css: string, opacity = 1): string {
  const c = parseColour(css);
  if (!c) return attr === 'stop-color' ? ' stop-color="#000000" stop-opacity="0"' : ` ${attr}="none"`;
  const a = c.alpha * opacity;
  const op = attr === 'stop-color' ? 'stop-opacity' : `${attr}-opacity`;
  return ` ${attr}="${c.hex}"${a < 1 ? ` ${op}="${n(a)}"` : ''}`;
}

// ---- Geometry ------------------------------------------------------------------------------

/** Evaluates a computed length: `12px`, `50%`, `calc(100% - 10px)` against `of`. */
function length(s: string, of: number): number {
  s = s.trim();
  if (s.startsWith('calc(')) {
    const expr = s.slice(5, -1);
    let total = 0;
    for (const m of expr.matchAll(/([+-]?)\s*([\d.]+)(px|%)/g)) {
      const v = Number.parseFloat(m[2]) * (m[3] === '%' ? of / 100 : 1);
      total += m[1] === '-' ? -v : v;
    }
    return total;
  }
  if (s.endsWith('%')) return (Number.parseFloat(s) / 100) * of;
  return Number.parseFloat(s) || 0;
}

/** Splits at top-level commas (not inside parentheses). */
function splitTop(s: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth === 0 && (sep === ' ' ? /\s/.test(c) : c === sep)) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out.map((p) => p.trim()).filter(Boolean);
}

type Radii = [number, number, number, number];

/** A rectangle with corner radii (top left, top right, bottom right, bottom left), as a path. */
function roundedRect(b: Box, r: Radii): string {
  const { x, y, width: w, height: h } = b;
  if (w <= 0 || h <= 0) return '';
  const k = Math.min(1, w / Math.max(r[0] + r[1], r[3] + r[2], 1e-9), h / Math.max(r[0] + r[3], r[1] + r[2], 1e-9));
  const [a, bb, c, d] = r.map((v) => Math.max(0, v * k));
  if (!a && !bb && !c && !d) return `M${n(x)},${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;
  return `M${n(x + a)},${n(y)}H${n(x + w - bb)}${bb ? `A${n(bb)},${n(bb)} 0 0 1 ${n(x + w)},${n(y + bb)}` : ''}`
    + `V${n(y + h - c)}${c ? `A${n(c)},${n(c)} 0 0 1 ${n(x + w - c)},${n(y + h)}` : ''}`
    + `H${n(x + d)}${d ? `A${n(d)},${n(d)} 0 0 1 ${n(x)},${n(y + h - d)}` : ''}`
    + `V${n(y + a)}${a ? `A${n(a)},${n(a)} 0 0 1 ${n(x + a)},${n(y)}` : ''}Z`;
}

/** The sides present (top, right, bottom, left) of a rounded rectangle's outline as one path;
 *  a corner's arc is drawn only when both its sides are. */
function outline(b: Box, r: Radii, sides: [boolean, boolean, boolean, boolean]): string {
  if (sides.every(Boolean)) return roundedRect(b, r);
  const { x, y, width: w, height: h } = b;
  const [a, bb, c, d] = r;
  const pts: [number, number][] = [
    [x + a, y], [x + w - bb, y], [x + w, y + bb], [x + w, y + h - c], [x + w - c, y + h], [x + d, y + h], [x, y + h - d], [x, y + a],
  ];
  const radius = [bb, c, d, a];
  let path = '';
  for (let s = 0; s < 4; s++) {
    if (!sides[s]) continue;
    const [p, q] = [pts[s * 2], pts[s * 2 + 1]];
    path += `M${n(p[0])},${n(p[1])}L${n(q[0])},${n(q[1])}`;
    const next = (s + 1) % 4;
    if (sides[next] && radius[s]) {
      const e = pts[next * 2];
      path += `A${n(radius[s])},${n(radius[s])} 0 0 1 ${n(e[0])},${n(e[1])}`;
    }
  }
  return path;
}

function radii(cs: CSSStyleDeclaration, b: Box): Radii {
  const r = (v: string) => length(v.split(' ')[0], b.width);
  return [r(cs.borderTopLeftRadius), r(cs.borderTopRightRadius), r(cs.borderBottomRightRadius), r(cs.borderBottomLeftRadius)];
}

/** A computed `polygon(…)` clip-path as points in view coordinates, relative to box `b`. */
function polygon(clip: string, b: Box): string | null {
  const m = /^polygon\((.*)\)$/.exec(clip.trim());
  if (!m) return null;
  return splitTop(m[1]).map((pt) => {
    const [px, py] = splitTop(pt, ' ');
    return `${n(b.x + length(px, b.width))},${n(b.y + length(py, b.height))}`;
  }).join(' ');
}

// ---- Gradients -----------------------------------------------------------------------------

/** A CSS `linear-gradient(…)` as an SVG linearGradient over box `b`, or null if not one. */
function linearGradient(css: string, b: Box, id: string): string | null {
  const m = /^linear-gradient\((.*)\)$/.exec(css.trim());
  if (!m) return null;
  const args = splitTop(m[1]);
  let angle = 180;
  const first = args[0];
  if (/^to\s/.test(first) || /deg$|turn$|rad$/.test(first)) {
    args.shift();
    if (first.endsWith('deg')) angle = Number.parseFloat(first);
    else if (first.endsWith('turn')) angle = Number.parseFloat(first) * 360;
    else if (first.endsWith('rad')) angle = (Number.parseFloat(first) * 180) / Math.PI;
    else {
      const sides = first.slice(3).trim().split(/\s+/);
      const dx = sides.includes('left') ? -1 : sides.includes('right') ? 1 : 0;
      const dy = sides.includes('top') ? -1 : sides.includes('bottom') ? 1 : 0;
      // A corner: perpendicular to the line through the two neighbouring corners.
      const vx = dx && dy ? dx * b.height : dx, vy = dx && dy ? dy * b.width : dy;
      angle = (Math.atan2(vx, -vy) * 180) / Math.PI;
    }
  }
  const rad = (angle * Math.PI) / 180;
  const dir = [Math.sin(rad), -Math.cos(rad)];
  const len = Math.abs(b.width * dir[0]) + Math.abs(b.height * dir[1]);
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  const start = [cx - (dir[0] * len) / 2, cy - (dir[1] * len) / 2];
  // Stops: a colour and up to two positions each; missing positions are spread evenly.
  const stops: { colour: string; at: number | null }[] = [];
  for (const arg of args) {
    const parts = splitTop(arg, ' ');
    const positions = parts.filter((p) => /^(calc\(|[-\d.])/.test(p));
    const colour = parts.filter((p) => !positions.includes(p)).join(' ');
    if (!positions.length) stops.push({ colour, at: null });
    for (const p of positions) stops.push({ colour, at: length(p, len) });
  }
  if (!stops.length) return null;
  if (stops[0].at === null) stops[0].at = 0;
  if (stops.at(-1)!.at === null) stops.at(-1)!.at = len;
  for (let i = 1; i < stops.length; i++) {
    if (stops[i].at !== null) continue;
    let j = i;
    while (stops[j].at === null) j++;
    const from = stops[i - 1].at!, to = stops[j].at!;
    for (let k = i; k < j; k++) stops[k].at = from + ((to - from) * (k - i + 1)) / (j - i + 1);
  }
  let last = -Infinity;
  for (const s of stops) last = s.at = Math.max(last, s.at!);
  const lo = Math.min(0, stops[0].at!), hi = Math.max(len, last);
  const span = hi - lo || 1;
  const p1 = [start[0] + dir[0] * lo, start[1] + dir[1] * lo];
  const p2 = [start[0] + dir[0] * hi, start[1] + dir[1] * hi];
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(p1[0])}" y1="${n(p1[1])}" x2="${n(p2[0])}" y2="${n(p2[1])}">`
    + stops.map((s) => `<stop offset="${n((s.at! - lo) / span)}"${paint('stop-color', s.colour)}/>`).join('')
    + '</linearGradient>';
}

// ---- The writer ----------------------------------------------------------------------------

export interface SvgOptions {
  /** The view's area to draw, in view coordinates (the viewBox). */
  box: Box;
  /** A colour under everything; transparent when null. */
  background: string | null;
  /** Data URLs of the images on the page, by their `src`. */
  images: Map<string, string>;
}

/** Elements the canvas shows for editing only. */
/** The app's font by name, then Inter as installed (the static family), for files read
 *  without the app. */
const withInter = (family: string) => family.replace(/"Inter Variable"/, '"Inter Variable", Inter');

const SKIP = '.react-flow__handle, .react-flow__edge-interaction, .am-marker-defs';

const PRESENTATION = [
  'fill-rule', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'vector-effect',
] as const;
/** Values every SVG reader assumes: not written. */
const INITIAL: Record<string, string> = {
  'fill-rule': 'nonzero', 'stroke-width': '1', 'stroke-dashoffset': '0', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter',
  'stroke-miterlimit': '4', 'font-style': 'normal', 'font-weight': '400', 'text-anchor': 'start', 'vector-effect': 'none',
};
const SVG_SKIP_ATTRS = /^(class|style|id|role|tabindex|focusable|aria-.*|data-.*|on.*|marker-start|marker-end|marker-mid|clip-path|mask|filter|fill|stroke|opacity|fill-opacity|stroke-opacity|stop-color|stop-opacity|dominant-baseline|font-.*|text-anchor|stroke-.*|visibility)$/;

/** An element's children in paint order: positioned children with a z-index above the rest
 *  (in the order of their z-index), as the browser stacks them; otherwise document order. */
function stacked(el: Element): ChildNode[] {
  const z = (n: ChildNode) => {
    if (!(n instanceof Element)) return 0;
    const v = Number.parseInt(getComputedStyle(n).zIndex, 10);
    return Number.isNaN(v) ? 0 : v;
  };
  const children = [...el.childNodes];
  const order = children.map((n, i) => ({ n, i, z: z(n) }));
  if (order.every((o) => o.z === 0)) return children;
  return order.sort((a, b) => a.z - b.z || a.i - b.i).map((o) => o.n);
}

/** A label clamped to the lines that fit (`-webkit-box` with overflow hidden): what is below
 *  `bottom` is cut. */
interface Clamp {
  bottom: number;
  right: number;
  cut: boolean;
  /** The last line written: where it is in the output, to end it in an ellipsis. */
  last: { index: number; font: string; text: string; left: number } | null;
}

class Writer {
  defs: string[] = [];
  private clamped: Clamp | null = null;
  out: string[] = [];
  private seq = 0;
  /** SVG ids seen in the page, renamed to ids unique in the file. */
  private ids = new Map<string, string>();
  private fonts = new Map<string, { ascent: number; descent: number }>();
  private ctx = document.createElement('canvas').getContext('2d')!;
  constructor(private origin: { x: number; y: number }, private images: Map<string, string>) {}

  uid(prefix: string) {
    return `${prefix}${++this.seq}`;
  }

  /** An element's border box in view coordinates. */
  box(el: Element): Box {
    const r = el.getBoundingClientRect();
    return { x: r.left - this.origin.x, y: r.top - this.origin.y, width: r.width, height: r.height };
  }

  /** The font's ascent and descent at a computed `font`, as the browser lays it out. */
  metrics(font: string) {
    let m = this.fonts.get(font);
    if (!m) {
      this.ctx.font = font;
      const t = this.ctx.measureText('Hg');
      m = { ascent: t.fontBoundingBoxAscent, descent: t.fontBoundingBoxDescent };
      this.fonts.set(font, m);
    }
    return m;
  }

  measure(font: string, text: string) {
    this.ctx.font = font;
    return this.ctx.measureText(text).width;
  }

  /** The id an `url(#id)` reference maps to (renamed on first sight). */
  ref(id: string) {
    let to = this.ids.get(id);
    if (!to) {
      to = this.uid('r');
      this.ids.set(id, to);
    }
    return to;
  }

  /** Rewrites `url("#…")` in a computed value to the file's ids. */
  url(value: string): string | null {
    const m = /url\(\s*["']?[^#"')]*#([^"')]+)["']?\s*\)/.exec(value);
    if (!m) return null;
    const id = m[1].replace(/\\(.)/g, '$1');
    return `url(#${this.ref(id)})`;
  }

  clipPath(shape: string): string {
    const id = this.uid('c');
    this.defs.push(`<clipPath id="${id}">${shape}</clipPath>`);
    return id;
  }

  // ---- HTML ----

  html(el: Element) {
    if (el.matches(SKIP)) return;
    if (el instanceof SVGSVGElement) return this.svgRoot(el);
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    if (el instanceof HTMLImageElement) return this.image(el, cs);
    const b = this.box(el);
    const opacity = Number.parseFloat(cs.opacity);
    const hidden = cs.visibility === 'hidden';
    let groups = 0;
    const open = (attrs: string) => { this.out.push(`<g${attrs}>`); groups++; };
    if (opacity < 1) open(` opacity="${n(opacity)}"`);
    const clip = polygon(cs.clipPath, b);
    if (clip) open(` clip-path="url(#${this.clipPath(`<polygon points="${clip}"/>`)})"`);
    if (!hidden) this.boxPaint(cs, b);
    this.pseudo(el, cs, b, '::before');
    // Overflow clips the children (not the box itself) to the padding box.
    if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
      const inner = this.paddingBox(cs, b);
      open(` clip-path="url(#${this.clipPath(`<path d="${roundedRect(inner, this.innerRadii(cs, b))}"/>`)})"`);
    }
    const clamp = cs.display === '-webkit-box' && cs.overflowY !== 'visible' ? this.clamp(el as HTMLElement) : null;
    const outer = this.clamped;
    if (clamp) this.clamped = clamp;
    for (const child of stacked(el)) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (!hidden) this.text(child as Text, el);
      } else if (child instanceof Element) this.html(child);
    }
    if (clamp) {
      this.ellipsis(clamp);
      this.clamped = outer;
    }
    this.pseudo(el, cs, b, '::after');
    while (groups--) this.out.push('</g>');
  }

  private paddingBox(cs: CSSStyleDeclaration, b: Box): Box {
    const t = Number.parseFloat(cs.borderTopWidth), r = Number.parseFloat(cs.borderRightWidth);
    const bt = Number.parseFloat(cs.borderBottomWidth), l = Number.parseFloat(cs.borderLeftWidth);
    return { x: b.x + l, y: b.y + t, width: b.width - l - r, height: b.height - t - bt };
  }

  private innerRadii(cs: CSSStyleDeclaration, b: Box): Radii {
    const w = Number.parseFloat(cs.borderTopWidth) || 0;
    return radii(cs, b).map((r) => Math.max(0, r - w)) as Radii;
  }

  /** A pseudo-element's box: absolutely positioned in its element's padding box. */
  private pseudo(el: Element, host: CSSStyleDeclaration, b: Box, which: '::before' | '::after') {
    const cs = getComputedStyle(el, which);
    if (cs.content === 'none' || cs.content === 'normal' || cs.display === 'none') return;
    const pad = this.paddingBox(host, b);
    const w = length(cs.width, pad.width), h = length(cs.height, pad.height);
    const left = cs.left !== 'auto' ? length(cs.left, pad.width) : pad.width - w - length(cs.right, pad.width);
    const top = cs.top !== 'auto' ? length(cs.top, pad.height) : pad.height - h - length(cs.bottom, pad.height);
    const pb: Box = { x: pad.x + left, y: pad.y + top, width: w, height: h };
    const clip = polygon(cs.clipPath, pb);
    if (clip) this.out.push(`<g clip-path="url(#${this.clipPath(`<polygon points="${clip}"/>`)})">`);
    this.boxPaint(cs, pb);
    if (clip) this.out.push('</g>');
  }

  /** Background colour, linear gradients and borders of a box. */
  private boxPaint(cs: CSSStyleDeclaration, b: Box) {
    if (b.width <= 0 || b.height <= 0) return;
    const r = radii(cs, b);
    const shape = roundedRect(b, r);
    const bg = parseColour(cs.backgroundColor);
    if (bg) this.out.push(`<path d="${shape}"${paint('fill', cs.backgroundColor)}/>`);
    if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      const pad = this.paddingBox(cs, b);
      for (const layer of splitTop(cs.backgroundImage).reverse()) {
        const id = this.uid('g');
        const g = linearGradient(layer, pad, id);
        if (!g) continue;
        this.defs.push(g);
        this.out.push(`<path d="${shape}" fill="url(#${id})"/>`);
      }
    }
    this.border(cs, b, r);
  }

  /** Borders, grouped by width, style and colour; each group's sides as one stroked outline. */
  private border(cs: CSSStyleDeclaration, b: Box, r: Radii) {
    const sides = (['Top', 'Right', 'Bottom', 'Left'] as const).map((s) => ({
      width: Number.parseFloat(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) || 0,
      style: cs.getPropertyValue(`border-${s.toLowerCase()}-style`),
      colour: cs.getPropertyValue(`border-${s.toLowerCase()}-color`),
    }));
    const done = new Set<number>();
    for (let i = 0; i < 4; i++) {
      const s = sides[i];
      if (done.has(i) || !s.width || s.style === 'none' || s.style === 'hidden' || !parseColour(s.colour)) continue;
      const present = sides.map((o, j) => !done.has(j) && o.width === s.width && o.style === s.style && o.colour === s.colour) as [boolean, boolean, boolean, boolean];
      present.forEach((p, j) => p && done.add(j));
      const w = s.width;
      const inset: Box = { x: b.x + w / 2, y: b.y + w / 2, width: b.width - w, height: b.height - w };
      const d = outline(inset, r.map((v) => Math.max(0, v - w / 2)) as Radii, present);
      const dash = s.style === 'dashed' ? ` stroke-dasharray="${n(w * 3)} ${n(w * 1.5)}"` : s.style === 'dotted' ? ` stroke-dasharray="0 ${n(w * 2)}" stroke-linecap="round"` : '';
      this.out.push(`<path d="${d}" fill="none"${paint('stroke', s.colour)} stroke-width="${n(w)}"${dash}/>`);
    }
  }

  private image(el: HTMLImageElement, cs: CSSStyleDeclaration) {
    const href = this.images.get(el.currentSrc || el.src);
    if (!href || !el.naturalWidth) return;
    const b = this.box(el);
    const fit = cs.objectFit;
    const clip = this.clipPath(`<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.width)}" height="${n(b.height)}"/>`);
    let x = b.x, y = b.y, w = b.width, h = b.height, ratio = 'none';
    if (fit === 'cover') ratio = 'xMidYMid slice';
    else if (fit === 'contain') ratio = 'xMidYMid meet';
    else if (fit === 'none' || fit === 'scale-down') {
      w = el.naturalWidth;
      h = el.naturalHeight;
      const [px, py] = splitTop(cs.objectPosition, ' ');
      x = b.x + length(px, b.width - w);
      y = b.y + length(py ?? '50%', b.height - h);
    }
    this.out.push(`<image clip-path="url(#${clip})" x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="${ratio}" href="${href}" xlink:href="${href}"/>`);
  }

  // ---- Text ----

  /** A clamped label's area: lines below it are cut, and the last one shown ends in an ellipsis. */
  private clamp(el: HTMLElement): Clamp {
    const b = this.box(el);
    return { bottom: b.y + el.clientHeight, right: b.x + b.width, cut: false, last: null };
  }

  private ellipsis(lines: Clamp) {
    const last = lines.last;
    if (!lines.cut || !last) return;
    // The browser ends the last line shown in "…", taking off what no longer fits.
    const text = this.fit(last.font, last.text, lines.right - last.left);
    this.out[last.index] = this.out[last.index].replace(/>[^<]*<\/text>$/, `>${esc(text)}</text>`);
  }

  /** `text` ending in "…", shortened until it fits in `room`, as the browser cuts it. */
  private fit(font: string, text: string, room: number) {
    let t = text.trimEnd();
    while (t && this.measure(font, `${t}…`) > room) t = t.slice(0, -1).trimEnd();
    return `${t}…`;
  }

  /** A text node as one `<text>` per line, where the browser broke it. */
  private text(t: Text, parent: Element) {
    const clampTo = this.clamped;
    const value = t.data;
    if (!value.trim()) return;
    const cs = getComputedStyle(parent);
    const fill = parseColour(cs.color);
    if (!fill) return;
    const range = document.createRange();
    type Line = { top: number; bottom: number; left: number; right: number; text: string };
    const lines: Line[] = [];
    let line: Line | null = null;
    for (let i = 0; i < value.length; i++) {
      range.setStart(t, i);
      range.setEnd(t, i + 1);
      const rects = range.getClientRects();
      // Collapsed white space has no box.
      if (!rects.length || (rects[0].width === 0 && /\s/.test(value[i]))) continue;
      const r = rects[0];
      const top = r.top - this.origin.y;
      if (!line || top >= line.bottom - 1) {
        line = { top, bottom: top + r.height, left: Infinity, right: -Infinity, text: '' };
        lines.push(line);
      }
      line.text += value[i] === '\n' ? '' : value[i];
      if (!/\s/.test(value[i])) {
        line.left = Math.min(line.left, r.left - this.origin.x);
        line.right = Math.max(line.right, r.right - this.origin.x);
      }
    }
    // Text overflowing a box that cuts it with an ellipsis (a group's tab).
    const box = parent instanceof HTMLElement ? parent : null;
    const ellipsis = box && cs.textOverflow === 'ellipsis' && box.scrollWidth > box.clientWidth + 0.5
      ? this.box(box).x + box.clientWidth - Number.parseFloat(cs.paddingRight) : null;
    const align = cs.textAlign;
    const { ascent } = this.metrics(cs.font);
    const family = withInter(cs.fontFamily);
    const weight = cs.fontWeight !== '400' ? ` font-weight="${cs.fontWeight}"` : '';
    const style = cs.fontStyle !== 'normal' ? ` font-style="${cs.fontStyle}"` : '';
    const decoration = cs.textDecorationLine !== 'none' ? ` text-decoration="${cs.textDecorationLine}"` : '';
    const attrs = ` font-family="${esc(family)}" font-size="${n(Number.parseFloat(cs.fontSize))}"${weight}${style}${decoration}${paint('fill', cs.color)}`;
    for (const l of lines) {
      let text = l.text.replace(/\s+$/, '').replace(/^\s+/, '');
      if (!text) continue;
      if (clampTo && l.top >= clampTo.bottom - 0.5) {
        clampTo.cut = true;
        continue;
      }
      let anchor = 'start', x = l.left;
      if (ellipsis !== null && l.right > ellipsis) {
        text = this.fit(cs.font, text, ellipsis - l.left);
      } else if (align === 'center') {
        anchor = 'middle';
        x = (l.left + l.right) / 2;
      } else if (align === 'right' || align === 'end') {
        anchor = 'end';
        x = l.right;
      }
      const index = this.out.length;
      this.out.push(`<text x="${n(x)}" y="${n(l.top + ascent)}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${attrs} xml:space="preserve">${esc(text)}</text>`);
      if (clampTo) clampTo.last = { index, font: cs.font, text, left: l.left };
    }
  }

  // ---- SVG ----

  /** An `<svg>` in the page: its content in its own coordinates, placed by its screen matrix. */
  svgRoot(svg: SVGSVGElement) {
    if (svg.matches(SKIP)) return;
    const cs = getComputedStyle(svg);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const m = svg.getScreenCTM();
    if (!m) return;
    const t = `matrix(${n(m.a)} ${n(m.b)} ${n(m.c)} ${n(m.d)} ${n(m.e - this.origin.x)} ${n(m.f - this.origin.y)})`;
    let clip = '';
    if (cs.overflow !== 'visible') {
      const vb = svg.viewBox.baseVal;
      const area = vb && vb.width ? vb : { x: 0, y: 0, width: svg.width.baseVal.value, height: svg.height.baseVal.value };
      clip = ` clip-path="url(#${this.clipPath(`<rect x="${n(area.x)}" y="${n(area.y)}" width="${n(area.width)}" height="${n(area.height)}"/>`)})"`;
    }
    const opacity = Number.parseFloat(cs.opacity);
    this.out.push(`<g transform="${t}"${opacity < 1 ? ` opacity="${n(opacity)}"` : ''}>`);
    if (clip) this.out.push(`<g${clip}>`);
    for (const child of svg.children) this.svgNode(child, this.out);
    if (clip) this.out.push('</g>');
    this.out.push('</g>');
  }

  /** One SVG element and its children, with the computed paint written as attributes. */
  svgNode(el: Element, into: string[]) {
    if (el.matches(SKIP)) return;
    const tag = el.tagName;
    if (tag === 'defs') {
      for (const child of el.children) this.svgNode(child, this.defs);
      return;
    }
    if (tag === 'title' || tag === 'desc' || tag === 'foreignObject') return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    if (cs.visibility === 'hidden' && el.children.length === 0) return;
    let attrs = '';
    if (el.id) attrs += ` id="${this.ref(el.id)}"`;
    for (const a of el.attributes) {
      if (SVG_SKIP_ATTRS.test(a.name)) continue;
      attrs += ` ${a.name}="${esc(a.value)}"`;
    }
    if (tag === 'stop') {
      attrs += paint('stop-color', cs.getPropertyValue('stop-color'), Number.parseFloat(cs.getPropertyValue('stop-opacity')) || 0);
    } else if (tag !== 'linearGradient' && tag !== 'radialGradient' && tag !== 'clipPath' && tag !== 'marker') {
      attrs += this.svgPaint(el, cs);
    }
    const text = tag === 'text' ? this.svgText(el as SVGTextElement, cs) : null;
    if (text) attrs += text.attrs;
    // A halo (stroke painted first) as a stroked copy under the text: not every program reads
    // `paint-order`.
    if (text && cs.paintOrder.startsWith('stroke') && / stroke="#/.test(attrs)) {
      into.push(`<${tag}${attrs.replace(/ fill="[^"]*"( fill-opacity="[^"]*")?/, ' fill="none"')}>${esc(text.content)}</${tag}>`);
      attrs = attrs.replace(/ stroke="[^"]*"( stroke-opacity="[^"]*")?/, '');
    }
    into.push(`<${tag}${attrs}>`);
    if (text) into.push(esc(text.content));
    else for (const child of el.children) this.svgNode(child, into);
    into.push(`</${tag}>`);
  }

  private svgPaint(el: Element, cs: CSSStyleDeclaration): string {
    let attrs = '';
    const opacity = Number.parseFloat(cs.opacity);
    if (opacity < 1) attrs += ` opacity="${n(opacity)}"`;
    for (const which of ['fill', 'stroke'] as const) {
      const v = cs.getPropertyValue(which);
      const url = this.url(v);
      const op = Number.parseFloat(cs.getPropertyValue(`${which}-opacity`));
      if (url) attrs += ` ${which}="${url}"${op < 1 ? ` ${which}-opacity="${n(op)}"` : ''}`;
      else attrs += paint(which, v, Number.isNaN(op) ? 1 : op);
    }
    for (const p of PRESENTATION) {
      const v = cs.getPropertyValue(p);
      if (!v || (v === 'none' && p === 'stroke-dasharray') || INITIAL[p] === v.replace(/px$/, '')) continue;
      if (p.startsWith('font-') || p === 'text-anchor') {
        if (el.tagName !== 'text' && el.tagName !== 'tspan') continue;
      }
      if (p === 'font-family') attrs += ` font-family="${esc(withInter(v))}"`;
      else attrs += ` ${p}="${esc(v.replace(/px\b/g, ''))}"`;
    }
    for (const m of ['marker-start', 'marker-end', 'marker-mid', 'clip-path'] as const) {
      const url = this.url(cs.getPropertyValue(m));
      if (url) attrs += ` ${m}="${url}"`;
    }
    return attrs;
  }

  /** A `<text>` with its baseline written out: `dominant-baseline` is not read by every program. */
  private svgText(el: SVGTextElement, cs: CSSStyleDeclaration) {
    const baseline = cs.dominantBaseline;
    let attrs = '';
    if (baseline && baseline !== 'auto' && baseline !== 'alphabetic') {
      const box = el.getBBox();
      const { ascent } = this.metrics(cs.font);
      const y = Number.parseFloat(el.getAttribute('y') ?? '0');
      attrs = ` dy="${n(box.y + ascent - y)}"`;
    }
    return { attrs, content: el.textContent ?? '' };
  }
}

/** The SVG file for what `viewport` (xyflow's viewport element, at zoom 1) shows inside
 *  `options.box`: its objects, then its connections above them, as the canvas stacks them. */
export function domToSvg(viewport: Element, markers: Element | null, options: SvgOptions): string {
  const r = viewport.getBoundingClientRect();
  const w = new Writer({ x: r.left, y: r.top }, options.images);
  if (markers) for (const m of markers.querySelectorAll('marker')) w.svgNode(m, w.defs);
  for (const node of viewport.querySelectorAll(':scope .react-flow__nodes > .react-flow__node')) w.html(node);
  for (const edges of viewport.querySelectorAll(':scope .react-flow__edges svg')) {
    if (edges.parentElement?.closest('svg')) continue;
    w.svgRoot(edges as SVGSVGElement);
  }
  const { box } = options;
  const bg = options.background ? `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.width)}" height="${n(box.height)}"${paint('fill', options.background)}/>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="${SVG_NS}" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1"`
    + ` width="${n(box.width)}" height="${n(box.height)}" viewBox="${n(box.x)} ${n(box.y)} ${n(box.width)} ${n(box.height)}">\n`
    + `<defs>${w.defs.join('')}</defs>\n${bg}${w.out.join('')}\n</svg>\n`;
}
