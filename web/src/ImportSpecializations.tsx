// "Import specializations…" (⌘K): copies chosen specializations, with their images, from a
// bundled pack (presets/packs) or another model file into the model, in one undo step. The
// source first, then a checklist grouped by category (a pack's) or layer (a model's), all
// unchecked: nothing is added unasked. The core merges by name and type (name ignoring case)
// and stores each image once; the toast says what was added and skipped.
//
// A pack's icons can come from the vendor's icon set the user downloaded, a folder or its ZIP
// as is: files are matched to kinds by name (packIcons.ts), drawn at the pack's icon size, and
// used for this session (the dock, the picker, first use and this import).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { openModel, openZip, type OpenModel } from './core';
import { GlyphTile } from './ElementPicker';
import type { ElementType, ProfilePick } from './model';
import { bestIcon, ICON_SIZE, isIconFile, renderIcon } from './packIcons';
import { inModel, kindImageUrl, setUserIcons, usePacks, userIconBytes, userIconCount, type Pack, type PackKind } from './packs';
import { useWorkspace } from './workspaceState';

/** A file picker: one model file, or a folder's files, or one ZIP file. */
function pickFiles(opts: { accept?: string; folder?: boolean }): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (opts.accept) input.accept = opts.accept;
    if (opts.folder) input.webkitdirectory = true;
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/** Where specializations come from: a bundled pack, or a model file the user picked. */
type Source = { pack: Pack; name: string; bytes: Uint8Array } | { pack?: undefined; name: string; bytes: Uint8Array; model: OpenModel };

interface Row {
  key: string;
  name: string;
  conceptType: string;
  category: string;
  /** A URL showing its image, if any. */
  image: string | null;
  kind?: PackKind;
}

const rowKey = (name: string, conceptType: string) => `${conceptType}|${name.toLowerCase()}`;

