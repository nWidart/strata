//! Commands: the edits a user makes, each built from the document's six reversible primitives
//! and applied through [`Model::apply_edit`], so the index stays current and every command can
//! be undone to the exact previous bytes.
//!
//! - [`views`]: move and resize diagram objects, choose their figure and appearance, add, move
//!   and remove bendpoints, remove from view, set a view's viewpoint.
//! - [`concepts`]: rename, documentation, delete from the model with its cascade.
//! - [`properties`]: add, edit, remove and reorder properties.
//! - [`reconnect`]: move one end of a connection to another object or connection, with the
//!   relationship it shows.
//! - [`create`]: create elements, relationships (checked against [`crate::rules`]), notes and
//!   groups, and add existing concepts to a view.
//! - [`paste`]: paste what [`Model::copy_snapshot`] copied, and duplicate elements and views.
//! - [`profiles`]: create, rename, re-image and delete specializations, give a concept one, and
//!   the repairs the problems panel offers.
//!
//! New attributes and elements follow [`crate::schema`], so they sit where Archi (EMF) would
//! write them, and a value equal to EMF's default is removed rather than written, as EMF does.
//! [`Delta`] tells the app what a change touched, computed from the primitives alone, so undo and
//! redo report it the same way.

pub mod align;
pub mod concepts;
pub mod create;
pub mod paste;
pub mod profiles;
pub mod properties;
pub mod reconnect;
pub mod views;

use std::collections::BTreeSet;
use std::fmt;

use serde::{Deserialize, Serialize};

pub use align::Alignment;
pub use create::{NewEnd, Place, Preset, PropertyDefault};
pub use paste::{Point, Snapshot};
pub use profiles::{NewProfile, Repair};
pub use reconnect::End;
pub use views::StyleEdit;

use crate::find::FindQuery;
use crate::ids::IdGen;
use crate::model::{Model, RefKind};
use crate::schema;
use crate::xml::{Document, Edit, EditError, NodeId, NodeKind, escape_text, xml_safe};

