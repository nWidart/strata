// What Export writes and how (PLAN.md §11, the settings table of E0): the formats, their
// settings with strata's defaults, the settings remembered per model and per format, and a job
// that draws the pictures and hands the file to the host. The dialog (ExportDialog.tsx),
// "Export again" and "Copy as image" all run through here. Data and report formats join
// FORMATS in later milestones.
import { writeZip } from './core';
import type { ExportFile, Exported, Host } from './host';
import { folderOf } from './library';
import { archimateViews, drawnBounds, drawView, embedFonts, svgToPng, viewName, type Colours, type Drawing, type DrawOptions } from './imageExport';
import type { ViewData } from './model';
import type { Theme } from './theme';
import type { Workspace } from './workspaceState';

export type Format = 'png' | 'svg';
/** What is exported: the active view, its selected objects, or every view (a ZIP). */
export type Scope = 'view' | 'selection' | 'views';

interface FormatInfo {
  id: Format;
  label: string;
  group: 'Image';
  ext: string;
  type: string;
}

export const FORMATS: FormatInfo[] = [
  { id: 'png', label: 'PNG', group: 'Image', ext: 'png', type: 'image/png' },
  { id: 'svg', label: 'SVG', group: 'Image', ext: 'svg', type: 'image/svg+xml' },
];

export const formatInfo = (f: Format) => FORMATS.find((x) => x.id === f)!;

export interface ImageSettings {
  /** PNG only: 0.25–4. */
  scale: number;
  /** px, 0–60. */
  margin: number;
  transparent: boolean;
  colours: Colours;
  /** SVG only: the app's font inside the file. */
  embedFonts: boolean;
}

const DEFAULTS: Record<Format, ImageSettings> = {
  png: { scale: 2, margin: 10, transparent: false, colours: 'paper', embedFonts: false },
  svg: { scale: 1, margin: 10, transparent: false, colours: 'paper', embedFonts: false },
};

/** What is kept per model: each format's settings, the dialog's last choices, and (desktop) the
 *  folder exports go to. `format` and `scope` follow the dialog as it changes; `last` changes
 *  only when an export is written. */
export interface Remembered {
  format: Format;
  scope: Scope;
  settings: Record<Format, ImageSettings>;
  folder: string | null;
  /** The last export, which "Export again" repeats. */
  last: { format: Format; scope: Scope } | null;
}

const key = (modelId: string) => `strata.export.${modelId}`;

export function loadRemembered(modelId: string): Remembered {
  const base: Remembered = { format: 'png', scope: 'view', settings: { ...DEFAULTS }, folder: null, last: null };
  try {
    const raw = JSON.parse(localStorage.getItem(key(modelId)) ?? 'null') as Partial<Remembered> | null;
    if (!raw) return base;
    const known = (f: unknown): f is Format => FORMATS.some((x) => x.id === f);
    const settings = { ...base.settings };
    for (const f of FORMATS) settings[f.id] = { ...DEFAULTS[f.id], ...raw.settings?.[f.id] };
    return {
      format: known(raw.format) ? raw.format : base.format,
      scope: raw.scope === 'selection' || raw.scope === 'views' ? raw.scope : 'view',
      settings,
      folder: typeof raw.folder === 'string' ? raw.folder : null,
      last: raw.last && known(raw.last.format) ? raw.last : null,
    };
  } catch {
    return base;
  }
}

export function saveRemembered(modelId: string, r: Remembered) {
  try {
    localStorage.setItem(key(modelId), JSON.stringify(r));
  } catch {
    // storage unavailable: not remembered
  }
}

/** A file name without the characters file systems refuse. */
const safe = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim() || 'Unnamed';

/** The file an export writes, by scope. */
export function fileName(model: string, format: Format, scope: Scope, view: ViewData | null): string {
  const ext = formatInfo(format).ext;
  if (scope === 'views' || !view) return `${safe(model)} views (${format.toUpperCase()}).zip`;
  return `${safe(`${model} - ${viewName(view)}`)}${scope === 'selection' ? ' (selection)' : ''}.${ext}`;
}

/** Names unique within a ZIP: a second "Overview" is "Overview (2)". */
export function zipNames(views: readonly ViewData[], ext: string): string[] {
  const seen = new Map<string, number>();
  return views.map((v) => {
    const base = safe(viewName(v));
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return `${n > 1 ? `${base} (${n})` : base}.${ext}`;
  });
}

