// Archi's alternate figures (a diagram object's `type="1"`): the shapes ArchiMate draws without a
// box, such as the stick figure of an actor or the arrow of a process. Each is ported from Archi's
// `com.archimatetool.editor.diagram.figures.elements.*Figure` (and the delegates they use), with
// Java's integer arithmetic kept, so a figure sits and scales where Archi draws it. Coordinates
// are the object's own, from (0, 0) to its width and height; colours come from the same tokens
// as the box form (`.am-figure` in styles.css), so explicit fills, dark theme and Paper apply.
import { Fragment, memo, useId, type CSSProperties, type ReactNode } from 'react';
import type { ElementTypeName } from './model';

/** Archi's `ITextAlignment` and `ITextPosition` values. */
const LEFT = 1, CENTER = 2, RIGHT = 4;
const TOP = 0, MIDDLE = 1, BOTTOM = 2;

/** Where a label goes inside an object drawn as its alternate figure: padding from each side. */
export interface TextPad {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Layout {
  width: number;
  height: number;
  /** `textPosition`: 0 top (the default), 1 middle, 2 bottom. */
  position: number;
  /** `textAlignment`: 1 left, 2 centre (the default), 4 right. */
  align: number;
}

interface R {
  x: number;
  y: number;
  w: number;
  h: number;
}

const idiv = (a: number, b: number) => Math.trunc(a / b);
const n = (v: number) => Math.round(v * 100) / 100;

/** The object's bounds. */
const bounds = (l: Layout): R => ({ x: 0, y: 0, w: l.width, h: l.height });
/** `applyLineWidthOffset` for a 1 px line: one pixel narrower and shorter (none under 5 px). */
const offset = (r: R): R => (r.w < 5 || r.h < 5 ? r : { ...r, w: r.w - 1, h: r.h - 1 });
const shrink = (r: R, d: number): R => ({ x: r.x + d, y: r.y + d, w: r.w - 2 * d, h: r.h - 2 * d });

/** `AbstractTextControlContainerFigure.getFigurePositionFromTextPosition`: the part of `r` a
 *  figure with width/height `ratio` takes, beside or below the text. */
function place(r: R, l: Layout, ratio = 1): R {
  const p = { ...r };
  if (r.h * ratio <= r.w) {
    p.w = Math.trunc(r.h * ratio);
    if (l.align === CENTER) p.x += idiv(r.w - p.w, 2);
    else if (l.align === LEFT) p.x += r.w - p.w;
  } else {
    p.h = Math.trunc(r.w / ratio);
    if (l.position === TOP) p.y += r.h - p.h;
    else if (l.position === MIDDLE) p.y += idiv(r.h - p.h, 2);
  }
  return p;
}

/** An SWT `Path`, as SVG path data. Arcs take SWT's angles: degrees, counter-clockwise from three
 *  o'clock. An arc continues an open subpath with a line, as SWT does; a full circle, or an arc
 *  after `close()`, starts its own. */
class Path {
  d = '';
  private open = false;
  private cx = 0;
  private cy = 0;
  moveTo(x: number, y: number) {
    this.d += `M${n(x)} ${n(y)}`;
    this.open = true;
    this.cx = x;
    this.cy = y;
    return this;
  }
  lineTo(x: number, y: number) {
    if (!this.open) return this.moveTo(x, y);
    this.d += `L${n(x)} ${n(y)}`;
    this.cx = x;
    this.cy = y;
    return this;
  }
  cubicTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    this.d += `C${n(x1)} ${n(y1)} ${n(x2)} ${n(y2)} ${n(x)} ${n(y)}`;
    this.cx = x;
    this.cy = y;
    return this;
  }
  quadTo(x1: number, y1: number, x: number, y: number) {
    this.d += `Q${n(x1)} ${n(y1)} ${n(x)} ${n(y)}`;
    this.cx = x;
    this.cy = y;
    return this;
  }
  addArc(x: number, y: number, w: number, h: number, start: number, extent: number) {
    const rx = w / 2, ry = h / 2, ox = x + rx, oy = y + ry;
    const at = (deg: number) => [ox + rx * Math.cos((deg * Math.PI) / 180), oy - ry * Math.sin((deg * Math.PI) / 180)] as const;
    const [sx, sy] = at(start);
    if (Math.abs(extent) >= 360 || !this.open) this.moveTo(sx, sy);
    else this.lineTo(sx, sy);
    const steps = Math.max(1, Math.ceil(Math.abs(extent) / 90));
    for (let i = 1; i <= steps; i++) {
      const [ex, ey] = at(start + (extent * i) / steps);
      this.d += `A${n(rx)} ${n(ry)} 0 0 ${extent > 0 ? 0 : 1} ${n(ex)} ${n(ey)}`;
      this.cx = ex;
      this.cy = ey;
    }
    return this;
  }
  close() {
    this.d += 'Z';
    this.open = false;
    return this;
  }
  current() {
    return [this.cx, this.cy] as const;
  }
}

/** How a part is painted: `body` fill and outline, `fill` fill only, `line` outline only, `dark`
 *  the darker fill Archi uses for a second face (`shade` without the outline), `ink` filled in
 *  the line colour. */
type Paint = 'body' | 'fill' | 'line' | 'dark' | 'shade' | 'ink';

const path = (paint: Paint, d: string, extra?: { width?: number; cap?: 'round'; dash?: string }) => (
  <path
    className={`fig-${paint}`}
    d={d}
    strokeWidth={extra?.width}
    strokeLinecap={extra?.cap}
    strokeDasharray={extra?.dash}
  />
);
const ellipse = (paint: Paint, x: number, y: number, w: number, h: number) => (
  <ellipse className={`fig-${paint}`} cx={n(x + w / 2)} cy={n(y + h / 2)} rx={n(Math.max(0, w / 2))} ry={n(Math.max(0, h / 2))} />
);
const circle = (paint: Paint, cx: number, cy: number, r: number) => (
  <circle className={`fig-${paint}`} cx={n(cx)} cy={n(cy)} r={n(Math.max(0, r))} />
);
const line = (x1: number, y1: number, x2: number, y2: number, width?: number, cap?: 'round') =>
  path('line', `M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}`, { width, cap });