/// A command from the app (`Command` in `web/src/model.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Command {
    /// Move or resize diagram objects. Bounds are relative to the parent object; a field left
    /// out is left as it is. `nudge` marks an arrow-key move, which merges with the previous
    /// nudge of the same objects in the undo history.
    SetBounds {
        items: Vec<BoundsChange>,
        #[serde(default)]
        nudge: bool,
    },
    /// Align diagram objects with the last of `ids` (the primary selection), match its size, or
    /// give them their default size: one `SetBounds` (see [`align`]).
    Align {
        ids: Vec<String>,
        alignment: Alignment,
    },
    /// Move diagram objects into `parent` (an element's box or a group; the view itself when
    /// left out) at `x`, `y` relative to it, as Archi's drop on a container does. An object
    /// already there just moves. `relationships` are the nested relationships chosen for
    /// children put inside an element (see [`crate::nesting`]); connections for relationships
    /// already joining the parent and a new child are added, in the same undo step.
    Reparent {
        view: String,
        parent: Option<String>,
        items: Vec<Placement>,
        #[serde(default)]
        relationships: Vec<NestedRelationship>,
    },
    /// Show diagram objects in box form (`figure` 0) or as Archi's alternate figure (1). Only
    /// objects showing an ArchiMate element other than a Junction have an alternate figure.
    SetFigure {
        ids: Vec<String>,
        figure: i32,
    },
    /// Change one appearance setting of diagram objects and connections (Archi's Fill, Line,
    /// Font and Text sections), all in one step. A `null` value is Archi's "Default": the
    /// attribute or feature is removed. Refused when one of them does not have the setting.
    SetStyle {
        ids: Vec<String>,
        style: StyleEdit,
    },
    /// Set an ArchiMate view's viewpoint (an id from [`crate::viewpoints`]; empty for none), as
    /// Archi's Viewpoint section does. It limits what the app offers to create in the view.
    SetViewpoint {
        view: String,
        viewpoint: String,
    },
    /// Add a bendpoint at `index` (0 is nearest the source) to a connection, at `x`, `y` in
    /// absolute view coordinates. Refused in a view drawn with the Manhattan router, as in Archi.
    CreateBendpoint {
        id: String,
        index: usize,
        x: i32,
        y: i32,
    },
    /// Move a connection's bendpoint `index` to `x`, `y` in absolute view coordinates.
    MoveBendpoint {
        id: String,
        index: usize,
        x: i32,
        y: i32,
    },
    /// Remove a connection's bendpoint `index`.
    DeleteBendpoint {
        id: String,
        index: usize,
    },
    /// Remove every bendpoint of connections, so they run straight (Archi's Delete Bendpoints).
    DeleteBendpoints {
        ids: Vec<String>,
    },
    /// Place a view's objects and route its connections as an automatic layout computed them,
    /// in one step: `bounds` relative to each object's parent, `routes` each connection's new
    /// bendpoints in absolute view coordinates (see [`views::apply_layout`]).
    ApplyLayout {
        view: String,
        bounds: Vec<BoundsChange>,
        routes: Vec<Route>,
    },
    /// Move one end of a connection to `to`, another object or connection of its view, as
    /// Archi's reconnect does. A relationship's connection changes the relationship's end too,
    /// so its connections in this view and others follow (see [`reconnect`]). Refused where
    /// Archi refuses the connection.
    Reconnect {
        id: String,
        end: End,
        to: String,
    },
    /// Rename a concept, view, folder, group or note (its text). A diagram object or connection
    /// renames what it shows; a view reference renames its view.
    Rename {
        id: String,
        name: String,
    },
    /// Replace `with` for the text `query` finds in the names it matches (Archi's Replace All),
    /// or only in those of the hits `ids` (Archi's Replace), in one step. See [`crate::find`].
    Replace {
        query: FindQuery,
        with: String,
        #[serde(default)]
        ids: Option<Vec<String>>,
    },
    SetDocumentation {
        id: String,
        text: String,
    },
    /// Add a property at `index` (default: last).
    AddProperty {
        id: String,
        index: Option<usize>,
        key: String,
        value: String,
    },
    SetProperty {
        id: String,
        index: usize,
        key: String,
        value: String,
    },
    RemoveProperty {
        id: String,
        index: usize,
    },
    /// Give the first property named `key` this value, adding it last when there is none; an
    /// empty value removes it. How the library sets a model's status, owner and tags.
    SetPropertyValue {
        id: String,
        key: String,
        value: String,
    },
    MoveProperty {
        id: String,
        from: usize,
        to: usize,
    },
    /// Remove diagram objects (with what they contain) and connections from their views, and
    /// every connection attached to them. `cut` labels it as the second half of a cut.
    RemoveFromView {
        ids: Vec<String>,
        #[serde(default)]
        cut: bool,
    },
    /// Paste a [`Snapshot`] into an ArchiMate view (see [`paste`]), its objects moved by
    /// `offset` from where they were copied.
    Paste {
        view: String,
        snapshot: Snapshot,
        offset: Point,
    },
    /// Duplicate elements and views in their folders, as the model tree's Duplicate does.
    Duplicate {
        ids: Vec<String>,
    },
    /// Delete concepts or views from the model, with every relationship attached to them and
    /// everything showing them in any view.
    DeleteFromModel {
        ids: Vec<String>,
    },
    /// Create an element of `element_type` in its default folder (named `name`, else after its
    /// specialization `profile`, else its type), and show it in a view when `place` is given.
    /// With `profile`, it has that specialization (of its type); with `preset`, a pack's kind:
    /// its specialization, added on first use, and its defaults. All in one undo step.
    CreateElement {
        element_type: String,
        name: Option<String>,
        place: Option<Place>,
        #[serde(default)]
        profile: Option<String>,
        #[serde(default)]
        preset: Option<Preset>,
    },
    /// Create an ArchiMate view named “New ArchiMate View” (unless `name` is given) last in
    /// `folder`, the Views folder or one in it (default: the Views folder), as the model tree's
    /// New › ArchiMate View does.
    CreateView {
        folder: Option<String>,
        name: Option<String>,
    },
    /// Show an existing concept in a view: an element as a new object (with connections for its
    /// relationships to elements already in the view, as Archi's drop does unless
    /// `connections` is false), a relationship as a connection between objects showing its ends.
    AddToView {
        concept: String,
        place: Place,
        #[serde(default = "yes")]
        connections: bool,
    },
    /// Create a relationship of `relationship_type` and its connection in `view`, from the
    /// diagram object or connection `source` to `target`. A missing end is `new_end`: a new
    /// element (or an existing concept) placed in the view first, in the same undo step.
    /// Refused when ArchiMate 3.2 does not allow the relationship (see [`crate::rules`]). With
    /// `profile`, the relationship has that specialization.
    Connect {
        view: String,
        source: Option<String>,
        target: Option<String>,
        new_end: Option<NewEnd>,
        relationship_type: String,
        name: Option<String>,
        #[serde(default)]
        profile: Option<String>,
    },
    /// Create a relationship of `relationship_type` from the concept `source` to `target` in the
    /// model, on no view (the relationship matrix). Refused when ArchiMate 3.2 does not allow it.
    CreateRelationship {
        source: String,
        target: String,
        relationship_type: String,
    },
    /// Add a note (its text optional) to a view.
    AddNote {
        place: Place,
        text: Option<String>,
    },
    /// Add a group (named "Group" unless `name` is given) to a view.
    AddGroup {
        place: Place,
        name: Option<String>,
    },
    /// Create a specialization of `concept_type` (named "Specialization 1", … unless `name` is
    /// given), with an image the session holds (see [`crate::Editor::add_image`]), and give it
    /// to the concept `assign`, in one step. See [`profiles`].
    CreateProfile {
        name: Option<String>,
        concept_type: String,
        #[serde(default)]
        image: Option<String>,
        #[serde(default)]
        assign: Option<String>,
    },
    /// Import specializations (from a pack or another model), merged by name and type: those
    /// the model has are kept untouched, the others appended with new ids and the images the
    /// session holds for them. Refused when none is new. See [`crate::Editor::import_profiles`].
    ImportProfiles {
        profiles: Vec<NewProfile>,
    },
    /// Rename a specialization; refused when the name is blank or taken for its type.
    RenameProfile {
        id: String,
        name: String,
    },
    /// Set or (with `null`) remove a specialization's image: elements other than a Junction only.
    SetProfileImage {
        id: String,
        image: Option<String>,
    },
    /// Delete a specialization, removing it from every concept that has it first.
    DeleteProfile {
        id: String,
    },
    /// Give a concept (or the concept a diagram object or connection shows) exactly one
    /// specialization, or none; refused when it is for another concept type.
    SetConceptProfile {
        concept: String,
        profile: Option<String>,
    },
    /// Set (or, with `null`, remove) the label expression of diagram objects and connections,
    /// Archi's `labelExpression` feature.
    SetLabelExpression {
        ids: Vec<String>,
        expression: Option<String>,
    },
    /// Run a repair the problems panel offers.
    Repair {
        repair: Repair,
    },
}

