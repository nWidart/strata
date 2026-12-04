// The element picker (E, double-click on the canvas, a drop on empty canvas while connecting):
// a popover at the pointer listing the element types, layer by layer, narrowed by fuzzy search
// ("bp" finds Business Process), the model's specializations (an "Azure Function" is a Node with
// that specialization; matched on its name and its type's), the bundled packs' kinds the model
// does not have yet (added on first use; after the types), and the model's elements whose names match, to add
// them instead of a duplicate. While connecting it lists only what can be related
// to the source.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import { fuzzyMatch } from './fuzzy';
import { SpecializationImage } from './ModelTree';
import type { ElementType, ElementTypeName, ProfileData, SearchHit } from './model';
import { inModel, kindImageUrl, usePacks, type PackKind } from './packs';
import { TextInput } from './TextInput';
import { useWorkspace } from './workspaceState';

/** A new element of `type`, with the specialization `profile` (an id) or the pack kind `pack`
 *  when given; or an existing element. */
export type Picked =
  | { type: ElementTypeName; profile?: string; pack?: PackKind; concept?: undefined }
  | { type: ElementTypeName; concept: string; name: string; profile?: undefined; pack?: undefined };

export interface PickerRequest {
  /** Where to open, in surface pixels. */
  at: { x: number; y: number };
  /** Heading above the search field. */
  title?: string;
  /** The new element's name (from "Create element “X”" in ⌘P). */
  name?: string;
  /** Only these types (connecting: the types that can be related to the source). */
  types?: (t: ElementTypeName) => boolean;
  /** Only these existing elements; none are offered when absent and `existing` is false. */
  existing?: boolean | ((id: string) => boolean);
}

const WIDTH = 320;
const HEIGHT = 380;

export function GlyphTile({ type }: { type: ElementType }) {
  return (
    <span className="item-icon glyph" style={{ '--layer': layerToken(type) } as CSSProperties}>
      <ArchimateGlyph type={type.name} />
    </span>
  );
}

type Item =
  | { kind: 'type'; type: ElementType; label: ReactNode }
  | { kind: 'profile'; profile: ProfileData; type: ElementType; label: ReactNode; typeLabel: ReactNode }
  | { kind: 'pack'; pack: PackKind; type: ElementType; label: ReactNode; typeLabel: ReactNode }
  | { kind: 'existing'; hit: SearchHit; type: ElementType; label: ReactNode };

