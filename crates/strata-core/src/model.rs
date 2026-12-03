//! The semantic index over a [`Document`]: what each node means in Archi's model.
//!
//! The index holds node ids only, never copies of text, so it stays small next to the arena.
//! Names, documentation and properties are read from the document on demand. Anything the
//! index does not know (unknown tags, unknown `xsi:type`s, extra attributes) is skipped here
//! and kept in the document, so it saves unchanged.

use std::borrow::Cow;
use std::fmt;

use serde::Serialize;

use crate::metamodel::{ElementType, RelationshipType, element_type, relationship_type};
use crate::xml::{Document, NodeId, ParseError};

/// Why a file could not be opened as a model.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoadError {
    /// A ZIP archive (a model saved with images). Not supported yet.
    Archive,
    Xml(ParseError),
    /// The root element is not `archimate:model`.
    NotAModel(String),
    /// The `version` attribute is before 4.0.0 (ArchiMate 2.x), missing or unreadable.
    Version(Option<String>),
}

impl fmt::Display for LoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LoadError::Archive => write!(
                f,
                "this is an archive model (a ZIP file holding the model and its images); the \
                 archive format is not supported yet"
            ),
            LoadError::Xml(e) => write!(f, "not a readable model: {e}"),
            LoadError::NotAModel(root) => write!(
                f,
                "not an Archi model: the root element is `<{root}>`, expected `<archimate:model>`"
            ),
            LoadError::Version(Some(v)) => write!(
                f,
                "model version {v} is older than 4.0.0 (ArchiMate 2.x); open and save it in \
                 Archi 4 or later first"
            ),
            LoadError::Version(None) => write!(
                f,
                "the model has no readable version (so it predates Archi 4); open and save it \
                 in Archi 4 or later first"
            ),
        }
    }
}

impl std::error::Error for LoadError {}

impl From<ParseError> for LoadError {
    fn from(e: ParseError) -> LoadError {
        LoadError::Xml(e)
    }
}

/// True for a ZIP file: Archi's archive format, a model with images.
pub fn is_archive(bytes: &[u8]) -> bool {
    bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06")
}

/// A version string as a number, the way Archi compares them (`StringUtils.versionNumberAsInt`):
/// `major << 16 | minor << 8 | patch`, and 0 when missing or unreadable.
pub fn version_number(version: &str) -> u32 {
    let parts: Vec<_> = version.split('.').collect();
    if parts.is_empty() || parts.len() > 3 {
        return 0;
    }
    let mut n = 0u32;
    for (i, p) in parts.iter().enumerate() {
        let Ok(v) = p.parse::<u32>() else { return 0 };
        n = n.saturating_add(v.saturating_mul(1 << (16 - 8 * i)));
    }
    n
}

/// The oldest model version opened: Archi converts anything older with `Archimate2To3Handler`.
pub const MIN_VERSION: &str = "4.0.0";
/// The version the Archi release this was built against writes (`ModelVersion.VERSION`).
pub const ARCHI_VERSION: &str = "5.0.0";

/// A folder: one of the top-level typed folders (`type="business"`, ...) or a user folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Folder {
    pub node: NodeId,
    /// The parent folder; `None` for top-level folders.
    pub parent: Option<NodeId>,
    /// True for a top-level folder with a `type`.
    pub typed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Element {
    pub node: NodeId,
    pub ty: &'static ElementType,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Relationship {
    pub node: NodeId,
    pub ty: &'static RelationshipType,
    /// Resolved `source` and `target` (an element or a relationship); `None` when dangling.
    pub source: Option<NodeId>,
    pub target: Option<NodeId>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ViewKind {
    /// `archimate:ArchimateDiagramModel`
    Archimate,
    /// `archimate:SketchModel`
    Sketch,
    /// `canvas:CanvasModel`
    Canvas,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct View {
    pub node: NodeId,
    pub kind: ViewKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ObjectKind {
    /// `archimate:DiagramObject`: a box showing an element.
    Element,
    /// `archimate:Group`
    Group,
    /// `archimate:Note`
    Note,
    /// `archimate:DiagramModelReference`: a box linking to another view.
    Reference,
    /// Sketch and canvas objects, and unknown `child` types.
    Other,
}

/// A `<child>` of a view or of another diagram object.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DiagramObject {
    pub node: NodeId,
    pub view: NodeId,
    /// The view or the enclosing diagram object.
    pub parent: NodeId,
    pub kind: ObjectKind,
    /// The element shown (`archimateElement`) or the view referenced (`model`).
    pub target: Option<NodeId>,
}

/// A `<sourceConnection>`, stored under its source (an object or another connection).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Connection {
    pub node: NodeId,
    pub view: NodeId,
    pub source: Option<NodeId>,
    pub target: Option<NodeId>,
    /// `archimateRelationship`, for connections in ArchiMate views.
    pub relationship: Option<NodeId>,
}

/// A specialization (`<profile>` under the model root).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Profile {
    pub node: NodeId,
}

