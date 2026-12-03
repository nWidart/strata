// What diagram node components need from the canvas to resize themselves (their NodeResizer):
// tell it when a resize starts and ends, so it can snap and commit one command; and to start a
// connection from their knob.
import { createContext, useContext, type PointerEvent } from 'react';

export interface CanvasEdit {
  editable: boolean;
  resizeStart(id: string): void;
  resizeEnd(id: string): void;
  connectStart(id: string, e: PointerEvent): void;
}

export const CanvasEditContext = createContext<CanvasEdit>({ editable: false, resizeStart: () => {}, resizeEnd: () => {}, connectStart: () => {} });

export const useCanvasEdit = () => useContext(CanvasEditContext);
