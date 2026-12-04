// Modal confirmations: the only modal UI besides the palettes (POC-PLAN.md §4, "nothing modal
// except destructive confirmations"). A native <dialog>, so focus is trapped and Esc cancels;
// the global shortcuts stay quiet while one is open.
import { useEffect, useRef, type ReactNode } from 'react';

export interface DialogButton<T> {
  label: string;
  value: T;
  kind?: 'primary' | 'danger';
  /** Focused when the dialog opens (Enter takes it). */
  autoFocus?: boolean;
}

export function Dialog<T>({ title, children, buttons, cancel, onClose }: {
  title: string;
  children?: ReactNode;
  buttons: DialogButton<T>[];
  /** The value Esc and the backdrop give. */
  cancel: T;
  onClose(value: T): void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    d?.querySelector<HTMLButtonElement>('[data-autofocus]')?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      className="confirm"
      aria-labelledby="confirm-title"
      onCancel={(e) => { e.preventDefault(); onClose(cancel); }}
      onClick={(e) => { if (e.target === ref.current) onClose(cancel); }}
    >
      <div className="confirm-body">
        <h2 id="confirm-title">{title}</h2>
        {children}
      </div>
      <div className="confirm-actions">
        {buttons.map((b) => (
          <button
            key={b.label}
            className={`btn${b.kind ? ` ${b.kind}` : ''}`}
            data-autofocus={b.autoFocus ? '' : undefined}
            onClick={() => onClose(b.value)}
          >
            {b.label}
          </button>
        ))}
      </div>
    </dialog>
  );
}

/** The open file changed on disk (another program wrote it): reload it? Enter takes the safe
 *  answer: Reload when nothing is unsaved, Keep My Changes when reloading would lose some. */
export function ChangedOnDiskDialog({ name, dirty, onClose }: { name: string; dirty: boolean; onClose(reload: boolean): void }) {
  return (
    <Dialog<boolean>
      title={`“${name}” changed on disk`}
      cancel={false}
      onClose={onClose}
      buttons={dirty
        ? [
          { label: 'Reload', value: true, kind: 'danger' },
          { label: 'Keep My Changes', value: false, kind: 'primary', autoFocus: true },
        ]
        : [
          { label: 'Keep Current', value: false },
          { label: 'Reload', value: true, kind: 'primary', autoFocus: true },
        ]}
    >
      <p>{dirty
        ? 'Another program changed the file. Reloading it loses your unsaved changes; keeping them, your next save replaces the other program’s.'
        : 'Another program changed the file. Reload it to see the changes.'}</p>
    </Dialog>
  );
}

export type UnsavedChoice = 'save' | 'discard' | 'cancel';

/** "Save changes to …?" before the model is closed, replaced or reloaded. */
export function UnsavedDialog({ name, onClose }: { name: string; onClose(choice: UnsavedChoice): void }) {
  return (
    <Dialog<UnsavedChoice>
      title={`Save changes to “${name}”?`}
      cancel="cancel"
      onClose={onClose}
      buttons={[
        { label: 'Don’t Save', value: 'discard' },
        { label: 'Cancel', value: 'cancel' },
        { label: 'Save', value: 'save', kind: 'primary', autoFocus: true },
      ]}
    >
      <p>Your changes are lost if you don’t save them.</p>
    </Dialog>
  );
}
