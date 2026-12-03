// About strata: the version, what it reads and writes, the licence and the trademark notice.
import { useEffect, useRef } from 'react';
import { coreVersion } from './core';
import { LogoMark } from './icons';

export function About({ desktop, onClose }: { desktop: boolean; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="confirm about"
      aria-labelledby="about-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="about-body">
        <LogoMark size={48} />
        <h2 id="about-title">strata</h2>
        <p className="about-version">Version {coreVersion()} · {desktop ? 'desktop' : 'browser'}</p>
        <p>ArchiMate 3.2 modelling for Archi files. Opens and saves <span className="mono">.archimate</span> models from
          Archi 4 and later, plain or with images, changing only what you edit.</p>
        <p className="about-fine">
          MIT licence · github.com/nWidart/strata
          <br />
          ArchiMate is a registered trademark of The Open Group. strata is compatible with ArchiMate 3.2 and Archi
          files, and is not certified by The Open Group.
        </p>
      </div>
      <div className="confirm-actions">
        <button className="btn primary" onClick={onClose} autoFocus>Done</button>
      </div>
    </dialog>
  );
}
