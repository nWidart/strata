//! Diagram commands: move and resize objects, move them into and out of others, choose their
//! figure and appearance, edit connections' bendpoints, remove objects and connections from a
//! view.

use std::collections::BTreeSet;

use serde::Deserialize;

use super::{
    BoundsChange, CommandError, NestedRelationship, Placement, Route, Tx, create, display_name,
    label_name, node_of, plural, refuse,
};
use crate::geometry::{self, Point};
use crate::metamodel::RelationshipType;
use crate::model::{ObjectKind, RefKind, ViewKind};
use crate::nesting;
use crate::schema;
use crate::view::BendpointsOverride;
use crate::xml::NodeId;

/// Sets the bounds of diagram objects. Bounds are relative to the parent object, as stored.
/// Each value equal to EMF's default (0 for `x` and `y`, -1 "default size" for `width` and
/// `height`) is removed rather than written, so moving one object changes only its `bounds`
/// line, and an object keeps its default size until it is resized.
pub fn set_bounds(tx: &mut Tx, items: &[BoundsChange], nudge: bool) -> Result<(), CommandError> {
    if items.is_empty() {
        return Ok(());
    }
    let mut nodes = Vec::with_capacity(items.len());
    for item in items {
        let node = node_of(tx.m, &item.id)?;
        if tx.doc().name(node) != "child" {
            return refuse(format!("{} is not a diagram object", item.id));
        }
        nodes.push(node);
    }
    let resized = items
        .iter()
        .any(|i| i.width.is_some() || i.height.is_some());
    for (item, &node) in items.iter().zip(&nodes) {
        put_bounds(tx, node, [item.x, item.y, item.width, item.height])?;
    }
    let verb = if resized { "Resize" } else { "Move" };
    let label = match nodes.as_slice() {
        [one] => format!("{verb} {}", label_name(tx.m, *one, false)),
        many => format!("{verb} {}", plural(many.len(), "element", "elements")),
    };
    tx.label(label);
    if nudge {
        let mut ids: Vec<&str> = items.iter().map(|i| i.id.as_str()).collect();
        ids.sort_unstable();
        tx.merge_key(format!("nudge:{}", ids.join(" ")));
    }
    Ok(())
}

/// Writes an object's bounds: `[x, y, width, height]`, each left as it is when `None`.
fn put_bounds(tx: &mut Tx, node: NodeId, values: [Option<i32>; 4]) -> Result<(), CommandError> {
    let bounds = match tx.doc().child_named(node, "bounds") {
        Some(b) => b,
        None => {
            let doc = tx.doc();
            let before = schema::class_of(doc, node)
                .and_then(|c| schema::child_before(doc, node, c, "bounds"));
            tx.insert_xml(node, before, "<bounds/>")?
        }
    };
    let [x, y, w, h] = values;
    let values = [
        ("x", x),
        ("y", y),
        ("width", w.map(|w| w.max(-1))),
        ("height", h.map(|h| h.max(-1))),
    ];
    for (name, value) in values {
        if let Some(v) = value {
            tx.put_attr(bounds, name, Some(&v.to_string()))?;
        }
    }
    Ok(())
}

