//! One view as the canvas draws it: its objects with resolved bounds and styles, and its
//! connections routed the way Archi routes them (see [`crate::geometry`]). Mirrored by `ViewData`
//! in `web/src/model.ts`.

use std::collections::HashMap;

use serde::Serialize;

use crate::geometry::{self, Corner, End, Point, Rect};
use crate::metamodel::{Aspect, element_type};
use crate::model::{Model, ObjectKind, ViewKind};
use crate::query::Property;
use crate::xml::NodeId;

/// Archi's default sizes (see the module docs of [`crate::geometry`]).
pub const DEFAULT_SIZE: (i32, i32) = (120, 55);
pub const JUNCTION_SIZE: (i32, i32) = (15, 15);
pub const GROUP_SIZE: (i32, i32) = (400, 140);
pub const NOTE_SIZE: (i32, i32) = (185, 80);
/// The corner arc of rounded figures (`RoundedRectangleFigureDelegate`).
pub const ROUNDED_ARC: f64 = 20.0;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewData {
    pub id: String,
    pub name: String,
    pub kind: ViewKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub viewpoint: Option<String>,
    pub documentation: String,
    pub properties: Vec<Property>,
    /// `connectionRouterType`: 0 manual (bendpoints), 2 Manhattan (drawn with bendpoints here).
    pub router: i32,
    /// Parents before children, in document order (the drawing order).
    pub nodes: Vec<ViewNode>,
    /// Connections in document order; one that ends on another connection comes after it.
    pub connections: Vec<ViewConnection>,
    /// The extent of everything drawn, in absolute coordinates.
    pub extent: Rect,
    /// Objects of a sketch or canvas view, which are not drawn yet.
    pub unsupported_objects: usize,
}

/// Bounds relative to the parent, with default sizes resolved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Box {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Appearance attributes as stored in the file; absent means Archi's default.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Style {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill_color: Option<String>,
    /// Fill opacity, 0–255 (default 255).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alpha: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_width: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_color: Option<String>,
    /// SWT `FontData` string: `1|Arial|8.0|1|…` (version, name, height in points, style bits).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    /// 1 left, 2 centre (default), 4 right.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_alignment: Option<i32>,
    /// Objects: 0 top (default), 1 centre, 2 bottom. Connections: 0 source, 1 middle (default),
    /// 2 target.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text_position: Option<i32>,
    /// The `lineAlpha` feature: line opacity, 0–255 (default 255).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_alpha: Option<i32>,
    /// The `deriveElementLineColor` feature: an object's line is a darker shade of its fill,
    /// and `line_color` is not drawn (default true).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub derive_line_color: Option<bool>,
    /// The `gradient` feature: -1 none (default), 0 top, 1 left, 2 right, 3 bottom.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gradient: Option<i32>,
    /// Groups and notes: 0 tabbed / dog-ear (default), 1 rectangle, 2 none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_type: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewNode {
    pub id: String,
    /// The enclosing object; `None` at the top of the view.
    pub parent: Option<String>,
    pub kind: ObjectKind,
    /// The element shown (`archimateElement`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub concept: Option<String>,
    /// The element's type (`BusinessActor`), or the `xsi:type` of an unsupported object.
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub ty: Option<String>,
    /// The element's name, the group's name, the note's text or the referenced view's name.
    pub name: String,
    pub bounds: Box,
    /// Absolute position and size, for geometry and the minimap.
    pub absolute: Rect,
    /// Width or height was -1 in the file (Archi's default size).
    pub default_size: bool,
    pub style: Style,
    /// The figure `type` attribute (0 box with icon, 1 Archi's alternate figure).
    pub figure: i32,
    /// Junctions: `and` or `or`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub junction: Option<&'static str>,
    /// View references: the view referenced (`model`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view_ref: Option<String>,
    /// Groups: their documentation.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub documentation: String,
    /// The image the object draws, an archive entry, chosen as Archi does
    /// ([`Model::object_image`]): an element's specialization's image or, with the `imageSource`
    /// feature, its own; the own `imagePath` of groups, notes, view references and images.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// Where the image goes (`imagePosition`): 0–8 top-left to bottom-right row by row, 9
    /// fills the figure; Archi's default 2 (top right) resolved. Set when `image` is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_position: Option<i32>,
    /// The `iconVisible` feature when set: 1 the type's icon is drawn even with an image, 2 never
    /// (absent: only when no image is drawn).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_visible: Option<i32>,
    /// Archi's `labelExpression` feature, as stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label_expression: Option<String>,
    /// The label drawn instead of `name`: the expression rendered as Archi renders it, when it
    /// uses only what strata renders (see [`render_label`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub depth: u32,
    /// Other objects may be dropped in it ([`Model::holds_others`]).
    pub holds_others: bool,
    /// The view's viewpoint does not allow the element shown: Archi draws it ghosted
    /// ([`Model::allowed_in_view`]).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub ghost: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewConnection {
    pub id: String,
    /// A node id, or a connection id for a connection that ends on another connection.
    pub source: String,
    pub target: String,
    pub source_is_connection: bool,
    pub target_is_connection: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relationship: Option<String>,
    /// The relationship type (`ServingRelationship`), or `Connection` for a plain line.
    #[serde(rename = "type")]
    pub ty: String,
    /// The relationship's (or plain connection's) name.
    pub name: String,
    /// Archi's `labelExpression` feature, as stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label_expression: Option<String>,
    /// The label drawn instead of `name` (see [`ViewNode::label`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// As stored: offsets from the source and target centres.
    pub bendpoints: Vec<crate::model::Bendpoint>,
    /// The routed line in absolute coordinates: source anchor, bendpoints, target anchor.
    pub points: Vec<Point>,
    pub style: Style,
    /// Plain connections: line and arrow flags (`IDiagramModelConnection`).
    pub figure: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub access_type: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strength: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub directed: Option<bool>,
    /// Archi hides a connection between an object and one nested directly in it (preferences
    /// `USE_NESTED_CONNECTIONS`, `HIDDEN_RELATIONS_TYPES`: every type by default), and a
    /// connection that ends on a hidden one (`DiagramModelUtils.shouldBeHiddenConnection`).
    pub hidden: bool,
    /// The view's viewpoint does not allow the relationship or either end: drawn ghosted.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub ghost: bool,
}

