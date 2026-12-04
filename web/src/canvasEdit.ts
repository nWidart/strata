// What diagram node and edge components need from the canvas to edit themselves: tell it when a
// resize starts and ends (their NodeResizer), so it can snap and commit one command; start a
// connection from their knob; and start dragging a connection's bendpoint or end handle.
import { createContext, useContext, type PointerEvent } from 'react';
import type { ConnectionEnd } from './model';

/** A bendpoint handle: `move` sits on bendpoint `index`, `create` in the middle of the segment
 *  where a new bendpoint `index` would go (Archi's move and creation handles). */
export type BendHandle = { kind: 'move' | 'create'; index: number };

export interface CanvasEdit {
  editable: boolean;
  /** Connections show bendpoint handles when selected: not in a view with the Manhattan router,
   *  which routes its connections itself (as in Archi). */
  bendable: boolean;
  resizeStart(id: string): void;
  resizeEnd(id: string): void;
  connectStart(id: string, e: PointerEvent): void;
  bendStart(connection: string, handle: BendHandle, e: PointerEvent): void;
  /** Drag one end of a connection onto another object or connection (Archi's reconnect). */
  endStart(connection: string, end: ConnectionEnd, e: PointerEvent): void;
}

export const CanvasEditContext = createContext<CanvasEdit>({
  editable: false, bendable: false, resizeStart: () => {}, resizeEnd: () => {}, connectStart: () => {}, bendStart: () => {}, endStart: () => {},
});

export const useCanvasEdit = () => useContext(CanvasEditContext);
