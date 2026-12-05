// The app shell: the library, an open model (Workspace) or the notation sheet (#/notation).
// It owns the open model and its file, saving, the unsaved-changes prompts, the command palette
// and the global keyboard shortcuts, which dispatch through the action registry to whichever
// screen is showing.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { About } from './About';
import { action, actionForKey, addTypeActions, isEnabled, isTyping, type ActionContext, type AppCommands } from './actions';
import { CommandPalette } from './CommandPalette';
import { isTemplate, metamodel, openModel, type OpenModel } from './core';
import { ChangedOnDiskDialog, modalOpen, UnsavedDialog, type UnsavedChoice } from './Dialog';
import { baseName, type Host, type HostEvents, type OpenedFile } from './host';
import type { HistoryState } from './model';
import { KeyboardShortcuts } from './KeyboardShortcuts';
import { NotationSheet } from './NotationSheet';
import { EXTENSION, fileStem } from './library';
import { LibraryPage, libraryFolder } from './LibraryPage';
import { NewModelDialog } from './NewModelDialog';
import type { OpenError } from './openError';
import { SAMPLE, exampleFile, makeModel, type Example, type Starter } from './starters';
import { setThemeSetting, useTheme } from './theme';
import { useToast } from './toast';
import { Workspace, type WorkspaceHandle } from './Workspace';

interface Doc {
  id: number;
  file: OpenedFile;
  model: OpenModel;
  restore?: ReturnType<WorkspaceHandle['snapshot']>;
  /** A view to open or an element to show once open. */
  at?: string;
}

const NO_HISTORY: HistoryState = { undo: null, redo: null, dirty: false };

const subscribeHash = (f: () => void) => {
  addEventListener('hashchange', f);
  return () => removeEventListener('hashchange', f);
};


let docIds = 0;

