//! Creating: elements (in the default folder for their type, optionally shown in a view),
//! relationships with their connection (only what [`crate::rules`] allows), notes and groups,
//! ArchiMate views, and adding existing concepts to a view.
//!
//! New fragments are what Archi writes for the same action (`ArchimateDiagramModelFactory`):
//! an element named after its type, objects at the default size of their figure (120 x 55 for
//! elements, 15 x 15 for a junction, 400 x 140 for groups and groupings, 185 x 80 for notes),
//! groups, groupings and notes left-aligned (`textAlignment="1"`), ids from
//! [`crate::ids::IdGen`], attributes and children in EMF's order (see [`crate::schema`]),
//! defaults left out. A connection goes under its source and is listed in its target's
//! `targetConnections`.
//!
//! Two departures from Archi's create command, both producing files Archi reads and re-saves
//! unchanged:
//!
//! - A new object never gets a negative `x` or `y`. Archi puts the top-left corner at the click,
//!   which is inside the visible diagram; strata places some objects around the pointer, so it
//!   clamps at the parent's origin, as Archi's `AddObjectCommand` does for nested objects.
//! - A new group or grouping goes behind the siblings it overlaps (before the first of them in
//!   the file) instead of last. Archi appends it (`CreateDiagramObjectCommand.redo`) and paints
//!   children in file order with groups filled, so a group drawn over elements hides them until
//!   the user sends it backward; strata does that step for them.

use serde::{Deserialize, Serialize};

use super::profiles::{NewProfile, assign, concept_of, find_or_add, profile_for_new};
use super::{CommandError, Tx, display_name, label_name, node_of, refuse};
use crate::metamodel::{self, ElementType, FolderType, RelationshipType, element_type};
use crate::model::{ObjectKind, RefKind, ViewKind};
use crate::query::ItemKind;
use crate::schema;
use crate::xml::{NodeId, escape_attr, xml_safe};

/// Where a new object goes: a view, optionally inside a diagram object or group of that view,
/// at a position relative to that parent. A size left out is the figure's default.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub view: String,
    pub parent: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

/// The end of a new connection that is not in the view yet: an existing concept (`concept`) or
/// a new element of `element_type`, placed like [`Place`] in the connection's view.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewEnd {
    pub concept: Option<String>,
    pub element_type: Option<String>,
    pub name: Option<String>,
    /// The new element's specialization.
    #[serde(default)]
    pub profile: Option<String>,
    /// Or a pack's kind (see [`Preset`]).
    #[serde(default)]
    pub preset: Option<Preset>,
    pub parent: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

/// A pack's kind for a new element (PLAN.md §7, Presets): the specialization it gets, the
/// model's of that name and type or, on first use, a new one with `image`, and defaults written
/// onto it as plain data Archi reads: properties on the element, a fill colour and a label
/// expression on its diagram object.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    /// The specialization's name; its type is the new element's.
    pub profile: String,
    /// Its image (one the session holds), used only when the specialization is added.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub properties: Vec<PropertyDefault>,
    /// `#rrggbb`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label_expression: Option<String>,
}

/// A property a [`Preset`] gives a new element.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertyDefault {
    pub key: String,
    #[serde(default)]
    pub value: String,
}

/// Archi's default size for a new object showing an element of this type.
pub fn default_size(ty: &ElementType) -> (i32, i32) {
    match ty.name {
        "Junction" => (15, 15),
        "Grouping" => (400, 140),
        _ => (120, 55),
    }
}

const GROUP_SIZE: (i32, i32) = (400, 140);
const NOTE_SIZE: (i32, i32) = (185, 80);

/// ` name="value"`, escaped as EMF escapes attributes.
pub(super) fn attr(name: &str, value: &str) -> String {
    format!(" {name}=\"{}\"", escape_attr(&xml_safe(value), b'"'))
}

/// A name on one line, as Archi's name fields are.
fn one_line(name: &str) -> String {
    name.chars()
        .map(|c| if matches!(c, '\r' | '\n') { ' ' } else { c })
        .collect()
}

