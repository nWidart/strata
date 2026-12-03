// An open model: toolbar, sidebar tree, tab strip, canvas, inspector and problems (POC-PLAN.md
// §4). Read-only in M2. The state the panes share lives in a small store (workspace.ts); the
// actions in actions.ts run the commands implemented here.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { MENUS, buildMenu, hintOf, type ActionContext, type AppCommands, type MenuSpec, type Subject } from './actions';
import { Canvas, type CanvasApi, type CanvasTarget } from './Canvas';
import { ContextMenu, type MenuState } from './ContextMenu';
import type { OpenModel } from './core';
import { GoTo } from './GoTo';
import type { OpenedFile } from './host';
import { BackIcon, CheckCircleIcon, DiagramIcon, InspectorIcon, PaperIcon, SearchIcon, SidebarIcon, WarningIcon } from './icons';
import { Inspector, viewpointLabel } from './Inspector';
import type { Metamodel, Problem, SearchHit, TreeItem, ViewData } from './model';
import { ModelTree, subjectOf } from './ModelTree';
import { ProblemsPanel } from './Problems';
import { usePane, Splitter } from './Splitter';
import { useStore } from './store';
import { Tabs } from './Tabs';
import { ThemeToggle } from './ThemeToggle';
import { useTheme } from './theme';
import { createWorkspaceStore, WorkspaceContext, type Workspace as WorkspaceValue, type WorkspaceState } from './workspaceState';

/** What App shares with the workspace: its own commands, and a way to read the context. */
export interface WorkspaceHandle {
  context(): ActionContext;
  /** Tabs and selection to restore after a reload. */
  snapshot(): Pick<WorkspaceState, 'tabs' | 'active' | 'sidebarMode' | 'expanded' | 'paper'>;
}

type Base = Pick<AppCommands, 'openFile' | 'openSample' | 'closeModel' | 'openPalette' | 'showNotationSheet' | 'setTheme' | 'copy'>;

