// Choosing the relationship after a connect gesture: only the types ArchiMate 3.2 allows from
// the source to the target, each with a line preview and a number (1–9); Enter takes the
// last-used type when it is allowed, else the first. The others sit collapsed under "Not
// allowed by ArchiMate 3.2", disabled. When the reverse direction allows types this one does
// not, "Reverse direction" (R) offers them.
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, Chevron } from './icons';
import { allTypes, typesIn } from './masks';
import type { Masks, RelationshipTypeName } from './model';
import { RelationshipGlyph } from './RelationshipGlyph';
import { SurfacePopover, type SurfaceBox } from './SurfacePopover';
import { useWorkspace } from './workspaceState';

const LAST = 'strata.lastRelationship';
export const WIDTH = 300;

export function lastRelationship(): RelationshipTypeName | null {
  try {
    return localStorage.getItem(LAST) as RelationshipTypeName | null;
  } catch {
    return null;
  }
}

function remember(type: RelationshipTypeName) {
  try {
    localStorage.setItem(LAST, type);
  } catch {
    // Private mode: nothing to remember.
  }
}

export interface ConnectRequest {
  /** What the popover goes beside, not over (the target, or where the new element goes), on
   *  the surface. */
  avoid: SurfaceBox;
  source: string;
  target: string;
  masks: Masks;
}

export function ConnectPopover({ request, within, onPick, onClose }: {
  request: ConnectRequest;
  /** The surface the request's points are on. */
  within: HTMLElement | null;
  /** `reverse`: the relationship goes from the target to the source. */
  onPick(type: RelationshipTypeName, reverse: boolean): void;
  onClose(): void;
}) {
  const { mm } = useWorkspace();
  const { masks } = request;
  const [reverse, setReverse] = useState(false);
  const [showInvalid, setShowInvalid] = useState(false);
  const mask = reverse ? masks.reverse : masks.forward;
  const valid = useMemo(() => typesIn(mask, mm), [mask, mm]);
  const invalid = useMemo(() => typesIn(allTypes(mm) & ~mask, mm), [mask, mm]);
  const reverseOnly = typesIn(masks.reverse & ~masks.forward, mm);
  const canReverse = reverse || reverseOnly.length > 0;
  const fallback = () => {
    const last = lastRelationship();
    const i = valid.findIndex((t) => t.name === last);
    return i < 0 ? 0 : i;
  };
  const [active, setActive] = useState(fallback);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setActive(fallback()), [reverse]);

  const pick = (i: number) => {
    const t = valid[i];
    if (!t) return;
    remember(t.name);
    onPick(t.name, reverse);
  };
  const [from, to] = reverse ? [request.target, request.source] : [request.source, request.target];
  return (
    <SurfacePopover
      within={within}
      anchor={request.avoid}
      beside
      className="connect-pop"
      label="Choose a relationship"
      width={WIDTH}
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const n = valid.length;
        if (e.key === 'Enter') pick(active);
        else if (e.key === 'ArrowDown' && n) setActive((i) => (i + 1) % n);
        else if (e.key === 'ArrowUp' && n) setActive((i) => (i - 1 + n) % n);
        else if (/^[1-9]$/.test(e.key)) pick(Number(e.key) - 1);
        else if (e.key.toLowerCase() === 'r' && canReverse) setReverse((r) => !r);
        else return;
        e.preventDefault();
      }}
    >
      <div className="connect-ends" data-tip={`${from} → ${to}`}>
        <span className="connect-end">{from}</span>
        <ArrowRightIcon />
        <span className="connect-end">{to}</span>
      </div>
      {valid.length ? (
        <ul className="connect-list" role="listbox" aria-label="Allowed relationships">
          {valid.map((t, i) => (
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
                <span className="connect-label">{t.label}</span>
                {i === active && <kbd>↵</kbd>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="connect-none">ArchiMate 3.2 allows no relationship in this direction.</p>
      )}
      {canReverse && (
        <button className="connect-reverse" onClick={() => setReverse((r) => !r)} aria-keyshortcuts="R">
          {reverse ? <ArrowRightIcon /> : <ArrowLeftIcon />}
          <span className="connect-reverse-label">
            {reverse ? 'Back to the original direction' : 'Reverse direction'}
            {!reverse && <span className="connect-sub">{reverseOnly.map((t) => t.label).join(', ')}</span>}
          </span>
          <kbd>R</kbd>
        </button>
      )}
      {invalid.length > 0 && (
        <div className="connect-invalid">
          <button className="connect-invalid-toggle" aria-expanded={showInvalid} onClick={() => setShowInvalid((s) => !s)}>
            <Chevron open={showInvalid} />
            Not allowed by ArchiMate 3.2
            <span className="insp-count">{invalid.length}</span>
          </button>
          {showInvalid && (
            <ul className="connect-list" aria-label="Not allowed">
              {invalid.map((t) => (
                <li key={t.name}>
                  <button className="connect-item" disabled>
                    <span className="connect-num" />
                    <RelationshipGlyph type={t.name} length={44} size={16} />
                    <span className="connect-label">{t.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </SurfacePopover>
  );
}