/// `<bounds .../>` of a new object with EMF's defaults (0, -1) left out, at the parent's origin
/// or right and below it (see the module notes).
fn bounds_xml(x: i32, y: i32, width: i32, height: i32) -> String {
    let mut xml = String::from("<bounds");
    for (name, v, default) in [
        ("x", x.max(0), 0),
        ("y", y.max(0), 0),
        ("width", width.max(-1), -1),
        ("height", height.max(-1), -1),
    ] {
        if v != default {
            xml.push_str(&format!(" {name}=\"{v}\""));
        }
    }
    xml.push_str("/>");
    xml
}

/// The ArchiMate view an id names, refused for anything else.
pub(super) fn archimate_view(tx: &Tx, id: &str) -> Result<NodeId, CommandError> {
    let node = node_of(tx.m, id)?;
    match tx.m.view_entry(node).map(|v| v.kind) {
        Some(ViewKind::Archimate) => Ok(node),
        Some(ViewKind::Sketch) => refuse("Sketch views are not supported yet"),
        Some(ViewKind::Canvas) => refuse("Canvas views are not supported yet"),
        None => refuse(format!("{} is not a view", display_name(tx.m, node))),
    }
}

/// Where new objects go: the view, or an object of it that can hold others (an element's box
/// or a group).
pub(super) fn container(
    tx: &Tx,
    view: NodeId,
    parent: Option<&str>,
) -> Result<NodeId, CommandError> {
    let Some(parent) = parent else {
        return Ok(view);
    };
    let node = node_of(tx.m, parent)?;
    let Some(o) = tx.m.object(node).filter(|o| o.view == view) else {
        return refuse(format!("{parent} is not an object of this view"));
    };
    match o.kind {
        ObjectKind::Element if !tx.m.holds_others(node) => {
            let what =
                tx.m.shown_element(node)
                    .and_then(|e| tx.m.element(e))
                    .map_or("This element", |e| e.ty.label);
            refuse(format!(
                "A {} cannot hold other objects",
                what.to_lowercase()
            ))
        }
        ObjectKind::Element | ObjectKind::Group => Ok(node),
        ObjectKind::Note => refuse("A note cannot hold other objects"),
        ObjectKind::Reference => refuse("A view reference cannot hold other objects"),
        ObjectKind::Other => refuse("This object cannot hold others"),
    }
}

/// A rectangle in its parent's coordinates: `(x, y, width, height)`.
type Rect = (i32, i32, i32, i32);

/// The first child of `container` that a new frame at `frame` overlaps: the frame goes before
/// it, behind everything it covers (see the module notes). An object of default size counts as
/// Archi's default element size.
fn first_overlapped(tx: &Tx, container: NodeId, frame: Rect) -> Option<NodeId> {
    let (x, y, w, h) = (frame.0.max(0), frame.1.max(0), frame.2, frame.3);
    let doc = tx.doc();
    doc.elements(container)
        .filter(|&c| doc.name(c) == "child")
        .find(|&c| {
            let Some(b) = tx.m.bounds(c) else {
                return false;
            };
            let (bw, bh) = (
                if b.width < 0 { 120 } else { b.width },
                if b.height < 0 { 55 } else { b.height },
            );
            b.x < x + w && x < b.x + bw && b.y < y + h && y < b.y + bh
        })
}

/// Inserts a new `<child>` where EMF writes children: after the others (it is drawn on top),
/// or, for a frame (a group or grouping at the given bounds), behind the children it overlaps.
fn insert_object(
    tx: &mut Tx,
    container: NodeId,
    xml: &str,
    frame: Option<Rect>,
) -> Result<NodeId, CommandError> {
    let doc = tx.doc();
    let before = frame
        .and_then(|f| first_overlapped(tx, container, f))
        .or_else(|| {
            schema::class_of(doc, container)
                .and_then(|c| schema::child_before(doc, container, c, "child"))
        });
    let node = tx.insert_xml(container, before, xml)?;
    let id = tx
        .doc()
        .attr_raw(node, "id")
        .unwrap_or_default()
        .to_string();
    tx.created().objects.push(id);
    Ok(node)
}

/// A top-level folder of the model by its `type` (`business`, `relations`, ...).
pub(super) fn folder(tx: &Tx, ty: FolderType) -> Result<NodeId, CommandError> {
    typed_folder(tx, ty.as_str(), ty.label())
}

