// Why a model did not open, as the library shows it: the core's message sorted into what happened
// and what to do about it.
import { WarningIcon } from './icons';

/** Why a file did not open: the core's message (with line and column for malformed XML). */
export interface OpenError {
  file: string | null;
  message: string;
}

/** The core's message, sorted into what happened and what to do about it. */
export function describeOpenError(message: string): { title: string; at?: string; detail: string; advice?: string; warn?: boolean } {
  const where = /line (\d+), column (\d+): (.*)$/s.exec(message);
  if (where) {
    const archive = message.includes('archive’s model.xml') || message.includes("archive's model.xml");
    return {
      title: archive ? 'The model inside this archive is not valid XML' : 'This file is not valid XML',
      at: `Line ${where[1]}, column ${where[2]}`,
      detail: where[3].charAt(0).toUpperCase() + where[3].slice(1),
    };
  }
  if (/older than 4\.0\.0|predates Archi 4/.test(message)) {
    const version = /model version (\S+)/.exec(message)?.[1];
    return {
      title: 'This model was made with an older Archi',
      warn: true,
      detail: `${version ? `It is a version ${version} model` : 'It has no readable version'} (ArchiMate 2.x). strata opens models from Archi 4 and later (ArchiMate 3.x).`,
      advice: 'Open it in Archi 4 or later and save it once, then open it here.',
    };
  }
  if (/archive is damaged|no model\.xml|which Archi does not write/.test(message)) {
    return { title: 'This archive could not be read', detail: message.charAt(0).toUpperCase() + message.slice(1) + '.' };
  }
  if (message.startsWith('not an Archi model')) {
    return { title: 'This is not an Archi model', detail: message.replace(/^not an Archi model: /, '').replace(/^./, (c) => c.toUpperCase()) + '.' };
  }
  return { title: 'The model could not be opened', detail: message };
}

export function ErrorPanel({ error }: { error: OpenError }) {
  const d = describeOpenError(error.message);
  return (
    <div className={`start-error${d.warn ? ' warn' : ''}`} role="alert">
      <WarningIcon size={16} />
      <div>
        <strong>{d.title}</strong>
        {error.file && <span className="start-error-file mono">{error.file}</span>}
        {d.at && <span className="start-error-at mono">{d.at}</span>}
        <p>{d.detail}</p>
        {d.advice && <p>{d.advice}</p>}
        <p className="start-error-safe">The file was not changed.</p>
      </div>
    </div>
  );
}
