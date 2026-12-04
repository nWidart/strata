// New model (PLAN.md §9, Design; §7, S4): Blank, Archi's empty model, or one of the starter
// models, each card with its name, one line and a thumbnail. The model is made in the folder the
// library shows and opens.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { PlusIcon } from './icons';
import { STARTERS, type Starter } from './starters';
import { CoverSvg } from './Thumbnail';

export function NewModelDialog({ folder, onPick, onClose }: {
  /** Where the model goes: the folder's name, or null for the library's top level. */
  folder: string | null;
  /** Makes the model from a starter, or blank (null); resolves with an error to show, or null. */
  onPick(starter: Starter | null): Promise<string | null>;
  onClose(): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(() => ref.current?.showModal(), []);

  const pick = async (s: Starter | null) => {
    if (busy) return;
    setBusy(true);
    const err = await onPick(s);
    setBusy(false);
    if (err) setError(err);
  };

  const card = (key: string, s: Starter | null, name: string, description: string, thumb: ReactNode) => (
    <li key={key}>
      <button className="starter" onClick={() => void pick(s)} disabled={busy}>
        <span className="starter-thumb" aria-hidden="true">{thumb}</span>
        <span className="starter-name">{name}</span>
        <span className="starter-desc">{description}</span>
      </button>
    </li>
  );

  return (
    <dialog ref={ref} className="new-model" aria-labelledby="new-model-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      <header className="new-model-head">
        <h2 id="new-model-title">New model</h2>
        <p className="muted">In {folder ? `“${folder}”` : 'the library'}. A starter is copied with new ids, as Archi makes a model from a template.</p>
      </header>
      <ul className="starters">
        {card('blank', null, 'Blank', 'Archi’s empty model: its folders and one view', <span className="starter-blank"><PlusIcon /></span>)}
        {STARTERS.map((s) => card(s.id, s, s.name, s.description, <CoverSvg cover={s.cover} />))}
      </ul>
      <p className="lib-error" role="alert">{error ?? ''}</p>
      <div className="confirm-actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
      </div>
    </dialog>
  );
}
