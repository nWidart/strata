// The notation sheet: every element glyph, element box, special shape and relationship line the
// canvas draws, in the current theme. Reviewed before any canvas work (POC-PLAN.md, M0).
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import { metamodel } from './core';
import { BackIcon, LogoMark } from './icons';
import type { ElementType, ElementTypeName, Layer, RelationshipType } from './model';
import { ACCESS_TYPES, MarkerDefs, notationOf, RelationshipLine, type Head, type Notation, type RelationshipAttrs } from './relationships';
import { ElementNode, FigurePreview, GroupFrame, GroupingFrame, JunctionDisc, NoteShape, ViewReference } from './shapes';
import { ThemeToggle } from './ThemeToggle';
import { useTheme } from './theme';

export function NotationSheet({ onBack }: { onBack?(): void }) {
  const mm = metamodel();
  const layers = mm.layers.map((l) => ({ ...l, elements: mm.elements.filter((e) => e.layer === l.id) }));
  const type = (name: ElementTypeName) => mm.elements.find((e) => e.name === name)!;
  return (
    <div className="sheet-page">
      <header className="toolbar sheet-toolbar">
        {onBack && (
          <button className="icon-btn back" onClick={onBack} aria-label="Back" title="Back">
            <BackIcon />
          </button>
        )}
        <LogoMark />
        <span className="brand">strata</span>
        <span className="toolbar-sep" />
        <span className="crumb">Notation sheet</span>
        <span className="spacer" />
        <span className="muted">ArchiMate 3.2 · {mm.elements.length} element types · {mm.relationships.length} relationships</span>
        <ThemeToggle />
      </header>
      <MarkerDefs />
      <main className="sheet">
        <div className="sheet-intro">
          <h1>Notation</h1>
          <p>
            Every element, shape and relationship the canvas draws. Colour marks the layer, the glyph names the type, and
            the corners name the aspect: square for structure, rounded for behaviour, cut for motivation.
          </p>
        </div>

        <Section id="elements" title="Elements" note="Box form at Archi's default size, 120 × 55.">
          {layers.map((l) => (
            <div className="layer-group" key={l.id} data-layer-group={l.id}>
              <LayerHeading layer={l.id} label={l.label} count={l.elements.length} />
              <div className="canvas-panel node-grid">
                {l.elements.map((e) => <ElementNode key={e.name} type={e} />)}
              </div>
            </div>
          ))}
        </Section>

        <Section id="figures" title="Alternate figures" note="Each element in box form and as Archi's alternate figure (a diagram object's figure type 1), at 120 × 55. Junction has none.">
          {layers.map((l) => {
            const types = l.elements.filter((e) => e.alternateFigure);
            if (!types.length) return null;
            return (
              <div className="layer-group" key={l.id} data-figure-group={l.id}>
                <LayerHeading layer={l.id} label={l.label} count={types.length} />
                <div className="canvas-panel figure-grid">
                  {types.map((e) => (
                    <div className="figure-pair" key={e.name} data-alt-figure={e.name}>
                      <FigurePreview type={e} figure={0} label={e.label} />
                      <FigurePreview type={e} figure={1} label={e.label} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </Section>

        <Section id="glyphs" title="Glyphs" note="16-unit grid, 1.6 stroke, round caps. Each at 32 px and at 16 px, the size on nodes and in the tree.">
          <div className="glyph-grid">
            {mm.elements.map((e) => (
              <div className="glyph-tile" key={e.name} style={{ '--layer': layerToken(e) } as CSSProperties} data-glyph-tile={e.name}>
                <div className="glyph-pair">
                  <ArchimateGlyph type={e.name} size={32} />
                  <ArchimateGlyph type={e.name} size={16} />
                </div>
                <span className="glyph-name">{e.label}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section id="shapes" title="Special shapes" note="Containers, notes, view references and junctions.">
          <div className="canvas-panel shape-grid">
            <Figure caption="Grouping" detail="ArchiMate element · dashed frame">
              <GroupingFrame type={type('Grouping')} label="Customer journey" width={300} height={150} />
              <div className="nested" style={{ left: 22, top: 52 }}><ElementNode type={type('BusinessProcess')} label="Handle claim" /></div>
              <div className="nested" style={{ left: 162, top: 52 }}><ElementNode type={type('BusinessEvent')} label="Claim received" /></div>
            </Figure>
            <Figure caption="Group" detail="Diagram container · solid frame">
              <GroupFrame label="Back office" width={300} height={150} />
              <div className="nested" style={{ left: 22, top: 52 }}><ElementNode type={type('ApplicationComponent')} label="CRM system" /></div>
              <div className="nested" style={{ left: 162, top: 52 }}><ElementNode type={type('DataObject')} label="Customer file" /></div>
            </Figure>
            <Figure caption="Note" detail="Free text · folded corner">
              <NoteShape width={210} height={90}>Claims over €10,000 need a second review before payment.</NoteShape>
            </Figure>
            <Figure caption="View reference" detail="Opens another view">
              <ViewReference label="Claims handling" width={150} height={55} />
            </Figure>
            <Figure caption="Junction" detail="And (solid) · Or (hollow)">
              <JunctionDemo />
            </Figure>
          </div>
        </Section>

        <Section id="relationships" title="Relationships" note="Line style and the marker at each end. Source on the left, target on the right.">
          <div className="rel-list">
            {mm.relationships.map((r) => <RelationshipRow key={r.name} type={r} />)}
          </div>
        </Section>

        <Section id="colours" title="Layer colours" note="One hue token per layer and theme; fill and border are mixed from it. Contrast is measured live against the node fill (WCAG: 4.5 for text, 3 for glyphs).">
          <ColourTable layers={layers} />
        </Section>
      </main>
    </div>
  );
}

function Section({ id, title, note, children }: { id: string; title: string; note: string; children: ReactNode }) {
  return (
    <section className="sheet-section" id={id} aria-labelledby={`${id}-title`}>
      <div className="section-head">
        <h2 id={`${id}-title`}>{title}</h2>
        <p>{note}</p>
      </div>
      {children}
    </section>
  );
}

function LayerHeading({ layer, label, count }: { layer: Layer; label: string; count: number }) {
  return (
    <h3 className="layer-heading" style={{ '--layer': `var(--layer-${layer}-fg)` } as CSSProperties}>
      <span className="layer-swatch" />
      {label}
      <span className="layer-count">{count}</span>
    </h3>
  );
}

function Figure({ caption, detail, children }: { caption: string; detail: string; children: ReactNode }) {
  return (
    <figure className="shape-figure">
      <div className="shape-stage">{children}</div>
      <figcaption>
        <strong>{caption}</strong>
        <span>{detail}</span>
      </figcaption>
    </figure>
  );
}

/** Two triggering lines merging in an "and" junction, and two splitting from an "or" junction. */
function JunctionDemo() {
  const and = notationOf('TriggeringRelationship');
  return (
    <div className="junction-demo">
      <svg width={230} height={110} viewBox="0 0 230 110" className="rel-svg" aria-hidden="true">
        <RelationshipLine notation={{ ...and, target: 'none' }} x1={4} y1={14} x2={53} y2={30} />
        <RelationshipLine notation={{ ...and, target: 'none' }} x1={4} y1={46} x2={53} y2={30} />
        <RelationshipLine notation={and} x1={67} y1={30} x2={110} y2={30} />
        <RelationshipLine notation={{ ...and, target: 'none' }} x1={120} y1={80} x2={169} y2={80} />
        <RelationshipLine notation={and} x1={183} y1={80} x2={226} y2={64} />
        <RelationshipLine notation={and} x1={183} y1={80} x2={226} y2={96} />
      </svg>
      <span className="junction-at" style={{ left: 53, top: 23 }}><JunctionDisc /></span>
      <span className="junction-at" style={{ left: 169, top: 73 }}><JunctionDisc or /></span>
    </div>
  );
}

const HEAD_LABELS: Record<Head, string> = {
  none: 'none', diamondFilled: 'filled diamond', diamondHollow: 'hollow diamond', dot: 'dot', arrowFilled: 'filled arrow',
  triangleHollow: 'hollow triangle', arrowOpen: 'open arrow', arrowSmall: 'small open arrow', halfArrow: 'half arrow',
};

function describe(n: Notation) {
  const ends = [n.source !== 'none' && `${HEAD_LABELS[n.source]} at source`, n.target !== 'none' && `${HEAD_LABELS[n.target]} at target`].filter(Boolean);
  const line = n.line[0].toUpperCase() + n.line.slice(1);
  return ends.length ? `${line} line, ${ends.join(', ')}` : `${line} line, no markers`;
}

interface Variant {
  label?: string;
  attrs?: RelationshipAttrs;
  strength?: string;
}

const VARIANTS: Partial<Record<RelationshipType['name'], Variant[]>> = {
  AccessRelationship: [
    { label: 'write (default)', attrs: { accessType: ACCESS_TYPES.write } },
    { label: 'read', attrs: { accessType: ACCESS_TYPES.read } },
    { label: 'read/write', attrs: { accessType: ACCESS_TYPES.readWrite } },
    { label: 'access', attrs: { accessType: ACCESS_TYPES.access } },
  ],
  AssociationRelationship: [{ label: 'undirected' }, { label: 'directed', attrs: { directed: true } }],
  InfluenceRelationship: [{ label: 'strength +', strength: '+' }, { label: 'strength −−', strength: '−−' }, { label: 'no strength' }],
};

function RelationshipRow({ type }: { type: RelationshipType }) {
  const variants = VARIANTS[type.name] ?? [{}];
  return (
    <div className="rel-row" data-relationship={type.name}>
      <div className="rel-name">
        <strong>{type.label}</strong>
        <span>{describe(notationOf(type.name, variants[0].attrs))}</span>
      </div>
      <div className="rel-variants">
        {variants.map((v, i) => (
          <figure className="rel-variant" key={i}>
            <svg width={176} height={40} viewBox="0 0 176 40" className="rel-svg" aria-label={`${type.label}${v.label ? `, ${v.label}` : ''}`}>
              <rect className="am-stub" x={0.5} y={8.5} width={38} height={23} rx={3} />
              <rect className="am-stub" x={137.5} y={8.5} width={38} height={23} rx={3} />
              <RelationshipLine notation={notationOf(type.name, v.attrs)} x1={39} y1={20} x2={137} y2={20} label={v.strength} />
            </svg>
            {v.label && <figcaption>{v.label}</figcaption>}
          </figure>
        ))}
      </div>
    </div>
  );
}

// ---- Live contrast table ----

type Rgb = [number, number, number];

/** Resolves any CSS colour (color-mix, oklab, …) to sRGB bytes by painting it. */
function toRgb(css: string, ctx: CanvasRenderingContext2D): Rgb {
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = '#000';
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

interface Measured {
  key: string;
  hue: string;
  fill: string;
  label: number;
  glyph: number;
}

function ColourTable({ layers }: { layers: { id: Layer; label: string; elements: ElementType[] }[] }) {
  const { theme } = useTheme();
  const probes = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<Measured[]>([]);
  // One row per colour token: each layer, plus Location, which has its own hue in "other".
  const keys = layers.map((l) => ({ key: l.id as string, label: l.label, sample: l.elements[0] }));
  const location = layers.find((l) => l.id === 'other')!.elements.find((e) => e.name === 'Location')!;
  keys.splice(keys.length - 1, 0, { key: 'location', label: 'Location', sample: location });

  useLayoutEffect(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const out: Measured[] = [];
    for (const node of probes.current?.querySelectorAll<HTMLElement>('.am-node') ?? []) {
      const s = getComputedStyle(node);
      const fill = toRgb(s.backgroundColor, ctx);
      const label = toRgb(getComputedStyle(node.querySelector('.am-label')!).color, ctx);
      const glyph = toRgb(getComputedStyle(node.querySelector('.am-glyph')!).color, ctx);
      const hue = toRgb(s.getPropertyValue('--layer').trim() || 'transparent', ctx);
      out.push({ key: node.dataset.key!, hue: hex(hue), fill: hex(fill), label: contrast(label, fill), glyph: contrast(glyph, fill) });
    }
    setRows(out);
  }, [theme]);

  return (
    <>
      <div className="colour-probes" ref={probes} aria-hidden="true">
        {keys.map((k) => (
          <div key={k.key} className="am-node" data-key={k.key} data-layer={k.key} style={{ '--layer': `var(--layer-${k.key}-fg)` } as CSSProperties}>
            <ArchimateGlyph type={k.sample.name} className="am-glyph" />
            <span className="am-label">x</span>
          </div>
        ))}
      </div>
      <table className="colour-table">
        <thead>
          <tr><th>Layer</th><th>Token</th><th>Hue</th><th>Fill</th><th>Label</th><th>Glyph</th></tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const m = rows.find((r) => r.key === k.key);
            return (
              <tr key={k.key} style={{ '--layer': `var(--layer-${k.key}-fg)` } as CSSProperties}>
                <td><span className="layer-swatch" /> {k.label}</td>
                <td className="mono">--layer-{k.key}-fg</td>
                <td className="mono">{m?.hue}</td>
                <td className="mono">{m?.fill}</td>
                <td className={m && m.label < 4.5 ? 'fail' : undefined}>{m ? m.label.toFixed(1) : ''}</td>
                <td className={m && m.glyph < 3 ? 'fail' : undefined}>{m ? m.glyph.toFixed(1) : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