/// How one node refers to another.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RefKind {
    /// A relationship's `source`.
    Source,
    /// A relationship's `target`.
    Target,
    /// A diagram object's `archimateElement`.
    Element,
    /// A connection's `archimateRelationship`.
    Relationship,
    /// A view reference's `model`.
    ViewReference,
    /// A connection's `source`.
    ConnectionSource,
    /// A connection's `target`.
    ConnectionTarget,
    /// A concept's `profiles`.
    Profile,
}

/// `from` refers to `target`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ref {
    pub target: NodeId,
    pub from: NodeId,
    pub kind: RefKind,
}

/// A diagram object's `<bounds>`, relative to its parent. Missing values take the EMF
/// defaults: 0 for `x` and `y`, -1 (use the default size) for `width` and `height`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// A `<bendpoint>`: offsets from the source and target centres.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bendpoint {
    pub start_x: i32,
    pub start_y: i32,
    pub end_x: i32,
    pub end_y: i32,
}

/// Counts of what the index found.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub folders: usize,
    pub elements: usize,
    pub relationships: usize,
    pub views: usize,
    pub sketch_views: usize,
    pub canvas_views: usize,
    /// `DiagramObject`s only; groups, notes and view references are counted apart.
    pub diagram_objects: usize,
    pub groups: usize,
    pub notes: usize,
    pub view_references: usize,
    /// Sketch and canvas objects, and unknown diagram children.
    pub other_objects: usize,
    pub connections: usize,
    pub bendpoints: usize,
    pub properties: usize,
    pub documentation: usize,
    pub profiles: usize,
    /// `<element>`s whose `xsi:type` is not a known concept or view.
    pub unknown: usize,
    /// References whose id matches no node.
    pub dangling: usize,
    /// Ids used by more than one node.
    pub duplicate_ids: usize,
}

impl Stats {
    /// Each count with a label, in display order.
    pub fn rows(&self) -> [(&'static str, usize); 19] {
        [
            ("folders", self.folders),
            ("elements", self.elements),
            ("relationships", self.relationships),
            ("views", self.views),
            ("sketch views", self.sketch_views),
            ("canvas views", self.canvas_views),
            ("diagram objects", self.diagram_objects),
            ("groups", self.groups),
            ("notes", self.notes),
            ("view references", self.view_references),
            ("other objects", self.other_objects),
            ("connections", self.connections),
            ("bendpoints", self.bendpoints),
            ("properties", self.properties),
            ("documentation", self.documentation),
            ("profiles", self.profiles),
            ("unknown elements", self.unknown),
            ("dangling references", self.dangling),
            ("duplicate ids", self.duplicate_ids),
        ]
    }
}

/// What the app shows first after opening a model.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub name: String,
    pub version: String,
    pub stats: Stats,
}

/// A loaded model: the lossless document and the index over it.
#[derive(Debug)]
pub struct Model {
    doc: Document,
    /// Nodes with an `id`, sorted by id.
    ids: Vec<NodeId>,
    pub folders: Vec<Folder>,
    pub elements: Vec<Element>,
    pub relationships: Vec<Relationship>,
    pub views: Vec<View>,
    pub objects: Vec<DiagramObject>,
    pub connections: Vec<Connection>,
    pub profiles: Vec<Profile>,
    /// `<element>`s with an unknown `xsi:type`; kept, not interpreted.
    pub unknown: Vec<NodeId>,
    /// Every resolved reference, sorted by target.
    refs: Vec<Ref>,
    /// References whose id matches no node: the referring node, how it refers, the missing id.
    pub dangling: Vec<(NodeId, RefKind, String)>,
    /// Ids used by more than one node: the id and every node using it.
    pub duplicates: Vec<(String, Vec<NodeId>)>,
    stats: Stats,
}

#[derive(Default)]
struct Index {
    folders: Vec<Folder>,
    elements: Vec<Element>,
    relationships: Vec<Relationship>,
    views: Vec<View>,
    objects: Vec<DiagramObject>,
    connections: Vec<Connection>,
    profiles: Vec<Profile>,
    unknown: Vec<NodeId>,
}

