import { Toolbar } from '@base-ui/react/toolbar';

/** A toolbar button that stays natively disabled, so the arrow keys skip it and the `:disabled`
 *  styles apply. */
export function ToolButton(props: Toolbar.Button.Props) {
  return <Toolbar.Button focusableWhenDisabled={false} {...props} />;
}