/// Bounds that replace an object's stored ones while it is dragged or resized (relative to the
/// parent; a missing field keeps the stored value).
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
pub struct BoundsOverride {
    pub id: String,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

/// Bendpoints that replace a connection's stored ones while one is dragged, added or removed
/// (`BendpointsOverride` in `web/src/model.ts`): absolute view coordinates, first to last.
#[derive(Debug, Clone, PartialEq, serde::Deserialize)]
pub struct BendpointsOverride {
    pub id: String,
    pub points: Vec<Point>,
}

/// A connection's new route (`RouteUpdate` in `web/src/model.ts`).
#[derive(Debug, Clone, Serialize)]
pub struct RouteUpdate {
    pub id: String,
    pub points: Vec<Point>,
}

struct Obj {
    node: NodeId,
    parent: Option<usize>,
    kind: ObjectKind,
    raw: (i32, i32, i32, i32),
    rel: Box,
    abs: Rect,
    default_size: bool,
    depth: u32,
}

fn int_attr(m: &Model, node: NodeId, name: &str) -> Option<i32> {
    m.doc()
        .attr_raw(node, name)
        .and_then(|v| v.trim().parse().ok())
}

fn str_attr(m: &Model, node: NodeId, name: &str) -> Option<String> {
    m.doc().attr(node, name).map(|v| v.into_owned())
}

/// A `<feature name=… value=…/>` of an object (Archi's `IFeatures`).
fn feature(m: &Model, node: NodeId, name: &str) -> Option<String> {
    let doc = m.doc();
    doc.elements(node)
        .find(|&f| doc.name(f) == "feature" && doc.attr(f, "name").as_deref() == Some(name))
        .and_then(|f| doc.attr(f, "value").map(|v| v.into_owned()))
}

/// The feature holding an object's or connection's label expression (Archi's
/// `TextRenderer.FEATURE_NAME`).
pub const LABEL_EXPRESSION: &str = "labelExpression";

/// The one-click «specialization» label: the name, then the specialization in guillemets when
/// there is one.
pub const SPECIALIZATION_LABEL: &str = "${name}${if:${specialization}: «${specialization}»}";

/// Renders a label expression as Archi's `TextRenderer` does, for what strata knows:
/// `${name}`, `${specialization}` (the first specialization's name, or empty), `${if:…:…}`,
/// `${if:…:…:…}` and `${nvl:…:…}`, `\n` for a new line and the escapes `\:` and `\\`.
/// Renderers run over the text until it no longer changes, as Archi's do. `None` when the
/// expression uses anything else (the app then draws the name, rather than a half-rendered
/// label).
pub fn render_label(expression: &str, name: &str, specialization: &str) -> Option<String> {
    let mut text = expression.replace("\\n", "\n");
    for _ in 0..10 {
        let before = text.clone();
        text = text
            .replace("${name}", name)
            .replace("${specialization}", specialization);
        text = render_conditionals(&text);
        if text == before {
            break;
        }
    }
    if has_expression(&text) {
        return None;
    }
    Some(text.replace("\\:", ":").replace("\\\\", "\\"))
}

/// Whether `text` still holds an expression start: `$` and an optional prefix, then `{`.
fn has_expression(text: &str) -> bool {
    text.match_indices('$').any(|(i, _)| {
        let rest = &text[i + 1..];
        let prefix = rest.bytes().take_while(|b| b.is_ascii_lowercase()).count();
        rest[prefix..].starts_with('{')
    })
}

/// One pass of Archi's `IfRenderer`: each `${if:c:then}`, `${if:c:then:else}` and
/// `${nvl:c:alt}` whose parts hold no other expression, replaced. A condition is true when it
/// is not blank.
fn render_conditionals(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    loop {
        let start = [rest.find("${if:"), rest.find("${nvl:")]
            .into_iter()
            .flatten()
            .min();
        let Some(start) = start else {
            out.push_str(rest);
            return out;
        };
        let is_if = rest[start..].starts_with("${if:");
        let body = &rest[start + if is_if { 5 } else { 6 }..];
        // Parts split at unescaped `:`, up to an unescaped `}`.
        let mut parts = vec![String::new()];
        let mut end = None;
        let mut chars = body.char_indices();
        while let Some((i, c)) = chars.next() {
            match c {
                '\\' => {
                    let next = chars.next().map(|(_, n)| n);
                    parts.last_mut().unwrap().push('\\');
                    if let Some(n) = next {
                        parts.last_mut().unwrap().push(n);
                    }
                }
                ':' => parts.push(String::new()),
                '}' => {
                    end = Some(i + 1);
                    break;
                }
                c => parts.last_mut().unwrap().push(c),
            }
        }
        let whole = end.filter(|_| !parts.iter().any(|p| has_expression(p)));
        let value = whole.and_then(|_| match (is_if, parts.as_slice()) {
            (true, [c, then]) => Some(if c.trim().is_empty() { "" } else { then }.to_string()),
            (true, [c, then, other]) => {
                Some(if c.trim().is_empty() { other } else { then }.to_string())
            }
            (false, [c, alt]) => Some(if c.trim().is_empty() { alt } else { c }.to_string()),
            _ => None,
        });
        out.push_str(&rest[..start]);
        match (value, whole) {
            (Some(v), Some(len)) => {
                out.push_str(&v);
                rest = &body[len..];
            }
            _ => {
                // Not one Archi renders yet: keep it, and go on after its `$`.
                out.push('$');
                rest = &rest[start + 1..];
            }
        }
    }
}

/// A feature read as a number, as Archi's `getInt` reads it: `None` when absent or not one.
pub(crate) fn int_feature(m: &Model, node: NodeId, name: &str) -> Option<i32> {
    feature(m, node, name).and_then(|v| v.trim().parse().ok())
}

fn style(m: &Model, node: NodeId) -> Style {
    Style {
        fill_color: str_attr(m, node, "fillColor"),
        alpha: int_attr(m, node, "alpha"),
        line_color: str_attr(m, node, "lineColor"),
        line_width: int_attr(m, node, "lineWidth"),
        font_color: str_attr(m, node, "fontColor"),
        font: str_attr(m, node, "font"),
        text_alignment: int_attr(m, node, "textAlignment"),
        text_position: int_attr(m, node, "textPosition"),
        line_alpha: int_feature(m, node, "lineAlpha"),
        derive_line_color: feature(m, node, "deriveElementLineColor")
            .map(|v| v.trim().eq_ignore_ascii_case("true")),
        gradient: int_feature(m, node, "gradient"),
        border_type: int_attr(m, node, "borderType"),
    }
}

fn object_kind(ty: &str) -> ObjectKind {
    match ty {
        "DiagramObject" => ObjectKind::Element,
        "Group" => ObjectKind::Group,
        "Note" => ObjectKind::Note,
        "DiagramModelReference" => ObjectKind::Reference,
        _ => ObjectKind::Other,
    }
}

impl Model {
    /// A view, ready to draw. `None` when `id` is not a view.
    pub fn view(&self, id: &str) -> Option<ViewData> {
        let view = self.by_id(id)?;
        let kind = match self.type_name(view)? {
            "ArchimateDiagramModel" => ViewKind::Archimate,
            "SketchModel" => ViewKind::Sketch,
            "CanvasModel" => ViewKind::Canvas,
            _ => return None,
        };
        let doc = self.doc();
        let mut data = ViewData {
            id: id.to_string(),
            name: self.name_of(view),
            kind,
            viewpoint: str_attr(self, view, "viewpoint").filter(|v| !v.is_empty()),
            documentation: self
                .documentation(view)
                .map(|d| d.into_owned())
                .unwrap_or_default(),
            properties: self.property_list(view),
            router: self.router(view),
            nodes: Vec::new(),
            connections: Vec::new(),
            extent: Rect::new(0.0, 0.0, 0.0, 0.0),
            unsupported_objects: 0,
        };
        if kind != ViewKind::Archimate {
            data.unsupported_objects = doc
                .descendants(view)
                .filter(|&n| doc.name(n) == "child")
                .count();
            return Some(data);
        }

        let (objs, index) = self.layout(view, &HashMap::new());
        let mut extent: Option<Rect> = None;
        for o in &objs {
            extent = Some(extent.map_or(o.abs, |e| e.union(&o.abs)));
        }

        // Connections, routed in dependency order (an end on a connection needs its route).
        let (conn_nodes, conn_index) = self.connections_in(view);
        let mut routes: Vec<Option<Vec<Point>>> = vec![None; conn_nodes.len()];
        let mut hidden: Vec<Option<bool>> = vec![None; conn_nodes.len()];
        let ctx = Ctx {
            m: self,
            objs: &objs,
            index: &index,
            conns: &conn_nodes,
            conn_index: &conn_index,
            bends: &HashMap::new(),
        };
        for i in 0..conn_nodes.len() {
            ctx.route(i, &mut routes, 0);
            ctx.hidden(i, &mut hidden, 0);
        }
        // Connections whose ends could not be resolved are left out (reported as problems).
        let mut connections = Vec::with_capacity(conn_nodes.len());
        let mut placed = vec![false; conn_nodes.len()];
        // A connection ending on another must come after it, for the canvas's anchor nodes.
        fn place(
            i: usize,
            ctx: &Ctx,
            routes: &[Option<Vec<Point>>],
            hidden: &[Option<bool>],
            placed: &mut [bool],
            out: &mut Vec<ViewConnection>,
            depth: usize,
        ) {
            if placed[i] || depth > 64 {
                return;
            }
            placed[i] = true;
            let Some(points) = routes[i].clone() else {
                return;
            };
            let node = ctx.conns[i];
            for end in ["source", "target"] {
                if let Some(&j) = ctx
                    .m
                    .doc()
                    .attr_raw(node, end)
                    .and_then(|id| ctx.conn_index.get(id))
                {
                    place(j, ctx, routes, hidden, placed, out, depth + 1);
                }
            }
            out.push(ctx.connection(node, points, hidden[i].unwrap_or(false)));
        }
        for i in 0..conn_nodes.len() {
            place(i, &ctx, &routes, &hidden, &mut placed, &mut connections, 0);
        }
        for c in &connections {
            let r = Rect::around(&c.points);
            extent = Some(extent.map_or(r, |e| e.union(&r)));
        }

        data.nodes = objs
            .iter()
            .map(|o| self.view_node(o, &objs))
            .collect::<Vec<_>>();
        data.connections = connections;
        if let Some(vp) = self.viewpoint_of(view) {
            let ghost = |id: &str| self.by_id(id).is_some_and(|n| !self.allowed_by(vp, n, 0));
            for n in &mut data.nodes {
                n.ghost = ghost(&n.id);
            }
            for c in &mut data.connections {
                c.ghost = ghost(&c.id);
            }
        }
        data.extent = extent.unwrap_or(Rect::new(0.0, 0.0, 0.0, 0.0));
        Some(data)
    }

