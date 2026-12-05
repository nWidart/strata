// The problems panel: what the validator found (crates/strata-core/src/validate.rs), errors
// first. A click jumps to the object, connection, concept or view. Collapsed to a count in the
// toolbar by default; kept current as the model changes. A problem the core can repair offers
// it as a button (`Problem.fix`).
import { CheckCircleIcon, CloseIcon, ErrorIcon, InfoIcon, WarningIcon } from './icons';
import type { Problem, Report, Severity } from './model';

const ICONS: Record<Severity, typeof ErrorIcon> = { error: ErrorIcon, warning: WarningIcon, info: InfoIcon };
const NAMES: Record<Severity, string> = { error: 'Error', warning: 'Warning', info: 'Note' };

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function ProblemsPanel({ report, onReveal, onFix, onClose }: { report: Report; onReveal(p: Problem): void; onFix(p: Problem): void; onClose(): void }) {
  const { problems } = report;
  const summary = [
    report.errors && count(report.errors, 'error'),
    report.warnings && count(report.warnings, 'warning'),
    report.infos && count(report.infos, 'note'),
  ].filter(Boolean).join(' · ');
  return (
    <section className="problems" aria-label="Problems">
      <div className="problems-head">
        <span className="pane-title">Problems</span>
        {problems.length > 0 && <span className="muted">{summary}</span>}
        <span className="spacer" />
        <span className="muted">{count(report.relationships, 'relationship')} checked against ArchiMate 3.2</span>
        <button className="icon-btn" aria-label="Hide problems" data-tip="Hide problems" onClick={onClose}><CloseIcon size={14} /></button>
      </div>
      {problems.length === 0 ? (
        <p className="problems-none">
          <CheckCircleIcon />
          No problems. {count(report.relationships, 'relationship')} checked against ArchiMate 3.2.
        </p>
      ) : (
        <ul className="problems-list">
          {problems.map((p, i) => {
            const Icon = ICONS[p.severity];
            return (
              <li key={i} className="problem-row">
                <button className={`problem ${p.severity}`} onClick={() => onReveal(p)} disabled={!p.id} data-kind={p.kind}>
                  <Icon />
                  <span className="sr-only">{NAMES[p.severity]}: </span>
                  <span className="problem-msg">{p.message}</span>
                  <span className="problem-line">line {p.line}</span>
                </button>
                {p.fix && <button className="btn small problem-fix" onClick={() => onFix(p)}>{p.fix.label}</button>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
