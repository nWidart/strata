// The start screen (no model open): open a model, open the bundled Archisurance sample, drop a
// file anywhere, or reopen a recent file (desktop). The layout follows umlaut's library page.
import { useEffect, useState } from 'react';
import { hintOf } from './actions';
import { coreVersion } from './core';
import { baseName, readFile, type Host } from './host';
import { DropIcon, FileIcon, LogoMark, OpenIcon, SampleIcon, WarningIcon } from './icons';
import { ThemeToggle } from './ThemeToggle';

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

function ErrorPanel({ error }: { error: OpenError }) {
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

export function StartScreen({ host, busy, error, onOpen, onSample, onFile, onNotation }: {
  host: Host;
  busy: boolean;
  error: OpenError | null;
  onOpen(): void;
  onSample(): void;
  onFile(file: Promise<import('./host').OpenedFile | null>): void;
  onNotation(): void;
}) {
  const [recents, setRecents] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    host.recents().then(setRecents, () => setRecents([]));
  }, [host]);

  return (
    <div
      className={`start${dragging ? ' dragging' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) onFile(readFile(file));
      }}
    >
      <header className="start-bar">
        <LogoMark />
        <span className="brand">strata</span>
        <span className="spacer" />
        <ThemeToggle />
      </header>
      <main className="start-main">
        <div className="start-intro">
          <h1>Open an ArchiMate model</h1>
          <p>Browse and edit the views, concepts and relationships of an Archi <span className="mono">.archimate</span> model. Saving changes only what you edited, so Archi and Git see a small, clean diff.</p>
        </div>
        <div className="start-actions">
          <button className="btn primary large" onClick={onOpen} disabled={busy}>
            <OpenIcon />
            Open a model…
            <kbd>{hintOf('file.open')}</kbd>
          </button>
          <button className="btn large" onClick={onSample} disabled={busy}>
            <SampleIcon />
            Open the Archisurance sample
          </button>
        </div>
        {error && <ErrorPanel error={error} />}
        <div className="drop-zone" aria-hidden="true">
          <DropIcon />
          <span>{busy ? 'Opening…' : 'Or drop an .archimate file anywhere in this window'}</span>
        </div>
        {host.kind === 'desktop' && (
          <section className="recents" aria-labelledby="recents-title">
            <h2 id="recents-title" className="section-label">Recent</h2>
            {recents && recents.length > 0 ? (
              <ul>
                {recents.map((p) => (
                  <li key={p}>
                    <button className="recent" onClick={() => onFile(host.request(p))} disabled={busy} title={p}>
                      <FileIcon />
                      <span className="recent-name">{baseName(p)}</span>
                      {/* Cut from the left when long (rtl), the path itself kept left to right: in
                          an rtl run its leading slash would move to the end. */}
                      <span className="recent-path"><bdi dir="ltr">{p.slice(0, p.length - baseName(p).length - 1) || '/'}</bdi></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Models you open appear here.</p>
            )}
          </section>
        )}
      </main>
      <footer className="start-foot">
        <span>ArchiMate 3.2 · Archi 4 and later · core {coreVersion()}</span>
        <span className="spacer" />
        <button className="link-btn" onClick={onNotation}>Notation sheet</button>
        <span><kbd>{hintOf('palette.open')}</kbd> commands</span>
      </footer>
      {dragging && <div className="drop-overlay"><DropIcon size={28} /><span>Drop to open</span></div>}
    </div>
  );
}
