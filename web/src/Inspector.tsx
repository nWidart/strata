// The read-only inspector: the selected concept (identity, documentation, properties, relations,
// the views showing it), a group, note or view reference, a multiple selection, or, with nothing
// selected, the open view itself, so it is never blank.
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { AppCommands, Subject } from './actions';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import { CopyIcon, DiagramIcon, FolderIcon, RevealIcon } from './icons';
import type { ConceptData, ElementTypeName, ItemRef, Property, RelationshipTypeName, ViewConnection, ViewData, ViewNode } from './model';
import { itemLabel, ItemIcon } from './ModelTree';
import { RelationshipGlyph } from './RelationshipGlyph';
import { useStore } from './store';
import { useWorkspace } from './workspaceState';

const ACCESS = ['Write', 'Read', 'Access', 'Read/write'];

/** "business_process_cooperation" → "Business Process Cooperation". */
export const viewpointLabel = (id: string) => id.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

function Section({ title, count, children, empty }: { title: string; count?: number; children?: ReactNode; empty?: string }) {
  const [open, setOpen] = useState(true);
  const has = count === undefined ? !!children : count > 0;
  return (
    <section className="insp-section">
      <button className="insp-heading" aria-expanded={open} onClick={() => setOpen(!open)}>
        {title}
        {count !== undefined && count > 0 && <span className="insp-count">{count}</span>}
      </button>
      {open && (has ? <div className="insp-body">{children}</div> : <p className="insp-empty">{empty ?? 'None'}</p>)}
    </section>
  );
}

