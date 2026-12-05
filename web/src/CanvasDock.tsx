// The creation dock at the bottom of the canvas (umlaut's CanvasDock): the element types and
// specializations used last, the model's specializations, every type grouped by layer and the
// bundled packs' kinds grouped by pack in a popover, then note, group and connect. Every button
// runs an action from the registry, so it does what the same key or palette entry does. Only
// the element types the view's viewpoint allows are offered, as in Archi's palette.
import { Menu } from '@base-ui/react/menu';
import { Toolbar } from '@base-ui/react/toolbar';
import type { BaseUIEvent } from '@base-ui/react/types';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { action, hintOf, isEnabled, matchesKey, type ActionContext } from './actions';
import { ToolButton } from './toolbar';
import { GlyphTile, KindTile, ProfileTile } from './ElementPicker';
import { useFinalFocus } from './overlay';
import { ChevronUpIcon, ConnectIcon, GroupIcon, NoteIcon } from './icons';
import type { ElementType, ElementTypeName, Metamodel, ProfileData } from './model';
import { inModel, kindNamed, usePacks, type Pack, type PackKind } from './packs';
import { parseKind, useRecentTypes } from './recentTypes';
import { allowsElement } from './viewpoints';

function DockButton({ icon, label, name, id, context, className }: { icon: ReactNode; label: string; name: string; id: string; context: ActionContext; className?: string }) {
  const a = action(id);
  const key = hintOf(a);
  return (
    <ToolButton
      className={`dock-btn${className ? ` ${className}` : ''}`}
      aria-label={name}
      data-tip={key ? `${name} (${key})` : name}
     
      disabled={!isEnabled(a, context)}
      onClick={() => a.run(context)}
    >
      {icon}
      <span className="dock-label">{label}</span>
    </ToolButton>
  );
}

/** The dock's arrangements, widest first: centred on the canvas with every label, with the
 *  recent types as icons, then beside the viewport pill, then icons only, then with the pill's
 *  labels gone too, and last on a row of its own. */
const FITS = [['center', 'all', false], ['center', 'actions', false], ['beside', 'actions', false], ['beside', 'none', false], ['beside', 'none', true], ['stack', 'none', true]] as const;

/** Picks the widest arrangement that fits the canvas chrome, by measuring: the labels' width
 *  depends on the types used last, and the viewport pill's on the theme (`content` says when
 *  either changed). */