fn yes() -> bool {
    true
}

/// New bounds for one diagram object, relative to its parent. A field left out is unchanged.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct BoundsChange {
    pub id: String,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

/// A connection's new bendpoints, in absolute view coordinates, first to last: a
/// [`crate::view::BendpointsOverride`] with whole-pixel points, so a [`Command`] stays `Eq`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Route {
    pub id: String,
    pub points: Vec<Point>,
}

/// Where an object goes, relative to its new parent.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Placement {
    pub id: String,
    pub x: i32,
    pub y: i32,
}

/// A nested relationship to create for a child put inside an element: `relationship_type`
/// from the parent to the child (a Specialization goes from the child to the parent).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NestedRelationship {
    pub child: String,
    pub relationship_type: String,
}

/// Why a command was refused; worded for the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandError(pub String);

impl fmt::Display for CommandError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for CommandError {}

impl From<EditError> for CommandError {
    fn from(e: EditError) -> CommandError {
        CommandError(format!("the edit could not be made: {e}"))
    }
}

pub(crate) fn refuse<T>(why: impl Into<String>) -> Result<T, CommandError> {
    Err(CommandError(why.into()))
}

/// A command's effect: the primitives it applied with their inverses, a label for the undo
/// history, and notes for the user.
#[derive(Debug, Clone, Default)]
pub struct Change {
    pub label: String,
    /// Applied in order.
    pub forward: Vec<Edit>,
    /// `inverse[i]` undoes `forward[i]`; undo applies them last to first.
    pub inverse: Vec<Edit>,
    /// Entries with the same key merge in the undo history when they follow quickly
    /// (arrow-key nudges of the same objects).
    pub merge: Option<String>,
    pub diagnostics: Vec<String>,
    /// What the command created, for the app to select (or rename) it.
    pub created: Created,
}

/// Items a command created (`Created` in `web/src/model.ts`): new diagram objects and
/// connections, new concepts and new views, in the order they were made.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Created {
    pub objects: Vec<String>,
    pub connections: Vec<String>,
    pub concepts: Vec<String>,
    pub views: Vec<String>,
    pub profiles: Vec<String>,
}

impl Created {
    pub fn is_empty(&self) -> bool {
        self.objects.is_empty()
            && self.connections.is_empty()
            && self.concepts.is_empty()
            && self.views.is_empty()
            && self.profiles.is_empty()
    }
}