fn typed_folder(tx: &Tx, ty: &str, label: &str) -> Result<NodeId, CommandError> {
    let doc = tx.doc();
    doc.elements(doc.root())
        .find(|&f| doc.name(f) == "folder" && doc.attr_raw(f, "type") == Some(ty))
        .map_or_else(|| refuse(format!("the model has no “{label}” folder")), Ok)
}

/// The Views folder's `type`.
const VIEWS: &str = "diagrams";

/// The folder `id` names, refused unless it is the Views folder or one inside it; the Views
/// folder when `id` is left out.
fn views_folder(tx: &Tx, id: Option<&str>) -> Result<NodeId, CommandError> {
    let Some(id) = id else {
        return typed_folder(tx, VIEWS, "Views");
    };
    let node = node_of(tx.m, id)?;
    let doc = tx.doc();
    let top = std::iter::once(node)
        .chain(doc.ancestors(node))
        .take_while(|&a| doc.name(a) == "folder")
        .last();
    if top.and_then(|t| doc.attr_raw(t, "type")) != Some(VIEWS) {
        return refuse(format!(
            "{} is not the Views folder or a folder in it",
            display_name(tx.m, node)
        ));
    }
    Ok(node)
}

/// `<element xsi:type="archimate:…" name="…" id="…"/>`, the name left out when empty, as EMF
/// writes a new concept or view.
fn element_xml(ty: &str, name: &str, id: &str) -> String {
    let mut xml = format!("<element xsi:type=\"archimate:{ty}\"");
    if !name.is_empty() {
        xml.push_str(&attr("name", name));
    }
    xml.push_str(&attr("id", id));
    xml.push_str("/>");
    xml
}

/// Inserts an `<element>` (a concept or view) at the end of a folder, where EMF appends it.
pub(super) fn insert_last(tx: &mut Tx, folder: NodeId, xml: &str) -> Result<NodeId, CommandError> {
    let doc = tx.doc();
    let before =
        schema::class_of(doc, folder).and_then(|c| schema::child_before(doc, folder, c, "element"));
    tx.insert_xml(folder, before, xml)
}

/// Inserts a concept (`<element>`) at the end of a folder, where EMF appends it.
pub(super) fn insert_concept(
    tx: &mut Tx,
    folder: NodeId,
    xml: &str,
) -> Result<NodeId, CommandError> {
    let node = insert_last(tx, folder, xml)?;
    let id = tx
        .doc()
        .attr_raw(node, "id")
        .unwrap_or_default()
        .to_string();
    tx.created().concepts.push(id);
    Ok(node)
}

/// Creates an element of `ty` in its default folder with the specialization `profile` or the
/// [`Preset`]'s (added on first use) and the preset's properties. It is named `name`, else
/// after its specialization `profile`, as Archi's `ArchimateDiagramModelFactory` names it, else
/// after its type: a preset's kind is shown by its label, so its name stays plain.
fn new_element(
    tx: &mut Tx,
    ty: &ElementType,
    name: Option<&str>,
    profile: Option<&str>,
    preset: Option<&Preset>,
) -> Result<NodeId, CommandError> {
    let profile = match (profile, preset) {
        (Some(_), Some(_)) => return refuse("a new element has one specialization"),
        (_, Some(p)) => {
            let wanted = NewProfile {
                name: p.profile.clone(),
                concept_type: ty.name.to_string(),
                image: p.image.clone(),
            };
            Some(find_or_add(tx, &wanted)?.0)
        }
        (p, None) => profile_for_new(tx, p)?,
    };
    let folder = folder(tx, ty.folder)?;
    let profile_name = profile
        .filter(|_| preset.is_none())
        .map(|p| tx.m.name_of(p));
    let name = one_line(name.or(profile_name.as_deref()).unwrap_or(ty.label));
    let id = tx.new_id();
    let element = insert_concept(tx, folder, &element_xml(ty.name, &name, &id))?;
    if let Some(p) = profile {
        assign(tx, element, p)?;
    }
    for d in preset.map_or(&[][..], |p| &p.properties) {
        super::properties::add(tx, &id, None, &d.key, &d.value)?;
    }
    Ok(element)
}