    /// The objects of a view in pre-order with resolved bounds (relative and absolute), and an
    /// index from object id. `overrides` replaces stored bounds (a drag in progress).
    fn layout(
        &self,
        view: NodeId,
        overrides: &HashMap<&str, BoundsOverride>,
    ) -> (Vec<Obj>, HashMap<String, usize>) {
        let doc = self.doc();
        // Objects in pre-order: parents before children.
        let mut objs: Vec<Obj> = Vec::new();
        let mut stack: Vec<(NodeId, Option<usize>, u32)> = doc
            .elements(view)
            .filter(|&c| doc.name(c) == "child")
            .map(|c| (c, None, 0))
            .collect();
        stack.reverse();
        while let Some((node, parent, depth)) = stack.pop() {
            let b = self.bounds(node);
            let mut raw = b.map_or((0, 0, -1, -1), |b| (b.x, b.y, b.width, b.height));
            if let Some(o) = self.id(node).and_then(|id| overrides.get(id.as_ref())) {
                raw = (
                    o.x.unwrap_or(raw.0),
                    o.y.unwrap_or(raw.1),
                    o.width.unwrap_or(raw.2),
                    o.height.unwrap_or(raw.3),
                );
            }
            let i = objs.len();
            objs.push(Obj {
                node,
                parent,
                kind: object_kind(self.type_name(node).unwrap_or("")),
                raw,
                rel: Box {
                    x: raw.0,
                    y: raw.1,
                    width: raw.2,
                    height: raw.3,
                },
                abs: Rect::new(0.0, 0.0, 0.0, 0.0),
                default_size: raw.2 < 0 || raw.3 < 0,
                depth,
            });
            let kids: Vec<_> = doc
                .elements(node)
                .filter(|&c| doc.name(c) == "child")
                .collect();
            for &k in kids.iter().rev() {
                stack.push((k, Some(i), depth + 1));
            }
        }
        // Default sizes, children first (a container grows to hold its children).
        let mut children: Vec<Vec<usize>> = vec![Vec::new(); objs.len()];
        for (i, o) in objs.iter().enumerate() {
            if let Some(p) = o.parent {
                children[p].push(i);
            }
        }
        for i in (0..objs.len()).rev() {
            let (_, _, w, h) = objs[i].raw;
            if w >= 0 && h >= 0 {
                continue;
            }
            let (mut dw, mut dh) = self.default_size(objs[i].node, objs[i].kind);
            for &c in &children[i] {
                let r = objs[c].rel;
                dw = dw.max(r.x + r.width + 10);
                dh = dh.max(r.y + r.height + 10);
            }
            if w < 0 {
                objs[i].rel.width = dw;
            }
            if h < 0 {
                objs[i].rel.height = dh;
            }
        }
        let mut index: HashMap<String, usize> = HashMap::with_capacity(objs.len());
        for i in 0..objs.len() {
            let (px, py) = objs[i]
                .parent
                .map_or((0.0, 0.0), |p| (objs[p].abs.x, objs[p].abs.y));
            let r = objs[i].rel;
            objs[i].abs = Rect::new(
                px + r.x as f64,
                py + r.y as f64,
                r.width as f64,
                r.height as f64,
            );
            if let Some(id) = self.id(objs[i].node) {
                index.insert(id.into_owned(), i);
            }
        }

        (objs, index)
    }

