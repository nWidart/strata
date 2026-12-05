// Form controls on Base UI (docs/ui-components.md): a select, a number field, a checkbox and
// segmented choices. Each takes our class names, so every select (and every checkbox, …) looks
// the same wherever it sits; Base UI brings the keys, typeahead and positioning.
import { Checkbox } from '@base-ui/react/checkbox';
import { NumberField } from '@base-ui/react/number-field';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { Select as BaseSelect } from '@base-ui/react/select';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { Toolbar } from '@base-ui/react/toolbar';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { Chevron, CheckIcon, MinusIcon } from './icons';

export interface Choice<T> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  /** The accessible name, for a choice whose label is an icon. */
  name?: string;
  /** Tooltip (`data-tip`). */
  tip?: string;
}
/** Choices under a heading, as an `<optgroup>`. */
export interface ChoiceGroup<T> {
  label: string;
  choices: Choice<T>[];
}

const isGroup = <T,>(c: Choice<T> | ChoiceGroup<T>): c is ChoiceGroup<T> => 'choices' in c;

/** A select: a button showing the chosen label, opening a list of choices. */
export function Select<T extends string | number>({ value, choices, onChange, label, className, id, disabled }: {
  value: T;
  choices: (Choice<NoInfer<T>> | ChoiceGroup<NoInfer<T>>)[];
  onChange(value: NoInfer<T>): void;
  /** The accessible name, when no `<label>` names the select. */
  label?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
}) {
  const items = choices.flatMap((c) => (isGroup(c) ? c.choices : [c]));
  const item = (c: Choice<T>) => (
    <BaseSelect.Item key={String(c.value)} value={c.value} disabled={c.disabled} className="ctx-item select-item">
      <span className="ctx-check"><BaseSelect.ItemIndicator><CheckIcon size={12} /></BaseSelect.ItemIndicator></span>
      <BaseSelect.ItemText className="ctx-label">{c.label}</BaseSelect.ItemText>
    </BaseSelect.Item>
  );
  return (
    <BaseSelect.Root items={items} value={value} disabled={disabled} onValueChange={(v) => { if (v !== null && v !== value) onChange(v as T); }}>
      <BaseSelect.Trigger id={id} className={`select${className ? ` ${className}` : ''}`} aria-label={label}>
        <BaseSelect.Value className="select-value" />
        <BaseSelect.Icon className="select-icon"><Chevron open /></BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner className="select-positioner" sideOffset={4} collisionPadding={8}>
          <BaseSelect.Popup className="ctx-menu select-popup">
            <BaseSelect.List className="select-list">
              {choices.map((c) => isGroup(c) ? (
                <BaseSelect.Group key={c.label} className="select-group">
                  <BaseSelect.GroupLabel className="select-group-label">{c.label}</BaseSelect.GroupLabel>
                  {c.choices.map(item)}
                </BaseSelect.Group>
              ) : item(c))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

/** A checkbox and its label. The label holds the box and the text; Base UI keeps its hidden
 *  input outside, so the label names only the box. */
export function Check({ checked, mixed, disabled, onChange, className, tip, children }: {
  checked: boolean;
  mixed?: boolean;
  disabled?: boolean;
  onChange(on: boolean): void;
  /** The label's class. */
  className?: string;
  tip?: string;
  children: ReactNode;
}) {
  return (
    <Checkbox.Root
      className="check"
      checked={checked}
      indeterminate={mixed}
      disabled={disabled}
      onCheckedChange={onChange}
      nativeButton
      render={(box) => (
        <label className={className} data-tip={tip}>
          <button type="button" {...box} />
          {children}
        </label>
      )}
    >
      <Checkbox.Indicator className="check-mark">
        {mixed ? <MinusIcon size={10} /> : <CheckIcon size={10} />}
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}

/** A number committed when the field loses focus or on Enter (not on each arrow key, so a run of
 *  steps is one undo); Esc puts the value back. Out-of-range input is clamped. */
export function NumberInput({ label, value, min, max, step, onCommit, className }: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit(v: number): void;
  className?: string;
}) {
  const [draft, setDraft] = useState<number | null>(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(value);
  }
  const cancelled = useRef(false);
  const commit = () => {
    if (cancelled.current || draft === null) {
      cancelled.current = false;
      setDraft(value);
      return;
    }
    const clamped = Math.min(max, Math.max(min, draft));
    if (clamped !== value) onCommit(clamped);
    else setDraft(value);
  };
  return (
    <NumberField.Root value={draft} onValueChange={setDraft} min={min} max={max} step={step} largeStep={step * 5}>
      <NumberField.Input
        className={className}
        aria-label={label}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            e.preventDefault();
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
      />
    </NumberField.Root>
  );
}

/** One of a few values, as a row of segments (role `radio`). Arrow keys move the choice. */
export function Segmented<T extends string | number>({ value, choices, onChange, className = 'segmented', itemClassName, disabled, ...name }: {
  /** Null when the selection mixes values: no segment is on. */
  value: T | null;
  choices: Choice<NoInfer<T>>[];
  onChange(value: NoInfer<T>): void;
  className?: string;
  itemClassName?: string;
  disabled?: boolean;
} & ({ 'aria-label': string } | { 'aria-labelledby': string })) {
  return (
    <RadioGroup className={className} value={value} disabled={disabled} onValueChange={(v) => { if (v !== value) onChange(v as T); }} {...name}>
      {choices.map((c) => (
        <Radio.Root
          key={String(c.value)}
          value={c.value}
          disabled={c.disabled}
          nativeButton
          render={<button type="button" />}
          className={(s) => [itemClassName, s.checked && 'on'].filter(Boolean).join(' ')}
          aria-label={c.name}
          data-tip={c.tip}
        >
          {c.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

/** Like `Segmented`, but as pressed buttons (`aria-pressed`) for a group of tools, such as the
 *  theme or a layout; pressing the pressed one keeps it. */
export function ToggleChoice<T extends string>({ value, choices, onChange, className = 'segmented', itemClassName, label, inToolbar }: {
  value: T;
  choices: Choice<NoInfer<T>>[];
  onChange(value: NoInfer<T>): void;
  className?: string;
  itemClassName?: string;
  label: string;
  /** Inside a Base UI Toolbar: its arrow keys move through these choices too, one tab stop. */
  inToolbar?: boolean;
}) {
  return (
    <ToggleGroup className={className} aria-label={label} value={[value]} onValueChange={(v) => { if (v[0] && v[0] !== value) onChange(v[0] as T); }}>
      {choices.map((c) => {
        const toggle = (
          <Toggle
            value={c.value}
            disabled={c.disabled}
            className={(s) => [itemClassName, s.pressed && 'on'].filter(Boolean).join(' ')}
            aria-label={c.name}
            data-tip={c.tip}
          >
            {c.label}
          </Toggle>
        );
        return inToolbar ? <Toolbar.Button key={c.value} render={toggle} /> : <Fragment key={c.value}>{toggle}</Fragment>;
      })}
    </ToggleGroup>
  );
}

/** A single on/off button (bold, match case): `aria-pressed`, with `on` while pressed. */
export function PressButton({ pressed, onChange, label, tip = label, children }: { pressed: boolean; onChange(on: boolean): void; label: string; tip?: string; children: ReactNode }) {
  return (
    <Toggle className={(s) => `icon-btn insp-toggle${s.pressed ? ' on' : ''}`} pressed={pressed} onPressedChange={onChange} aria-label={label} data-tip={tip}>
      {children}
    </Toggle>
  );
}
