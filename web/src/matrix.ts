// Relationship matrix tabs (PLAN.md §10). A matrix is not stored in the model file: its settings
// live in the workspace store, by tab id, and the open matrices of a model are kept in
// localStorage by the model's id, so reopening the model brings them back.
import type { OpenModel } from './core';
import type { Store } from './store';
import type { MatrixAxis, MatrixQuery, Metamodel, RelationshipTypeName } from './model';
import type { WorkspaceState } from './workspaceState';

/** What a matrix tab shows: the core's query, and whether empty rows and columns are hidden. */
export interface MatrixSettings extends MatrixQuery {
  hideEmpty: boolean;
}

const PREFIX = 'matrix-';

/** Whether a tab id is a matrix's (view ids never start with it: Archi's ids are UUIDs or
 *  `id-…`). */
export const isMatrixTab = (id: string) => id.startsWith(PREFIX);

/** A tab id for a new matrix, unused among `taken`. */
export function newMatrixId(taken: Iterable<string>): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`${PREFIX}${n}`)) n++;
  return `${PREFIX}${n}`;
}

/** A new matrix: which application components realize or serve which application services. */
export const defaultMatrix = (): MatrixSettings => ({
  rows: { types: ['ApplicationComponent'] },
  columns: { types: ['ApplicationService'] },
  relationshipTypes: [],
  direction: 'forward',
  hideEmpty: false,
});

/** A relationship type's label ("Serving"). */
export const relationshipLabel = (mm: Metamodel, type: RelationshipTypeName) => mm.relationships.find((r) => r.name === type)?.label ?? type;

/** A list of types in words: its one type's label, "3 types", or `all` when empty. */
export const countLabel = <T,>(types: T[], label: (t: T) => string, all: string) =>
  types.length === 1 ? label(types[0]) : types.length ? `${types.length} types` : all;

/** A folder's name; undefined when `id` is not a folder. */
export const folderName = (model: OpenModel, id: string) => model.folderChildren(model.locate(id)?.at(-1) ?? null)?.find((i) => i.id === id)?.name;

/** An axis in words: its one type, "3 types" or "All elements", and its folder's name. */
export function axisLabel(axis: MatrixAxis, mm: Metamodel, model: OpenModel): string {
  const types = countLabel(axis.types, (t) => mm.elements.find((e) => e.name === t)?.label ?? t, 'All elements');
  const folder = axis.folder ? folderName(model, axis.folder) : undefined;
  return folder ? `${types} in ${folder}` : types;
}

/** The tab's name: "Application Component × Application Service". */
export const matrixTitle = (m: MatrixSettings, mm: Metamodel, model: OpenModel) =>
  `${axisLabel(m.rows, mm, model)} × ${axisLabel(m.columns, mm, model)}`;

const storageKey = (modelId: string) => `strata.matrices.${modelId}`;

/** The matrices left open on this model, in tab order. */
export function loadMatrices(modelId: string): [string, MatrixSettings][] {
  if (!modelId) return [];
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(modelId)) ?? '[]') as [string, MatrixSettings][];
    return Array.isArray(saved) ? saved.filter(([id, m]) => isMatrixTab(id) && m?.rows && m.columns) : [];
  } catch {
    return [];
  }
}

/** Keeps the open matrices of this model; none open forgets the model. */
function saveMatrices(modelId: string, open: [string, MatrixSettings][]) {
  if (!modelId) return;
  try {
    if (open.length) localStorage.setItem(storageKey(modelId), JSON.stringify(open));
    else localStorage.removeItem(storageKey(modelId));
  } catch {
    // Storage full or blocked: the matrices are not kept, nothing else is lost.
  }
}

/** Keeps a workspace's open matrices for the next time its model opens; returns the unsubscribe. */
export function keepOpenMatrices(store: Store<WorkspaceState>, modelId: string): () => void {
  let last: Pick<WorkspaceState, 'tabs' | 'matrices'> | null = null;
  return store.subscribe(() => {
    const { tabs, matrices } = store.get();
    if (last?.tabs === tabs && last.matrices === matrices) return;
    last = { tabs, matrices };
    saveMatrices(modelId, tabs.filter(isMatrixTab).map((id) => [id, matrices.get(id)!]));
  });
}