/// Moves diagram objects into a container, as Archi's drop on one does
/// (`DiagramLayoutPolicy.getAddCommand`, `ArchimateContainerLayoutPolicy`): an object from
/// elsewhere goes last among the container's children (drawn on top), its lines re-indented,
/// at a position clamped to the container's top-left corner (`createAddCommand`); one already
/// there only moves. Put inside an element's box, new children get the chosen nested
/// relationships, and connections for the relationships already joining them to the parent
/// (`CreateNestedArchimateConnectionsWithDialogCommand`), in the same step.
pub fn reparent(
    tx: &mut Tx,
    view: &str,
    parent: Option<&str>,
    items: &[Placement],
    relationships: &[NestedRelationship],
) -> Result<(), CommandError> {
    if items.is_empty() {
        return refuse("nothing to move");
    }
    let view = create::archimate_view(tx, view)?;
    let target = create::container(tx, view, parent)?;
    let mut nodes = Vec::with_capacity(items.len());
    for item in items {
        let node = node_of(tx.m, &item.id)?;
        if tx.m.object(node).is_none_or(|o| o.view != view) {
            return refuse(format!("{} is not an object of this view", item.id));
        }
        if node == target || tx.doc().ancestors(target).any(|a| a == node) {
            return refuse(format!(
                "{} cannot go inside itself",
                display_name(tx.m, node)
            ));
        }
        nodes.push(node);
    }
    let moving: BTreeSet<NodeId> = nodes.iter().copied().collect();
    for &node in &nodes {
        if tx.doc().ancestors(node).any(|a| moving.contains(&a)) {
            return refuse(format!(
                "{} moves with what holds it",
                display_name(tx.m, node)
            ));
        }
    }
    let added: Vec<NodeId> = nodes
        .iter()
        .copied()
        .filter(|&n| tx.m.object(n).is_some_and(|o| o.parent != target))
        .collect();
    let nested = nested_plan(tx, target, &added, relationships)?;
    let old_parents: BTreeSet<NodeId> = added
        .iter()
        .filter_map(|&n| tx.m.object(n).map(|o| o.parent))
        .collect();
    // Each new child goes last among the children: before the same element every time.
    let doc = tx.doc();
    let before =
        schema::class_of(doc, target).and_then(|c| schema::child_before(doc, target, c, "child"));
    for (item, &node) in items.iter().zip(&nodes) {
        let (mut x, mut y) = (item.x, item.y);
        if added.contains(&node) {
            if target != view {
                (x, y) = (x.max(0), y.max(0));
            }
            tx.relocate(node, target, before)?;
        }
        put_bounds(tx, node, [Some(x), Some(y), None, None])?;
    }
    for (source, target, rel) in nested.connections {
        create::add_connection(tx, source, target, rel)?;
    }
    for (rt, source, target) in nested.relationships {
        let (sc, tc) = (
            tx.m.shown_element(source).expect("an element's box"),
            tx.m.shown_element(target).expect("an element's box"),
        );
        let rel = create::new_relationship(tx, rt, sc, tc, None)?;
        create::add_connection(tx, source, target, rel)?;
    }
    let what = match nodes.as_slice() {
        [one] => label_name(tx.m, *one, false),
        many => plural(many.len(), "object", "objects"),
    };
    let label = if target != view {
        format!("Move {what} into {}", label_name(tx.m, target, false))
    } else if let (1, Some(&from)) = (old_parents.len(), old_parents.first()) {
        format!("Move {what} out of {}", label_name(tx.m, from, false))
    } else {
        format!("Move {what}")
    };
    tx.label(label);
    Ok(())
}

