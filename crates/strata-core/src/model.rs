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
use crate::xml::tree::local;
use crate::xml::{Document, Edit, EditError, NodeId, ParseError};

/// Why a file could not be opened as a model.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoadError {
    /// A ZIP archive (a model saved with images) given to [`Model::load`], which reads plain
    /// XML only: [`crate::Editor::load`] opens both.
    Archive,
    /// A ZIP file that is not a readable Archi archive.
    BadArchive(crate::archive::ArchiveError),
    /// The archive's `model.xml` could not be opened.
    InArchive(Box<LoadError>),
    Xml(ParseError),
    /// The root element is not `archimate:model`.
    NotAModel(String),
    /// The `version` attribute is before 4.0.0 (ArchiMate 2.x), missing or unreadable.
    Version(Option<String>),
    /// An Archi template (`.architemplate`) that could not be read.
    Template(crate::template::TemplateError),
    /// The model inside an Archi template could not be opened.
    InTemplate(Box<LoadError>),
}

impl fmt::Display for LoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LoadError::Archive => write!(
                f,
                "this is an archive model (a ZIP file holding the model and its images), which \
                 is opened with its images, not as plain XML"
            ),
            LoadError::BadArchive(e) => write!(f, "{e}"),
            LoadError::InArchive(e) => write!(f, "in the archive's model.xml, {e}"),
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
            LoadError::Template(e) => write!(f, "{e}"),
            LoadError::InTemplate(e) => write!(f, "in the template's model.archimate, {e}"),
        }
    }
}

impl std::error::Error for LoadError {}

impl From<ParseError> for LoadError {
    fn from(e: ParseError) -> LoadError {
        LoadError::Xml(e)
    }
}

/// True for a ZIP file: Archi's archive format, a model with images (see [`crate::archive`]).
pub fn is_archive(bytes: &[u8]) -> bool {
    crate::archive::looks_like_zip(bytes)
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
    /// The model's id: the item its properties belong to.
    pub id: String,
    pub name: String,
    pub version: String,
    pub stats: Stats,
    /// The model's own properties (the library's status, owner and tags among them).
    pub properties: Vec<crate::query::Property>,
}

/// A loaded model: the lossless document and the index over it.
///
/// The index is built once on load and then kept up to date edit by edit: every change goes
/// through [`Model::apply_edit`], which takes the nodes a primitive touches out of the index
/// before it applies and puts them back after, so a command costs what it touches, not the size
/// of the model.
#[derive(Debug)]
pub struct Model {
    doc: Document,
    /// Nodes with an `id`, sorted by raw id and then node; a duplicated id is listed once per
    /// node, and resolves to the first.
    ids: Vec<NodeId>,
    // The typed lists below are sorted by node, which for a loaded file is document order.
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
    /// References whose id matches no node: the referring node, how it refers, the missing id
    /// (raw, as written).
    pub dangling: Vec<(NodeId, RefKind, String)>,
    /// `bendpoint`, `property` and `documentation` elements.
    counts: [usize; 3],
    /// Nodes whose id an earlier node in `ids` already has (kept current, so counting is O(1)).
    duplicated: usize,
}

/// Attributes the index reads: an edit to any other attribute leaves the index alone.
const INDEXED_ATTRS: &[&str] = &[
    "id",
    "xsi:type",
    "type",
    "source",
    "target",
    "archimateElement",
    "archimateRelationship",
    "model",
    "profiles",
];

/// What one node is in the index.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Slot {
    Folder(Folder),
    Element(Element),
    Relationship(Relationship),
    View(View),
    Object(DiagramObject),
    Connection(Connection),
    Profile(Profile),
    Unknown(NodeId),
    /// Counted only: bendpoints, properties, documentation.
    Count(usize),
    None,
}