/// The node whose raw `id` is `raw_id`, by binary search over the sorted id list.
fn lookup(doc: &Document, ids: &[NodeId], raw_id: &str) -> Option<NodeId> {
    ids.binary_search_by(|&n| doc.attr_raw(n, "id").unwrap_or("").cmp(raw_id))
        .ok()
        .map(|i| ids[i])
}

/// The view a diagram node belongs to: its nearest `<element>` ancestor.
fn view_of(doc: &Document, node: NodeId) -> Option<NodeId> {
    doc.ancestors(node).find(|&a| doc.name(a) == "element")
}

fn num(doc: &Document, node: NodeId, name: &str, default: i32) -> i32 {
    doc.attr_raw(node, name)
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(default)
}

impl Model {
    /// Opens a model from a file's bytes: refuses archives, malformed XML, non-models and
    /// models older than 4.0.0.
    pub fn load(bytes: Vec<u8>) -> Result<Model, LoadError> {
        if is_archive(&bytes) {
            return Err(LoadError::Archive);
        }
        Model::index(Document::parse(bytes)?)
    }

    /// Builds the index over a parsed document.
    pub fn index(doc: Document) -> Result<Model, LoadError> {
        let root = doc.root();
        if doc.local_name(root) != "model" {
            return Err(LoadError::NotAModel(doc.name(root).to_string()));
        }
        let version = doc.attr(root, "version").map(Cow::into_owned);
        if version
            .as_deref()
            .is_none_or(|v| version_number(v) < version_number(MIN_VERSION))
        {
            return Err(LoadError::Version(
                version.filter(|v| version_number(v) > 0),
            ));
        }
        let mut m = Model {
            doc,
            ids: Vec::new(),
            folders: Vec::new(),
            elements: Vec::new(),
            relationships: Vec::new(),
            views: Vec::new(),
            objects: Vec::new(),
            connections: Vec::new(),
            profiles: Vec::new(),
            unknown: Vec::new(),
            refs: Vec::new(),
            dangling: Vec::new(),
            duplicates: Vec::new(),
            stats: Stats::default(),
        };
        m.build_ids();
        m.build_index();
        Ok(m)
    }

    fn build_ids(&mut self) {
        let doc = &self.doc;
        let mut ids: Vec<(&str, NodeId)> = doc
            .descendants(NodeId::DOCUMENT)
            .filter_map(|n| doc.attr_raw(n, "id").map(|id| (id, n)))
            .collect();
        ids.sort_unstable();
        let mut duplicates: Vec<(String, Vec<NodeId>)> = Vec::new();
        for w in ids.windows(2) {
            if w[0].0 == w[1].0 {
                match duplicates.last_mut() {
                    Some((id, nodes)) if id == w[0].0 => nodes.push(w[1].1),
                    _ => duplicates.push((w[0].0.to_string(), vec![w[0].1, w[1].1])),
                }
            }
        }
        let mut dups = 0;
        ids.dedup_by(|b, a| {
            let same = a.0 == b.0;
            dups += usize::from(same);
            same
        });
        self.stats.duplicate_ids = dups;
        self.duplicates = duplicates;
        self.ids = ids.into_iter().map(|(_, n)| n).collect();
    }