const polygon = (paint: Paint, pts: number[]) => {
  let d = '';
  for (let i = 0; i < pts.length; i += 2) d += `${i ? 'L' : 'M'}${n(pts[i])} ${n(pts[i + 1])}`;
  return path(paint, `${d}Z`);
};

// ---- The figures -------------------------------------------------------------------------------

/** `BusinessActorFigure`: a stick figure in a 2:3 area. */
function actor(l: Layout): ReactNode[] {
  const r = place(bounds(l), l, 2 / 3);
  const d = Math.min(idiv(r.w, 2), idiv(r.h, 3));
  const cx = r.x + idiv(r.w, 2);
  const cy = r.y + idiv(r.h + 1, 2);
  const neck = cy - idiv(d, 2);
  return [
    ellipse('body', cx - idiv(d, 2), cy - d - idiv(d, 2), d, d),
    line(cx, neck, cx, neck + d, undefined, 'round'),
    line(cx, neck + d, cx - d, neck + d * 2 - 1, undefined, 'round'),
    line(cx, neck + d, cx + d, neck + d * 2 - 1, undefined, 'round'),
    line(cx - d, cy - idiv(d, 4), cx + d, cy - idiv(d, 4), undefined, 'round'),
  ];
}

/** `CylinderFigureDelegate`: a cylinder on its side (Business Role, Stakeholder). */
function cylinder(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const o = idiv(r.w, 4);
  const body = new Path().addArc(r.x, r.y, o, r.h, 90, 180).addArc(r.x + r.w - o, r.y, o, r.h, 270, 180).close();
  const rim = new Path().addArc(r.x + r.w - o, r.y, o, r.h, 90, 180);
  return [path('body', body.d), path('line', rim.d)];
}

/** `CollaborationFigure`: two overlapping circles. */
function collaboration(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l, 1.5);
  let d: number;
  let x1 = r.x;
  if (r.w <= r.h) d = (r.w / 3) * 2;
  else {
    d = Math.min(r.h, (r.w / 3) * 2);
    x1 += r.w / 2 - d * 0.75;
  }
  const x2 = x1 + d / 2;
  const y = r.y + (r.h - d) / 2;
  return [ellipse('fill', x1, y, d, d), ellipse('fill', x2, y, d, d), ellipse('line', x1, y, d, d), ellipse('line', x2, y, d, d)];
}

/** `InterfaceFigure`: a circle. */
function iface(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l);
  return [ellipse('body', r.x, r.y, r.w, r.h)];
}

/** `ProcessFigureDelegate`: an arrow. */
function process(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const x1 = r.x + r.w * 0.7;
  const y1 = r.y + idiv(r.h, 5);
  const y2 = r.y + r.h - idiv(r.h, 5);
  const p = new Path()
    .moveTo(r.x, y1).lineTo(x1, y1).lineTo(x1, r.y + 0.5).lineTo(r.x + r.w, r.y + idiv(r.h, 2))
    .lineTo(x1, r.y + r.h - 0.5).lineTo(x1, y2).lineTo(r.x, y2).close();
  return [path('body', p.d)];
}

/** `FunctionFigure`: a chevron pointing up. */
function fn(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const y1 = r.y + idiv(r.h, 5);
  const y2 = r.y + r.h - idiv(r.h, 5);
  const mid = r.x + idiv(r.w, 2);
  const p = new Path()
    .moveTo(r.x, r.y + r.h).lineTo(r.x, y1).lineTo(mid, r.y).lineTo(r.x + r.w, y1).lineTo(r.x + r.w, r.y + r.h).lineTo(mid, y2).close();
  return [path('body', p.d)];
}

/** `InteractionFigure`: two half discs facing each other. */
function interaction(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l, 1 / 0.86);
  const GAP = 1 - 0.86;
  let d: number;
  let x1 = r.x;
  let x2: number;
  if (r.w <= r.h) {
    d = r.w * 0.86;
    x2 = r.x + r.w;
  } else {
    d = Math.min(r.h, r.w * 0.85);
    x1 = Math.trunc(x1 + ((r.w - d) / 2 - (d * GAP) / 2));
    x2 = Math.trunc(x1 + d + d * GAP);
  }
  const y = r.y + (r.h - d) / 2;
  const p = new Path().addArc(x1, y, d, d, 90, 180).close().addArc(x2 - d, y, d, d, 270, 180).close();
  return [path('body', p.d)];
}

/** `EventFigure`: a notched shape with a rounded front. */
function event(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const indent = Math.min(idiv(r.h, 3), idiv(r.w, 3));
  const cy = r.y + idiv(r.h, 2) - 1;
  const ax = r.x + r.w - indent;
  const p = new Path()
    .moveTo(r.x + 0.5, r.y).lineTo(r.x + indent, cy).lineTo(r.x + 0.5, r.y + r.h).lineTo(ax, r.y + r.h)
    .addArc(ax - indent, r.y, indent * 2, r.h, -90, 180).close();
  return [path('body', p.d)];
}

/** `ServiceFigureDelegate`: a pill, its ends `min(height, width * 8 / 10)` wide. */
function service(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const aw = Math.min(l.height, idiv(l.width * 8, 10));
  return [<rect key="s" className="fig-body" x={r.x} y={r.y} width={r.w} height={r.h} rx={n(aw / 2)} ry={n(l.height / 2)} />];
}

/** `ObjectFigure`: a box with a band at the top (Business Object, Data Object). */
function object(l: Layout, contract = false): ReactNode[] {
  const r = offset(bounds(l));
  const out = [<rect key="o" className="fig-body" x={r.x} y={r.y} width={r.w} height={r.h} />, line(r.x, r.y + 12, r.x + r.w, r.y + 12)];
  if (contract) out.push(line(r.x, r.y + r.h - 12, r.x + r.w, r.y + r.h - 12));
  return out;
}

