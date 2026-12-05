// The library (no model open): every model by folder, with stars, status, owner and tags, sorting,
// a search across models, their views and elements, and a detail panel; and the way to open files
// outside it, the bundled sample and the starters as examples. Opening a model hands it to
// the app. The layout and behaviour follow umlaut's library page (LibraryPage.tsx there); the
// unit here is a model, a whole `.archimate` file, which a card shows by its cover view.
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type MutableRefObject, type ReactNode } from 'react';
import { hintOf, isTyping } from './actions';
import { ContextMenu, type MenuItem, type MenuState } from './ContextMenu';
import { coreVersion, metamodel } from './core';
import { download, readFile, revealLabel, type Host, type OpenedFile } from './host';
import {
  Chevron, CloseIcon, DiagramIcon, DropIcon, FileIcon, FolderIcon, GridIcon, HomeIcon, ImportIcon, LibraryIcon, ListIcon, LogoMark, MoreIcon, OpenIcon, PlusIcon, SampleIcon, SearchIcon, StarIcon,
} from './icons';
import {
  EXTENSION, OWNER, SORTS, STATUS, STATUSES, TAGS, TEMPLATE_EXTENSION, baseName, displayName, fileStem, hasWords, isInside, isKnownStatus, isModelFile, isTemplateFile, joinPath, matches, metadataOf, nameError, parentOf, searchWords, sortEntries, splitTags,
  type LibraryEntry, type Listing, type Metadata, type SortKey,
} from './library';
import { setModelProperty, useOverviews, type OverviewResult, type OverviewSource } from './libraryIndex';
import type { Layer, Overview } from './model';
import { ErrorPanel, type OpenError } from './openError';
import { EXAMPLES, SAMPLE, templateModel, type Example } from './starters';
import { useStored } from './stored';
import { revert, TextInput } from './TextInput';
import { ThemeToggle } from './ThemeToggle';
import { Thumbnail } from './Thumbnail';

type Scope = { kind: 'home' } | { kind: 'all' } | { kind: 'starred' } | { kind: 'folder'; path: string };
type Layout = 'grid' | 'list';
type Dialog =
  | { kind: 'new-folder'; parent: string }
  | { kind: 'rename'; entry: LibraryEntry }
  | { kind: 'move'; entry: LibraryEntry }
  | { kind: 'delete'; entry: LibraryEntry };

const DRAG_TYPE = 'application/x-strata-path';
/** How many models Home shows under "Recently edited". */
const HOME_MODELS = 8;

/** Where the library was left, so closing a model returns there: the scope, the search, how far
 *  it was scrolled and which model was opened (focused again). */
const left: { scope: Scope; query: string; scroll: number; opened: string | null } = { scope: { kind: 'home' }, query: '', scroll: 0, opened: null };

/** The folder the library shows ('' for its top level, or outside a folder): where New model
 *  puts the model. */
