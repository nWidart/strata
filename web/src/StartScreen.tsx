// The start screen (no model open): open a model, open the bundled Archisurance sample, drop a
// file anywhere, or reopen a recent file (desktop). The layout follows umlaut's library page.
import { useEffect, useState } from 'react';
import { hintOf } from './actions';
import { coreVersion } from './core';
import { baseName, readFile, type Host } from './host';
import { DropIcon, FileIcon, LogoMark, OpenIcon, SampleIcon, WarningIcon } from './icons';
import { ThemeToggle } from './ThemeToggle';

export function StartScreen({ host, busy, error, onOpen, onSample, onFile, onNotation }: {
  host: Host;
  busy: boolean;
  error: string | null;
  onOpen(): void;
  onSample(): void;
  onFile(file: Promise<import('./host').OpenedFile>): void;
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
          <p>Browse the views, concepts and relationships of an Archi <span className="mono">.archimate</span> file. The file is only read: nothing is written back.</p>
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
        {error && (
          <div className="start-error" role="alert">
            <WarningIcon size={16} />
            <div>
              <strong>The model could not be opened.</strong>
              <p>{error}</p>
            </div>
          </div>
        )}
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
                    <button className="recent" onClick={() => onFile(host.openPath(p))} disabled={busy} title={p}>
                      <FileIcon />
                      <span className="recent-name">{baseName(p)}</span>
                      <span className="recent-path">{p.slice(0, p.length - baseName(p).length - 1)}</span>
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