export function ElementPicker({ request, bounds, onPick, onClose }: {
  request: PickerRequest;
  /** The surface size, to keep the popover inside it. */
  bounds: { width: number; height: number };
  onPick(p: Picked): void;
  onClose(): void;
}) {
  const { model, mm } = useWorkspace();
  const ref = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const types = useMemo(() => mm.elements.filter((t) => request.types?.(t.name) ?? true), [mm, request]);
  const byName = useMemo(() => new Map(mm.elements.map((t) => [t.name as string, t])), [mm]);
  const profiles = useMemo(() => {
    const allowed = new Set(types.map((t) => t.name as string));
    return model.profiles().filter((p) => allowed.has(p.conceptType));
  }, [model, types]);
  const packs = usePacks();
  const kinds = useMemo(() => {
    const allowed = new Set(types.map((t) => t.name as string));
    return packs.flatMap((p) => p.kinds).filter((k) => allowed.has(k.conceptType) && !inModel(k, profiles));
  }, [packs, types, profiles]);

  // Grouped by layer with no query; ranked with one, then matching elements of the model.
  const { items, sections } = useMemo(() => {
    const q = query.trim();
    const out: Item[] = [];
    const sections: { at: number; label: string }[] = [];
    if (!q) {
      if (profiles.length) sections.push({ at: 0, label: 'Specializations' });
      for (const p of profiles) {
        const type = byName.get(p.conceptType)!;
        out.push({ kind: 'profile', profile: p, type, label: p.name, typeLabel: type.label });
      }
      for (const layer of mm.layers) {
        const inLayer = types.filter((t) => t.layer === layer.id);
        if (!inLayer.length) continue;
        sections.push({ at: out.length, label: layer.label });
        for (const t of inLayer) out.push({ kind: 'type', type: t, label: t.label });
      }
      for (const k of kinds) {
        const label = k.pack.manifest.name;
        if (sections.at(-1)?.label !== label) sections.push({ at: out.length, label });
        const type = byName.get(k.conceptType)!;
        out.push({ kind: 'pack', pack: k, type, label: k.name, typeLabel: type.label });
      }
      return { items: out, sections };
    }
    const ranked = types
      .map((t) => ({ t, m: fuzzyMatch(q, t.label) }))
      .filter((r) => r.m)
      .sort((a, b) => b.m!.score - a.m!.score)
      .slice(0, 12);
    // A specialization matches on its name or its type's ("func", "node").
    const specs = profiles
      .flatMap((p) => {
        const type = byName.get(p.conceptType)!;
        const byNameMatch = fuzzyMatch(q, p.name);
        const byType = fuzzyMatch(q, type.label);
        const score = Math.max(byNameMatch?.score ?? -Infinity, byType?.score ?? -Infinity);
        return byNameMatch || byType ? [{ p, type, score, byNameMatch, byType }] : [];
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
    if (specs.length) sections.push({ at: 0, label: 'Specializations' });
    for (const { p, type, byNameMatch, byType } of specs) {
      out.push({
        kind: 'profile', profile: p, type,
        label: byNameMatch ? marked(p.name, byNameMatch.indices) : p.name,
        typeLabel: byType ? marked(type.label, byType.indices) : type.label,
      });
    }
    if (ranked.length) sections.push({ at: out.length, label: 'New element' });
    for (const { t, m } of ranked) out.push({ kind: 'type', type: t, label: marked(t.label, m!.indices) });
    // A pack's kind, after the types: on its name only, as there are many of each type.
    const fromPacks = kinds
      .flatMap((k) => {
        const m = fuzzyMatch(q, k.name);
        return m ? [{ k, m }] : [];
      })
      .sort((a, b) => b.m.score - a.m.score)
      .slice(0, 6);
    if (fromPacks.length) sections.push({ at: out.length, label: 'From packs' });
    for (const { k, m } of fromPacks) {
      const type = byName.get(k.conceptType)!;
      out.push({ kind: 'pack', pack: k, type, label: marked(k.name, m.indices), typeLabel: `${type.label} · ${k.pack.manifest.name}` });
    }
    if (request.existing !== false && request.existing !== undefined) {
      const ok = typeof request.existing === 'function' ? request.existing : () => true;
      const hits = model
        .search(q, 40)
        // Names containing what was typed (not just its letters in order, as type names match).
        .filter((h) => h.score >= 400 && h.kind === 'element' && h.type && byName.has(h.type) && (request.types?.(h.type as ElementTypeName) ?? true) && ok(h.id))
        .slice(0, 6);
      if (hits.length) sections.push({ at: out.length, label: 'Add existing' });
      for (const h of hits) {
        const m = fuzzyMatch(q, h.name);
        out.push({ kind: 'existing', hit: h, type: byName.get(h.type!)!, label: m ? marked(h.name, m.indices) : h.name });
      }
    }
    return { items: out, sections };
  }, [query, types, mm, model, request, byName, profiles, kinds]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  useDismissOutside(ref, onClose);

  const pick = (item: Item | undefined) => {
    if (!item) return;
    if (item.kind === 'type') onPick({ type: item.type.name });
    else if (item.kind === 'profile') onPick({ type: item.type.name, profile: item.profile.id });
    else if (item.kind === 'pack') onPick({ type: item.type.name, pack: item.pack });
    else onPick({ type: item.type.name, concept: item.hit.id, name: item.hit.name });
  };

  const left = Math.max(8, Math.min(request.at.x, bounds.width - WIDTH - 8));
  const top = useFit(ref, request.at.y, bounds.height, HEIGHT);
  const title = request.title ?? (request.name ? `Create “${request.name}” as…` : 'Add element');
  return (
    <div
      ref={ref}
      className="picker"
      role="dialog"
      aria-label={title}
      style={{ left, top, width: WIDTH }}
      onKeyDown={(e) => {
        e.stopPropagation();
        const n = items.length;
        if (e.key === 'ArrowDown') { e.preventDefault(); if (n) setActive((i) => (i + 1) % n); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); if (n) setActive((i) => (i - 1 + n) % n); }
        else if (e.key === 'Enter') { e.preventDefault(); pick(items[active]); }
        else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      }}
    >
      <div className="picker-title">{title}</div>
      <TextInput
        className="picker-input"
        role="combobox"
        aria-label="Element type or name"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={items.length ? `${id}-${active}` : undefined}
        aria-autocomplete="list"
        placeholder={request.existing ? 'Type or element name…' : 'Element type…'}
        spellCheck={false}
        autoComplete="off"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="picker-list" role="listbox" id={`${id}-list`} aria-label="Element types" ref={list}>
        {items.map((item, i) => (
          <Row
            key={item.kind === 'type' ? item.type.name : item.kind === 'profile' ? `profile:${item.profile.id}` : item.kind === 'pack' ? `pack:${item.pack.pack.id}:${item.pack.conceptType}:${item.pack.name}` : item.hit.id}
            heading={sections.find((s) => s.at === i)?.label}
            id={`${id}-${i}`}
            index={i}
            active={i === active}
            onHover={() => i !== active && setActive(i)}
            onPick={() => pick(item)}
          >
            {item.kind === 'profile' ? <ProfileTile profile={item.profile} type={item.type} /> : item.kind === 'pack' ? <KindTile kind={item.pack} type={item.type} /> : <GlyphTile type={item.type} />}
            <span className="picker-label">{item.label}</span>
            {item.kind === 'existing'
              ? <span className="picker-meta">{item.type.label}<span className="picker-badge">existing</span></span>
              : item.kind === 'profile' || item.kind === 'pack'
                ? <span className="picker-meta">{item.typeLabel}</span>
                : <span className="picker-meta">{query.trim() ? mm.layers.find((l) => l.id === item.type.layer)?.label : ''}</span>}
          </Row>
        ))}
        {!items.length && <li className="picker-empty">No element type{request.existing ? ' or element' : ''} matches “{query}”</li>}
      </ul>
      <div className="picker-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> choose</span>
        <span><kbd>↵</kbd> add</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </div>
  );
}

/** A specialization's tile: its image when the file holds it, else its type's glyph. */
export function ProfileTile({ profile, type }: { profile: ProfileData; type: ElementType }) {
  const { model } = useWorkspace();
  return profile.image && model.imageUrl(profile.image) ? <SpecializationImage path={profile.image} /> : <GlyphTile type={type} />;
}

/** A pack kind's tile: its image, else its type's glyph. */
export function KindTile({ kind, type }: { kind: PackKind; type: ElementType }) {
  const url = kindImageUrl(kind);
  return url ? <span className="item-icon spec-image"><img src={url} alt="" draggable={false} /></span> : <GlyphTile type={type} />;
}

/** Calls `onClose` when the pointer goes down outside `ref` (while `active`). */
export function useDismissOutside(ref: React.RefObject<HTMLElement | null>, onClose: () => void, active = true) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!active) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !ref.current?.contains(e.target)) close.current();
    };
    addEventListener('pointerdown', outside, true);
    return () => removeEventListener('pointerdown', outside, true);
  }, [ref, active]);
}

