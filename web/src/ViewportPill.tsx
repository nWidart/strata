import { Popover } from '@base-ui/react/popover';
import { Toolbar } from '@base-ui/react/toolbar';
import { useReactFlow, useViewport } from '@xyflow/react';
import { useRef, useState } from 'react';
import { action, hintOf, isEnabled, labelOf, type ActionContext } from './actions';
import { ToolButton } from './toolbar';
import { ChevronUpIcon, FitIcon, LayoutIcon, PaperIcon, ZoomInIcon, ZoomOutIcon } from './icons';
import { directed, isLayered, LAYOUT_CHOICES, type LayoutOptions } from './layout';
import { useFinalFocus } from './overlay';
import { useStore } from './store';
import { useWorkspace } from './workspaceState';

/** Zoom, fit, auto-layout and the Paper toggle at the bottom left of the canvas (umlaut's
 *  ViewportPill). */
export function ViewportPill({ context }: { context: ActionContext }) {
  const { zoomIn, zoomOut, zoomTo } = useReactFlow();
  const { zoom } = useViewport();
  const fit = action('view.fit'), paper = action('view.paper');
  const percent = `${Math.round(zoom * 100)}%`;
  const tip = (label: string, id: string) => `${label} (${hintOf(id)})`;
  return (
    <Toolbar.Root className="viewport-pill" aria-label="Zoom">
      <ToolButton aria-label="Zoom out" data-tip={tip('Zoom out', 'view.zoomOut')} onClick={() => zoomOut({ duration: 150 })}><ZoomOutIcon /></ToolButton>
      <ToolButton className="zoom-level" aria-label={`Zoom ${percent}, reset to 100%`} data-tip={tip('Actual size', 'view.actualSize')} onClick={() => zoomTo(1, { duration: 150 })}>
        {percent}
      </ToolButton>
      <ToolButton aria-label="Zoom in" data-tip={tip('Zoom in', 'view.zoomIn')} onClick={() => zoomIn({ duration: 150 })}><ZoomInIcon /></ToolButton>
      <Toolbar.Separator className="pill-sep" />
      <ToolButton aria-label={labelOf(fit, context)} data-tip={tip(labelOf(fit, context), 'view.fit')} onClick={() => fit.run(context)}><FitIcon /></ToolButton>
      <LayoutButton context={context} />
      {context.theme === 'dark' && (
        <ToolButton
          className={context.paper ? 'on' : undefined}
          aria-pressed={context.paper}
          aria-label="Paper"
          data-tip="Paper: show this view light, with its exact colours"
         
          disabled={!isEnabled(paper, context)}
          onClick={() => paper.run(context)}
        >
          <PaperIcon />
          <span className="pill-label">Paper</span>
        </ToolButton>
      )}
    </Toolbar.Root>
  );
}

/** Lays out the selection (two or more objects of one container) or else the view, with the
 *  options the chevron beside it shows (a Base UI Popover). */
function LayoutButton({ context }: { context: ActionContext }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  // After Run, focus stays where the layout leaves it.
  const { closed, finalFocus } = useFinalFocus();
  const selection = action('view.layoutSelection');
  const run = isEnabled(selection, context) ? selection : action('view.layout');
  const label = labelOf(run, context);
  const key = hintOf(run);
  const enabled = isEnabled(run, context);
  return (
    <div className="layout-split" ref={box}>
      <ToolButton aria-label={label} data-tip={key ? `${label} (${key})` : label} disabled={!enabled} onClick={() => run.run(context)}>
        <LayoutIcon />
      </ToolButton>
      <Popover.Root open={open} onOpenChange={(o, e) => { if (!o) closed(e.reason); setOpen(o); }}>
        <Popover.Trigger render={<ToolButton />} className={`layout-more${open ? ' on' : ''}`} aria-label="Layout options" data-tip="Layout options">
          <ChevronUpIcon />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner className="pop-positioner" anchor={box} side="top" align="start" sideOffset={10} alignOffset={-8} collisionPadding={8}>
            <Popover.Popup
              ref={popup}
              className="layout-pop"
              aria-label="Layout options"
              initialFocus={() => popup.current?.querySelector<HTMLElement>('button.on') ?? true}
              finalFocus={finalFocus}
              // Single-key shortcuts and Esc's canvas actions must not fire inside the popover;
              // Base UI closes it on Esc.
              onKeyDown={(e) => e.stopPropagation()}
            >
              <LayoutOptions context={context} label={label} enabled={enabled} onRun={() => { closed('item-press'); setOpen(false); run.run(context); }} />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

const NAMES: Record<string, string> = {
  layered: 'Layered', tree: 'Tree', organic: 'Organic', grid: 'Grid',
  down: '↓', right: '→', up: '↑', left: '←',
  orthogonal: 'Orthogonal', polyline: 'Polyline', straight: 'Straight',
  compact: 'Compact', normal: 'Normal', roomy: 'Roomy',
};
const TIPS: Record<string, string> = {
  layered: 'Objects in layers along the lines, ArchiMate layers in bands',
  tree: 'A tree from each root, for composition and aggregation hierarchies',
  organic: 'Lines of even length, for dense views with no direction',
  grid: 'Rows of objects, for views with few or no lines',
  down: 'Down', right: 'Right', up: 'Up', left: 'Left',
  orthogonal: 'Right angles', polyline: 'Diagonal segments', straight: 'No bendpoints',
};

/** The layout options, kept per model, and the button that lays out with them. */
function LayoutOptions({ context, label, enabled, onRun }: { context: ActionContext; label: string; enabled: boolean; onRun(): void }) {
  const { store } = useWorkspace();
  const options = useStore(store, (s) => s.layout);
  const set = (change: Partial<LayoutOptions>) => store.set({ layout: { ...options, ...change } });
  const layered = isLayered(options);
  const row = <K extends keyof typeof LAYOUT_CHOICES>(key: K, title: string, on: boolean) => (
    <div className="layout-row" aria-disabled={!on}>
      <span className="layout-row-label" id={`layout-${key}`}>{title}</span>
      <div className="segmented" role="group" aria-labelledby={`layout-${key}`}>
        {LAYOUT_CHOICES[key].map((v) => (
          <button
            key={v}
            className={options[key] === v ? 'on' : undefined}
            aria-pressed={options[key] === v}
            aria-label={key === 'direction' ? TIPS[v] : undefined}
            data-tip={TIPS[v]}
            disabled={!on}
            onClick={() => set({ [key]: v })}
          >
            {NAMES[v]}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <>
      {row('algorithm', 'Algorithm', true)}
      {row('direction', 'Direction', directed(options))}
      {row('lines', 'Lines', layered && context.view?.router !== 2)}
      <label className="layout-check" aria-disabled={!layered}>
        <input type="checkbox" checked={options.bands} disabled={!layered} onChange={(e) => set({ bands: e.currentTarget.checked })} />
        Keep ArchiMate layers in bands
      </label>
      {row('spacing', 'Spacing', true)}
      <p className="layout-note">
        {context.view?.router === 2 ? 'This view uses the Manhattan router: Archi draws its lines.'
            : !layered ? 'Lines are made straight with this algorithm.' : 'One undo puts everything back.'}
      </p>
      <button className="btn small primary layout-run" disabled={!enabled} onClick={onRun}>{label}</button>
    </>
  );
}
