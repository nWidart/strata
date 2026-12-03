// Diagram objects on the canvas, drawn in the M0 notation (shapes.tsx, archimateIcons.tsx and the
// layer tokens in styles.css). Sizes come from the file. Explicit colours become CSS variables;
// styles.css shows them exactly in light theme and on Paper, darkened in dark theme (Decision 7).
import { memo, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import { DiagramIcon } from './icons';
import type { Style, ViewNode } from './model';
import type { AnchorNode, DiagramNode } from './viewGraph';

const LINE = 15 / 12;

/** xyflow joins edges to handles; ours are invisible, since the core routes every line. */
const Ends = () => (
  <>
    <Handle type="source" position={Position.Top} isConnectable={false} className="dn-handle" />
    <Handle type="target" position={Position.Top} isConnectable={false} className="dn-handle" />
  </>
);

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

/** CSS variables and data attributes for a node's explicit colours. */
function colourProps(style: Style): { style: CSSProperties; attrs: Record<string, string> } {
  const vars: Record<string, string> = {};
  const attrs: Record<string, string> = {};
  if (style.fillColor) {
    vars['--fill'] = style.fillColor;
    attrs['data-fill'] = '';
  }
  if (style.alpha !== undefined && style.alpha < 255) vars['--fill-alpha'] = `${Math.round((Math.max(0, style.alpha) / 255) * 100)}%`;
  if (style.lineColor) {
    vars['--line'] = style.lineColor;
    attrs['data-line'] = '';
  }
  if (style.fontColor) {
    vars['--font'] = style.fontColor;
    attrs['data-font'] = '';
  }
  return { style: vars as CSSProperties, attrs };
}

const ALIGN: Record<number, CSSProperties['textAlign']> = { 1: 'left', 2: 'center', 4: 'right' };
const POSITION: Record<number, string> = { 0: 'top', 1: 'middle', 2: 'bottom' };

/** A label clipped to the lines that fit, with an ellipsis and the full text as a tooltip when
 *  it overflows. */
/** Below this width a glyph's gutter would leave too little room: the label starts under it. */
const NARROW = 100;

function Label({ text, style, height, width, pad, defaults, glyph }: {
  text: string;
  style: Style;
  height: number;
  width: number;
  pad: { top: number; bottom: number; x: number };
  defaults?: { align?: number; position?: number };
  /** A glyph sits in the top-right corner: keep the first line clear of it. */
  glyph?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const position = POSITION[style.textPosition ?? defaults?.position ?? 0] ?? 'top';
  const align = style.textAlignment ?? defaults?.align ?? 2;
  const under = glyph && position === 'top' && width < NARROW;
  const gutters = glyph && position === 'top' && !under;
  if (under) pad = { ...pad, top: 19 };
  const font = parseFont(style.font);
  const size = font?.size ?? 12;
  const line = Math.round(size * LINE);
  const lines = Math.max(1, Math.floor((height - pad.top - pad.bottom) / line));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const over = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
    if (over) el.title = text;
    else el.removeAttribute('title');
  }, [text, lines, size]);
  if (!text) return null;
  return (
    <div className={`dn-text pos-${position}`} style={{ padding: `${pad.top}px ${pad.x}px ${pad.bottom}px` }}>
      <span
        ref={ref}
        className="dn-label"
        style={{
          textAlign: ALIGN[align] ?? 'center',
          WebkitLineClamp: lines,
          fontSize: font ? size : undefined,
          lineHeight: font ? `${line}px` : undefined,
          fontWeight: font?.bold ? 650 : undefined,
          fontStyle: font?.italic ? 'italic' : undefined,
        }}
      >
        <span className="dn-flow" lang="en">
          {gutters && <i className="dn-gutter" />}
          {gutters && align === 2 && <i className="dn-gutter left" />}
          {text}
        </span>
      </span>
    </div>
  );
}

const box = (n: ViewNode, extra?: CSSProperties): CSSProperties => ({ width: n.bounds.width, height: n.bounds.height, ...extra });