    /// The routes of a view's connections while objects are dragged or resized, or a
    /// connection's bendpoints are: the view laid out with `moved` bounds (relative to the
    /// parent, a missing field unchanged) and `bent` connections' bendpoints, and every
    /// connection whose route depends on them (an end on a moved object, on one nested in it,
    /// or on such a connection) routed as [`Model::view`] would. The canvas calls this every
    /// frame of a drag.
    pub fn routes(
        &self,
        id: &str,
        moved: &[BoundsOverride],
        bent: &[BendpointsOverride],
    ) -> Vec<RouteUpdate> {
        let Some(view) = self.by_id(id) else {
            return Vec::new();
        };
        let overrides: HashMap<&str, BoundsOverride> =
            moved.iter().map(|m| (m.id.as_str(), m.clone())).collect();
        self.with_ctx(view, &overrides, bent, |ctx| {
            // Objects that moved: the overridden ones and everything nested in them.
            let mut shifted = vec![false; ctx.objs.len()];
            for (i, o) in ctx.objs.iter().enumerate() {
                let own = self
                    .id(o.node)
                    .is_some_and(|id| overrides.contains_key(id.as_ref()));
                shifted[i] = own || o.parent.is_some_and(|p| shifted[p]);
            }
            // Affected connections: bent ones, and those with an end on a shifted object or on
            // an affected connection.
            let mut affected = vec![false; ctx.conns.len()];
            for &i in ctx.bends.keys() {
                affected[i] = true;
            }
            let mut changed = true;
            while changed {
                changed = false;
                for (i, &c) in ctx.conns.iter().enumerate() {
                    if affected[i] {
                        continue;
                    }
                    let hit = ["source", "target"]
                        .iter()
                        .any(|end| match ctx.end(c, end) {
                            Some(Ref::Obj(o)) => shifted[o],
                            Some(Ref::Conn(k)) => affected[k],
                            None => false,
                        });
                    if hit {
                        affected[i] = true;
                        changed = true;
                    }
                }
            }
            let mut routes: Vec<Option<Vec<Point>>> = vec![None; ctx.conns.len()];
            let mut out = Vec::new();
            for (i, &c) in ctx.conns.iter().enumerate() {
                if !affected[i] {
                    continue;
                }
                ctx.route(i, &mut routes, 0);
                if let (Some(points), Some(id)) = (routes[i].clone(), self.id(c)) {
                    out.push(RouteUpdate {
                        id: id.into_owned(),
                        points,
                    });
                }
            }
            out
        })
    }

