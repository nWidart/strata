// The creation dock at the bottom of the canvas (umlaut's CanvasDock): the element types used
// last, every type in a popover grouped by layer, then note, group and connect. Every button
// runs an action from the registry, so it does what the same key or palette entry does. Only
// the element types the view's viewpoint allows are offered, as in Archi's palette.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { action, hintOf, isEnabled, type ActionContext } from './actions';
import { GlyphTile, useDismissOutside } from './ElementPicker';
import { Chevron, ConnectIcon, GroupIcon, NoteIcon } from './icons';
import type { Metamodel } from './model';
import { useRecentTypes } from './recentTypes';
import { allowsElement } from './viewpoints';

function DockButton({ icon, label, name, id, context, className }: { icon: ReactNode; label: string; name: string; id: string; context: ActionContext; className?: string }) {
  const a = action(id);
  const key = hintOf(a);
  return (
    <button
      className={`dock-btn${className ? ` ${className}` : ''}`}
      aria-label={name}
      title={key ? `${name} (${key})` : name}
      disabled={!isEnabled(a, context)}
      onClick={() => a.run(context)}
    >
      {icon}
      <span className="dock-label">{label}</span>
    </button>
  );
}

export function CanvasDock({ context, mm }: { context: ActionContext; mm: Metamodel }) {
  const recent = useRecentTypes();
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const types = new Map(mm.elements.filter((t) => allowsElement(mm, context.view, t.name)).map((t) => [t.name as string, t]));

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
    const items = [...(more.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 } as Record<string, number>)[e.key];
    if (step === undefined || i < 0) return;
    e.preventDefault();
    items[Math.min(items.length - 1, Math.max(0, i + step))].focus();
  };

  return (
    <div className="canvas-dock" role="toolbar" aria-label="Create">
      {recent.map((name) => {
        const t = types.get(name);
        return t && (
          <DockButton key={name} icon={<GlyphTile type={t} />} label={t.label} name={`New ${t.label}`} id={`create.type.${name}`} context={context} />
        );
      })}
      <div className="dock-more" ref={more} onKeyDown={open ? onMenuKey : undefined} onBlur={(e) => { if (!more.current?.contains(e.relatedTarget)) setOpen(false); }}>
        <button
          ref={trigger}
          className="dock-btn dock-more-btn"
          aria-label="All element types"
          title="All element types"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!isEnabled(action('create.element'), context)}
          onClick={() => setOpen((o) => !o)}
        >
          <Chevron open />
        </button>
        {open && (
          <div className="dock-popover" role="menu" aria-label="All element types">
            <div className="dock-popover-scroll">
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
        <button onClick={() => action('create.element').run(context)} title={`Any element type (${hintOf('create.element')})`}>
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
