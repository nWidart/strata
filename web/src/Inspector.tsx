// The inspector: the selected concept (identity, documentation, properties, relations, the views
// showing it), a group, note or view reference, a multiple selection, or, with nothing selected,
// the open view itself, so it is never blank. Name, documentation and properties are edited in
// place: a field commits when it loses focus (or on Enter), Esc puts the old value back.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { AppCommands, Subject } from './actions';
import { AppearanceSection } from './Appearance';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import { InlineEdit } from './InlineEdit';
import { relationshipLabel } from './matrix';
import { CloseIcon, CopyIcon, DiagramIcon, FileIcon, FolderIcon, GridIcon, GroupIcon, ImageIcon, NoteIcon, PaperIcon, PlusIcon, RevealIcon } from './icons';
import { SPECIALIZATION_LABEL, type ConceptData, type ElementTypeName, type ItemRef, type Property, type RelationshipTypeName, type ViewConnection, type ViewData, type ViewNode } from './model';
import { itemLabel, ItemIcon, SpecializationImage, useProfiles } from './ModelTree';
import { RelationshipGlyph } from './RelationshipGlyph';
import { FigurePreview } from './shapes';
import { useStore } from './store';
import { revert, TextArea, TextInput } from './TextInput';
import { viewpointName } from './viewpoints';
import { useWorkspace } from './workspaceState';

const ACCESS = ['Write', 'Read', 'Access', 'Read/write'];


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

const FIGURES = [
  { label: 'Box', title: 'Box with icon' },
  { label: 'Alternate figure', title: 'Alternate figure' },
];

/** The figure of diagram objects, as Archi's Figure Type section offers it: the box with its
 *  icon, or the element's alternate figure. Shown when every object shows an element of one type
 *  that has an alternate figure. */