/// What putting objects inside `parent` adds: connections for existing relationships, then new
/// relationships with their connections, each as `(source object, target object, ...)`.
struct NestedPlan {
    connections: Vec<(NodeId, NodeId, NodeId)>,
    relationships: Vec<(&'static RelationshipType, NodeId, NodeId)>,
}

/// Plans [`reparent`]'s nested relationships and connections before anything moves, as Archi
/// builds its sub-commands first. The chosen relationships must be among those
/// [`crate::model::Model::nested_types`] offers, at most one for each new child.
fn nested_plan(
    tx: &Tx,
    parent: NodeId,
    added: &[NodeId],
    chosen: &[NestedRelationship],
) -> Result<NestedPlan, CommandError> {
    let m = &*tx.m;
    let mut relationships = Vec::with_capacity(chosen.len());
    let mut seen = BTreeSet::new();
    for choice in chosen {
        let child = node_of(m, &choice.child)?;
        if !added.contains(&child) {
            return refuse(format!(
                "{} is not being put inside {}",
                display_name(m, child),
                display_name(m, parent)
            ));
        }
        if !seen.insert(child) {
            return refuse(format!(
                "choose one relationship for {}",
                display_name(m, child)
            ));
        }
        let Some(rt) = m
            .nested_types(parent, child)
            .into_iter()
            .find(|t| t.name == choice.relationship_type)
        else {
            return refuse(format!(
                "a {} relationship is not offered from {} to {}",
                choice.relationship_type,
                display_name(m, parent),
                display_name(m, child)
            ));
        };
        let (s, t) = if nesting::child_first(rt) {
            (child, parent)
        } else {
            (parent, child)
        };
        relationships.push((rt, s, t));
    }
    Ok(NestedPlan {
        connections: m.nested_connections(parent, added),
        relationships,
    })
}

/// Chooses the figure of diagram objects, as Archi's Figure Type section does: 0 is the box
/// with an icon, 1 the element's alternate figure. Every object must show an ArchiMate element
/// with an alternate figure ([`crate::metamodel::ElementType::alternate_figure`]). The default, 0, is written by removing `type`.
pub fn set_figure(tx: &mut Tx, ids: &[String], figure: i32) -> Result<(), CommandError> {
    if !(0..=1).contains(&figure) {
        return refuse(format!(
            "{figure} is not a figure: use 0 (box) or 1 (alternate figure)"
        ));
    }
    let mut nodes = Vec::with_capacity(ids.len());
    for id in ids {
        let node = node_of(tx.m, id)?;
        let shows =
            tx.m.object(node)
                .and_then(|o| o.target)
                .and_then(|e| tx.m.element(e))
                .map(|e| e.ty);
        match shows {
            Some(t) if t.alternate_figure => nodes.push(node),
            Some(_) => return refuse("a junction has no other figure"),
            None => return refuse(format!("{id} does not show an ArchiMate element")),
        }
    }
    for &node in &nodes {
        tx.put_attr(node, "type", Some(&figure.to_string()))?;
    }
    let label = match nodes.as_slice() {
        [one] => format!("Change the figure of {}", label_name(tx.m, *one, false)),
        many => format!(
            "Change the figure of {}",
            plural(many.len(), "element", "elements")
        ),
    };
    tx.label(label);
    Ok(())
}

/// One appearance setting of diagram objects or connections (`StyleEdit` in
/// `web/src/model.ts`), as Archi's Properties view edits it. `None` is "Default": the attribute
/// or feature is removed, as EMF drops a value equal to its default.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "key", content = "value", rename_all = "camelCase")]
pub enum StyleEdit {
    /// `fillColor`, `#rrggbb` (Archi's `FillColorCommand`).
    FillColor(Option<String>),
    /// `alpha`, the fill opacity 0–255 (default 255, `DiagramModelObjectAlphaCommand`).
    Alpha(Option<i32>),
    /// `lineColor`, `#rrggbb` (`LineColorCommand`). An object draws it only when it does not
    /// derive its line colour from its fill.
    LineColor(Option<String>),
    /// The `lineAlpha` feature, the line opacity 0–255 (default 255).
    LineAlpha(Option<i32>),
    /// `lineWidth`, 1–3 (default 1, Archi's Line Width combo).
    LineWidth(Option<i32>),
    /// The `deriveElementLineColor` feature: an object's line is a darker shade of its fill
    /// (default true).
    DeriveLineColor(Option<bool>),
    /// `font`, an SWT `FontData` string (`1|Arial|9.0|1|`).
    Font(Option<String>),
    /// `fontColor`, `#rrggbb`.
    FontColor(Option<String>),
    /// `textAlignment`: 1 left, 2 centre (default), 4 right.
    TextAlignment(Option<i32>),
    /// `textPosition`. Objects: 0 top (default), 1 centre, 2 bottom. Connections: 0 source,
    /// 1 middle, 2 target.
    TextPosition(Option<i32>),
    /// The `gradient` feature: -1 none (default), 0 top, 1 left, 2 right, 3 bottom.
    Gradient(Option<i32>),
}

/// What a diagram part offers in Archi's Properties view, after its `IObjectUIProvider`:
/// a junction only fill and line, an image only opacity and line width, a connection only
/// line, font and text.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Styled {
    Object,
    Junction,
    Image,
    Connection,
}

impl StyleEdit {
    /// Words for the undo label: "Change the fill colour of …".
    fn noun(&self) -> &'static str {
        match self {
            StyleEdit::FillColor(_) => "fill colour",
            StyleEdit::Alpha(_) => "opacity",
            StyleEdit::LineColor(_) => "line colour",
            StyleEdit::LineAlpha(_) => "line opacity",
            StyleEdit::LineWidth(_) => "line width",
            StyleEdit::DeriveLineColor(_) => "line colour",
            StyleEdit::Font(_) => "font",
            StyleEdit::FontColor(_) => "font colour",
            StyleEdit::TextAlignment(_) => "text alignment",
            StyleEdit::TextPosition(_) => "text position",
            StyleEdit::Gradient(_) => "gradient",
        }
    }

    fn applies_to(&self, part: Styled) -> bool {
        use StyleEdit::*;
        match part {
            Styled::Object => true,
            Styled::Junction => matches!(
                self,
                FillColor(_)
                    | Alpha(_)
                    | LineColor(_)
                    | LineAlpha(_)
                    | LineWidth(_)
                    | DeriveLineColor(_)
            ),
            Styled::Image => matches!(self, Alpha(_) | LineAlpha(_) | LineWidth(_)),
            Styled::Connection => matches!(
                self,
                LineColor(_)
                    | LineWidth(_)
                    | Font(_)
                    | FontColor(_)
                    | TextAlignment(_)
                    | TextPosition(_)
            ),
        }
    }
}

/// `#rrggbb` in lower case, as Archi's `ColorFactory.convertRGBToString` writes it.
fn colour(value: &Option<String>) -> Result<Option<String>, CommandError> {
    let Some(v) = value else { return Ok(None) };
    let hex = v.strip_prefix('#').unwrap_or("");
    if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return refuse(format!("{v} is not a colour: use #rrggbb"));
    }
    Ok(Some(format!("#{}", hex.to_ascii_lowercase())))
}

