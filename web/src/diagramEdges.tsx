// Connections on the canvas: one edge type drawing the line the core routed (Archi's anchors and
// bendpoints), with the notation's line style and end markers from relationships.tsx. A selected
// connection shows Archi's handles: a square on each end, to drag that end onto another object or
// connection (reconnect); a solid circle on each bendpoint, to move it (or drag it onto the line
// through its neighbours to remove it); and a hollow one in the middle of each segment, to drag
// out a new bendpoint there.
import { memo, type CSSProperties } from 'react';
import { BaseEdge, useStore, type EdgeProps } from '@xyflow/react';
import { useCanvasEdit, type BendHandle } from './canvasEdit';
import type { Point } from './model';
import type { Head } from './relationships';
import { parseFont } from './diagramNodes';
import { midpoint, type ConnectionEdge } from './viewGraph';

const marker = (h: Head, suffix: string) => (h === 'none' ? undefined : `url(#am-${h}${suffix})`);

const polyline = (points: Point[]) => points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');

/** Where Archi puts a connection's label: the middle of its points (ConnectionLocator.MIDDLE),
 *  or near the source or target end (ConnectionEndpointLocator). */
function labelAt(points: Point[], position: number): Point {
  if (position !== 0 && position !== 2) return midpoint(points);
  const [p, q] = position === 0 ? [points[0], points[1]] : [points[points.length - 1], points[points.length - 2]];
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
  const along = Math.min(24, len / 2);
  return { x: p.x + ux * along - uy * 10, y: p.y + uy * along + ux * 10 };
}

/** A selected connection's handles: its ends, and its bendpoints where they are edited. They stay
 *  the same size on screen whatever the zoom. */
function ConnectionHandles({ id, points }: { id: string; points: Point[] }) {
  const edit = useCanvasEdit();
  const zoom = useStore((s) => s.transform[2]);
  if (!edit.editable) return null;
  const handles: (BendHandle & Point)[] = [];
  if (edit.bendable) {
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i], b = points[i + 1];
      handles.push({ kind: 'create', index: i, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      if (i + 2 < points.length) handles.push({ kind: 'move', index: i, x: b.x, y: b.y });
    }
  }
  const size = 7 / zoom;
  const ends = [['source', points[0]], ['target', points[points.length - 1]]] as const;
  return (
    <g className="connection-handles">
      {ends.map(([end, p]) => (
        <rect
          key={end}
          className="end-handle nodrag nopan"
          data-end={end}
          x={p.x - size / 2}
          y={p.y - size / 2}
          width={size}
          height={size}
          strokeWidth={1.25 / zoom}
          onPointerDown={(e) => edit.endStart(id, end, e)}
        />
      ))}
      {handles.map((h) => (
        <circle
          key={`${h.kind}:${h.index}`}
          className={`bend-handle ${h.kind} nodrag nopan`}
          data-bend={`${h.kind}:${h.index}`}
          cx={h.x}
          cy={h.y}
          r={4 / zoom}
          strokeWidth={1.25 / zoom}
          onPointerDown={(e) => edit.bendStart(id, h, e)}
        />
      ))}
    </g>
  );
}

export const ConnectionEdgeView = memo(function ConnectionEdgeView({ id, data, selected }: EdgeProps<ConnectionEdge>) {
  if (!data || data.conn.points.length < 2) return null;
  const { conn, notation, label } = data;
  const suffix = selected ? '-accent' : '';
  const width = Math.min(Math.max(conn.style.lineWidth ?? 1, 1), 3);
  const style: CSSProperties & Record<string, string | number | undefined> = {
    strokeDasharray: notation.dash,
    strokeWidth: (notation.line === 'dotted' ? 1.7 : 1.25) * width + (selected ? 0.75 : 0),
  };
  if (conn.style.lineColor) style['--line'] = conn.style.lineColor;
  const at = label ? labelAt(conn.points, conn.style.textPosition ?? 1) : null;
  const font = parseFont(conn.style.font);
  return (
    <>
      <BaseEdge
        id={id}
        path={polyline(conn.points)}
        markerStart={marker(notation.source, suffix)}
        markerEnd={marker(notation.target, suffix)}
        interactionWidth={12}
        className={`am-edge ${notation.line}${conn.style.lineColor ? ' explicit-line' : ''}`}
        style={style}
      />
      {at && (
        <text
          className={`am-edge-label${conn.style.fontColor ? ' explicit-font' : ''}`}
          x={at.x}
          y={at.y}
          textAnchor="middle"
          dominantBaseline="central"
          style={{
            ...(conn.style.fontColor ? { '--font': conn.style.fontColor } : {}),
            fontSize: font?.size,
            fontWeight: font?.bold ? 650 : undefined,
            fontStyle: font?.italic ? 'italic' : undefined,
          } as CSSProperties}
        >
          {label}
        </text>
      )}
      {selected && <ConnectionHandles id={id} points={conn.points} />}
    </>
  );
});

export const edgeTypes = { connection: ConnectionEdgeView };
