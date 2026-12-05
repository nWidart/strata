// The keyboard shortcuts panel (⌘/): every key the action registry binds, by group, written once
// in actions.ts, plus the gestures and the keys inside lists and popovers. A modal <dialog>, so
// Esc closes it and the global shortcuts stay quiet while it is open.
import { useEffect, useMemo, useRef } from 'react';
import { ACTIONS, isMac, keyLabel, nameOf, type Action } from './actions';
import { CloseIcon } from './icons';

/** Groups in the order a newcomer needs them. */
const ORDER = ['General', 'File', 'Edit', 'Create', 'Selection', 'Position', 'View', 'Item', 'Tabs', 'Layout', 'Help'];

/** A row that is not an action: keys (as in the registry, "Mod+Enter") and gestures (words). */
type Row = { what: string; keys?: string[]; gestures?: string[]; /** Keys that work together (arrows), not alternatives. */ set?: boolean };

/** What the mouse does on the canvas: not actions, so listed here. */
const GESTURES: Row[] = [
  { what: 'Add an element', gestures: ['double-click'] },
  { what: 'Connect two objects', gestures: ['drag from the knob'] },
  { what: 'Pan', gestures: ['scroll', 'Space-drag', 'middle-drag'] },
  { what: 'Zoom', gestures: [`${isMac ? '⌘' : 'Ctrl'} + scroll`, 'pinch'] },
  { what: 'Select an area', gestures: ['drag on empty canvas'] },
  { what: 'Add to the selection', gestures: ['Shift-click'] },
  { what: 'Move without the grid', gestures: [`${isMac ? '⌥' : 'Alt'} + drag`] },
  { what: 'Show a concept in the view', gestures: ['drag from the tree'] },
];

/** Keys inside lists, popovers and fields. */
const IN_LISTS: Row[] = [
  { what: 'Move through items', keys: ['ArrowUp', 'ArrowDown'] },
  { what: 'Open or pick', keys: ['Enter'] },
  { what: 'Pick a relationship type', gestures: ['1 – 9'] },
  { what: 'Expand or collapse a folder', keys: ['ArrowRight', 'ArrowLeft'] },
  { what: 'Commit documentation', keys: ['Mod+Enter'] },
  { what: 'Move a property up or down', keys: ['Alt+ArrowUp', 'Alt+ArrowDown'] },
  { what: 'Close, cancel or undo a field (naming a new object, it keeps what you typed)', keys: ['Escape'] },
];

/** Key bindings (shown as keys) and gestures (as words), "or" between them. */
function Keys({ keys = [], gestures = [], set }: { keys?: string[]; gestures?: string[]; set?: boolean }) {
  const all = [...keys.map((k) => ({ k, key: true })), ...gestures.map((k) => ({ k, key: false }))];
  return (
    <span className="sc-keys">
      {all.map(({ k, key }, i) => (
        <span key={k} className="sc-key">
          {i > 0 && !set && <span className="sc-or">or</span>}
          {key ? <kbd>{keyLabel(k)}</kbd> : <span className="sc-gesture">{k}</span>}
        </span>
      ))}
    </span>
  );
}

const Rows = ({ rows }: { rows: Row[] }) => (
  <dl>
    {rows.map((r, i) => (
      <div key={i} className="sc-row"><dt>{r.what}</dt><dd><Keys keys={r.keys} gestures={r.gestures} set={r.set} /></dd></div>
    ))}
  </dl>
);

/** One row per action; the eight nudges become two rows of arrows. */
function rowsOf(actions: Action[]): Row[] {
  const rows: Row[] = [];
  for (const a of actions) {
    const nudge = /^selection\.(left|right|up|down)(1?)$/.exec(a.id);
    if (nudge) {
      const fine = nudge[2] === '1';
      const what = fine ? 'Nudge by 1 px' : 'Nudge by 12 px (the grid)';
      const row = rows.find((r) => r.what === what);
      if (row) row.keys!.push(...(a.keys ?? []));
      else rows.push({ what, keys: [...(a.keys ?? [])], set: true });
      continue;
    }
    rows.push({ what: nameOf(a), keys: a.keys, gestures: a.hint ? [a.hint] : [] });
  }
  return rows;
}

export function KeyboardShortcuts({ onClose }: { onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const groups = useMemo(() => {
    const by = new Map<string, Action[]>();
    for (const a of ACTIONS) {
      if (!a.keys?.length && !a.hint) continue;
      if (a.id.startsWith('create.type.')) continue;
      by.set(a.group, [...(by.get(a.group) ?? []), a]);
    }
    return [...by.entries()].sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b));
  }, []);
  return (
    <dialog
      ref={ref}
      className="shortcuts"
      aria-labelledby="shortcuts-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <header className="sc-head">
        <h2 id="shortcuts-title">Keyboard shortcuts</h2>
        <span className="muted">Every action is also in the command palette, <kbd>{keyLabel('Mod+K')}</kbd></span>
        <span className="spacer" />
        <button className="icon-btn" aria-label="Close" data-tip="Close (Esc)" onClick={onClose} autoFocus><CloseIcon size={14} /></button>
      </header>
      <div className="sc-body">
        {groups.map(([group, actions]) => (
          <section key={group} className="sc-group" aria-label={group}>
            <h3 className="section-label">{group}</h3>
            <Rows rows={rowsOf(actions)} />
          </section>
        ))}
        <section className="sc-group" aria-label="Canvas gestures">
          <h3 className="section-label">On the canvas</h3>
          <Rows rows={GESTURES} />
        </section>
        <section className="sc-group" aria-label="In lists and fields">
          <h3 className="section-label">In lists, popovers and fields</h3>
          <Rows rows={IN_LISTS} />
        </section>
      </div>
    </dialog>
  );
}