fn ranged(
    value: Option<i32>,
    ok: impl Fn(i32) -> bool,
    what: &str,
) -> Result<Option<String>, CommandError> {
    match value {
        None => Ok(None),
        Some(v) if ok(v) => Ok(Some(v.to_string())),
        Some(v) => refuse(format!("{v} is not a {what}")),
    }
}

/// An SWT `FontData` string: `1|name|height|style|` and optional platform data, which SWT's
/// `FontData(String)` accepts.
fn font(value: &Option<String>) -> Result<Option<String>, CommandError> {
    let Some(v) = value else { return Ok(None) };
    let parts: Vec<&str> = v.split('|').collect();
    let valid = parts.len() >= 5
        && parts[0] == "1"
        && !parts[1].trim().is_empty()
        && parts[2]
            .parse::<f32>()
            .is_ok_and(|h| h > 0.0 && h.is_finite())
        && parts[3].parse::<u8>().is_ok_and(|s| s <= 3);
    if !valid {
        return refuse(format!("{v} is not a font: use 1|name|size|style|"));
    }
    Ok(Some(v.clone()))
}

/// Sets one appearance setting of diagram objects and connections, as Archi's Fill, Line, Font
/// and Text sections do: every one is changed in one step, a value equal to Archi's default
/// is removed. Attributes go through [`Tx::put_attr`]; `lineAlpha`, `gradient` and
/// `deriveElementLineColor` are features (`<feature name=… value=…/>`), written as
/// `FeaturesEList.putString` writes them. Refused when one of them does not take it.
pub fn set_style(tx: &mut Tx, ids: &[String], edit: &StyleEdit) -> Result<(), CommandError> {
    if ids.is_empty() {
        return refuse("nothing to change");
    }
    let mut nodes = Vec::with_capacity(ids.len());
    for id in ids {
        let node = node_of(tx.m, id)?;
        let doc = tx.doc();
        let in_archimate_view = |view: NodeId| tx.m.view_kind(view) == Some(ViewKind::Archimate);
        let part = match doc.name(node) {
            "child" if tx.m.object(node).is_some_and(|o| in_archimate_view(o.view)) => {
                match tx.m.type_name(node) {
                    Some("DiagramModelImage") => Styled::Image,
                    Some("DiagramObject")
                        if tx
                            .m
                            .object(node)
                            .and_then(|o| o.target)
                            .and_then(|e| tx.m.element(e))
                            .is_some_and(|e| e.ty.name == "Junction") =>
                    {
                        Styled::Junction
                    }
                    Some("DiagramObject" | "Group" | "Note" | "DiagramModelReference") => {
                        Styled::Object
                    }
                    _ => return refuse(format!("{id} has no appearance to change")),
                }
            }
            "sourceConnection"
                if tx
                    .m
                    .connection(node)
                    .is_some_and(|c| in_archimate_view(c.view)) =>
            {
                Styled::Connection
            }
            _ => return refuse(format!("{id} is not in an ArchiMate view")),
        };
        if !edit.applies_to(part) {
            return refuse(format!(
                "{} has no {}",
                display_name(tx.m, node),
                edit.noun()
            ));
        }
        nodes.push(node);
    }
    // The attribute or feature, and the value to write (`None`: the default).
    let (attr, feature, value) = match edit {
        StyleEdit::FillColor(v) => ("fillColor", None, colour(v)?),
        StyleEdit::LineColor(v) => ("lineColor", None, colour(v)?),
        StyleEdit::FontColor(v) => ("fontColor", None, colour(v)?),
        StyleEdit::Alpha(v) => (
            "alpha",
            None,
            ranged(*v, |v| (0..=255).contains(&v), "opacity (0–255)")?,
        ),
        StyleEdit::LineWidth(v) => (
            "lineWidth",
            None,
            ranged(*v, |v| [1, 2, 3].contains(&v), "line width (1–3)")?,
        ),
        StyleEdit::Font(v) => ("font", None, font(v)?),
        StyleEdit::TextAlignment(v) => (
            "textAlignment",
            None,
            ranged(
                *v,
                |v| [1, 2, 4].contains(&v),
                "text alignment (1 left, 2 centre, 4 right)",
            )?,
        ),
        StyleEdit::TextPosition(v) => (
            "textPosition",
            None,
            ranged(*v, |v| [0, 1, 2].contains(&v), "text position (0–2)")?,
        ),
        StyleEdit::LineAlpha(v) => (
            "lineAlpha",
            Some("255"),
            ranged(*v, |v| (0..=255).contains(&v), "line opacity (0–255)")?,
        ),
        StyleEdit::Gradient(v) => (
            "gradient",
            Some("-1"),
            ranged(
                *v,
                |v| [-1, 0, 1, 2, 3].contains(&v),
                "gradient (-1 none, 0 top, 1 left, 2 right, 3 bottom)",
            )?,
        ),
        StyleEdit::DeriveLineColor(v) => (
            "deriveElementLineColor",
            Some("true"),
            v.map(|b| b.to_string()),
        ),
    };
    for &node in &nodes {
        match feature {
            None => tx.put_attr(node, attr, value.as_deref())?,
            Some(default) => put_feature(tx, node, attr, value.as_deref(), default)?,
        }
    }
    let label = match nodes.as_slice() {
        [one] => format!(
            "Change the {} of {}",
            edit.noun(),
            label_name(tx.m, *one, false)
        ),
        many => {
            let all_connections = many.iter().all(|&n| tx.doc().name(n) == "sourceConnection");
            let what = if all_connections {
                plural(many.len(), "connection", "connections")
            } else {
                plural(many.len(), "object", "objects")
            };
            format!("Change the {} of {what}", edit.noun())
        }
    };
    tx.label(label);
    Ok(())
}