    /// The stored form of new bendpoints for connections of `view`: each one's absolute points
    /// as offsets from its ends' reference points (see [`geometry::offsets`]), with the view as
    /// it is now and every connection in `bent` taking its new bendpoints, so a connection that
    /// ends on a bent one aims at that one's new route. `None` for an id that is not a
    /// connection of the view or has a missing end.
    pub fn bendpoint_offsets(
        &self,
        view: NodeId,
        bent: &[BendpointsOverride],
    ) -> Vec<Option<Vec<geometry::Offsets>>> {
        self.with_ctx(view, &HashMap::new(), bent, |ctx| {
            let mut routes = vec![None; ctx.conns.len()];
            bent.iter()
                .map(|b| {
                    let &i = ctx.conn_index.get(&b.id)?;
                    let (s, t) = ctx.ends(i, &mut routes, 0)?;
                    Some(stored(&b.points, &s, &t))
                })
                .collect()
        })
    }

    /// Runs `f` on `view` laid out with `moved` bounds and `bent` connections' bendpoints.
    fn with_ctx<R>(
        &self,
        view: NodeId,
        moved: &HashMap<&str, BoundsOverride>,
        bent: &[BendpointsOverride],
        f: impl FnOnce(&Ctx) -> R,
    ) -> R {
        let (objs, index) = self.layout(view, moved);
        let (conns, conn_index) = self.connections_in(view);
        let bends = bent
            .iter()
            .filter_map(|b| Some((*conn_index.get(&b.id)?, b.points.as_slice())))
            .collect();
        f(&Ctx {
            m: self,
            objs: &objs,
            index: &index,
            conns: &conns,
            conn_index: &conn_index,
            bends: &bends,
        })
    }