/** `DeliverableFigure.getFigurePath`: a sheet with a wavy bottom. */
function wavy(r: R, curve: number): string {
  const bottom = r.y + r.h, right = r.x + r.w;
  const curveY = bottom - curve;
  return new Path()
    .moveTo(r.x, r.y).lineTo(r.x, curveY - 1)
    .quadTo(r.x + idiv(r.w, 4), bottom + curve, r.x + idiv(r.w, 2) + 1, curveY)
    .quadTo(right - idiv(r.w, 4), curveY - curve - 1, right, curveY)
    .lineTo(r.x + r.w, r.y).close().d;
}

function deliverable(l: Layout): ReactNode[] {
  return [path('body', wavy(offset(bounds(l)), 8))];
}

function representation(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  return [path('body', wavy(r, 6)), line(r.x, r.y + 12, r.x + r.w, r.y + 12)];
}

/** `ProductFigure`: a box with a tab at the top left. */
function product(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const cx = r.x + idiv(r.w, 2);
  return [
    <rect key="p" className="fig-body" x={r.x} y={r.y} width={r.w} height={r.h} />,
    path('line', new Path().moveTo(r.x, r.y + 12).lineTo(cx, r.y + 12).lineTo(cx, r.y).d),
  ];
}

/** `ApplicationComponentFigure`: the component box with two nubs on the left. */
function component(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const I = 10;
  const outline = new Path()
    .moveTo(r.x + I, r.y + 10).lineTo(r.x + I, r.y).lineTo(r.x + r.w, r.y).lineTo(r.x + r.w, r.y + r.h)
    .lineTo(r.x + I, r.y + r.h).lineTo(r.x + I, r.y + 43).moveTo(r.x + I, r.y + 23).lineTo(r.x + I, r.y + 30);
  return [
    <rect key="c" className="fig-fill" x={r.x + I} y={r.y} width={r.w - I} height={r.h} />,
    path('line', outline.d),
    <rect key="n1" className="fig-dark" x={r.x} y={r.y + 10} width={I * 2} height={13} />,
    <rect key="n2" className="fig-dark" x={r.x} y={r.y + 30} width={I * 2} height={13} />,
  ];
}

/** `BoxFigureDelegate`: a box in three dimensions (Node). */
function box3d(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const E = 14;
  const { x, y, w, h } = r;
  const faces = new Path().moveTo(x, y + E).lineTo(x + E, y).lineTo(x + w, y).lineTo(x + w, y + h - E).lineTo(x + w - E, y + h).lineTo(x, y + h);
  const edges = new Path().moveTo(x, y + E).lineTo(x + w - E, y + E).lineTo(x + w, y).moveTo(x + w - E, y + E).lineTo(x + w - E, y + h);
  return [
    path('dark', faces.d),
    <rect key="f" className="fig-fill" x={x} y={y + E} width={w - E} height={h - E} />,
    path('line', `${faces.d}Z`),
    path('line', edges.d),
  ];
}

/** `DeviceFigure`: a screen on a stand. */
function device(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const hi = idiv(r.h, 5);
  const INDENT = 15;
  const stand = new Path()
    .moveTo(r.x + 1, r.y + r.h).lineTo(r.x + INDENT + 1, r.y + r.h - hi + 1).lineTo(r.x + r.w - INDENT, r.y + r.h - hi + 1)
    .lineTo(r.x + r.w - 1, r.y + r.h).close();
  return [
    <rect key="d" className="fig-body" x={r.x} y={r.y} width={r.w} height={r.h - hi + 1} rx={15} ry={15} />,
    path('dark', stand.d),
  ];
}

/** `SystemSoftwareFigure`: two overlapping discs. */
function systemSoftware(l: Layout): ReactNode[] {
  const r = place(bounds(l), l);
  const d = idiv(r.w, 3) * 2;
  const x1 = r.x + idiv(r.w - d, 4);
  const x2 = x1 + idiv(d, 6);
  const y1 = r.y + idiv(r.h - d, 2);
  const y2 = y1 + idiv(d, 6);
  return [ellipse('body', x2, y1, d, d), ellipse('body', x1, y2, d, d)];
}

/** `EquipmentFigure`: two cogs. */
function equipment(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 2), l);
  const xc = r.x + idiv(r.w, 2);
  const yc = r.y + idiv(r.h, 2);
  const w1 = idiv(Math.min(r.w, r.h) * 2, 3);
  const r1: R = { x: xc - idiv(w1 * 2, 3), y: yc - idiv(w1, 2) + idiv(w1, 4), w: w1, h: w1 };
  const w2 = idiv(Math.min(r.w, r.h), 2);
  const r2: R = { x: xc, y: Math.trunc(yc - w2 * 0.96), w: w2, h: w2 };
  const hole = (c: R) => {
    const s = idiv(c.w, 3);
    const ox = c.x + s;
    const oy = c.y + s;
    return ellipse('line', ox, oy, s, s);
  };
  return [path('fill', cog(r1)), path('fill', cog(r2)), path('line', cog(r1)), path('line', cog(r2)), hole(r1), hole(r2)];
}

/** `EquipmentFigure.getPathShape`: a cog with eight teeth in a square. */
function cog(r: R): string {
  const size = Math.min(r.w, r.h);
  const c = { x: r.x + idiv(size, 2), y: r.y + idiv(size, 2) };
  const rot = (p: { x: number; y: number }, deg: number) => {
    const a = (deg * Math.PI) / 180, dx = p.x - c.x, dy = p.y - c.y;
    return { x: dx * Math.cos(a) - dy * Math.sin(a) + c.x, y: dx * Math.sin(a) + dy * Math.cos(a) + c.y };
  };
  const first = { x: r.x + idiv(size, 2), y: r.y };
  const second = { x: r.x + idiv(size, 2) - size / 5.9, y: r.y + size / 6.5 };
  let a = rot(first, 14);
  let b = rot(rot(second, 22), 23);
  const p = new Path().moveTo(first.x, first.y).lineTo(a.x, a.y).lineTo(b.x, b.y);
  b = rot(b, 22);
  p.lineTo(b.x, b.y);
  for (let i = 0; i < 7; i++) {
    a = rot(a, 31);
    p.lineTo(a.x, a.y);
    a = rot(a, 14);
    p.lineTo(a.x, a.y);
    b = rot(b, 23);
    p.lineTo(b.x, b.y);
    b = rot(b, 22);
    p.lineTo(b.x, b.y);
  }
  return p.close().d;
}

