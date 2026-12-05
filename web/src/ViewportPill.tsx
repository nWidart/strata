import { useReactFlow, useViewport } from '@xyflow/react';
import { action, hintOf, isEnabled, labelOf, type ActionContext } from './actions';
import { FitIcon, PaperIcon, ZoomInIcon, ZoomOutIcon } from './icons';

/** Zoom, fit and the Paper toggle at the bottom left of the canvas (umlaut's ViewportPill). */
export function ViewportPill({ context }: { context: ActionContext }) {
  const { zoomIn, zoomOut, zoomTo } = useReactFlow();
  const { zoom } = useViewport();
  const fit = action('view.fit'), paper = action('view.paper');
  const percent = `${Math.round(zoom * 100)}%`;
  const tip = (label: string, id: string) => `${label} (${hintOf(id)})`;
  return (
    <div className="viewport-pill" role="toolbar" aria-label="Zoom">
      <button aria-label="Zoom out" data-tip={tip('Zoom out', 'view.zoomOut')} onClick={() => zoomOut({ duration: 150 })}><ZoomOutIcon /></button>
      <button className="zoom-level" aria-label={`Zoom ${percent}, reset to 100%`} data-tip={tip('Actual size', 'view.actualSize')} onClick={() => zoomTo(1, { duration: 150 })}>
        {percent}
      </button>
      <button aria-label="Zoom in" data-tip={tip('Zoom in', 'view.zoomIn')} onClick={() => zoomIn({ duration: 150 })}><ZoomInIcon /></button>
      <span className="pill-sep" />
      <button aria-label={labelOf(fit, context)} data-tip={tip(labelOf(fit, context), 'view.fit')} onClick={() => fit.run(context)}><FitIcon /></button>
      {context.theme === 'dark' && (
        <button
          className={context.paper ? 'on' : undefined}
          aria-pressed={context.paper}
          aria-label="Paper"
          data-tip="Paper: show this view light, with its exact colours"
          disabled={!isEnabled(paper, context)}
          onClick={() => paper.run(context)}
        >
          <PaperIcon />
          <span className="pill-label">Paper</span>
        </button>
      )}
    </div>
  );
}
