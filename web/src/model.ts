// The JSON contract with the Rust core (crates/strata-core/src/{metamodel,model,profiles}.rs), mirrored by
// hand.
// Change both sides together.

export type Layer = 'strategy' | 'business' | 'application' | 'technology' | 'physical' | 'motivation' | 'implementation' | 'other';

export type Aspect = 'activeStructure' | 'behavior' | 'passiveStructure' | 'motivation' | 'composite' | 'connector';

export type FolderType = 'strategy' | 'business' | 'application' | 'technology' | 'motivation' | 'implementation_migration' | 'other' | 'relations';

export type ElementTypeName =
  | 'Resource' | 'Capability' | 'ValueStream' | 'CourseOfAction'
  | 'BusinessActor' | 'BusinessRole' | 'BusinessCollaboration' | 'BusinessInterface' | 'BusinessProcess'
  | 'BusinessFunction' | 'BusinessInteraction' | 'BusinessEvent' | 'BusinessService' | 'BusinessObject'
  | 'Contract' | 'Representation' | 'Product'
  | 'ApplicationComponent' | 'ApplicationCollaboration' | 'ApplicationInterface' | 'ApplicationFunction'
  | 'ApplicationInteraction' | 'ApplicationProcess' | 'ApplicationEvent' | 'ApplicationService' | 'DataObject'
  | 'Node' | 'Device' | 'SystemSoftware' | 'TechnologyCollaboration' | 'TechnologyInterface' | 'Path'
  | 'CommunicationNetwork' | 'TechnologyFunction' | 'TechnologyProcess' | 'TechnologyInteraction'
  | 'TechnologyEvent' | 'TechnologyService' | 'Artifact'
  | 'Equipment' | 'Facility' | 'DistributionNetwork' | 'Material'
  | 'Stakeholder' | 'Driver' | 'Assessment' | 'Goal' | 'Outcome' | 'Principle' | 'Requirement' | 'Constraint'
  | 'Meaning' | 'Value'
  | 'WorkPackage' | 'Deliverable' | 'ImplementationEvent' | 'Plateau' | 'Gap'
  | 'Location' | 'Grouping' | 'Junction';

export type RelationshipTypeName =
  | 'CompositionRelationship' | 'AggregationRelationship' | 'AssignmentRelationship' | 'RealizationRelationship'
  | 'ServingRelationship' | 'AccessRelationship' | 'InfluenceRelationship' | 'TriggeringRelationship'
  | 'FlowRelationship' | 'SpecializationRelationship' | 'AssociationRelationship';

export interface ElementType {
  /** The `xsi:type` without its `archimate:` prefix. */
  name: ElementTypeName;
  label: string;
  layer: Layer;
  aspect: Aspect;
  folder: FolderType;
  /** Has an alternate figure besides the box (a diagram object's `figure` 1): all but Junction. */
  alternateFigure: boolean;
  /** Its box can hold other objects (every element but Junction). */
  container: boolean;
}

export interface RelationshipType {
  name: RelationshipTypeName;
  label: string;
}

export interface Metamodel {
  layers: { id: Layer; label: string }[];
  elements: ElementType[];
  relationships: RelationshipType[];
  /** Archi's viewpoints sorted by name ("None" is not listed), each with the types it allows
   *  (`ViewpointInfo` in crates/strata-core/src/viewpoints.rs). */
  viewpoints: Viewpoint[];
}

/** A viewpoint: the concept types a view with it may show and the app offers to create. */
export interface Viewpoint {
  /** The view's `viewpoint` attribute (`layered`). */
  id: string;
  name: string;
  elements: ElementTypeName[];
  relationships: RelationshipTypeName[];
}

