// The problems found on open: references to missing ids and ids used twice. Collapsed to a count
// in the toolbar by default; relationship rules join in M4.
import { CloseIcon, WarningIcon } from './icons';
import type { Problem } from './model';

export function ProblemsPanel({ problems, onReveal, onClose }: { problems: Problem[]; onReveal(p: Problem): void; onClose(): void }) {
  return (
    <section className="problems" aria-label="Problems">
      <div className="problems-head">
        <span className="pane-title">Problems</span>
        <span className="insp-count">{problems.length}</span>
        <span className="muted">References and ids, checked when the model opened. Relationship rules arrive with validation.</span>
        <span className="spacer" />
        <button className="icon-btn" aria-label="Hide problems" title="Hide problems" onClick={onClose}><CloseIcon size={14} /></button>
      </div>
      {problems.length === 0 ? (
        <p className="problems-none">No problems: every reference resolves and every id is unique.</p>
      ) : (
        <ul className="problems-list">
          {problems.map((p, i) => (
            <li key={i}>
              <button className="problem" onClick={() => onReveal(p)} disabled={!p.id}>
                <WarningIcon />
                <span className="problem-msg">{p.message}</span>
                <span className="problem-line">line {p.line}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