export function Workspace({ model, mm, file, base, handle, restore, onTitle }: {
  model: OpenModel;
  mm: Metamodel;
  file: OpenedFile;
  base: Base;
  handle: MutableRefObject<WorkspaceHandle | null>;
  restore?: ReturnType<WorkspaceHandle['snapshot']>;
  onTitle(title: string): void;
}) {
  const store = useMemo(() => {
    const s = createWorkspaceStore();
    if (restore) s.set({ ...restore, tabs: restore.tabs.filter((t) => model.view(t)), active: restore.active && model.view(restore.active) ? restore.active : null });
    return s;
  }, [model, restore]);
  const ws: WorkspaceValue = useMemo(() => ({ model, mm, store }), [model, mm, store]);
  const { theme } = useTheme();
  const sidebar = usePane({ key: 'strata.sidebar', width: 280, min: 220, max: 480 });
  const inspector = usePane({ key: 'strata.inspector', width: 320, min: 260, max: 520 });
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [goto, setGoto] = useState(false);
  const canvas = useRef<CanvasApi | null>(null);

  const active = useStore(store, (s) => s.active);
  const mode = useStore(store, (s) => s.sidebarMode);
  const selection = useStore(store, (s) => s.selection);
  const view: ViewData | null = active ? model.view(active) : null;
  const problems = model.problems();
  const summary = model.summary;

  useEffect(() => {
    onTitle(view ? `${view.name || 'Unnamed view'} — ${summary.name || file.name}` : summary.name || file.name);
  }, [view, summary.name, file.name, onTitle]);

  const seq = useRef(0);
  const conceptViews = useCallback((id: string) => (model.concept(id)?.views ?? []).map((v) => ({ id: v.id, name: v.name })), [model]);

  /** The diagram objects and connections showing a concept in a view. */
  const occurrences = useCallback((v: ViewData, conceptId: string) => [
    ...v.nodes.filter((n) => n.concept === conceptId).map((n) => n.id),
    ...v.connections.filter((c) => c.relationship === conceptId && !c.hidden).map((c) => c.id),
  ], []);

  const openView = useCallback((id: string) => {
    if (!model.view(id)) return;
    store.set((s) => ({
      tabs: s.tabs.includes(id) ? s.tabs : [...s.tabs.slice(0, s.active ? s.tabs.indexOf(s.active) + 1 : s.tabs.length), id, ...s.tabs.slice(s.active ? s.tabs.indexOf(s.active) + 1 : s.tabs.length)],
      active: id,
      selection: s.active === id ? s.selection : [],
    }));
  }, [model, store]);

  /** Switches the sidebar; the model tree opens on the focused concept. */
  const setMode = (m: 'views' | 'model') => {
    const s = store.get();
    const concept = s.subject && (s.subject.kind === 'element' || s.subject.kind === 'relationship');
    store.set({ sidebarMode: m, ...(m === 'model' && concept && s.sidebarMode !== m ? { treeReveal: { id: s.subject!.id, seq: ++seq.current } } : {}) });
  };

  const commands: AppCommands = {
    ...base,
    openGoTo: () => { setMenu(null); setGoto(true); },
    toggleSidebar: sidebar.toggle,
    toggleInspector: inspector.toggle,
    toggleProblems: () => setProblemsOpen((o) => !o),
    setSidebarMode: (m) => {
      setMode(m);
      sidebar.setPane((p) => ({ ...p, open: true }));
    },
    openView,
    closeTab: (id) => store.set((s) => {
      const i = s.tabs.indexOf(id);
      const tabs = s.tabs.filter((t) => t !== id);
      const active = s.active !== id ? s.active : tabs[Math.min(i, tabs.length - 1)] ?? null;
      return { tabs, active, selection: s.active === active ? s.selection : [] };
    }),
    closeOtherTabs: (id) => store.set((s) => ({ tabs: [id], active: id, selection: s.active === id ? s.selection : [] })),
    cycleTab: (by) => store.set((s) => {
      if (s.tabs.length < 2 || !s.active) return {};
      const i = (s.tabs.indexOf(s.active) + by + s.tabs.length) % s.tabs.length;
      return { active: s.tabs[i], selection: [] };
    }),
    togglePaper: () => store.set((s) => {
      if (!s.active) return {};
      const paper = new Set(s.paper);
      if (paper.has(s.active)) paper.delete(s.active);
      else paper.add(s.active);
      return { paper };
    }),
    fit: () => canvas.current?.fit(),
    zoomTo: (z) => canvas.current?.zoomTo(z),
    zoomBy: (d) => canvas.current?.zoomBy(d),
    selectAll: () => {
      if (!view) return;
      store.set({ selection: [...view.nodes.map((n) => n.id), ...view.connections.filter((c) => !c.hidden).map((c) => c.id)] });
    },
    clearSelection: () => store.set({ selection: [], subject: null }),
    revealInView: (conceptId, viewId) => {
      const views = conceptViews(conceptId);
      const target = viewId ?? (active && views.some((v) => v.id === active) ? active : views[0]?.id);
      if (!target) return;
      openView(target);
      const v = model.view(target)!;
      const ids = occurrences(v, conceptId);
      const c = model.concept(conceptId);
      store.set({ selection: ids, subject: c ? { id: c.id, kind: c.kind, name: c.name } : null, canvasReveal: { ids, seq: ++seq.current } });
    },
    revealInTree: (id) => {
      sidebar.setPane((p) => ({ ...p, open: true }));
      store.set({ treeReveal: { id, seq: ++seq.current } });
    },
    viewsShowing: conceptViews,
  };

  const context = (over?: Partial<ActionContext>): ActionContext => {
    const s = store.get();
    const v = s.active ? model.view(s.active) : null;
    return {
      hasModel: true,
      view: v,
      selection: s.selection,
      node: s.selection.length === 1 ? v?.nodes.find((n) => n.id === s.selection[0]) ?? null : null,
      subject: s.subject,
      tabs: s.tabs,
      tab: null,
      theme,
      paper: !!v && s.paper.has(v.id),
      panes: { sidebar: sidebar.pane.open, inspector: inspector.pane.open, problems: problemsOpen },
      sidebarMode: s.sidebarMode,
      app: commands,
      ...over,
    };
  };
  handle.current = {
    context: () => context(),
    snapshot: () => {
      const s = store.get();
      return { tabs: s.tabs, active: s.active, sidebarMode: s.sidebarMode, expanded: s.expanded, paper: s.paper };
    },
  };

  // Canvas selection → the inspector's subject and the tree.
  useEffect(() => {
    if (!view || selection.length !== 1) return;
    const node = view.nodes.find((n) => n.id === selection[0]);
    const conn = view.connections.find((c) => c.id === selection[0]);
    const id = node?.concept ?? conn?.relationship;
    const s = store.get();
    if (!id || s.subject?.id === id) return;
    const c = model.concept(id);
    if (!c) return;
    store.set({ subject: { id, kind: c.kind, name: c.name } });
    if (s.sidebarMode === 'model') store.set({ treeReveal: { id, seq: ++seq.current } });
  }, [selection, view, model, store]);

  /** Focus a concept, view or folder from the tree, the inspector or ⌘P. */
  const focus = useCallback((subject: Subject, revealTree: boolean) => {
    if (subject.kind === 'view') return openView(subject.id);
    const s = store.get();
    const v = s.active ? model.view(s.active) : null;
    const ids = v ? occurrences(v, subject.id) : [];
    store.set({ subject, selection: ids, ...(revealTree ? { treeReveal: { id: subject.id, seq: ++seq.current } } : {}), ...(ids.length && revealTree ? { canvasReveal: { ids, seq: ++seq.current } } : {}) });
  }, [model, store, openView, occurrences]);

  const showMenu = (spec: MenuSpec[], x: number, y: number, over: Partial<ActionContext>, title?: string) => {
    const items = buildMenu(spec, context(over));
    if (items.length) setMenu({ x, y, items, title });
  };

  const onCanvasMenu = (t: CanvasTarget) => {
    if (t.kind === 'pane') return showMenu(MENUS.pane, t.x, t.y, {});
    const s = store.get();
    const v = s.active ? model.view(s.active) : null;
    const node = v?.nodes.find((n) => n.id === t.id);
    const conn = v?.connections.find((c) => c.id === t.id);
    const conceptId = node?.concept ?? conn?.relationship;
    const c = conceptId ? model.concept(conceptId) : null;
    const subject: Subject | null = c ? { id: c.id, kind: c.kind, name: c.name } : null;
    showMenu(t.kind === 'node' ? MENUS.node : MENUS.edge, t.x, t.y, { subject, node: node ?? null }, c?.name || node?.name || undefined);
  };

  const onTreeMenu = (item: TreeItem, x: number, y: number) => {
    if (item.kind === 'view') return showMenu(MENUS.tab.slice(0, 0).concat(['item.copyName', 'item.copyId']), x, y, { subject: subjectOf(item) }, item.name);
    showMenu(MENUS.tree, x, y, { subject: subjectOf(item) }, item.name || undefined);
  };

  const pick = (hit: SearchHit, inView: boolean) => {
    const subject: Subject = { id: hit.id, kind: hit.kind, name: hit.name };
    if (hit.kind === 'view') openView(hit.id);
    else if (inView && conceptViews(hit.id).length) commands.revealInView(hit.id);
    else focus(subject, true);
  };

  const revealProblem = (p: Problem) => {
    if (!p.id) return;
    if (p.view) {
      openView(p.view);
      store.set({ selection: [p.id], canvasReveal: { ids: [p.id], seq: ++seq.current } });
    } else commands.revealInTree(p.id);
  };

  const ctx = context();
  const sidebarStyle = { width: sidebar.pane.width };
  return (
    <WorkspaceContext value={ws}>
      <div className="app workspace">
        <header className="toolbar ws-toolbar">
          <button className="icon-btn back" onClick={base.closeModel} aria-label="Close model and go back to the start screen" title="Back to the start screen">
            <BackIcon />
          </button>
          <div className="doc-title">
            <strong className="doc-name" title={file.path ?? file.name}>{summary.name || file.name}</strong>
            {view && (
              <>
                <span className="crumb-sep">/</span>
                <span className="crumb" title={view.name}>{view.name || 'Unnamed view'}</span>
              </>
            )}
          </div>
          <span className="spacer" />
          <button className="search-btn" onClick={commands.openGoTo} title={`Go to an element, relationship or view (${hintOf('goto.open')})`}>
            <SearchIcon />
            <span className="search-label">Go to…</span>
            <kbd>{hintOf('goto.open')}</kbd>
          </button>
          <button className="kbd-btn" onClick={base.openPalette} title={`Command palette (${hintOf('palette.open')})`} aria-label="Command palette">
            <kbd>{hintOf('palette.open')}</kbd>
          </button>
          <span className="toolbar-sep" />
          <button
            className={`problems-btn${problems.length ? ' has' : ''}${problemsOpen ? ' on' : ''}`}
            onClick={() => setProblemsOpen((o) => !o)}
            aria-pressed={problemsOpen}
            title={problems.length ? 'Show problems' : 'No problems found'}
          >
            {problems.length ? <WarningIcon /> : <CheckCircleIcon />}
            <span>{problems.length ? `${problems.length} problem${problems.length === 1 ? '' : 's'}` : 'No problems'}</span>
          </button>
          <span className="toolbar-sep" />
          <button className={`icon-btn${sidebar.pane.open ? ' on' : ''}`} aria-pressed={sidebar.pane.open} aria-label="Sidebar" title={`Sidebar (${hintOf('layout.sidebar')})`} onClick={sidebar.toggle}><SidebarIcon /></button>
          <button className={`icon-btn${inspector.pane.open ? ' on' : ''}`} aria-pressed={inspector.pane.open} aria-label="Inspector" title={`Inspector (${hintOf('layout.inspector')})`} onClick={inspector.toggle}><InspectorIcon /></button>
          <ThemeToggle />
        </header>
        <div className="ws-body">
          {sidebar.pane.open && (
            <aside className="sidebar" style={sidebarStyle} aria-label="Model">
              <div className="pane-head">
                <div className="segmented" role="tablist" aria-label="Sidebar">
                  {(['views', 'model'] as const).map((m) => (
                    <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)} title={`${m === 'views' ? 'Views' : 'Model tree'} (${hintOf(m === 'views' ? 'layout.views' : 'layout.model')})`}>
                      {m === 'views' ? 'Views' : 'Model'}
                    </button>
                  ))}
                </div>
                <span className="pane-meta">{mode === 'views' ? `${summary.stats.views + summary.stats.sketchViews + summary.stats.canvasViews}` : `${summary.stats.elements + summary.stats.relationships}`}</span>
              </div>
              <ModelTree onOpenView={openView} onSelect={(item) => focus(subjectOf(item), false)} onMenu={onTreeMenu} />
            </aside>
          )}
          <Splitter side="left" pane={sidebar.pane} setPane={sidebar.setPane} toggle={sidebar.toggle} min={220} max={480} label="sidebar" />
          <main className="ws-main">
            <Tabs
              onActivate={(id) => store.set((s) => ({ active: id, selection: s.active === id ? s.selection : [] }))}
              onClose={commands.closeTab}
              onMenu={(id, x, y) => showMenu(MENUS.tab, x, y, { tab: id, paper: store.get().paper.has(id) })}
            />
            <div className="ws-canvas">
              {view?.kind === 'archimate' ? (
                <Canvas view={view} api={canvas} context={ctx} onMenu={onCanvasMenu} onOpenView={openView} />
              ) : view ? (
                <Unsupported view={view} />
              ) : (
                <PickAView model={model} onOpen={openView} />
              )}
            </div>
            {problemsOpen && <ProblemsPanel problems={problems} onReveal={revealProblem} onClose={() => setProblemsOpen(false)} />}
          </main>
          <Splitter side="right" pane={inspector.pane} setPane={inspector.setPane} toggle={inspector.toggle} min={260} max={520} label="inspector" />
          {inspector.pane.open && (
            <div className="inspector-wrap" style={{ width: inspector.pane.width }}>
              <Inspector app={commands} onFocus={focus} />
            </div>
          )}
        </div>
        {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
        {goto && <GoTo onPick={pick} onClose={() => setGoto(false)} />}
      </div>
    </WorkspaceContext>
  );
}