impl Change {
    pub fn is_empty(&self) -> bool {
        self.forward.is_empty()
    }
}

/// Runs a command on the model; new ids come from `ids`. On error nothing is changed.
pub fn execute(m: &mut Model, ids: &mut IdGen, command: &Command) -> Result<Change, CommandError> {
    let mut tx = Tx::new(m, ids);
    let result = match command {
        Command::SetBounds { items, nudge } => views::set_bounds(&mut tx, items, *nudge),
        Command::Reparent {
            view,
            parent,
            items,
            relationships,
        } => views::reparent(&mut tx, view, parent.as_deref(), items, relationships),
        Command::Align { ids, alignment } => align::align(&mut tx, ids, *alignment),
        Command::SetFigure { ids, figure } => views::set_figure(&mut tx, ids, *figure),
        Command::SetStyle { ids, style } => views::set_style(&mut tx, ids, style),
        Command::SetViewpoint { view, viewpoint } => views::set_viewpoint(&mut tx, view, viewpoint),
        Command::CreateBendpoint { id, index, x, y } => {
            views::create_bendpoint(&mut tx, id, *index, *x, *y)
        }
        Command::MoveBendpoint { id, index, x, y } => {
            views::move_bendpoint(&mut tx, id, *index, *x, *y)
        }
        Command::DeleteBendpoint { id, index } => views::delete_bendpoint(&mut tx, id, *index),
        Command::DeleteBendpoints { ids } => views::delete_bendpoints(&mut tx, ids),
        Command::ApplyLayout {
            view,
            bounds,
            routes,
        } => views::apply_layout(&mut tx, view, bounds, routes),
        Command::Reconnect { id, end, to } => reconnect::reconnect(&mut tx, id, *end, to),
        Command::Rename { id, name } => concepts::rename(&mut tx, id, name),
        Command::Replace { query, with, ids } => {
            concepts::replace(&mut tx, query, with, ids.as_deref())
        }
        Command::SetDocumentation { id, text } => concepts::set_documentation(&mut tx, id, text),
        Command::AddProperty {
            id,
            index,
            key,
            value,
        } => properties::add(&mut tx, id, *index, key, value),
        Command::SetProperty {
            id,
            index,
            key,
            value,
        } => properties::set(&mut tx, id, *index, key, value),
        Command::RemoveProperty { id, index } => properties::remove(&mut tx, id, *index),
        Command::SetPropertyValue { id, key, value } => {
            properties::set_value(&mut tx, id, key, value)
        }
        Command::MoveProperty { id, from, to } => properties::reorder(&mut tx, id, *from, *to),
        Command::RemoveFromView { ids, cut } => views::remove_from_view(&mut tx, ids, *cut),
        Command::Paste {
            view,
            snapshot,
            offset,
        } => paste::paste(&mut tx, view, snapshot, *offset),
        Command::Duplicate { ids } => paste::duplicate(&mut tx, ids),
        Command::DeleteFromModel { ids } => concepts::delete_from_model(&mut tx, ids),
        Command::CreateElement {
            element_type,
            name,
            place,
            profile,
            preset,
        } => create::create_element(
            &mut tx,
            element_type,
            name.as_deref(),
            place.as_ref(),
            profile.as_deref(),
            preset.as_ref(),
        ),
        Command::CreateView { folder, name } => {
            create::create_view(&mut tx, folder.as_deref(), name.as_deref())
        }
        Command::AddToView {
            concept,
            place,
            connections,
        } => create::add_to_view(&mut tx, concept, place, *connections),
        Command::CreateRelationship {
            source,
            target,
            relationship_type,
        } => create::create_relationship(&mut tx, source, target, relationship_type),
        Command::Connect {
            view,
            source,
            target,
            new_end,
            relationship_type,
            name,
            profile,
        } => create::connect(
            &mut tx,
            create::Connection {
                view,
                source: source.as_deref(),
                target: target.as_deref(),
                new_end: new_end.as_ref(),
                relationship_type,
                name: name.as_deref(),
                profile: profile.as_deref(),
            },
        ),
        Command::AddNote { place, text } => create::add_note(&mut tx, place, text.as_deref()),
        Command::AddGroup { place, name } => create::add_group(&mut tx, place, name.as_deref()),
        Command::CreateProfile {
            name,
            concept_type,
            image,
            assign,
        } => profiles::create(
            &mut tx,
            name.as_deref(),
            concept_type,
            image.as_deref(),
            assign.as_deref(),
        ),
        Command::ImportProfiles { profiles: list } => profiles::import(&mut tx, list),
        Command::RenameProfile { id, name } => profiles::rename(&mut tx, id, name),
        Command::SetProfileImage { id, image } => {
            profiles::set_image(&mut tx, id, image.as_deref())
        }
        Command::DeleteProfile { id } => profiles::delete(&mut tx, id),
        Command::SetConceptProfile { concept, profile } => {
            profiles::set_concept(&mut tx, concept, profile.as_deref())
        }
        Command::SetLabelExpression { ids, expression } => {
            views::set_label_expression(&mut tx, ids, expression.as_deref())
        }
        Command::Repair { repair } => profiles::repair(&mut tx, repair),
    };
    match result {
        Ok(()) => Ok(tx.finish()),
        Err(e) => {
            tx.rollback();
            Err(e)
        }
    }
}

