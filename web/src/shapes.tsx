// Diagram objects as the canvas draws them: ArchiMate elements in box form, and the special
// shapes (Grouping, Group, Note, view reference, Junction). Sizes come from the file, so these
// take a width and height instead of measuring their text.
import type { CSSProperties, ReactNode } from 'react';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import { DiagramIcon, LinkIcon } from './icons';
import type { ElementType } from './model';

/** Archi's default size of a new element. */
export const DEFAULT_SIZE = { width: 120, height: 55 };

interface Box {
  width?: number;
  height?: number;
}

const boxStyle = ({ width = DEFAULT_SIZE.width, height = DEFAULT_SIZE.height }: Box, extra?: CSSProperties) =>
  ({ width, height, ...extra }) as CSSProperties;

/** An element in box form: layer tint, glyph top-right, label centred, corners by aspect.
 *  Grouping and Junction have no box form and draw as their own shapes. */
export function ElementNode({ type, label, ...box }: { type: ElementType; label?: string } & Box) {
  if (type.name === 'Grouping') return <GroupingFrame type={type} label={label ?? type.label} {...box} />;
  if (type.name === 'Junction') return <JunctionNode type={type} label={label ?? type.label} />;
  return (
    <div
      className={`am-node aspect-${type.aspect}`}
      style={boxStyle(box, { '--layer': layerToken(type) } as CSSProperties)}
      data-type={type.name}
      data-layer={type.layer}
    >
      <ArchimateGlyph type={type.name} className="am-glyph" />
      <span className="am-label">{label ?? type.label}</span>
    </div>
  );
}

/** Grouping: a dashed frame with a tab holding the name. */
export function GroupingFrame({ type, label, ...box }: { type: ElementType; label: string } & Box) {
  return (
    <div className="am-frame am-grouping" style={boxStyle(box, { '--layer': layerToken(type) } as CSSProperties)} data-type={type.name} data-layer={type.layer}>
      <div className="am-frame-tab">{label}</div>
      <div className="am-frame-body" />
    </div>
  );
}

/** Group (a diagram-only container): a solid frame with a tab. */
export function GroupFrame({ label, children, ...box }: { label: string; children?: ReactNode } & Box) {
  return (
    <div className="am-frame am-group" style={boxStyle(box)} data-shape="group">
      <div className="am-frame-tab">{label}</div>
      <div className="am-frame-body">{children}</div>
    </div>
  );
}

/** Junction: a 14px disc, solid for "and", hollow for "or". */
export function JunctionDisc({ or = false }: { or?: boolean }) {
  return <span className={`am-junction${or ? ' or' : ''}`} role="img" aria-label={or ? 'Or junction' : 'And junction'} />;
}

function JunctionNode({ type, label }: { type: ElementType; label: string }) {
  return (
    <div className="am-junction-node" style={boxStyle({}, { '--layer': layerToken(type) } as CSSProperties)} data-type={type.name} data-layer={type.layer}>
      <JunctionDisc />
      <span className="am-junction-label">{label}</span>
    </div>
  );
}

/** Note: free text with a folded corner. */
export function NoteShape({ children, ...box }: { children: ReactNode } & Box) {
  return (
    <div className="am-note" style={boxStyle(box)} data-shape="note">
      {children}
    </div>
  );
}

/** View reference: a card naming another view, with a diagram glyph and a link affordance. */
export function ViewReference({ label, ...box }: { label: string } & Box) {
  return (
    <div className="am-viewref" style={boxStyle(box)} data-shape="view-reference">
      <span className="am-viewref-icon"><DiagramIcon /></span>
      <span className="am-label">{label}</span>
      <span className="am-viewref-link" title="Open view"><LinkIcon size={14} /></span>
    </div>
  );
}