    /// A view's connections in document order, and their indexes by id.
    fn connections_in(&self, view: NodeId) -> (Vec<NodeId>, HashMap<String, usize>) {
        let doc = self.doc();
        let nodes: Vec<NodeId> = doc
            .descendants(view)
            .filter(|&n| doc.name(n) == "sourceConnection")
            .collect();
        let index = nodes
            .iter()
            .enumerate()
            .filter_map(|(i, &n)| self.id(n).map(|id| (id.into_owned(), i)))
            .collect();
        (nodes, index)
    }

    /// A view's `connectionRouterType`: 0 manual (bendpoints), 2 Manhattan.
    pub fn router(&self, view: NodeId) -> i32 {
        int_attr(self, view, "connectionRouterType").unwrap_or(0)
    }

    /// The size a figure takes by default, before a container grows to hold its children
    /// (`IGraphicalObjectUIProvider.getDefaultSize`). Functions and Principles drawn as their
    /// alternate figure are square (`getDefaultSquareSize`).
    pub(crate) fn default_size(&self, node: NodeId, kind: ObjectKind) -> (i32, i32) {
        match kind {
            ObjectKind::Element => {
                let ty = self
                    .doc()
                    .attr_raw(node, "archimateElement")
                    .and_then(|id| self.by_id(id))
                    .and_then(|e| self.type_name(e));
                let alternate = int_attr(self, node, "type") == Some(1);
                match ty {
                    Some("Junction") => JUNCTION_SIZE,
                    Some("Grouping") => GROUP_SIZE,
                    Some(
                        "BusinessFunction"
                        | "ApplicationFunction"
                        | "TechnologyFunction"
                        | "Principle",
                    ) if alternate => {
                        let side = DEFAULT_SIZE.0.min(DEFAULT_SIZE.1);
                        (side, side)
                    }
                    _ => DEFAULT_SIZE,
                }
            }
            ObjectKind::Group => GROUP_SIZE,
            ObjectKind::Note => NOTE_SIZE,
            ObjectKind::Reference | ObjectKind::Other => DEFAULT_SIZE,
        }
    }