/** `FacilityFigure`: a factory with a saw-tooth roof. */
function facility(l: Layout): ReactNode[] {
  const r = place(offset(bounds(l)), l);
  const size = Math.min(r.w, r.h);
  const xm = idiv(r.w - size, 2), ym = idiv(r.h - size, 2);
  const xt = idiv(size, 4) + idiv(size, 20), yt = idiv(size, 5);
  const x0 = r.x + xm, y0 = r.y + ym, roof = y0 + size / 2;
  const p = new Path()
    .moveTo(x0, y0).lineTo(x0, y0 + size).lineTo(x0 + size, y0 + size).lineTo(x0 + size, roof)
    .lineTo(x0 + size - xt, roof + yt).lineTo(x0 + size - xt, roof).lineTo(x0 + size - 2 * xt, roof + yt)
    .lineTo(x0 + size - 2 * xt, roof).lineTo(x0 + size - 3 * xt, roof + yt).lineTo(x0 + size - 3 * xt, y0).close();
  return [path('body', p.d)];
}

/** `CommunicationNetworkFigure`: four nodes joined in a parallelogram, in the line colour. */
function communicationNetwork(l: Layout): ReactNode[] {
  const r = place(bounds(l), l);
  const size = Math.min(r.w, r.h);
  const blob = Math.trunc(Math.max(10, Math.sqrt(r.w * r.h) / 7));
  const br = blob / 2;
  const lw = idiv(blob, 4);
  const ho = idiv(size, 4), wo = idiv(size, 3);
  const cx = r.x + idiv(r.w, 2), cy = r.y + idiv(r.h, 2);
  const x = cx - wo, y = cy - ho, w = wo * 2, h = ho * 2, indent = w / 5;
  const x1 = x + br, y1 = y + h - br, x2 = x1 + w - indent - blob;
  const links = new Path().moveTo(x1, y1).lineTo(x2, y1).lineTo(x + w - br, y + br).lineTo(x + indent + br, y + br).lineTo(x1, y1);
  return [
    ellipse('ink', x, y + h - blob, blob, blob),
    ellipse('ink', x + w - indent - blob, y + h - blob, blob, blob),
    ellipse('ink', x + indent, y, blob, blob),
    ellipse('ink', x + w - blob, y, blob, blob),
    path('line', links.d, { width: lw }),
  ];
}

/** `DistributionNetworkFigure` (and `PathFigure`, dashed and unfilled): a double-headed arrow. */
function distribution(l: Layout, dashed = false): ReactNode[] {
  const lw = Math.trunc(Math.max(3, Math.sqrt(l.width * l.height) / 24));
  const r = shrink(place(bounds(l), l, 5 / 3), lw);
  const ANGLE = Math.cos((60 * Math.PI) / 180);
  const size = Math.min(r.h, Math.trunc(r.w / (1 + ANGLE) / 2));
  const aw = Math.trunc(size * ANGLE), ah = size;
  const mid = r.y + idiv(r.h, 2);
  const inset = idiv(ah, 5);
  const l1 = { x1: r.x + inset, x2: r.x + r.w - inset, y: mid - inset };
  const l2 = { y: mid + inset };
  const out: ReactNode[] = [];
  if (!dashed) {
    out.push(path('fill', new Path().moveTo(l1.x1, l1.y).lineTo(l1.x2, l1.y).lineTo(r.x + r.w, mid).lineTo(l1.x2, l2.y).lineTo(l1.x1, l2.y).lineTo(r.x, mid).close().d));
  }
  const arrows = new Path()
    .moveTo(r.x + aw, mid - idiv(ah, 2)).lineTo(r.x, mid).lineTo(r.x + aw, mid + idiv(ah, 2))
    .moveTo(r.x + r.w - aw, mid - idiv(ah, 2)).lineTo(r.x + r.w, mid).lineTo(r.x + r.w - aw, mid + idiv(ah, 2));
  out.push(path('line', arrows.d, { width: lw, cap: 'round' }));
  if (dashed) out.push(path('line', `M${r.x} ${mid}L${r.x + r.w} ${mid}`, { width: lw, dash: `${lw * 2} ${lw}` }));
  else {
    out.push(line(l1.x1, l1.y, l1.x2, l1.y, lw, 'round'));
    out.push(line(l1.x1, l2.y, l1.x2, l2.y, lw, 'round'));
  }
  return out;
}

/** `ArtifactFigure`: a page with a folded corner. */
function artifact(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const F = 18, right = r.x + r.w;
  const page = new Path().moveTo(r.x, r.y).lineTo(right - F, r.y).lineTo(right, r.y + F).lineTo(right, r.y + r.h).lineTo(r.x, r.y + r.h).close();
  const fold = new Path().moveTo(right - F, r.y).lineTo(right, r.y + F).lineTo(right - F, r.y + F);
  const crease = new Path().moveTo(right, r.y + F).lineTo(right - F, r.y + F).lineTo(right - F, r.y);
  return [path('fill', page.d), path('shade', fold.d), path('line', page.d), path('line', crease.d)];
}

/** `MaterialFigure`: a hexagon with three inner lines. */
function material(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l, 10 / 9);
  let fw = r.w, fh = r.h;
  if (r.w <= r.h) fh = r.w - idiv(r.w, 10);
  else fw = Math.min(r.h + idiv(r.w, 10), r.w);
  const x = r.x + idiv(r.w - fw, 2), y = r.y + idiv(r.h - fh, 2);
  const hex = new Path()
    .moveTo(x + idiv(fw, 4), y).lineTo(x, y + idiv(fh, 2)).lineTo(x + idiv(fw, 4), y + fh)
    .lineTo(x + idiv(3 * fw, 4), y + fh).lineTo(x + fw, y + idiv(fh, 2)).lineTo(x + idiv(3 * fw, 4), y).close();
  const inner = new Path()
    .moveTo(x + idiv(3 * fw, 8), y + idiv(fh, 10)).lineTo(x + idiv(fw, 6), y + idiv(fh, 2))
    .moveTo(x + idiv(fw, 3), y + fh - idiv(fh, 7)).lineTo(x + fw - idiv(fw, 3), y + fh - idiv(fh, 7))
    .moveTo(x + fw - idiv(3 * fw, 8), y + idiv(fh, 10)).lineTo(x + fw - idiv(fw, 6), y + idiv(fh, 2));
  return [path('body', hex.d), path('line', inner.d)];
}