/** The views "All views" exports: the model's ArchiMate views that draw something. */
export const exportableViews = (ws: Workspace) => archimateViews(ws.model).filter((v) => drawnBounds(v) !== null);

/** The scope that applies to `view` and `selection`: a selection scope with nothing selected
 *  falls back to the view; null when the scope needs a view and none is open. */
export function fitScope(scope: Scope, view: ViewData | null, selection: readonly string[]): Scope | null {
  if (scope === 'views') return scope;
  if (!view) return null;
  return scope === 'selection' && !selection.length ? 'view' : scope;
}

export interface Job {
  format: Format;
  scope: Scope;
  settings: ImageSettings;
  view: ViewData | null;
  /** Selected objects in the view (for the selection scope). */
  selection: readonly string[];
  theme: Theme;
}

export const drawOptions = (settings: Pick<ImageSettings, 'colours' | 'margin' | 'transparent'>, theme: Theme, only?: readonly string[]): DrawOptions => ({
  colours: settings.colours,
  theme,
  margin: settings.margin,
  transparent: settings.transparent,
  only,
});

/** A drawing as the format's bytes. */
export async function encode(d: Drawing, format: Format, settings: Pick<ImageSettings, 'scale' | 'embedFonts'>): Promise<Uint8Array> {
  if (format === 'png') return new Uint8Array(await (await svgToPng(d, settings.scale)).arrayBuffer());
  return new TextEncoder().encode(settings.embedFonts ? await embedFonts(d.svg) : d.svg);
}

/** Draws what the job asks for and returns the file to write. `progress` hears of each view
 *  drawn; an aborted signal stops between views (throws an AbortError). */
async function build(ws: Workspace, job: Job, progress?: (done: number, total: number, name: string) => void, signal?: AbortSignal): Promise<ExportFile> {
  const info = formatInfo(job.format);
  const model = ws.model.summary.name || 'Model';
  if (job.scope !== 'views') {
    if (!job.view) throw new Error('Open a view to export it.');
    const only = job.scope === 'selection' ? job.selection : undefined;
    if (only && !only.length) throw new Error('Select objects in the view to export them.');
    const d = await drawView(ws, job.view, drawOptions(job.settings, job.theme, only));
    return { name: fileName(model, job.format, job.scope, job.view), bytes: await encode(d, job.format, job.settings), type: info.type };
  }
  const views = exportableViews(ws);
  if (!views.length) throw new Error('No view draws anything: there is nothing to export.');
  const names = zipNames(views, info.ext);
  const entries = [];
  for (const [i, v] of views.entries()) {
    signal?.throwIfAborted();
    progress?.(i, views.length, viewName(v));
    try {
      entries.push({ name: names[i], bytes: await encode(await drawView(ws, v, drawOptions(job.settings, job.theme)), job.format, job.settings) });
    } catch (e) {
      throw new Error(`Could not export “${viewName(v)}”: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  signal?.throwIfAborted();
  progress?.(views.length, views.length, '');
  return { name: fileName(model, job.format, 'views', null), bytes: writeZip(entries), type: 'application/zip' };
}

/** A written export: the file's name and where it went. */
export type ExportResult = Exported & { name: string };

/** Builds and writes an export, remembering it (and the folder it went to) for the model.
 *  Null when the user cancelled choosing where it goes. */
export async function runExport(ws: Workspace, host: Host, job: Job, progress?: (done: number, total: number, name: string) => void, signal?: AbortSignal): Promise<ExportResult | null> {
  const file = await build(ws, job, progress, signal);
  signal?.throwIfAborted();
  const id = ws.model.summary.id;
  const r = loadRemembered(id);
  const where = await host.writeExport(file, r.folder);
  if (!where) return null;
  saveRemembered(id, {
    ...r,
    format: job.format,
    scope: job.scope,
    settings: { ...r.settings, [job.format]: job.settings },
    folder: where.path ? folderOf(where.path) : r.folder,
    last: { format: job.format, scope: job.scope },
  });
  return { ...where, name: file.name };
}

/** The selection as a PNG with the PNG settings, for the clipboard. */
export async function pngForClipboard(ws: Workspace, view: ViewData, selection: readonly string[], theme: Theme): Promise<Blob> {
  const settings = loadRemembered(ws.model.summary.id).settings.png;
  const d = await drawView(ws, view, drawOptions(settings, theme, selection.length ? selection : undefined));
  return svgToPng(d, settings.scale);
}
