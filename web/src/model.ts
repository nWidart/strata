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