/** `LocationFigure`: a map pin. */
function location(l: Layout): ReactNode[] {
  const r = place(bounds(l), l);
  const size = Math.min(r.w, r.h);
  const ym = idiv(r.h - size + 1 + 1, 2);
  const xc = r.x + idiv(r.w, 2);
  const d = idiv(size, 4) * 3;
  const p = new Path().addArc(xc - d / 2, r.y + ym, d, d, -35, 250).lineTo(xc, r.y + r.h - ym).close();
  return [path('body', p.d)];
}

/** `ResourceFigure`: a battery. */
function resource(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const nw = idiv(r.w, 12), nh = idiv(r.h, 3);
  const a1 = 5, a2 = 3;
  const R0 = r.x + r.w, B = r.y + r.h, ny = r.y + idiv(r.h - nh, 2);
  const p = new Path()
    .moveTo(r.x + a1, r.y).lineTo(R0 - nw - a1, r.y).cubicTo(R0 - nw - a1, r.y, R0 - nw, r.y, R0 - nw, r.y + a1)
    .lineTo(R0 - nw, ny).lineTo(R0 - a1, ny).cubicTo(R0 - a2, ny, R0, ny, R0, ny + a2)
    .lineTo(R0, ny + nh - a1).cubicTo(R0, ny + nh - a2, R0, ny + nh, R0 - a2, ny + nh)
    .lineTo(R0 - nw, ny + nh).lineTo(R0 - nw, B - a1).cubicTo(R0 - nw, B - a1, R0 - nw, B, R0 - nw - a1, B)
    .lineTo(r.x + a1, B).cubicTo(r.x + a1, B, r.x, B, r.x, B - a1)
    .lineTo(r.x, r.y + a1).cubicTo(r.x, r.y + a1, r.x, r.y, r.x + a1, r.y);
  const top = r.y + idiv(r.h, 5), bottom = r.y + idiv(r.h * 4, 5), gap = idiv(r.w, 6);
  return [
    path('body', p.d),
    line(R0 - nw, ny, R0 - nw, ny + nh),
    line(r.x + gap, top, r.x + gap, bottom),
    line(r.x + gap * 2, top, r.x + gap * 2, bottom),
    line(r.x + gap * 3, top, r.x + gap * 3, bottom),
  ];
}

/** `CapabilityFigure`: a staircase of blocks. */
function capability(l: Layout): ReactNode[] {
  const r = offset(place(bounds(l), l));
  const b = Math.min(r.h / 3, r.w / 3);
  const x = r.x + (r.w - b * 3) / 2, y = r.y + (r.h - b * 3) / 2;
  const stairs = new Path()
    .moveTo(x, y + 3 * b).lineTo(x, y + 2 * b).lineTo(x + b, y + 2 * b).lineTo(x + b, y + b).lineTo(x + 2 * b, y + b)
    .lineTo(x + 2 * b, y).lineTo(x + 3 * b, y).lineTo(x + 3 * b, y + 3 * b).close();
  const inner = new Path()
    .moveTo(x + b, y + 3 * b).lineTo(x + b, y + 2 * b).moveTo(x + 2 * b, y + 3 * b).lineTo(x + 2 * b, y + b)
    .moveTo(x + b, y + 2 * b).lineTo(x + 3 * b, y + 2 * b).moveTo(x + 2 * b, y + b).lineTo(x + 3 * b, y + b);
  return [path('body', stairs.d), path('line', inner.d)];
}

/** `ValueStreamFigure`: a chevron. */
function valueStream(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  const indent = Math.min(idiv(r.h, 2), idiv(r.w, 2));
  const cy = r.y + idiv(r.h, 2), px = r.x + r.w - indent;
  const p = new Path()
    .moveTo(r.x + 0.5, r.y).lineTo(r.x + indent, cy).lineTo(r.x + 0.5, r.y + r.h).lineTo(px, r.y + r.h).lineTo(r.x + r.w, cy).lineTo(px, r.y).close();
  return [path('body', p.d)];
}

/** `AssessmentFigure.getCircleIntersection`: where the line from (x1, y1) through (x2, y2)
 *  leaves the circle, or null. */
function intersection(x1: number, y1: number, x2: number, y2: number, cx: number, cy: number, radius: number) {
  const bax = x2 - x1, bay = y2 - y1, cax = cx - x1, cay = cy - y1;
  const a = bax * bax + bay * bay;
  const pBy2 = (bax * cax + bay * cay) / a;
  const q = (cax * cax + cay * cay - radius * radius) / a;
  const disc = pBy2 * pBy2 - q;
  if (disc < 0) return null;
  const k = -pBy2 + Math.sqrt(disc);
  return { x: x1 - bax * k, y: y1 - bay * k };
}

/** `CourseOfActionFigure`: a target with an arrow coming in from the bottom left. */
function courseOfAction(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l, 1.24);
  const radius = Math.min(Math.round(r.h / 2.5), Math.round(r.w / 3.1));
  const cx = r.x + r.w - radius - idiv(r.w - Math.trunc(radius * 3.1), 2);
  const cy = r.y + radius + idiv(r.h - Math.trunc(radius * 2.5), 2);
  const r2 = Math.round((radius * 2) / 3);
  const r3 = Math.round(radius / 3);
  const out: ReactNode[] = [circle('body', cx, cy, radius), circle('line', cx, cy, r2), circle('ink', cx, cy, r3)];
  const x = Math.round(cx - radius * 2), y = Math.round(cy + radius * 2);
  const hit = intersection(x, y, cx - r3, cy - r3, cx - r3, cy - r3, radius);
  if (hit) {
    const ix = Math.floor(hit.x), iy = Math.floor(hit.y);
    const len = Math.trunc(r3 * 1.5);
    const lw = Math.max(3, idiv(len, 5));
    out.push(polygon('ink', [ix, iy, ix - len, iy - idiv(len, 3), ix - idiv(len, 3), iy + len]));
    const shaft = new Path().moveTo(x, r.y + r.h - 1).lineTo(x + idiv(ix - x, 3), iy + idiv(y - iy, 3)).lineTo(ix - lw, iy + lw);
    out.push(path('line', shaft.d, { width: lw }));
  }
  return out;
}

