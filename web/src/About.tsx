// About strata: the version, what it reads and writes, the licence, the trademark notice and the
// third-party notices (elkjs and the packs' icons; THIRD-PARTY-NOTICES.md).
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
        <details className="about-notices">
          <summary>Third-party notices</summary>
          <p>Auto-layout uses elkjs 0.12.2 (the Eclipse Layout Kernel), unmodified, under the Eclipse Public License 2.0
            (eclipse.org/legal/epl-2.0). Its source code is at github.com/kieler/elkjs.</p>
          <p>The specialization packs’ icons are not covered by strata’s MIT licence (see presets/packs/README.md).</p>
          <p>Microsoft Azure icons © Microsoft Corporation. Azure is a trademark of the Microsoft group of companies. Used
            under Microsoft’s terms for architecture diagrams.</p>
          <p>Amazon Web Services, AWS and the related icons are trademarks of Amazon.com, Inc. or its affiliates. Used under
            AWS’s terms for architecture diagrams.</p>
          <p>Kubernetes icons from the Kubernetes Icons Set by The Kubernetes Authors
            (github.com/kubernetes/community/tree/master/icons), licensed under CC BY 4.0
            (creativecommons.org/licenses/by/4.0). Resized and converted to PNG. Kubernetes is a registered trademark of
            The Linux Foundation.</p>
        </details>
      </div>
      <div className="confirm-actions">
        <button className="btn primary" onClick={onClose} autoFocus>Done</button>
      </div>
    </dialog>
  );
}