export function App({ host }: { host: Host }) {
  const hash = useSyncExternalStore(subscribeHash, () => location.hash);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<OpenError | null>(null);
  const [palette, setPalette] = useState(false);
  const [panel, setPanel] = useState<'shortcuts' | 'about' | null>(null);
  /** The New model dialog shows. */
  const [creating, setCreating] = useState(false);
  const [unsaved, setUnsaved] = useState<((c: UnsavedChoice) => void) | null>(null);
  /** The open file changed on disk: its path, while the app asks whether to reload it. */
  const [changedOnDisk, setChangedOnDisk] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const { theme } = useTheme();
  const handle = useRef<WorkspaceHandle | null>(null);
  /** Models told that saving changed their file's form (`save`). */
  const formatNoticed = useRef(new Set<number>());
  const docRef = useRef(doc);
  docRef.current = doc;
  const mm = useMemo(() => {
    const m = metamodel();
    addTypeActions(m);
    return m;
  }, []);

  // The undo history's state, for the toolbar, the window title and the prompts.
  const [undoState, setUndoState] = useState<HistoryState>(NO_HISTORY);
  useEffect(() => {
    if (!doc) return setUndoState(NO_HISTORY);
    const update = () => setUndoState(doc.model.history());
    update();
    return doc.model.subscribe(update);
  }, [doc]);
  const historyRef = useRef(undoState);
  historyRef.current = undoState;
  useEffect(() => host.setDirty(undoState.dirty), [host, undoState.dirty]);
  // The browser asks before a reload or close loses unsaved changes.
  useEffect(() => {
    if (!undoState.dirty || host.kind !== 'browser') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [undoState.dirty, host]);

  /** Opens a file's bytes as the model; `keep` restores the tabs (a reload of the same file),
   *  `at` opens that view or shows that element. An Archi template opens as the new model Archi
   *  makes from it, which has no file yet: the first save asks where. */
  const open = useCallback(async (file: Promise<OpenedFile | null>, keep = false, at?: string) => {
    setBusy(true);
    let name: string | null = null;
    try {
      const f = await file;
      if (!f) return;
      name = f.name;
      const template = isTemplate(f.bytes);
      const model = openModel(f.bytes, template ? 'template' : 'file');
      const shown: OpenedFile = template ? { name: fileStem(model.summary.name) + EXTENSION, path: null, bytes: new Uint8Array() } : f;
      // A plain model kept in a Git work tree has its images in a folder beside it (Archi's form).
      if (!template && f.path && host.readImage && !model.isArchive) {
        for (const path of model.imagePaths()) {
          const bytes = await host.readImage(f.path, path);
          if (bytes) model.loadImage(path, bytes);
        }
      }
      const restore = keep ? handle.current?.snapshot() : undefined;
      docRef.current?.model.close();
      handle.current = null;
      setDoc({ id: ++docIds, file: shown, model, restore, at });
      setError(null);
      host.showing(shown);
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (docRef.current) showToast(`Could not open ${name ?? 'the model'}: ${message}`);
      else setError({ file: name, message });
    } finally {
      setBusy(false);
    }
  }, [host, showToast]);

  /** The save running now: one at a time, so a double-click does not save (or add) twice. */
  const saving = useRef<Promise<boolean> | null>(null);
  /** Saves the open model (Save As asks where on the desktop; the browser downloads a copy). */
  const save = useCallback((saveAs: boolean): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      const d = docRef.current;
      if (!d) return false;
      // A field being edited commits on blur: blur it first so its change is in what we save.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      try {
        const m = d.model;
        // The revision the written bytes are of: an edit made while the save runs stays unsaved.
        let written = -1;
        const at = <T,>(f: () => T) => () => { written = m.rev(); return f(); };
        const where = await host.save(d.file, {
          bytes: at(() => m.save()),
          folder: at(() => (!m.isArchive && m.savesAsArchive() ? m.savePlain() : null)),
        }, saveAs);
        if (!where) return false;
        // A downloaded copy leaves the model where it was, with its unsaved changes.
        if (!where.downloaded && m.rev() === written) m.markSaved();
        if (where.path !== d.file.path || where.name !== d.file.name) {
          setDoc((cur) => (cur && cur.id === d.id ? { ...cur, file: { ...cur.file, name: where.name, path: where.path } } : cur));
        }
        // A plain model that now has images changes form; say so once per file.
        const format = !m.isArchive && m.savesAsArchive() && !formatNoticed.current.has(d.id)
          ? (where.imagesFolder
            ? `Saved ${where.name} as plain XML with its images in the images folder beside it, as Archi does in a Git folder`
            : `Saved ${where.name} as an archive (a ZIP with model.xml and its images), as Archi saves a model with images`)
          : null;
        if (format) formatNoticed.current.add(d.id);
        if (format) showToast(format);
        else if (where.downloaded) showToast(`Downloaded a copy as ${where.name}`);
        else if (where.added) showToast(`Saved ${where.name} to your library`);
        return true;
      } catch (e) {
        showToast(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    };
    saving.current ??= run().finally(() => { saving.current = null; });
    return saving.current;
  }, [host, showToast]);

  /** Before the model is closed or replaced: true to go ahead (saved, or discarded). */
  const confirmLeave = useCallback(async (): Promise<boolean> => {
    if (!docRef.current || !historyRef.current.dirty) return true;
    const choice = await new Promise<UnsavedChoice>((resolve) => setUnsaved(() => resolve));
    setUnsaved(null);
    if (choice === 'cancel') return false;
    // Leave only once what is open now is saved: an edit made while the save ran (a field still
    // being edited commits first, on blur) stays.
    if (choice === 'save') {
      if (!(await save(false))) return false;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      return !(docRef.current?.model.history().dirty ?? false);
    }
    return true;
  }, [save]);

  const closeModel = useCallback(async () => {
    if (!(await confirmLeave())) return;
    docRef.current?.model.close();
    handle.current = null;
    setDoc(null);
    host.showing(null);
  }, [host, confirmLeave]);

  /** Opens another file in place of this one, after asking about unsaved changes. Nothing to
   *  open (cancelled, or opening in another window): nothing to ask. A failure opens nothing, so
   *  it is reported without asking. */
  const replace = useCallback(async (file: Promise<OpenedFile | null>) => {
    if (!(await file.then(Boolean, () => true))) return;
    if (await confirmLeave()) await open(file);
  }, [confirmLeave, open]);

  /** Makes a new model (blank or from a starter) in the folder the library shows, then opens it
   *  (desktop: in another window when this one has a model). Resolves with an error, or null. */
  const createModel = useCallback(async (starter: Starter | null): Promise<string | null> => {
    try {
      const m = await makeModel(starter);
      const path = await host.library.createModel(libraryFolder(), fileStem(m.name), m.bytes);
      setCreating(false);
      await replace(host.library.open(path));
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [host, replace]);

  /** Where files dropped on the desktop window go while the library shows (it imports them). */
  const libraryDrop = useRef<((paths: string[]) => void) | null>(null);

  /** The actions' context now (menus run actions through it; it is defined further down). */
  const contextRef = useRef<() => ActionContext>(() => { throw new Error('no context yet'); });

  /** Undo and redo from the native menu: in a text field they are the field's own. */
  const textOrModel = useCallback((what: 'undo' | 'redo') => {
    if (isTyping(document.activeElement)) document.execCommand(what);
    else handle.current?.context().app[what]();
  }, []);

  /** Runs the first of these registry actions that applies now. */
  const runFirst = useCallback((ids: string[]) => {
    const c = contextRef.current();
    const a = ids.map(action).find((x) => isEnabled(x, c));
    if (a) a.run(c);
  }, []);

  const events = useRef<HostEvents | null>(null);
  useEffect(() => {
    const e: HostEvents = {
      open: (f) => void replace(Promise.resolve(f)),
      dropped: (paths) => {
        if (!docRef.current && libraryDrop.current) libraryDrop.current(paths);
        else void replace(host.request(paths[0]));
      },
      changedOnDisk: (path) => { if (docRef.current?.file.path === path) setChangedOnDisk(path); },
      command: (id) => {
        if (id === 'close-model') void closeModel();
        else if (id === 'palette') setPalette(true);
        else if (id === 'goto') handle.current?.context().app.openGoTo();
        else if (id === 'save' || id === 'save-as') void save(id === 'save-as');
        else if (id === 'undo' || id === 'redo') textOrModel(id);
        // Select All and Delete from the Edit menu: a text field's own, else ⌘A and ⌫ on the
        // canvas (⌫ in the model tree deletes from the model, after asking).
        else if (id === 'select-all' && isTyping(document.activeElement)) document.execCommand('selectAll');
        else if (id === 'select-all') runFirst(['selection.all']);
        else if (id === 'delete' && isTyping(document.activeElement)) document.execCommand('delete');
        else if (id === 'delete') runFirst(['edit.deleteInTree', 'edit.removeFromView']);
        else if (id === 'shortcuts' || id === 'about') setPanel(id);
        // A menu item that runs a registry action (its accelerator is the action's key).
        else if (id.startsWith('action:')) runFirst([id.slice('action:'.length)]);
      },
      closeRequested: (kind) => {
        void confirmLeave().then((go) => { if (go) host.close(kind); });
      },
      error: showToast,
    };
    events.current = e;
    const off = host.connect(e);
    return () => { off(); events.current = null; };
  }, [host, replace, closeModel, save, confirmLeave, textOrModel, runFirst, showToast]);

  const base = useMemo(() => ({
    openFile: () => void replace(host.pickFile()),
    openSample: () => void replace(exampleFile(SAMPLE)),
    openExample: (example: Example) => void replace(exampleFile(example)),
    newModel: () => { setPalette(false); setCreating(true); },
    closeModel: () => void closeModel(),
    openPalette: () => setPalette(true),
    openShortcuts: () => { setPalette(false); setPanel('shortcuts'); },
    openAbout: () => { setPalette(false); setPanel('about'); },
    showNotationSheet: () => { location.hash = '#/notation'; },
    setTheme: setThemeSetting,
    copy: (text: string, what: string) => {
      navigator.clipboard.writeText(text).then(() => showToast(`${what} copied`), () => showToast(`Could not copy the ${what.toLowerCase()}`));
    },
    save: () => void save(false),
    saveAs: () => void save(true),
    toast: showToast,
    host,
  }), [replace, host, closeModel, save, showToast]);

  /** The context in the library and the notation sheet: no model. */
  const startContext = useCallback((): ActionContext => {
    const none = () => {};
    const app: AppCommands = {
      ...base, openGoTo: none, openFind: none, toggleSidebar: none, toggleInspector: none, toggleProblems: none, toggleSpecializations: none, importSpecializations: none, setSidebarMode: none,
      openView: none, closeTab: none, closeOtherTabs: none, cycleTab: none, togglePaper: none, fit: none, zoomTo: none, zoomBy: none,
      selectAll: none, clearSelection: none, revealInView: none, revealInTree: none, viewsShowing: () => [],
      undo: none, redo: none, rename: none, nudge: none, removeFromView: none, deleteBendpoints: none, deleteFromModel: none,
      addElement: none, addNote: none, addGroup: none, connect: none,
      copyObjects: () => null, paste: none, duplicate: none, newView: none, newMatrix: none, align: none, layoutView: none, cancelLayout: none,
      openExport: none, exportAgain: none, copyImage: none,
    };
    return {
      hasModel: false, view: null, selection: [], node: null, subject: null, group: null, tabs: [], tab: null, theme, paper: false,
      panes: { sidebar: false, inspector: false, problems: false, specializations: false }, profiles: [], sidebarMode: 'views', history: NO_HISTORY, canPaste: false, layingOut: false, app,
    };
  }, [base, theme]);

  const notation = hash === '#/notation';
  const context = useCallback(() => (doc && !notation && handle.current ? handle.current.context() : startContext()), [doc, notation, startContext]);
  contextRef.current = context;

  // Global shortcuts from the registry. Typing in a field is left alone except for actions
  // marked `whileTyping`; open dialogs and menus handle their own keys.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (e.defaultPrevented || modalOpen() || document.querySelector('.ctx-menu')) return;
    // Enter on a focused button presses it.
    if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) return;
    const c = context();
    const a = actionForKey(e, c, isTyping(e.target));
    if (!a) return;
    e.preventDefault();
    a.run(c);
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Test hook (web/e2e).
  useEffect(() => {
    window.__strata = {
      ...window.__strata,
      model: () => docRef.current?.model ?? null,
      openBytes: (name: string, bytes: number[], path?: string) => open(Promise.resolve({ name, path: path ?? null, bytes: new Uint8Array(bytes) })),
      hostEvent: (name: string, arg: string) => events.current?.[name as 'changedOnDisk' | 'command'](arg),
      state: () => {
        const c = handle.current?.context();
        return c ? { active: c.view?.id ?? null, tabs: c.tabs, selection: c.selection, subject: c.subject } : null;
      },
    };
  }, [open]);

  // The window title: what is open (the view, the file's name) and a dot for unsaved changes.
  // The desktop app titles its window itself, from the same name.
  const [title, setTitle] = useState<string | null>(null);
  const shown = doc && !notation ? title : notation ? 'Notation' : null;
  useEffect(() => {
    document.title = shown ? `${undoState.dirty ? '• ' : ''}${shown} — strata` : 'strata';
    host.setTitle(shown);
  }, [shown, undoState.dirty, host]);

  return (
    <>
      {notation ? (
        <NotationSheet onBack={() => { location.hash = ''; }} />
      ) : doc ? (
        <Workspace
          key={doc.id}
          model={doc.model}
          mm={mm}
          file={doc.file}
          base={base}
          history={undoState}
          handle={handle}
          restore={doc.restore}
          at={doc.at}
          onTitle={setTitle}
        />
      ) : (
        <LibraryPage
          host={host}
          busy={busy}
          error={error}
          onOpen={(f, at) => void open(f, false, at)}
          onOpenFile={base.openFile}
          onNewModel={base.newModel}
          onExample={base.openExample}
          onNotation={base.showNotationSheet}
          toast={showToast}
          dropped={libraryDrop}
        />
      )}
      {creating && <NewModelDialog folder={libraryFolder() ? baseName(libraryFolder()) : null} onPick={createModel} onClose={() => setCreating(false)} />}
      {palette && <CommandPalette context={context()} mm={mm} onClose={() => setPalette(false)} />}
      {panel === 'shortcuts' && <KeyboardShortcuts onClose={() => setPanel(null)} />}
      {panel === 'about' && <About desktop={host.kind === 'desktop'} onClose={() => setPanel(null)} />}
      {unsaved && doc && <UnsavedDialog name={doc.model.summary.name || doc.file.name} onClose={unsaved} />}
      {changedOnDisk && doc && (
        <ChangedOnDiskDialog
          name={baseName(changedOnDisk)}
          dirty={undoState.dirty}
          onClose={(reload) => {
            const path = changedOnDisk;
            setChangedOnDisk(null);
            if (reload) void open(host.openPath(path), true);
          }}
        />
      )}
      {toast && (
        <div className="toast app-toast" role="status">
          {toast.message}
          {toast.action && <button className="toast-action" onClick={toast.action.run}>{toast.action.label}</button>}
        </div>
      )}
    </>
  );
}
