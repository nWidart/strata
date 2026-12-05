// The Export dialog (PLAN.md §11, E0's design): what to export at the top, the format on the
// left, its settings in the middle, a live preview with the output's size on the right, and where
// it goes in the footer, which also shows progress and errors. Settings are remembered per model
// and per format as they change; nothing is written until Export.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { keyLabel } from './actions';
import { drawOptions, encode, exportableViews, fileName, fitScope, FORMATS, formatInfo, loadRemembered, runExport, saveRemembered, zipNames, type ExportResult, type Format, type ImageSettings, type Remembered, type Scope } from './exporting';
import { baseName, type Host } from './host';
import { CloseIcon } from './icons';
import { drawView, embedFonts, pngLimit, pngSize, viewName, type Drawing } from './imageExport';
import { formatBytes } from './library';
import type { ViewData } from './model';
import type { Theme } from './theme';
import { useWorkspace } from './workspaceState';

type Status =
  | { kind: 'ready' }
  | { kind: 'busy'; done: number; total: number; name: string }
  | { kind: 'error'; message: string };

/** The preview's picture: the drawing and its SVG (fonts inside) as a URL, or why there is none. */
type Picture = { drawing: Drawing; url: string } | { error: string };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ExportDialog({ view, selection, theme, host, onDone, onClose }: {
  /** The active ArchiMate view, if any. */
  view: ViewData | null;
  /** The selected objects in it. */
  selection: readonly string[];
  theme: Theme;
  host: Host;
  onDone(result: ExportResult): void;
  onClose(): void;
}) {
  const ws = useWorkspace();
  const modelId = ws.model.summary.id;
  const modelName = ws.model.summary.name || 'Model';
  const ref = useRef<HTMLDialogElement>(null);
  const [remembered, setRemembered] = useState<Remembered>(() => {
    const r = loadRemembered(modelId);
    // Open on what fits: the remembered scope when it applies here.
    return { ...r, scope: fitScope(r.scope, view, selection) ?? 'views' };
  });
  const [status, setStatus] = useState<Status>({ kind: 'ready' });
  const [picture, setPicture] = useState<Picture | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [views] = useState(() => exportableViews(ws));
  const { format, scope } = remembered;
  const settings = remembered.settings[format];
  const { colours, margin, transparent, scale, embedFonts: embed } = settings;
  const ids = useId();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    d?.querySelector<HTMLButtonElement>('.export-go')?.focus();
  }, []);

  /** Changes and remembers the choices. `last` and the folder change only by exporting, which
   *  closes the dialog, so what is shown is what is stored. */
  const update = (change: Partial<Remembered>) => {
    const next = { ...remembered, ...change };
    setRemembered(next);
    saveRemembered(modelId, next);
  };
  const set = (change: Partial<ImageSettings>) => update({ settings: { ...remembered.settings, [format]: { ...settings, ...change } } });

  // The picture follows what changes the drawing, drawn after a pause in typing or dragging.
  useEffect(() => {
    if (scope === 'views' || !view) return;
    let live = true;
    let url: string | null = null;
    const timer = setTimeout(async () => {
      try {
        const drawing = await drawView(ws, view, drawOptions({ colours, margin, transparent }, theme, scope === 'selection' ? selection : undefined));
        const shown = await embedFonts(drawing.svg);
        if (!live) return;
        url = URL.createObjectURL(new Blob([shown], { type: 'image/svg+xml' }));
        setPicture({ drawing, url });
      } catch (e) {
        if (live) setPicture({ error: message(e) });
      }
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
      if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000);
    };
  }, [ws, view, selection, scope, colours, margin, transparent, theme]);

  const drawing = picture && 'drawing' in picture ? picture.drawing : null;
  const limit = drawing && format === 'png' ? pngLimit(drawing, scale) : null;
  const px = drawing && (format === 'png' ? pngSize(drawing, scale) : { width: Math.round(drawing.width), height: Math.round(drawing.height) });
  // The file's size: the picture encoded as the format, after a pause.
  useEffect(() => {
    setBytes(null);
    if (!drawing || limit) return;
    let live = true;
    const timer = setTimeout(() => {
      encode(drawing, format, { scale, embedFonts: embed }).then((b) => { if (live) setBytes(b.length); }, () => {});
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [drawing, limit, format, scale, embed]);

  const name = fileName(modelName, format, scope, view);
  const busy = status.kind === 'busy';
  const go = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setStatus({ kind: 'busy', done: 0, total: scope === 'views' ? views.length : 1, name: '' });
    try {
      const result = await runExport(ws, host, { format, scope, settings, view, selection, theme },
        (done, total, n) => setStatus({ kind: 'busy', done, total, name: n }), controller.signal);
      if (controller.signal.aborted) return;
      if (result) onDone(result);
      else setStatus({ kind: 'ready' });
    } catch (e) {
      if (controller.signal.aborted) setStatus({ kind: 'ready' });
      else setStatus({ kind: 'error', message: message(e) });
    }
  };
  const cancel = () => {
    if (busy) {
      abort.current?.abort();
      setStatus({ kind: 'ready' });
    } else onClose();
  };
  const changeFolder = async () => {
    const folder = await host.pickFolder?.();
    if (folder) update({ folder });
  };

  const scopes: [Scope, string, boolean][] = [
    ['view', 'This view', !!view],
    ['selection', `Selection${selection.length ? ` (${selection.length})` : ''}`, selection.length > 0],
    ['views', `All views (${views.length})`, views.length > 0],
  ];
  const dark = colours === 'theme' && theme === 'dark';
  const solid = dark ? 'The canvas’s colour' : 'White';

  return (
    <dialog
      ref={ref}
      className="export-dialog"
      aria-labelledby={`${ids}-title`}
      onCancel={(e) => { e.preventDefault(); cancel(); }}
      onClick={(e) => { if (e.target === ref.current && !busy) onClose(); }}
    >
      <div className="export-head">
        <h2 id={`${ids}-title`}>Export</h2>
        <div className="segmented export-scope" role="radiogroup" aria-label="What to export">
          {scopes.map(([s, label, ok]) => (
            <button key={s} role="radio" aria-checked={scope === s} className={scope === s ? 'on' : undefined} disabled={!ok || busy} onClick={() => update({ scope: s })}>
              {label}
            </button>
          ))}
        </div>
        <button className="icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><CloseIcon /></button>
      </div>
      <div className="export-body">
        <FormatList format={format} disabled={busy} onPick={(f) => update({ format: f })} />
        <div className="export-settings" aria-label={`${formatInfo(format).label} settings`} role="group">
          {format === 'png' && (
            <Range label="Scale" min={25} max={400} step={25} value={Math.round(settings.scale * 100)} unit="%" onChange={(v) => set({ scale: v / 100 })}
              hint="200 % stays sharp on high-density screens and slides." />
          )}
          <Range label="Margin" min={0} max={60} step={5} value={settings.margin} unit="px" onChange={(v) => set({ margin: v })} />
          <Select label="Background" value={settings.transparent ? 'transparent' : 'solid'} onChange={(v) => set({ transparent: v === 'transparent' })}
            options={[['solid', solid], ['transparent', 'Transparent']]} />
          <Select label="Colours" value={settings.colours} onChange={(v) => set({ colours: v as ImageSettings['colours'] })}
            options={[['paper', 'As in the model (Paper)'], ['theme', `The app’s theme (${theme})`]]}
            hint="Paper draws the model’s own colours, as Archi does." />
          {format === 'svg' && (
            <>
              <Select label="Text" value="text" onChange={() => {}}
                options={[['text', 'Text, selectable and searchable'], ['shapes', 'Shapes (comes with PDF export)', true]]}
                hint="Each label line is a text element, in Inter." />
              <label className="export-check">
                <input type="checkbox" checked={settings.embedFonts} onChange={(e) => set({ embedFonts: e.target.checked })} />
                <span>Embed fonts<small>Puts Inter in the file, so the text looks the same where Inter is not installed.</small></span>
              </label>
            </>
          )}
        </div>
        <div className="export-preview">
          <div className="export-preview-info" aria-live="polite">
            {scope === 'views' ? (
              views.length > 0 && <><b>{views.length} files</b><span>in one ZIP, {format.toUpperCase()}{format === 'png' ? ` at ${Math.round(scale * 100)} %` : ''}</span></>
            ) : px && !limit && (
              <>
                <b data-testid="export-size">{px.width} × {px.height} px</b>
                <span>{bytes === null ? 'measuring…' : formatBytes(bytes)}</span>
              </>
            )}
          </div>
          <div className="export-stage">
            {scope === 'views' ? (
              views.length
                ? <ul className="export-files">{zipNames(views, formatInfo(format).ext).map((n) => <li key={n}>{n}</li>)}</ul>
                : <p className="export-empty">No view draws anything.</p>
            ) : picture && 'error' in picture ? (
              <p className="export-empty">{picture.error}</p>
            ) : limit ? (
              <p className="export-empty">{limit}</p>
            ) : picture && (
              <img
                src={picture.url}
                alt={`Preview of ${scope === 'selection' ? 'the selection' : view ? `“${viewName(view)}”` : 'the export'}`}
                className={`export-paper${transparent ? ' clear' : ''}`}
              />
            )}
          </div>
        </div>
      </div>
      <div className="export-foot">
        {busy ? (
          <div className="export-progress" role="status">
            <span>{status.total > 1 ? `Exporting view ${Math.min(status.done + 1, status.total)} of ${status.total}${status.name ? `, ${status.name}` : ''}…` : 'Exporting…'}</span>
            <progress max={status.total} value={status.done} />
          </div>
        ) : status.kind === 'error' ? (
          <div className="export-error" role="alert">{status.message} Nothing was saved.</div>
        ) : (
          <Destination host={host} folder={remembered.folder} name={name} onChange={changeFolder} />
        )}
        <div className="export-actions">
          {status.kind === 'ready' && <kbd className="export-again" data-tip="Export again">{keyLabel('Shift+Mod+E')} repeats</kbd>}
          <button className="btn" onClick={cancel}>Cancel</button>
          {!busy && (
            <button className="btn primary export-go" onClick={() => void go()} disabled={scope === 'views' ? !views.length : !view}>
              {status.kind === 'error' ? 'Try again' : 'Export'}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}

function Destination({ host, folder, name, onChange }: { host: Host; folder: string | null; name: string; onChange(): void }) {
  if (!host.pickFolder) return <div className="export-dest">Downloads <code>{name}</code></div>;
  return (
    <div className="export-dest">
      {folder ? <>Saves to <code data-tip={`${folder}/${name}`}>{`${baseName(folder)}/${name}`}</code></> : <>Asks where to save <code>{name}</code></>}
      <button className="link-btn" onClick={onChange}>{folder ? 'Change…' : 'Choose folder…'}</button>
    </div>
  );
}

/** The formats, grouped; arrows move between them. */
function FormatList({ format, disabled, onPick }: { format: Format; disabled: boolean; onPick(f: Format): void }) {
  const groups = [...new Set(FORMATS.map((f) => f.group))];
  const list = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={list}
      className="export-formats"
      role="listbox"
      aria-label="Format"
      onKeyDown={(e) => {
        if (disabled || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
        e.preventDefault();
        const i = FORMATS.findIndex((f) => f.id === format) + (e.key === 'ArrowDown' ? 1 : -1);
        const next = FORMATS[(i + FORMATS.length) % FORMATS.length].id;
        onPick(next);
        requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-format="${next}"]`)?.focus());
      }}
    >
      {groups.map((g) => (
        <div key={g} role="group" aria-label={g}>
          <div className="export-group">{g}</div>
          {FORMATS.filter((f) => f.group === g).map((f) => (
            <button
              key={f.id}
              role="option"
              aria-selected={f.id === format}
              tabIndex={f.id === format ? 0 : -1}
              data-format={f.id}
              className="export-format"
              disabled={disabled}
              onClick={() => onPick(f.id)}
            >
              {f.label}<small>.{f.ext}</small>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function Range({ label, min, max, step, value, unit, hint, onChange }: { label: string; min: number; max: number; step: number; value: number; unit: string; hint?: ReactNode; onChange(v: number): void }) {
  return (
    <label className="export-row">
      <span>{label}</span>
      <span className="export-range">
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
        <output>{value} {unit}</output>
      </span>
      {hint && <small>{hint}</small>}
    </label>
  );
}

function Select({ label, value, options, hint, onChange }: { label: string; value: string; options: [string, string, boolean?][]; hint?: ReactNode; onChange(v: string): void }) {
  return (
    <label className="export-row">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l, off]) => <option key={v} value={v} disabled={off}>{l}</option>)}
      </select>
      {hint && <small>{hint}</small>}
    </label>
  );
}
