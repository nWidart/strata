// The element picker (E, double-click on the canvas, a drop on empty canvas while connecting):
// a popover at the pointer (Base UI's Popover, with its search a Base UI Combobox) listing the element types, layer by layer, narrowed by fuzzy search
// ("bp" finds Business Process), the model's specializations (an "Azure Function" is a Node with
// that specialization; matched on its name and its type's), the bundled packs' kinds the model
// does not have yet (added on first use; after the types), and the model's elements whose names match, to add
// them instead of a duplicate. While connecting it lists only what can be related
// to the source.
import { Combobox } from '@base-ui/react/combobox';
import { Fragment, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArchimateGlyph, layerToken } from './archimateIcons';
import { fuzzyMatch } from './fuzzy';
import { SpecializationImage } from './ModelTree';
import type { ElementType, ElementTypeName, ProfileData, SearchHit } from './model';
import { inModel, kindImageUrl, usePacks, type PackKind } from './packs';
import { SurfacePopover } from './SurfacePopover';
import { TextInput } from './TextInput';
import { useWorkspace } from './workspaceState';

/** A new element of `type`, with the specialization `profile` (an id) or the pack kind `pack`
 *  when given; or an existing element. */
export type Picked =
  | { type: ElementTypeName; profile?: string; pack?: PackKind; concept?: undefined }
  | { type: ElementTypeName; concept: string; name: string; profile?: undefined; pack?: undefined };

export interface PickerRequest {
  /** Where to open, in pixels on the surface. */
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

/** An item's plain text, for the combobox. */
const textOf = (item: Item) =>
  item.kind === 'profile' ? item.profile.name : item.kind === 'pack' ? item.pack.name : item.kind === 'existing' ? item.hit.name : item.type.label;

const keyOf = (item: Item) =>
  item.kind === 'type' ? item.type.name : item.kind === 'profile' ? `profile:${item.profile.id}` : item.kind === 'pack' ? `pack:${item.pack.pack.id}:${item.pack.conceptType}:${item.pack.name}` : item.hit.id;

export function ElementPicker({ request, within, onPick, onClose }: {
  request: PickerRequest;
  /** The surface `request.at` is on; the popover stays inside it. */
  within: HTMLElement | null;
  onPick(p: Picked): void;
  onClose(): void;
}) {
  const { model, mm } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const highlighted = useRef<Item | undefined>(undefined);
  const [query, setQuery] = useState('');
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

  const pick = (item: Item | undefined) => {
    if (!item) return;
    if (item.kind === 'type') onPick({ type: item.type.name });
    else if (item.kind === 'profile') onPick({ type: item.type.name, profile: item.profile.id });
    else if (item.kind === 'pack') onPick({ type: item.type.name, pack: item.pack });
    else onPick({ type: item.type.name, concept: item.hit.id, name: item.hit.name });
  };

  const title = request.title ?? (request.name ? `Create “${request.name}” as…` : 'Add element');
  return (
    <SurfacePopover within={within} anchor={request.at} className="picker" label={title} width={WIDTH} initialFocus={input} onClose={onClose}>
      <div className="picker-title">{title}</div>
      <Combobox.Root
        inline
        open
        items={items}
        filter={null}
        autoHighlight
        inputValue={query}
        onInputValueChange={setQuery}
        itemToStringLabel={textOf}
        onItemHighlighted={(item) => { highlighted.current = item; }}
        onValueChange={(item) => pick(item ?? undefined)}
      >
        <Combobox.Input
          ref={input}
          render={<TextInput />}
          className="picker-input"
          aria-label="Element type or name"
          placeholder={request.existing ? 'Type or element name…' : 'Element type…'}
          spellCheck={false}
          autoComplete="off"
          onKeyDown={(e) => {
            // Enter before any item is highlighted (nothing typed yet) takes the first.
            if (e.key === 'Enter' && !highlighted.current) {
              e.preventDefault();
              pick(items[0]);
            }
          }}
        />
        <Combobox.List className="picker-list" aria-label="Element types">
          {items.map((item, i) => {
            const heading = sections.find((s) => s.at === i)?.label;
            return (
              <Fragment key={keyOf(item)}>
                {heading && <div className="picker-heading" role="presentation">{heading}</div>}
                <Combobox.Item className="picker-item" value={item} index={i}>
                  {item.kind === 'profile' ? <ProfileTile profile={item.profile} type={item.type} /> : item.kind === 'pack' ? <KindTile kind={item.pack} type={item.type} /> : <GlyphTile type={item.type} />}
                  <span className="picker-label">{item.label}</span>
                  {item.kind === 'existing'
                    ? <span className="picker-meta">{item.type.label}<span className="picker-badge">existing</span></span>
                    : item.kind === 'profile' || item.kind === 'pack'
                      ? <span className="picker-meta">{item.typeLabel}</span>
                      : <span className="picker-meta">{query.trim() ? mm.layers.find((l) => l.id === item.type.layer)?.label : ''}</span>}
                </Combobox.Item>
              </Fragment>
            );
          })}
          {!items.length && <div className="picker-empty">No element type{request.existing ? ' or element' : ''} matches “{query}”</div>}
        </Combobox.List>
      </Combobox.Root>
      <div className="picker-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> choose</span>
        <span><kbd>↵</kbd> add</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </SurfacePopover>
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