function FigureSection({ nodes }: { nodes: ViewNode[] }) {
  const { run, mm } = useWorkspace();
  const type = nodes[0]?.kind === 'element' ? mm.elements.find((e) => e.name === nodes[0].type) : undefined;
  if (!type?.alternateFigure || !nodes.every((n) => n.kind === 'element' && n.type === type.name)) return null;
  const current = nodes.every((n) => n.figure === nodes[0].figure) ? nodes[0].figure : null;
  const choose = (figure: number) => {
    if (figure !== current) run({ type: 'setFigure', ids: nodes.map((n) => n.id), figure });
  };
  // Arrow keys move the choice, as in any radio group.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = Math.min(1, Math.max(0, (current ?? 0) + step));
    choose(next);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]')[next]?.focus();
  };
  return (
    <section className="insp-section">
      <div className="insp-figure">
        <span className="insp-label" id="insp-figure-label">Figure</span>
        <div className="insp-figure-options" role="radiogroup" aria-labelledby="insp-figure-label" onKeyDown={onKey}>
          {FIGURES.map(({ label, title }, figure) => (
            <button
              key={figure}
              role="radio"
              aria-checked={current === figure}
              aria-label={label}
              title={title}
              tabIndex={current === figure || (current === null && figure === 0) ? 0 : -1}
              className={`insp-figure-option${current === figure ? ' on' : ''}`}
              onClick={() => choose(figure)}
            >
              <FigurePreview type={type} figure={figure} width={60} height={34} />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** A view's viewpoint, as Archi's Viewpoint section offers it: None, then every viewpoint by
 *  name. The palette, dock and element picker then offer only what it allows, and objects it
 *  does not allow are ghosted. */
function ViewpointSection({ view }: { view: ViewData }) {
  const { run, mm } = useWorkspace();
  const current = view.viewpoint ?? '';
  const known = !current || mm.viewpoints.some((v) => v.id === current);
  return (
    <section className="insp-section">
      <label className="insp-figure">
        <span className="insp-label">Viewpoint</span>
        <select
          className="insp-select"
          value={current}
          onChange={(e) => run({ type: 'setViewpoint', view: view.id, viewpoint: e.target.value })}
        >
          <option value="">None</option>
          {!known && <option value={current}>{current} (unknown)</option>}
          {mm.viewpoints.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </label>
    </section>
  );
}

/** Esc in a field: put the stored value back and leave the field (which then commits nothing). */
/** The name, edited in place; `id` is what the core renames (a concept, view, object, …). */
function NameField({ id, value, focus, label = 'Name', placeholder = 'Unnamed' }: { id: string; value: string; focus?: boolean; label?: string; placeholder?: string }) {
  const { run } = useWorkspace();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [focus]);
  return (
    <TextInput
      ref={ref}
      key={value}
      className="insp-name"
      defaultValue={value}
      placeholder={placeholder}
      aria-label={label}
      spellCheck={false}
      onBlur={(e) => { if (e.currentTarget.value !== value) run({ type: 'rename', id, name: e.currentTarget.value }); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') revert(e, value);
      }}
    />
  );
}

/** Multi-line text (documentation, a note's text): ⌘Enter or leaving the field commits. */
function TextField({ value, label, placeholder, onCommit }: { value: string; label: string; placeholder: string; onCommit(text: string): void }) {
  return (
    <TextArea
      key={value}
      className="insp-text"
      defaultValue={value}
      placeholder={placeholder}
      aria-label={label}
      rows={3}
      onBlur={(e) => { if (e.currentTarget.value !== value) onCommit(e.currentTarget.value); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.blur();
        else if (e.key === 'Escape') revert(e, value);
      }}
    />
  );
}

function Documentation({ id, text }: { id: string; text: string }) {
  const { run } = useWorkspace();
  return (
    <Section title="Documentation">
      <TextField value={text} label="Documentation" placeholder="Add documentation" onCommit={(t) => run({ type: 'setDocumentation', id, text: t })} />
    </Section>
  );
}

/** Key and value pairs: edited in place, added at the end, removed with ×, reordered by
 *  dragging the grip or with ⌥↑ / ⌥↓ in a row. */
function Properties({ id, props }: { id: string; props: Property[] }) {
  const { run } = useWorkspace();
  const [draft, setDraft] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const focusRow = (i: number, field: 'key' | 'value' = 'key') => requestAnimationFrame(() => {
    list.current?.querySelector<HTMLInputElement>(`[data-row="${i}"] .prop-${field}`)?.focus();
  });
  const row = (el: HTMLElement) => el.closest<HTMLElement>('.prop-row')!;
  const values = (r: HTMLElement) => ({
    key: r.querySelector<HTMLInputElement>('.prop-key')!.value,
    value: r.querySelector<HTMLInputElement>('.prop-value')!.value,
  });
  const move = (from: number, to: number) => {
    if (to < 0 || to >= props.length || from === to) return;
    if (run({ type: 'moveProperty', id, from, to })) focusRow(to);
  };
  const commitRow = (r: HTMLElement, i: number) => {
    const v = values(r);
    const p = props[i];
    if (p && (v.key !== p.key || v.value !== p.value)) run({ type: 'setProperty', id, index: i, ...v });
  };
  const commitDraft = (r: HTMLElement) => {
    const v = values(r);
    setDraft(false);
    if (v.key || v.value) run({ type: 'addProperty', id, ...v });
  };
  const keys = (i: number | null) => (e: KeyboardEvent<HTMLInputElement>) => {
    const r = row(e.currentTarget);
    if (e.key === 'Escape') {
      e.preventDefault();
      if (i === null) return setDraft(false);
      const p = props[i];
      r.querySelector<HTMLInputElement>('.prop-key')!.value = p.key;
      r.querySelector<HTMLInputElement>('.prop-value')!.value = p.value;
      e.currentTarget.blur();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.currentTarget.blur();
    } else if (i !== null && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      commitRow(r, i);
      move(i, i + (e.key === 'ArrowUp' ? -1 : 1));
    }
  };
  // A row commits when focus leaves it (not when it moves from key to value).
  const leaving = (e: React.FocusEvent<HTMLElement>) => !row(e.currentTarget).contains(e.relatedTarget as Node | null);
  return (
    <Section title="Properties" count={props.length || undefined}>
      <div className="prop-table" ref={list} role="table" aria-label="Properties">
        {props.map((p, i) => (
          <div
            key={`${i}:${p.key}:${p.value}`}
            className={`prop-row${dragging === i ? ' dragging' : ''}${over === i && dragging !== null && dragging !== i ? (dragging < i ? ' drop-after' : ' drop-before') : ''}`}
            role="row"
            data-row={i}
            onDragOver={(e) => { if (dragging !== null) { e.preventDefault(); setOver(i); } }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragging !== null) move(dragging, i);
              setDragging(null);
              setOver(null);
            }}
          >
            <span
              className="prop-grip"
              draggable
              title="Drag to reorder (⌥↑ / ⌥↓)"
              aria-hidden="true"
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(i));
                setDragging(i);
              }}
              onDragEnd={() => { setDragging(null); setOver(null); }}
            />
            <TextInput className="prop-key" role="cell" defaultValue={p.key} placeholder="Key" aria-label={`Key of property ${i + 1}`} spellCheck={false}
              onBlur={(e) => { if (leaving(e)) commitRow(row(e.currentTarget), i); }} onKeyDown={keys(i)} />
            <TextInput className="prop-value" role="cell" defaultValue={p.value} placeholder="Value" aria-label={`Value of property ${i + 1}`} spellCheck={false}
              onBlur={(e) => { if (leaving(e)) commitRow(row(e.currentTarget), i); }} onKeyDown={keys(i)} />
            <button className="icon-btn prop-remove" aria-label={`Remove property ${p.key || i + 1}`} title="Remove property" onClick={() => run({ type: 'removeProperty', id, index: i })}>
              <CloseIcon size={12} />
            </button>
          </div>
        ))}
        {draft && (
          <div className="prop-row draft" role="row">
            <span className="prop-grip" aria-hidden="true" />
            <TextInput className="prop-key" role="cell" autoFocus placeholder="Key" aria-label="Key of the new property" spellCheck={false}
              onBlur={(e) => { if (leaving(e)) commitDraft(row(e.currentTarget)); }} onKeyDown={keys(null)} />
            <TextInput className="prop-value" role="cell" placeholder="Value" aria-label="Value of the new property" spellCheck={false}
              onBlur={(e) => { if (leaving(e)) commitDraft(row(e.currentTarget)); }} onKeyDown={keys(null)} />
            <span className="prop-remove-space" />
          </div>
        )}
      </div>
      {!draft && (
        <button className="btn small prop-add" onClick={() => setDraft(true)}><PlusIcon />Add property</button>
      )}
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

/** Kind, name (editable when `edit` names what to rename) and what follows. */
function Header({ icon, kicker, name, edit, focus, placeholder = 'Unnamed', children }: { icon: ReactNode; kicker: ReactNode; name: string; edit?: string; focus?: boolean; placeholder?: string; children?: ReactNode }) {
  return (
    <header className="insp-head">
      <div className="insp-kicker">{icon}<span>{kicker}</span></div>
      {edit ? <NameField id={edit} value={name} focus={focus} /> : <h2 className={name ? undefined : 'unnamed'}>{name || placeholder}</h2>}
      {children}
    </header>
  );
}

function ConceptPanel({ c, app, onFocus, view, node, conn, focusName }: { c: ConceptData; app: AppCommands; onFocus(r: ItemRef): void; view: ViewData | null; node?: ViewNode; conn?: ViewConnection; focusName?: boolean }) {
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
      <Header icon={icon} kicker={<>{t?.label ?? `${r?.label ?? c.type} relationship`}{layer && <span className="insp-layer"> · {layer.label}</span>}</>} name={c.name} edit={c.id} focus={focusName}>
        {c.folders.length > 0 && (
          <div className="insp-path" title="Folder">
            <FolderIcon size={12} />
            {c.folders.map((f) => f.name).join(' / ')}
          </div>
        )}
        <IdRow id={c.id} app={app} />
      </Header>
      <SpecializationRow concept={c} app={app} parts={[...(node ? [node] : []), ...(conn ? [conn] : [])]} />
      {node && <FigureSection nodes={[node]} />}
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
      <Documentation id={c.id} text={c.documentation} />
      <Properties id={c.id} props={c.properties} />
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
      {(node || conn) && <AppearanceSection nodes={node && [node]} connections={conn && [conn]} />}
    </>
  );
}

