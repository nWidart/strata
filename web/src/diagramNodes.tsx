// Diagram objects on the canvas, drawn in the M0 notation (shapes.tsx, archimateIcons.tsx and the
// layer tokens in styles.css). Sizes come from the file. Explicit colours become CSS variables;
// styles.css shows them exactly in light theme and on Paper, darkened in dark theme (Decision 7).
import { memo, useContext, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/react';
import { useCanvasEdit } from './canvasEdit';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import { AlternateFigure, alternateTextPad, type TextPad } from './figures';
import { DiagramIcon, ImageIcon } from './icons';
import type { ElementType, Style, ViewNode } from './model';
import type { AnchorNode, DiagramNode } from './viewGraph';
import { WorkspaceContext } from './workspaceState';

const LINE = 15 / 12;
/** Where a tabbed group's tab ends: images at the top go below it (Archi's `setTopOffset`). */
const GROUP_TAB = 28;

/** xyflow joins edges to handles; ours are invisible, since the core routes every line. */
const Ends = () => (
  <>
    <Handle type="source" position={Position.Top} isConnectable={false} className="dn-handle" />
    <Handle type="target" position={Position.Top} isConnectable={false} className="dn-handle" />
  </>
);

/** The knob that starts a connection: shown on hover and selection, dragged onto the target
 *  (or clicked, then the target clicked). `nodrag` keeps xyflow from moving the object. */
function ConnectKnob({ id }: { id: string }) {
  const edit = useCanvasEdit();
  if (!edit.editable) return null;
  return (
    <span
      className="dn-connect nodrag nopan"
      role="button"
      aria-label="Connect"
      data-tip="Drag to connect (R)"
      onPointerDown={(e) => edit.connectStart(id, e)}
    />
  );
}

/** Node components draw from their data, size and selection only: xyflow also passes the
 *  absolute position and drag state, which change every frame of a drag and are not drawn here,
 *  so they do not re-render a moving object (or 500 of them). */
const same = (a: NodeProps<DiagramNode>, b: NodeProps<DiagramNode>) =>
  a.data === b.data && a.selected === b.selected && a.width === b.width && a.height === b.height && a.id === b.id;

/** Resize handles on a selected object. The canvas snaps the moving edges to its grid and turns
 *  the finished resize into one command. */
function Resizer({ id, selected }: { id: string; selected: boolean }) {
  const edit = useCanvasEdit();
  if (!edit.editable) return null;
  return (
    <NodeResizer
      isVisible={selected}
      minWidth={10}
      minHeight={10}
      handleClassName="dn-resize-handle"
      lineClassName="dn-resize-line"
      onResizeStart={() => edit.resizeStart(id)}
      onResizeEnd={() => edit.resizeEnd(id)}
    />
  );
}

/** Size and style bits of an SWT FontData string (`1|Arial|8.0|1|WINDOWS|…`). Archi's default
 *  is 9 pt, our 12 px; the family is always the app's own. */
export function parseFont(font: string | undefined): { size: number; bold: boolean; italic: boolean } | null {
  if (!font) return null;
  const parts = font.split('|');
  const points = Number.parseFloat(parts[2]);
  const style = Number.parseInt(parts[3], 10) || 0;
  if (!Number.isFinite(points) || points <= 0) return null;
  return { size: Math.round(points * (4 / 3) * 10) / 10, bold: (style & 1) !== 0, italic: (style & 2) !== 0 };
}

/** Archi's line colour for an object that does not derive it from its fill and has none
 *  (`AbstractGraphicalObjectUIProvider.defaultLineColor`). */
const DEFAULT_LINE = '#5c5c5c';
/** Archi's `gradient` values 0–3: where the fill colour is, fading to white on the other side. */
export const GRADIENTS = ['top', 'left', 'right', 'bottom'] as const;

const percent = (alpha: number) => `${Math.round((Math.min(255, Math.max(0, alpha)) / 255) * 100)}%`;

/** CSS variables and data attributes for a node's appearance: explicit colours, fill and line
 *  opacity, line width and gradient. As in Archi (`AbstractDiagramModelObjectFigure.getLineColor`),
 *  the line is a darker shade of the fill unless the object stops deriving it; only then is its
 *  `lineColor` drawn. */
export function colourProps(style: Style): { style: CSSProperties; attrs: Record<string, string> } {
  const vars: Record<string, string> = {};
  const attrs: Record<string, string> = {};
  if (style.fillColor) {
    vars['--fill'] = style.fillColor;
    attrs['data-fill'] = '';
  }
  if (style.alpha !== undefined && style.alpha < 255) vars['--fill-alpha'] = percent(style.alpha);
  if (style.deriveLineColor === false) {
    vars['--line'] = style.lineColor ?? DEFAULT_LINE;
    attrs['data-line'] = '';
  }
  if (style.lineAlpha !== undefined && style.lineAlpha < 255) vars['--line-alpha'] = percent(style.lineAlpha);
  const width = Math.min(Math.max(style.lineWidth ?? 1, 1), 3);
  if (width > 1) vars['--line-width'] = `${width}px`;
  const gradient = GRADIENTS[style.gradient ?? -1];
  if (gradient) attrs['data-gradient'] = gradient;
  if (style.fontColor) {
    vars['--font'] = style.fontColor;
    attrs['data-font'] = '';
  }
  return { style: vars as CSSProperties, attrs };
}

const ALIGN: Record<number, CSSProperties['textAlign']> = { 1: 'left', 2: 'center', 4: 'right' };
const POSITION: Record<number, string> = { 0: 'top', 1: 'middle', 2: 'bottom' };

/** Labels shrink to fit before they are cut, down to this size (or the file's, if smaller). */
const FLOOR = 9;

/**
 * A label as Archi lays it out: wrapped at word boundaries only, from the top of the box (or the
 * middle or bottom) over its whole height. The first line gives way to the corner glyph; later
 * lines use the full width. When a word is wider than the box, or the text taller, the font
 * shrinks (to FLOOR) before anything is cut; only then the last line ends in an ellipsis and the
 * full text becomes the tooltip.
 */
function Label({ text, style, height, pad, defaults, glyph }: {
  text: string;
  style: Style;
  height: number;
  pad: TextPad;
  defaults?: { align?: number; position?: number };
  /** A glyph sits in this top corner: keep the first line clear of it. */
  glyph?: 'right' | 'left';
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const flow = useRef<HTMLSpanElement>(null);
  const position = POSITION[style.textPosition ?? defaults?.position ?? 0] ?? 'top';
  const align = style.textAlignment ?? defaults?.align ?? 2;
  const gutters = glyph && position === 'top';
  const font = parseFont(style.font);
  const base = font?.size ?? 12;
  const avail = height - pad.top - pad.bottom;
  useLayoutEffect(() => {
    const el = ref.current, f = flow.current;
    if (!el || !f) return;
    const apply = (size: number, clamp: number | 'none') => {
      el.style.fontSize = `${size}px`;
      el.style.lineHeight = `${Math.round(size * LINE)}px`;
      el.style.webkitLineClamp = String(clamp);
    };
    const floor = Math.min(base, FLOOR);
    let size = base;
    apply(size, 'none');
    const width = el.clientWidth;
    // A word wider than the box: scale to fit it.
    if (f.scrollWidth > width + 0.5) {
      size = Math.max(floor, Math.floor(size * (width / f.scrollWidth) * 4) / 4);
      apply(size, 'none');
    }
    // Taller than the whole lines that fit: step down.
    const overflows = () => {
      const line = Math.round(size * LINE);
      const lines = Math.max(1, Math.floor(avail / line));
      return { lines, cut: f.offsetHeight > lines * line + 0.5 || f.scrollWidth > width + 0.5 };
    };
    let fit = overflows();
    for (let i = 0; i < 12 && size > floor && fit.cut; i++) {
      size = Math.max(floor, size - 0.5);
      apply(size, 'none');
      fit = overflows();
    }
    const { lines, cut } = fit;
    apply(size, lines);
    el.dataset.size = String(size);
    if (cut) el.dataset.tip = text;
    else delete el.dataset.tip;
  }, [text, base, avail]);
  if (!text) return null;
  return (
    <div className={`dn-text pos-${position}`} style={{ padding: `${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px` }}>
      <span
        ref={ref}
        className="dn-label"
        style={{
          textAlign: ALIGN[align] ?? 'center',
          fontWeight: font?.bold ? 650 : undefined,
          fontStyle: font?.italic ? 'italic' : undefined,
        }}
      >
        <span ref={flow} className="dn-flow" lang="en">
          {gutters && (glyph === 'right' || align === 2) && <i className="dn-gutter" />}
          {gutters && (glyph === 'left' || align === 2) && <i className="dn-gutter left" />}
          {text}
        </span>
      </span>
    </div>
  );
}

/** The blob URL of the image an object draws; null when it has none or the file lacks it. */
function useImageUrl(node: ViewNode): string | null {
  const model = useContext(WorkspaceContext)?.model;
  return (node.image && model?.imageUrl(node.image)) || null;
}

/** Archi's `imagePosition` 0–8 as CSS `object-position` keywords, row by row. */
const IMAGE_X = ['left', 'center', 'right'];
const IMAGE_Y = ['top', 'center', 'bottom'];

/** The draw area's insets from the figure's edges: top, right, bottom, left. */
type Insets = [number, number, number, number];

/**
 * An object's image as Archi's IconicDelegate draws it: at its pixel size, at its position in
 * the draw area (the figure less `area`; `top` moves top positions down, below a group's tab),
 * clipped; position 9 covers the whole figure, centred and cropped. A position out of range
 * draws at the top left, without offsets, as Archi does.
 */
function NodeImage({ url, position, area = [0, 0, 0, 0], top = 0 }: { url: string; position: number; area?: Insets; top?: number }) {
  if (position === 9) {
    return <span className="dn-img" data-position={9}><img src={url} alt="" draggable={false} style={{ objectFit: 'cover' }} /></span>;
  }
  const known = Number.isInteger(position) && position >= 0 && position <= 8;
  const p = known ? position : 0;
  const [t, r, b, l] = known ? area : [0, 0, 0, 0];
  const shift = known && p < 3 ? top : 0;
  return (
    <span className="dn-img" data-position={position} style={{ inset: `${t + shift}px ${r}px ${b}px ${l}px` }}>
      <img src={url} alt="" draggable={false} style={{ objectPosition: `${IMAGE_X[p % 3]} ${IMAGE_Y[Math.floor(p / 3)]}` }} />
    </span>
  );
}

/** Whether the type's icon shows (Archi's `isIconVisible`): by default only without an image. */
const iconVisible = (node: ViewNode, url: string | null) => (node.iconVisible === 1 ? true : node.iconVisible === 2 ? false : !url);

/** The image's draw area, as Archi's figure delegates give it: in box form, rounded
 *  (behaviour) boxes inset 2 px and motivation's cut corners 5 px; a Node's 3D box its front
 *  face. Other alternate figures use the whole box here (Archi insets some of them). */
function imageArea(t: ElementType, alternate: boolean): Insets {
  if (alternate) return t.name === 'Node' ? [14, 14, 0, 0] : [0, 0, 0, 0];
  const inset = t.aspect === 'behavior' ? 2 : t.aspect === 'motivation' ? 5 : 0;
  return [inset, inset, inset, inset];
}

/** The object's size: the live one while it is resized, else the stored one. */
type Size = { width?: number; height?: number };
const box = (n: ViewNode, size: Size, extra?: CSSProperties): CSSProperties => ({ width: size.width ?? n.bounds.width, height: size.height ?? n.bounds.height, ...extra });

/** An element in box form: layer tint (or its explicit fill), glyph top-right, label at Archi's
 *  default position (top, centred). With `figure` 1 the element is drawn as Archi's alternate
 *  figure instead (figures.tsx), with the label where Archi puts it and no corner glyph; the
 *  object keeps its whole box for selection and hits. */
export const ElementBox = memo(function ElementBox({ id, selected, width, height, data: { node, elementType: t } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  const w = width ?? node.bounds.width, h = height ?? node.bounds.height;
  const alternate = node.figure === 1;
  const url = useImageUrl(node);
  return (
    <>
      <Resizer id={id} selected={selected} />
      <ConnectKnob id={id} />
      <div
        className={`dn am-node aspect-${t!.aspect}${alternate ? ' alt-figure' : ''}`}
        style={box(node, { width, height }, { '--layer': layerToken(t!), ...c.style } as CSSProperties)}
        data-type={t!.name}
        data-layer={t!.layer}
        data-figure={alternate ? '1' : undefined}
        {...c.attrs}
      >
        <Ends />
        {alternate && (
          <AlternateFigure type={t!.name} width={w} height={h} textPosition={node.style.textPosition} textAlignment={node.style.textAlignment} gradient={node.style.gradient} />
        )}
        {url && <NodeImage url={url} position={node.imagePosition!} area={imageArea(t!, alternate)} />}
        {!alternate && iconVisible(node, url) && <ArchimateGlyph type={t!.name} className="am-glyph" />}
        <Label
          text={node.label ?? node.name}
          style={node.style}
          height={h}
          pad={alternate ? alternateTextPad(t!.name, w, h, node.style.textPosition, node.style.textAlignment) : { top: 4, bottom: 2, left: 3, right: 3 }}
          glyph={alternate ? undefined : 'right'}
        />
      </div>
    </>
  );
}, same);

/** Grouping: a dashed frame with a tab holding the name. */
export const GroupingFrame = memo(function GroupingFrame({ id, selected, width, height, data: { node, elementType: t } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  return (
    <>
      <Resizer id={id} selected={selected} />
      <ConnectKnob id={id} />
      <div
        className="dn am-frame am-grouping"
        style={box(node, { width, height }, { '--layer': layerToken(t!), ...c.style } as CSSProperties)}
        data-type="Grouping"
        {...c.attrs}
      >
        <Ends />
        <div className="am-frame-tab" data-tip={node.name}>{node.label ?? node.name}</div>
        <div className="am-frame-body" />
      </div>
    </>
  );
}, same);

/** Group (diagram-only container): a frame with its name in a tab, or inside the frame when its
 *  border type is a plain rectangle. */
export const GroupFrame = memo(function GroupFrame({ id, selected, width, height, data: { node } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  const tabbed = (node.style.borderType ?? 0) === 0;
  const url = useImageUrl(node);
  return (
    <>
      <Resizer id={id} selected={selected} />
      <div className={`dn am-frame am-group${tabbed ? '' : ' plain'}`} style={box(node, { width, height }, c.style)} data-shape="group" {...c.attrs}>
        <Ends />
        {url && <NodeImage url={url} position={node.imagePosition!} top={tabbed ? GROUP_TAB : 0} />}
        <div
          className="am-frame-tab"
          data-tip={node.name}
          style={{ textAlign: ALIGN[node.style.textAlignment ?? 1], fontWeight: parseFont(node.style.font)?.bold ? 650 : undefined }}
        >
          {node.label ?? node.name}
        </div>
      </div>
    </>
  );
}, same);

/** Note: free text with a folded corner (or a plain box, or no border). */
export const NoteBox = memo(function NoteBox({ id, selected, width, height, data: { node } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  const border = ['fold', 'rect', 'none'][node.style.borderType ?? 0] ?? 'fold';
  const url = useImageUrl(node);
  return (
    <>
      <Resizer id={id} selected={selected} />
      <div className={`dn dn-note border-${border}`} style={box(node, { width, height }, c.style)} data-shape="note" {...c.attrs}>
        <Ends />
        {url && <NodeImage url={url} position={node.imagePosition!} />}
        <Label text={node.label ?? node.name} style={node.style} height={height ?? node.bounds.height} pad={{ top: 8, bottom: 6, left: 10, right: 10 }} defaults={{ align: 1 }} />
      </div>
    </>
  );
}, same);

/** View reference: a card naming the view it opens. */
export const ReferenceCard = memo(function ReferenceCard({ id, selected, width, height, data: { node } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  const url = useImageUrl(node);
  return (
    <>
      <Resizer id={id} selected={selected} />
      <div className="dn dn-ref" style={box(node, { width, height }, c.style)} data-shape="view-reference" {...c.attrs}>
        <Ends />
        {url && <NodeImage url={url} position={node.imagePosition!} />}
        {iconVisible(node, url) && <span className="dn-ref-icon"><DiagramIcon /></span>}
        <Label text={node.label ?? (node.name || 'Missing view')} style={node.style} height={height ?? node.bounds.height} pad={{ top: 4, bottom: 2, left: 3, right: 3 }} glyph="left" />
      </div>
    </>
  );
}, same);

/** Junction: a disc, solid for "and", hollow for "or". */
export const JunctionDot = memo(function JunctionDot({ id, width, height, data: { node } }: NodeProps<DiagramNode>) {
  return (
    <>
      <ConnectKnob id={id} />
      <div
        className={`dn dn-junction${node.junction === 'or' ? ' or' : ''}`}
        style={box(node, { width, height })}
        role="img"
        aria-label={node.junction === 'or' ? 'Or junction' : 'And junction'}
      >
        <Ends />
      </div>
    </>
  );
}, same);

/** Sketch, canvas or unknown objects inside an ArchiMate view: a placeholder, kept on save. */
export const OtherBox = memo(function OtherBox({ data: { node } }: NodeProps<DiagramNode>) {
  const url = useImageUrl(node);
  if (node.type === 'DiagramModelImage') {
    // Archi stretches an image object's image to its bounds; without one, a placeholder.
    return (
      <div className="dn dn-other image" style={box(node, {})} data-shape="image">
        <Ends />
        {url
          ? <img className="dn-image-object" src={url} alt="" draggable={false} />
          : <div className="dn-image" data-tip={node.image ? `${node.image} is not in this file` : 'No image'}><ImageIcon size={20} /></div>}
      </div>
    );
  }
  return (
    <div className="dn dn-other" style={box(node, {})} data-tip={`${node.type ?? 'Unknown object'}: not drawn yet, kept unchanged on save`}>
      <Ends />
      <span>{node.name || node.type}</span>
    </div>
  );
}, same);

/** The invisible end of a connection that ends on another connection. */
export const Anchor = memo(function Anchor(_: NodeProps<AnchorNode>) {
  return <span className="dn-anchor"><Ends /></span>;
});

export const nodeTypes = {
  element: ElementBox,
  grouping: GroupingFrame,
  group: GroupFrame,
  note: NoteBox,
  reference: ReferenceCard,
  junction: JunctionDot,
  other: OtherBox,
  anchor: Anchor,
};