function Unsupported({ view }: { view: ViewData }) {
  const kind = view.kind === 'sketch' ? 'Sketch' : 'Canvas';
  return (
    <div className="ws-empty" role="status">
      <PaperIcon size={28} />
      <h2>{kind} views are not supported yet</h2>
      <p>
        “{view.name || 'Unnamed view'}” holds {view.unsupportedObjects} object{view.unsupportedObjects === 1 ? '' : 's'}.
        It is kept unchanged when you save.
      </p>
    </div>
  );
}

function PickAView({ model, onOpen }: { model: OpenModel; onOpen(id: string): void }) {
  const views = useMemo(() => {
    const out: TreeItem[] = [];
    const walk = (items: TreeItem[]) => items.forEach((i) => (i.kind === 'folder' ? walk(model.folderChildren(i.id) ?? []) : i.kind === 'view' && out.push(i)));
    const d = (model.folderChildren(null) ?? []).find((f) => f.type === 'diagrams');
    if (d) walk(model.folderChildren(d.id) ?? []);
    return out;
  }, [model]);
  return (
    <div className="ws-empty pick">
      <DiagramIcon />
      <h2>Pick a view</h2>
      <p>
        {views.length ? `This model has ${views.length} view${views.length === 1 ? '' : 's'}. Open one from the sidebar, or press ` : 'This model has no views. Browse its concepts in the sidebar, or press '}
        <kbd>{hintOf('goto.open')}</kbd> to go to anything by name.
      </p>
      {views.length > 0 && (
        <ul className="pick-list">
          {views.slice(0, 8).map((v) => {
            const data = model.view(v.id);
            return (
              <li key={v.id}>
                <button onClick={() => onOpen(v.id)}>
                  <DiagramIcon />
                  <span className="pick-name">{v.name || 'Unnamed view'}</span>
                  {data?.viewpoint && <span className="pick-meta">{viewpointLabel(data.viewpoint)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
