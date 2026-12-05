// Relationship matrices (PLAN.md §10). A saved matrix is a property of the model, key
// `strata:matrix`, whose value is its id, name and settings as JSON: Archi keeps it, Git diffs it
// as one line, and it travels with the file. Its tab id is `matrix-<id>`.
import type { OpenModel } from './core';
import type { MatrixAxis, MatrixDirection, MatrixQuery, Metamodel, Property, RelationshipTypeName } from './model';

/** What a matrix tab shows: the core's query, and whether empty rows and columns are hidden. */
export interface MatrixSettings extends MatrixQuery {
  hideEmpty: boolean;
}

const PREFIX = 'matrix-';

/** Whether a tab id is a matrix's (view ids never start with it: Archi's ids are UUIDs or
 *  `id-…`). */
export const isMatrixTab = (id: string) => id.startsWith(PREFIX);

/** A saved matrix's tab id. */
export const matrixTab = (id: string) => `${PREFIX}${id}`;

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

/** The axes in words, a new matrix's name: "Application Component × Application Service". */
export const matrixTitle = (m: MatrixSettings, mm: Metamodel, model: OpenModel) =>
  `${axisLabel(m.rows, mm, model)} × ${axisLabel(m.columns, mm, model)}`;

/** A saved matrix's name as shown. */
export const matrixName = (m: SavedMatrix) => m.name || 'Unnamed matrix';

/** The property key of a saved matrix. */
export const MATRIX_KEY = 'strata:matrix';

/** A matrix saved in the model. */
export interface SavedMatrix extends MatrixSettings {
  id: string;
  name: string;
}

/** A saved matrix and where its property sits among the model's properties. */
export interface MatrixEntry {
  matrix: SavedMatrix;
  index: number;
}

const DIRECTIONS: MatrixDirection[] = ['forward', 'reverse', 'both'];
const isAxis = (a: unknown): a is MatrixAxis =>
  !!a && typeof a === 'object' && Array.isArray((a as MatrixAxis).types) && (a as MatrixAxis).types.every((t) => typeof t === 'string')
  && ((a as MatrixAxis).folder === undefined || typeof (a as MatrixAxis).folder === 'string');

/** A property's matrix; null when the value is not one (edited by hand, say). */
function parseMatrix(value: string): SavedMatrix | null {
  try {
    const m = JSON.parse(value) as Partial<SavedMatrix>;
    if (typeof m?.id !== 'string' || !m.id || !isAxis(m.rows) || !isAxis(m.columns)) return null;
    return {
      id: m.id,
      name: typeof m.name === 'string' ? m.name : '',
      rows: m.rows,
      columns: m.columns,
      relationshipTypes: Array.isArray(m.relationshipTypes) ? m.relationshipTypes.filter((t) => typeof t === 'string') : [],
      direction: DIRECTIONS.includes(m.direction!) ? m.direction! : 'forward',
      hideEmpty: m.hideEmpty === true,
    };
  } catch {
    return null;
  }
}

/** A saved matrix as its property's value: the same keys in the same order every time, so a
 *  change shows as itself in `git diff`. */
export const matrixValue = (m: SavedMatrix) => JSON.stringify({
  id: m.id,
  name: m.name,
  rows: axisValue(m.rows),
  columns: axisValue(m.columns),
  relationshipTypes: m.relationshipTypes,
  direction: m.direction,
  hideEmpty: m.hideEmpty,
});
const axisValue = (a: MatrixAxis): MatrixAxis => (a.folder ? { types: a.types, folder: a.folder } : { types: a.types });

const cache = new WeakMap<readonly Property[], ReadonlyMap<string, MatrixEntry>>();

/** The model's saved matrices by tab id, in the file's order. A property that does not read as a
 *  matrix is left alone, and of two with one id the first counts. */
export function savedMatrices(model: OpenModel): ReadonlyMap<string, MatrixEntry> {
  const properties = model.summary.properties;
  let out = cache.get(properties);
  if (!out) {
    const found = new Map<string, MatrixEntry>();
    properties.forEach((p, index) => {
      const matrix = p.key === MATRIX_KEY ? parseMatrix(p.value) : null;
      const tab = matrix && matrixTab(matrix.id);
      if (tab && !found.has(tab)) found.set(tab, { matrix, index });
    });
    cache.set(properties, (out = found));
  }
  return out;
}

/** An id for a new matrix, unused among the model's. */
export function newMatrixId(model: OpenModel): string {
  const taken = savedMatrices(model);
  let id: string;
  do id = crypto.randomUUID().slice(0, 8);
  while (taken.has(matrixTab(id)));
  return id;
}

/** `name`, or with the lowest " 2", " 3"… that no saved matrix has. */
export function freeMatrixName(model: OpenModel, name: string): string {
  const names = new Set([...savedMatrices(model).values()].map((e) => e.matrix.name));
  let n = 1;
  let out = name;
  while (names.has(out)) out = `${name} ${++n}`;
  return out;
}
