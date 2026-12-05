// Modal dialogs on Base UI (docs/ui-components.md): focus is trapped and returned, the page
// does not scroll behind, and Esc closes the top one only. Confirmations are alert dialogs, so a
// stray click outside does not answer them. PLAN.md §4: nothing is modal except confirmations,
// the palettes and the few dialogs that gather settings.
import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { useRef, type ReactNode } from 'react';

/** The dialog's name: give each modal one. */
export const ModalTitle = BaseDialog.Title;

/** Whether a modal is open (Base UI's, or a palette's native `<dialog>`): the global shortcuts
 *  stay quiet meanwhile. */
export const modalOpen = () => !!document.querySelector('.modal, dialog[open]');

/** An open modal; its owner closes it by unmounting it. Focus goes to the element marked
 *  `data-autofocus` (a field's text selected), else the first one that takes focus. */
export function Modal({ className, alert, outsidePress = true, onDismiss, children }: {
  className: string;
  /** A confirmation: an alert dialog, which a press outside does not close. */
  alert?: boolean;
  /** Whether a press outside dismisses it (not for alerts). */
  outsidePress?: boolean;
  /** Esc or a press outside; the modal stays open unless the owner closes it. */
  onDismiss(): void;
  children: ReactNode;
}) {
  const Parts = alert ? AlertDialog : BaseDialog;
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Parts.Root open disablePointerDismissal={!outsidePress} onOpenChange={(open) => { if (!open) onDismiss(); }}>
      <Parts.Portal>
        <Parts.Backdrop className="modal-backdrop" />
        <Parts.Popup
          ref={popup}
          className={`modal ${className}`}
          initialFocus={() => {
            const el = popup.current?.querySelector<HTMLElement>('[data-autofocus]');
            if (el instanceof HTMLInputElement) el.select();
            return el ?? true;
          }}
        >
          {children}
        </Parts.Popup>
      </Parts.Portal>
    </Parts.Root>
  );
}

export interface DialogButton<T> {
  label: string;
  value: T;
  kind?: 'primary' | 'danger';
  /** Focused when the dialog opens (Enter takes it). */
  autoFocus?: boolean;
}

/** A confirmation: a question and its answers. */
export function Dialog<T>({ title, children, buttons, cancel, onClose }: {
  title: string;
  children?: ReactNode;
  buttons: DialogButton<T>[];
  /** The value Esc gives. */
  cancel: T;
  onClose(value: T): void;
}) {
  return (
    <Modal className="confirm" alert onDismiss={() => onClose(cancel)}>
      <div className="confirm-body">
        <ModalTitle>{title}</ModalTitle>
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
    </Modal>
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
