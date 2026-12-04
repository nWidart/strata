//! The ArchiMate 3.2 metamodel as Archi stores it: 61 element types (60 elements plus Junction)
//! and 11 relationship types, each named by its `xsi:type` in a `.archimate` file
//! (`archimate:BusinessActor`, without the prefix).
//!
//! The lists and their order follow Archi's `archimate.ecore` and `ArchimateModelUtils`
//! (`get*Classes`), so menus and the model tree list types in the order Archi users know.

use serde::Serialize;

/// The layer an element belongs to, which decides its colour.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Layer {
    Strategy,
    Business,
    Application,
    Technology,
    Physical,
    Motivation,
    /// Implementation and migration.
    Implementation,
    /// Location, Grouping and Junction.
    Other,
}

impl Layer {
    pub const ALL: [Layer; 8] = [
        Layer::Strategy,
        Layer::Business,
        Layer::Application,
        Layer::Technology,
        Layer::Physical,
        Layer::Motivation,
        Layer::Implementation,
        Layer::Other,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Layer::Strategy => "Strategy",
            Layer::Business => "Business",
            Layer::Application => "Application",
            Layer::Technology => "Technology",
            Layer::Physical => "Physical",
            Layer::Motivation => "Motivation",
            Layer::Implementation => "Implementation & Migration",
            Layer::Other => "Other",
        }
    }
}

/// The aspect of an element, which decides the corners of its box: square for structure,
/// rounded for behaviour, cut for motivation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Aspect {
    ActiveStructure,
    Behavior,
    PassiveStructure,
    Motivation,
    /// Product, Plateau, Location and Grouping: elements that aggregate others.
    Composite,
    /// Junction, which connects relationships.
    Connector,
}

/// Archi's top-level folder that holds concepts of a type (`<folder type="...">`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FolderType {
    Strategy,
    Business,
    Application,
    /// "Technology & Physical" in Archi.
    Technology,
    Motivation,
    ImplementationMigration,
    Other,
    Relations,
}

