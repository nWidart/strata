//! strata core: the lossless `.archimate` document ([`xml`]), the semantic index over it
//! ([`model`]) and the ArchiMate 3.2 metamodel. Rules, commands and history arrive in later
//! milestones (see POC-PLAN.md).

pub mod metamodel;
pub mod model;
pub mod xml;

pub use metamodel::{
    AccessType, Aspect, ELEMENT_TYPES, ElementType, Layer, Metamodel, RELATIONSHIP_TYPES,
    RelationshipType, metamodel,
};
pub use model::{LoadError, Model, Stats, Summary};
pub use xml::{Document, Edit, EditError, NodeId, ParseError};
