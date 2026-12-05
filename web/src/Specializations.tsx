// The specializations manager (Archi's Specializations Manager), docked under the canvas beside
// the problems and, like them, not modal: the model's specializations grouped by layer and type,
// each with its image, name and use count. Rename in place, change or remove the image, select
// the concepts that use it, delete it (after listing those concepts), or add a new one.
import { useMemo, useState } from 'react';
import { Dialog } from './Dialog';
import { ProfileTile } from './ElementPicker';
import { CloseIcon, ImageIcon, PlusIcon } from './icons';
import { InlineEdit } from './InlineEdit';
import type { ItemRef, ProfileData } from './model';
import { ItemIcon, useProfiles } from './ModelTree';
import { TextInput } from './TextInput';
import { useWorkspace } from './workspaceState';

/** Asks for an image file (PNG, JPEG, GIF, BMP, ICO or TIFF, as Archi reads them); null when
 *  cancelled. */
export function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.png,.jpg,.jpeg,.gif,.bmp,.ico,.tif,.tiff,image/*';
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function SpecializationsPanel({ onChooseImage, onSelectUses, onClose }: {
  /** Asks for an image file and gives it to the specialization. */
  onChooseImage(profile: string): void;
  /** Selects the concepts that use it: on the canvas where a view shows them, else in the tree. */
  onSelectUses(profile: string): void;
  onClose(): void;
}) {
  const { model, mm, run } = useWorkspace();
  const profiles = useProfiles();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ profile: ProfileData; uses: ItemRef[] } | null>(null);
  const [adding, setAdding] = useState(false);

  // Layers in the metamodel's order, types in theirs, relationships last.
  const groups = useMemo(() => {
    const order = [...mm.elements.map((e) => e.name as string), ...mm.relationships.map((r) => r.name as string)];
    const byType = new Map<string, ProfileData[]>();
    for (const p of profiles.values()) byType.set(p.conceptType, [...(byType.get(p.conceptType) ?? []), p]);
    const types = [...byType.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const sections = [
      ...mm.layers.map((l) => ({ id: l.id as string, label: l.label, types: types.filter((t) => mm.elements.find((e) => e.name === t)?.layer === l.id) })),
      { id: 'relations', label: 'Relationships', types: types.filter((t) => mm.relationships.some((r) => r.name === t)) },
      { id: 'unknown', label: 'Unknown types', types: types.filter((t) => !order.includes(t)) },
    ];
    return sections.filter((s) => s.types.length).map((s) => ({ ...s, types: s.types.map((t) => ({ type: t, list: byType.get(t)! })) }));
  }, [profiles, mm]);

  const typeLabel = (t: string) => mm.elements.find((e) => e.name === t)?.label ?? mm.relationships.find((r) => r.name === t)?.label ?? t;
  const isElement = (t: string) => mm.elements.some((e) => e.name === t && e.name !== 'Junction');
  const kindOf = (t: string) => (mm.relationships.some((r) => r.name === t) ? 'relationship' : 'element');

  return (
    <section className="problems specs" aria-label="Specializations">
      <div className="problems-head">
        <span className="pane-title">Specializations</span>
        <span className="muted">{count(profiles.size, 'specialization')}</span>
        <span className="spacer" />
        <button className="btn small" onClick={() => setAdding(true)}><PlusIcon />New specialization</button>
        <button className="icon-btn" aria-label="Hide specializations" data-tip="Hide specializations" onClick={onClose}><CloseIcon size={14} /></button>
      </div>
      {adding && <NewSpecialization onDone={() => setAdding(false)} />}
      {profiles.size === 0 && !adding ? (
        <p className="problems-none">
          No specializations. A specialization narrows an element or relationship type (a Node that is an “Azure Function”), with its own image.
        </p>
      ) : (
        <div className="specs-list">
          {groups.map((g) => (
            <div key={g.id} className="specs-layer" role="group" aria-label={g.label}>
              <div className="specs-layer-head">{g.label}</div>
              {g.types.map(({ type, list }) => (
                <div key={type} className="specs-type" role="group" aria-label={typeLabel(type)}>
                  <div className="specs-type-head"><ItemIcon kind={kindOf(type)} type={type} />{typeLabel(type)}</div>
                  <ul>
                    {list.map((p) => (
                      <li key={p.id} className="specs-row" data-id={p.id}>
                        {isElement(p.conceptType) ? (
                          <button className="specs-image" data-tip={p.image ? 'Change image' : 'Choose image'} aria-label={`${p.image ? 'Change' : 'Choose'} the image of ${p.name}`} onClick={() => onChooseImage(p.id)}>
                            {p.image ? <ProfileTile profile={p} type={mm.elements.find((e) => e.name === p.conceptType)!} /> : <ImageIcon size={14} />}
                          </button>
                        ) : <span className="specs-image none" data-tip="Relationship specializations have no image"><ItemIcon kind="relationship" type={p.conceptType} /></span>}
                        {renaming === p.id ? (
                          <InlineEdit
                            className="inline-edit specs-rename"
                            value={p.name}
                            label={`Rename ${p.name}`}
                            onCommit={(name) => { setRenaming(null); run({ type: 'renameProfile', id: p.id, name }); }}
                            onCancel={() => setRenaming(null)}
                          />
                        ) : (
                          <button className="specs-name" data-tip="Rename" onClick={() => setRenaming(p.id)}>{p.name}</button>
                        )}
                        <button className="specs-uses" disabled={!p.uses} data-tip={p.uses ? 'Select the concepts that use it' : 'Not used'} onClick={() => onSelectUses(p.id)}>
                          {p.uses ? count(p.uses, 'use') : 'unused'}
                        </button>
                        {p.image && isElement(p.conceptType) && (
                          <button className="link-btn specs-action" onClick={() => run({ type: 'setProfileImage', id: p.id, image: null })}>Remove image</button>
                        )}
                        <button
                          className="icon-btn specs-delete"
                          aria-label={`Delete ${p.name}`}
                          data-tip="Delete"
                          onClick={() => {
                            const uses = model.profileUses(p.id) ?? [];
                            if (uses.length) setDeleting({ profile: p, uses });
                            else run({ type: 'deleteProfile', id: p.id });
                          }}
                        >
                          <CloseIcon size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {deleting && (
        <Dialog<boolean>
          title={`Delete “${deleting.profile.name}”?`}
          cancel={false}
          onClose={(ok) => {
            const { profile } = deleting;
            setDeleting(null);
            if (ok) run({ type: 'deleteProfile', id: profile.id });
          }}
          buttons={[
            { label: 'Cancel', value: false },
            { label: 'Delete', value: true, kind: 'danger', autoFocus: true },
          ]}
        >
          <p>It is removed from {deleting.uses.length === 1 ? 'the concept that uses it' : `the ${deleting.uses.length} concepts that use it`}; they stay in the model.</p>
          <ul className="confirm-list">
            {deleting.uses.map((u) => (
              <li key={u.id}>
                <ItemIcon kind={u.kind} type={u.type} />
                <span className="confirm-name">{u.name || 'Unnamed'}</span>
                <span className="confirm-meta">{typeLabel(u.type ?? '')}</span>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </section>
  );
}

/** A name and a type: Enter (or Add) creates it; Archi's next "Specialization N" when blank. */
function NewSpecialization({ onDone }: { onDone(): void }) {
  const { mm, run } = useWorkspace();
  const [type, setType] = useState<string>('Node');
  const [name, setName] = useState('');
  const create = () => {
    if (run({ type: 'createProfile', name: name.trim() || undefined, conceptType: type })) onDone();
  };
  return (
    <form className="specs-new" onSubmit={(e) => { e.preventDefault(); create(); }}>
      <TextInput
        autoFocus
        className="specs-new-name"
        aria-label="New specialization name"
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onDone(); } }}
      />
      <select className="insp-select" aria-label="New specialization type" value={type} onChange={(e) => setType(e.target.value)}>
        {mm.layers.map((l) => (
          <optgroup key={l.id} label={l.label}>
            {mm.elements.filter((e) => e.layer === l.id).map((e) => <option key={e.name} value={e.name}>{e.label}</option>)}
          </optgroup>
        ))}
        <optgroup label="Relationships">
          {mm.relationships.map((r) => <option key={r.name} value={r.name}>{r.label}</option>)}
        </optgroup>
      </select>
      <button className="btn small primary" type="submit">Add</button>
      <button className="btn small" type="button" onClick={onDone}>Cancel</button>
    </form>
  );
}