export function ImportSpecializationsDialog({ onImport, onClose }: {
  /** Imports the picks from the source's bytes (`OpenModel.importProfiles`). */
  onImport(source: Uint8Array, picks: ProfilePick[]): void;
  onClose(): void;
}) {
  const { model, mm, toast } = useWorkspace();
  const packs = usePacks();
  const ref = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const types = useMemo(() => new Map<string, ElementType>(mm.elements.map((t) => [t.name, t])), [mm]);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  // A model file opened here is closed with the dialog or when another source is chosen.
  useEffect(() => () => { if (source && !source.pack) source.model.close(); }, [source]);

  const profiles = model.profiles();
  const rows = useMemo((): Row[] => {
    if (!source) return [];
    if (source.pack) {
      return source.pack.kinds.map((k) => ({ key: rowKey(k.name, k.conceptType), name: k.name, conceptType: k.conceptType, category: k.entry.category, image: kindImageUrl(k), kind: k }));
    }
    const layer = (type: string) => {
      const t = types.get(type);
      return t ? mm.layers.find((l) => l.id === t.layer)?.label ?? 'Other' : 'Relationships';
    };
    return source.model.profiles().map((p) => ({
      key: rowKey(p.name, p.conceptType), name: p.name, conceptType: p.conceptType, category: layer(p.conceptType),
      image: p.image ? source.model.imageUrl(p.image) : null,
    }));
    // `packs` changes when the user brings icons.
  }, [source, types, mm, packs]);
  const categories = useMemo(() => {
    const out = new Map<string, Row[]>();
    for (const r of rows) out.set(r.category, [...(out.get(r.category) ?? []), r]);
    return [...out];
  }, [rows]);
  const present = (r: Row) => profiles.some((p) => p.conceptType === r.conceptType && p.name.toLowerCase() === r.name.toLowerCase());

  const choose = (s: Source) => {
    setChecked(new Set());
    setSource(s);
  };
  const fromFile = async () => {
    const [file] = await pickFiles({ accept: '.archimate,.xml' });
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const opened = openModel(bytes);
      if (!opened.profiles().length) {
        opened.close();
        return toast(`“${file.name}” has no specializations`);
      }
      choose({ name: file.name, bytes, model: opened });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  /** Matches the vendor's icon files to the pack's kinds and uses them for this session. */
  const bringIcons = async (pack: Pack, zip: boolean) => {
    const files = await pickFiles(zip ? { accept: '.zip,application/zip' } : { folder: true });
    if (!files.length) return;
    try {
      let names: string[], read: (name: string) => Promise<Uint8Array | null>, done = () => {};
      if (zip) {
        const z = openZip(new Uint8Array(await files[0].arrayBuffer()));
        names = z.names;
        read = async (name) => z.file(name);
        done = z.close;
      } else {
        const byPath = new Map(files.filter((f) => isIconFile(f.webkitRelativePath || f.name)).map((f) => [f.webkitRelativePath || f.name, f]));
        names = [...byPath.keys()];
        read = async (name) => new Uint8Array(await byPath.get(name)!.arrayBuffer());
      }
      const icons: { kind: PackKind; bytes: Uint8Array; file: string }[] = [];
      try {
        for (const kind of pack.kinds) {
          const file = bestIcon(kind.entry, names);
          const bytes = file && await read(file);
          if (file && bytes) icons.push({ kind, file, bytes: await renderIcon(bytes, /\.svg$/i.test(file), ICON_SIZE) });
        }
      } finally {
        done();
      }
      if (!icons.length) return toast(`No icon in “${files[0].webkitRelativePath.split('/')[0] || files[0].name}” matches a ${pack.manifest.name} kind`);
      setUserIcons(pack, icons);
      toast(`Matched ${icons.length} of ${pack.kinds.length} icons`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const toggle = (keys: string[], on: boolean) => setChecked((c) => {
    const next = new Set(c);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    return next;
  });

  const submit = () => {
    if (!source) return;
    const picks: ProfilePick[] = [];
    try {
      for (const r of rows) {
        if (!checked.has(r.key)) continue;
        // An icon the user brought is added to the model and taken instead of the pack's.
        const mine = r.kind && !inModel(r.kind, profiles) ? userIconBytes(r.kind) : null;
        picks.push({ name: r.name, conceptType: r.conceptType, ...(mine ? { image: model.addImage(mine, `${r.kind!.entry.icon.replace(/\.svg$/i, '')}.png`) } : {}) });
      }
    } catch (e) {
      return toast(e instanceof Error ? e.message : String(e));
    }
    onImport(source.bytes, picks);
    onClose();
  };

  const n = checked.size;
  return (
    <dialog
      ref={ref}
      className="confirm import-dialog"
      aria-labelledby="import-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="confirm-body">
        <h2 id="import-title">{source ? `Import from ${source.pack ? source.pack.manifest.name : `“${source.name}”`}` : 'Import specializations'}</h2>
        {!source ? (
          <>
            <p>Copy specializations, with their images, from a pack or another model. You choose which.</p>
            <ul className="import-sources">
              {packs.map((pack) => (
                <li key={pack.id}>
                  <button onClick={() => choose({ pack, name: pack.manifest.name, bytes: pack.bytes })}>
                    <span className="import-source-name">{pack.manifest.name}</span>
                    <span className="import-source-detail">{pack.kinds.length} kinds · {pack.manifest.description}</span>
                  </button>
                </li>
              ))}
              <li>
                <button onClick={() => void fromFile()}>
                  <span className="import-source-name">From a model file…</span>
                  <span className="import-source-detail">The specializations of another .archimate model</span>
                </button>
              </li>
            </ul>
          </>
        ) : (
          <>
            <div className="import-tools">
              <button className="btn small" onClick={() => toggle(rows.map((r) => r.key), true)}>Select all</button>
              <button className="btn small" onClick={() => setChecked(new Set())} disabled={!n}>Select none</button>
              {source.pack && (
                <>
                  <span className="import-tools-gap" />
                  <button className="btn small" data-tip="Use the icons of the vendor's icon set you downloaded, matched by file name" onClick={() => void bringIcons(source.pack!, false)}>Icons from a folder…</button>
                  <button className="btn small" data-tip="Use the icons of the vendor's icon set you downloaded, matched by file name" onClick={() => void bringIcons(source.pack!, true)}>Icons from a ZIP…</button>
                </>
              )}
            </div>
            {source.pack && userIconCount(source.pack) > 0 && (
              <p className="confirm-sub">Using your icons for {userIconCount(source.pack)} of {source.pack.kinds.length} kinds.</p>
            )}
            <div className="import-list" role="group" aria-label="Specializations">
              {categories.map(([category, list]) => {
                const all = list.every((r) => checked.has(r.key)), some = list.some((r) => checked.has(r.key));
                return (
                  <section key={category} aria-label={category}>
                    <label className="import-category">
                      <Check checked={all} mixed={some && !all} onChange={(on) => toggle(list.map((r) => r.key), on)} />
                      {category}
                    </label>
                    {list.map((r) => (
                      <label key={r.key} className="import-row">
                        <Check checked={checked.has(r.key)} onChange={(on) => toggle([r.key], on)} />
                        <Tile row={r} type={types.get(r.conceptType)} />
                        <span className="confirm-name">{r.name}</span>
                        {present(r) && <span className="picker-badge">in model</span>}
                        <span className="confirm-meta">{types.get(r.conceptType)?.label ?? r.conceptType}</span>
                      </label>
                    ))}
                  </section>
                );
              })}
            </div>
          </>
        )}
      </div>
      <div className="confirm-actions">
        {source && <button className="btn import-back" onClick={() => setSource(null)}>Back</button>}
        <button className="btn" onClick={onClose}>Cancel</button>
        {source && <button className="btn primary" disabled={!n} onClick={submit}>{n ? `Import ${n}` : 'Import'}</button>}
      </div>
    </dialog>
  );
}

function Check({ checked, mixed, onChange }: { checked: boolean; mixed?: boolean; onChange(on: boolean): void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!mixed;
  }, [mixed]);
  return <input ref={ref} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />;
}

function Tile({ row, type }: { row: Row; type?: ElementType }): ReactNode {
  if (row.image) return <span className="item-icon spec-image"><img src={row.image} alt="" draggable={false} /></span>;
  return type ? <GlyphTile type={type} /> : <span className="item-icon" />;
}
