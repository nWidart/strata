// The Appearance section of the inspector: Archi's Fill, Line, Font and Text property sections
// (`FillColorSection`, `LineSection`, `LineSection2`, `FontSection`, `TextAlignmentSection`,
// `DiagramConnectionLabelPositionSection`) for the selected diagram objects and connections.
// Each control shows the first selected item's value, as Archi's do, and sets every selected
// item in one undo step (`setStyle`). "Default" removes the value from the file.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ElementType, Layer, Style, StyleEdit, ViewConnection, ViewNode } from './model';
import { useWorkspace } from './workspaceState';

type Key = StyleEdit['key'];

/** What a part offers in Archi's Properties view (its `IObjectUIProvider.shouldExposeFeature`);
 *  the core refuses the rest. */
type Styled = 'object' | 'junction' | 'image' | 'connection';

const OFFERS: Record<Styled, readonly Key[] | 'all'> = {
  object: 'all',
  junction: ['fillColor', 'alpha', 'lineColor', 'lineAlpha', 'lineWidth', 'deriveLineColor'],
  image: ['alpha', 'lineAlpha', 'lineWidth'],
  connection: ['lineColor', 'lineWidth', 'font', 'fontColor', 'textAlignment', 'textPosition'],
};

/** Archi's inbuilt default fill colours (`AbstractArchimateElementUIProvider` and the other
 *  UI providers): what a colour picker starts from when the file has none. */
const LAYER_FILL: Record<Layer, string> = {
  strategy: '#f5deaa',
  business: '#ffffb5',
  application: '#b5ffff',
  technology: '#c9e7b7',
  physical: '#c9e7b7',
  motivation: '#ccccff',
  implementation: '#ffe0e0',
  other: '#ffffff',
};
const TYPE_FILL: Record<string, string> = { Location: '#edcfe2', Grouping: '#ffffff', Junction: '#000000' };
const KIND_FILL: Record<string, string> = { group: '#d2d7d7', note: '#ffffff', reference: '#dcebeb' };
/** `AbstractGraphicalObjectUIProvider.defaultLineColor`; connections are black. */
const OBJECT_LINE = '#5c5c5c';
const BLACK = '#000000';

interface Part {
  id: string;
  style: Style;
  styled: Styled;
  defaultFill: string;
  defaultLine: string;
}

function partOf(item: ViewNode | ViewConnection, elements: ElementType[]): Part | null {
  if ('source' in item) return { id: item.id, style: item.style, styled: 'connection', defaultFill: BLACK, defaultLine: BLACK };
  const t = item.kind === 'element' ? elements.find((e) => e.name === item.type) : undefined;
  const styled: Styled | null = item.type === 'DiagramModelImage'
    ? 'image'
    : t?.name === 'Junction'
      ? 'junction'
      : t || item.kind === 'group' || item.kind === 'note' || item.kind === 'reference'
        ? 'object'
        : null;
  if (!styled) return null;
  const defaultFill = (t && (TYPE_FILL[t.name] ?? LAYER_FILL[t.layer])) ?? KIND_FILL[item.kind] ?? '#ffffff';
  return { id: item.id, style: item.style, styled, defaultFill, defaultLine: OBJECT_LINE };
}

const offers = (p: Part, key: Key) => {
  const o = OFFERS[p.styled];
  return o === 'all' || o.includes(key);
};

/** An SWT FontData string's name, height in points and style bits (1 bold, 2 italic). */
function parseFontData(font: string | undefined) {
  const [, name = '', height = '', style = ''] = (font ?? '').split('|');
  const points = Number.parseFloat(height);
  return { name, points: Number.isFinite(points) && points > 0 ? points : null, style: Number.parseInt(style, 10) || 0 };
}

/** A font as SWT's `FontData(String)` reads it, without platform data, so it means the same
 *  on every platform. Archi's default font is 9 pt. */
const fontData = (name: string, points: number, style: number) => `1|${name || 'Arial'}|${points.toFixed(1)}|${style}|`;

/** A colour well (the platform's colour picker) and its Default button. The edit is made when
 *  the picker closes (`change`), not on every move inside it. */
function ColourRow({ label, value, fallback, isDefault, disabled, onPick, onDefault, children }: {
  label: string;
  value: string | undefined;
  fallback: string;
  isDefault: boolean;
  disabled?: boolean;
  onPick(colour: string): void;
  onDefault(): void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    const input = ref.current;
    if (!input) return;
    const changed = () => pick.current(input.value);
    input.addEventListener('change', changed);
    return () => input.removeEventListener('change', changed);
  }, []);
  const shown = (value ?? fallback).toLowerCase();
  // Follow the file (an undo, another selection) without remounting the well.
  useEffect(() => {
    if (ref.current) ref.current.value = shown;
  }, [shown]);
  return (
    <div className="insp-style-row">
      <span className="insp-label">{label}</span>
      <div className="insp-style-controls">
        <input
          ref={ref}
          type="color"
          className="insp-colour"
          defaultValue={shown}
          aria-label={label}
          disabled={disabled}
          data-tip={isDefault ? `${label}: default` : `${label}: ${shown}`}
        />
        <button className="btn small insp-default" disabled={disabled || isDefault} onClick={onDefault} aria-label={`Default ${label.toLowerCase()}`} data-tip={`Use the default ${label.toLowerCase()}`}>
          Default
        </button>
        {children}
      </div>
    </div>
  );
}

