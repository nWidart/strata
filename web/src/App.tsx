// The app shell: the start screen, an open model (Workspace) or the notation sheet (#/notation).
// It owns the open model, the command palette and the global keyboard shortcuts, which dispatch
// through the action registry to whichever screen is showing.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { actionForKey, isTyping, type ActionContext, type AppCommands } from './actions';
import { CommandPalette } from './CommandPalette';
import { metamodel, openModel, type OpenModel } from './core';
import type { Host, OpenedFile } from './host';
import { NotationSheet } from './NotationSheet';
import sampleUrl from '../../fixtures/archi/Archisurance.archimate?url';
import { StartScreen } from './StartScreen';
import { setThemeSetting, useTheme } from './theme';
import { useToast } from './toast';
import { Workspace, type WorkspaceHandle } from './Workspace';

interface Doc {
  id: number;
  file: OpenedFile;
  model: OpenModel;
  restore?: ReturnType<WorkspaceHandle['snapshot']>;
}

const subscribeHash = (f: () => void) => {
  addEventListener('hashchange', f);
  return () => removeEventListener('hashchange', f);
};

export async function sampleFile(): Promise<OpenedFile> {
  const res = await fetch(sampleUrl);
  if (!res.ok) throw new Error(`The sample could not be loaded (${res.status}).`);
  return { name: 'Archisurance.archimate', path: null, bytes: new Uint8Array(await res.arrayBuffer()) };
}

let docIds = 0;

export function App({ host }: { host: Host }) {
  const hash = useSyncExternalStore(subscribeHash, () => location.hash);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [palette, setPalette] = useState(false);
  const [toast, showToast] = useToast();
  const { theme } = useTheme();
  const handle = useRef<WorkspaceHandle | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const mm = useMemo(() => metamodel(), []);

  /** Opens a file's bytes as the model; `keep` restores the tabs (a reload of the same file). */
  const open = useCallback(async (file: Promise<OpenedFile | null>, keep = false) => {
    setBusy(true);
    try {
      const f = await file;
      if (!f) return;
      const model = openModel(f.bytes);
      const restore = keep ? handle.current?.snapshot() : undefined;
      docRef.current?.model.close();
      handle.current = null;
      setDoc({ id: ++docIds, file: f, model, restore });
      setError(null);
      host.showing(f);
      if (location.hash) history.replaceState(null, '', location.pathname + location.search);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (docRef.current) showToast(`Could not open the model: ${message}`);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }, [host, showToast]);

  const closeModel = useCallback(() => {
    docRef.current?.model.close();
    handle.current = null;
    setDoc(null);
    host.showing(null);
  }, [host]);

  useEffect(() => host.connect({
    open: (f) => void open(Promise.resolve(f)),
    reload: (f) => void open(Promise.resolve(f), true),
    command: (id) => {
      if (id === 'close-model') closeModel();
      else if (id === 'palette') setPalette(true);
      else if (id === 'goto') handle.current?.context().app.openGoTo();
    },
    error: showToast,
  }), [host, open, closeModel, showToast]);

  const base = useMemo(() => ({
    openFile: () => void open(host.pickFile()),
    openSample: () => void open(sampleFile()),
    closeModel,
    openPalette: () => setPalette(true),
    showNotationSheet: () => { location.hash = '#/notation'; },
    setTheme: setThemeSetting,
    copy: (text: string, what: string) => {
      navigator.clipboard.writeText(text).then(() => showToast(`${what} copied`), () => showToast(`Could not copy the ${what.toLowerCase()}`));
    },
  }), [open, host, closeModel, showToast]);

  /** The context on the start screen and the notation sheet: no model. */
  const startContext = useCallback((): ActionContext => {
    const none = () => {};
    const app: AppCommands = {
      ...base, openGoTo: none, toggleSidebar: none, toggleInspector: none, toggleProblems: none, setSidebarMode: none,
      openView: none, closeTab: none, closeOtherTabs: none, cycleTab: none, togglePaper: none, fit: none, zoomTo: none, zoomBy: none,
      selectAll: none, clearSelection: none, revealInView: none, revealInTree: none, viewsShowing: () => [],
    };
    return {
      hasModel: false, view: null, selection: [], node: null, subject: null, tabs: [], tab: null, theme, paper: false,
      panes: { sidebar: false, inspector: false, problems: false }, sidebarMode: 'views', app,
    };
  }, [base, theme]);

  const notation = hash === '#/notation';
  const context = useCallback(() => (doc && !notation && handle.current ? handle.current.context() : startContext()), [doc, notation, startContext]);

  // Global shortcuts from the registry. Typing in a field is left alone except for actions
  // marked `whileTyping`; open dialogs and menus handle their own keys.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (e.defaultPrevented || document.querySelector('dialog[open], .ctx-menu')) return;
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
      openBytes: (name: string, bytes: number[]) => open(Promise.resolve({ name, path: null, bytes: new Uint8Array(bytes) })),
      state: () => {
        const c = handle.current?.context();
        return c ? { active: c.view?.id ?? null, tabs: c.tabs, selection: c.selection, subject: c.subject } : null;
      },
    };
  }, [open]);

  const setTitle = useCallback((title: string) => { document.title = `${title} — strata`; }, []);
  useEffect(() => { if (!doc || notation) document.title = notation ? 'Notation — strata' : 'strata'; }, [doc, notation]);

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
          handle={handle}
          restore={doc.restore}
          onTitle={setTitle}
        />
      ) : (
        <StartScreen
          host={host}
          busy={busy}
          error={error}
          onOpen={base.openFile}
          onSample={base.openSample}
          onFile={(f) => void open(f)}
          onNotation={base.showNotationSheet}
        />
      )}
      {palette && <CommandPalette context={context()} onClose={() => setPalette(false)} />}
      {toast && <div className="toast app-toast" role="status">{toast}</div>}
    </>
  );
}