/// Sets an ArchiMate view's `viewpoint`, as Archi's Viewpoint section does: an id Archi knows,
/// or empty for none (EMF's default, written by removing the attribute).
pub fn set_viewpoint(tx: &mut Tx, view: &str, viewpoint: &str) -> Result<(), CommandError> {
    let node = node_of(tx.m, view)?;
    if tx.m.view_kind(node) != Some(crate::model::ViewKind::Archimate) {
        return refuse(format!("{view} is not an ArchiMate view"));
    }
    let label = if viewpoint.is_empty() {
        format!("Remove the viewpoint of {}", label_name(tx.m, node, false))
    } else {
        let Some(vp) = crate::viewpoints::viewpoint(viewpoint) else {
            return refuse(format!("{viewpoint} is not a viewpoint"));
        };
        format!(
            "Set viewpoint of {} to {}",
            label_name(tx.m, node, false),
            vp.name
        )
    };
    tx.put_attr(node, "viewpoint", Some(viewpoint))?;
    tx.label(label);
    Ok(())
}

/// Sets a feature of a diagram object as Archi's `FeaturesEList.putString` does: a value equal
/// to `default` (or `None`) removes the `<feature>`; a new one goes after the object's other
/// features; an existing one keeps its place and changes its `value`.
fn put_feature(
    tx: &mut Tx,
    node: NodeId,
    name: &str,
    value: Option<&str>,
    default: &str,
) -> Result<(), CommandError> {
    let doc = tx.doc();
    let existing = doc
        .elements(node)
        .find(|&f| doc.name(f) == "feature" && doc.attr(f, "name").as_deref() == Some(name));
    match (existing, value.filter(|&v| v != default)) {
        (Some(f), None) => tx.detach(f),
        (None, None) => Ok(()),
        (Some(f), Some(v)) => tx.put_attr(f, "value", Some(v)),
        (None, Some(v)) => {
            let before = schema::class_of(doc, node)
                .and_then(|c| schema::child_before(doc, node, c, "feature"));
            let xml = format!(
                "<feature{}{}/>",
                create::attr("name", name),
                create::attr("value", v)
            );
            tx.insert_xml(node, before, &xml).map(|_| ())
        }
    }
}

/// Sets the label expression of diagram objects and connections (Archi's Label section, the
/// `labelExpression` feature), in one step; `None` or empty removes it. Archi offers it on
/// objects showing a concept (not a junction), groups, notes, view references and connections
/// (`TextRenderer.isSupportedObject`).
pub fn set_label_expression(
    tx: &mut Tx,
    ids: &[String],
    expression: Option<&str>,
) -> Result<(), CommandError> {
    if ids.is_empty() {
        return refuse("nothing to change");
    }
    let mut nodes = Vec::with_capacity(ids.len());
    for id in ids {
        let node = node_of(tx.m, id)?;
        let supported = match tx.doc().name(node) {
            "child" => tx.m.object(node).is_some_and(|o| match o.kind {
                ObjectKind::Element => o
                    .target
                    .and_then(|e| tx.m.element(e))
                    .is_some_and(|e| e.ty.name != "Junction"),
                ObjectKind::Group | ObjectKind::Note | ObjectKind::Reference => true,
                ObjectKind::Other => false,
            }),
            "sourceConnection" => tx.m.connection(node).is_some(),
            _ => false,
        };
        if !supported {
            return refuse(format!("{} has no label", display_name(tx.m, node)));
        }
        nodes.push(node);
    }
    for &node in &nodes {
        put_feature(tx, node, crate::view::LABEL_EXPRESSION, expression, "")?;
    }
    let what = match nodes.as_slice() {
        [one] => label_name(tx.m, *one, false),
        many => plural(many.len(), "object", "objects"),
    };
    tx.label(match expression.filter(|e| !e.is_empty()) {
        Some(_) => format!("Change the label of {what}"),
        None => format!("Remove the label expression of {what}"),
    });
    Ok(())
}