export const libraryFolder = () => (left.scope.kind === 'folder' ? left.scope.path : '');

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/** "just now", "5 minutes ago", "yesterday", then a date. */
function when(ms: number, now = Date.now()): string {
  const s = Math.round((ms - now) / 1000);
  if (s > -45) return 'just now';
  if (s > -3600) return relative.format(Math.round(s / 60), 'minute');
  if (s > -86400) return relative.format(Math.round(s / 3600), 'hour');
  if (s > -7 * 86400) return relative.format(Math.round(s / 86400), 'day');
  return dateFormat.format(ms);
}
const exactly = (ms: number) => `${dateFormat.format(ms)}, ${timeFormat.format(ms)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const movedMessage = (path: string, target: string) => `Moved “${displayName(path)}” to ${target ? `“${baseName(target)}”` : 'the top level'}.`;

const layerName = (layer: Layer) => metamodel().layers.find((l) => l.id === layer)?.label ?? layer;
const typeLabel = (type: string) => metamodel().elements.find((e) => e.name === type)?.label ?? type;
/** At most this many view and element hits are listed, for queries of at least this length. */
const MAX_HITS = 40;
const MIN_HIT_QUERY = 2;

/** An overview's view and element names, lowercased once for search. */
const lowered = new WeakMap<Overview, { views: string[]; elements: string[] }>();
const namesOf = (o: Overview) => {
  let n = lowered.get(o);
  if (!n) lowered.set(o, (n = { views: o.views.map((v) => v.name.toLowerCase()), elements: o.namedElements.map((e) => e.name.toLowerCase()) }));
  return n;
};

/** A view found by a search, in a model. */
interface ViewHit { path: string; id: string; name: string }
/** Elements found by a search, by name and type, with the models they are in. */
interface ElementHit { name: string; type: string; places: { path: string; id: string }[] }

const metaOf = (r: OverviewResult | undefined): Metadata | null => (r?.overview ? metadataOf(r.overview.properties) : null);
/** A status the library knows, as a class name (`in-review`); `other` for anything else. */
const statusClass = (status: string) => (isKnownStatus(status) ? status.toLowerCase().replace(/\s+/g, '-') : 'other');

/** "12 views · 340 elements", or why the file does not open; null while it is read. */
function counts(r: OverviewResult | undefined): string | null {
  if (!r) return null;
  if (r.error !== undefined) return 'Does not open';
  return `${plural(r.overview.views.length, 'view')} · ${plural(r.overview.elements, 'element')}`;
}

export function LibraryPage({ host, busy, error, onOpen, onOpenFile, onNewModel, onExample, onNotation, toast, dropped }: {
  host: Host;
  busy: boolean;
  error: OpenError | null;
  /** Opens a model, at a view or element when given its id. */
  onOpen(file: Promise<OpenedFile | null>, at?: string): void;
  /** Open… : a model file anywhere. */
  onOpenFile(): void;
  /** New model: Blank or a starter, made in the shown folder. */
  onNewModel(): void;
  /** Opens a bundled example as it is, unsaved. */
  onExample(example: Example): void;
  onNotation(): void;
  toast(message: string): void;
  /** Receives the files dropped on the desktop window while the library shows. */
  dropped: MutableRefObject<((paths: string[]) => void) | null>;
}) {
  const lib = host.library;
  const [listing, setListing] = useState<Listing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recents, setRecents] = useState<string[]>([]);
  const [scope, setScopeState] = useState<Scope>(left.scope);
  const [query, setQuery] = useState(left.query);
  /** Only models with this status ('' for any). */
  const [status, setStatus] = useState('');
  const [sort, setSort] = useStored<SortKey>('strata.library.sort', SORTS.map((s) => s.key), 'modified');
  const [layout, setLayout] = useStored<Layout>('strata.library.layout', ['grid', 'list'], 'grid');
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  /** Files from the file manager are dragged over the page (browser). */
  const [fileDrag, setFileDrag] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const edits = useRef<Promise<void>>(Promise.resolve());

  const setScope = (s: Scope) => {
    left.scope = s;
    setScopeState(s);
    setQuery('');
    setSelected(null);
  };

  const reload = useCallback(async () => {
    try {
      setListing(await lib.list());
      setLoadError(null);
    } catch (e) {
      setLoadError(String(e));
    }
    host.recents().then(setRecents, () => setRecents([]));
  }, [lib, host]);

  useEffect(() => {
    void reload();
    // Other programs may change the folder while the app is in the background.
    const onFocus = () => void reload();
    addEventListener('focus', onFocus);
    return () => removeEventListener('focus', onFocus);
  }, [reload]);

  /** Runs a change to the library, then shows the library as it is now. */
  const change = useCallback(async (task: () => Promise<unknown>, done?: string) => {
    try {
      await task();
      if (done) toast(done);
    } catch (e) {
      toast(String(e));
    }
    await reload();
  }, [reload, toast]);

  const entries = useMemo(() => listing?.entries ?? [], [listing]);
  const starred = useMemo(() => new Set(listing?.starred ?? []), [listing]);
  const folders = useMemo(() => sortEntries(entries.filter((e) => e.kind === 'folder'), 'name'), [entries]);
  const models = useMemo(() => sortEntries(entries.filter((e) => e.kind === 'model'), 'modified'), [entries]);
  const root = listing?.root ?? null;
  /** Desktop: a library path's file on disk. */
  const absolute = useCallback((path: string) => (root === null ? null : `${root}/${path}`), [root]);

  // What each model holds, read once per version of its file, newest first.
  /** Names a model's overview: its file on disk, or its library path in the browser. */
  const keyOf = useCallback((path: string) => absolute(path) ?? `library:${path}`, [absolute]);
  const sources = useMemo<OverviewSource[]>(() => models.map((m) => ({
    key: keyOf(m.path),
    stamp: `${m.size}:${m.modified}`,
    bytes: () => lib.read(m.path),
  })), [models, keyOf, lib]);
  const overviews = useOverviews(sources);
  const overviewOf = (e: LibraryEntry) => overviews.get(keyOf(e.path));

  /** Subfolders by parent, and how many models each folder holds (with its subfolders). */
  const { children, countIn } = useMemo(() => {
    const children = new Map<string, LibraryEntry[]>();
    for (const f of folders) children.set(parentOf(f.path), [...(children.get(parentOf(f.path)) ?? []), f]);
    const counts = new Map<string, number>();
    for (const m of models) for (let p = parentOf(m.path); p; p = parentOf(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
    return { children, countIn: (p: string) => counts.get(p) ?? 0 };
  }, [folders, models]);

  // A folder deleted or renamed elsewhere: back to Home.
  const current: Scope = scope.kind === 'folder' && scope.path && listing && !folders.some((f) => f.path === scope.path) ? { kind: 'home' } : scope;
  const folder = current.kind === 'folder' ? current.path : null;
  const searching = query.trim() !== '';

  const { candidates, shownModels } = useMemo(() => {
    const inScope = (e: LibraryEntry) => {
      switch (current.kind) {
        case 'home': case 'all': return true;
        case 'starred': return starred.has(e.path);
        // A search looks in subfolders too.
        case 'folder': return searching ? isInside(e.path, folder!) : parentOf(e.path) === folder;
      }
    };
    const home = current.kind === 'home' && !searching;
    const candidates: LibraryEntry[] = [];
    const found: LibraryEntry[] = [];
    for (const e of models) {
      if (!inScope(e)) continue;
      const r = overviews.get(keyOf(e.path));
      const m = metaOf(r);
      if (!home && status && m?.status !== status) continue;
      candidates.push(e);
      // A model matches on its file and model names, purpose, owner and tags.
      if (!searching || matches([displayName(e.path), r?.overview?.name, r?.overview?.purpose, m?.owner, ...(m?.tags ?? [])].join('\n'), query)) found.push(e);
    }
    const shown = sortEntries(found, home ? 'modified' : sort);
    return { candidates, shownModels: home ? shown.slice(0, HOME_MODELS) : shown };
  }, [models, current.kind, folder, starred, searching, query, sort, overviews, keyOf, status]);

  // Views and elements inside the models, from their cached overviews; behind typing, so a large
  // library never holds up a keystroke.
  const hitQuery = useDeferredValue(query.trim());
  const { viewHits, elementHits } = useMemo(() => {
    const viewHits: ViewHit[] = [];
    const elements = new Map<string, ElementHit>();
    if (hitQuery.length >= MIN_HIT_QUERY) {
      const words = searchWords(hitQuery);
      for (const e of candidates) {
        const o = overviews.get(keyOf(e.path))?.overview;
        if (!o) continue;
        const names = namesOf(o);
        o.views.forEach((v, i) => { if (viewHits.length < MAX_HITS && hasWords(names.views[i], words)) viewHits.push({ path: e.path, id: v.id, name: v.name }); });
        o.namedElements.forEach((el, i) => {
          if (!hasWords(names.elements[i], words)) return;
          const key = `${names.elements[i]}\0${el.type}`;
          let hit = elements.get(key);
          if (!hit) elements.set(key, (hit = { name: el.name, type: el.type, places: [] }));
          // Models are read one after another: only the last place can be this model.
          if (hit.places.at(-1)?.path !== e.path) hit.places.push({ path: e.path, id: el.id });
        });
      }
    }
    const elementHits = [...elements.values()]
      .sort((a, b) => b.places.length - a.places.length || a.name.localeCompare(b.name))
      .slice(0, MAX_HITS);
    return { viewHits, elementHits };
  }, [candidates, hitQuery, overviews, keyOf]);
  const shownFolders = searching ? [] : current.kind === 'home' ? children.get('') ?? [] : folder !== null ? children.get(folder) ?? [] : [];

  const openModel = (path: string, at?: string) => {
    left.query = query;
    left.scroll = content.current?.scrollTop ?? 0;
    left.opened = path;
    onOpen(lib.open(path), at);
  };
  const open = (e: LibraryEntry) => (e.kind === 'folder' ? setScope({ kind: 'folder', path: e.path }) : openModel(e.path));
  /** Shows the star at once; only a failure re-reads the library. */
  const toggleStar = (e: LibraryEntry) => {
    const on = !starred.has(e.path);
    setListing((l) => l && { ...l, starred: on ? [...l.starred, e.path] : l.starred.filter((s) => s !== e.path) });
    lib.setStarred(e.path, on).catch((err) => { toast(String(err)); void reload(); });
  };
  const remove = (e: LibraryEntry) => {
    if (!lib.trash) return setDialog({ kind: 'delete', entry: e });
    void change(() => lib.remove(e.path), `Moved “${displayName(e.path)}” to the Trash.`);
  };
  const moveTo = (e: LibraryEntry, target: string) => {
    if (parentOf(e.path) !== target) void change(() => lib.rename(e.path, joinPath(target, baseName(e.path))), movedMessage(e.path, target));
  };
  /** Sets the model's status, owner or tags: one property in the file, edited through the core
   *  as any edit is, so the save changes that line only. */
  const setProperty = (e: LibraryEntry, key: string, value: string) => {
    // One edit at a time, each on the bytes the last one wrote, so quick edits never undo each other.
    edits.current = edits.current.then(() => change(async () => {
      await lib.write(e.path, await setModelProperty(await lib.read(e.path), key, value));
    }));
  };
  const duplicate = (e: LibraryEntry) =>
    void change(async () => lib.createModel(parentOf(e.path), `${displayName(e.path)} copy`, await lib.read(e.path)), `Duplicated “${displayName(e.path)}”.`);

  const menuFor = (e: LibraryEntry): MenuItem[] => [
    { label: 'Open', action: () => open(e) },
    ...(e.kind === 'model' ? [{ label: starred.has(e.path) ? 'Remove star' : 'Star', action: () => toggleStar(e) }] : []),
    { separator: true },
    { label: 'Rename…', action: () => setDialog({ kind: 'rename', entry: e }) },
    { label: 'Move to…', action: () => setDialog({ kind: 'move', entry: e }), disabled: !folders.length && !parentOf(e.path) },
    ...(e.kind === 'model' ? [{ label: 'Duplicate', action: () => duplicate(e) }] : []),
    ...(lib.reveal ? [{ label: revealLabel, action: () => void lib.reveal!(e.path).catch((err) => toast(String(err))) }] : []),
    ...(e.kind === 'model' && host.kind === 'browser' ? [{ label: 'Download', action: () => void lib.read(e.path).then((b) => download(baseName(e.path), b), (err) => toast(String(err))) }] : []),
    { separator: true },
    { label: lib.trash ? 'Move to Trash' : 'Delete…', danger: true, action: () => remove(e) },
  ];
  const showMenu = (e: LibraryEntry, x: number, y: number) => setMenu({ x, y, title: displayName(e.path), items: menuFor(e) });
  const menuProps = (e: LibraryEntry) => ({
    onContextMenu: (ev: MouseEvent) => { ev.preventDefault(); showMenu(e, ev.clientX, ev.clientY); },
  });

  // "/" or ⌘F focuses the search field; Esc clears it, then the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog || menu || document.querySelector('dialog[open]')) return;
      if ((e.key === '/' && !isTyping(e.target)) || (e.key === 'f' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (e.key === 'Escape' && !isTyping(e.target) && selected) {
        setSelected(null);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [dialog, menu, selected]);

  // Back from a model: scrolled as it was, with the model's card focused.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!listing || restored.current || !content.current) return;
    restored.current = true;
    content.current.scrollTop = left.scroll;
    if (left.opened) content.current.querySelector<HTMLElement>(`[data-open="${CSS.escape(left.opened)}"]`)?.focus();
  }, [listing]);

  // Drag a model or folder onto a folder to move it there.
  const dragProps = (e: LibraryEntry) => ({
    draggable: true,
    onDragStart: (ev: DragEvent) => {
      ev.dataTransfer.setData(DRAG_TYPE, e.path);
      ev.dataTransfer.effectAllowed = 'move';
    },
  });
  const dropProps = (target: string) => ({
    onDragOver: (ev: DragEvent) => {
      if (!ev.dataTransfer.types.includes(DRAG_TYPE)) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      setDropTarget(target);
    },
    onDragLeave: () => setDropTarget((t) => (t === target ? null : t)),
    onDrop: (ev: DragEvent) => {
      ev.preventDefault();
      setDropTarget(null);
      const e = entries.find((x) => x.path === ev.dataTransfer.getData(DRAG_TYPE));
      if (e && !(e.kind === 'folder' && (target === e.path || isInside(target, e.path)))) moveTo(e, target);
    },
    'data-drop': dropTarget === target ? '' : undefined,
  });

  const into = folder ?? '';
  /** Copies model files into the shown folder, and adds the model an Archi template makes; a
   *  single one then opens. */
  const importFiles = async (files: { name: string; bytes(): Promise<Uint8Array> }[]) => {
    const wanted = files.filter((f) => isModelFile(f.name) || isTemplateFile(f.name));
    const skipped = files.length - wanted.length;
    if (!wanted.length) return toast(`Only Archi models (${EXTENSION}) and templates (${TEMPLATE_EXTENSION}) can be imported.`);
    const imported: string[] = [];
    let failure: string | null = null;
    for (const f of wanted) {
      try {
        const m = isTemplateFile(f.name) ? templateModel(await f.bytes()) : null;
        imported.push(await lib.createModel(into, m ? fileStem(m.name) : displayName(f.name), m ? m.bytes : await f.bytes()));
      } catch (e) {
        failure ??= `Could not import “${f.name}”: ${e}`;
      }
    }
    await reload();
    if (imported.length === 1 && !skipped && !failure) return openModel(imported[0]);
    toast([
      imported.length && `Imported ${plural(imported.length, 'model')}${into ? ` into “${baseName(into)}”` : ''}.`,
      skipped && `Skipped ${plural(skipped, 'file')} that ${skipped === 1 ? 'is' : 'are'} not ${EXTENSION} or ${TEMPLATE_EXTENSION}.`,
      failure,
    ].filter(Boolean).join(' '));
  };
  // The desktop window takes file drops itself and hands over their paths.
  useEffect(() => {
    dropped.current = (paths) => void importFiles(paths.map((p) => ({ name: baseName(p), bytes: async () => (await host.openPath(p)).bytes })));
  });
  useEffect(() => () => { dropped.current = null; }, [dropped]);

  /** Does what a dialog asks; resolves with the error to show in it, or null once it closes. */
  const submitDialog = async (d: Dialog, value: string): Promise<string | null> => {
    try {
      switch (d.kind) {
        case 'new-folder':
          await lib.createFolder(joinPath(d.parent, value));
          setCollapsed((c) => { const n = new Set(c); n.delete(d.parent); return n; });
          break;
        case 'rename': {
          const from = d.entry.path;
          const to = joinPath(parentOf(from), d.entry.kind === 'model' ? value + EXTENSION : value);
          await lib.rename(from, to);
          if (selected === from) setSelected(to);
          // Inside the renamed folder: follow it.
          if (folder !== null && (folder === from || isInside(folder, from))) setScope({ kind: 'folder', path: to + folder.slice(from.length) });
          break;
        }
        case 'move':
          await lib.rename(d.entry.path, joinPath(value, baseName(d.entry.path)));
          toast(movedMessage(d.entry.path, value));
          break;
        case 'delete':
          await lib.remove(d.entry.path);
          toast(`Deleted “${displayName(d.entry.path)}”.`);
          break;
      }
    } catch (e) {
      return String(e);
    }
    setDialog(null);
    void reload();
    return null;
  };

  const tree = (parent: string, depth: number): ReactNode =>
    (children.get(parent) ?? []).map((f) => {
      const hasKids = children.has(f.path);
      const isOpen = !collapsed.has(f.path);
      return (
        <li key={f.path} role="treeitem" aria-expanded={hasKids ? isOpen : undefined} aria-selected={folder === f.path}>
          <div className="nav-row" style={{ paddingLeft: depth * 14 }}>
            {hasKids ? (
              <button
                className="twisty"
                aria-label={isOpen ? `Collapse ${baseName(f.path)}` : `Expand ${baseName(f.path)}`}
                onClick={() => setCollapsed((c) => { const n = new Set(c); if (isOpen) n.add(f.path); else n.delete(f.path); return n; })}
              >
                <Chevron open={isOpen} />
              </button>
            ) : <span className="twisty" />}
            <button className={`nav-item${folder === f.path ? ' current' : ''}`} onClick={() => setScope({ kind: 'folder', path: f.path })} {...menuProps(f)} {...dragProps(f)} {...dropProps(f.path)}>
              <FolderIcon />
              <span className="nav-label">{baseName(f.path)}</span>
              <span className="nav-count">{countIn(f.path) || ''}</span>
            </button>
          </div>
          {hasKids && isOpen && <ul role="group">{tree(f.path, depth + 1)}</ul>}
        </li>
      );
    });

  const navItem = (s: Scope, icon: ReactNode, label: string, count?: number) => (
    <li>
      <button className={`nav-item${current.kind === s.kind && s.kind !== 'folder' ? ' current' : ''}`} onClick={() => setScope(s)}>
        {icon}<span className="nav-label">{label}</span><span className="nav-count">{count || ''}</span>
      </button>
    </li>
  );

  const title = { home: 'Home', all: 'All models', starred: 'Starred', folder: null }[current.kind];
  const sub = !listing ? '' : searching
    ? `${plural(shownModels.length, 'model')} match “${query.trim()}”`
    : current.kind === 'home'
      ? [plural(models.length, 'model'), folders.length && plural(folders.length, 'folder')].filter(Boolean).join(' in ')
      : [shownFolders.length && plural(shownFolders.length, 'folder'), plural(shownModels.length, 'model')].filter(Boolean).join(', ');
  const selectedEntry = selected ? models.find((m) => m.path === selected) ?? null : null;
  const inRecents = host.kind === 'desktop' && current.kind === 'home' && !searching && recents.length > 0;

  const itemProps = (m: LibraryEntry) => ({
    entry: m,
    overview: overviewOf(m),
    starred: starred.has(m.path),
    selected: selected === m.path,
    showFolder: folder === null || searching,
    sort,
    onSelect: () => setSelected(m.path),
    onOpen: () => open(m),
    onStar: () => toggleStar(m),
    onMenu: (x: number, y: number) => showMenu(m, x, y),
    drag: dragProps(m),
  });

  const empty = listing && !models.length && !folders.length;

  return (
    <div className="library" onDragEnter={(ev) => { if (ev.dataTransfer.types.includes('Files')) setFileDrag(true); }}>
      <nav className="lib-side" aria-label="Library">
        <div className="lib-brand"><LogoMark />strata</div>
        <ul className="nav-list">
          {navItem({ kind: 'home' }, <HomeIcon />, 'Home')}
          {navItem({ kind: 'all' }, <GridIcon />, 'All models', models.length)}
          {navItem({ kind: 'starred' }, <StarIcon filled={false} />, 'Starred', starred.size)}
        </ul>
        <div className="nav-head">
          <span>Folders</span>
          <button className="icon-btn" aria-label="New folder" data-tip="New folder" onClick={() => setDialog({ kind: 'new-folder', parent: into })}><PlusIcon /></button>
        </div>
        <ul className="nav-list nav-tree" role="tree" aria-label="Folders">
          <li role="treeitem" aria-selected={folder === ''}>
            <div className="nav-row">
              <span className="twisty" />
              <button className={`nav-item${folder === '' ? ' current' : ''}`} onClick={() => setScope({ kind: 'folder', path: '' })} {...dropProps('')}>
                <LibraryIcon /><span className="nav-label">Library</span>
              </button>
            </div>
            <ul role="group">{tree('', 1)}</ul>
          </li>
        </ul>
        <div className="nav-head"><span>Examples</span></div>
        <ul className="nav-list">
          {EXAMPLES.map((e) => (
            <li key={e.id}>
              <button className="nav-item" onClick={() => onExample(e)} disabled={busy} data-tip={e.description}>
                <SampleIcon /><span className="nav-label">{e.name}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="lib-location">
          {root ? (
            <>
              <span className="loc-path mono" data-tip={root}>{root}</span>
              {lib.changeLocation && <button className="link-btn" onClick={() => void change(async () => { if (await lib.changeLocation!()) setScope({ kind: 'home' }); })}>Change…</button>}
            </>
          ) : (
            <span className="loc-path">Saved in this browser</span>
          )}
        </div>
        <div className="lib-foot">
          <ThemeToggle />
          <span className="spacer" />
          <button className="link-btn" onClick={onNotation}>Notation</button>
          <span className="muted" data-tip={`ArchiMate 3.2 · Archi 4 and later · core ${coreVersion()}`}>v{coreVersion()}</span>
        </div>
      </nav>

      <main className="lib-main">
        <header className="lib-head">
          <div className="lib-title">
            {title ? <h1>{title}</h1> : (
              <h1 className="crumbs">
                <button className="crumb" onClick={() => setScope({ kind: 'folder', path: '' })} {...dropProps('')}>Library</button>
                {folder!.split('/').filter(Boolean).map((name, i, all) => {
                  const p = all.slice(0, i + 1).join('/');
                  return (
                    <span key={p} className="crumb-part">
                      <span className="crumb-sep" aria-hidden="true">/</span>
                      {i === all.length - 1 ? <span aria-current="page">{name}</span> : <button className="crumb" onClick={() => setScope({ kind: 'folder', path: p })} {...dropProps(p)}>{name}</button>}
                    </span>
                  );
                })}
              </h1>
            )}
            <p className="lib-sub">{sub}</p>
          </div>
          <div className="lib-actions">
            <button className="btn" onClick={onOpenFile} disabled={busy} data-tip="Open a model file from anywhere, without adding it to the library">
              <OpenIcon />Open…<kbd>{hintOf('file.open')}</kbd>
            </button>
            <button className="btn" data-tip="Copy .archimate files into this folder, or add the model an Archi template makes" onClick={() => fileInput.current?.click()}><ImportIcon />Import…</button>
            <input
              ref={fileInput}
              type="file"
              accept={`${EXTENSION},${TEMPLATE_EXTENSION}`}
              multiple
              hidden
              aria-label="Import files"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                if (files.length) void importFiles(files.map((f) => ({ name: f.name, bytes: async () => (await readFile(f)).bytes })));
              }}
            />
            <button className="btn" onClick={() => setDialog({ kind: 'new-folder', parent: into })}><FolderIcon />New folder</button>
            <button className="btn primary" onClick={onNewModel} disabled={busy}><PlusIcon />New model</button>
          </div>
        </header>

        <div className="lib-bar">
          <label className="search">
            <SearchIcon />
            <TextInput
              ref={search}
              type="search"
              placeholder={folder ? `Search in ${baseName(folder)}` : current.kind === 'starred' ? 'Search starred models' : 'Search models'}
              aria-label="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); setQuery(''); } }}
            />
            <kbd>/</kbd>
          </label>
          <span className="spacer" />
          {current.kind !== 'home' && (
            <label className="sort">
              <span>Status</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
                <option value="">Any</option>
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          )}
          {current.kind !== 'home' && (
            <label className="sort">
              <span>Sort by</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
          )}
          <div className="segmented layout-toggle" role="group" aria-label="Layout">
            <button className={layout === 'grid' ? 'on' : undefined} aria-pressed={layout === 'grid'} aria-label="Grid" data-tip="Grid" onClick={() => setLayout('grid')}><GridIcon /></button>
            <button className={layout === 'list' ? 'on' : undefined} aria-pressed={layout === 'list'} aria-label="List" data-tip="List" onClick={() => setLayout('list')}><ListIcon /></button>
          </div>
        </div>

        <div className="lib-content" ref={content} onClick={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
          {error && <ErrorPanel error={error} />}
          {loadError ? (
            <div className="lib-empty">
              <h2>The library could not be opened</h2>
              <p>{loadError}</p>
              <div className="lib-empty-actions">
                <button className="btn" onClick={() => void reload()}>Try again</button>
                {lib.changeLocation && <button className="btn" onClick={() => void change(() => lib.changeLocation!())}>Choose another folder…</button>}
              </div>
            </div>
          ) : !listing ? null : empty ? (
            <div className="lib-empty">
              <DropIcon size={28} />
              <h2>Your library is empty</h2>
              <p>Start a new model, or import Archi models (or drop <span className="mono">.archimate</span> files here). They are copied into {root ? <span className="mono">{root}</span> : 'this browser'}; saving changes only what you edited, so Archi and Git see a small, clean diff.</p>
              <div className="lib-empty-actions">
                <button className="btn primary" onClick={onNewModel} disabled={busy}><PlusIcon />New model</button>
                <button className="btn" onClick={() => onExample(SAMPLE)} disabled={busy}><SampleIcon />Open the sample</button>
                <button className="btn" onClick={() => fileInput.current?.click()}><ImportIcon />Import models…</button>
              </div>
            </div>
          ) : (
            <>
              {inRecents && (
                <section aria-labelledby="recent-title">
                  <h2 id="recent-title" className="section-label">Recent</h2>
                  <ul className="recent-list">
                    {recents.slice(0, 6).map((p) => {
                      const rel = root && p.startsWith(`${root}/`) ? p.slice(root.length + 1) : null;
                      const entry = rel ? models.find((m) => m.path === rel) : undefined;
                      return (
                        <li key={p}>
                          <button className="recent" onClick={() => onOpen(host.request(p))} disabled={busy} data-tip={p}>
                            <span className="recent-thumb">{entry ? <Thumbnail overview={overviewOf(entry)?.overview} /> : <FileIcon />}</span>
                            <span className="recent-text">
                              <span className="recent-name">{displayName(baseName(p))}</span>
                              <span className="recent-path">{rel ? (parentOf(rel) || 'Library') : <bdi dir="ltr">{p.slice(0, p.length - baseName(p).length - 1) || '/'}</bdi>}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
              {shownFolders.length > 0 && (
                <section aria-label="Folders">
                  {current.kind === 'home' && <h2 className="section-label">Folders</h2>}
                  <ul className="folder-grid">
                    {shownFolders.map((f) => (
                      <li key={f.path}>
                        <button className="folder-tile" onClick={() => open(f)} {...menuProps(f)} {...dragProps(f)} {...dropProps(f.path)}>
                          <FolderIcon />
                          <span className="folder-name">{baseName(f.path)}</span>
                          <span className="folder-count">{plural(countIn(f.path), 'model')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {shownModels.length > 0 ? (
                <section aria-label="Models">
                  {current.kind === 'home' && !searching && <h2 className="section-label">Recently edited</h2>}
                  {layout === 'grid' ? (
                    <ul className="card-grid">{shownModels.map((m) => <ModelCard key={m.path} {...itemProps(m)} />)}</ul>
                  ) : (
                    <div className="lib-table-wrap">
                      <table className="lib-table">
                        <thead>
                          <tr>
                            <th scope="col" className="col-name">Name</th>
                            <th scope="col" className="col-num">Views</th>
                            <th scope="col" className="col-num">Elements</th>
                            <th scope="col">Status</th>
                            <th scope="col">Owner</th>
                            <th scope="col">{sort === 'created' ? 'Created' : 'Edited'}</th>
                            <th scope="col">Folder</th>
                            <th scope="col"><span className="sr-only">Actions</span></th>
                          </tr>
                        </thead>
                        <tbody>{shownModels.map((m) => <ModelRow key={m.path} {...itemProps(m)} />)}</tbody>
                      </table>
                    </div>
                  )}
                </section>
              ) : null}
              {viewHits.length > 0 && (
                <section aria-label="Views">
                  <h2 className="section-label">Views</h2>
                  <ul className="hit-list">
                    {viewHits.map((h) => (
                      <li key={`${h.path}\0${h.id}`}>
                        <button className="hit" onClick={() => openModel(h.path, h.id)} disabled={busy} data-tip={`Open ${displayName(h.path)} at this view`}>
                          <DiagramIcon />
                          <span className="hit-name">{h.name}</span>
                          <span className="hit-where">{displayName(h.path)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {elementHits.length > 0 && (
                <section aria-label="Elements">
                  <h2 className="section-label">Elements</h2>
                  <ul className="hit-list">
                    {elementHits.map((h) => (
                      <li key={`${h.name}\0${h.type}`} className="hit element-hit">
                        <span className="hit-name">{h.name}</span>
                        <span className="hit-where">{typeLabel(h.type)} · in {plural(h.places.length, 'model')}</span>
                        <span className="hit-models">
                          {h.places.map((p) => (
                            <button key={p.path} className="chip" onClick={() => openModel(p.path, p.id)} disabled={busy} data-tip={`Open ${displayName(p.path)} at ${h.name}`}>
                              {displayName(p.path)}
                            </button>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {!shownModels.length && !shownFolders.length && !viewHits.length && !elementHits.length && (
                <div className="lib-empty">
                  {searching ? (
                    <>
                      <h2>Nothing matches “{query.trim()}”</h2>
                      <p>Search looks at model names, purposes, owners and tags, and at the views and elements inside models.</p>
                      <div className="lib-empty-actions"><button className="btn" onClick={() => setQuery('')}>Clear search</button></div>
                    </>
                  ) : status ? (
                    <>
                      <h2>No models are “{status}” here</h2>
                      <p>Set a model’s status in its details.</p>
                      <div className="lib-empty-actions"><button className="btn" onClick={() => setStatus('')}>Show every status</button></div>
                    </>
                  ) : current.kind === 'starred' ? (
                    <>
                      <h2>No starred models</h2>
                      <p>Star the models you work on most to find them here.</p>
                    </>
                  ) : (
                    <>
                      <h2>This folder is empty</h2>
                      <p>Import models, drop <span className="mono">.archimate</span> files here, or drag models onto it.</p>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {selectedEntry && (
        <ModelPanel
          entry={selectedEntry}
          file={absolute(selectedEntry.path)}
          overview={overviewOf(selectedEntry)}
          starred={starred.has(selectedEntry.path)}
          onOpen={(view) => openModel(selectedEntry.path, view)}
          onProperty={(key, value) => setProperty(selectedEntry, key, value)}
          onStar={() => toggleStar(selectedEntry)}
          onMenu={(x, y) => showMenu(selectedEntry, x, y)}
          onClose={() => setSelected(null)}
        />
      )}

      {fileDrag && (
        <div
          className="file-drop"
          onDragOver={(ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; }}
          onDragLeave={() => setFileDrag(false)}
          onDrop={(ev) => {
            ev.preventDefault();
            setFileDrag(false);
            void importFiles([...ev.dataTransfer.files].map((f) => ({ name: f.name, bytes: async () => (await readFile(f)).bytes })));
          }}
        >
          <div className="file-drop-card">
            <ImportIcon />
            <span>Drop to import into {into ? `“${baseName(into)}”` : 'the library'}</span>
          </div>
        </div>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {dialog && <LibraryDialog dialog={dialog} folders={folders} onClose={() => setDialog(null)} onSubmit={(value) => submitDialog(dialog, value)} />}
    </div>
  );
}

interface ItemProps {
  entry: LibraryEntry;
  overview: OverviewResult | undefined;
  starred: boolean;
  selected: boolean;
  showFolder: boolean;
  sort: SortKey;
  onSelect(): void;
  onOpen(): void;
  onStar(): void;
  onMenu(x: number, y: number): void;
  drag: { draggable: boolean; onDragStart(e: DragEvent): void };
}

/** Click selects (the detail panel shows it); a double click or ↵ opens. */
const itemHandlers = ({ onSelect, onOpen, onMenu }: ItemProps) => ({
  onClick: onSelect,
  onDoubleClick: onOpen,
  onKeyDown: (e: ReactKeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); onOpen(); } },
  onContextMenu: (e: MouseEvent) => { e.preventDefault(); onSelect(); onMenu(e.clientX, e.clientY); },
});

function ModelCard(props: ItemProps) {
  const { entry, overview, starred, selected, showFolder, sort, onStar, onMenu, drag } = props;
  const name = displayName(entry.path);
  const time = sort === 'created' ? entry.created : entry.modified;
  const meta = counts(overview);
  const m = metaOf(overview);
  return (
    <li className={`card${selected ? ' selected' : ''}`} {...drag}>
      <button className="card-open" aria-label={`${name}, model`} aria-pressed={selected} data-open={entry.path} {...itemHandlers(props)}>
        <span className="thumb"><Thumbnail overview={overview?.overview} /></span>
      </button>
      <div className="card-body" onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) props.onSelect(); }} onDoubleClick={props.onOpen}>
        <div className="card-text">
          <span className="card-title">
            <span className="card-name" data-tip={entry.path}>{name}</span>
            {m?.status && <StatusPill status={m.status} />}
          </span>
          <span className={`card-meta${overview?.error !== undefined ? ' warn-text' : ''}`} data-tip={overview?.error}>{meta ?? '\u00a0'}</span>
          <span className="card-meta" data-tip={exactly(time)}>{sort === 'created' ? `Created ${when(time)}` : `Edited ${when(time)}`}</span>
          {showFolder && parentOf(entry.path) && <span className="card-folder"><FolderIcon size={13} /><span>{parentOf(entry.path)}</span></span>}
          {m && m.tags.length > 0 && <span className="card-tags">{m.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span>}
        </div>
        <StarButton name={name} starred={starred} onClick={onStar} />
        <MoreButton name={name} onMenu={onMenu} />
      </div>
    </li>
  );
}

function ModelRow(props: ItemProps) {
  const { entry, overview, starred, selected, sort, onStar, onMenu, drag } = props;
  const name = displayName(entry.path);
  const time = sort === 'created' ? entry.created : entry.modified;
  const o = overview?.overview;
  const m = metaOf(overview);
  return (
    <tr className={selected ? 'selected' : undefined} onContextMenu={itemHandlers(props).onContextMenu}>
      <td className="col-name">
        <button className="row-open" aria-pressed={selected} data-open={entry.path} {...itemHandlers(props)} {...drag}>
          <span className="row-thumb"><Thumbnail overview={o} /></span>
          <span className="row-label">{name}</span>
        </button>
      </td>
      <td className="col-num">{o ? o.views.length.toLocaleString() : overview?.error !== undefined ? <span className="warn-text" data-tip={overview.error}>—</span> : ''}</td>
      <td className="col-num">{o ? o.elements.toLocaleString() : ''}</td>
      <td>{m?.status && <StatusPill status={m.status} />}</td>
      <td className="muted-cell">{m?.owner}</td>
      <td className="muted-cell" data-tip={exactly(time)}>{when(time)}</td>
      <td className="muted-cell">{parentOf(entry.path) || '—'}</td>
      <td className="col-actions">
        <StarButton name={name} starred={starred} onClick={onStar} />
        <MoreButton name={name} onMenu={onMenu} />
      </td>
    </tr>
  );
}

function StatusPill({ status }: { status: string }) {
  return <span className="status-pill" data-status={statusClass(status)}>{status}</span>;
}

function StarButton({ name, starred, onClick }: { name: string; starred: boolean; onClick(): void }) {
  return (
    <button className={`icon-btn star${starred ? ' on' : ''}`} aria-pressed={starred} aria-label={`Star ${name}`} data-tip={starred ? 'Remove star' : 'Star'} onClick={onClick}>
      <StarIcon filled={starred} />
    </button>
  );
}

function MoreButton({ name, onMenu }: { name: string; onMenu(x: number, y: number): void }) {
  return (
    <button
      className="icon-btn more"
      aria-label={`More actions for ${name}`}
      aria-haspopup="menu"
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu(r.right - 200, r.bottom + 4); }}
    >
      <MoreIcon />
    </button>
  );
}

/** The selected model: its cover, purpose, file, elements by layer and views (each opens there). */
function ModelPanel({ entry, file, overview, starred, onOpen, onProperty, onStar, onMenu, onClose }: {
  entry: LibraryEntry;
  /** Desktop: the file on disk. */
  file: string | null;
  overview: OverviewResult | undefined;
  starred: boolean;
  onOpen(view?: string): void;
  /** Sets one of the model's properties (an empty value removes it). */
  onProperty(key: string, value: string): void;
  onStar(): void;
  onMenu(x: number, y: number): void;
  onClose(): void;
}) {
  const name = displayName(entry.path);
  const o = overview?.overview;
  const m = metaOf(overview);
  const views = o?.views ?? [];
  return (
    <aside className="lib-panel" aria-label={`${name} details`}>
      <div className="panel-thumb"><Thumbnail overview={o} /></div>
      <button className="icon-btn panel-close" aria-label="Close details" onClick={onClose}><CloseIcon size={14} /></button>
      <div className="panel-body">
        <div>
          <h2 className="panel-name">{name}</h2>
          {o && o.name && o.name !== name && <p className="panel-model-name">Model “{o.name}”</p>}
          {o?.purpose && <p className="panel-purpose">{o.purpose}</p>}
        </div>
        {overview?.error !== undefined && <ErrorPanel error={{ file: null, message: overview.error }} />}
        {m && <MetadataFields key={entry.path} meta={m} onProperty={onProperty} />}
        <dl className="panel-facts">
          <dt>Edited</dt><dd data-tip={exactly(entry.modified)}>{when(entry.modified)}</dd>
          <dt>File</dt><dd className="mono" data-tip={file ?? entry.path}>{file ?? entry.path}</dd>
          {o && <><dt>Format</dt><dd>{o.archive ? 'Archive (with images)' : 'Plain XML'}</dd></>}
          <dt>Size</dt><dd>{entry.size < 1024 * 1024 ? `${Math.max(1, Math.round(entry.size / 1024))} KB` : `${(entry.size / 1024 / 1024).toFixed(1)} MB`}</dd>
          {o && <><dt>Concepts</dt><dd>{plural(o.elements, 'element')}, {plural(o.relationships, 'relationship')}</dd></>}
        </dl>
        {o && o.layers.length > 0 && (
          <div>
            <h3 className="section-label">Elements by layer</h3>
            <div className="layer-bar" aria-hidden="true">{o.layers.map((l) => <i key={l.layer} data-k={l.layer} style={{ flexGrow: l.count }} />)}</div>
            <ul className="layer-legend">
              {o.layers.map((l) => <li key={l.layer}><i data-k={l.layer} />{layerName(l.layer)}<b>{l.count.toLocaleString()}</b></li>)}
            </ul>
          </div>
        )}
        {o && (
          <div>
            <h3 className="section-label">{plural(o.views.length, 'view')}</h3>
            {views.length > 0 ? (
              <ul className="panel-views">
                {views.map((v) => <li key={v.id}><button onClick={() => onOpen(v.id)} data-tip={`Open ${name} at this view`}>{v.name || 'Untitled view'}</button></li>)}
              </ul>
            ) : <p className="muted">This model has no views yet.</p>}
          </div>
        )}
      </div>
      <div className="panel-actions">
        <button className="btn primary" onClick={() => onOpen()}>Open</button>
        <StarButton name={name} starred={starred} onClick={onStar} />
        <MoreButton name={name} onMenu={onMenu} />
      </div>
    </aside>
  );
}

/** Status, owner and tags, edited in place; each change is saved to the file as it is made. */
function MetadataFields({ meta, onProperty }: { meta: Metadata; onProperty(key: string, value: string): void }) {
  return (
    <div className="panel-meta">
      <label>
        <span>Status</span>
        <select value={meta.status} onChange={(e) => onProperty(STATUS, e.target.value)}>
          <option value="">No status</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          {meta.status && !isKnownStatus(meta.status) && <option value={meta.status}>{meta.status}</option>}
        </select>
      </label>
      <label>
        <span>Owner</span>
        <MetadataField value={meta.owner} placeholder="Team or person" onCommit={(text) => onProperty(OWNER, text.trim())} />
      </label>
      <label>
        <span>Tags</span>
        <MetadataField value={meta.tags.join(', ')} placeholder="payments, target state" onCommit={(text) => onProperty(TAGS, splitTags(text).join(', '))} />
      </label>
    </div>
  );
}

/** A text field committed on Enter or leaving it, Esc reverting; it follows the file. */
function MetadataField({ value, placeholder, onCommit }: { value: string; placeholder: string; onCommit(text: string): void }) {
  return (
    <TextInput
      key={value}
      defaultValue={value}
      placeholder={placeholder}
      spellCheck={false}
      onBlur={(e) => { if (e.currentTarget.value.trim() !== value) onCommit(e.currentTarget.value); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') { e.stopPropagation(); revert(e, value); }
      }}
    />
  );
}

/** The small dialogs: name a new folder, rename, move, confirm a deletion (browser). */
function LibraryDialog({ dialog, folders, onClose, onSubmit }: {
  dialog: Dialog;
  folders: LibraryEntry[];
  onClose(): void;
  /** Resolves with an error to show, or null when done. */
  onSubmit(value: string): Promise<string | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const initial = dialog.kind === 'rename' ? displayName(dialog.entry.path) : dialog.kind === 'move' ? parentOf(dialog.entry.path) : '';
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => {
    ref.current?.showModal();
    input.current?.select();
  }, []);

  const named = dialog.kind === 'new-folder' || dialog.kind === 'rename';
  const problem = named ? nameError(value) : null;
  const unchanged = (dialog.kind === 'rename' || dialog.kind === 'move') && value === initial;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || problem || unchanged) return;
    setBusy(true);
    const err = await onSubmit(value.trim());
    setBusy(false);
    if (err) setError(err);
  };

  const entry = 'entry' in dialog ? dialog.entry : null;
  const heading = {
    'new-folder': 'New folder',
    rename: `Rename ${entry?.kind}`,
    move: `Move “${entry && displayName(entry.path)}”`,
    delete: `Delete “${entry && displayName(entry.path)}”?`,
  }[dialog.kind];
  const confirm = { 'new-folder': 'Create', rename: 'Rename', move: 'Move', delete: 'Delete' }[dialog.kind];
  // Where an entry may move: the top level or any folder but itself and its own subfolders.
  const targets = dialog.kind === 'move'
    ? ['', ...folders.map((f) => f.path)].filter((p) => dialog.entry.kind !== 'folder' || (p !== dialog.entry.path && !isInside(p, dialog.entry.path)))
    : [];

  return (
    <dialog ref={ref} className="confirm lib-dialog" aria-labelledby="lib-dialog-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form onSubmit={submit}>
        <div className="confirm-body">
          <h2 id="lib-dialog-title">{heading}</h2>
          {named && (
            <div className="lib-field">
              <label htmlFor="lib-name">Name</label>
              <TextInput id="lib-name" ref={input} value={value} autoComplete="off" spellCheck={false} aria-invalid={!!(error || (problem && value !== initial))} onChange={(e) => { setValue(e.target.value); setError(null); }} />
              {dialog.kind === 'rename' && dialog.entry.kind === 'model' && <p className="lib-note">Renames the file. The model’s name inside it stays as it is.</p>}
            </div>
          )}
          {dialog.kind === 'move' && (
            <div className="lib-field">
              <label htmlFor="lib-target">Folder</label>
              <select id="lib-target" value={value} onChange={(e) => { setValue(e.target.value); setError(null); }}>
                {targets.map((p) => <option key={p} value={p}>{p ? p.split('/').join(' / ') : 'Library (top level)'}</option>)}
              </select>
            </div>
          )}
          {dialog.kind === 'delete' && (
            <p>
              {dialog.entry.kind === 'folder'
                ? `The folder and every model in it will be deleted from this browser. This cannot be undone.`
                : 'The model will be deleted from this browser. This cannot be undone. Download it first to keep a copy.'}
            </p>
          )}
          <p className="lib-error" role="alert">{error ?? (problem && value !== initial ? problem : '')}</p>
        </div>
        <div className="confirm-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className={`btn ${dialog.kind === 'delete' ? 'danger' : 'primary'}`} disabled={busy || !!problem || unchanged}>{confirm}</button>
        </div>
      </form>
    </dialog>
  );
}