/** A popover's top: at `y`, moved up as far as needed to keep its measured height inside. */
export function useFit(ref: React.RefObject<HTMLElement | null>, y: number, height: number, guess: number): number {
  const [h, setH] = useState(guess);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setH(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return Math.max(8, Math.min(y, height - h - 8));
}

function Row({ heading, id, index, active, onHover, onPick, children }: {
  heading?: string;
  id: string;
  index: number;
  active: boolean;
  onHover(): void;
  onPick(): void;
  children: ReactNode;
}) {
  return (
    <>
      {heading && <li className="picker-heading" role="presentation">{heading}</li>}
      <li
        id={id}
        data-index={index}
        role="option"
        aria-selected={active}
        className={`picker-item${active ? ' active' : ''}`}
        onPointerMove={onHover}
        onClick={onPick}
      >
        {children}
      </li>
    </>
  );
}

/** Text with the fuzzy match's letters marked. */
function marked(text: string, indices: number[]): ReactNode {
  if (!indices.length) return text;
  const hit = new Set(indices);
  const out: ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const on = hit.has(i);
    let j = i + 1;
    while (j < text.length && hit.has(j) === on) j++;
    out.push(on ? <mark key={i}>{text.slice(i, j)}</mark> : text.slice(i, j));
    i = j;
  }
  return out;
}
