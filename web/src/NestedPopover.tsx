// Archi's nested relationship prompt (NewNestedRelationDialog, NewNestedRelationsDialog), as a
// popover beside the parent instead of a modal dialog: after objects are dropped inside an
// element's box, it offers a new relationship from the parent to each child that has none of
// the offered types yet (the core's `nestedChoices`, in Archi's order). One child: pick a type
// (1–9, Enter the first) or None (Esc). Several: a type (or none) for each, then Create. A click
// elsewhere is None: the objects move either way, as in Archi.
import { useEffect, useRef, useState } from 'react';
import { ArrowRightIcon } from './icons';
import { place, WIDTH, type ConnectRequest } from './ConnectPopover';
import { useDismissOutside, useFit } from './ElementPicker';
import type { NestedRelationship, NestedType, RelationshipTypeName } from './model';
import { RelationshipGlyph } from './RelationshipGlyph';
import { useWorkspace } from './workspaceState';

export interface NestedRequest extends Pick<ConnectRequest, 'at' | 'avoid'> {
  parent: string;
  children: { id: string; name: string; types: NestedType[] }[];
}

export function NestedPopover({ request, bounds, onDone }: {
  request: NestedRequest;
  bounds: { width: number; height: number };
  /** The relationships chosen; none for None. */
  onDone(relationships: NestedRelationship[]): void;
}) {
  const { mm } = useWorkspace();
  const ref = useRef<HTMLDivElement>(null);
  const { parent, children } = request;
  const one = children.length === 1 ? children[0] : null;
  const [active, setActive] = useState(0);
  // Several children: each starts on its first type, as Archi's table does.
  const [chosen, setChosen] = useState<(RelationshipTypeName | null)[]>(() => children.map((c) => c.types[0]?.name ?? null));
  const label = (t: RelationshipTypeName) => mm.relationships.find((r) => r.name === t)?.label ?? t;
  useEffect(() => ref.current?.focus(), []);
  useDismissOutside(ref, () => onDone([]));

  const pick = (i: number) => {
    const t = one?.types[i];
    if (one && t) onDone([{ child: one.id, relationshipType: t.name }]);
  };
  const create = () => onDone(children.flatMap((c, i) => (chosen[i] ? [{ child: c.id, relationshipType: chosen[i]! }] : [])));
  const { left, top: y } = place(request, bounds);
  const top = useFit(ref, y, bounds.height, 220);
  return (
    <div
      ref={ref}
      className="connect-pop nested-pop"
      role="dialog"
      aria-label={one ? 'New nested relationship' : 'New nested relationships'}
      tabIndex={-1}
      style={{ left, top, width: WIDTH }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const n = one?.types.length ?? 0;
        if (e.key === 'Escape') onDone([]);
        else if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement)) {
          if (one) pick(active);
          else create();
        } else if (one && e.key === 'ArrowDown' && n) setActive((i) => (i + 1) % n);
        else if (one && e.key === 'ArrowUp' && n) setActive((i) => (i - 1 + n) % n);
        else if (one && /^[1-9]$/.test(e.key)) pick(Number(e.key) - 1);
        else return;
        e.preventDefault();
      }}
    >
      <div className="nested-title">{one ? 'New relationship' : 'New relationships'}</div>
      {one ? (
        <>
          <div className="connect-ends" data-tip={`${parent} → ${one.name}`}>
            <span className="connect-end">{parent}</span>
            <ArrowRightIcon />
            <span className="connect-end">{one.name}</span>
          </div>
          <ul className="connect-list" role="listbox" aria-label="Nested relationships">
            {one.types.map((t, i) => (
              <li key={t.name}>
                <button
                  role="option"
                  aria-selected={i === active}
                  className={`connect-item${i === active ? ' active' : ''}`}
                  onPointerMove={() => i !== active && setActive(i)}
                  onClick={() => pick(i)}
                >
                  <span className="connect-num">{i < 9 ? i + 1 : ''}</span>
                  <RelationshipGlyph type={t.name} length={44} size={16} />
                  <span className="connect-label">
                    {label(t.name)}
                    {t.childFirst && <span className="connect-sub">from “{one.name}”</span>}
                  </span>
                  {i === active && <kbd>↵</kbd>}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="nested-intro">From “{parent}” to each element put inside it:</p>
          <ul className="nested-rows">
            {children.map((c, i) => (
              <li key={c.id} className="nested-row">
                <span className="nested-child" data-tip={c.name}>{c.name}</span>
                <select
                  aria-label={`Relationship to “${c.name}”`}
                  value={chosen[i] ?? ''}
                  onChange={(e) => {
                    const v = (e.target.value || null) as RelationshipTypeName | null;
                    setChosen((all) => all.map((x, k) => (k === i ? v : x)));
                  }}
                >
                  <option value="">(none)</option>
                  {c.types.map((t) => <option key={t.name} value={t.name}>{label(t.name)}{t.childFirst ? ' (from the child)' : ''}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="nested-actions">
        <button className="btn" onClick={() => onDone([])}>None <kbd>Esc</kbd></button>
        {!one && <button className="btn primary" onClick={create}>Create <kbd>↵</kbd></button>}
      </div>
    </div>
  );
}