/// Gives a new diagram object its [`Preset`]'s fill colour and label expression.
fn style_object(tx: &mut Tx, object: NodeId, preset: Option<&Preset>) -> Result<(), CommandError> {
    let Some(p) = preset else { return Ok(()) };
    let ids = [tx.m.id(object).unwrap_or_default().into_owned()];
    if let Some(fill) = &p.fill_color {
        super::views::set_style(tx, &ids, &super::StyleEdit::FillColor(Some(fill.clone())))?;
    }
    if let Some(expression) = p.label_expression.as_deref().filter(|e| !e.is_empty()) {
        super::views::set_label_expression(tx, &ids, Some(expression))?;
    }
    Ok(())
}

/// Shows an element in a view: a new diagram object at `(x, y)` in `container`.
fn show_element(
    tx: &mut Tx,
    container: NodeId,
    element: NodeId,
    (x, y): (i32, i32),
    size: (Option<i32>, Option<i32>),
) -> Result<NodeId, CommandError> {
    let Some(e) = tx.m.element(element).copied() else {
        return refuse(format!("{} is not an element", display_name(tx.m, element)));
    };
    let (w, h) = default_size(e.ty);
    let (w, h) = (size.0.unwrap_or(w), size.1.unwrap_or(h));
    let element_id = tx
        .doc()
        .attr_raw(element, "id")
        .unwrap_or_default()
        .to_string();
    let id = tx.new_id();
    let mut xml = format!(
        "<child xsi:type=\"archimate:DiagramObject\"{}",
        attr("id", &id)
    );
    if e.ty.name == "Grouping" {
        xml.push_str(" textAlignment=\"1\"");
    }
    xml.push_str(&attr("archimateElement", &element_id));
    xml.push_str(&format!(">\n  {}\n</child>", bounds_xml(x, y, w, h)));
    let frame = (e.ty.name == "Grouping").then_some((x, y, w, h));
    insert_object(tx, container, &xml, frame)
}

/// The diagram objects and connections of `view` showing `concept`.
pub(super) fn occurrences(tx: &Tx, view: NodeId, concept: NodeId) -> Vec<NodeId> {
    tx.m.referrers(concept)
        .iter()
        .filter(|r| matches!(r.kind, RefKind::Element | RefKind::Relationship))
        .map(|r| r.from)
        .filter(|&p| {
            tx.m.object(p).map(|o| o.view) == Some(view)
                || tx.m.connection(p).map(|c| c.view) == Some(view)
        })
        .collect()
}

/// Draws a relationship in a view: a connection under `source` (an object or a connection),
/// listed in `target`'s `targetConnections`.
pub(super) fn add_connection(
    tx: &mut Tx,
    source: NodeId,
    target: NodeId,
    relationship: NodeId,
) -> Result<NodeId, CommandError> {
    let doc = tx.doc();
    let raw = |n: NodeId| doc.attr_raw(n, "id").unwrap_or_default().to_string();
    let (source_id, target_id, rel_id) = (raw(source), raw(target), raw(relationship));
    let id = tx.new_id();
    let xml = format!(
        "<sourceConnection xsi:type=\"archimate:Connection\"{}{}{}{}/>",
        attr("id", &id),
        attr("source", &source_id),
        attr("target", &target_id),
        attr("archimateRelationship", &rel_id)
    );
    let before = tx.source_connection_slot(source);
    let node = tx.insert_xml(source, before, &xml)?;
    tx.list_target(target, &id)?;
    tx.created().connections.push(id);
    Ok(node)
}

