// Short messages at the bottom of the window. Base UI stacks them, announces them politely and
// keeps them while the pointer or focus is on them; F6 moves focus to them.
import { Toast } from '@base-ui/react/toast';

/** Something the toast offers to do ("Show in Finder"). */
export interface ToastAction {
  label: string;
  run(): void;
}

const manager = Toast.createToastManager();

/** Shows a message for a few seconds, longer with an action. The same message again restarts
 *  its timer instead of stacking a copy. */
export function toast(message: string, action?: ToastAction) {
  manager.add({
    id: message,
    description: message,
    timeout: action ? 6000 : 4000,
    actionProps: action && { children: action.label, onClick: action.run },
  });
}

/** Where the toasts show; rendered once, after the page, so CSS can lift it above the canvas's
 *  dock. */
export function Toasts() {
  return (
    <Toast.Provider toastManager={manager} limit={3}>
      <Toast.Viewport className="toasts">
        <ToastList />
      </Toast.Viewport>
    </Toast.Provider>
  );
}

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((t) => (
    <Toast.Root key={t.id} toast={t} className="toast app-toast">
      <Toast.Description className="toast-message" />
      <Toast.Action className="toast-action" />
    </Toast.Root>
  ));
}
