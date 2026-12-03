// The JSON contract with the Rust core (crates/strata-core/src/{metamodel,model}.rs), mirrored by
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
}

export interface RelationshipType {
  name: RelationshipTypeName;
  label: string;
}

export interface Metamodel {
  layers: { id: Layer; label: string }[];
  elements: ElementType[];
  relationships: RelationshipType[];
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
  name: string;
  /** The file's `version` attribute, at least 4.0.0. */
  version: string;
  stats: ModelStats;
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
  gradient?: number;
  /** Groups and notes: 0 tabbed / dog-ear (default), 1 rectangle, 2 none. */
  borderType?: number;
}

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
  /** The figure `type` attribute (0 box, 1 Archi's alternate figure), drawn in box form. */
  figure: number;
  junction?: 'and' | 'or';
  /** View references: the view they open. */
  viewRef?: string;
  /** Groups: their documentation. */
  documentation?: string;
  depth: number;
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

export interface Problem {
  kind: 'danglingReference' | 'duplicateId';
  message: string;
  id?: string;
  view?: string;
  line: number;
}

// ---- Editing (crates/strata-core/src/{commands,history,editor}.rs) ----

/** New bounds for a diagram object, relative to its parent; a field left out is unchanged. A
 *  width or height of -1 is Archi's default size. */
export interface BoundsChange {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/** A command (`Session.execute`). Ids of diagram objects and connections stand for the concept
 *  they show in rename, documentation and properties; a view reference for its view. */
export type Command =
  /** `nudge`: an arrow-key move; nudges of the same objects within 500 ms merge in the history. */
  | { type: 'setBounds'; items: BoundsChange[]; nudge?: boolean }
  | { type: 'rename'; id: string; name: string }
  | { type: 'setDocumentation'; id: string; text: string }
  | { type: 'addProperty'; id: string; index?: number; key: string; value: string }
  | { type: 'setProperty'; id: string; index: number; key: string; value: string }
  | { type: 'removeProperty'; id: string; index: number }
  | { type: 'moveProperty'; id: string; from: number; to: number }
  | { type: 'removeFromView'; ids: string[] }
  | { type: 'deleteFromModel'; ids: string[] };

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

export interface Outcome {
  delta: Delta;
  history: HistoryState;
  /** Things the user should know (none in normal operation). */
  diagnostics?: string[];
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

/** A connection's route while objects move (`Session.routes`). */
export interface RouteUpdate {
  id: string;
  points: Point[];
}