/// A connection by id, with its bendpoints in file order.
fn bent_connection(tx: &Tx, id: &str) -> Result<(NodeId, Vec<NodeId>), CommandError> {
    let node = node_of(tx.m, id)?;
    let doc = tx.doc();
    if doc.name(node) != "sourceConnection" {
        return refuse(format!("{id} is not a connection"));
    }
    let bendpoints = doc
        .elements(node)
        .filter(|&b| doc.name(b) == "bendpoint")
        .collect();
    Ok((node, bendpoints))
}

/// Refused in a view drawn with the Manhattan router, where Archi offers no bendpoint handles
/// and routes the connections itself.
fn refuse_manhattan(tx: &Tx, view: NodeId) -> Result<(), CommandError> {
    if tx.m.router(view) == 2 {
        return refuse("this view routes its connections automatically (Manhattan router)");
    }
    Ok(())
}

/// The stored form of a bendpoint at `x`, `y` on the connection `id` (see
/// [`geometry::offsets`]); refused in a Manhattan view.
fn offsets_at(tx: &Tx, id: &str, x: i32, y: i32) -> Result<geometry::Offsets, CommandError> {
    let Some(view) =
        tx.m.by_id(id)
            .and_then(|n| tx.m.connection(n))
            .map(|c| c.view)
    else {
        return refuse(format!("{id} is not a connection"));
    };
    refuse_manhattan(tx, view)?;
    let bent = BendpointsOverride {
        id: id.to_string(),
        points: vec![Point::new(x as f64, y as f64)],
    };
    match tx.m.bendpoint_offsets(view, &[bent]).pop().flatten() {
        Some(offsets) => Ok(offsets[0]),
        None => refuse("the connection is missing an end"),
    }
}

/// Where a connection's next bendpoint goes: before the first child that follows bendpoints.
fn after_bendpoints(tx: &Tx, connection: NodeId) -> Option<NodeId> {
    let doc = tx.doc();
    schema::class_of(doc, connection)
        .and_then(|c| schema::child_before(doc, connection, c, "bendpoint"))
}

/// Writes a bendpoint's offsets (EMF's defaults of 0 removed).
fn put_offsets(
    tx: &mut Tx,
    bendpoint: NodeId,
    (sx, sy, ex, ey): geometry::Offsets,
) -> Result<(), CommandError> {
    for (name, v) in BENDPOINT_ATTRS.iter().zip([sx, sy, ex, ey]) {
        tx.put_attr(bendpoint, name, Some(&v.to_string()))?;
    }
    Ok(())
}

const BENDPOINT_ATTRS: [&str; 4] = ["startX", "startY", "endX", "endY"];

/// `<bendpoint .../>` with these offsets; values of 0 are EMF's default and are not written.
pub(super) fn bendpoint_xml((sx, sy, ex, ey): geometry::Offsets) -> String {
    let attrs: String = BENDPOINT_ATTRS
        .iter()
        .zip([sx, sy, ex, ey])
        .filter(|&(_, v)| v != 0)
        .map(|(name, v)| format!(" {name}=\"{v}\""))
        .collect();
    format!("<bendpoint{attrs}/>")
}

/// Adds a bendpoint at `index` (Archi's `CreateBendpointCommand`).
pub fn create_bendpoint(
    tx: &mut Tx,
    id: &str,
    index: usize,
    x: i32,
    y: i32,
) -> Result<(), CommandError> {
    let (node, bendpoints) = bent_connection(tx, id)?;
    if index > bendpoints.len() {
        return refuse(format!(
            "the connection has {} bendpoints",
            bendpoints.len()
        ));
    }
    let offsets = offsets_at(tx, id, x, y)?;
    let before = match bendpoints.get(index) {
        Some(&b) => Some(b),
        None => after_bendpoints(tx, node),
    };
    tx.insert_xml(node, before, &bendpoint_xml(offsets))?;
    tx.label(format!(
        "Add a bendpoint to {}",
        label_name(tx.m, node, false)
    ));
    Ok(())
}

