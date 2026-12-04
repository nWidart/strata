// A text field that edits a value in place: on the canvas over an object, in a tree row, in the
// inspector. It commits once, on Enter (⌘Enter when it spans lines) or when it loses focus.
// Esc gives up when it renames something that existed before (the old name stays), and keeps
// what was typed when it names something just created (`escapeKeeps`): the object exists either
// way, so Esc only leaves the field, as clicking elsewhere does. Committing an unchanged value
// does nothing.
import { useEffect, useRef, type CSSProperties } from 'react';
import { TextArea, TextInput } from './TextInput';

export function InlineEdit({ value, multiline, onCommit, onCancel, className, style, label, selectAll = true, escapeKeeps = false }: {
  value: string;
  multiline?: boolean;
  onCommit(value: string): void;
  onCancel(): void;
  className?: string;
  style?: CSSProperties;
  label: string;
  selectAll?: boolean;
  /** Esc commits what was typed instead of giving up (naming a new object). */
  escapeKeeps?: boolean;
}) {
  const done = useRef(false);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (selectAll) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
  }, [selectAll]);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    const next = ref.current?.value ?? value;
    if (commit && next !== value) onCommit(next);
    else onCancel();
  };
  const props = {
    ref,
    defaultValue: value,
    className,
    style,
    'aria-label': label,
    spellCheck: false,
    onBlur: () => finish(true),
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(escapeKeeps);
      } else if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        finish(true);
      }
    },
  };
  return multiline ? <TextArea {...props} /> : <TextInput {...props} />;
}