/** An element in box form: layer tint (or its explicit fill), glyph top-right, label at Archi's
 *  default position (top, centred). */
export const ElementBox = memo(function ElementBox({ data: { node, elementType: t } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  return (
    <div
      className={`dn am-node aspect-${t!.aspect}`}
      style={box(node, { '--layer': layerToken(t!), ...c.style } as CSSProperties)}
      data-type={t!.name}
      data-layer={t!.layer}
      {...c.attrs}
    >
      <Ends />
      <ArchimateGlyph type={t!.name} className="am-glyph" />
      <Label text={node.name} style={node.style} height={node.bounds.height} width={node.bounds.width} pad={{ top: 5, bottom: 3, x: 4 }} glyph />
    </div>
  );
});

/** Grouping: a dashed frame with a tab holding the name. */
export const GroupingFrame = memo(function GroupingFrame({ data: { node, elementType: t } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  return (
    <div className="dn am-frame am-grouping" style={box(node, { '--layer': layerToken(t!), ...c.style } as CSSProperties)} data-type="Grouping" {...c.attrs}>
      <Ends />
      <div className="am-frame-tab" title={node.name}>{node.name}</div>
      <div className="am-frame-body" />
    </div>
  );
});

/** Group (diagram-only container): a frame with its name in a tab, or inside the frame when its
 *  border type is a plain rectangle. */
export const GroupFrame = memo(function GroupFrame({ data: { node } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  const tabbed = (node.style.borderType ?? 0) === 0;
  return (
    <div className={`dn am-frame am-group${tabbed ? '' : ' plain'}`} style={box(node, c.style)} data-shape="group" {...c.attrs}>
      <Ends />
      <div
        className="am-frame-tab"
        title={node.name}
        style={{ textAlign: ALIGN[node.style.textAlignment ?? 1], fontWeight: parseFont(node.style.font)?.bold ? 650 : undefined }}
      >
        {node.name}
      </div>
    </div>
  );
});

/** Note: free text with a folded corner (or a plain box, or no border). */
export const NoteBox = memo(function NoteBox({ data: { node } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  const border = ['fold', 'rect', 'none'][node.style.borderType ?? 0] ?? 'fold';
  return (
    <div className={`dn dn-note border-${border}`} style={box(node, c.style)} data-shape="note" {...c.attrs}>
      <Ends />
      <Label text={node.name} style={node.style} height={node.bounds.height} width={node.bounds.width} pad={{ top: 8, bottom: 6, x: 10 }} defaults={{ align: 1 }} />
    </div>
  );
});

/** View reference: a card naming the view it opens. */
export const ReferenceCard = memo(function ReferenceCard({ data: { node } }: NodeProps<DiagramNode>) {
  const c = colourProps(node.style);
  return (
    <div className="dn dn-ref" style={box(node, c.style)} data-shape="view-reference" {...c.attrs}>
      <Ends />
      <span className="dn-ref-icon"><DiagramIcon /></span>
      <Label text={node.name || 'Missing view'} style={node.style} height={node.bounds.height} width={node.bounds.width} pad={{ top: 5, bottom: 3, x: 4 }} glyph />
    </div>
  );
});

/** Junction: a disc, solid for "and", hollow for "or". */
export const JunctionDot = memo(function JunctionDot({ data: { node } }: NodeProps<DiagramNode>) {
  return (
    <div
      className={`dn dn-junction${node.junction === 'or' ? ' or' : ''}`}
      style={box(node)}
      role="img"
      aria-label={node.junction === 'or' ? 'Or junction' : 'And junction'}
    >
      <Ends />
    </div>
  );
});

/** Sketch, canvas or unknown objects inside an ArchiMate view: a placeholder, kept on save. */
export const OtherBox = memo(function OtherBox({ data: { node } }: NodeProps<DiagramNode>) {
  return (
    <div className="dn dn-other" style={box(node)} title={`${node.type ?? 'Unknown object'}: not drawn yet, kept unchanged on save`}>
      <Ends />
      <span>{node.name || node.type}</span>
    </div>
  );
});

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
