import type { ComponentProps, KeyboardEvent } from 'react';

// Every text field in the app holds search text, never credentials, so tell
// password managers to leave them alone. Without this, 1Password puts its
// autofill button on every field. Use these instead of a bare <input> or
// <textarea> for any field the user types text into.

export function TextInput(props: ComponentProps<'input'>) {
  return <input data-1p-ignore {...props} />;
}

/** Esc in a field that commits on blur: puts `value` back and leaves the field. */
export function revert(e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>, value: string) {
  e.preventDefault();
  e.currentTarget.value = value;
  e.currentTarget.blur();
}

export function TextArea(props: ComponentProps<'textarea'>) {
  return <textarea data-1p-ignore {...props} />;
}
