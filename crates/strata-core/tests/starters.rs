//! Starter models (PLAN.md §7, Presets; S4). This test is the starter builder: it builds
//! `presets/starters/<id>.archimate` and the thumbnail `presets/starters/<id>.cover.json` from
//! `presets/starters/<id>/source.json` and the bundled packs, and fails when a checked-in starter
//! or thumbnail is stale. `scripts/build-starters` rewrites them (`STRATA_UPDATE_STARTERS=1`).
//!
//! `presets/starters/starters.json` lists the New model dialog's cards in order: id, name,
//! one-line description and the view drawn as the thumbnail. Each is built from its source, one
//! of:
//!
//! - **A model written out**: folders, elements, relationships and views with their layout.
//!   An element's `kind` is a pack kind ("Lambda Function"): the element gets that
//!   specialization with the pack's image, and the pack's defaults (properties, and on every
//!   diagram object the fill and label), as creating it from the pack in strata does. A view
//!   shows the relationships between the elements it shows (or `only` those it lists), except
//!   between an object and one nested in it. Relationships are checked against ArchiMate 3.2's
//!   rules.
//! - **A model file rewritten with a pack** (`from`, `kinds`): the file's elements get pack
//!   kinds (and a new name, if given) through strata's own commands: the specializations are
//!   imported from the pack, set on the elements, and their diagram objects get the pack's
//!   label.
//!
//! Everything is derived from the sources, so a rebuild gives the same bytes: ids are hashes of
//! the starter and the item's key, images are the packs' and the archives are dated
//! 2026-01-01. A starter holds only the specializations it uses.
//!
//! The thumbnail is the card's view as the library draws a model's cover (`Model::cover`): its
//! boxes by layer and its lines, which the app colours by theme.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use serde::Deserialize;
use strata_core::archive::{Archive, DosTime};
use strata_core::commands::NewProfile;
use strata_core::metamodel::{element_type, relationship_type};
use strata_core::schema::{self, Class};
use strata_core::template::DEFAULT_FOLDERS;
use strata_core::validate::ProblemKind;
use strata_core::xml::{escape_attr, escape_text};
use strata_core::{Command, Editor};

const PACKS: [&str; 5] = ["azure", "aws", "google-cloud", "kubernetes", "generic"];
const DATE: (u32, u32, u32) = (2026, 1, 1);

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn starters_dir() -> PathBuf {
    root().join("presets/starters")
}

fn json<T: for<'a> Deserialize<'a>>(path: &Path) -> T {
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// A card in the New model dialog (`presets/starters/starters.json`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Card {
    id: String,
    name: String,
    description: String,
    /// The view drawn as the thumbnail.
    thumbnail: String,
}