/// A command in progress: applies primitives through the model and records them.
pub struct Tx<'a> {
    pub(crate) m: &'a mut Model,
    ids: &'a mut IdGen,
    change: Change,
}

impl<'a> Tx<'a> {
    pub(crate) fn new(m: &'a mut Model, ids: &'a mut IdGen) -> Tx<'a> {
        Tx {
            m,
            ids,
            change: Change::default(),
        }
    }

    /// A new id that nothing in the model uses.
    pub(crate) fn new_id(&mut self) -> String {
        loop {
            let id = self.ids.next_id();
            if self.m.by_id(&id).is_none() {
                return id;
            }
        }
    }

    pub(crate) fn created(&mut self) -> &mut Created {
        &mut self.change.created
    }

    pub(crate) fn doc(&self) -> &Document {
        self.m.doc()
    }

    pub(crate) fn label(&mut self, label: impl Into<String>) {
        self.change.label = label.into();
    }

    pub(crate) fn merge_key(&mut self, key: String) {
        self.change.merge = Some(key);
    }

    pub(crate) fn note(&mut self, diagnostic: String) {
        self.change.diagnostics.push(diagnostic);
    }

    fn finish(self) -> Change {
        self.change
    }

    fn rollback(self) {
        for inverse in self.change.inverse.into_iter().rev() {
            self.m.apply_edit(inverse).expect("an inverse applies");
        }
    }

    /// Plans with the document, then applies the planned primitives.
    pub(crate) fn run(
        &mut self,
        plan: impl FnOnce(&mut Document) -> Result<Vec<Edit>, EditError>,
    ) -> Result<(), CommandError> {
        let edits = plan(self.m.doc_for_planning())?;
        for edit in edits {
            let inverse = self.m.apply_edit(edit)?;
            self.change.forward.push(edit);
            self.change.inverse.push(inverse);
        }
        Ok(())
    }

    /// Sets an attribute the way EMF writes it: a value equal to the schema default (or `None`)
    /// removes the attribute; a new attribute goes where the schema puts it. No-op when the
    /// value is already there.
    pub(crate) fn put_attr(
        &mut self,
        node: NodeId,
        name: &str,
        value: Option<&str>,
    ) -> Result<(), CommandError> {
        self.run(|d| plan_put_attr(d, node, name, value))
    }

    /// Sets the text of a text-only child element (`documentation`, `content`, `purpose`):
    /// empty text removes the element (EMF does not write an empty default); a new element goes
    /// where the schema puts it.
    pub(crate) fn put_text_child(
        &mut self,
        node: NodeId,
        tag: &str,
        text: &str,
    ) -> Result<(), CommandError> {
        let text = xml_safe(text).into_owned();
        let doc = self.doc();
        let existing = doc.child_named(node, tag);
        match existing {
            Some(child) if text.is_empty() => self.detach(child),
            Some(child) if doc.text(child) == text => Ok(()),
            Some(child)
                if doc
                    .children(child)
                    .iter()
                    .all(|&c| doc.kind(c) == NodeKind::Text) =>
            {
                self.run(move |d| d.plan_set_text(child, &text))
            }
            Some(child) => {
                // Mixed content (comments, CDATA): replace the element.
                self.detach(child)?;
                self.insert_text_child(node, tag, &text)
            }
            None if text.is_empty() => Ok(()),
            None => self.insert_text_child(node, tag, &text),
        }
    }

    fn insert_text_child(
        &mut self,
        node: NodeId,
        tag: &str,
        text: &str,
    ) -> Result<(), CommandError> {
        let doc = self.doc();
        let before =
            schema::class_of(doc, node).and_then(|c| schema::child_before(doc, node, c, tag));
        let xml = format!("<{tag}>{}</{tag}>", escape_text(text, doc.line_ending()));
        self.run(move |d| {
            let element = d.new_element(node, &xml, false)?;
            d.plan_attach(node, before, element)
        })
    }

    /// Inserts a new element, given as XML, before `before` (default: where the schema puts
    /// it, else last). Returns it.
    pub(crate) fn insert_xml(
        &mut self,
        parent: NodeId,
        before: Option<NodeId>,
        xml: &str,
    ) -> Result<NodeId, CommandError> {
        let element = self.m.doc_for_planning().new_element(parent, xml, true)?;
        self.attach(parent, before, element)?;
        Ok(element)
    }

    /// Attaches a detached element (new, or one detached earlier in this command).
    pub(crate) fn attach(
        &mut self,
        parent: NodeId,
        before: Option<NodeId>,
        element: NodeId,
    ) -> Result<(), CommandError> {
        self.run(move |d| d.plan_attach(parent, before, element))
    }

    /// Detaches an element with the whitespace that put it on its own line.
    pub(crate) fn detach(&mut self, node: NodeId) -> Result<(), CommandError> {
        self.run(move |d| d.plan_detach(node))
    }

    /// Appends a connection's id to `target`'s `targetConnections`.
    pub(crate) fn list_target(&mut self, target: NodeId, id: &str) -> Result<(), CommandError> {
        let listed = self
            .doc()
            .attr_raw(target, "targetConnections")
            .unwrap_or("");
        let list = if listed.trim().is_empty() {
            id.to_string()
        } else {
            format!("{listed} {id}")
        };
        self.put_attr(target, "targetConnections", Some(&list))
    }

    /// Drops connection ids from `target`'s `targetConnections`; an empty list goes. Ids are
    /// written raw (they never need escaping), so they are compared and written as they are.
    pub(crate) fn unlist_targets(
        &mut self,
        target: NodeId,
        gone: &[&str],
    ) -> Result<(), CommandError> {
        let list = self
            .doc()
            .attr_raw(target, "targetConnections")
            .unwrap_or("");
        let kept: Vec<&str> = list
            .split_whitespace()
            .filter(|id| !gone.contains(id))
            .collect();
        let value = (!kept.is_empty()).then(|| kept.join(" "));
        self.put_attr(target, "targetConnections", value.as_deref())
    }

    /// Where a new `sourceConnection` of `source` goes: after its others, as EMF appends it.
    pub(crate) fn source_connection_slot(&self, source: NodeId) -> Option<NodeId> {
        let doc = self.doc();
        schema::class_of(doc, source)
            .and_then(|c| schema::child_before(doc, source, c, "sourceConnection"))
    }

    /// Moves an element, with everything in it, under `parent` before `before` (default: last),
    /// re-indenting its lines for their new depth.
    pub(crate) fn relocate(
        &mut self,
        node: NodeId,
        parent: NodeId,
        before: Option<NodeId>,
    ) -> Result<(), CommandError> {
        let from = self.doc().indent_of(node).unwrap_or("").to_string();
        self.detach(node)?;
        self.attach(parent, before, node)?;
        self.run(move |d| d.plan_reindent(node, &from))
    }
}

