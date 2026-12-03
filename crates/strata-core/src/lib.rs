//! strata core: the ArchiMate 3.2 metamodel today; the lossless `.archimate` document, rules,
//! commands and history arrive from milestone M1 (see POC-PLAN.md).

pub mod metamodel;

pub use metamodel::{
    AccessType, Aspect, ELEMENT_TYPES, ElementType, Layer, Metamodel, RELATIONSHIP_TYPES,
    RelationshipType, metamodel,
};