pub fn create_element(
    tx: &mut Tx,
    element_type: &str,
    name: Option<&str>,
    place: Option<&Place>,
    profile: Option<&str>,
    preset: Option<&Preset>,
) -> Result<(), CommandError> {
    let Some(ty) = metamodel::element_type(element_type) else {
        return refuse(format!("{element_type} is not an ArchiMate element type"));
    };
    let target = match place {
        Some(p) => {
            let view = archimate_view(tx, &p.view)?;
            Some(container(tx, view, p.parent.as_deref())?)
        }
        None => None,
    };
    let element = new_element(tx, ty, name, profile, preset)?;
    if let (Some(c), Some(p)) = (target, place) {
        let object = show_element(tx, c, element, (p.x, p.y), (p.width, p.height))?;
        style_object(tx, object, preset)?;
    }
    let name = tx.m.name_of(element);
    tx.label(if name.is_empty() || name == ty.label {
        format!("Create {}", ty.label)
    } else {
        format!("Create {} “{name}”", ty.label)
    });
    Ok(())
}

/// The tree's New › ArchiMate View (`TreeModelViewActionFactory`, `NewDiagramCommand`): an
/// ArchiMate view named “New ArchiMate View” (or `name`), last in `folder` (default: the Views
/// folder). Archi gives it no viewpoint.
pub fn create_view(
    tx: &mut Tx,
    folder: Option<&str>,
    name: Option<&str>,
) -> Result<(), CommandError> {
    let folder = views_folder(tx, folder)?;
    let name = one_line(name.unwrap_or(NEW_VIEW));
    let id = tx.new_id();
    let xml = element_xml("ArchimateDiagramModel", &name, &id);
    let view = insert_last(tx, folder, &xml)?;
    tx.created().views.push(id);
    tx.label(format!("Create view {}", label_name(tx.m, view, false)));
    Ok(())
}

/// Archi's name for a new view (`TreeModelViewActionFactory_1`).
const NEW_VIEW: &str = "New ArchiMate View";

pub fn add_to_view(
    tx: &mut Tx,
    concept: &str,
    place: &Place,
    connections: bool,
) -> Result<(), CommandError> {
    let node = node_of(tx.m, concept)?;
    let view = archimate_view(tx, &place.view)?;
    let what = display_name(tx.m, node);
    match tx.m.item_kind(node) {
        Some(ItemKind::Element) => {
            let c = container(tx, view, place.parent.as_deref())?;
            let object =
                show_element(tx, c, node, (place.x, place.y), (place.width, place.height))?;
            if connections {
                connect_existing(tx, view, node, object)?;
            }
        }
        Some(ItemKind::Relationship) => {
            let r = *tx.m.relationship(node).expect("a relationship");
            let (Some(s), Some(t)) = (r.source, r.target) else {
                return refuse(format!("{what} has a missing end"));
            };
            let (ss, ts) = (occurrences(tx, view, s), occurrences(tx, view, t));
            let (Some(&a), Some(&b)) = (ss.first(), ts.first()) else {
                return refuse(format!(
                    "Add {} and {} to the view first",
                    display_name(tx.m, s),
                    display_name(tx.m, t)
                ));
            };
            add_connection(tx, a, b, node)?;
        }
        Some(ItemKind::View) if node == view => {
            return refuse("A view cannot show a reference to itself");
        }
        Some(ItemKind::View) => {
            let c = container(tx, view, place.parent.as_deref())?;
            let id = tx.new_id();
            let model = tx
                .doc()
                .attr_raw(node, "id")
                .unwrap_or_default()
                .to_string();
            let xml = format!(
                "<child xsi:type=\"archimate:DiagramModelReference\"{}{}>\n  {}\n</child>",
                attr("id", &id),
                attr("model", &model),
                bounds_xml(
                    place.x,
                    place.y,
                    place.width.unwrap_or(120),
                    place.height.unwrap_or(55)
                )
            );
            insert_object(tx, c, &xml, None)?;
        }
        _ => return refuse(format!("{what} cannot be shown in a view")),
    }
    tx.label(format!("Add {} to view", label_name(tx.m, node, false)));
    Ok(())
}

/// What Archi's drop from the model tree does after adding `object` (showing `element`): a
/// connection for every relationship between the element and a concept already in the view, to
/// each object or connection showing that concept (`ArchimateDNDEditPolicy`).
fn connect_existing(
    tx: &mut Tx,
    view: NodeId,
    element: NodeId,
    object: NodeId,
) -> Result<(), CommandError> {
    for rel in tx.m.relationships_of(element) {
        let Some(r) = tx.m.relationship(rel).copied() else {
            continue;
        };
        let outgoing = r.source == Some(element);
        let Some(other) = (if outgoing { r.target } else { r.source }) else {
            continue;
        };
        for part in occurrences(tx, view, other) {
            if part == object {
                continue;
            }
            let (s, t) = if outgoing {
                (object, part)
            } else {
                (part, object)
            };
            add_connection(tx, s, t, rel)?;
        }
    }
    Ok(())
}