/// Plans setting an attribute the way EMF writes it (see [`Tx::put_attr`]), in any document:
/// a value equal to the schema default (or `None`) removes the attribute; a new attribute goes
/// where the schema puts it; nothing when the value is already there.
pub(crate) fn plan_put_attr(
    doc: &mut Document,
    node: NodeId,
    name: &str,
    value: Option<&str>,
) -> Result<Vec<Edit>, EditError> {
    let class = schema::class_of(doc, node);
    let value = value.map(xml_safe);
    let is_default = match (&value, class.and_then(|c| c.default(name))) {
        (None, _) => true,
        (Some(v), Some(d)) => v == d,
        (Some(_), None) => false,
    };
    let current = doc.attr(node, name);
    if is_default {
        return match current {
            Some(_) => doc.plan_remove_attr(node, name),
            None => Ok(Vec::new()),
        };
    }
    let value = value.expect("not default").into_owned();
    match current {
        Some(c) if c == value.as_str() => Ok(Vec::new()),
        Some(_) => doc.plan_set_attr(node, name, &value),
        None => {
            let index = class.map(|c| schema::attribute_index(doc, node, c, name));
            doc.plan_add_attr(node, index, name, &value)
        }
    }
}

// ---- resolving ids ------------------------------------------------------------------------

/// A model item by id, with a readable error.
pub(crate) fn node_of(m: &Model, id: &str) -> Result<NodeId, CommandError> {
    m.by_id(id)
        .ok_or_else(|| CommandError(format!("nothing has the id {id}")))
}