const NEW = '\u0000new';

/** A concept's specialization, chosen from its type's (Archi's Specialization combo): None, one
 *  of them, or a new one named here. Archi uses the first; any others the file lists are shown
 *  after it and stay until another is chosen. `parts`: the diagram objects or connections
 *  showing it here, which can show it in their label. */
function SpecializationRow({ concept: c, app, parts }: { concept: ConceptData; app: AppCommands; parts: (ViewNode | ViewConnection)[] }) {
  const { run } = useWorkspace();
  const profiles = useProfiles();
  const [naming, setNaming] = useState(false);
  const list = c.specializations.flatMap((id) => profiles.get(id) ?? []);
  const ofType = [...profiles.values()].filter((p) => p.conceptType === c.type);
  const current = list[0];
  const choose = (value: string) => {
    if (value === NEW) return setNaming(true);
    run({ type: 'setConceptProfile', concept: c.id, profile: value || null });
  };
  return (
    <section className="insp-section">
      <div className="insp-specialization">
        <span className="insp-label">Specialization</span>
        <span className="insp-spec">
          {naming ? (
            <InlineEdit
              className="insp-spec-new"
              value=""
              label="New specialization name"
              onCommit={(name) => {
                setNaming(false);
                if (name.trim()) run({ type: 'createProfile', name, conceptType: c.type, assign: c.id });
              }}
              onCancel={() => setNaming(false)}
            />
          ) : (
            <span className="insp-spec-choice">
              {current?.image && <SpecializationImage path={current.image} />}
              <select className="insp-select" aria-label="Specialization" value={current?.id ?? ''} onChange={(e) => choose(e.target.value)}>
                <option value="">None</option>
                {current && !ofType.includes(current) && <option value={current.id}>{current.name} (another type’s)</option>}
                {ofType.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value={NEW}>New specialization…</option>
              </select>
              <button className="link-btn" onClick={() => app.toggleSpecializations(true)} title="Manage the model’s specializations">Manage</button>
            </span>
          )}
          {list.slice(1).map((p) => (
            <span key={p.id} className="insp-spec-item muted" title="Archi uses only the first specialization">
              {p.image && <SpecializationImage path={p.image} />}also {p.name}
            </span>
          ))}
          {parts.length > 0 && <SpecializationLabel parts={parts} />}
        </span>
      </div>
    </section>
  );
}

/** Shows the specialization in the label of the objects or connections: Archi's label
 *  expression `${name}${if:${specialization}: «${specialization}»}`, set or removed in one click.
 *  Another expression already set is replaced (after showing what it is). */
function SpecializationLabel({ parts }: { parts: (ViewNode | ViewConnection)[] }) {
  const { run } = useWorkspace();
  const on = parts.every((p) => p.labelExpression === SPECIALIZATION_LABEL);
  const other = parts.find((p) => p.labelExpression && p.labelExpression !== SPECIALIZATION_LABEL)?.labelExpression;
  return (
    <label className="insp-spec-label" title={other ? `Replaces the label expression ${other}` : 'Name «Specialization», as Archi’s label expression'}>
      <input
        type="checkbox"
        checked={on}
        onChange={() => run({ type: 'setLabelExpression', ids: parts.map((p) => p.id), expression: on ? null : SPECIALIZATION_LABEL })}
      />
      Show «specialization» in the label
    </label>
  );
}

const OBJECT_ICONS: Record<string, ReactNode> = {
  reference: <DiagramIcon />,
  group: <GroupIcon />,
  note: <NoteIcon />,
  image: <ImageIcon />,
  other: <FolderIcon size={16} />,
  element: <FolderIcon size={16} />,
};

/** A note's heading: its first line, or that it is empty. */
const noteTitle = (text: string) => text.split('\n').find((l) => l.trim())?.trim() ?? '';

function ObjectPanel({ node, conn, view, app, focusName }: { node?: ViewNode; conn?: ViewConnection; view: ViewData; app: AppCommands; focusName?: boolean }) {
  const { run } = useWorkspace();
  if (conn) {
    return (
      <>
        <Header icon={<span className="insp-glyph rel"><RelationshipGlyph type="AssociationRelationship" size={18} /></span>} kicker="Connection" name={conn.name} edit={conn.id} focus={focusName}>
          <IdRow id={conn.id} app={app} />
        </Header>
        <p className="insp-note">A plain line in “{view.name}”: it shows no relationship.</p>
        <AppearanceSection connections={[conn]} />
      </>
    );
  }
  if (!node) return null;
  const kicker = node.type === 'DiagramModelImage' ? 'Image' : { group: 'Group', note: 'Note', reference: 'View reference', other: node.type ?? 'Object', element: 'Element' }[node.kind];
  return (
    <>
      <Header
        icon={<span className="insp-glyph neutral">{OBJECT_ICONS[node.type === 'DiagramModelImage' ? 'image' : node.kind]}</span>}
        kicker={kicker}
        name={node.kind === 'note' ? noteTitle(node.name) : node.name}
        placeholder={node.kind === 'note' ? 'Empty note' : undefined}
        edit={node.kind === 'group' || node.kind === 'reference' ? node.id : undefined}
      >
        <IdRow id={node.id} app={app} />
      </Header>
      {node.kind === 'note' && (
        <Section title="Text">
          <TextField value={node.name} label="Note text" placeholder="Empty note" onCommit={(t) => run({ type: 'rename', id: node.id, name: t })} />
        </Section>
      )}
      {node.kind === 'group' && <Documentation id={node.id} text={node.documentation ?? ''} />}
      {node.kind === 'reference' && node.viewRef && (
        <section className="insp-section">
          <button className="btn small" onClick={() => app.openView(node.viewRef!)}><DiagramIcon />Open “{node.name}”</button>
        </section>
      )}
      {node.image && <ImageSection path={node.image} />}
      {node.kind === 'other' && !node.image && <p className="insp-note">This object is not drawn yet. It is kept unchanged when you save.</p>}
      <AppearanceSection nodes={[node]} />
    </>
  );
}

/** The image an object draws: a thumbnail, and where it is kept. */
export function ImageSection({ path }: { path: string }) {
  const { model } = useWorkspace();
  const image = model.images.find((i) => i.path === path);
  const url = model.imageUrl(path);
  const name = path.slice(path.lastIndexOf('/') + 1);
  return (
    <Section title="Image">
      <div className="insp-image">
        {url ? <img className="insp-image-thumb" src={url} alt="" /> : <ImageIcon />}
        <span className="mono" title={path}>{name}</span>
        {image && <span className="insp-image-size">{formatBytes(image.size)}</span>}
      </div>
      <p className="insp-sub">
        {image
          ? 'Kept in the model’s archive and saved back unchanged.'
          : 'Not in this file. Archi keeps images in an archive, or in an images folder next to a model in a Git repository.'}
      </p>
    </Section>
  );
}

const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

function ViewPanel({ view, app }: { view: ViewData; app: AppCommands }) {
  const { mm } = useWorkspace();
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
        icon={<span className="insp-glyph neutral">{unsupported ? <PaperIcon /> : <DiagramIcon />}</span>}
        kicker={unsupported ? `${view.kind === 'sketch' ? 'Sketch' : 'Canvas'} view` : `View${view.viewpoint ? ` · ${viewpointName(mm, view.viewpoint)} viewpoint` : ''}`}
        name={view.name}
        edit={view.id}
      >
        <IdRow id={view.id} app={app} />
      </Header>
      {!unsupported && <ViewpointSection view={view} />}
      <Documentation id={view.id} text={view.documentation} />
      <Properties id={view.id} props={view.properties} />
      {!unsupported && (
        <Section title="Contents" empty="Nothing yet">
          {counts.some(([, n]) => n > 0) && (
            <dl className="insp-props stats">
              {counts.filter(([, n]) => n > 0).map(([label, n]) => (
                <div key={label} className="insp-prop"><dt>{label}</dt><dd>{n}</dd></div>
              ))}
            </dl>
          )}
        </Section>
      )}
    </>
  );
}