    fn build_index(&mut self) {
        let doc = &self.doc;
        let ids = &self.ids;
        let root = doc.root();
        let mut ix = Index::default();
        let mut s = Stats {
            duplicate_ids: self.stats.duplicate_ids,
            ..Stats::default()
        };
        let mut refs = Vec::new();
        let mut dangling = Vec::new();
        let mut resolve = |from: NodeId, id: &str, kind: RefKind| -> Option<NodeId> {
            let target = lookup(doc, ids, id);
            match target {
                Some(target) => refs.push(Ref { target, from, kind }),
                None => {
                    s.dangling += 1;
                    dangling.push((from, kind, id.to_string()));
                }
            }
            target
        };
        let attr_ref = |resolve: &mut dyn FnMut(NodeId, &str, RefKind) -> Option<NodeId>,
                        node: NodeId,
                        attr: &str,
                        kind: RefKind| {
            doc.attr_raw(node, attr)
                .and_then(|id| resolve(node, id, kind))
        };
        let mut bendpoints = 0;
        let mut properties = 0;
        let mut documentation = 0;
        for node in doc.descendants(root) {
            let parent = doc.parent(node).expect("descendants have parents");
            let ty = || {
                doc.attr_raw(node, "xsi:type")
                    .map(crate::xml::tree::local)
                    .unwrap_or("")
            };
            match doc.name(node) {
                "folder" => ix.folders.push(Folder {
                    node,
                    parent: (doc.name(parent) == "folder").then_some(parent),
                    typed: parent == root && doc.attr_raw(node, "type").is_some(),
                }),
                "element" => {
                    let t = ty();
                    if let Some(ty) = element_type(t) {
                        ix.elements.push(Element { node, ty });
                    } else if let Some(ty) = relationship_type(t) {
                        let source = attr_ref(&mut resolve, node, "source", RefKind::Source);
                        let target = attr_ref(&mut resolve, node, "target", RefKind::Target);
                        ix.relationships.push(Relationship {
                            node,
                            ty,
                            source,
                            target,
                        });
                    } else {
                        let kind = match t {
                            "ArchimateDiagramModel" => Some(ViewKind::Archimate),
                            "SketchModel" => Some(ViewKind::Sketch),
                            "CanvasModel" => Some(ViewKind::Canvas),
                            _ => None,
                        };
                        match kind {
                            Some(kind) => ix.views.push(View { node, kind }),
                            None => ix.unknown.push(node),
                        }
                    }
                    for id in doc
                        .attr_raw(node, "profiles")
                        .unwrap_or("")
                        .split_whitespace()
                    {
                        resolve(node, id, RefKind::Profile);
                    }
                }
                "child" => {
                    let Some(view) = view_of(doc, node) else {
                        continue;
                    };
                    let (kind, target) = match ty() {
                        "DiagramObject" => (
                            ObjectKind::Element,
                            attr_ref(&mut resolve, node, "archimateElement", RefKind::Element),
                        ),
                        "Group" => (ObjectKind::Group, None),
                        "Note" => (ObjectKind::Note, None),
                        "DiagramModelReference" => (
                            ObjectKind::Reference,
                            attr_ref(&mut resolve, node, "model", RefKind::ViewReference),
                        ),
                        _ => (ObjectKind::Other, None),
                    };
                    ix.objects.push(DiagramObject {
                        node,
                        view,
                        parent,
                        kind,
                        target,
                    });
                }
                "sourceConnection" => {
                    let Some(view) = view_of(doc, node) else {
                        continue;
                    };
                    let source = attr_ref(&mut resolve, node, "source", RefKind::ConnectionSource);
                    let target = attr_ref(&mut resolve, node, "target", RefKind::ConnectionTarget);
                    let relationship = attr_ref(
                        &mut resolve,
                        node,
                        "archimateRelationship",
                        RefKind::Relationship,
                    );
                    ix.connections.push(Connection {
                        node,
                        view,
                        source,
                        target,
                        relationship,
                    });
                }
                "bendpoint" => bendpoints += 1,
                "property" => properties += 1,
                "documentation" => documentation += 1,
                "profile" if parent == root => ix.profiles.push(Profile { node }),
                _ => {}
            }
        }
        refs.sort_unstable_by_key(|r| (r.target, r.from, r.kind));
        s.bendpoints = bendpoints;
        s.properties = properties;
        s.documentation = documentation;
        s.folders = ix.folders.len();
        s.elements = ix.elements.len();
        s.relationships = ix.relationships.len();
        let views = |k| ix.views.iter().filter(|v| v.kind == k).count();
        s.views = views(ViewKind::Archimate);
        s.sketch_views = views(ViewKind::Sketch);
        s.canvas_views = views(ViewKind::Canvas);
        let count = |k| ix.objects.iter().filter(|o| o.kind == k).count();
        s.diagram_objects = count(ObjectKind::Element);
        s.groups = count(ObjectKind::Group);
        s.notes = count(ObjectKind::Note);
        s.view_references = count(ObjectKind::Reference);
        s.other_objects = count(ObjectKind::Other);
        s.connections = ix.connections.len();
        s.profiles = ix.profiles.len();
        s.unknown = ix.unknown.len();
        self.stats = s;
        self.refs = refs;
        self.dangling = dangling;
        self.folders = ix.folders;
        self.elements = ix.elements;
        self.relationships = ix.relationships;
        self.views = ix.views;
        self.objects = ix.objects;
        self.connections = ix.connections;
        self.profiles = ix.profiles;
        self.unknown = ix.unknown;
    }

    pub fn doc(&self) -> &Document {
        &self.doc
    }

    pub fn into_document(self) -> Document {
        self.doc
    }

    /// The file's bytes; identical to the loaded bytes when nothing was edited.
    pub fn save(&self) -> Vec<u8> {
        self.doc.save()
    }

    pub fn stats(&self) -> Stats {
        self.stats
    }

    pub fn summary(&self) -> Summary {
        Summary {
            name: self.name().unwrap_or_default().into_owned(),
            version: self.version().into_owned(),
            stats: self.stats,
        }
    }

    pub fn root(&self) -> NodeId {
        self.doc.root()
    }