/// What an edit of `id`'s name, documentation or properties applies to: the concept a diagram
/// object or connection shows, the view a view reference opens, else the item itself.
pub(crate) fn subject_of(m: &Model, node: NodeId) -> NodeId {
    let doc = m.doc();
    let attr = match (doc.name(node), m.type_name(node)) {
        ("child", Some("DiagramObject")) => "archimateElement",
        ("child", Some("DiagramModelReference")) => "model",
        ("sourceConnection", _) => "archimateRelationship",
        _ => return node,
    };
    doc.attr_raw(node, attr)
        .and_then(|id| m.by_id(id))
        .unwrap_or(node)
}

/// A name to show in labels: the item's name, or what it is.
pub(crate) fn display_name(m: &Model, node: NodeId) -> String {
    let name = m.name_of(subject_of(m, node));
    if !name.is_empty() {
        return format!("“{name}”");
    }
    let doc = m.doc();
    if let Some(t) = m.element(node).map(|e| e.ty) {
        return if t.name == "Junction" {
            "a junction".into()
        } else {
            format!("an unnamed {}", t.label)
        };
    }
    if let Some(r) = m.relationship(node) {
        return format!("an unnamed {} relationship", r.ty.label);
    }
    match doc.name(node) {
        "child" => match m.type_name(node) {
            Some("Note") => "note".into(),
            Some("Group") => "group".into(),
            _ => "object".into(),
        },
        "sourceConnection" => "connection".into(),
        "folder" => "folder".into(),
        _ => m
            .type_name(node)
            .map(|t| t.to_string())
            .unwrap_or_else(|| "item".into()),
    }
}

/// How an undo label names an item: its name in quotes, or, unnamed, what it is ("Business
/// Actor", "Assignment relationship", "note"), so labels read "Create Assignment relationship"
/// or "Move Business Actor" rather than naming nothing. With `article`, an unnamed item gets
/// "a" or "an" ("from “Broker” to a Business Actor").
pub(crate) fn label_name(m: &Model, node: NodeId, article: bool) -> String {
    let subject = subject_of(m, node);
    let name = m.name_of(subject);
    if !name.is_empty() {
        return format!("“{name}”");
    }
    let doc = m.doc();
    let what: String = if let Some(t) = m.element(subject).map(|e| e.ty) {
        if t.name == "Junction" {
            "junction".into()
        } else {
            t.label.to_string()
        }
    } else if let Some(r) = m.relationship(subject) {
        format!("{} relationship", r.ty.label)
    } else if m.view_kind(subject).is_some() {
        "view".into()
    } else {
        match doc.name(subject) {
            "child" => match m.type_name(subject) {
                Some("Note") => "note".into(),
                Some("Group") => "group".into(),
                Some("DiagramModelReference") => "view reference".into(),
                _ => "object".into(),
            },
            "sourceConnection" => "connection".into(),
            "folder" => "folder".into(),
            _ => "item".into(),
        }
    };
    if !article {
        return what;
    }
    let an = what
        .chars()
        .next()
        .is_some_and(|c| "AEIOUaeiou".contains(c));
    format!("{} {what}", if an { "an" } else { "a" })
}

pub(crate) fn plural(n: usize, one: &str, many: &str) -> String {
    if n == 1 {
        format!("1 {one}")
    } else {
        format!("{n} {many}")
    }
}

// ---- deltas ---------------------------------------------------------------------------------

/// What a change touched, for the app to refresh (`Delta` in `web/src/model.ts`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Delta {
    /// Concepts, views, folders, diagram objects and connections added or changed.
    pub upserted: Vec<String>,
    /// Ids no longer in the model.
    pub removed: Vec<String>,
    /// Views whose drawing changed (to redraw), including views showing a renamed concept.
    pub views: Vec<String>,
    /// The model tree changed (names, folders' contents, whether a concept is shown in a view).
    pub tree: bool,
    /// The view the change was made in, to bring forward on undo and redo.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focus: Option<String>,
    /// The specializations changed (one was added, removed, renamed or re-imaged, or a concept's
    /// list changed): `profiles()` is read again.
    pub profiles: bool,
}

/// Is this a model item with an id the app knows: folder, concept, view, diagram object or
/// connection?
fn is_item(doc: &Document, node: NodeId) -> bool {
    matches!(
        doc.name(node),
        "folder" | "element" | "child" | "sourceConnection"
    ) && doc.attr_raw(node, "id").is_some()
}