impl FolderType {
    /// The folder's `type` attribute in the file.
    pub fn as_str(self) -> &'static str {
        match self {
            FolderType::Strategy => "strategy",
            FolderType::Business => "business",
            FolderType::Application => "application",
            FolderType::Technology => "technology",
            FolderType::Motivation => "motivation",
            FolderType::ImplementationMigration => "implementation_migration",
            FolderType::Other => "other",
            FolderType::Relations => "relations",
        }
    }

    /// The folder's name in a new Archi model.
    pub fn label(self) -> &'static str {
        match self {
            FolderType::Strategy => "Strategy",
            FolderType::Business => "Business",
            FolderType::Application => "Application",
            FolderType::Technology => "Technology & Physical",
            FolderType::Motivation => "Motivation",
            FolderType::ImplementationMigration => "Implementation & Migration",
            FolderType::Other => "Other",
            FolderType::Relations => "Relations",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementType {
    /// The `xsi:type` without its `archimate:` prefix.
    pub name: &'static str,
    pub label: &'static str,
    pub layer: Layer,
    pub aspect: Aspect,
    pub folder: FolderType,
    /// Has a second figure besides the box with its icon (a diagram object's `type="1"`):
    /// every element but Junction (`IArchimateElementUIProvider.hasAlternateFigure`).
    pub alternate_figure: bool,
    /// Its box can hold other objects: every element but Junction, which Archi draws as a leaf
    /// (`JunctionUIProvider` makes a `LeafEditPart`; `ArchimateElementEditPart` takes children).
    pub container: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelationshipType {
    /// The `xsi:type` without its `archimate:` prefix.
    pub name: &'static str,
    pub label: &'static str,
}

const fn el(name: &'static str, label: &'static str, layer: Layer, aspect: Aspect) -> ElementType {
    let folder = match layer {
        Layer::Strategy => FolderType::Strategy,
        Layer::Business => FolderType::Business,
        Layer::Application => FolderType::Application,
        Layer::Technology | Layer::Physical => FolderType::Technology,
        Layer::Motivation => FolderType::Motivation,
        Layer::Implementation => FolderType::ImplementationMigration,
        Layer::Other => FolderType::Other,
    };
    ElementType {
        name,
        label,
        layer,
        aspect,
        folder,
        alternate_figure: !matches!(aspect, Aspect::Connector),
        container: !matches!(aspect, Aspect::Connector),
    }
}

use Aspect::{
    ActiveStructure as Active, Behavior, Composite, Connector, Motivation as Motiv,
    PassiveStructure as Passive,
};
use Layer::*;

/// Every element type, grouped by layer in Archi's order.
pub const ELEMENT_TYPES: [ElementType; 61] = [
    el("Resource", "Resource", Strategy, Passive),
    el("Capability", "Capability", Strategy, Behavior),
    el("ValueStream", "Value Stream", Strategy, Behavior),
    el("CourseOfAction", "Course of Action", Strategy, Behavior),
    el("BusinessActor", "Business Actor", Business, Active),
    el("BusinessRole", "Business Role", Business, Active),
    el(
        "BusinessCollaboration",
        "Business Collaboration",
        Business,
        Active,
    ),
    el("BusinessInterface", "Business Interface", Business, Active),
    el("BusinessProcess", "Business Process", Business, Behavior),
    el("BusinessFunction", "Business Function", Business, Behavior),
    el(
        "BusinessInteraction",
        "Business Interaction",
        Business,
        Behavior,
    ),
    el("BusinessEvent", "Business Event", Business, Behavior),
    el("BusinessService", "Business Service", Business, Behavior),
    el("BusinessObject", "Business Object", Business, Passive),
    el("Contract", "Contract", Business, Passive),
    el("Representation", "Representation", Business, Passive),
    el("Product", "Product", Business, Composite),
    el(
        "ApplicationComponent",
        "Application Component",
        Application,
        Active,
    ),
    el(
        "ApplicationCollaboration",
        "Application Collaboration",
        Application,
        Active,
    ),
    el(
        "ApplicationInterface",
        "Application Interface",
        Application,
        Active,
    ),
    el(
        "ApplicationFunction",
        "Application Function",
        Application,
        Behavior,
    ),
    el(
        "ApplicationInteraction",
        "Application Interaction",
        Application,
        Behavior,
    ),
    el(
        "ApplicationProcess",
        "Application Process",
        Application,
        Behavior,
    ),
    el(
        "ApplicationEvent",
        "Application Event",
        Application,
        Behavior,
    ),
    el(
        "ApplicationService",
        "Application Service",
        Application,
        Behavior,
    ),
    el("DataObject", "Data Object", Application, Passive),
    el("Node", "Node", Technology, Active),
    el("Device", "Device", Technology, Active),
    el("SystemSoftware", "System Software", Technology, Active),
    el(
        "TechnologyCollaboration",
        "Technology Collaboration",
        Technology,
        Active,
    ),
    el(
        "TechnologyInterface",
        "Technology Interface",
        Technology,
        Active,
    ),
    el("Path", "Path", Technology, Active),
    el(
        "CommunicationNetwork",
        "Communication Network",
        Technology,
        Active,
    ),
    el(
        "TechnologyFunction",
        "Technology Function",
        Technology,
        Behavior,
    ),
    el(
        "TechnologyProcess",
        "Technology Process",
        Technology,
        Behavior,
    ),
    el(
        "TechnologyInteraction",
        "Technology Interaction",
        Technology,
        Behavior,
    ),
    el("TechnologyEvent", "Technology Event", Technology, Behavior),
    el(
        "TechnologyService",
        "Technology Service",
        Technology,
        Behavior,
    ),
    el("Artifact", "Artifact", Technology, Passive),
    el("Equipment", "Equipment", Physical, Active),
    el("Facility", "Facility", Physical, Active),
    el(
        "DistributionNetwork",
        "Distribution Network",
        Physical,
        Active,
    ),
    el("Material", "Material", Physical, Passive),
    el("Stakeholder", "Stakeholder", Layer::Motivation, Motiv),
    el("Driver", "Driver", Layer::Motivation, Motiv),
    el("Assessment", "Assessment", Layer::Motivation, Motiv),
    el("Goal", "Goal", Layer::Motivation, Motiv),
    el("Outcome", "Outcome", Layer::Motivation, Motiv),
    el("Principle", "Principle", Layer::Motivation, Motiv),
    el("Requirement", "Requirement", Layer::Motivation, Motiv),
    el("Constraint", "Constraint", Layer::Motivation, Motiv),
    el("Meaning", "Meaning", Layer::Motivation, Motiv),
    el("Value", "Value", Layer::Motivation, Motiv),
    el("WorkPackage", "Work Package", Implementation, Behavior),
    el("Deliverable", "Deliverable", Implementation, Passive),
    el(
        "ImplementationEvent",
        "Implementation Event",
        Implementation,
        Behavior,
    ),
    el("Plateau", "Plateau", Implementation, Composite),
    el("Gap", "Gap", Implementation, Passive),
    el("Location", "Location", Other, Composite),
    el("Grouping", "Grouping", Other, Composite),
    el("Junction", "Junction", Other, Connector),
];

/// Every relationship type, in Archi's order.
pub const RELATIONSHIP_TYPES: [RelationshipType; 11] = [
    rel("CompositionRelationship", "Composition"),
    rel("AggregationRelationship", "Aggregation"),
    rel("AssignmentRelationship", "Assignment"),
    rel("RealizationRelationship", "Realization"),
    rel("ServingRelationship", "Serving"),
    rel("AccessRelationship", "Access"),
    rel("InfluenceRelationship", "Influence"),
    rel("TriggeringRelationship", "Triggering"),
    rel("FlowRelationship", "Flow"),
    rel("SpecializationRelationship", "Specialization"),
    rel("AssociationRelationship", "Association"),
];

const fn rel(name: &'static str, label: &'static str) -> RelationshipType {
    RelationshipType { name, label }
}

/// `accessType` of an Access relationship (`IAccessRelationship` in Archi). An absent attribute
/// means [`AccessType::Write`], the EMF default.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AccessType {
    Write = 0,
    Read = 1,
    /// Shown as "access" in Archi: no arrowheads.
    Access = 2,
    ReadWrite = 3,
}

impl AccessType {
    pub fn from_attr(value: Option<&str>) -> Option<AccessType> {
        match value.unwrap_or("0") {
            "0" => Some(AccessType::Write),
            "1" => Some(AccessType::Read),
            "2" => Some(AccessType::Access),
            "3" => Some(AccessType::ReadWrite),
            _ => None,
        }
    }
}

pub fn element_type(name: &str) -> Option<&'static ElementType> {
    ELEMENT_TYPES.iter().find(|t| t.name == name)
}

