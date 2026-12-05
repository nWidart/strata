// What dialogs and menus share (docs/ui-components.md): whether one owns the keys, and where
// focus goes when one closes.
import { useRef } from 'react';

/** Whether a modal (Base UI's, or a palette's native `<dialog>`) or a menu is open: the global
 *  shortcuts stay quiet meanwhile. */
export const overlayOpen = () => !!document.querySelector('.modal, dialog[open], [role="menu"]');

/** A menu gives focus back where it was when it closes, but not when an item was chosen: the
 *  item may have focused something else (a rename field). `closed` takes Base UI's reason. */
export function useFinalFocus() {
  const reason = useRef('');
  return {
    closed: (why: string) => { reason.current = why; },
    finalFocus: () => reason.current !== 'item-press',
  };
}