/** `GoalFigure`: a target with a solid centre. */
function goal(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l);
  let radius = Math.min(idiv(r.h, 2), idiv(r.w, 2));
  radius -= radius % 2;
  const cx = r.x + idiv(r.w, 2), cy = r.y + idiv(r.h, 2);
  const r2 = Math.round((radius * 2) / 3 - 0.5);
  const r3 = Math.round(r2 / 3 - 0.5);
  return [circle('body', cx, cy, radius), circle('line', cx, cy, r2), circle('ink', cx, cy, r3)];
}

/** `OutcomeFigure`: a target with an arrow in its centre. */
function outcome(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l);
  const radiusOf = (q: R) => Math.min(Math.round(q.h / 2.2), Math.round(q.w / 2.2));
  const centreOf = (q: R) => {
    const rad = radiusOf(q), size = Math.trunc(rad * 2.2);
    return { x: q.x + rad + idiv(q.w - size, 2), y: q.y + q.h - rad - idiv(q.h - size, 2) };
  };
  const radius = radiusOf(r);
  const c = centreOf(r);
  const r2 = Math.round((radius * 2) / 3);
  const r3 = Math.round(radius / 3);
  const len = Math.trunc(r3 * 0.8);
  const lw = Math.max(2, idiv(len, 6));
  const t = centreOf({ ...r, w: r.w - 1 });
  const k = 1.2;
  const sx = Math.trunc(c.x + k * (radius - len * 1.2)), sy = Math.trunc(c.y + k * (len * 1.2 - radius));
  const tipX = Math.trunc(c.x + radius * k), tipY = Math.trunc(c.y - radius * k);
  return [
    circle('body', c.x, c.y, radius),
    circle('line', c.x, c.y, r2),
    circle('line', c.x, c.y, r3),
    polygon('ink', [t.x - lw, t.y + lw, t.x + len, t.y, t.x, t.y - len]),
    line(c.x, c.y, Math.trunc(c.x + radius * k - 0.5 * len), Math.trunc(c.y - radius * k + 0.5 * len), lw),
    line(sx, sy, tipX, tipY + len + lw, lw),
    line(sx, sy, tipX - len - lw, tipY, lw),
  ];
}

/** `DriverFigure`: a ship's wheel. */
function driver(l: Layout): ReactNode[] {
  const r = place(bounds(l), l);
  const lw = Math.trunc(Math.sqrt(l.width * l.height) / 20);
  let radius = Math.min(idiv(r.h, 2), idiv(r.w, 2));
  radius -= radius % 2;
  const actual = radius - Math.round(radius / 10) - idiv(lw, 2);
  const cx = r.x + idiv(r.w, 2), cy = r.y + idiv(r.h, 2);
  const at = (deg: number) => [Math.round(cx + radius * Math.cos((deg * Math.PI) / 180)), Math.round(cy + radius * Math.sin((deg * Math.PI) / 180))];
  const [tlx, tly] = at(225), [brx, bry] = at(45), [blx, bly] = at(135), [trx, try_] = at(315);
  return [
    <circle key="w" className="fig-body" cx={n(cx)} cy={n(cy)} r={Math.max(0, actual)} strokeWidth={Math.max(1, lw)} />,
    line(tlx, tly, brx, bry),
    line(cx - radius, cy, cx + radius, cy),
    line(blx, bly, trx, try_),
    line(cx, cy - radius, cx, cy + radius),
    circle('ink', cx, cy, Math.round(radius / 4)),
  ];
}

/** `AssessmentFigure`: a magnifying glass. */
function assessment(l: Layout): ReactNode[] {
  const r = place(bounds(l), l);
  const radius = Math.min(Math.round(r.h / 2.5), Math.round(r.w / 2.5));
  const size = Math.trunc(radius * 2.5) - 1 - 1;
  const cx = r.x + r.w - radius - idiv(r.w - size, 2);
  const cy = r.y + radius + idiv(r.h - size, 2);
  const x1 = Math.trunc(cx - radius * 2.5), y1 = Math.trunc(cy + radius * 2.5);
  const hit = intersection(x1, y1, cx, cy, cx, cy, radius);
  const out: ReactNode[] = [circle('body', cx, cy, radius)];
  if (hit) out.push(line(Math.round(hit.x), Math.round(hit.y - 1), x1 + radius + 1, y1 - radius - 1));
  return out;
}

/** `PrincipleFigure`: a rounded square with an exclamation mark. */
function principle(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l);
  const fx = idiv(r.w, 24), fy = idiv(r.h, 24), c = Math.min(fx, fy);
  const R0 = r.x + r.w, B = r.y + r.h;
  const p = new Path()
    .moveTo(r.x + c, r.y + c).cubicTo(r.x + fx * 8, r.y, r.x + fx * 16, r.y, R0 - c, r.y + c)
    .cubicTo(R0, r.y + fy * 8, R0, r.y + fy * 16, R0 - c, B - c)
    .cubicTo(r.x + fx * 16, B, r.x + fx * 8, B, r.x + c, B - c)
    .cubicTo(r.x, r.y + fy * 16, r.x, r.y + fy * 8, r.x + c, r.y + c).close();
  let w = Math.max(1, Math.round((r.h - 2) / 20));
  if (w >= idiv(r.w, 2)) w = Math.max(1, idiv(r.w, 4));
  const cx = r.x + idiv(r.w, 2), s = Math.round(0.8 * w);
  return [
    path('body', p.d),
    polygon('ink', [cx - w, r.y + 3 * w, cx + w, r.y + 3 * w, cx + s, B - 7 * w, cx - s, B - 7 * w]),
    polygon('ink', [cx + s, B - 5 * w, cx - s, B - 5 * w, cx - s, B - 3 * w, cx + s, B - 3 * w]),
  ];
}