/// The diagram object or connection a connection may end on, with the concept it shows.
fn connectable(tx: &Tx, view: NodeId, id: &str) -> Result<(NodeId, NodeId), CommandError> {
    let node = node_of(tx.m, id)?;
    let in_view = tx.m.object(node).map(|o| o.view) == Some(view)
        || tx.m.connection(node).map(|c| c.view) == Some(view);
    if !in_view {
        return refuse(format!("{id} is not in this view"));
    }
    match tx.m.relationship_end(node) {
        Ok(concept) => Ok((node, concept)),
        Err(why) => refuse(why),
    }
}

/// Places the missing end of a new connection: an existing concept or a new element.
fn place_new_end(
    tx: &mut Tx,
    view: NodeId,
    end: &NewEnd,
) -> Result<(NodeId, NodeId), CommandError> {
    let c = container(tx, view, end.parent.as_deref())?;
    let element = match (&end.concept, &end.element_type) {
        (Some(id), _) => {
            let node = node_of(tx.m, id)?;
            if tx.m.item_kind(node) != Some(ItemKind::Element) {
                return refuse(format!("{} is not an element", display_name(tx.m, node)));
            }
            node
        }
        (None, Some(ty)) => {
            let Some(ty) = element_type(ty) else {
                return refuse(format!("{ty} is not an ArchiMate element type"));
            };
            let element = new_element(
                tx,
                ty,
                end.name.as_deref(),
                end.profile.as_deref(),
                end.preset.as_ref(),
            )?;
            let object = show_element(tx, c, element, (end.x, end.y), (end.width, end.height))?;
            style_object(tx, object, end.preset.as_ref())?;
            return Ok((object, element));
        }
        (None, None) => return refuse("the new end needs an element type or a concept"),
    };
    let object = show_element(tx, c, element, (end.x, end.y), (end.width, end.height))?;
    Ok((object, element))
}

/// Creates a relationship of `rt` from the concept `source` to `target` in the Relations folder.
/// The caller checks the rules.
pub(super) fn new_relationship(
    tx: &mut Tx,
    rt: &RelationshipType,
    source: NodeId,
    target: NodeId,
    name: Option<&str>,
) -> Result<NodeId, CommandError> {
    let relations = folder(tx, FolderType::Relations)?;
    let doc = tx.doc();
    let raw = |n: NodeId| doc.attr_raw(n, "id").unwrap_or_default().to_string();
    let (source_id, target_id) = (raw(source), raw(target));
    let id = tx.new_id();
    let mut xml = format!("<element xsi:type=\"archimate:{}\"", rt.name);
    if let Some(name) = name.map(one_line).filter(|n| !n.is_empty()) {
        xml.push_str(&attr("name", &name));
    }
    xml.push_str(&attr("id", &id));
    xml.push_str(&attr("source", &source_id));
    xml.push_str(&attr("target", &target_id));
    xml.push_str("/>");
    insert_concept(tx, relations, &xml)
}

/// What [`connect`] makes (`Command::Connect`).
pub struct Connection<'a> {
    pub view: &'a str,
    pub source: Option<&'a str>,
    pub target: Option<&'a str>,
    pub new_end: Option<&'a NewEnd>,
    pub relationship_type: &'a str,
    pub name: Option<&'a str>,
    pub profile: Option<&'a str>,
}