    /// The model's `version` attribute (checked to be at least 4.0.0 on load).
    pub fn version(&self) -> Cow<'_, str> {
        self.doc.attr(self.root(), "version").unwrap_or_default()
    }

    /// True when a newer Archi than the one this was built against wrote the file. It opens,
    /// but may hold features this version does not know (they are kept on save).
    pub fn is_newer_than_archi(&self) -> bool {
        version_number(&self.version()) > version_number(ARCHI_VERSION)
    }

    /// The model's name, or a node's `name` attribute.
    pub fn name(&self) -> Option<Cow<'_, str>> {
        self.doc.attr(self.root(), "name")
    }

    /// The node with this id.
    pub fn by_id(&self, id: &str) -> Option<NodeId> {
        lookup(&self.doc, &self.ids, &crate::xml::escape_attr(id, b'"'))
    }

    pub fn id(&self, node: NodeId) -> Option<Cow<'_, str>> {
        self.doc.attr(node, "id")
    }

    /// The `xsi:type` without its prefix (`BusinessActor`).
    pub fn type_name(&self, node: NodeId) -> Option<&str> {
        self.doc
            .attr_raw(node, "xsi:type")
            .map(crate::xml::tree::local)
    }

    /// Documentation of a concept, view, folder or diagram object; the model's `purpose`.
    pub fn documentation(&self, node: NodeId) -> Option<Cow<'_, str>> {
        let tag = if node == self.root() {
            "purpose"
        } else {
            "documentation"
        };
        self.doc.child_named(node, tag).map(|d| self.doc.text(d))
    }

    /// `<property key value>` children, in order. A missing key or value reads as empty.
    pub fn properties(&self, node: NodeId) -> Vec<(Cow<'_, str>, Cow<'_, str>)> {
        self.doc
            .elements(node)
            .filter(|&p| self.doc.name(p) == "property")
            .map(|p| {
                (
                    self.doc.attr(p, "key").unwrap_or_default(),
                    self.doc.attr(p, "value").unwrap_or_default(),
                )
            })
            .collect()
    }

    pub fn bounds(&self, object: NodeId) -> Option<Bounds> {
        let b = self.doc.child_named(object, "bounds")?;
        let d = &self.doc;
        Some(Bounds {
            x: num(d, b, "x", 0),
            y: num(d, b, "y", 0),
            width: num(d, b, "width", -1),
            height: num(d, b, "height", -1),
        })
    }

    pub fn bendpoints(&self, connection: NodeId) -> Vec<Bendpoint> {
        let d = &self.doc;
        d.elements(connection)
            .filter(|&b| d.name(b) == "bendpoint")
            .map(|b| Bendpoint {
                start_x: num(d, b, "startX", 0),
                start_y: num(d, b, "startY", 0),
                end_x: num(d, b, "endX", 0),
                end_y: num(d, b, "endY", 0),
            })
            .collect()
    }

    /// Every reference to `node` (relationships, diagram objects, connections, ...).
    pub fn referrers(&self, node: NodeId) -> &[Ref] {
        let start = self.refs.partition_point(|r| r.target < node);
        let end = self.refs.partition_point(|r| r.target <= node);
        &self.refs[start..end]
    }

    /// The diagram objects and connections showing a concept.
    pub fn appearances(&self, concept: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        self.referrers(concept)
            .iter()
            .filter(|r| matches!(r.kind, RefKind::Element | RefKind::Relationship))
            .map(|r| r.from)
    }

    pub fn element(&self, node: NodeId) -> Option<&Element> {
        self.elements.iter().find(|e| e.node == node)
    }

    pub fn relationship(&self, node: NodeId) -> Option<&Relationship> {
        self.relationships.iter().find(|r| r.node == node)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_like_archi() {
        assert_eq!(version_number("4.0.0"), 4 << 16);
        assert_eq!(version_number("4.9"), (4 << 16) + (9 << 8));
        assert_eq!(version_number("5"), 5 << 16);
        assert!(version_number("3.1.1") < version_number(MIN_VERSION));
        assert!(version_number("10.0.0") > version_number(ARCHI_VERSION));
        assert_eq!(version_number(""), 0);
        assert_eq!(version_number("4.x"), 0);
        assert_eq!(version_number("1.2.3.4"), 0);
    }

    #[test]
    fn detects_zip_archives() {
        assert!(is_archive(b"PK\x03\x04rest"));
        assert!(!is_archive(b"<?xml"));
        assert_eq!(
            Model::load(b"PK\x03\x04".to_vec()).unwrap_err(),
            LoadError::Archive
        );
    }
}