fn cards() -> Vec<Card> {
    json(&starters_dir().join("starters.json"))
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Source {
    /// A model file to start from, relative to the repository.
    #[serde(default)]
    from: Option<String>,
    /// With `from`: `[element id, kind]` or `[element id, kind, new name]`.
    #[serde(default)]
    kinds: Vec<Vec<String>>,
    #[serde(default)]
    purpose: Option<String>,
    #[serde(default)]
    folders: Vec<FolderSrc>,
    #[serde(default)]
    elements: Vec<ElementSrc>,
    /// `[source, type, target]` with an optional name; the target may be a list. A type is
    /// `Serving`, `Access:read` (`read`, `write`, `access`, `readwrite`), ...
    #[serde(default)]
    relationships: Vec<Vec<serde_json::Value>>,
    #[serde(default)]
    views: Vec<ViewSrc>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct FolderSrc {
    id: String,
    /// A default folder's type (`technology`) or another folder's id.
    #[serde(rename = "in")]
    parent: String,
    name: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ElementSrc {
    id: String,
    #[serde(rename = "type")]
    ty: String,
    name: String,
    #[serde(default)]
    kind: Option<String>,
    /// A folder's id; the type's default folder when missing.
    #[serde(rename = "in", default)]
    folder: Option<String>,
    #[serde(default)]
    documentation: Option<String>,
    #[serde(default)]
    properties: Vec<[String; 2]>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ViewSrc {
    name: String,
    #[serde(rename = "in", default)]
    folder: Option<String>,
    #[serde(default)]
    viewpoint: Option<String>,
    #[serde(default)]
    documentation: Option<String>,
    nodes: Vec<NodeSrc>,
    /// Draw only these relationships (`[source, type, target]`) instead of all between the
    /// objects shown.
    #[serde(default)]
    only: Option<Vec<[String; 3]>>,
}

/// A diagram object: an element's (`e`), a group or a note, with its bounds relative to its
/// parent (120 × 55 when not given) and the objects nested in it.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct NodeSrc {
    #[serde(default)]
    e: Option<String>,
    #[serde(default)]
    group: Option<String>,
    #[serde(default)]
    note: Option<String>,
    x: i32,
    y: i32,
    #[serde(default)]
    w: Option<i32>,
    #[serde(default)]
    h: Option<i32>,
    #[serde(default)]
    fill: Option<String>,
    #[serde(rename = "in", default)]
    nodes: Vec<NodeSrc>,
}

/// What a pack says about a kind (`presets/packs/<pack>/manifest.json`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    #[serde(default)]
    defaults: Defaults,
    entries: Vec<Entry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    name: String,
    concept_type: String,
    #[serde(default)]
    defaults: Defaults,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Defaults {
    #[serde(default)]
    properties: Vec<Prop>,
    #[serde(default)]
    fill_color: Option<String>,
    #[serde(default)]
    label_expression: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Prop {
    key: String,
    value: String,
}

/// A pack kind, resolved: its pack, its image (path and bytes in the built pack) and the
/// defaults an element made from it gets.
struct Kind {
    pack: &'static str,
    name: String,
    concept_type: String,
    image: Option<(String, Vec<u8>)>,
    properties: Vec<(String, String)>,
    fill: Option<String>,
    label: Option<String>,
}

struct Packs {
    built: Vec<(&'static str, Vec<u8>, Editor, Manifest)>,
}

impl Packs {
    fn load() -> Packs {
        let built = PACKS
            .iter()
            .map(|&pack| {
                let dir = root().join("presets/packs");
                let bytes = std::fs::read(dir.join(format!("{pack}.archimate"))).unwrap();
                let editor = Editor::load(bytes.clone()).unwrap();
                (
                    pack,
                    bytes,
                    editor,
                    json(&dir.join(pack).join("manifest.json")),
                )
            })
            .collect();
        Packs { built }
    }

    /// The kind `name` of an element type, from whichever pack has it.
    fn kind(&self, name: &str, concept_type: &str) -> Kind {
        for (pack, _, e, m) in &self.built {
            let Some(entry) = m
                .entries
                .iter()
                .find(|x| x.name.eq_ignore_ascii_case(name) && x.concept_type == concept_type)
            else {
                continue;
            };
            let p = e
                .model()
                .profile_by_name(&entry.name, concept_type)
                .unwrap();
            let image = e
                .model()
                .doc()
                .attr(p, "imagePath")
                .map(|path| (path.to_string(), e.image(&path).unwrap()));
            let properties = m
                .defaults
                .properties
                .iter()
                .chain(&entry.defaults.properties)
                .map(|p| (p.key.clone(), p.value.clone()))
                .collect();
            return Kind {
                pack,
                name: entry.name.clone(),
                concept_type: concept_type.to_string(),
                image,
                properties,
                fill: entry
                    .defaults
                    .fill_color
                    .clone()
                    .or(m.defaults.fill_color.clone()),
                label: entry
                    .defaults
                    .label_expression
                    .clone()
                    .or(m.defaults.label_expression.clone()),
            };
        }
        panic!("no pack has the kind “{name}” ({concept_type})");
    }

    fn bytes(&self, pack: &str) -> Vec<u8> {
        self.built.iter().find(|b| b.0 == pack).unwrap().1.clone()
    }
}

/// FNV-1a, 128 bits: stable across Rust versions and machines (as the pack builder's).
fn hash(bytes: &[u8]) -> u128 {
    let mut h: u128 = 0x6c62272e07bb014262b821756295c58d;
    for &b in bytes {
        h ^= b as u128;
        h = h.wrapping_mul(0x0000000001000000000000000000013B);
    }
    h
}

/// An id as Archi makes them ("id-" and 32 hex digits), from `key`.
fn id(key: &str) -> String {
    format!("id-{:032x}", hash(key.as_bytes()))
}

/// An XML element of the model, written in EMF's order: attributes and children sorted by the
/// schema (`strata_core::schema`), defaults left out.
struct X {
    tag: &'static str,
    class: Option<&'static Class>,
    ty: Option<String>,
    attrs: Vec<(&'static str, String)>,
    kids: Vec<X>,
    text: Option<String>,
}

impl X {
    /// An element whose class comes from its slot (`folder`, `bounds`, `property`, ...).
    fn of(tag: &'static str, class: &str) -> X {
        X {
            tag,
            class: Some(schema::class(class).unwrap_or_else(|| panic!("no class {class}"))),
            ty: None,
            attrs: Vec::new(),
            kids: Vec::new(),
            text: None,
        }
    }

    /// An element with an `xsi:type`.
    fn typed(tag: &'static str, ty: &str) -> X {
        X {
            ty: Some(ty.to_string()),
            ..X::of(tag, ty)
        }
    }

    /// A text element (`documentation`, `purpose`, `content`).
    fn text(tag: &'static str, text: &str) -> X {
        X {
            tag,
            class: None,
            ty: None,
            attrs: Vec::new(),
            kids: Vec::new(),
            text: Some(text.to_string()),
        }
    }

    fn attr(mut self, name: &'static str, value: impl Into<String>) -> X {
        self.attrs.push((name, value.into()));
        self
    }

    fn write(&self, depth: usize, out: &mut String) {
        let indent = "  ".repeat(depth);
        out.push_str(&format!("{indent}<{}", self.tag));
        if let Some(ty) = &self.ty {
            out.push_str(&format!(" xsi:type=\"archimate:{ty}\""));
        }
        let class = self.class;
        let mut attrs: Vec<_> = self
            .attrs
            .iter()
            .filter(|(n, v)| class.and_then(|c| c.default(n)) != Some(v.as_str()))
            .collect();
        attrs.sort_by_key(|(n, _)| {
            class
                .and_then(|c| c.attribute(n))
                .unwrap_or_else(|| panic!("{}: unknown attribute {n}", self.tag))
        });
        for (n, v) in attrs {
            out.push_str(&format!(" {n}=\"{}\"", escape_attr(v, b'"')));
        }
        if let Some(text) = &self.text {
            out.push_str(&format!(">{}</{}>\n", escape_text(text, "\n"), self.tag));
            return;
        }
        if self.kids.is_empty() {
            out.push_str("/>\n");
            return;
        }
        out.push_str(">\n");
        let mut kids: Vec<&X> = self.kids.iter().collect();
        let c = class.expect("an element with children has a class");
        kids.sort_by_key(|k| {
            c.child(k.tag)
                .unwrap_or_else(|| panic!("{}: unknown child {}", self.tag, k.tag))
        });
        for k in kids {
            k.write(depth + 1, out);
        }
        out.push_str(&format!("{indent}</{}>\n", self.tag));
    }
}

fn bounds(x: i32, y: i32, w: i32, h: i32) -> X {
    X::of("bounds", "Bounds")
        .attr("x", x.to_string())
        .attr("y", y.to_string())
        .attr("width", w.to_string())
        .attr("height", h.to_string())
}

fn feature(name: &str, value: &str) -> X {
    X::of("feature", "Feature")
        .attr("name", name)
        .attr("value", value)
}

/// A relationship type's `xsi:type` and access type from a source's `Serving`, `Access:read`.
fn relationship(spec: &str) -> (String, Option<&'static str>) {
    let (name, access) = match spec.split_once(':') {
        Some((n, a)) => (n, Some(a)),
        None => (spec, None),
    };
    let ty = format!("{name}Relationship");
    relationship_type(&ty).unwrap_or_else(|| panic!("no relationship type {spec}"));
    let access = access.map(|a| match a {
        "write" => "0",
        "read" => "1",
        "access" => "2",
        "readwrite" => "3",
        _ => panic!("access type {a}: read, write, access or readwrite"),
    });
    (ty, access)
}

struct Rel {
    id: String,
    source: String,
    spec: String,
    target: String,
}

/// Builds a starter written out in its source.
fn generate(card: &Card, src: &Source, packs: &Packs) -> Vec<u8> {
    let key = |k: &str| id(&format!("strata-starter/{}/{k}", card.id));
    let mut folders: BTreeMap<String, X> = BTreeMap::new();
    // Folders by key: the default folders by type, then the source's, which are nested last.
    let mut order: Vec<String> = Vec::new();
    for (name, ty) in DEFAULT_FOLDERS {
        folders.insert(
            ty.to_string(),
            X::of("folder", "Folder")
                .attr("name", name)
                .attr("id", key(&format!("folder/{ty}")))
                .attr("type", ty),
        );
    }
    let mut parents: Vec<(String, String)> = Vec::new();
    for f in &src.folders {
        assert!(
            !folders.contains_key(&f.id),
            "{}: folder {} twice",
            card.id,
            f.id
        );
        folders.insert(
            f.id.clone(),
            X::of("folder", "Folder")
                .attr("name", &f.name)
                .attr("id", key(&format!("folder/{}", f.id))),
        );
        parents.push((f.id.clone(), f.parent.clone()));
        order.push(f.id.clone());
    }
    let put = |folder: &str, x: X, folders: &mut BTreeMap<String, X>| {
        folders
            .get_mut(folder)
            .unwrap_or_else(|| panic!("{}: no folder {folder}", card.id))
            .kids
            .push(x);
    };

    // Elements, with their kinds' specializations and defaults.
    let mut kinds: Vec<(Kind, String)> = Vec::new();
    let mut types: HashMap<&str, &str> = HashMap::new();
    let mut element_kind: HashMap<&str, usize> = HashMap::new();
    for e in &src.elements {
        let t = element_type(&e.ty).unwrap_or_else(|| panic!("{}: no type {}", card.id, e.ty));
        assert!(
            types.insert(&e.id, t.name).is_none(),
            "{}: element {} twice",
            card.id,
            e.id
        );
        let mut x = X::typed("element", t.name)
            .attr("name", &e.name)
            .attr("id", key(&e.id));
        let mut properties: Vec<(String, String)> = Vec::new();
        if let Some(name) = &e.kind {
            let at = match kinds
                .iter()
                .position(|(k, _)| k.name.eq_ignore_ascii_case(name) && k.concept_type == t.name)
            {
                Some(at) => at,
                None => {
                    let kind = packs.kind(name, t.name);
                    let pid = key(&format!("profile/{}/{}", t.name, kind.name.to_lowercase()));
                    kinds.push((kind, pid));
                    kinds.len() - 1
                }
            };
            element_kind.insert(&e.id, at);
            x = x.attr("profiles", kinds[at].1.clone());
            properties.extend(kinds[at].0.properties.iter().cloned());
        }
        for [k, v] in &e.properties {
            properties.retain(|(pk, _)| pk != k);
            properties.push((k.clone(), v.clone()));
        }
        if let Some(d) = &e.documentation {
            x.kids.push(X::text("documentation", d));
        }
        for (k, v) in properties {
            x.kids.push(
                X::of("property", "Property")
                    .attr("key", k)
                    .attr("value", v),
            );
        }
        let folder = e.folder.as_deref().unwrap_or(t.folder.as_str());
        put(folder, x, &mut folders);
    }

    // Relationships, checked against ArchiMate's rules.
    let mut rels: Vec<Rel> = Vec::new();
    for r in &src.relationships {
        let s = |i: usize| r.get(i).and_then(|v| v.as_str());
        let (Some(source), Some(spec)) = (s(0), s(1)) else {
            panic!(
                "{}: relationship {r:?}: [source, type, target, name?]",
                card.id
            );
        };
        let targets: Vec<&str> = match r.get(2) {
            Some(serde_json::Value::String(t)) => vec![t],
            Some(serde_json::Value::Array(a)) => a.iter().map(|v| v.as_str().unwrap()).collect(),
            _ => panic!("{}: relationship {r:?} has no target", card.id),
        };
        let name = s(3);
        let (ty, access) = relationship(spec);
        for target in targets {
            let ends = |e: &str| {
                *types
                    .get(e)
                    .unwrap_or_else(|| panic!("{}: no element {e}", card.id))
            };
            let rt = relationship_type(&ty).unwrap();
            assert!(
                strata_core::rules::is_allowed(ends(source), ends(target), rt),
                "{}: ArchiMate 3.2 does not allow {source} ({}) {spec} {target} ({})",
                card.id,
                ends(source),
                ends(target)
            );
            let rid = key(&format!("relationship/{source}/{spec}/{target}"));
            assert!(
                rels.iter().all(|r| r.id != rid),
                "{}: {source} {spec} {target} twice",
                card.id
            );
            let mut x = X::typed("element", &ty)
                .attr("id", rid.clone())
                .attr("source", key(source))
                .attr("target", key(target));
            if let Some(n) = name {
                x = x.attr("name", n);
            }
            if let Some(a) = access {
                x = x.attr("accessType", a);
            }
            put("relations", x, &mut folders);
            rels.push(Rel {
                id: rid,
                source: source.to_string(),
                spec: spec.to_string(),
                target: target.to_string(),
            });
        }
    }

    // Views: objects, then a connection for each relationship between objects shown, unless
    // one is nested in the other.
    for v in &src.views {
        let vkey = format!("view/{}", v.name);
        let mut view = X::typed("element", "ArchimateDiagramModel")
            .attr("name", &v.name)
            .attr("id", key(&vkey));
        if let Some(vp) = &v.viewpoint {
            view = view.attr("viewpoint", vp);
        }
        if let Some(d) = &v.documentation {
            view.kids.push(X::text("documentation", d));
        }
        // (object id, element, ancestors' object ids), in document order.
        let mut shown: Vec<(String, String, Vec<String>)> = Vec::new();
        let mut count = 0;
        #[allow(clippy::too_many_arguments)]
        fn objects(
            nodes: &[NodeSrc],
            ancestors: &[String],
            count: &mut usize,
            key: &dyn Fn(&str) -> String,
            vkey: &str,
            card: &str,
            kinds: &[(Kind, String)],
            element_kind: &HashMap<&str, usize>,
            shown: &mut Vec<(String, String, Vec<String>)>,
        ) -> Vec<X> {
            let mut out = Vec::new();
            for n in nodes {
                *count += 1;
                let oid = key(&format!("{vkey}/{count}"));
                let (w, h) = (n.w.unwrap_or(120), n.h.unwrap_or(55));
                let mut x = if let Some(e) = &n.e {
                    shown.push((oid.clone(), e.clone(), ancestors.to_vec()));
                    let mut x = X::typed("child", "DiagramObject")
                        .attr("id", oid.clone())
                        .attr("archimateElement", key(e));
                    if let Some(&k) = element_kind.get(e.as_str()) {
                        if let Some(fill) = &kinds[k].0.fill {
                            x = x.attr("fillColor", fill.clone());
                        }
                        if let Some(label) = &kinds[k].0.label {
                            x.kids.push(feature("labelExpression", label));
                        }
                    }
                    x
                } else if let Some(g) = &n.group {
                    X::typed("child", "Group")
                        .attr("id", oid.clone())
                        .attr("name", g)
                } else if let Some(text) = &n.note {
                    let mut x = X::typed("child", "Note").attr("id", oid.clone());
                    x.kids.push(X::text("content", text));
                    x
                } else {
                    panic!("{card}: a view object is an element (e), a group or a note");
                };
                if let Some(fill) = &n.fill {
                    x.attrs.retain(|(a, _)| *a != "fillColor");
                    x = x.attr("fillColor", fill.clone());
                }
                x.kids.push(bounds(n.x, n.y, w, h));
                let mut inner = ancestors.to_vec();
                inner.push(oid.clone());
                x.kids.extend(objects(
                    &n.nodes,
                    &inner,
                    count,
                    key,
                    vkey,
                    card,
                    kinds,
                    element_kind,
                    shown,
                ));
                out.push(x);
            }
            out
        }
        let mut tree = objects(
            &v.nodes,
            &[],
            &mut count,
            &key,
            &vkey,
            &card.id,
            &kinds,
            &element_kind,
            &mut shown,
        );
        let mut connections: Vec<(String, X)> = Vec::new();
        let mut incoming: HashMap<String, Vec<String>> = HashMap::new();
        if let Some(only) = &v.only {
            for [s, t, d] in only {
                assert!(
                    rels.iter()
                        .any(|r| (&r.source, &r.spec, &r.target) == (s, t, d)),
                    "{}: no relationship {s} {t} {d}",
                    card.id
                );
            }
        }
        for (i, r) in rels.iter().enumerate() {
            if v.only.as_ref().is_some_and(|only| {
                !only
                    .iter()
                    .any(|[s, t, d]| (&r.source, &r.spec, &r.target) == (s, t, d))
            }) {
                continue;
            }
            let first = |e: &str| shown.iter().find(|s| s.1 == e);
            let (Some(s), Some(t)) = (first(&r.source), first(&r.target)) else {
                continue;
            };
            if s.2.contains(&t.0) || t.2.contains(&s.0) {
                continue;
            }
            let cid = key(&format!("{vkey}/connection/{i}"));
            connections.push((
                s.0.clone(),
                X::typed("sourceConnection", "Connection")
                    .attr("id", cid.clone())
                    .attr("source", s.0.clone())
                    .attr("target", t.0.clone())
                    .attr("archimateRelationship", r.id.clone()),
            ));
            incoming.entry(t.0.clone()).or_default().push(cid);
        }
        fn attach(
            xs: &mut [X],
            connections: &mut Vec<(String, X)>,
            incoming: &HashMap<String, Vec<String>>,
        ) {
            for x in xs.iter_mut().filter(|x| x.tag == "child") {
                let oid = x
                    .attrs
                    .iter()
                    .find(|(n, _)| *n == "id")
                    .map(|(_, v)| v.clone())
                    .unwrap();
                if let Some(ids) = incoming.get(&oid) {
                    x.attrs.push(("targetConnections", ids.join(" ")));
                }
                let mut i = 0;
                while i < connections.len() {
                    if connections[i].0 == oid {
                        x.kids.push(connections.remove(i).1);
                    } else {
                        i += 1;
                    }
                }
                attach(&mut x.kids, connections, incoming);
            }
        }
        attach(&mut tree, &mut connections, &incoming);
        view.kids.extend(tree);
        put(
            v.folder.as_deref().unwrap_or("diagrams"),
            view,
            &mut folders,
        );
    }

    // Nest the source's folders, innermost first.
    for f in order.iter().rev() {
        let x = folders.remove(f).unwrap();
        let parent = &parents.iter().find(|(id, _)| id == f).unwrap().1;
        put(parent, x, &mut folders);
    }
    let mut model = X::of("model", "model")
        .attr("name", &card.name)
        .attr("id", key("model"))
        .attr("version", "5.0.0");
    for (_, ty) in DEFAULT_FOLDERS {
        model.kids.push(folders.remove(ty).unwrap());
    }
    if let Some(p) = &src.purpose {
        model.kids.push(X::text("purpose", p));
    }
    let mut images: Vec<(String, Vec<u8>)> = Vec::new();
    for (k, pid) in &kinds {
        let mut p = X::of("profile", "Profile")
            .attr("name", &k.name)
            .attr("id", pid.clone())
            .attr("conceptType", &k.concept_type);
        if let Some((path, bytes)) = &k.image {
            p = p.attr("imagePath", path.clone());
            if !images.iter().any(|(i, _)| i == path) {
                images.push((path.clone(), bytes.clone()));
            }
        }
        model.kids.push(p);
    }

    let mut body = String::new();
    model.write(0, &mut body);
    let xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n{}",
        body.replacen(
            "<model ",
            "<archimate:model xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xmlns:archimate=\"http://www.archimatetool.com/archimate\" ",
            1
        )
        .replacen("</model>\n", "</archimate:model>\n", 1)
    );
    archive_or_plain(xml.into_bytes(), &images)
}

fn archive_or_plain(xml: Vec<u8>, images: &[(String, Vec<u8>)]) -> Vec<u8> {
    if images.is_empty() {
        return xml;
    }
    let images: Vec<(&str, &[u8])> = images
        .iter()
        .map(|(p, b)| (p.as_str(), b.as_slice()))
        .collect();
    Archive::create(
        &xml,
        &images,
        Some(DosTime::new(DATE.0, DATE.1, DATE.2, 0, 0, 0)),
    )
}

/// Builds a starter rewritten from a model file with pack kinds, through strata's commands.
fn rewrite(card: &Card, src: &Source, packs: &Packs) -> Vec<u8> {
    let from = src.from.as_deref().unwrap();
    let bytes = std::fs::read(root().join(from)).unwrap_or_else(|e| panic!("{from}: {e}"));
    let mut e = Editor::load(bytes).unwrap();
    e.seed_ids(hash(card.id.as_bytes()) as u64);
    let run = |e: &mut Editor, c: Command| {
        e.execute(&c, 0.0)
            .unwrap_or_else(|err| panic!("{}: {c:?}: {err}", card.id));
    };
    let root_id = e.model().id(e.model().root()).unwrap().into_owned();
    run(
        &mut e,
        Command::Rename {
            id: root_id.clone(),
            name: card.name.clone(),
        },
    );
    if let Some(purpose) = &src.purpose {
        run(
            &mut e,
            Command::SetDocumentation {
                id: root_id,
                text: purpose.clone(),
            },
        );
    }
    let mut picked: Vec<(String, Kind)> = Vec::new();
    for k in &src.kinds {
        let [element, kind] = [&k[0], &k[1]];
        let node = e
            .model()
            .by_id(element)
            .unwrap_or_else(|| panic!("{}: no element {element}", card.id));
        let ty = e.model().type_name(node).unwrap().to_string();
        picked.push((element.clone(), packs.kind(kind, &ty)));
    }
    // Import each pack's kinds in the order first used.
    let mut done: Vec<(&str, String)> = Vec::new();
    for (_, k) in &picked {
        if done.iter().any(|(p, n)| *p == k.pack && *n == k.name) {
            continue;
        }
        let names: Vec<NewProfile> = picked
            .iter()
            .filter(|(_, o)| o.pack == k.pack)
            .filter(|(_, o)| !done.iter().any(|(p, n)| *p == o.pack && *n == o.name))
            .map(|(_, o)| NewProfile {
                name: o.name.clone(),
                concept_type: o.concept_type.clone(),
                image: None,
            })
            .fold(Vec::new(), |mut v, p| {
                if !v
                    .iter()
                    .any(|q: &NewProfile| q.name == p.name && q.concept_type == p.concept_type)
                {
                    v.push(p);
                }
                v
            });
        for n in &names {
            done.push((k.pack, n.name.clone()));
        }
        e.import_profiles(packs.bytes(k.pack), &names).unwrap();
    }
    for ((element, k), source) in picked.iter().zip(&src.kinds) {
        let profile = e
            .model()
            .profile_by_name(&k.name, &k.concept_type)
            .and_then(|p| e.model().id(p).map(|i| i.into_owned()))
            .unwrap();
        run(
            &mut e,
            Command::SetConceptProfile {
                concept: element.clone(),
                profile: Some(profile),
            },
        );
        if let Some(name) = source.get(2) {
            run(
                &mut e,
                Command::Rename {
                    id: element.clone(),
                    name: name.clone(),
                },
            );
        }
        let node = e.model().by_id(element).unwrap();
        let has: Vec<String> = e
            .model()
            .properties(node)
            .into_iter()
            .map(|(k, _)| k.into_owned())
            .collect();
        for (i, (key, value)) in k.properties.iter().enumerate() {
            if !has.contains(key) {
                run(
                    &mut e,
                    Command::AddProperty {
                        id: element.clone(),
                        index: Some(i),
                        key: key.clone(),
                        value: value.clone(),
                    },
                );
            }
        }
        let objects: Vec<String> = e
            .model()
            .appearances(node)
            .filter_map(|o| e.model().id(o).map(|i| i.into_owned()))
            .collect();
        if let (Some(label), false) = (&k.label, objects.is_empty()) {
            run(
                &mut e,
                Command::SetLabelExpression {
                    ids: objects,
                    expression: Some(label.clone()),
                },
            );
        }
    }
    e.save_at(Some(DosTime::new(DATE.0, DATE.1, DATE.2, 0, 0, 0)))
}

fn build(card: &Card, packs: &Packs) -> Vec<u8> {
    let src: Source = json(&starters_dir().join(&card.id).join("source.json"));
    if src.from.is_some() {
        assert!(
            src.folders.is_empty() && src.elements.is_empty() && src.views.is_empty(),
            "{}: a starter rewritten from a file has only kinds",
            card.id
        );
        rewrite(card, &src, packs)
    } else {
        assert!(src.kinds.is_empty(), "{}: kinds go on elements", card.id);
        generate(card, &src, packs)
    }
}

fn starter_bytes(card: &Card) -> Vec<u8> {
    let path = starters_dir().join(format!("{}.archimate", card.id));
    std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// The card's thumbnail: its view as the library draws a model's cover (`Model::cover`, drawn by
/// `web/src/Thumbnail.tsx`), as JSON.
fn thumbnail(card: &Card, bytes: Vec<u8>) -> String {
    let e = Editor::load(bytes).unwrap();
    let m = e.model();
    let view = m
        .views
        .iter()
        .find(|v| m.name_of(v.node) == card.thumbnail)
        .unwrap_or_else(|| panic!("{}: no view “{}”", card.id, card.thumbnail));
    let cover = m.cover(&m.id(view.node).unwrap()).unwrap();
    serde_json::to_string(&cover).unwrap() + "\n"
}

#[test]
fn built_starters_are_up_to_date() {
    let update = std::env::var_os("STRATA_UPDATE_STARTERS").is_some();
    let packs = Packs::load();
    let mut stale = Vec::new();
    for card in cards() {
        let built = build(&card, &packs);
        let files = [
            (
                starters_dir().join(format!("{}.archimate", card.id)),
                built.clone(),
            ),
            (
                starters_dir().join(format!("{}.cover.json", card.id)),
                thumbnail(&card, built).into_bytes(),
            ),
        ];
        for (path, bytes) in files {
            if update {
                std::fs::write(&path, &bytes).unwrap();
            } else if std::fs::read(&path).ok().as_deref() != Some(&bytes[..]) {
                stale.push(path.display().to_string());
            }
        }
    }
    assert!(
        stale.is_empty(),
        "stale starters: {}; run scripts/build-starters (STRATA_UPDATE_STARTERS=1 cargo test -p strata-core --test starters)",
        stale.join(", ")
    );
}

/// What `strata check` checks, with no note either: every specialization a starter holds is
/// used, is a pack's kind and has the pack's image.
#[test]
fn every_starter_passes_the_check_and_uses_its_specializations() {
    let packs = Packs::load();
    for card in cards() {
        let mut e = Editor::load(starter_bytes(&card)).unwrap();
        let report = e.problems().clone();
        assert_eq!(
            (report.errors, report.warnings),
            (0, 0),
            "{}: {:?}",
            card.id,
            report.problems
        );
        assert!(
            !report
                .problems
                .iter()
                .any(|p| p.kind == ProblemKind::UnusedProfile),
            "{}: an unused specialization",
            card.id
        );
        for p in e.model().profile_list() {
            assert!(p.uses > 0, "{}: {} is unused", card.id, p.name);
            let kind = packs.kind(&p.name, &p.concept_type);
            assert_eq!(kind.name, p.name, "{}: named as in its pack", card.id);
            let image = p.image.as_deref().and_then(|i| e.image(i));
            assert_eq!(
                image,
                kind.image.map(|i| i.1),
                "{}: {} has its pack's image",
                card.id,
                p.name
            );
        }
        // A starter round-trips, and so does its copy with new ids.
        assert_eq!(e.save(), starter_bytes(&card), "{}", card.id);
        let mut copy = Editor::copy_of(starter_bytes(&card), 1).unwrap();
        assert_eq!(copy.problems().errors, 0, "{}", card.id);
    }
}

#[test]
fn the_cards_are_well_formed() {
    let cards = cards();
    let mut ids: Vec<&str> = cards.iter().map(|c| c.id.as_str()).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), cards.len(), "ids are unique");
    for c in &cards {
        assert!(!c.name.is_empty() && !c.description.is_empty(), "{}", c.id);
        assert!(
            c.description.len() <= 90 && !c.description.ends_with('.'),
            "{}: one short line",
            c.id
        );
        assert!(
            starters_dir().join(&c.id).join("source.json").exists(),
            "{}: has a source",
            c.id
        );
    }
    // Every source belongs to a card.
    for entry in std::fs::read_dir(starters_dir()).unwrap() {
        let entry = entry.unwrap();
        if entry.file_type().unwrap().is_dir() {
            let name = entry.file_name().into_string().unwrap();
            assert!(cards.iter().any(|c| c.id == name), "{name} has no card");
        }
    }
}