function Properties({ props }: { props: Property[] }) {
  return (
    <Section title="Properties" count={props.length} empty="No properties">
      <dl className="insp-props">
        {props.map((p, i) => (
          <div key={i} className="insp-prop">
            <dt title={p.key}>{p.key || <em>no key</em>}</dt>
            <dd title={p.value}>{p.value || <span className="muted">—</span>}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Documentation({ text }: { text: string }) {
  return (
    <Section title="Documentation" count={text ? undefined : 0} empty="No documentation">
      {text && <p className="insp-doc">{text}</p>}
    </Section>
  );
}

function IdRow({ id, app }: { id: string; app: AppCommands }) {
  return (
    <div className="insp-id">
      <span className="mono" title={id}>{id}</span>
      <button className="icon-btn" aria-label="Copy id" title="Copy id" onClick={() => app.copy(id, 'Id')}><CopyIcon /></button>
    </div>
  );
}

function RefLink({ item, onFocus }: { item: ItemRef | null | undefined; onFocus(r: ItemRef): void }) {
  if (!item) return <span className="muted">missing</span>;
  return (
    <button className="insp-link" onClick={() => onFocus(item)} title={`Show ${item.name || 'it'}`}>
      <ItemIcon kind={item.kind} type={item.type} />
      <span>{item.name || <em>Unnamed</em>}</span>
    </button>
  );
}

function Header({ icon, kicker, name, children }: { icon: ReactNode; kicker: ReactNode; name: string; children?: ReactNode }) {
  return (
    <header className="insp-head">
      <div className="insp-kicker">{icon}<span>{kicker}</span></div>
      <h2 className={name ? undefined : 'unnamed'}>{name || 'Unnamed'}</h2>
      {children}
    </header>
  );
}

function ConceptPanel({ c, app, onFocus, view }: { c: ConceptData; app: AppCommands; onFocus(r: ItemRef): void; view: ViewData | null }) {
  const { mm } = useWorkspace();
  const t = mm.elements.find((e) => e.name === c.type);
  const r = mm.relationships.find((e) => e.name === c.type);
  const layer = t && mm.layers.find((l) => l.id === t.layer);
  const out = c.relations.filter((x) => x.direction === 'out');
  const inc = c.relations.filter((x) => x.direction === 'in');
  const elsewhere = c.views.filter((v) => v.id !== view?.id);
  const icon = t
    ? <span className="insp-glyph" style={{ '--layer': layerToken(t) } as CSSProperties}><ArchimateGlyph type={t.name as ElementTypeName} size={18} /></span>
    : <span className="insp-glyph rel"><RelationshipGlyph type={c.type as RelationshipTypeName} size={18} accessType={c.accessType} directed={c.directed} /></span>;
  return (
    <>
      <Header icon={icon} kicker={<>{t?.label ?? `${r?.label ?? c.type} relationship`}{layer && <span className="insp-layer"> · {layer.label}</span>}</>} name={c.name}>
        {c.folders.length > 0 && (
          <div className="insp-path" title="Folder">
            <FolderIcon size={12} />
            {c.folders.map((f) => f.name).join(' / ')}
          </div>
        )}
        <IdRow id={c.id} app={app} />
      </Header>
      {c.kind === 'relationship' && (
        <section className="insp-section">
          <div className="insp-ends">
            <div><span className="insp-label">Source</span><RefLink item={c.source} onFocus={onFocus} /></div>
            <div><span className="insp-label">Target</span><RefLink item={c.target} onFocus={onFocus} /></div>
            {c.accessType !== undefined && <div><span className="insp-label">Access</span><span>{ACCESS[c.accessType] ?? c.accessType}</span></div>}
            {c.strength !== undefined && <div><span className="insp-label">Strength</span><span className="mono">{c.strength}</span></div>}
            {c.directed !== undefined && <div><span className="insp-label">Directed</span><span>{c.directed ? 'Yes' : 'No'}</span></div>}
          </div>
        </section>
      )}
      {c.junction && (
        <section className="insp-section">
          <div className="insp-ends"><div><span className="insp-label">Junction</span><span>{c.junction === 'or' ? 'Or' : 'And'}</span></div></div>
        </section>
      )}
      <Documentation text={c.documentation} />
      <Properties props={c.properties} />
      <Section title="Relations" count={c.relations.length} empty="No relations">
        {[['Outgoing', out], ['Incoming', inc]].map(([label, list]) => (list as ConceptData['relations']).length > 0 && (
          <div key={label as string} className="insp-rel-group">
            <div className="insp-sub">{label as string}</div>
            <ul className="insp-list">
              {(list as ConceptData['relations']).map((x) => (
                <li key={x.id + x.direction}>
                  <button className="insp-rel" onClick={() => onFocus({ id: x.id, kind: 'relationship', name: x.name, type: x.type })} title={`${mm.relationships.find((m) => m.name === x.type)?.label ?? x.type}${x.name ? `: ${x.name}` : ''}`}>
                    <RelationshipGlyph type={x.type} />
                    <span className="insp-rel-type">{mm.relationships.find((m) => m.name === x.type)?.label ?? x.type}</span>
                  </button>
                  <RefLink item={x.other} onFocus={onFocus} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Section>
      <Section title="Appears in" count={c.views.length} empty="Not shown in any view">
        <ul className="insp-list">
          {c.views.map((v) => (
            <li key={v.id}>
              <button className={`insp-link${v.id === view?.id ? ' current' : ''}`} onClick={() => app.revealInView(c.id, v.id)} title={`Reveal in ${v.name}`}>
                <span className="item-icon view"><DiagramIcon /></span>
                <span>{v.name || <em>Unnamed view</em>}</span>
                {v.id === view?.id && <span className="insp-badge">open</span>}
              </button>
            </li>
          ))}
        </ul>
        {elsewhere.length > 0 && view && !c.views.some((v) => v.id === view.id) && (
          <button className="btn small" onClick={() => app.revealInView(c.id)}><RevealIcon />Reveal in a view</button>
        )}
      </Section>
    </>
  );
}

function ObjectPanel({ node, conn, view, app }: { node?: ViewNode; conn?: ViewConnection; view: ViewData; app: AppCommands }) {
  if (conn) {
    return (
      <>
        <Header icon={<span className="insp-glyph rel"><RelationshipGlyph type="AssociationRelationship" size={18} /></span>} kicker="Connection" name={conn.name}>
          <IdRow id={conn.id} app={app} />
        </Header>
        <p className="insp-note">A plain line in “{view.name}”: it shows no relationship.</p>
      </>
    );
  }
  if (!node) return null;
  const kicker = { group: 'Group', note: 'Note', reference: 'View reference', other: node.type ?? 'Object', element: 'Element' }[node.kind];
  return (
    <>
      <Header icon={<span className="insp-glyph neutral">{node.kind === 'reference' ? <DiagramIcon /> : <FolderIcon size={16} />}</span>} kicker={kicker} name={node.kind === 'note' ? '' : node.name}>
        <IdRow id={node.id} app={app} />
      </Header>
      {node.kind === 'note' && <Section title="Text" empty="Empty note">{node.name && <p className="insp-doc">{node.name}</p>}</Section>}
      {node.kind === 'group' && <Documentation text={node.documentation ?? ''} />}
      {node.kind === 'reference' && node.viewRef && (
        <section className="insp-section">
          <button className="btn small" onClick={() => app.openView(node.viewRef!)}><DiagramIcon />Open “{node.name}”</button>
        </section>
      )}
      {node.kind === 'other' && <p className="insp-note">This object is not drawn yet. It is kept unchanged when you save.</p>}
    </>
  );
}

function ViewPanel({ view, app }: { view: ViewData; app: AppCommands }) {
  const counts = useMemo(() => {
    const k = (kind: string) => view.nodes.filter((n) => n.kind === kind).length;
    return [
      ['Elements', k('element')],
      ['Connections', view.connections.filter((c) => !c.hidden).length],
      ['Groups', k('group')],
      ['Notes', k('note')],
      ['View references', k('reference')],
    ] as const;
  }, [view]);
  const unsupported = view.kind !== 'archimate';
  return (
    <>
      <Header
        icon={<span className="insp-glyph neutral"><DiagramIcon /></span>}
        kicker={unsupported ? `${view.kind === 'sketch' ? 'Sketch' : 'Canvas'} view` : `View${view.viewpoint ? ` · ${viewpointLabel(view.viewpoint)} viewpoint` : ''}`}
        name={view.name}
      >
        <IdRow id={view.id} app={app} />
      </Header>
      <Documentation text={view.documentation} />
      <Properties props={view.properties} />
      {!unsupported && (
        <Section title="Contents">
          <dl className="insp-props stats">
            {counts.filter(([, n]) => n > 0).map(([label, n]) => (
              <div key={label} className="insp-prop"><dt>{label}</dt><dd>{n}</dd></div>
            ))}
          </dl>
        </Section>
      )}
    </>
  );
}

export function Inspector({ app, onFocus }: { app: AppCommands; onFocus(s: Subject, reveal: boolean): void }) {
  const { model, store } = useWorkspace();
  const selection = useStore(store, (s) => s.selection);
  const subject = useStore(store, (s) => s.subject);
  const active = useStore(store, (s) => s.active);
  const view = active ? model.view(active) : null;

  const focus = (r: ItemRef) => onFocus({ id: r.id, kind: r.kind, name: r.name }, true);

  let body: ReactNode;
  if (selection.length > 1 && view) {
    const nodes = view.nodes.filter((n) => selection.includes(n.id));
    const conns = view.connections.filter((c) => selection.includes(c.id));
    body = (
      <Header icon={<span className="insp-glyph neutral"><DiagramIcon /></span>} kicker={view.name} name={`${selection.length} selected`}>
        <p className="insp-note">{nodes.length} object{nodes.length === 1 ? '' : 's'}, {conns.length} connection{conns.length === 1 ? '' : 's'}</p>
      </Header>
    );
  } else {
    const one = selection.length === 1 && view ? selection[0] : null;
    const node = one ? view!.nodes.find((n) => n.id === one) : undefined;
    const conn = one ? view!.connections.find((c) => c.id === one) : undefined;
    const conceptId = node?.concept ?? conn?.relationship ?? (!one && subject && (subject.kind === 'element' || subject.kind === 'relationship') ? subject.id : undefined);
    const concept = conceptId ? model.concept(conceptId) : null;
    if (concept) body = <ConceptPanel c={concept} app={app} onFocus={focus} view={view} />;
    else if ((node || conn) && view) body = <ObjectPanel node={node} conn={conn} view={view} app={app} />;
    else if (!one && subject?.kind === 'folder') {
      body = (
        <Header icon={<span className="insp-glyph neutral"><FolderIcon size={16} /></span>} kicker="Folder" name={subject.name}>
          <IdRow id={subject.id} app={app} />
        </Header>
      );
    } else if (view) body = <ViewPanel view={view} app={app} />;
    else body = <p className="insp-empty-all">Open a view, or select something in the tree, to see its details here.</p>;
  }
  return (
    <aside className="inspector" aria-label="Inspector">
      <div className="pane-head"><span className="pane-title">Inspector</span></div>
      <div className="insp-scroll">{body}</div>
    </aside>
  );
}

export { itemLabel };