/** Counts from the model index (`Stats` in crates/strata-core/src/model.rs). */
export interface ModelStats {
  folders: number;
  elements: number;
  relationships: number;
  /** ArchiMate views; sketch and canvas views are counted apart. */
  views: number;
  sketchViews: number;
  canvasViews: number;
  /** Boxes showing an element; groups, notes and view references are counted apart. */
  diagramObjects: number;
  groups: number;
  notes: number;
  viewReferences: number;
  /** Sketch and canvas objects, and unknown diagram children. */
  otherObjects: number;
  connections: number;
  bendpoints: number;
  properties: number;
  documentation: number;
  profiles: number;
  /** Elements with an unknown `xsi:type`, kept as they are. */
  unknown: number;
  /** References whose id matches nothing. */
  dangling: number;
  duplicateIds: number;
}

/** What `Session.summary()` returns after opening a model. */
export interface ModelSummary {
  /** The model's id: the item its properties belong to. */
  id: string;
  name: string;
  /** The file's `version` attribute, at least 4.0.0. */
  version: string;
  stats: ModelStats;
  /** The model's own properties (the library's status, owner and tags among them). */
  properties: Property[];
}

/** What the library shows of a model's file (`overview(bytes)`, crates/strata-core/src/overview.rs). */
export interface Overview {
  name: string;
  /** The model's purpose. */
  purpose: string;
  /** The model's own properties, in file order. */
  properties: Property[];
  elements: number;
  relationships: number;
  /** Elements per layer, layers without elements left out. */
  layers: { layer: Layer; count: number }[];
  /** Every view, in the model tree's order. */
  views: { id: string; name: string }[];
  /** Every element with a name, in file order (for search across the library). */
  namedElements: { id: string; name: string; type: string }[];
  /** The first of those views that draws something. */
  cover: Cover | null;
  /** The file is Archi's archive format (a ZIP with images), not plain XML. */
  archive: boolean;
}

/** A view reduced to boxes and lines, in view coordinates. */
export interface Cover {
  view: string;
  /** `[x, y, width, height]` of everything drawn. */
  extent: [number, number, number, number];
  /** `r`: `[x, y, width, height]`; `k`: the element's layer, or `group`, `note`, `other`. */
  boxes: { r: [number, number, number, number]; k: Layer | 'group' | 'note' }[];
  /** Each line's points, flattened: `[x0, y0, x1, y1, …]`. */
  lines: number[][];
}

// ---- Queries (crates/strata-core/src/{query,view,geometry}.rs) ----

export type ItemKind = 'folder' | 'element' | 'relationship' | 'view' | 'other';
export type ViewKind = 'archimate' | 'sketch' | 'canvas';
export type ObjectKind = 'element' | 'group' | 'note' | 'reference' | 'other';

/** One row of the model tree (`Session.folderChildren`). */
export interface TreeItem {
  id: string;
  kind: ItemKind;
  name: string;
  /** Element or relationship type, a top-level folder's `type` (`business`, `diagrams`), or the view type. */
  type?: string;
  /** Folders: concepts and views anywhere below. */
  count: number;
  /** Folders: anything directly inside. */
  hasChildren: boolean;
  /** Concepts: shown in at least one view. */
  used: boolean;
  /** Relationships: names of their ends. */
  source?: string;
  target?: string;
  /** Concepts: the id of their (first) specialization (`ProfileData.id`). */
  specialization?: string;
}