/// Moves bendpoint `index` (Archi's `MoveBendpointCommand`).
pub fn move_bendpoint(
    tx: &mut Tx,
    id: &str,
    index: usize,
    x: i32,
    y: i32,
) -> Result<(), CommandError> {
    let (node, bendpoints) = bent_connection(tx, id)?;
    let Some(&b) = bendpoints.get(index) else {
        return refuse(format!("the connection has no bendpoint {index}"));
    };
    let offsets = offsets_at(tx, id, x, y)?;
    put_offsets(tx, b, offsets)?;
    tx.label(format!(
        "Move a bendpoint of {}",
        label_name(tx.m, node, false)
    ));
    Ok(())
}

/// Removes bendpoint `index` (Archi's `DeleteBendpointCommand`).
pub fn delete_bendpoint(tx: &mut Tx, id: &str, index: usize) -> Result<(), CommandError> {
    let (node, bendpoints) = bent_connection(tx, id)?;
    let Some(&b) = bendpoints.get(index) else {
        return refuse(format!("the connection has no bendpoint {index}"));
    };
    tx.detach(b)?;
    tx.label(format!(
        "Remove a bendpoint from {}",
        label_name(tx.m, node, false)
    ));
    Ok(())
}

/// Removes every bendpoint of the connections (Archi's `DeleteBendpointsAction`). Connections
/// without bendpoints are skipped; refused when none has any.
pub fn delete_bendpoints(tx: &mut Tx, ids: &[String]) -> Result<(), CommandError> {
    let mut bent = Vec::new();
    for id in ids {
        let (node, bendpoints) = bent_connection(tx, id)?;
        if !bendpoints.is_empty() {
            bent.push((node, bendpoints));
        }
    }
    if bent.is_empty() {
        return refuse("no bendpoints to remove");
    }
    for (_, bendpoints) in &bent {
        for &b in bendpoints {
            tx.detach(b)?;
        }
    }
    let label = match bent.as_slice() {
        [(one, _)] => format!("Remove the bendpoints of {}", label_name(tx.m, *one, false)),
        many => format!(
            "Remove the bendpoints of {}",
            plural(many.len(), "connection", "connections")
        ),
    };
    tx.label(label);
    Ok(())
}

/// Places a view's objects and routes its connections as an automatic layout computed them
/// (the app runs ELK), in one step. `bounds` are written as [`set_bounds`] writes them;
/// each of `routes` replaces a connection's bendpoints with its `points`, absolute view
/// coordinates stored as offsets from the new bounds (an empty list makes it straight). The
/// connection's existing `<bendpoint>` elements are reused in order, so only what changes is
/// written, and laying out a laid-out view changes nothing. Bendpoints are refused in a view
/// drawn with the Manhattan router, as for a drag.
pub fn apply_layout(
    tx: &mut Tx,
    view: &str,
    bounds: &[BoundsChange],
    routes: &[Route],
) -> Result<(), CommandError> {
    let view_node = create::archimate_view(tx, view)?;
    let mut objects = Vec::with_capacity(bounds.len());
    for item in bounds {
        let node = node_of(tx.m, &item.id)?;
        if tx.m.object(node).is_none_or(|o| o.view != view_node) {
            return refuse(format!("{} is not an object of this view", item.id));
        }
        objects.push(node);
    }
    let mut connections = Vec::with_capacity(routes.len());
    for route in routes {
        let (node, bendpoints) = bent_connection(tx, &route.id)?;
        if tx.m.connection(node).is_none_or(|c| c.view != view_node) {
            return refuse(format!("{} is not a connection of this view", route.id));
        }
        connections.push((node, bendpoints));
    }
    if routes.iter().any(|r| !r.points.is_empty()) {
        refuse_manhattan(tx, view_node)?;
    }
    for (item, &node) in bounds.iter().zip(&objects) {
        put_bounds(tx, node, [item.x, item.y, item.width, item.height])?;
    }
    // Offsets from the objects' new places, so every route is worked out before any is written.
    let bent: Vec<BendpointsOverride> = routes
        .iter()
        .map(|r| BendpointsOverride {
            id: r.id.clone(),
            points: r
                .points
                .iter()
                .map(|p| Point::new(p.x as f64, p.y as f64))
                .collect(),
        })
        .collect();
    let offsets = tx.m.bendpoint_offsets(view_node, &bent);
    for ((route, (node, existing)), offsets) in routes.iter().zip(&connections).zip(offsets) {
        let Some(offsets) = offsets else {
            return refuse(format!("{} is missing an end", route.id));
        };
        put_bendpoints(tx, *node, existing, &offsets)?;
    }
    tx.label(format!("Lay out {}", label_name(tx.m, view_node, false)));
    Ok(())
}