fn is_diagram_part(doc: &Document, node: NodeId) -> bool {
    matches!(doc.name(node), "child" | "sourceConnection")
}

/// The delta of a set of applied primitives, each with its inverse (in either order: the same
/// pairs describe the change and its undo). Computed after they were applied.
pub fn delta(m: &Model, pairs: &[(Edit, Edit)]) -> Delta {
    let doc = m.doc();
    let root = doc.root();
    // Touched nodes, each with whether a child was added or removed under it.
    let mut touched: Vec<(NodeId, bool)> = Vec::new();
    let mut subtrees: Vec<NodeId> = Vec::new();
    for &(a, b) in pairs {
        for e in [a, b] {
            match e {
                Edit::SetAttr { node, .. }
                | Edit::AddAttr { node, .. }
                | Edit::RemoveAttr { node, .. } => touched.push((node, false)),
                Edit::SetText { node, .. } => touched.extend(doc.parent(node).map(|p| (p, false))),
                Edit::InsertChild { parent, child, .. } => {
                    touched.push((parent, true));
                    if doc.is_element(child) {
                        subtrees.push(child);
                    }
                }
                Edit::RemoveChild { parent, .. } => touched.push((parent, true)),
            }
        }
    }
    let mut items: BTreeSet<NodeId> = BTreeSet::new();
    let mut structural = false;
    let mut profiles = false;
    let mut focus = None;
    let mut views: BTreeSet<NodeId> = BTreeSet::new();
    let view_of = |n: NodeId| {
        std::iter::once(n)
            .chain(doc.ancestors(n))
            .find(|&a| doc.name(a) == "element" && m.view_kind(a).is_some())
    };
    for &(t, children) in &touched {
        // A specialization (or one inside it): every concept that has it is drawn anew.
        if let Some(p) = std::iter::once(t)
            .chain(doc.ancestors(t))
            .find(|&a| doc.name(a) == "profile")
        {
            profiles = true;
            for user in m.profile_users(p) {
                items.insert(user);
            }
            continue;
        }
        if t == root && children {
            profiles = true;
        }
        // Outside any item: the model itself (its name, documentation or properties).
        let item = std::iter::once(t)
            .chain(doc.ancestors(t))
            .find(|&a| is_item(doc, a) || a == root);
        if let Some(item) = item {
            items.insert(item);
        }
        if let Some(v) = view_of(t) {
            views.insert(v);
            // A change inside a drawing (not to the view's own name or documentation).
            let drawing = item.is_some_and(|i| is_diagram_part(doc, i))
                || (children && t != v)
                || (children && subtrees.iter().any(|&s| is_diagram_part(doc, s)));
            if focus.is_none() && drawing {
                focus = Some(v);
            }
        }
    }
    for &s in &subtrees {
        profiles |= doc.name(s) == "profile";
        for n in std::iter::once(s).chain(doc.descendants(s)) {
            if is_item(doc, n) {
                items.insert(n);
                structural = true;
            }
        }
    }
    let mut delta = Delta::default();
    let attached = |n: NodeId| {
        std::iter::once(n)
            .chain(doc.ancestors(n))
            .any(|a| a == root)
    };
    for &item in &items {
        let Some(id) = m.id(item) else { continue };
        let id = id.into_owned();
        if !is_diagram_part(doc, item) {
            delta.tree = true;
        }
        if attached(item) {
            delta.upserted.push(id);
            // A renamed concept or view is drawn in other views.
            for r in m.referrers(item) {
                if matches!(
                    r.kind,
                    RefKind::Element | RefKind::Relationship | RefKind::ViewReference
                ) && let Some(v) = view_of(r.from)
                {
                    views.insert(v);
                }
            }
            if m.view_kind(item).is_some() {
                views.insert(item);
            }
        } else {
            delta.removed.push(id);
        }
    }
    // Adding or removing objects changes which concepts are shown anywhere.
    delta.tree |= structural;
    delta.views = views
        .into_iter()
        .filter(|&v| attached(v))
        .filter_map(|v| m.id(v).map(|s| s.into_owned()))
        .collect();
    delta.focus = focus.and_then(|v| m.id(v).map(|s| s.into_owned()));
    delta.profiles = profiles
        || pairs.iter().any(|&(a, b)| {
            [a, b].iter().any(|e| match *e {
                Edit::SetAttr { node, attr, .. } | Edit::AddAttr { node, attr, .. } => {
                    doc.is_element(node) && doc.attr_name(&attr) == "profiles"
                }
                _ => false,
            })
        });
    delta
}
