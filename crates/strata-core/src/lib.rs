//! strata core: the lossless `.archimate` document ([`xml`]), the semantic index over it
//! ([`model`]), the ArchiMate 3.2 metamodel, EMF's serialization order ([`schema`]), the
//! read-only queries the app makes ([`query`], [`view`], the relationship [`matrix`]), Archi's diagram geometry
//! ([`geometry`]), Archi's ZIP [`archive`] format, and editing: [`commands`], the undo
//! [`history`] and the [`editor`] that holds a model with its history; ArchiMate's
//! relationship [`rules`], Archi's [`viewpoints`] and the [`validate`] report; new models,
//! starters and Archi templates ([`template`]).

pub mod archive;
pub mod commands;
pub mod editor;
pub mod find;
pub mod geometry;
pub mod history;
pub mod ids;
pub mod matrix;
pub mod metamodel;
pub mod model;
pub mod nesting;
pub mod overview;
pub mod profiles;
pub mod query;
pub mod rules;
pub mod schema;
pub mod template;
pub mod validate;
pub mod view;
pub mod viewpoints;
pub mod xml;

pub use commands::{Command, CommandError, Created, Delta};
pub use editor::{Editor, Outcome};
pub use history::HistoryState;
pub use metamodel::{
    AccessType, Aspect, ELEMENT_TYPES, ElementType, Layer, Metamodel, RELATIONSHIP_TYPES,
    RelationshipType, metamodel,
};
pub use model::{LoadError, Model, Stats, Summary};
pub use xml::{Document, Edit, EditError, NodeId, ParseError};
