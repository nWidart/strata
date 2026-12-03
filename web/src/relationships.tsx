// How each ArchiMate relationship is drawn: line style and the marker at each end. Marker shapes
// point toward +x with the tip at refX; `auto-start-reverse` flips them at the source end (the
// pattern of umlaut's edges.tsx).
import type { ReactNode } from 'react';
import type { RelationshipTypeName } from './model';

export type Head =
  | 'none' | 'diamondFilled' | 'diamondHollow' | 'dot' | 'arrowFilled' | 'triangleHollow' | 'arrowOpen' | 'arrowSmall' | 'halfArrow';

export type LineStyle = 'solid' | 'dashed' | 'dotted';

export interface Notation {
  line: LineStyle;
  /** stroke-dasharray for dashed and dotted lines. */
  dash?: string;
  source: Head;
  target: Head;
}

/** `accessType` in the file (Archi's IAccessRelationship); absent means write. */
export const ACCESS_TYPES = { write: 0, read: 1, access: 2, readWrite: 3 } as const;
export type AccessType = (typeof ACCESS_TYPES)[keyof typeof ACCESS_TYPES];

export interface RelationshipAttrs {
  accessType?: AccessType;
  directed?: boolean;
}

const DASH = { realization: '4.5 3', dashed: '6 4', dotted: '0.1 3.2' };

export function notationOf(type: RelationshipTypeName, attrs: RelationshipAttrs = {}): Notation {
  switch (type) {
    case 'CompositionRelationship': return { line: 'solid', source: 'diamondFilled', target: 'none' };
    case 'AggregationRelationship': return { line: 'solid', source: 'diamondHollow', target: 'none' };
    case 'AssignmentRelationship': return { line: 'solid', source: 'dot', target: 'arrowFilled' };
    case 'RealizationRelationship': return { line: 'dashed', dash: DASH.realization, source: 'none', target: 'triangleHollow' };
    case 'ServingRelationship': return { line: 'solid', source: 'none', target: 'arrowOpen' };
    case 'AccessRelationship': {
      const a = attrs.accessType ?? ACCESS_TYPES.write;
      return {
        line: 'dotted', dash: DASH.dotted,
        source: a === ACCESS_TYPES.read || a === ACCESS_TYPES.readWrite ? 'arrowSmall' : 'none',
        target: a === ACCESS_TYPES.write || a === ACCESS_TYPES.readWrite ? 'arrowSmall' : 'none',
      };
    }
    case 'InfluenceRelationship': return { line: 'dashed', dash: DASH.dashed, source: 'none', target: 'arrowOpen' };
    case 'TriggeringRelationship': return { line: 'solid', source: 'none', target: 'arrowFilled' };
    case 'FlowRelationship': return { line: 'dashed', dash: DASH.dashed, source: 'none', target: 'arrowFilled' };
    case 'SpecializationRelationship': return { line: 'solid', source: 'none', target: 'triangleHollow' };
    case 'AssociationRelationship': return { line: 'solid', source: 'none', target: attrs.directed ? 'halfArrow' : 'none' };
  }
}

interface HeadShape {
  /** Marker box, from -1 -1 so strokes at the edges are not clipped. */
  box: [number, number];
  /** The tip, where the line ends. */
  ref: [number, number];
  draw: (color: string, bg: string) => ReactNode;
}

const HEADS: Record<Exclude<Head, 'none'>, HeadShape> = {
  diamondFilled: { box: [18, 12], ref: [16, 5], draw: (c) => <path d="M0,5 L8,0 L16,5 L8,10 Z" fill={c} /> },
  diamondHollow: { box: [18, 12], ref: [16, 5], draw: (_, bg) => <path d="M0,5 L8,0 L16,5 L8,10 Z" fill={bg} /> },
  dot: { box: [10, 10], ref: [8, 4], draw: (c) => <circle cx={4} cy={4} r={4} fill={c} stroke="none" /> },
  arrowFilled: { box: [13, 12], ref: [11, 5], draw: (c) => <path d="M0,0 L11,5 L0,10 Z" fill={c} /> },
  triangleHollow: { box: [15, 15], ref: [13, 6.5], draw: (_, bg) => <path d="M0,0 L13,6.5 L0,13 Z" fill={bg} /> },
  arrowOpen: { box: [12, 12], ref: [10, 5], draw: () => <path d="M0,0 L10,5 L0,10" fill="none" /> },
  arrowSmall: { box: [10, 10], ref: [8, 4], draw: () => <path d="M0,0 L8,4 L0,8" fill="none" /> },
  halfArrow: { box: [12, 7], ref: [10, 5], draw: () => <path d="M0,0 L10,5" fill="none" /> },
};

/** The marker definitions every relationship line refers to; render once per page (once per
 *  `suffix`: the canvas adds an accent set for selected connections). */
export function MarkerDefs({ color = 'var(--edge)', bg = 'var(--marker-bg)', suffix = '' }: { color?: string; bg?: string; suffix?: string }) {
  return (
    <svg className="am-marker-defs" aria-hidden="true">
      <defs>
        {Object.entries(HEADS).map(([head, { box: [w, h], ref: [x, y], draw }]) => (
          <marker
            key={head} id={`am-${head}${suffix}`} markerUnits="userSpaceOnUse" orient="auto-start-reverse"
            viewBox={`-1 -1 ${w} ${h}`} refX={x} refY={y} markerWidth={w} markerHeight={h}
          >
            <g stroke={color} strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round">{draw(color, bg)}</g>
          </marker>
        ))}
      </defs>
    </svg>
  );
}

const marker = (h: Head) => (h === 'none' ? undefined : `url(#am-${h})`);

/** One relationship line from (x1, y1) to (x2, y2), with its markers and an optional mid label. */
export function RelationshipLine({ notation, x1, y1, x2, y2, label }: { notation: Notation; x1: number; y1: number; x2: number; y2: number; label?: string }) {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  return (
    <g className="am-rel">
      <path
        d={`M${x1},${y1} L${x2},${y2}`}
        className={`am-rel-line ${notation.line}`}
        strokeDasharray={notation.dash}
        markerStart={marker(notation.source)}
        markerEnd={marker(notation.target)}
      />
      {label && (
        <g className="am-rel-label" transform={`translate(${mx},${my - 13})`}>
          <rect x={-11} y={-8} width={22} height={16} rx={8} />
          <text textAnchor="middle" dominantBaseline="central">{label}</text>
        </g>
      )}
    </g>
  );
}