/** `ParallelogramFigureDelegate`: Requirement, and Constraint with its slash. */
function parallelogram(l: Layout, slash: boolean): ReactNode[] {
  const r = offset(bounds(l));
  const F = 16;
  const p = new Path().moveTo(r.x + F, r.y).lineTo(r.x + r.w, r.y).lineTo(r.x + r.w - F, r.y + r.h).lineTo(r.x, r.y + r.h).close();
  const out = [path('body', p.d)];
  if (slash) out.push(line(r.x + F + 20, r.y, r.x + 20, r.y + r.h));
  return out;
}

/** `MeaningFigure`: a cloud. */
function meaning(l: Layout): ReactNode[] {
  const r = place(bounds(l), l, 5 / 3);
  const gx = r.w / 12, gy = r.h / 7;
  const X = (k: number) => r.x + k * gx, Y = (k: number) => r.y + k * gy;
  const p = new Path()
    .moveTo(X(1), Y(2))
    .cubicTo(X(0), Y(0), X(2), Y(0), X(3), Y(1))
    .cubicTo(X(4), Y(0), X(6), Y(0), X(7), Y(1))
    .cubicTo(X(8), Y(0), X(10), Y(0), X(10), Y(1))
    .cubicTo(X(12), Y(0), X(12), Y(2), X(11), Y(3))
    .cubicTo(X(12), Y(3), X(12), Y(4), X(11), Y(5))
    .cubicTo(X(11), Y(7), X(8), Y(7), X(7), Y(6))
    .cubicTo(X(6), Y(7), X(2), Y(7), X(2), Y(5))
    .cubicTo(X(0), Y(5), X(0), Y(3), X(1), Y(2))
    .close()
    .moveTo(X(0.5), Y(5.5))
    .cubicTo(X(1), Y(5), X(2), Y(5.5), X(1.5), Y(6))
    .cubicTo(X(1), Y(6.5), X(0), Y(6), X(0.5), Y(5.5))
    .close();
  return [path('body', p.d)];
}

/** `ValueFigure`: an ellipse over the whole object. */
function value(l: Layout): ReactNode[] {
  const r = offset(bounds(l));
  return [ellipse('body', r.x, r.y, r.w, r.h)];
}

/** `GapFigure`: a circle crossed by two lines. */
function gap(l: Layout): ReactNode[] {
  const r = place(shrink(bounds(l), 1), l, 5 / 3);
  const third = 3 * (r.w / 10);
  const radius = r.h < r.w ? Math.min(r.h / 2, third) : third;
  const xc = r.x + r.w / 2, yc = r.y + r.h / 2;
  const x1 = Math.trunc(xc - (radius + radius / 2)), x2 = Math.trunc(xc + (radius + radius / 2));
  const y1 = Math.trunc(yc - radius / 4), y2 = Math.trunc(yc + radius / 4);
  return [circle('body', xc, yc, radius), line(x1, y1, x2, y1), line(x1, y2, x2, y2)];
}

/** `PlateauFigure`: three thick staggered lines in the line colour. */
function plateau(l: Layout): ReactNode[] {
  const r = place(bounds(l), l, 5 / 3.5);
  const lw = Math.trunc(Math.max(7, Math.sqrt(r.w * r.h) / 16));
  const size = Math.min(r.w, r.h);
  const x = r.x + idiv(r.w - size, 2), y = r.y + idiv(r.h - size, 2);
  return [
    line(x, y + idiv(3 * size, 4), x + size - idiv(2 * size, 6), y + idiv(3 * size, 4), lw),
    line(x + idiv(size, 6), y + idiv(2 * size, 4), x + size - idiv(size, 6), y + idiv(2 * size, 4), lw),
    line(x + idiv(2 * size, 6), y + idiv(size, 4), x + size, y + idiv(size, 4), lw),
  ];
}

/** `WorkPackageFigure`: a circular arrow in the line colour, on an 8 × 7 grid. */
function workPackage(l: Layout): ReactNode[] {
  const r = place(bounds(l), l, 8 / 7);
  const g = r.w / 8;
  const lw = Math.trunc(g);
  const radius = Math.trunc(2.5 * g);
  const arc = new Path().addArc(r.x + g / 2, r.y + g / 2, radius * 2, radius * 2, -25, 295);
  const [ax, ay] = arc.current();
  arc.lineTo(ax + 3 * g, ay);
  const [tx, ty] = arc.current();
  const head = new Path().moveTo(tx, ty).lineTo(tx, ty - 1.5 * g).lineTo(tx + 2 * g, ty).lineTo(tx, ty + 1.5 * g).close();
  return [path('line', arc.d, { width: Math.max(1, lw), cap: 'round' }), path('ink', head.d)];
}

const FIGURES: Partial<Record<ElementTypeName, (l: Layout) => ReactNode[]>> = {
  Resource: resource,
  Capability: capability,
  ValueStream: valueStream,
  CourseOfAction: courseOfAction,
  BusinessActor: actor,
  BusinessRole: cylinder,
  BusinessCollaboration: collaboration,
  BusinessInterface: iface,
  BusinessProcess: process,
  BusinessFunction: fn,
  BusinessInteraction: interaction,
  BusinessEvent: event,
  BusinessService: service,
  BusinessObject: object,
  Contract: (l) => object(l, true),
  Representation: representation,
  Product: product,
  ApplicationComponent: component,
  ApplicationCollaboration: collaboration,
  ApplicationInterface: iface,
  ApplicationFunction: fn,
  ApplicationInteraction: interaction,
  ApplicationProcess: process,
  ApplicationEvent: event,
  ApplicationService: service,
  DataObject: object,
  Node: box3d,
  Device: device,
  SystemSoftware: systemSoftware,
  TechnologyCollaboration: collaboration,
  TechnologyInterface: iface,
  Path: (l) => distribution(l, true),
  CommunicationNetwork: communicationNetwork,
  TechnologyFunction: fn,
  TechnologyProcess: process,
  TechnologyInteraction: interaction,
  TechnologyEvent: event,
  TechnologyService: service,
  Artifact: artifact,
  Equipment: equipment,
  Facility: facility,
  DistributionNetwork: distribution,
  Material: material,
  Stakeholder: cylinder,
  Driver: driver,
  Assessment: assessment,
  Goal: goal,
  Outcome: outcome,
  Principle: principle,
  Requirement: (l) => parallelogram(l, false),
  Constraint: (l) => parallelogram(l, true),
  Meaning: meaning,
  Value: value,
  WorkPackage: workPackage,
  Deliverable: deliverable,
  ImplementationEvent: event,
  Plateau: plateau,
  Gap: gap,
  Location: location,
};