    fn view_node(&self, o: &Obj, objs: &[Obj]) -> ViewNode {
        let doc = self.doc();
        let node = o.node;
        let concept = match o.kind {
            ObjectKind::Element => doc
                .attr_raw(node, "archimateElement")
                .and_then(|id| self.by_id(id)),
            _ => None,
        };
        let view_ref = match o.kind {
            ObjectKind::Reference => doc.attr_raw(node, "model").and_then(|id| self.by_id(id)),
            _ => None,
        };
        let name = match o.kind {
            ObjectKind::Element => concept.map(|c| self.name_of(c)).unwrap_or_default(),
            ObjectKind::Note => doc
                .child_named(node, "content")
                .map(|c| doc.text(c).into_owned())
                .unwrap_or_default(),
            ObjectKind::Reference => view_ref.map(|v| self.name_of(v)).unwrap_or_default(),
            _ => self.name_of(node),
        };
        let ty = match o.kind {
            ObjectKind::Element => concept.and_then(|c| self.type_name(c)).map(str::to_string),
            ObjectKind::Other => self.type_name(node).map(str::to_string),
            _ => None,
        };
        let junction = concept
            .filter(|&c| self.type_name(c) == Some("Junction"))
            .map(|c| {
                if doc.attr_raw(c, "type") == Some("or") {
                    "or"
                } else {
                    "and"
                }
            });
        let image = self.object_image(node, o.kind);
        let label_expression = feature(self, node, LABEL_EXPRESSION).filter(|e| !e.is_empty());
        let label = label_expression.as_deref().and_then(|e| {
            let spec = concept
                .and_then(|c| self.primary_profile(c))
                .map(|p| self.name_of(p))
                .unwrap_or_default();
            render_label(e, &name, &spec)
        });
        ViewNode {
            id: self.id(node).map(|s| s.into_owned()).unwrap_or_default(),
            parent: o
                .parent
                .and_then(|p| self.id(objs[p].node).map(|s| s.into_owned())),
            kind: o.kind,
            concept: concept.and_then(|c| self.id(c).map(|s| s.into_owned())),
            ty,
            name,
            bounds: o.rel,
            absolute: o.abs,
            default_size: o.default_size,
            style: style(self, node),
            figure: int_attr(self, node, "type").unwrap_or(0),
            junction,
            view_ref: view_ref.and_then(|v| self.id(v).map(|s| s.into_owned())),
            documentation: if o.kind == ObjectKind::Group {
                self.documentation(node)
                    .map(|d| d.into_owned())
                    .unwrap_or_default()
            } else {
                String::new()
            },
            image_position: image.as_ref().map(|_| {
                int_attr(self, node, "imagePosition")
                    .unwrap_or(crate::profiles::DEFAULT_IMAGE_POSITION)
            }),
            image,
            icon_visible: int_feature(self, node, "iconVisible").filter(|&v| v != 0),
            label_expression,
            label,
            depth: o.depth,
            holds_others: self.holds_others(node),
            ghost: false,
        }
    }
}

/// Absolute bendpoints in their stored form, offsets from the reference points of the ends.
fn stored(points: &[Point], s: &End, t: &End) -> Vec<geometry::Offsets> {
    let (sref, tref) = (s.reference(), t.reference());
    points
        .iter()
        .map(|&p| geometry::offsets(p, sref, tref))
        .collect()
}

struct Ctx<'a> {
    m: &'a Model,
    objs: &'a [Obj],
    index: &'a HashMap<String, usize>,
    conns: &'a [NodeId],
    conn_index: &'a HashMap<String, usize>,
    /// Bendpoints that replace stored ones, by connection index, in absolute coordinates (a
    /// drag in progress).
    bends: &'a HashMap<usize, &'a [Point]>,
}

enum Ref {
    Obj(usize),
    Conn(usize),
}