/// Gives a connection exactly these bendpoints: its `existing` ones changed in place first,
/// then the difference added or removed at the end.
fn put_bendpoints(
    tx: &mut Tx,
    node: NodeId,
    existing: &[NodeId],
    offsets: &[geometry::Offsets],
) -> Result<(), CommandError> {
    for (&b, &o) in existing.iter().zip(offsets) {
        put_offsets(tx, b, o)?;
    }
    for &b in existing.iter().skip(offsets.len()) {
        tx.detach(b)?;
    }
    let before = after_bendpoints(tx, node);
    for &o in offsets.iter().skip(existing.len()) {
        tx.insert_xml(node, before, &bendpoint_xml(o))?;
    }
    Ok(())
}

/// What removing `ids` from their views takes away: the objects with everything nested in
/// them, and every connection attached to a removed object or connection (connections can end
/// on connections), transitively.
pub fn removal_set(tx: &Tx, nodes: &[NodeId]) -> BTreeSet<NodeId> {
    let doc = tx.doc();
    let mut removed: BTreeSet<NodeId> = BTreeSet::new();
    let mut work: Vec<NodeId> = Vec::new();
    for &n in nodes {
        for d in std::iter::once(n).chain(doc.descendants(n)) {
            if matches!(doc.name(d), "child" | "sourceConnection") && removed.insert(d) {
                work.push(d);
            }
        }
    }
    while let Some(n) = work.pop() {
        for r in tx.m.referrers(n) {
            if matches!(
                r.kind,
                RefKind::ConnectionSource | RefKind::ConnectionTarget
            ) {
                for d in std::iter::once(r.from).chain(doc.descendants(r.from)) {
                    if matches!(doc.name(d), "child" | "sourceConnection") && removed.insert(d) {
                        work.push(d);
                    }
                }
            }
        }
    }
    removed
}

/// Removes a set of diagram objects and connections (closed under [`removal_set`]): connections
/// leave the `targetConnections` list of a target that stays, then the outermost removed
/// elements are detached (their contents go with them).
pub fn remove_parts(tx: &mut Tx, removed: &BTreeSet<NodeId>) -> Result<(), CommandError> {
    // targetConnections of targets that stay: drop the removed connections' ids.
    let mut targets: Vec<(NodeId, Vec<String>)> = Vec::new();
    for &c in removed {
        let doc = tx.doc();
        if doc.name(c) != "sourceConnection" {
            continue;
        }
        let Some(target) = doc.attr_raw(c, "target").and_then(|id| tx.m.by_id(id)) else {
            continue;
        };
        if removed.contains(&target) {
            continue;
        }
        let Some(id) = doc.attr_raw(c, "id") else {
            continue;
        };
        match targets.iter_mut().find(|(t, _)| *t == target) {
            Some((_, ids)) => ids.push(id.to_string()),
            None => targets.push((target, vec![id.to_string()])),
        }
    }
    for (target, gone) in targets {
        let gone: Vec<&str> = gone.iter().map(String::as_str).collect();
        tx.unlist_targets(target, &gone)?;
    }
    let doc = tx.doc();
    let outermost: Vec<NodeId> = removed
        .iter()
        .copied()
        .filter(|&n| !doc.ancestors(n).any(|a| removed.contains(&a)))
        .collect();
    for n in outermost {
        tx.detach(n)?;
    }
    Ok(())
}

/// Removes diagram objects and connections from their views (not from the model).
pub fn remove_from_view(tx: &mut Tx, ids: &[String], cut: bool) -> Result<(), CommandError> {
    let mut nodes = Vec::new();
    for id in ids {
        let node = node_of(tx.m, id)?;
        if !matches!(tx.doc().name(node), "child" | "sourceConnection") {
            return refuse(format!("{id} is not in a view"));
        }
        nodes.push(node);
    }
    if nodes.is_empty() {
        return Ok(());
    }
    let label = match (nodes.as_slice(), cut) {
        ([one], false) => format!("Remove {} from view", label_name(tx.m, *one, false)),
        (many, false) => format!(
            "Remove {} from view",
            plural(many.len(), "element", "elements")
        ),
        ([one], true) => format!("Cut {}", label_name(tx.m, *one, false)),
        (many, true) => format!("Cut {}", plural(many.len(), "element", "elements")),
    };
    let removed = removal_set(tx, &nodes);
    remove_parts(tx, &removed)?;
    tx.label(label);
    Ok(())
}
