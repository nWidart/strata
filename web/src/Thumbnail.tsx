// A model's cover view in miniature (`Cover`, from the core's overview): boxes in their layer's
// tint and the lines between them, no text. Colours come from the layer tokens, so it follows the
// theme. A model with no view to show draws its elements by layer instead.
import { memo } from 'react';
import type { Cover, Overview } from './model';

export const Thumbnail = memo(function Thumbnail({ overview }: { overview: Overview | null | undefined }) {
  const cover = overview?.cover;
  if (cover) return <CoverSvg cover={cover} />;
  if (overview && overview.layers.length) {
    return (
      <span className="thumb-layers" aria-hidden="true">
        {overview.layers.map((l) => <i key={l.layer} data-k={l.layer} style={{ flexGrow: l.count }} />)}
      </span>
    );
  }
  return <span className="thumb-empty" aria-hidden="true" />;
});

/** A cover alone (a starter's thumbnail). */
export function CoverSvg({ cover }: { cover: Cover }) {
  const [x, y, w, h] = cover.extent;
  const pad = Math.max(w, h) * 0.04 + 8;
  return (
    <svg className="thumb-svg" viewBox={`${x - pad} ${y - pad} ${w + 2 * pad} ${h + 2 * pad}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {/* Connections on top, as Archi draws them. */}
      {cover.boxes.map((b, i) => (
        <rect key={i} className="th-box" data-k={b.k} x={b.r[0]} y={b.r[1]} width={b.r[2]} height={b.r[3]} rx={2} />
      ))}
      {cover.lines.map((l, i) => {
        let d = '';
        for (let j = 0; j < l.length; j += 2) d += `${j ? 'L' : 'M'}${l[j]} ${l[j + 1]}`;
        return <path key={`l${i}`} className="th-line" d={d} />;
      })}
    </svg>
  );
}
