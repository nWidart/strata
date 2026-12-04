// What a view's viewpoint allows, looked up in the core's resolved lists (`Metamodel.viewpoints`,
// from Archi's viewpoints.xml in strata-core). The palette, the dock, the element picker and
// the connect gesture offer only the element types a view's viewpoint allows, as Archi's do.
import type { Metamodel, ViewData } from './model';

/** Whether the viewpoint of `view` allows an element type: every type without a viewpoint
 *  (or with one Archi does not know, which Archi treats as none). */
export function allowsElement(mm: Metamodel, view: Pick<ViewData, 'viewpoint'> | null, type: string): boolean {
  const vp = view?.viewpoint ? mm.viewpoints.find((v) => v.id === view.viewpoint) : undefined;
  return !vp || (vp.elements as string[]).includes(type);
}

/** A viewpoint's name; an id Archi does not know is shown as it is. */
export const viewpointName = (mm: Metamodel, id: string) => mm.viewpoints.find((v) => v.id === id)?.name ?? id;
