// The JSON contract with the Rust core (crates/strata-core/src/metamodel.rs), mirrored by hand.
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
