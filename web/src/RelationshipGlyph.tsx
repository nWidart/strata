// A 16px picture of a relationship type for the tree, inspector and search: its line style and
// end markers (relationships.tsx), drawn small in the current text colour.
import type { RelationshipTypeName } from './model';
import { notationOf, type Head } from './relationships';

function head(h: Head, x: number, dir: 1 | -1) {
  const p = (dx: number, dy: number) => `${x + dir * dx},${8 + dy}`;
  switch (h) {
    case 'arrowFilled': return <path d={`M${p(0, 0)} L${p(-5, -3.2)} L${p(-5, 3.2)} Z`} fill="currentColor" />;
    case 'triangleHollow': return <path d={`M${p(0, 0)} L${p(-5.5, -3.6)} L${p(-5.5, 3.6)} Z`} fill="var(--glyph-bg, var(--bg-chrome))" />;
    case 'arrowOpen': case 'arrowSmall': return <path d={`M${p(-4.5, -3.2)} L${p(0, 0)} L${p(-4.5, 3.2)}`} fill="none" />;
    case 'halfArrow': return <path d={`M${p(-4.5, -3.2)} L${p(0, 0)}`} fill="none" />;
    case 'diamondFilled': return <path d={`M${p(0, 0)} L${p(-3.5, -2.6)} L${p(-7, 0)} L${p(-3.5, 2.6)} Z`} fill="currentColor" />;
    case 'diamondHollow': return <path d={`M${p(0, 0)} L${p(-3.5, -2.6)} L${p(-7, 0)} L${p(-3.5, 2.6)} Z`} fill="var(--glyph-bg, var(--bg-chrome))" />;
    case 'dot': return <circle cx={x - dir * 2} cy={8} r={2} fill="currentColor" stroke="none" />;
    default: return null;
  }
}

/** `length` draws a longer line in the same 16-unit height: a line preview (the connect
 *  popover's, after umlaut's edge toolbar). */
export function RelationshipGlyph({ type, size = 16, length = 16, accessType, directed }: { type: RelationshipTypeName; size?: number; length?: number; accessType?: number; directed?: boolean }) {
  const n = notationOf(type, { accessType: accessType as 0 | 1 | 2 | 3 | undefined, directed });
  const dash = n.line === 'dotted' ? '0.1 2.4' : n.line === 'dashed' ? '2.4 1.8' : undefined;
  const end = length - 1.5;
  return (
    <svg className="rel-glyph" width={(size * length) / 16} height={size} viewBox={`0 0 ${length} 16`} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-rel-glyph={type}>
      <path d={`M1.5 8H${end}`} strokeDasharray={dash} />
      {head(n.source, 1.5, -1)}
      {head(n.target, end, 1)}
    </svg>
  );
}
