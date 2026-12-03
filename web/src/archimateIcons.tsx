// ArchiMate 3.2 element glyphs: the standard's box-form icons, redrawn in umlaut's icon style
// (16-unit viewBox, 1.6 stroke, round caps and joins, no fill unless the symbol is solid).
// One glyph serves the tree, palette, dock, inspector and the corner of a node.
import type { CSSProperties, ReactNode } from 'react';
import type { ElementType, ElementTypeName, Layer } from './model';

/** Short radial strokes around a circle: gear teeth, wheel spokes. */
function rays(cx: number, cy: number, r1: number, r2: number, n: number, phase = 0): string {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = phase + (i * 2 * Math.PI) / n;
    const f = (v: number) => Math.round(v * 100) / 100;
    d += `M${f(cx + r1 * Math.cos(a))} ${f(cy + r1 * Math.sin(a))}L${f(cx + r2 * Math.cos(a))} ${f(cy + r2 * Math.sin(a))}`;
  }
  return d;
}

// Shared symbols: the standard uses the same icon for an aspect across layers.
const actor = <><circle cx="8" cy="3.4" r="1.9" /><path d="M8 5.3v4.9M3.8 7.4h8.4M8 10.2l-3.2 4.1M8 10.2l3.2 4.1" /></>;
const role = <><path d="M11.5 4.5H5a2 3.5 0 0 0 0 7h6.5" /><ellipse cx="11.5" cy="8" rx="2" ry="3.5" /></>;
const collaboration = <><circle cx="5.75" cy="8" r="4.25" /><circle cx="10.25" cy="8" r="4.25" /></>;
const iface = <><circle cx="10.5" cy="8" r="3.5" /><path d="M1.5 8H7" /></>;
const process = <path d="M1.5 5.5h7.5V2.8L14.5 8 9 13.2v-2.7H1.5z" />;
const fn = <path d="M2.5 6 8 2l5.5 4v8L8 10.6 2.5 14z" />;
const interaction = <path d="M7 2.5a5.5 5.5 0 0 0 0 11zM9 2.5a5.5 5.5 0 0 1 0 11z" />;
const event = <path d="M1.5 4h9.5a4 4 0 0 1 0 8H1.5L4 8z" />;
const service = <rect x="1.5" y="4.5" width="13" height="7" rx="3.5" />;
const object = <><rect x="2" y="3" width="12" height="10" rx="0.6" /><path d="M2 6.2h12" /></>;

/** Junction is a disc, solid for "and"; the hollow "or" variant is drawn by the caller. */
const junction = <circle cx="8" cy="8" r="3.5" fill="currentColor" />;