function SelectRow({ label, value, options, onChange }: { label: string; value: number; options: [number, string][]; onChange(v: number): void }) {
  return (
    <label className="insp-style-row">
      <span className="insp-label">{label}</span>
      <div className="insp-style-controls">
        <select className="insp-select" value={value} aria-label={label} onChange={(e) => onChange(Number(e.currentTarget.value))}>
          {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
        </select>
      </div>
    </label>
  );
}

/** A number committed when the field loses focus or on Enter; Esc puts the value back. */
function NumberField({ label, value, min, max, step, onCommit, className = 'insp-number' }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit(v: number): void;
  className?: string;
}) {
  const commit = (text: string) => {
    const v = Number(text);
    if (text.trim() === '' || !Number.isFinite(v)) return false;
    const clamped = Math.min(max, Math.max(min, v));
    if (clamped !== value) onCommit(clamped);
    return true;
  };
  return (
    <input
      key={value}
      type="number"
      className={className}
      defaultValue={value}
      min={min}
      max={max}
      step={step}
      aria-label={label}
      onBlur={(e) => { if (!commit(e.currentTarget.value)) e.currentTarget.value = String(value); }}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          e.preventDefault();
          e.currentTarget.value = String(value);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function Segmented({ label, value, options, onChange }: { label: string; value: number; options: [number, string][]; onChange(v: number): void }) {
  return (
    <div className="insp-style-row">
      <span className="insp-label" id={`insp-${label.toLowerCase().replace(/\s+/g, '-')}`}>{label}</span>
      <div className="insp-style-controls">
        <div className="segmented" role="radiogroup" aria-labelledby={`insp-${label.toLowerCase().replace(/\s+/g, '-')}`}>
          {options.map(([v, text]) => (
            <button key={v} role="radio" aria-checked={value === v} className={value === v ? 'on' : undefined} onClick={() => { if (v !== value) onChange(v); }}>
              {text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const GRADIENT: [number, string][] = [[-1, 'None'], [0, 'Top'], [1, 'Left'], [2, 'Right'], [3, 'Bottom']];
const LINE_WIDTH: [number, string][] = [[1, 'Normal'], [2, 'Medium'], [3, 'Heavy']];
const ALIGNMENT: [number, string][] = [[1, 'Left'], [2, 'Centre'], [4, 'Right']];
const OBJECT_POSITION: [number, string][] = [[0, 'Top'], [1, 'Middle'], [2, 'Bottom']];
const CONNECTION_POSITION: [number, string][] = [[0, 'Source'], [1, 'Middle'], [2, 'Target']];

/** The appearance of the selected objects and connections. Shows the controls every one of
 *  them offers; nothing when they share none. */
export function AppearanceSection({ nodes = [], connections = [] }: { nodes?: ViewNode[]; connections?: ViewConnection[] }) {
  const { run, mm } = useWorkspace();
  const [open, setOpen] = useState(true);
  const parts = [...nodes, ...connections].map((i) => partOf(i, mm.elements));
  if (parts.length === 0 || parts.some((p) => !p)) return null;
  const all = parts as Part[];
  const first = all[0];
  const s = first.style;
  const has = (key: Key) => all.every((p) => offers(p, key));
  const set = (style: StyleEdit) => run({ type: 'setStyle', ids: all.map((p) => p.id), style });
  const unset = (key: Key) => all.every((p) => p.style[key] === undefined);
  const objects = all.every((p) => p.styled !== 'connection');
  const onlyConnections = all.every((p) => p.styled === 'connection');
  // An object's line follows its fill unless it stops deriving it; then its line colour shows.
  const derives = objects && s.deriveLineColor !== false;
  const font = parseFontData(s.font);
  const points = font.points ?? 9;
  const setFont = (name: string, pts: number, style: number) => set({ key: 'font', value: fontData(name, pts, style) });
  const rows: ReactNode[] = [];
  if (has('fillColor')) {
    rows.push(
      <ColourRow key="fill" label="Fill colour" value={s.fillColor} fallback={first.defaultFill} isDefault={unset('fillColor')}
        onPick={(c) => set({ key: 'fillColor', value: c })} onDefault={() => set({ key: 'fillColor', value: null })} />,
    );
  }
  if (has('gradient')) {
    rows.push(<SelectRow key="gradient" label="Gradient" value={s.gradient ?? -1} options={GRADIENT} onChange={(v) => set({ key: 'gradient', value: v })} />);
  }
  if (has('alpha')) {
    rows.push(
      <div key="alpha" className="insp-style-row">
        <span className="insp-label">Opacity</span>
        <div className="insp-style-controls">
          <NumberField label="Opacity" value={s.alpha ?? 255} min={0} max={255} step={5} onCommit={(v) => set({ key: 'alpha', value: v })} />
        </div>
      </div>,
    );
  }
  if (has('lineColor')) {
    rows.push(
      <ColourRow key="line" label="Line colour" value={derives ? undefined : s.lineColor} fallback={first.defaultLine}
        isDefault={derives || unset('lineColor')} disabled={derives}
        onPick={(c) => set({ key: 'lineColor', value: c })} onDefault={() => set({ key: 'lineColor', value: null })}>
        {objects && has('deriveLineColor') && (
          <label className="insp-check" data-tip="Draw the line in a darker shade of the fill colour, as Archi does by default">
            <input type="checkbox" checked={derives} onChange={(e) => set({ key: 'deriveLineColor', value: e.currentTarget.checked ? null : false })} />
            From fill
          </label>
        )}
      </ColourRow>,
    );
  }
  if (has('lineWidth')) {
    rows.push(<SelectRow key="width" label="Line width" value={Math.min(3, Math.max(1, s.lineWidth ?? 1))} options={LINE_WIDTH} onChange={(v) => set({ key: 'lineWidth', value: v })} />);
  }
  if (has('lineAlpha')) {
    rows.push(
      <div key="lineAlpha" className="insp-style-row">
        <span className="insp-label">Line opacity</span>
        <div className="insp-style-controls">
          <NumberField label="Line opacity" value={s.lineAlpha ?? 255} min={0} max={255} step={5} onCommit={(v) => set({ key: 'lineAlpha', value: v })} />
        </div>
      </div>,
    );
  }
  if (has('font')) {
    rows.push(
      <div key="font" className="insp-style-row">
        <span className="insp-label">Font</span>
        <div className="insp-style-controls insp-font">
          <input
            key={font.name}
            className="insp-font-name"
            defaultValue={font.name}
            placeholder="Default"
            aria-label="Font name"
            spellCheck={false}
            onBlur={(e) => { const v = e.currentTarget.value.trim().replace(/\|/g, ''); if (v && v !== font.name) setFont(v, points, font.style); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.value = font.name; e.currentTarget.blur(); }
            }}
          />
          <NumberField label="Font size" className="insp-number small" value={points} min={4} max={72} step={1} onCommit={(v) => setFont(font.name, v, font.style)} />
          <button className={`icon-btn insp-toggle${font.style & 1 ? ' on' : ''}`} aria-pressed={(font.style & 1) !== 0} aria-label="Bold" data-tip="Bold" onClick={() => setFont(font.name, points, font.style ^ 1)}>
            <b>B</b>
          </button>
          <button className={`icon-btn insp-toggle${font.style & 2 ? ' on' : ''}`} aria-pressed={(font.style & 2) !== 0} aria-label="Italic" data-tip="Italic" onClick={() => setFont(font.name, points, font.style ^ 2)}>
            <i>I</i>
          </button>
          <button className="btn small insp-default" disabled={unset('font')} onClick={() => set({ key: 'font', value: null })} aria-label="Default font" data-tip="Use the default font">Default</button>
        </div>
      </div>,
    );
  }
  if (has('fontColor')) {
    rows.push(
      <ColourRow key="fontColour" label="Font colour" value={s.fontColor} fallback={BLACK} isDefault={unset('fontColor')}
        onPick={(c) => set({ key: 'fontColor', value: c })} onDefault={() => set({ key: 'fontColor', value: null })} />,
    );
  }
  if (has('textAlignment') && (objects || onlyConnections)) {
    rows.push(<Segmented key="align" label="Alignment" value={s.textAlignment ?? 2} options={ALIGNMENT} onChange={(v) => set({ key: 'textAlignment', value: v })} />);
  }
  // A connection's label sits along the line, an object's inside the box: no shared control.
  if (has('textPosition') && (objects || onlyConnections)) {
    rows.push(
      <Segmented key="position" label="Position" value={s.textPosition ?? (onlyConnections ? 1 : 0)} options={onlyConnections ? CONNECTION_POSITION : OBJECT_POSITION}
        onChange={(v) => set({ key: 'textPosition', value: v })} />,
    );
  }
  if (rows.length === 0) return null;
  return (
    <section className="insp-section" aria-label="Appearance">
      <button className="insp-heading" aria-expanded={open} onClick={() => setOpen(!open)}>Appearance</button>
      {open && <div className="insp-body insp-style">{rows}</div>}
    </section>
  );
}