function useDockFit(dock: RefObject<HTMLDivElement | null>, content: string) {
  useLayoutEffect(() => {
    const d = dock.current;
    const chrome = d?.closest<HTMLElement>('.canvas-chrome');
    if (!d || !chrome) return;
    const pill = chrome.querySelector<HTMLElement>('.viewport-pill');
    const fit = () => {
      const room = chrome.clientWidth;
      const gap = parseFloat(getComputedStyle(chrome).columnGap || '0');
      for (const [where, labels, compact] of FITS) {
        d.dataset.labels = labels;
        chrome.dataset.dock = where;
        chrome.toggleAttribute('data-compact', compact);
        const side = where === 'stack' ? 0 : (pill?.offsetWidth ?? 0) + gap;
        if (d.offsetWidth + (where === 'center' ? 2 * side : side) <= room) return;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(chrome);
    return () => observer.disconnect();
  }, [dock, content]);
}

/** Keeps `ref` (centred above the dock) inside the canvas: moved sideways when the dock sits off
 *  centre, again whenever the canvas changes size or the dock is rearranged. `shown` says when it appears. */
export function useInsideCanvas(ref: RefObject<HTMLElement | null>, shown: unknown) {
  useLayoutEffect(() => {
    const el = ref.current;
    const surface = el?.closest('.canvas-surface');
    if (!el || !surface) return;
    const place = () => {
      const canvas = surface.getBoundingClientRect();
      // Where it sits unshifted: its box less the margin set last.
      const shift = parseFloat(el.style.marginLeft) || 0;
      const r = el.getBoundingClientRect();
      const margin = 16;
      el.style.marginLeft = `${Math.max(canvas.left + margin - (r.left - shift), Math.min(0, canvas.right - margin - (r.right - shift)))}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(surface);
    // The dock is rearranged without the canvas changing size (a theme's wider pill).
    const rearranged = new MutationObserver(place);
    rearranged.observe(surface, { attributes: true, subtree: true, attributeFilter: ['data-dock', 'data-compact', 'data-labels'] });
    return () => {
      observer.disconnect();
      rearranged.disconnect();
    };
  }, [ref, shown]);
}

export function CanvasDock({ context, mm }: { context: ActionContext; mm: Metamodel }) {
  const recent = useRecentTypes();
  const [open, setOpen] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const dockMenu = useRef<HTMLDivElement>(null);
  const { closed, finalFocus } = useFinalFocus();
  useDockFit(dock, `${recent.join('\n')}\n${context.theme}`);
  const types = new Map(mm.elements.filter((t) => allowsElement(mm, context.view, t.name)).map((t) => [t.name as string, t]));
  const profiles = context.profiles.filter((p) => types.has(p.conceptType));
  const packs = usePacks();
  /** A remembered kind: a type, or a specialization of it in this model (by name), else a
   *  pack's kind of that name. */
  const resolve = (key: string): { type: ElementType; profile?: ProfileData; pack?: PackKind } | null => {
    const { type, profile } = parseKind(key);
    const t = types.get(type);
    if (!t) return null;
    if (profile === undefined) return { type: t };
    const p = profiles.find((x) => x.conceptType === type && x.name.toLowerCase() === profile.toLowerCase());
    if (p) return { type: t, profile: p };
    const k = kindNamed(profile, type, packs);
    return k ? { type: t, pack: k } : null;
  };
  const addProfile = (p: ProfileData) => context.app.addElement(types.get(p.conceptType)!.name, p.id);
  const addKind = (k: PackKind) => context.app.addElement(k.conceptType as ElementTypeName, undefined, k);

  /** The grid moves by row with ↑ and ↓; the picker's key leaves the menu for the picker. */
  const onMenuKey = (e: BaseUIEvent<KeyboardEvent<HTMLDivElement>>) => {
    // The menu's keys stay in the menu: through the portal they would reach the dock's toolbar too.
    if (e.key.startsWith('Arrow')) e.stopPropagation();
    const pick = action('create.element');
    if (pick.keys?.some((k) => matchesKey(e.nativeEvent, k))) {
      e.preventBaseUIHandler();
      e.preventDefault();
      closed('item-press');
      setOpen(false);
      return pick.run(context);
    }
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 } as Record<string, number>)[e.key];
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (step === undefined || i < 0) return;
    e.preventBaseUIHandler();
    e.preventDefault();
    items[Math.min(items.length - 1, Math.max(0, i + step))].focus();
  };
  return (
    <Toolbar.Root className="canvas-dock" ref={dock} aria-label="Create">
      {recent.map((key) => {
        const kind = resolve(key);
        if (!kind) return null;
        const { type: t, profile: p, pack: k } = kind;
        if (!p && !k) return <DockButton key={key} icon={<GlyphTile type={t} />} label={t.label} name={`New ${t.label}`} id={`create.type.${t.name}`} context={context} className="dock-recent" />;
        const name = p?.name ?? k!.name;
        return (
          <ToolButton key={key} className="dock-btn dock-recent" aria-label={`New ${name}`} data-tip={`New ${name} (${t.label})`} disabled={!isEnabled(action('create.element'), context)} onClick={() => (p ? addProfile(p) : addKind(k!))}>
            {p ? <ProfileTile profile={p} type={t} /> : <KindTile kind={k!} type={t} />}
            <span className="dock-label">{name}</span>
          </ToolButton>
        );
      })}
      <Menu.Root
        open={open}
        onOpenChange={(o, e) => { if (!o) closed(e.reason); setOpen(o); }}
        // Open, the first type has focus, however the menu was opened.
        onOpenChangeComplete={(o) => { if (o) dockMenu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(); }}
        modal={false}
      >
        <Menu.Trigger
          render={<ToolButton />}
          className="dock-btn"
          aria-label="All element types"
          data-tip="All element types"
          disabled={!isEnabled(action('create.element'), context)}
        >
          <ChevronUpIcon />
          <span className="dock-label">More</span>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            className="dock-positioner"
            side="top"
            sideOffset={10}
            collisionBoundary={(open && dock.current?.closest('.canvas-surface')) || undefined}
            collisionPadding={16}
          >
            <Menu.Popup ref={dockMenu} className="dock-popover" aria-label="All element types" finalFocus={finalFocus} onKeyDown={onMenuKey}>
              <DockMenuItems context={context} mm={mm} types={types} profiles={profiles} packs={packs} addProfile={addProfile} addKind={addKind} />
              <div className="dock-popover-foot">
                Or press <kbd>{hintOf('create.element')}</kbd> and type: “bp” finds Business Process
              </div>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <Toolbar.Separator className="dock-sep" />
      <DockButton icon={<NoteIcon size={18} />} label="Note" name="Add note" id="create.note" context={context} />
      <DockButton icon={<GroupIcon size={18} />} label="Group" name="Add group" id="create.group" context={context} />
      <Toolbar.Separator className="dock-sep" />
      <DockButton icon={<ConnectIcon size={18} />} label="Connect" name="Connect" id="create.connect" context={context} />
    </Toolbar.Root>
  );
}

/** The dock menu's types by group: specializations, the layers, then the packs' kinds the model
 *  does not have yet. Its own component, so nothing is built while the menu is closed. */
function DockMenuItems({ context, mm, types, profiles, packs, addProfile, addKind }: {
  context: ActionContext;
  mm: Metamodel;
  /** The types the view allows, by name. */
  types: Map<string, ElementType>;
  profiles: ProfileData[];
  packs: Pack[];
  addProfile(p: ProfileData): void;
  addKind(k: PackKind): void;
}) {
  /** A type, or a kind of one (with its type's name after it). */
  const item = (key: string, tile: ReactNode, name: string, run: () => void, of?: string) => (
    <Menu.Item key={key} className="dock-item" data-tip={of && `${name} (${of})`} onClick={run}>
      {tile}
      <span>{name}{of && <span className="dock-spec-type">{of}</span>}</span>
    </Menu.Item>
  );
  const group = (key: string, label: string, items: ReactNode[], pack?: string) => (
    <section key={key} className="dock-layer" data-pack={pack} aria-label={label}>
      <h3 className="dock-layer-head">{label}</h3>
      <div className="dock-popover-grid">{items}</div>
    </section>
  );
  const typeOf = (conceptType: string) => types.get(conceptType)!;
  return (
    <div className="dock-popover-scroll">
      {profiles.length > 0 && group('profiles', 'Specializations', profiles.map((p) =>
        item(p.id, <ProfileTile profile={p} type={typeOf(p.conceptType)} />, p.name, () => addProfile(p), typeOf(p.conceptType).label)))}
      {mm.layers.map((layer) => {
        const inLayer = mm.elements.filter((t) => t.layer === layer.id && types.has(t.name));
        return inLayer.length > 0 && group(layer.id, layer.label, inLayer.map((t) =>
          item(t.name, <GlyphTile type={t} />, t.label, () => action(`create.type.${t.name}`).run(context))));
      })}
      {packs.map((pack) => {
        const kinds = pack.kinds.filter((k) => types.has(k.conceptType) && !inModel(k, profiles));
        return kinds.length > 0 && group(pack.id, pack.manifest.name, kinds.map((k) =>
          item(`${k.conceptType}|${k.name}`, <KindTile kind={k} type={typeOf(k.conceptType)} />, k.name, () => addKind(k), typeOf(k.conceptType).label)), pack.id);
      })}
    </div>
  );
}

/** The empty view: what can be added, and how (umlaut's EmptyCanvas). */
export function EmptyCanvas({ context, mm, name }: { context: ActionContext; mm: Metamodel; name: string }) {
  // Archi's usual first elements, or the first the view's viewpoint allows.
  const allowed = mm.elements.filter((t) => t.name !== 'Junction' && allowsElement(mm, context.view, t.name)).map((t) => t.name as string);
  const usual = ['BusinessActor', 'BusinessProcess', 'ApplicationComponent'].filter((n) => allowed.includes(n));
  const quick = usual.length ? usual : allowed.slice(0, 3);
  return (
    <section className="empty-canvas" aria-labelledby="empty-canvas-title">
      <h2 id="empty-canvas-title">This view is empty</h2>
      <p className="empty-canvas-sub">Add the first elements of “{name || 'Unnamed view'}”.</p>
      <div className="empty-canvas-buttons">
        {quick.map((n) => {
          const t = mm.elements.find((e) => e.name === n)!;
          const a = action(`create.type.${n}`);
          return (
            <button key={n} disabled={!isEnabled(a, context)} onClick={() => a.run(context)}>
              <GlyphTile type={t} />
              {t.label}
            </button>
          );
        })}
        <button onClick={() => action('create.element').run(context)} data-tip={`Any element type (${hintOf('create.element')})`}>
          More…
          <kbd>{hintOf('create.element')}</kbd>
        </button>
      </div>
      <p className="empty-canvas-hint">
        Double-click anywhere to add an element, or drag concepts in from the model tree ·{' '}
        <kbd>{hintOf('create.note')}</kbd> note · <kbd>{hintOf('create.group')}</kbd> group · <kbd>{hintOf('create.connect')}</kbd> connect
      </p>
    </section>
  );
}