/** Figures whose label has no top and bottom margin (`getTextControlMarginHeight` is 0 for
 *  type 1); the others keep Archi's 4 px. */
const NO_TEXT_MARGIN = new Set<ElementTypeName>([
  'BusinessActor', 'Assessment', 'CourseOfAction', 'Capability', 'Equipment', 'Driver', 'Facility', 'Gap',
  'BusinessInteraction', 'ApplicationInteraction', 'TechnologyInteraction', 'Material', 'Location', 'Goal',
  'Outcome', 'Plateau', 'BusinessInterface', 'ApplicationInterface', 'TechnologyInterface',
]);

/** Archi's `getIconOffset` for figures that keep it in alternate form (it narrows a label at the
 *  top even though no icon is drawn there). */
const ICON_OFFSET: Partial<Record<ElementTypeName, number>> = {
  Artifact: 22,
  BusinessCollaboration: 20,
  ApplicationCollaboration: 20,
  TechnologyCollaboration: 20,
};

/**
 * The label area of an object drawn as its alternate figure, as padding (Archi's
 * `calculateTextControlBounds` of the figure or its delegate, inside the text control's margins:
 * 4 px at the sides, 4 px or none above and below). Labels go over the figure, as in Archi.
 */
export function alternateTextPad(type: ElementTypeName, width: number, height: number, position = TOP, align = CENTER): TextPad {
  const margin = NO_TEXT_MARGIN.has(type) ? 0 : 4;
  let x = 0, y = 0, w = width;
  const top = position === TOP;
  const icon = (ICON_OFFSET[type] ?? 0) - 4;
  if (icon > 0 && top) {
    if (align === CENTER) {
      x += icon;
      w -= icon * 2;
    } else if (align === RIGHT) w -= icon;
  }
  switch (type) {
    case 'ApplicationComponent':
      x += 18;
      w -= 18;
      break;
    case 'BusinessProcess': case 'ApplicationProcess': case 'TechnologyProcess':
      if (top) y += idiv(height, 5);
      break;
    case 'BusinessObject': case 'DataObject':
      if (top) y += 12 - margin;
      break;
    case 'Contract':
      if (top) y += 12 - margin;
      else if (position === BOTTOM) y -= 12 - margin;
      break;
    case 'Product': case 'Representation':
      if (top) y += 12 - margin - 1;
      break;
    case 'Node': {
      const E = 14, edge = E + 1;
      if (top) y += E;
      else if (position === MIDDLE) y += E / 2;
      if (align === CENTER) w -= edge;
      else if (align === RIGHT) w -= top ? Math.trunc(edge / 2) : edge;
      break;
    }
  }
  // The text control keeps the object's height when it moves down: what falls below is clipped.
  return {
    top: Math.max(0, y) + margin,
    bottom: Math.max(0, -y) + margin,
    left: x + 4,
    right: width - (x + w) + 4,
  };
}

/** Where Archi's linear gradient runs (`FigureUtils.createGradient`): from the fill colour at
 *  one side to white 15% beyond the other, so the far side is 87% white. */
function gradientLine(gradient: number, width: number, height: number) {
  const dx = Math.trunc(width * 0.15), dy = Math.trunc(height * 0.15);
  switch (gradient) {
    case 1: return { x1: 0, y1: 0, x2: width + dx, y2: 0 };
    case 2: return { x1: width, y1: 0, x2: -dx, y2: 0 };
    case 3: return { x1: 0, y1: height, x2: 0, y2: -dy };
    default: return { x1: 0, y1: 0, x2: 0, y2: height + dy };
  }
}

/** One element's alternate figure, filling an object `width` × `height`. The caller supplies the
 *  colour tokens (an `.am-node` ancestor: fill and line colour, opacity, line width) and the
 *  label; `gradient` (0–3) fills the shape with Archi's gradient. Memoised: a move does not
 *  redraw it. */
export const AlternateFigure = memo(function AlternateFigure({ type, width, height, textPosition = TOP, textAlignment = CENTER, gradient = -1 }: {
  type: ElementTypeName;
  width: number;
  height: number;
  textPosition?: number;
  textAlignment?: number;
  gradient?: number;
}) {
  const id = useId();
  const draw = FIGURES[type];
  if (!draw || width <= 0 || height <= 0) return null;
  const graded = gradient >= 0 && gradient <= 3;
  return (
    <svg
      className="am-figure"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      data-figure-type={type}
      style={graded ? ({ '--fig-fill': `url(#${CSS.escape(id)})` } as CSSProperties) : undefined}
    >
      {graded && (
        <defs>
          <linearGradient id={id} gradientUnits="userSpaceOnUse" {...gradientLine(gradient, width, height)}>
            <stop offset="0" style={{ stopColor: 'var(--node-fill)' }} />
            <stop offset="1" style={{ stopColor: 'var(--gradient-end)' }} />
          </linearGradient>
        </defs>
      )}
      <g transform="translate(0.5 0.5)">
        {draw({ width, height, position: textPosition, align: textAlignment }).map((p, i) => <Fragment key={i}>{p}</Fragment>)}
      </g>
    </svg>
  );
});