pub fn connect(tx: &mut Tx, c: Connection) -> Result<(), CommandError> {
    let Connection {
        view,
        source,
        target,
        new_end,
        relationship_type,
        name,
        profile,
    } = c;
    let view = archimate_view(tx, view)?;
    let ((sp, sc), (tp, tc)) = match (source, target, new_end) {
        (Some(s), Some(t), None) => (connectable(tx, view, s)?, connectable(tx, view, t)?),
        (Some(s), None, Some(end)) => {
            let s = connectable(tx, view, s)?;
            (s, place_new_end(tx, view, end)?)
        }
        (None, Some(t), Some(end)) => {
            let t = connectable(tx, view, t)?;
            (place_new_end(tx, view, end)?, t)
        }
        _ => return refuse("A connection needs a source and a target"),
    };
    let profile = profile_for_new(tx, profile)?;
    let rel = relate(tx, relationship_type, sc, tc, name)?;
    if let Some(p) = profile {
        assign(tx, rel, p)?;
    }
    add_connection(tx, sp, tp, rel).map(|_| ())
}

/// A relationship of `relationship_type` from the concept `source` to `target`, in the Relations
/// folder and on no view: the relationship matrix's empty cells (`Command::CreateRelationship`).
pub fn create_relationship(
    tx: &mut Tx,
    source: &str,
    target: &str,
    relationship_type: &str,
) -> Result<(), CommandError> {
    let (sc, _) = concept_of(tx, source)?;
    let (tc, _) = concept_of(tx, target)?;
    relate(tx, relationship_type, sc, tc, None).map(|_| ())
}

/// A new relationship of `relationship_type` from the concept `sc` to `tc`, where the ArchiMate
/// rules allow it, labelled for undo.
fn relate(
    tx: &mut Tx,
    relationship_type: &str,
    sc: NodeId,
    tc: NodeId,
    name: Option<&str>,
) -> Result<NodeId, CommandError> {
    let Some(rt) = metamodel::relationship_type(relationship_type) else {
        return refuse(format!(
            "{relationship_type} is not an ArchiMate relationship type"
        ));
    };
    if tx.m.joins_two_relationships(sc, tc) {
        return refuse("A relationship cannot join two relationships");
    }
    if let Err(refusal) = tx.m.relationship_verdict(sc, tc, rt) {
        return refuse(tx.m.explain(refusal, rt, sc, tc));
    }
    let rel = new_relationship(tx, rt, sc, tc, name)?;
    tx.label(format!(
        "Create {} relationship from {} to {}",
        rt.label,
        label_name(tx.m, sc, true),
        label_name(tx.m, tc, true)
    ));
    Ok(rel)
}

pub fn add_note(tx: &mut Tx, place: &Place, text: Option<&str>) -> Result<(), CommandError> {
    let view = archimate_view(tx, &place.view)?;
    let c = container(tx, view, place.parent.as_deref())?;
    let id = tx.new_id();
    let xml = format!(
        "<child xsi:type=\"archimate:Note\"{} textAlignment=\"1\">\n  {}\n</child>",
        attr("id", &id),
        bounds_xml(
            place.x,
            place.y,
            place.width.unwrap_or(NOTE_SIZE.0),
            place.height.unwrap_or(NOTE_SIZE.1)
        )
    );
    let note = insert_object(tx, c, &xml, None)?;
    if let Some(text) = text.filter(|t| !t.is_empty()) {
        tx.put_text_child(note, "content", text)?;
    }
    tx.label("Add note");
    Ok(())
}

pub fn add_group(tx: &mut Tx, place: &Place, name: Option<&str>) -> Result<(), CommandError> {
    let view = archimate_view(tx, &place.view)?;
    let c = container(tx, view, place.parent.as_deref())?;
    let id = tx.new_id();
    let name = one_line(name.unwrap_or("Group"));
    let mut xml = format!("<child xsi:type=\"archimate:Group\"{}", attr("id", &id));
    if !name.is_empty() {
        xml.push_str(&attr("name", &name));
    }
    let frame = (
        place.x,
        place.y,
        place.width.unwrap_or(GROUP_SIZE.0),
        place.height.unwrap_or(GROUP_SIZE.1),
    );
    xml.push_str(&format!(
        " textAlignment=\"1\">\n  {}\n</child>",
        bounds_xml(frame.0, frame.1, frame.2, frame.3)
    ));
    insert_object(tx, c, &xml, Some(frame))?;
    tx.label(if name.is_empty() || name == "Group" {
        "Add group".to_string()
    } else {
        format!("Add group “{name}”")
    });
    Ok(())
}