pub fn relationship_type(name: &str) -> Option<&'static RelationshipType> {
    RELATIONSHIP_TYPES.iter().find(|t| t.name == name)
}

#[derive(Debug, Serialize)]
pub struct LayerInfo {
    pub id: Layer,
    pub label: &'static str,
}

/// What the web app is sent once at startup (mirrored in `web/src/model.ts`).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metamodel {
    pub layers: Vec<LayerInfo>,
    pub elements: &'static [ElementType],
    pub relationships: &'static [RelationshipType],
    /// Archi's viewpoints, sorted by name.
    pub viewpoints: Vec<crate::viewpoints::ViewpointInfo>,
}

pub fn metamodel() -> Metamodel {
    Metamodel {
        layers: Layer::ALL
            .iter()
            .map(|&id| LayerInfo {
                id,
                label: id.label(),
            })
            .collect(),
        elements: &ELEMENT_TYPES,
        relationships: &RELATIONSHIP_TYPES,
        viewpoints: crate::viewpoints::viewpoint_list(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn count(layer: Layer) -> usize {
        ELEMENT_TYPES.iter().filter(|t| t.layer == layer).count()
    }

    #[test]
    fn sixty_elements_plus_junction() {
        assert_eq!(ELEMENT_TYPES.len(), 61);
        let non_junction = ELEMENT_TYPES
            .iter()
            .filter(|t| t.aspect != Aspect::Connector)
            .count();
        assert_eq!(non_junction, 60);
        assert_eq!(element_type("Junction").unwrap().aspect, Aspect::Connector);
    }

    #[test]
    fn elements_per_layer() {
        let counts: Vec<_> = Layer::ALL.iter().map(|&l| (l, count(l))).collect();
        assert_eq!(
            counts,
            [
                (Layer::Strategy, 4),
                (Layer::Business, 13),
                (Layer::Application, 9),
                (Layer::Technology, 13),
                (Layer::Physical, 4),
                (Layer::Motivation, 10),
                (Layer::Implementation, 5),
                (Layer::Other, 3),
            ]
        );
    }

    #[test]
    fn eleven_relationships() {
        assert_eq!(RELATIONSHIP_TYPES.len(), 11);
        assert!(
            RELATIONSHIP_TYPES
                .iter()
                .all(|r| r.name == format!("{}Relationship", r.label))
        );
    }

    #[test]
    fn names_are_unique_and_found() {
        let names: HashSet<_> = ELEMENT_TYPES
            .iter()
            .map(|t| t.name)
            .chain(RELATIONSHIP_TYPES.iter().map(|t| t.name))
            .collect();
        assert_eq!(names.len(), 72);
        for t in &ELEMENT_TYPES {
            assert_eq!(element_type(t.name), Some(t));
        }
        assert_eq!(
            relationship_type("FlowRelationship").map(|r| r.label),
            Some("Flow")
        );
        assert!(element_type("FlowRelationship").is_none());
        assert!(element_type("DiagramModelGroup").is_none());
    }

    #[test]
    fn physical_elements_live_in_the_technology_folder() {
        assert_eq!(
            element_type("Equipment").unwrap().folder,
            FolderType::Technology
        );
        assert_eq!(
            element_type("WorkPackage").unwrap().folder,
            FolderType::ImplementationMigration
        );
    }

    #[test]
    fn access_type_defaults_to_write() {
        assert_eq!(AccessType::from_attr(None), Some(AccessType::Write));
        assert_eq!(AccessType::from_attr(Some("1")), Some(AccessType::Read));
        assert_eq!(
            AccessType::from_attr(Some("3")),
            Some(AccessType::ReadWrite)
        );
        assert_eq!(AccessType::from_attr(Some("x")), None);
    }

    #[test]
    fn metamodel_serializes_for_the_web() {
        let json = serde_json::to_value(metamodel()).unwrap();
        assert_eq!(json["layers"].as_array().unwrap().len(), 8);
        assert_eq!(json["elements"].as_array().unwrap().len(), 61);
        assert_eq!(json["relationships"].as_array().unwrap().len(), 11);
        assert_eq!(
            json["elements"][4],
            serde_json::json!({
                "name": "BusinessActor",
                "label": "Business Actor",
                "layer": "business",
                "aspect": "activeStructure",
                "folder": "business",
                "alternateFigure": true,
                "container": true,
            })
        );
        let junction = json["elements"]
            .as_array()
            .unwrap()
            .iter()
            .find(|e| e["name"] == "Junction")
            .unwrap();
        assert_eq!(junction["alternateFigure"], false);
        assert_eq!(junction["container"], false);
        assert_eq!(json["layers"][6]["id"], "implementation");
    }
}