/// Inserts `item` into a list sorted by `key`.
fn insert_sorted<T, K: Ord>(list: &mut Vec<T>, item: T, key: impl Fn(&T) -> K) {
    let k = key(&item);
    let at = list.partition_point(|x| key(x) < k);
    list.insert(at, item);
}

/// Removes the item with this node from a list sorted by node.
fn remove_sorted<T>(list: &mut Vec<T>, node: NodeId, key: impl Fn(&T) -> NodeId) {
    if let Ok(i) = list.binary_search_by(|x| key(x).cmp(&node)) {
        list.remove(i);
    }
}

/// The node whose raw `id` is `raw_id` (the first, for a duplicated id), by binary search.
fn lookup(doc: &Document, ids: &[NodeId], raw_id: &str) -> Option<NodeId> {
    let i = ids.partition_point(|&n| doc.attr_raw(n, "id").unwrap_or("") < raw_id);
    ids.get(i)
        .copied()
        .filter(|&n| doc.attr_raw(n, "id") == Some(raw_id))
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

fn view_kind_of(ty: &str) -> Option<ViewKind> {
    match ty {
        "ArchimateDiagramModel" => Some(ViewKind::Archimate),
        "SketchModel" => Some(ViewKind::Sketch),
        "CanvasModel" => Some(ViewKind::Canvas),
        _ => None,
    }
}

fn object_kind_of(ty: &str) -> ObjectKind {
    match ty {
        "DiagramObject" => ObjectKind::Element,
        "Group" => ObjectKind::Group,
        "Note" => ObjectKind::Note,
        "DiagramModelReference" => ObjectKind::Reference,
        _ => ObjectKind::Other,
    }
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
            counts: [0; 3],
            duplicated: 0,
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
        self.duplicated = ids.windows(2).filter(|w| w[0].0 == w[1].0).count();
        self.ids = ids.into_iter().map(|(_, n)| n).collect();
    }

    /// The reference attributes of a node, as the index reads them: (attribute, kind).
    fn reference_attrs(&self, node: NodeId) -> &'static [(&'static str, RefKind)] {
        let doc = &self.doc;
        let ty = || doc.attr_raw(node, "xsi:type").map(local).unwrap_or("");
        match doc.name(node) {
            "element" if relationship_type(ty()).is_some() => &[
                ("source", RefKind::Source),
                ("target", RefKind::Target),
                ("profiles", RefKind::Profile),
            ],
            "element" => &[("profiles", RefKind::Profile)],
            "child" if view_of(doc, node).is_some() => match ty() {
                "DiagramObject" => &[("archimateElement", RefKind::Element)],
                "DiagramModelReference" => &[("model", RefKind::ViewReference)],
                _ => &[],
            },
            "sourceConnection" if view_of(doc, node).is_some() => &[
                ("source", RefKind::ConnectionSource),
                ("target", RefKind::ConnectionTarget),
                ("archimateRelationship", RefKind::Relationship),
            ],
            _ => &[],
        }
    }

    /// The references a node makes: (kind, raw id). `profiles` holds a list of ids.
    fn outgoing(&self, node: NodeId) -> Vec<(RefKind, &str)> {
        let mut out = Vec::new();
        for &(attr, kind) in self.reference_attrs(node) {
            let Some(v) = self.doc.attr_raw(node, attr) else {
                continue;
            };
            if kind == RefKind::Profile {
                out.extend(v.split_whitespace().map(|id| (kind, id)));
            } else {
                out.push((kind, v));
            }
        }
        out
    }

    fn resolve(&self, node: NodeId, attr: &str) -> Option<NodeId> {
        self.doc
            .attr_raw(node, attr)
            .and_then(|id| lookup(&self.doc, &self.ids, id))
    }

    /// What a node is, with its references resolved against the current ids.
    fn classify(&self, node: NodeId) -> Slot {
        let doc = &self.doc;
        let root = doc.root();
        let Some(parent) = doc.parent(node) else {
            return Slot::None;
        };
        let ty = || doc.attr_raw(node, "xsi:type").map(local).unwrap_or("");
        match doc.name(node) {
            "folder" => Slot::Folder(Folder {
                node,
                parent: (doc.name(parent) == "folder").then_some(parent),
                typed: parent == root && doc.attr_raw(node, "type").is_some(),
            }),
            "element" => {
                let t = ty();
                if let Some(ty) = element_type(t) {
                    Slot::Element(Element { node, ty })
                } else if let Some(ty) = relationship_type(t) {
                    Slot::Relationship(Relationship {
                        node,
                        ty,
                        source: self.resolve(node, "source"),
                        target: self.resolve(node, "target"),
                    })
                } else if let Some(kind) = view_kind_of(t) {
                    Slot::View(View { node, kind })
                } else {
                    Slot::Unknown(node)
                }
            }
            "child" => {
                let Some(view) = view_of(doc, node) else {
                    return Slot::None;
                };
                let kind = object_kind_of(ty());
                let target = match kind {
                    ObjectKind::Element => self.resolve(node, "archimateElement"),
                    ObjectKind::Reference => self.resolve(node, "model"),
                    _ => None,
                };
                Slot::Object(DiagramObject {
                    node,
                    view,
                    parent,
                    kind,
                    target,
                })
            }
            "sourceConnection" => match view_of(doc, node) {
                Some(view) => Slot::Connection(Connection {
                    node,
                    view,
                    source: self.resolve(node, "source"),
                    target: self.resolve(node, "target"),
                    relationship: self.resolve(node, "archimateRelationship"),
                }),
                None => Slot::None,
            },
            "bendpoint" => Slot::Count(0),
            "property" => Slot::Count(1),
            "documentation" => Slot::Count(2),
            "profile" if parent == root => Slot::Profile(Profile { node }),
            _ => Slot::None,
        }
    }

    fn add_slot(&mut self, slot: Slot) {
        match slot {
            Slot::Folder(f) => insert_sorted(&mut self.folders, f, |x| x.node),
            Slot::Element(e) => insert_sorted(&mut self.elements, e, |x| x.node),
            Slot::Relationship(r) => insert_sorted(&mut self.relationships, r, |x| x.node),
            Slot::View(v) => insert_sorted(&mut self.views, v, |x| x.node),
            Slot::Object(o) => insert_sorted(&mut self.objects, o, |x| x.node),
            Slot::Connection(c) => insert_sorted(&mut self.connections, c, |x| x.node),
            Slot::Profile(p) => insert_sorted(&mut self.profiles, p, |x| x.node),
            Slot::Unknown(n) => insert_sorted(&mut self.unknown, n, |x| *x),
            Slot::Count(i) => self.counts[i] += 1,
            Slot::None => {}
        }
    }

    fn remove_slot(&mut self, slot: Slot, node: NodeId) {
        match slot {
            Slot::Folder(_) => remove_sorted(&mut self.folders, node, |x| x.node),
            Slot::Element(_) => remove_sorted(&mut self.elements, node, |x| x.node),
            Slot::Relationship(_) => remove_sorted(&mut self.relationships, node, |x| x.node),
            Slot::View(_) => remove_sorted(&mut self.views, node, |x| x.node),
            Slot::Object(_) => remove_sorted(&mut self.objects, node, |x| x.node),
            Slot::Connection(_) => remove_sorted(&mut self.connections, node, |x| x.node),
            Slot::Profile(_) => remove_sorted(&mut self.profiles, node, |x| x.node),
            Slot::Unknown(_) => remove_sorted(&mut self.unknown, node, |x| *x),
            Slot::Count(i) => self.counts[i] -= 1,
            Slot::None => {}
        }
    }

    /// Re-reads a node's entry after the ids its references resolve to changed.
    fn refresh_slot(&mut self, node: NodeId) {
        let slot = self.classify(node);
        if matches!(
            slot,
            Slot::Relationship(_) | Slot::Object(_) | Slot::Connection(_)
        ) {
            self.remove_slot(slot, node);
            self.add_slot(slot);
        }
    }

    fn add_refs(&mut self, node: NodeId) {
        let out: Vec<(RefKind, String)> = self
            .outgoing(node)
            .into_iter()
            .map(|(k, id)| (k, id.to_string()))
            .collect();
        for (kind, id) in out {
            match lookup(&self.doc, &self.ids, &id) {
                Some(target) => insert_sorted(
                    &mut self.refs,
                    Ref {
                        target,
                        from: node,
                        kind,
                    },
                    |r| (r.target, r.from, r.kind),
                ),
                None => self.dangling.push((node, kind, id)),
            }
        }
    }

    fn remove_refs(&mut self, node: NodeId) {
        let out: Vec<(RefKind, String)> = self
            .outgoing(node)
            .into_iter()
            .map(|(k, id)| (k, id.to_string()))
            .collect();
        for (kind, id) in out {
            match lookup(&self.doc, &self.ids, &id) {
                Some(target) => {
                    let key = (target, node, kind);
                    if let Ok(i) = self
                        .refs
                        .binary_search_by(|r| (r.target, r.from, r.kind).cmp(&key))
                    {
                        self.refs.remove(i);
                    }
                }
                None => {
                    if let Some(i) = self
                        .dangling
                        .iter()
                        .position(|(f, k, m)| *f == node && *k == kind && *m == id)
                    {
                        self.dangling.remove(i);
                    }
                }
            }
        }
    }

    /// Adds (or removes) a node's id, moving the references that resolve differently now.
    fn set_id(&mut self, node: NodeId, add: bool) {
        let Some(id) = self.doc.attr_raw(node, "id").map(str::to_string) else {
            return;
        };
        let old = lookup(&self.doc, &self.ids, &id);
        let doc = &self.doc;
        let key = |n: &NodeId| (doc.attr_raw(*n, "id").unwrap_or(""), *n);
        let at = self.ids.partition_point(|n| key(n) < (id.as_str(), node));
        if add {
            self.ids.insert(at, node);
            if old.is_some() {
                self.duplicated += 1;
            }
        } else if self.ids.get(at) == Some(&node) {
            self.ids.remove(at);
        }
        let new = lookup(&self.doc, &self.ids, &id);
        if !add && new.is_some() {
            self.duplicated -= 1;
        }
        if old == new {
            return;
        }
        // References to `id` now resolve to `new` (or to nothing).
        let moved: Vec<(NodeId, RefKind)> = match old {
            Some(o) => {
                let start = self.refs.partition_point(|r| r.target < o);
                let end = self.refs.partition_point(|r| r.target <= o);
                self.refs
                    .drain(start..end)
                    .map(|r| (r.from, r.kind))
                    .collect()
            }
            None => {
                let mut moved = Vec::new();
                self.dangling.retain(|(f, k, m)| {
                    let hit = *m == id;
                    if hit {
                        moved.push((*f, *k));
                    }
                    !hit
                });
                moved
            }
        };
        for &(from, kind) in &moved {
            match new {
                Some(target) => insert_sorted(&mut self.refs, Ref { target, from, kind }, |r| {
                    (r.target, r.from, r.kind)
                }),
                None => self.dangling.push((from, kind, id.clone())),
            }
        }
        let mut froms: Vec<NodeId> = moved.into_iter().map(|(f, _)| f).collect();
        froms.dedup();
        for f in froms {
            self.refresh_slot(f);
        }
    }

    /// Puts a node and its subtree (or the node alone) into the index: ids first, so references
    /// inside the subtree resolve, then entries and references.
    fn index_nodes(&mut self, top: NodeId, deep: bool) {
        let nodes: Vec<NodeId> = if deep {
            std::iter::once(top)
                .chain(self.doc.descendants(top))
                .collect()
        } else {
            vec![top]
        };
        for &n in &nodes {
            self.set_id(n, true);
        }
        for &n in &nodes {
            let slot = self.classify(n);
            self.add_slot(slot);
            self.add_refs(n);
        }
    }

    /// Takes a node and its subtree (or the node alone) out of the index, in the reverse order
    /// of [`Model::index_nodes`].
    fn unindex_nodes(&mut self, top: NodeId, deep: bool) {
        let nodes: Vec<NodeId> = if deep {
            std::iter::once(top)
                .chain(self.doc.descendants(top))
                .collect()
        } else {
            vec![top]
        };
        for &n in &nodes {
            self.remove_refs(n);
            let slot = self.classify(n);
            self.remove_slot(slot, n);
        }
        for &n in nodes.iter().rev() {
            self.set_id(n, false);
        }
    }

    /// Whether `node` sits inside the model (attached under the root element).
    fn attached(&self, node: NodeId) -> bool {
        let root = self.doc.root();
        node == root || self.doc.ancestors(node).any(|a| a == root)
    }

    /// Applies one edit primitive to the document and keeps the index up to date; returns the
    /// inverse. Every change to a model goes through here.
    pub fn apply_edit(&mut self, edit: Edit) -> Result<Edit, EditError> {
        let doc = &self.doc;
        match edit {
            Edit::SetAttr { node, index, .. } | Edit::RemoveAttr { node, index } => {
                let indexed = doc.is_element(node)
                    && doc
                        .attrs(node)
                        .get(index)
                        .is_some_and(|a| INDEXED_ATTRS.contains(&doc.attr_name(a)))
                    && self.attached(node);
                self.apply_shallow(node, indexed, edit)
            }
            Edit::AddAttr { node, attr, .. } => {
                let indexed = doc.is_element(node)
                    && INDEXED_ATTRS.contains(&doc.str(attr.name_span()))
                    && self.attached(node);
                self.apply_shallow(node, indexed, edit)
            }
            Edit::InsertChild { parent, child, .. } => {
                let inverse = self.doc.apply(edit)?;
                if self.doc.is_element(child) && self.attached(parent) {
                    self.index_nodes(child, true);
                }
                Ok(inverse)
            }
            Edit::RemoveChild { parent, index, .. } => {
                let child = doc.children(parent).get(index).copied();
                let indexed = child.filter(|&c| doc.is_element(c) && self.attached(parent));
                if let Some(c) = indexed {
                    self.unindex_nodes(c, true);
                }
                let result = self.doc.apply(edit);
                if let (Err(_), Some(c)) = (&result, indexed) {
                    self.index_nodes(c, true);
                }
                result
            }
            Edit::SetText { .. } => self.doc.apply(edit),
        }
    }

    fn apply_shallow(
        &mut self,
        node: NodeId,
        indexed: bool,
        edit: Edit,
    ) -> Result<Edit, EditError> {
        if !indexed {
            return self.doc.apply(edit);
        }
        self.unindex_nodes(node, false);
        let result = self.doc.apply(edit);
        self.index_nodes(node, false);
        result
    }

    /// Applies edits in order through [`Model::apply_edit`]; returns the inverses in undo order.
    /// If one fails, those already applied are undone and the error is returned.
    pub fn apply_edits(
        &mut self,
        edits: impl IntoIterator<Item = Edit>,
    ) -> Result<Vec<Edit>, EditError> {
        let mut undo = Vec::new();
        for edit in edits {
            match self.apply_edit(edit) {
                Ok(inverse) => undo.push(inverse),
                Err(e) => {
                    for inverse in undo.into_iter().rev() {
                        self.apply_edit(inverse).expect("an inverse applies");
                    }
                    return Err(e);
                }
            }
        }
        undo.reverse();
        Ok(undo)
    }

    /// The document, for planning edits (`Document::plan_*`). Planning writes new bytes and
    /// detached nodes but changes nothing the index reads; apply the planned edits with
    /// [`Model::apply_edits`].
    pub fn doc_for_planning(&mut self) -> &mut Document {
        &mut self.doc
    }

    fn build_index(&mut self) {
        let root = self.doc.root();
        let nodes: Vec<NodeId> = self.doc.descendants(root).collect();
        let mut refs = Vec::new();
        let mut dangling = Vec::new();
        for &node in &nodes {
            let slot = self.classify(node);
            self.push_slot(slot);
            for (kind, id) in self.outgoing(node) {
                match lookup(&self.doc, &self.ids, id) {
                    Some(target) => refs.push(Ref {
                        target,
                        from: node,
                        kind,
                    }),
                    None => dangling.push((node, kind, id.to_string())),
                }
            }
        }
        refs.sort_unstable_by_key(|r| (r.target, r.from, r.kind));
        self.refs = refs;
        self.dangling = dangling;
    }

    /// Appends to the typed lists while building (nodes arrive in order).
    fn push_slot(&mut self, slot: Slot) {
        match slot {
            Slot::Folder(f) => self.folders.push(f),
            Slot::Element(e) => self.elements.push(e),
            Slot::Relationship(r) => self.relationships.push(r),
            Slot::View(v) => self.views.push(v),
            Slot::Object(o) => self.objects.push(o),
            Slot::Connection(c) => self.connections.push(c),
            Slot::Profile(p) => self.profiles.push(p),
            Slot::Unknown(n) => self.unknown.push(n),
            Slot::Count(i) => self.counts[i] += 1,
            Slot::None => {}
        }
    }

    /// The whole index in words, by id rather than node, so an index kept up to date edit by
    /// edit can be compared with one built from scratch over the saved bytes (tests).
    #[doc(hidden)]
    pub fn index_fingerprint(&self) -> Vec<String> {
        let id = |n: NodeId| self.doc.attr_raw(n, "id").unwrap_or("-").to_string();
        let opt = |n: Option<NodeId>| n.map_or("none".to_string(), id);
        let mut out: Vec<String> = Vec::new();
        out.extend(self.folders.iter().map(|f| {
            format!(
                "folder {} in {} typed {}",
                id(f.node),
                opt(f.parent),
                f.typed
            )
        }));
        out.extend(
            self.elements
                .iter()
                .map(|e| format!("element {} {}", id(e.node), e.ty.name)),
        );
        out.extend(
            self.relationships
                .iter()
                .map(|r| format!("rel {} {} {}", id(r.node), opt(r.source), opt(r.target))),
        );
        out.extend(
            self.views
                .iter()
                .map(|v| format!("view {} {:?}", id(v.node), v.kind)),
        );
        out.extend(self.objects.iter().map(|o| {
            format!(
                "object {} view {} parent {} {:?} {}",
                id(o.node),
                id(o.view),
                id(o.parent),
                o.kind,
                opt(o.target)
            )
        }));
        out.extend(self.connections.iter().map(|c| {
            format!(
                "conn {} view {} {} {} {}",
                id(c.node),
                id(c.view),
                opt(c.source),
                opt(c.target),
                opt(c.relationship)
            )
        }));
        out.extend(
            self.profiles
                .iter()
                .map(|p| format!("profile {}", id(p.node))),
        );
        out.extend(self.unknown.iter().map(|&n| format!("unknown {}", id(n))));
        out.extend(
            self.refs
                .iter()
                .map(|r| format!("ref {} -{:?}-> {}", id(r.from), r.kind, id(r.target))),
        );
        out.extend(
            self.dangling
                .iter()
                .map(|(f, k, m)| format!("dangling {} -{k:?}-> {m}", id(*f))),
        );
        out.extend(self.ids.iter().map(|&n| format!("id {}", id(n))));
        out.push(format!("{} duplicated ids", self.duplicated));
        out.push(format!("counts {:?}", self.counts));
        out.sort();
        out
    }

    /// Ids used by more than one node: the id (raw) and every node using it.
    pub fn duplicates(&self) -> Vec<(String, Vec<NodeId>)> {
        let doc = &self.doc;
        let mut out: Vec<(String, Vec<NodeId>)> = Vec::new();
        for w in self.ids.windows(2) {
            let (a, b) = (doc.attr_raw(w[0], "id"), doc.attr_raw(w[1], "id"));
            if a == b {
                match out.last_mut() {
                    Some((id, nodes)) if Some(id.as_str()) == a => nodes.push(w[1]),
                    _ => out.push((a.unwrap_or("").to_string(), vec![w[0], w[1]])),
                }
            }
        }
        out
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
        let views = |k| self.views.iter().filter(|v| v.kind == k).count();
        let objects = |k| self.objects.iter().filter(|o| o.kind == k).count();
        Stats {
            folders: self.folders.len(),
            elements: self.elements.len(),
            relationships: self.relationships.len(),
            views: views(ViewKind::Archimate),
            sketch_views: views(ViewKind::Sketch),
            canvas_views: views(ViewKind::Canvas),
            diagram_objects: objects(ObjectKind::Element),
            groups: objects(ObjectKind::Group),
            notes: objects(ObjectKind::Note),
            view_references: objects(ObjectKind::Reference),
            other_objects: objects(ObjectKind::Other),
            connections: self.connections.len(),
            bendpoints: self.counts[0],
            properties: self.counts[1],
            documentation: self.counts[2],
            profiles: self.profiles.len(),
            unknown: self.unknown.len(),
            dangling: self.dangling.len(),
            duplicate_ids: self.duplicated,
        }
    }

    pub fn summary(&self) -> Summary {
        Summary {
            id: self.id(self.root()).unwrap_or_default().into_owned(),
            name: self.name().unwrap_or_default().into_owned(),
            version: self.version().into_owned(),
            stats: self.stats(),
            properties: self.property_list(self.root()),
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

    /// Every image the model refers to (`imagePath` on diagram objects, specializations and
    /// canvas blocks), decoded, without repeats: what Archi's `getImagePaths` collects.
    pub fn image_paths(&self) -> Vec<String> {
        let doc = &self.doc;
        let mut out: Vec<String> = Vec::new();
        for n in doc.descendants(NodeId::DOCUMENT) {
            if let Some(p) = doc.attr(n, "imagePath")
                && !out.iter().any(|o| *o == p)
            {
                out.push(p.into_owned());
            }
        }
        out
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
        let i = self.elements.binary_search_by(|e| e.node.cmp(&node)).ok()?;
        Some(&self.elements[i])
    }

    pub fn relationship(&self, node: NodeId) -> Option<&Relationship> {
        let i = self
            .relationships
            .binary_search_by(|r| r.node.cmp(&node))
            .ok()?;
        Some(&self.relationships[i])
    }

    pub fn view_entry(&self, node: NodeId) -> Option<&View> {
        let i = self.views.binary_search_by(|v| v.node.cmp(&node)).ok()?;
        Some(&self.views[i])
    }

    pub fn object(&self, node: NodeId) -> Option<&DiagramObject> {
        let i = self.objects.binary_search_by(|o| o.node.cmp(&node)).ok()?;
        Some(&self.objects[i])
    }

    /// The diagram objects of a view, then its connections.
    pub fn view_parts(&self, view: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        self.objects
            .iter()
            .filter(move |o| o.view == view)
            .map(|o| o.node)
            .chain(
                self.connections
                    .iter()
                    .filter(move |c| c.view == view)
                    .map(|c| c.node),
            )
    }

    pub fn connection(&self, node: NodeId) -> Option<&Connection> {
        let i = self
            .connections
            .binary_search_by(|c| c.node.cmp(&node))
            .ok()?;
        Some(&self.connections[i])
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