/** With no view open and nothing selected: the model itself. */
function ModelPanel({ viewOpen }: { viewOpen: boolean }) {
  const { model } = useWorkspace();
  const { id, name, version, stats, properties } = model.summary;
  const rows: [string, number][] = [
    ['Elements', stats.elements],
    ['Relationships', stats.relationships],
    ['Views', stats.views],
    ['Sketch and canvas views', stats.sketchViews + stats.canvasViews],
    ['Diagram objects', stats.diagramObjects + stats.groups + stats.notes + stats.viewReferences + stats.otherObjects],
    ['Connections', stats.connections],
    ['Images', model.images.length],
  ];
  return (
    <>
      <Header icon={<span className="insp-glyph neutral"><FileIcon /></span>} kicker={`Model · Archi ${version}${model.isArchive ? ' · archive' : ''}`} name={name} edit={id} placeholder="Unnamed model">
        {!viewOpen && <p className="insp-note">Open a view, or select something in the tree, to see its details here.</p>}
      </Header>
      <Section title="Contents">
        <dl className="insp-props stats">
          {rows.filter(([, n]) => n > 0).map(([label, n]) => (
            <div key={label} className="insp-prop"><dt>{label}</dt><dd>{n.toLocaleString('en')}</dd></div>
          ))}
        </dl>
      </Section>
      <Properties id={id} props={properties} />
    </>
  );
}

