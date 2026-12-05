// The creation dock at the bottom of the canvas (umlaut's CanvasDock): the element types and
// specializations used last, the model's specializations, every type grouped by layer and the
// bundled packs' kinds grouped by pack in a popover, then note, group and connect. Every button
// runs an action from the registry, so it does what the same key or palette entry does. Only
// the element types the view's viewpoint allows are offered, as in Archi's palette.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { action, hintOf, isEnabled, matchesKey, type ActionContext } from './actions';
import { GlyphTile, KindTile, ProfileTile, useDismissOutside } from './ElementPicker';
import { ChevronUpIcon, ConnectIcon, GroupIcon, NoteIcon } from './icons';
import type { ElementType, ElementTypeName, Metamodel, ProfileData } from './model';
import { inModel, kindNamed, usePacks, type PackKind } from './packs';
import { parseKind, useRecentTypes } from './recentTypes';
import { allowsElement } from './viewpoints';

function DockButton({ icon, label, name, id, context, className }: { icon: ReactNode; label: string; name: string; id: string; context: ActionContext; className?: string }) {
  const a = action(id);
  const key = hintOf(a);
  return (
    <button
      className={`dock-btn${className ? ` ${className}` : ''}`}
      aria-label={name}
      data-tip={key ? `${name} (${key})` : name}
      disabled={!isEnabled(a, context)}
      onClick={() => a.run(context)}
    >
      {icon}
      <span className="dock-label">{label}</span>
    </button>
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
  const popover = useRef<HTMLDivElement>(null);
  useInsideCanvas(popover, open);
  useDockFit(dock, `${recent.join('\n')}\n${context.theme}`);
  const more = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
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
  /** Each pack's kinds the view allows and the model does not have yet. */
  const packKinds = packs
    .map((pack) => ({ pack, kinds: pack.kinds.filter((k) => types.has(k.conceptType) && !inModel(k, profiles)) }))
    .filter((p) => p.kinds.length);

  useEffect(() => {
    if (!open) return;
    more.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);
  useDismissOutside(more, () => setOpen(false), open);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const onMenuKey = (e: KeyboardEvent) => {
    e.stopPropagation(); // single-key shortcuts must not fire while the menu has focus
    if (e.key === 'Escape') return close();
    // The footer's hint: the picker's key leaves the menu for the picker.
    const pick = action('create.element');
    if (pick.keys?.some((k) => matchesKey(e.nativeEvent, k))) {
      e.preventDefault();
      setOpen(false);
      return pick.run(context);
    }
    const items = [...(more.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 } as Record<string, number>)[e.key];
    if (step === undefined || i < 0) return;
    e.preventDefault();
    items[Math.min(items.length - 1, Math.max(0, i + step))].focus();
  };

  return (
    <div className="canvas-dock" ref={dock} role="toolbar" aria-label="Create">
      {recent.map((key) => {
        const kind = resolve(key);
        if (!kind) return null;
        const { type: t, profile: p, pack: k } = kind;
        if (!p && !k) return <DockButton key={key} icon={<GlyphTile type={t} />} label={t.label} name={`New ${t.label}`} id={`create.type.${t.name}`} context={context} className="dock-recent" />;
        const name = p?.name ?? k!.name;
        return (
          <button key={key} className="dock-btn dock-recent" aria-label={`New ${name}`} data-tip={`New ${name} (${t.label})`} disabled={!isEnabled(action('create.element'), context)} onClick={() => (p ? addProfile(p) : addKind(k!))}>
            {p ? <ProfileTile profile={p} type={t} /> : <KindTile kind={k!} type={t} />}
            <span className="dock-label">{name}</span>
          </button>
        );
      })}
      <div className="dock-more" ref={more} onKeyDown={open ? onMenuKey : undefined} onBlur={(e) => { if (!more.current?.contains(e.relatedTarget)) setOpen(false); }}>
        <button
          ref={trigger}
          className="dock-btn dock-more-btn"
          aria-label="All element types"
          data-tip="All element types"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!isEnabled(action('create.element'), context)}
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronUpIcon />
          <span className="dock-label">More</span>
        </button>
        {open && (
          <div className="dock-popover" ref={popover} role="menu" aria-label="All element types">
            <div className="dock-popover-scroll">
              {profiles.length > 0 && (
                <section className="dock-layer" aria-label="Specializations">
                  <h3 className="dock-layer-head">Specializations</h3>
                  <div className="dock-popover-grid">
                    {profiles.map((p) => (
                      <button
                        key={p.id}
                        role="menuitem"
                        data-tip={`${p.name} (${types.get(p.conceptType)!.label})`}
                        onClick={() => {
                          setOpen(false);
                          addProfile(p);
                        }}
                      >
                        <ProfileTile profile={p} type={types.get(p.conceptType)!} />
                        <span>{p.name}<span className="dock-spec-type">{types.get(p.conceptType)!.label}</span></span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {mm.layers.map((layer) => {
                const inLayer = mm.elements.filter((t) => t.layer === layer.id && types.has(t.name));
                if (!inLayer.length) return null;
                return (
                  <section key={layer.id} className="dock-layer" aria-label={layer.label}>
                    <h3 className="dock-layer-head">{layer.label}</h3>
                    <div className="dock-popover-grid">
                      {inLayer.map((t) => (
                        <button
                          key={t.name}
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            action(`create.type.${t.name}`).run(context);
                          }}
                        >
                          <GlyphTile type={t} />
                          <span>{t.label}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
              {packKinds.map(({ pack, kinds }) => (
                <section key={pack.id} className="dock-layer" data-pack={pack.id} aria-label={pack.manifest.name}>
                  <h3 className="dock-layer-head">{pack.manifest.name}</h3>
                  <div className="dock-popover-grid">
                    {kinds.map((k) => (
                      <button
                        key={`${k.conceptType}|${k.name}`}
                        role="menuitem"
                        data-tip={`${k.name} (${types.get(k.conceptType)!.label})`}
                        onClick={() => {
                          setOpen(false);
                          addKind(k);
                        }}
                      >
                        <KindTile kind={k} type={types.get(k.conceptType)!} />
                        <span>{k.name}<span className="dock-spec-type">{types.get(k.conceptType)!.label}</span></span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
            <div className="dock-popover-foot">
              Or press <kbd>{hintOf('create.element')}</kbd> and type: “bp” finds Business Process
            </div>
          </div>
        )}
      </div>
      <span className="dock-sep" />
      <DockButton icon={<NoteIcon size={18} />} label="Note" name="Add note" id="create.note" context={context} />
      <DockButton icon={<GroupIcon size={18} />} label="Group" name="Add group" id="create.group" context={context} />
      <span className="dock-sep" />
      <DockButton icon={<ConnectIcon size={18} />} label="Connect" name="Connect" id="create.connect" context={context} />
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