export interface Property {
  key: string;
  value: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Appearance attributes as stored in the file; absent means Archi's default. */
export interface Style {
  fillColor?: string;
  /** Fill opacity 0–255. */
  alpha?: number;
  lineColor?: string;
  lineWidth?: number;
  fontColor?: string;
  /** SWT FontData: `1|Arial|8.0|1|…` (version, name, points, style bits: 1 bold, 2 italic). */
  font?: string;
  /** 1 left, 2 centre (default), 4 right. */
  textAlignment?: number;
  /** Objects: 0 top (default), 1 centre, 2 bottom. Connections: 0 source, 1 middle (default), 2 target. */
  textPosition?: number;
  /** The `lineAlpha` feature: line opacity 0–255 (default 255). */
  lineAlpha?: number;
  /** The `deriveElementLineColor` feature: the line is a darker shade of the fill and
   *  `lineColor` is not drawn (default true). */
  deriveLineColor?: boolean;
  /** The `gradient` feature: -1 none (default), 0 top, 1 left, 2 right, 3 bottom. */
  gradient?: number;
  /** Groups and notes: 0 tabbed / dog-ear (default), 1 rectangle, 2 none. */
  borderType?: number;
}

/** One appearance setting; `null` is Archi's "Default", which removes it from the file.
 *  Colours are `#rrggbb`. Connections take line colour and width, font, font colour, text
 *  alignment and position; junctions fill and line only; images opacity and line width. */
export type StyleEdit =
  | { key: 'fillColor'; value: string | null }
  | { key: 'alpha'; value: number | null }
  | { key: 'lineColor'; value: string | null }
  | { key: 'lineAlpha'; value: number | null }
  /** 1–3. */
  | { key: 'lineWidth'; value: number | null }
  | { key: 'deriveLineColor'; value: boolean | null }
  /** SWT FontData: `1|Arial|9.0|1|`. */
  | { key: 'font'; value: string | null }
  | { key: 'fontColor'; value: string | null }
  | { key: 'textAlignment'; value: number | null }
  | { key: 'textPosition'; value: number | null }
  | { key: 'gradient'; value: number | null };

export interface ViewNode {
  id: string;
  /** The enclosing object; null at the top of the view. */
  parent: string | null;
  kind: ObjectKind;
  /** The element shown. */
  concept?: string;
  /** The element's type, or an unsupported object's `xsi:type`. */
  type?: string;
  /** Element name, group name, note text or referenced view name. */
  name: string;
  /** Relative to the parent, default sizes resolved. */
  bounds: Rect;
  absolute: Rect;
  /** Width or height was -1 (Archi's default size). */
  defaultSize: boolean;
  style: Style;
  /** The figure `type` attribute: 0 box with icon, 1 Archi's alternate figure. */
  figure: number;
  junction?: 'and' | 'or';
  /** View references: the view they open. */
  viewRef?: string;
  /** Groups: their documentation. */
  documentation?: string;
  /** The image it draws (an archive entry, for `OpenModel.imageUrl`), chosen in the core as
   *  Archi chooses it: an element's specialization's image, or its own with the `imageSource`
   *  feature; the own image of groups, notes, view references and images. */
  image?: string;
  /** Where `image` goes: 0–8 top-left to bottom-right row by row, 9 fills the figure (cover
   *  fit); Archi's default 2 (top right) resolved. Set when `image` is. */
  imagePosition?: number;
  /** The `iconVisible` feature when set: 1 the type's icon shows even with an image, 2 never.
   *  Absent: it shows only when no image is drawn. */
  iconVisible?: number;
  depth: number;
  /** Other objects may be dropped in it: a group, or an element's box (not a junction's). */
  holdsOthers: boolean;
  /** The view's viewpoint does not allow the element shown: drawn ghosted, as Archi does. */
  ghost?: boolean;
  /** Its `labelExpression` feature (Archi's Label tab), when set. */
  labelExpression?: string;
  /** The label drawn instead of `name`, rendered from `labelExpression`; absent when there is
   *  no expression or strata does not render it (the name is drawn then). */
  label?: string;
}

/** A specialization (Archi's profile; `Session.profiles()`, `ProfileData` in
 *  crates/strata-core/src/profiles.rs). */
export interface ProfileData {
  id: string;
  name: string;
  /** The concept type it narrows (`Node`, `FlowRelationship`). */
  conceptType: string;
  /** Its image, an archive entry (for `OpenModel.imageUrl`). */
  image?: string;
  /** Concepts that have it. */
  uses: number;
}

/** An image in an archive model (`Session.images()`). */
export interface ArchiveImage {
  /** The entry name models refer to (`images/_Mpy0QJbjEeOMRJdWZYcr1g.png`). */
  path: string;
  /** Bytes, uncompressed. */
  size: number;
}

export interface Bendpoint {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export interface ViewConnection {
  id: string;
  /** A node id, or a connection id when `sourceIsConnection`. */
  source: string;
  target: string;
  sourceIsConnection: boolean;
  targetIsConnection: boolean;
  relationship?: string;
  /** Relationship type, or `Connection` for a plain line. */
  type: RelationshipTypeName | 'Connection';
  name: string;
  bendpoints: Bendpoint[];
  /** Routed as Archi routes it, absolute: source anchor, bendpoints, target anchor. */
  points: Point[];
  style: Style;
  /** Plain connections: line and arrow flags (IDiagramModelConnection). */
  figure: number;
  accessType?: number;
  strength?: string;
  directed?: boolean;
  /** Nested directly in its other end: Archi hides it by default. */
  hidden: boolean;
  /** The view's viewpoint does not allow the relationship or either end: drawn ghosted. */
  ghost?: boolean;
  labelExpression?: string;
  label?: string;
}

/** A view ready to draw (`Session.view`). */
export interface ViewData {
  id: string;
  name: string;
  kind: ViewKind;
  viewpoint?: string;
  documentation: string;
  properties: Property[];
  /** connectionRouterType: 0 manual, 2 Manhattan. */
  router: number;
  /** Parents before children. */
  nodes: ViewNode[];
  /** A connection that ends on another comes after it. */
  connections: ViewConnection[];
  extent: Rect;
  /** Sketch and canvas views: their objects, not drawn yet. */
  unsupportedObjects: number;
}

export interface ItemRef {
  id: string;
  kind: ItemKind;
  name: string;
  type?: string;
}

export interface Relation {
  id: string;
  type: RelationshipTypeName;
  name: string;
  direction: 'in' | 'out';
  other: ItemRef | null;
}

/** What Find and Replace looks for (`Session.find`, Archi's Find/Replace dialog): names in the
 *  model, or in one view (its objects, and its connections with `relations`). */
export interface FindQuery {
  text: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  view?: string;
  /** Relationships too (in a view: connections). */
  relations?: boolean;
  /** The folders the user made too (the model only). */
  folders?: boolean;
}

/** A name that matches: `id` is what was found (in a view, the object or connection),
 *  `subject` what a replace renames. */
export interface FindHit {
  id: string;
  subject: string;
  kind?: ItemKind;
  /** The subject's type (`BusinessActor`, `ArchimateDiagramModel`). */
  type?: string;
  text: string;
  /** Where the text occurs in it: `[start, end)` string indices. */
  marks: [number, number][];
}

/** An element or relationship for the inspector (`Session.concept`). */
export interface ConceptData {
  id: string;
  kind: 'element' | 'relationship';
  type: string;
  name: string;
  documentation: string;
  properties: Property[];
  source?: ItemRef;
  target?: ItemRef;
  accessType?: number;
  strength?: string;
  directed?: boolean;
  junction?: 'and' | 'or';
  /** Ids of its specializations (`ProfileData.id`), in file order; Archi uses the first. */
  specializations: string[];
  relations: Relation[];
  views: ItemRef[];
  folders: ItemRef[];
}

export interface SearchHit {
  id: string;
  kind: ItemKind;
  name: string;
  type?: string;
  folder: string;
  score: number;
}

// ---- Relationship matrix (crates/strata-core/src/matrix.rs) ----

/** The elements on one axis: of these types (empty: every type), inside `folder` (and its
 *  subfolders) when given. */
export interface MatrixAxis {
  types: ElementTypeName[];
  folder?: string;
}

/** Which relationships a cell shows: row to column, column to row, or both. */
export type MatrixDirection = 'forward' | 'reverse' | 'both';

export interface MatrixQuery {
  rows: MatrixAxis;
  columns: MatrixAxis;
  /** Relationship types shown; empty shows every type. */
  relationshipTypes: RelationshipTypeName[];
  direction: MatrixDirection;
}

export interface MatrixElement {
  id: string;
  name: string;
  type: ElementTypeName;
}

export interface MatrixRelationship {
  id: string;
  type: RelationshipTypeName;
  name: string;
  /** Runs from the column's element to the row's. */
  reverse: boolean;
}

export interface MatrixCell {
  row: number;
  column: number;
  relationships: MatrixRelationship[];
}

export interface Matrix {
  /** By name. */
  rows: MatrixElement[];
  columns: MatrixElement[];
  /** Only the cells with a relationship, by row then column. */
  cells: MatrixCell[];
}

// ---- Validation (crates/strata-core/src/validate.rs) ----

export type Severity = 'error' | 'warning' | 'info';

export type ProblemKind =
  | 'invalidRelationship' | 'danglingReference' | 'duplicateId' | 'missingEnd'
  | 'connectionEnds' | 'targetConnections' | 'wrongFolder' | 'emptyView'
  /** A concept with more than one specialization (Archi uses the first). */
  | 'profileCount'
  /** A concept with a specialization for another concept type (Archi refuses to open it). */
  | 'profileType'
  /** Two specializations with the same name (ignoring case) and type. */
  | 'duplicateProfile'
  /** A specialization whose image the file does not hold. */
  | 'profileImage'
  | 'unusedProfile';

/** A repair the problems panel offers (`Repair` in crates/strata-core/src/commands/profiles.rs),
 *  run as a `repair` command; `chooseImage` is the app's: it asks for an image file. */
export type Repair =
  | { kind: 'removeProfileReferences'; concept: string }
  | { kind: 'keepFirstProfile'; concept: string }
  | { kind: 'removeMismatchedProfiles'; concept: string }
  | { kind: 'mergeProfiles'; keep: string; remove: string }
  | { kind: 'deleteProfile'; profile: string }
  | { kind: 'chooseImage'; profile: string };

/** A problem's one-click repair. */
export interface Fix {
  /** The button ("Keep first"). */
  label: string;
  repair: Repair;
}

export interface Problem {
  kind: ProblemKind;
  severity: Severity;
  message: string;
  /** The item to reveal: a concept, view, diagram object or connection. */
  id?: string;
  /** The view `id` is drawn in, for diagram objects and connections. */
  view?: string;
  /** Line in the file as it would be saved now. */
  line: number;
  fix?: Fix;
}

/** The validator's report (`Session.problems`). */
export interface Report {
  /** Errors first, then warnings and notes, each in file order. */
  problems: Problem[];
  /** Relationships checked against ArchiMate 3.2's rules. */
  relationships: number;
  errors: number;
  warnings: number;
  infos: number;
}

// ---- Rules (crates/strata-core/src/rules.rs) ----

/** Relationship types as a bit mask: bit i is `Metamodel.relationships[i]`. */
export type Mask = number;

/** The relationship types allowed between two ends, each way. */
export interface Masks {
  forward: Mask;
  reverse: Mask;
}

/** What a connection from one diagram part may reach (`Session.connectOptions`). */
export interface ConnectOptions {
  /** Every other object or connection of the view that can end a relationship. */
  targets: Record<string, Masks>;
  /** A new element of each type. */
  newElement: Record<ElementTypeName, Masks>;
}

// ---- Editing (crates/strata-core/src/{commands,history,editor}.rs) ----

/** Where an object goes, relative to its new parent. */
export interface Placement {
  id: string;
  x: number;
  y: number;
}

/** A nested relationship to create from the parent to a child put inside it (a
 *  Specialization goes from the child to the parent). */
export interface NestedRelationship {
  child: string;
  relationshipType: RelationshipTypeName;
}

/** A child put inside an element's box and the relationships Archi offers it, in its order. */
export interface NestedChoice {
  child: string;
  types: NestedType[];
}

/** An offered relationship type; `childFirst`: it goes from the child to the parent. */
export interface NestedType {
  name: RelationshipTypeName;
  childFirst: boolean;
}

/** New bounds for a diagram object, relative to its parent; a field left out is unchanged. A
 *  width or height of -1 is Archi's default size. */
export interface BoundsChange {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/** Where a new object goes: a view, optionally inside an object of it that holds others, at a
 *  position relative to that parent; a size left out is the figure's default. */
export interface Place {
  view: string;
  parent?: string | null;
  x: number;
  y: number;
  width?: number;
  height?: number;
}

/** The end of a new connection that is not in the view yet: an existing element (`concept`) or a
 *  new element of `elementType`, placed in the connection's view. */
export interface NewEnd {
  concept?: string;
  elementType?: ElementTypeName;
  name?: string;
  /** The new element's specialization (`ProfileData.id`). */
  profile?: string;
  /** Or a pack's kind. */
  preset?: Preset;
  parent?: string | null;
  x: number;
  y: number;
}

export type ConnectionEnd = 'source' | 'target';

/** A pack's kind for a new element (`Preset` in crates/strata-core/src/commands/create.rs): the
 *  specialization named `profile` of the element's type, the model's (ignoring case) or, on first
 *  use, a new one with `image` (a path the session holds); and defaults written onto the element
 *  as plain data: properties on the element, fill colour and label expression on its object. */
export interface Preset {
  profile: string;
  image?: string;
  properties?: { key: string; value: string }[];
  /** `#rrggbb`. */
  fillColor?: string;
  labelExpression?: string;
}

/** A specialization to import, by name and concept type; `image`, a path the session holds,
 *  replaces the source's image (an icon the user brought). */
export interface ProfilePick {
  name: string;
  conceptType: string;
  image?: string;
}

/** What `importProfiles` did: the command's outcome (null when nothing was new), the names added
 *  and those skipped as already present. */
export interface ImportResult {
  outcome: Outcome | null;
  added: string[];
  skipped: string[];
}

/** The alignment tools (Archi's View › Position): align with the primary selection's edge or
 *  centre, match its size, or the figure's default size. */
export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'matchWidth' | 'matchHeight' | 'matchSize' | 'defaultSize';

/** A command (`Session.execute`). Ids of diagram objects and connections stand for the concept
 *  they show in rename, documentation and properties; a view reference for its view. */
export type Command =
  /** `nudge`: an arrow-key move; nudges of the same objects within 500 ms merge in the history. */
  | { type: 'setBounds'; items: BoundsChange[]; nudge?: boolean }
  /** Move objects into `parent` (an element's box or a group; the view when left out) at `x`,
   *  `y` relative to it, as Archi's drop on a container. Objects already there only move.
   *  `relationships`: the nested relationships chosen (from `nestedChoices`); connections for
   *  relationships already joining the parent and a new child are added too, in one step. */
  | { type: 'reparent'; view: string; parent?: string; items: Placement[]; relationships?: NestedRelationship[] }
  /** Box form (0) or Archi's alternate figure (1); objects showing an element other than a
   *  Junction only. */
  | { type: 'setFigure'; ids: string[]; figure: number }
  /** Line `ids` up with the last of them (the primary selection), match its size, or give them their default size. */
  | { type: 'align'; ids: string[]; alignment: Alignment }
  /** One appearance setting of objects and connections, in one undo step (Archi's Fill, Line,
   *  Font and Text sections). Refused when one of them does not have it. */
  | { type: 'setStyle'; ids: string[]; style: StyleEdit }
  /** A view's viewpoint (a `Viewpoint` id; empty for none). */
  | { type: 'setViewpoint'; view: string; viewpoint: string }
  /** A bendpoint at `index` (0 nearest the source), at `x`, `y` in absolute view coordinates.
   *  Refused in a view with the Manhattan router (`router` 2), as in Archi. */
  | { type: 'createBendpoint'; id: string; index: number; x: number; y: number }
  | { type: 'moveBendpoint'; id: string; index: number; x: number; y: number }
  | { type: 'deleteBendpoint'; id: string; index: number }
  /** Every bendpoint of the connections; refused when none has any. */
  | { type: 'deleteBendpoints'; ids: string[] }
  /** An automatic layout (`layout.ts`) in one step: objects' bounds relative to their parent,
   *  and connections' new bendpoints in absolute view coordinates (empty: straight). Values that
   *  do not change are not written. Bendpoints are refused with the Manhattan router. */
  | { type: 'applyLayout'; view: string; bounds: BoundsChange[]; routes: BendpointsOverride[] }
  /** One end of a connection onto another object or connection of its view (Archi's
   *  reconnect). A relationship's end changes too, and its connections in other views follow
   *  (moved, or removed where the new end is not shown; the outcome's diagnostics say so). */
  | { type: 'reconnect'; id: string; end: ConnectionEnd; to: string }
  | { type: 'rename'; id: string; name: string }
  /** Replace `with` for the text the query finds, in every hit or only the hits `ids`: one step. */
  | { type: 'replace'; query: FindQuery; with: string; ids?: string[] }
  | { type: 'setDocumentation'; id: string; text: string }
  | { type: 'addProperty'; id: string; index?: number; key: string; value: string }
  | { type: 'setProperty'; id: string; index: number; key: string; value: string }
  | { type: 'removeProperty'; id: string; index: number }
  /** The first property named `key` gets `value` (added last when there is none); an empty
   *  value removes it. */
  | { type: 'setPropertyValue'; id: string; key: string; value: string }
  | { type: 'moveProperty'; id: string; from: number; to: number }
  /** `cut`: labelled as the second half of a cut. */
  | { type: 'removeFromView'; ids: string[]; cut?: boolean }
  /** Archi's paste: new objects showing the same concepts, or copies of them when the paste
   *  goes to another model, a concept was deleted or one is already in the view; moved by
   *  `offset` from where they were copied. */
  | { type: 'paste'; view: string; snapshot: Snapshot; offset: Point }
  /** The tree's Duplicate: copies of elements and views, named "… (copy)". */
  | { type: 'duplicate'; ids: string[] }
  | { type: 'deleteFromModel'; ids: string[] }
  /** The tree's New › ArchiMate View: named "New ArchiMate View" unless `name` is given, last
   *  in `folder` (the Views folder or one in it; default the Views folder), with no viewpoint. */
  | { type: 'createView'; folder?: string; name?: string }
  /** In its default folder; shown in a view when `place` is given. Named `name`, else after its
   *  specialization `profile` (as Archi names it), else its type. `preset`: a pack's kind (its
   *  specialization, added on first use, and defaults), not with `profile`; named after its type. */
  | { type: 'createElement'; elementType: ElementTypeName; name?: string; place?: Place; profile?: string; preset?: Preset }
  /** A relationship in the model and on no view (the relationship matrix); refused when the
   *  rules do not allow it. */
  | { type: 'createRelationship'; source: string; target: string; relationshipType: RelationshipTypeName }
  /** An element as a new object (with connections for its relationships to what the view shows,
   *  unless `connections` is false), a relationship as a connection, a view as a reference. */
  | { type: 'addToView'; concept: string; place: Place; connections?: boolean }
  /** A relationship and its connection; one end may be `newEnd`. Refused when ArchiMate 3.2
   *  does not allow it. */
  | { type: 'connect'; view: string; source?: string; target?: string; newEnd?: NewEnd; relationshipType: RelationshipTypeName; name?: string; profile?: string }
  | { type: 'addNote'; place: Place; text?: string }
  | { type: 'addGroup'; place: Place; name?: string }
  /** A specialization of a concept type; `name` left out: Archi's next "Specialization N".
   *  `image`: a path the session holds (`addImage`), elements other than a Junction only.
   *  `assign`: a concept (or the object showing it) to give it to, in the same step. Refused
   *  when the name and type are taken (ignoring case). */
  | { type: 'createProfile'; name?: string; conceptType: string; image?: string; assign?: string }
  /** Specializations merged by name and type: new ones appended, those present kept. Run by
   *  `OpenModel.importProfiles`, which copies the images first. */
  | { type: 'importProfiles'; profiles: ProfilePick[] }
  | { type: 'renameProfile'; id: string; name: string }
  /** `null` removes the image. */
  | { type: 'setProfileImage'; id: string; image: string | null }
  /** Removes it from every concept that has it, then deletes it. */
  | { type: 'deleteProfile'; id: string }
  /** Exactly one specialization for a concept (or the concept an object or connection shows),
   *  or none with `null`. Refused for a specialization of another concept type. */
  | { type: 'setConceptProfile'; concept: string; profile: string | null }
  /** Archi's label expression of objects and connections; `null` removes it. */
  | { type: 'setLabelExpression'; ids: string[]; expression: string | null }
  | { type: 'repair'; repair: Repair };

/** The «specialization» label: the name, then the specialization in guillemets when it has one. */
export const SPECIALIZATION_LABEL = '${name}${if:${specialization}: «${specialization}»}';

/** What a command, undo or redo touched. */
export interface Delta {
  /** Concepts, views, folders, objects and connections added or changed. */
  upserted: string[];
  /** Ids no longer in the model. */
  removed: string[];
  /** Views to redraw (including views showing a renamed concept). */
  views: string[];
  /** The model tree changed. */
  tree: boolean;
  /** Specializations were added, changed or removed (`Session.profiles()` is asked again). */
  profiles: boolean;
  /** The view the change was made in: undo and redo bring it forward. */
  focus?: string;
}

export interface HistoryState {
  /** Label of what ⌘Z would undo ("Move 3 elements"). */
  undo: string | null;
  redo: string | null;
  /** Unsaved changes. */
  dirty: boolean;
}

/** What a command created, in the order it made them. */
export interface Created {
  objects: string[];
  connections: string[];
  concepts: string[];
  /** Views (from Duplicate and New view). */
  views: string[];
  /** Specializations. */
  profiles: string[];
}

/** Archi's CopySnapshot of diagram objects (`copySnapshot`), for a `paste` command: copies of
 *  the objects, the connections between them and the concepts they show. */
export interface Snapshot {
  /** The id of the model copied from. */
  model: string;
  xml: string;
  /** The top-left of the copied objects in view coordinates. */
  origin: Point;
  objects: number;
  connections: number;
}

export interface Outcome {
  delta: Delta;
  history: HistoryState;
  /** Things the user should know (none in normal operation). */
  diagnostics?: string[];
  /** Commands only, not undo or redo. */
  created?: Created;
  /** The validator's report may have changed (false for moves, resizes, nudges, properties
   *  and appearance): `problems()` is asked again. */
  revalidate: boolean;
}

export interface ViewImpact {
  id: string;
  name: string;
  objects: number;
  connections: number;
}

/** What deleting concepts or views from the model takes with it (`Session.deleteImpact`). */
export interface DeleteImpact {
  items: ItemRef[];
  /** Relationships deleted along with them. */
  relationships: number;
  views: ViewImpact[];
}

/** Bounds used instead of the stored ones while a drag or resize is in progress. */
export type BoundsOverride = BoundsChange;

/** A connection's bendpoints while one is dragged, added or removed: absolute, first to last. */
export interface BendpointsOverride {
  id: string;
  points: Point[];
}

/** A connection's route while objects move (`Session.routes`). */
export interface RouteUpdate {
  id: string;
  points: Point[];
}
