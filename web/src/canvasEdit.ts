// What diagram node components need from the canvas to resize themselves (their NodeResizer):
// tell it when a resize starts and ends, so it can snap and commit one command.
import { createContext, useContext } from 'react';

export interface CanvasEdit {
  editable: boolean;
  resizeStart(id: string): void;
  resizeEnd(id: string): void;
}

export const CanvasEditContext = createContext<CanvasEdit>({ editable: false, resizeStart: () => {}, resizeEnd: () => {} });

export const useCanvasEdit = () => useContext(CanvasEditContext);