export function Inspector({ app, onFocus }: { app: AppCommands; onFocus(s: Subject, reveal: boolean): void }) {
  const { model, mm, store } = useWorkspace();
  const selection = useStore(store, (s) => s.selection);
  const subject = useStore(store, (s) => s.subject);
  const active = useStore(store, (s) => s.active);
  const renaming = useStore(store, (s) => s.renaming);
  const group = useStore(store, (s) => (s.active && s.matrices.has(s.active) ? s.group : null));
  const view = active ? model.view(active) : null;
  // A connection is renamed here (it has no box to edit on the canvas).
  const focusName = renaming?.where === 'canvas' && !!view?.connections.some((c) => c.id === renaming.id);
  useEffect(() => {
    if (focusName) store.set({ renaming: null });
  }, [focusName, store]);

  const focus = (r: ItemRef) => onFocus({ id: r.id, kind: r.kind, name: r.name }, true);

  let body: ReactNode;
  if (group && !subject) {
    // A matrix cell with several relationships: each one, to inspect.
    const rels = group.map((id) => model.concept(id)).filter((c) => !!c);
    body = (
      <>
        <Header icon={<span className="insp-glyph neutral"><GridIcon /></span>} kicker="Matrix cell" name={`${rels.length} relationships`} />
        <Section title="Relationships">
          <ul className="insp-list">
            {rels.map((c) => (
              <li key={c.id}><RefLink item={{ id: c.id, kind: c.kind, name: c.name || `${relationshipLabel(mm, c.type as RelationshipTypeName)}: ${c.source?.name ?? '?'} → ${c.target?.name ?? '?'}`, type: c.type }} onFocus={focus} /></li>
            ))}
          </ul>
        </Section>
      </>
    );
  } else if (selection.length > 1 && view) {
    const nodes = view.nodes.filter((n) => selection.includes(n.id));
    const conns = view.connections.filter((c) => selection.includes(c.id));
    body = (
      <>
        <Header icon={<span className="insp-glyph neutral"><DiagramIcon /></span>} kicker={view.name} name={`${selection.length} selected`}>
          <p className="insp-note">{nodes.length} object{nodes.length === 1 ? '' : 's'}, {conns.length} connection{conns.length === 1 ? '' : 's'}</p>
        </Header>
        {conns.length === 0 && <FigureSection nodes={nodes} />}
        {[...nodes, ...conns].every((p) => ('concept' in p && p.concept && p.kind === 'element') || ('relationship' in p && p.relationship)) && (
          <section className="insp-section"><div className="insp-specialization"><span className="insp-label">Label</span><SpecializationLabel parts={[...nodes, ...conns]} /></div></section>
        )}
        <AppearanceSection nodes={nodes} connections={conns} />
      </>
    );
  } else {
    const one = selection.length === 1 && view ? selection[0] : null;
    const node = one ? view!.nodes.find((n) => n.id === one) : undefined;
    const conn = one ? view!.connections.find((c) => c.id === one) : undefined;
    const conceptId = node?.concept ?? conn?.relationship ?? (!one && subject && (subject.kind === 'element' || subject.kind === 'relationship') ? subject.id : undefined);
    const concept = conceptId ? model.concept(conceptId) : null;
    if (concept) body = <ConceptPanel c={concept} app={app} onFocus={focus} view={view} node={node} conn={conn} focusName={focusName} />;
    else if ((node || conn) && view) body = <ObjectPanel node={node} conn={conn} view={view} app={app} focusName={focusName} />;
    else if (!one && subject?.id === model.summary.id) body = <ModelPanel viewOpen={active !== null} />;
    else if (!one && subject?.kind === 'folder') {
      body = (
        <Header icon={<span className="insp-glyph neutral"><FolderIcon size={16} /></span>} kicker="Folder" name={subject.name} edit={subject.id}>
          <IdRow id={subject.id} app={app} />
        </Header>
      );
    } else if (view) body = <ViewPanel view={view} app={app} />;
    else body = <ModelPanel viewOpen={active !== null} />;
  }
  return (
    <aside className="inspector" aria-label="Inspector">
      <div className="pane-head"><span className="pane-title">Inspector</span></div>
      <div className="insp-scroll">{body}</div>
    </aside>
  );
}

export { itemLabel };