impl Ctx<'_> {
    fn end(&self, conn: NodeId, attr: &str) -> Option<Ref> {
        let id = self.m.doc().attr_raw(conn, attr)?;
        if let Some(&i) = self.index.get(id) {
            return Some(Ref::Obj(i));
        }
        self.conn_index.get(id).map(|&i| Ref::Conn(i))
    }

    /// The rounded corners Archi's anchor follows (`OrthogonalAnchor.getCornerDimension`):
    /// behaviour elements in box form, and the alternate figures of a Service (a pill) and a
    /// Value (an ellipse).
    fn corner(&self, o: &Obj) -> Corner {
        if o.kind != ObjectKind::Element {
            return Corner::SQUARE;
        }
        let Some(t) = self
            .m
            .doc()
            .attr_raw(o.node, "archimateElement")
            .and_then(|id| self.m.by_id(id))
            .and_then(|e| self.m.type_name(e))
            .and_then(element_type)
        else {
            return Corner::SQUARE;
        };
        let (w, h) = (o.abs.width, o.abs.height);
        match int_attr(self.m, o.node, "type").unwrap_or(0) {
            0 if t.aspect == Aspect::Behavior => Corner::new(ROUNDED_ARC, ROUNDED_ARC),
            1 if matches!(
                t.name,
                "BusinessService" | "ApplicationService" | "TechnologyService"
            ) =>
            {
                Corner::new(h.min((w * 8.0 / 10.0).floor()), h)
            }
            1 if t.name == "Value" => Corner::new(w, h),
            _ => Corner::SQUARE,
        }
    }

    /// What connection `i` joins, with the routes of connections it ends on.
    fn ends(
        &self,
        i: usize,
        routes: &mut [Option<Vec<Point>>],
        depth: usize,
    ) -> Option<(End, End)> {
        let node = self.conns[i];
        let end = |attr: &str, routes: &mut [Option<Vec<Point>>]| -> Option<End> {
            match self.end(node, attr)? {
                Ref::Obj(o) => Some(End::Object {
                    bounds: self.objs[o].abs,
                    corner: self.corner(&self.objs[o]),
                }),
                Ref::Conn(c) if c != i => {
                    self.route(c, routes, depth + 1);
                    routes[c].clone().map(End::Line)
                }
                Ref::Conn(_) => None,
            }
        };
        Some((end("source", routes)?, end("target", routes)?))
    }

    fn route(&self, i: usize, routes: &mut [Option<Vec<Point>>], depth: usize) {
        if routes[i].is_some() || depth > 64 {
            return;
        }
        let node = self.conns[i];
        let Some((s, t)) = self.ends(i, routes, depth) else {
            return;
        };
        let bends: Vec<_> = match self.bends.get(&i) {
            Some(points) => stored(points, &s, &t),
            None => self
                .m
                .bendpoints(node)
                .iter()
                .map(|b| (b.start_x, b.start_y, b.end_x, b.end_y))
                .collect(),
        };
        routes[i] = Some(geometry::route(&s, &t, &bends));
    }

    fn hidden(&self, i: usize, memo: &mut [Option<bool>], depth: usize) -> bool {
        if let Some(h) = memo[i] {
            return h;
        }
        if depth > 64 {
            return false;
        }
        let node = self.conns[i];
        let h = match (self.end(node, "source"), self.end(node, "target")) {
            // With the default preferences every relationship type is hidden when nested, and
            // so is a plain connection: what remains is direct nesting.
            (Some(Ref::Obj(s)), Some(Ref::Obj(t))) => {
                self.objs[s].parent == Some(t) || self.objs[t].parent == Some(s)
            }
            (Some(Ref::Conn(c)), _) if c != i => self.hidden(c, memo, depth + 1),
            (_, Some(Ref::Conn(c))) if c != i => self.hidden(c, memo, depth + 1),
            _ => false,
        };
        memo[i] = Some(h);
        h
    }

    fn connection(&self, node: NodeId, points: Vec<Point>, hidden: bool) -> ViewConnection {
        let m = self.m;
        let doc = m.doc();
        let rel = doc
            .attr_raw(node, "archimateRelationship")
            .and_then(|id| m.by_id(id));
        let rel_ty = rel.and_then(|r| m.type_name(r));
        let is_conn = |attr: &str| matches!(self.end(node, attr), Some(Ref::Conn(_)));
        let name = rel.map_or_else(|| m.name_of(node), |r| m.name_of(r));
        let label_expression = feature(m, node, LABEL_EXPRESSION).filter(|e| !e.is_empty());
        let label = label_expression.as_deref().and_then(|e| {
            let spec = rel
                .and_then(|r| m.primary_profile(r))
                .map(|p| m.name_of(p))
                .unwrap_or_default();
            render_label(e, &name, &spec)
        });
        ViewConnection {
            id: m.id(node).map(|s| s.into_owned()).unwrap_or_default(),
            source: str_attr(m, node, "source").unwrap_or_default(),
            target: str_attr(m, node, "target").unwrap_or_default(),
            source_is_connection: is_conn("source"),
            target_is_connection: is_conn("target"),
            relationship: rel.and_then(|r| m.id(r).map(|s| s.into_owned())),
            ty: rel_ty.unwrap_or("Connection").to_string(),
            name,
            label_expression,
            label,
            bendpoints: m.bendpoints(node),
            points,
            style: style(m, node),
            figure: int_attr(m, node, "type").unwrap_or(0),
            access_type: (rel_ty == Some("AccessRelationship"))
                .then(|| rel.and_then(|r| int_attr(m, r, "accessType")).unwrap_or(0)),
            strength: (rel_ty == Some("InfluenceRelationship"))
                .then(|| rel.and_then(|r| str_attr(m, r, "strength")))
                .flatten()
                .filter(|s| !s.is_empty()),
            directed: (rel_ty == Some("AssociationRelationship"))
                .then(|| rel.and_then(|r| m.doc().attr_raw(r, "directed")) == Some("true")),
            hidden,
            ghost: false,
        }
    }
}