export const ELEMENT_GLYPHS: Record<ElementTypeName, ReactNode> = {
  // Strategy
  Resource: <><rect x="1.5" y="4.5" width="11" height="7" rx="1.6" /><path d="M14.5 6.8v2.4M4.5 6.8v2.4M7 6.8v2.4M9.5 6.8v2.4" /></>,
  Capability: <path d="M2.5 13.5h11V2.5H10v3.7H6.2v3.6H2.5zM6.2 9.8v3.7M10 6.2v7.3M6.2 9.8h7.3M10 6.2h3.5" />,
  ValueStream: <path d="M1.5 4h9.3L14.5 8l-3.7 4H1.5L5.2 8z" />,
  CourseOfAction: (
    <>
      <circle cx="10.2" cy="5.8" r="4" />
      <circle cx="10.2" cy="5.8" r="1.4" fill="currentColor" />
      <path d="M1.8 14.2c.4-2.4 2.2-3.6 4.6-4.6M4.5 8.6l2 1-1 2" />
    </>
  ),
  // Business
  BusinessActor: actor,
  BusinessRole: role,
  BusinessCollaboration: collaboration,
  BusinessInterface: iface,
  BusinessProcess: process,
  BusinessFunction: fn,
  BusinessInteraction: interaction,
  BusinessEvent: event,
  BusinessService: service,
  BusinessObject: object,
  Contract: <><rect x="2" y="3" width="12" height="10" rx="0.6" /><path d="M2 6.2h12M2 9.6h12" /></>,
  Representation: <path d="M2 3h12v8.6c-2-1.3-4-1.3-6 0s-4 1.3-6 0zM2 6.2h12" />,
  Product: <><rect x="2" y="3" width="12" height="10" rx="0.6" /><path d="M2 6.2h6.5V3" /></>,
  // Application
  ApplicationComponent: (
    <>
      <path d="M5.5 4.3V2.5h8v11h-8v-1.8M5.5 7.2v1.6" />
      <rect x="2.5" y="4.3" width="5" height="2.9" rx="0.4" />
      <rect x="2.5" y="8.8" width="5" height="2.9" rx="0.4" />
    </>
  ),
  ApplicationCollaboration: collaboration,
  ApplicationInterface: iface,
  ApplicationFunction: fn,
  ApplicationInteraction: interaction,
  ApplicationProcess: process,
  ApplicationEvent: event,
  ApplicationService: service,
  DataObject: object,
  // Technology
  Node: <path d="M1.5 5.5h9v9h-9zM1.5 5.5l3-3.5h10v9l-4 3.5M10.5 5.5 14.5 2" />,
  Device: <><rect x="2.5" y="2" width="11" height="7.5" rx="1" /><path d="M5 9.5 2 13.5h12l-3-4" /></>,
  SystemSoftware: <><circle cx="7" cy="9" r="4.5" /><path d="M5 5A4.5 4.5 0 1 1 11 11" /></>,
  TechnologyCollaboration: collaboration,
  TechnologyInterface: iface,
  Path: <path d="M4.5 5 1.5 8l3 3M11.5 5l3 3-3 3M4 8h1M7.5 8h1M11 8h1" />,
  CommunicationNetwork: (
    <>
      <path d="M5 4h9l-3 8H2z" />
      <circle cx="5" cy="4" r="1.4" fill="currentColor" />
      <circle cx="14" cy="4" r="1.4" fill="currentColor" />
      <circle cx="11" cy="12" r="1.4" fill="currentColor" />
      <circle cx="2" cy="12" r="1.4" fill="currentColor" />
    </>
  ),
  TechnologyFunction: fn,
  TechnologyProcess: process,
  TechnologyInteraction: interaction,
  TechnologyEvent: event,
  TechnologyService: service,
  Artifact: <path d="M3.5 1.5h6l3.5 3.5v9.5H3.5zM9.5 1.5V5H13" />,
  // Physical
  Equipment: (
    <>
      <circle cx="6" cy="10" r="2.4" />
      <path d={rays(6, 10, 2.4, 4.2, 8, Math.PI / 8)} />
      <circle cx="11.6" cy="4.4" r="1.4" />
      <path d={rays(11.6, 4.4, 1.4, 2.9, 6)} />
    </>
  ),
  Facility: <path d="M1.5 14V7.2l4 2.6V7.2l4 2.6V2h4v12z" />,
  DistributionNetwork: <path d="M4.2 4.8 1.5 8l2.7 3.2M11.8 4.8 14.5 8l-2.7 3.2M2.5 6.7h11M2.5 9.3h11" />,
  Material: <path d="M4.6 2.5h6.8L15 8l-3.6 5.5H4.6L1 8zM5.6 4.3h4.8M12.8 8.4l-1.9 3M3.2 8.4l1.9 3" />,
  // Motivation
  Stakeholder: role,
  Driver: (
    <>
      <circle cx="8" cy="8" r="4" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" />
      <path d={rays(8, 8, 1.6, 6.6, 8, Math.PI / 8)} />
    </>
  ),
  Assessment: <><circle cx="6.6" cy="6.6" r="4.3" /><path d="m9.8 9.8 4.4 4.4" /></>,
  Goal: <><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="3.4" /><circle cx="8" cy="8" r="0.9" fill="currentColor" /></>,
  Outcome: (
    <>
      <circle cx="7" cy="9" r="5.2" />
      <circle cx="7" cy="9" r="2.6" />
      <path d="M7 9 14.2 1.8M11.6 1.8v2.6h2.6" />
    </>
  ),
  Principle: <><rect x="3" y="2" width="10" height="12" rx="1.2" /><path d="M8 4.8v4.6M8 11.6v.01" /></>,
  Requirement: <path d="M5 4h9.5L11 12H1.5z" />,
  Constraint: <path d="M5 4h9.5L11 12H1.5zM8 4l-3.5 8" />,
  Meaning: <path d="M4.6 12.5a2.6 2.6 0 0 1-.5-5.2A3.2 3.2 0 0 1 10 5.6a2.6 2.6 0 0 1 3.5 3.1 1.9 1.9 0 0 1-.6 3.8z" />,
  Value: <ellipse cx="8" cy="8" rx="6.5" ry="4.2" />,
  // Implementation & Migration
  WorkPackage: <path d="M13.5 8a5.5 5.5 0 1 1-2-4.2M11.8 1.6l-.3 2.2 2.2.3" />,
  Deliverable: <path d="M2 3h12v8.6c-2-1.3-4-1.3-6 0s-4 1.3-6 0z" />,
  ImplementationEvent: event,
  Plateau: <path d="M5.5 4h9M3.5 8h9M1.5 12h9" />,
  Gap: <><circle cx="8" cy="8" r="4.6" /><path d="M1.5 6.4h13M1.5 9.6h13" /></>,
  // Other
  Location: <><path d="M8 14.5S3.3 9.9 3.3 6.4a4.7 4.7 0 0 1 9.4 0c0 3.5-4.7 8.1-4.7 8.1z" /><circle cx="8" cy="6.4" r="1.6" /></>,
  Grouping: <path d="M2 5.5v8h12v-8H7.5V3H2v2.5h5.5" strokeDasharray="2.6 2" />,
  Junction: junction,
};

/** The colour token of a layer. Location keeps the standard's orange, not the "other" grey. */
export function layerToken(t: Pick<ElementType, 'name' | 'layer'>): string {
  const key: Layer | 'location' = t.name === 'Location' ? 'location' : t.layer;
  return `var(--layer-${key}-fg)`;
}

/** An element type's glyph, `size` px, in the current text colour (set `color` on a parent). */
export function ArchimateGlyph({ type, size = 16, className, style }: { type: ElementTypeName; size?: number; className?: string; style?: CSSProperties }) {
  return (
    <svg
      className={className} style={style} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-glyph={type}
    >
      {ELEMENT_GLYPHS[type]}
    </svg>
  );
}
