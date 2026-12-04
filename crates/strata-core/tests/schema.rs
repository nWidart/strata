//! Generates `src/schema/generated.rs` from Archi's metamodel (`fixtures/archi/archimate.ecore`)
//! and fails when the checked-in file is stale. `scripts/gen-schema` rewrites it
//! (`STRATA_UPDATE_SCHEMA=1`).
//!
//! The order is the one EMF's `XMLSaveImpl` writes with Archi's save options
//! (`ArchimateResourceFactory`: `OPTION_EXTENDED_META_DATA` with a `BasicExtendedMetaData`):
//!
//! - Features come in `EClassImpl.getEAllStructuralFeatures()` order: the supertypes' features,
//!   depth first in `eSuperTypes` order, each feature once, then the class's own.
//! - `XMLSaveImpl.Lookup.listFeatures` then moves the features whose extended metadata says
//!   `kind="element"` to the end, in `BasicExtendedMetaData.getAllElements()` order (the same
//!   walk, restricted to those features).
//! - Attributes and non-containment references are written as XML attributes, in that order;
//!   containments and `kind="element"` attributes are written as child elements after them.
//!   Transient features are not written.
//! - A feature is written only when it differs from its default (`eIsSet`): the
//!   `defaultValueLiteral`, else 0 for `EInt`, `false` for `EBoolean`, the first literal for an
//!   enum, and nothing (always written when set) for strings and references.

use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;

use strata_core::NodeId;
use strata_core::model::Model;
use strata_core::schema;
use strata_core::xml::Document;

const ECORE: &str = include_str!("../../../fixtures/archi/archimate.ecore");

/// Defaults Archi sets in its Java code rather than in `archimate.ecore`: `eIsSet` compares with
/// the `*_EDEFAULT` constant of the generated class, which Archi edited by hand.
/// `DiagramModelConnection.TEXT_POSITION_EDEFAULT` is `CONNECTION_TEXT_POSITION_MIDDLE`, so a
/// connection's label in the middle has no `textPosition` and one at the source has `"0"`.
const JAVA_DEFAULTS: &[(&str, &str, &str)] = &[("DiagramModelConnection", "textPosition", "1")];
const GENERATED: &str = "src/schema/generated.rs";

struct Feature {
    /// The XML name: the extended metadata `name`, else the feature name.
    xml: String,
    containment: bool,
    /// Extended metadata `kind="element"`.
    element_kind: bool,
    transient: bool,
    default: Option<String>,
    /// The type's class name (`Bounds`), for references.
    ty: Option<String>,
}

struct Class {
    xml: String,
    concrete: bool,
    supers: Vec<String>,
    features: Vec<Feature>,
}

fn annotation(doc: &Document, node: NodeId, key: &str) -> Option<String> {
    let a = doc.child_named(node, "eAnnotations")?;
    doc.elements(a)
        .find(|&d| doc.attr(d, "key").as_deref() == Some(key))
        .and_then(|d| doc.attr(d, "value").map(|v| v.into_owned()))
}

fn parse() -> BTreeMap<String, Class> {
    let doc = Document::parse(ECORE).unwrap();
    let root = doc.root();
    let mut enums: BTreeMap<String, String> = BTreeMap::new();
    let mut classes = BTreeMap::new();
    for c in doc.elements(root) {
        let ty = doc.attr(c, "xsi:type").unwrap_or_default();
        let name = doc.attr(c, "name").unwrap().into_owned();
        if ty == "ecore:EEnum" {
            let first = doc.child_named(c, "eLiterals").unwrap();
            let lit = doc
                .attr(first, "literal")
                .or_else(|| doc.attr(first, "name"))
                .unwrap();
            enums.insert(name, lit.into_owned());
            continue;
        }
        if ty != "ecore:EClass" {
            continue;
        }
        let flag = |a| doc.attr(c, a).as_deref() == Some("true");
        let supers = doc
            .attr(c, "eSuperTypes")
            .unwrap_or_default()
            .split_whitespace()
            .map(|s| s.trim_start_matches("#//").to_string())
            .collect();
        let features = doc
            .elements(c)
            .filter(|&f| doc.name(f) == "eStructuralFeatures")
            .map(|f| {
                let fname = doc.attr(f, "name").unwrap().into_owned();
                let etype = doc.attr(f, "eType").unwrap_or_default().into_owned();
                let local = etype.rsplit("//").next().unwrap_or("").to_string();
                let reference = doc.attr(f, "xsi:type").as_deref() == Some("ecore:EReference");
                let java = JAVA_DEFAULTS
                    .iter()
                    .find(|(c, f, _)| *c == name && *f == fname)
                    .map(|(_, _, d)| d.to_string());
                let default = if reference {
                    None
                } else if java.is_some() {
                    java
                } else if let Some(d) = doc.attr(f, "defaultValueLiteral") {
                    Some(d.into_owned())
                } else {
                    match local.as_str() {
                        "EInt" => Some("0".to_string()),
                        "EBoolean" => Some("false".to_string()),
                        "EString" => None,
                        other => enums.get(other).cloned(),
                    }
                };
                Feature {
                    xml: annotation(&doc, f, "name").unwrap_or(fname),
                    containment: doc.attr(f, "containment").as_deref() == Some("true"),
                    element_kind: annotation(&doc, f, "kind").as_deref() == Some("element"),
                    transient: doc.attr(f, "transient").as_deref() == Some("true"),
                    default,
                    ty: (reference && !etype.contains("Ecore#")).then_some(local),
                }
            })
            .collect();
        classes.insert(
            name.clone(),
            Class {
                xml: annotation(&doc, c, "name").unwrap_or(name),
                concrete: !flag("abstract") && !flag("interface"),
                supers,
                features,
            },
        );
    }
    classes
}

/// (class, feature index) pairs in `getEAllStructuralFeatures` order, or, with `elements_only`,
/// in `getAllElements` order.
fn all_features(
    classes: &BTreeMap<String, Class>,
    name: &str,
    elements_only: bool,
) -> Vec<(String, usize)> {
    let c = &classes[name];
    let mut out: Vec<(String, usize)> = Vec::new();
    for s in &c.supers {
        for f in all_features(classes, s, elements_only) {
            if !out.contains(&f) {
                out.push(f);
            }
        }
    }
    for (i, f) in c.features.iter().enumerate() {
        if (!elements_only || f.element_kind) && !out.contains(&(name.to_string(), i)) {
            out.push((name.to_string(), i));
        }
    }
    out
}

fn generate() -> String {
    let classes = parse();
    let mut rows: Vec<(String, String)> = Vec::new();
    for (name, class) in &classes {
        if !class.concrete {
            continue;
        }
        let elements = all_features(&classes, name, true);
        let mut ordered: Vec<(String, usize)> = all_features(&classes, name, false)
            .into_iter()
            .filter(|f| !elements.contains(f))
            .collect();
        ordered.extend(elements);
        let feature = |(c, i): &(String, usize)| &classes[c].features[*i];
        let mut attrs = String::new();
        let mut kids = String::new();
        for f in ordered.iter().map(feature).filter(|f| !f.transient) {
            if f.containment || f.element_kind {
                let ty =
                    f.ty.as_ref()
                        .filter(|t| classes.get(*t).is_some_and(|c| c.concrete))
                        .map(|t| &classes[t].xml);
                writeln!(
                    kids,
                    "            Child {{ name: {:?}, ty: {:?} }},",
                    f.xml,
                    ty.map(String::as_str)
                )
                .unwrap();
            } else {
                writeln!(
                    attrs,
                    "            Attribute {{ name: {:?}, default: {:?} }},",
                    f.xml,
                    f.default.as_deref()
                )
                .unwrap();
            }
        }
        let entry = format!(
            "    Class {{\n        name: {:?},\n        attributes: &[\n{attrs}        ],\n        children: &[\n{kids}        ],\n    }},\n",
            class.xml
        );
        rows.push((class.xml.clone(), entry));
    }
    rows.sort();
    let mut out = String::from(
        "// @generated by scripts/gen-schema from fixtures/archi/archimate.ecore (see\n\
         // crates/strata-core/tests/schema.rs). Do not edit.\n\n\
         use super::{Attribute, Child, Class};\n\n\
         /// Every concrete class of Archi's metamodel, by XML type name, sorted.\n\
         pub static CLASSES: &[Class] = &[\n",
    );
    for (_, entry) in rows {
        out.push_str(&entry);
    }
    out.push_str("];\n");
    out
}

#[test]
fn generated_schema_is_up_to_date() {
    let want = generate();
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(GENERATED);
    if std::env::var_os("STRATA_UPDATE_SCHEMA").is_some() {
        std::fs::write(&path, &want).unwrap();
        return;
    }
    let have = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        have == want,
        "{GENERATED} is stale: run scripts/gen-schema (STRATA_UPDATE_SCHEMA=1 cargo test -p strata-core --test schema)"
    );
}

/// Every file Archi wrote follows the schema's order: attributes and child elements we know
/// appear in schema order, and no attribute holds its default. This checks the generator's
/// reading of EMF against real files. (`fixtures/viewer-cases.archimate` is hand-written, not
/// saved by Archi, so it is not one of them.)
#[test]
fn archi_files_follow_the_schema_order() {
    let files: &[(&str, &[u8])] = &[
        (
            "Archisurance",
            include_bytes!("../../../fixtures/archi/Archisurance.archimate"),
        ),
        (
            "modelimporter-test",
            include_bytes!("../../../fixtures/archi/modelimporter-test.archimate"),
        ),
        (
            "reports-test",
            include_bytes!("../../../fixtures/archi/reports-test.archimate"),
        ),
        (
            "testCopySnapshot",
            include_bytes!("../../../fixtures/archi/testCopySnapshot.archimate"),
        ),
        (
            "testDeleteHandler",
            include_bytes!("../../../fixtures/archi/testDeleteHandler.archimate"),
        ),
        (
            "testFindReplace",
            include_bytes!("../../../fixtures/archi/testFindReplace.archimate"),
        ),
        (
            "testmodel1",
            include_bytes!("../../../fixtures/archi/testmodel1.archimate"),
        ),
    ];
    let mut seen = HashSet::new();
    let mut checked = 0;
    for (name, bytes) in files {
        let m = Model::load(bytes.to_vec()).unwrap();
        let doc = m.doc();
        for node in std::iter::once(doc.root()).chain(doc.descendants(doc.root())) {
            let Some(class) = schema::class_of(doc, node) else {
                continue;
            };
            seen.insert(class.name);
            let order: Vec<usize> = doc
                .attrs(node)
                .iter()
                .filter_map(|a| class.attribute(doc.attr_name(a)))
                .collect();
            assert!(
                order.is_sorted(),
                "{name}: attributes of <{}> out of order: {}",
                doc.name(node),
                doc.node_xml(node).lines().next().unwrap()
            );
            let order: Vec<usize> = doc
                .elements(node)
                .filter_map(|c| class.child(doc.name(c)))
                .collect();
            assert!(
                order.is_sorted(),
                "{name}: children of <{}> out of order (line {:?})",
                doc.name(node),
                doc.offset(node)
            );
            // Defaults are never written.
            for a in doc.attrs(node) {
                if let Some(i) = class.attribute(doc.attr_name(a)) {
                    let attr = &class.attributes[i];
                    assert!(
                        attr.default.is_none_or(|d| d != doc.attr_raw_value(a)),
                        "{name}: <{}> writes its default {}={:?}",
                        doc.name(node),
                        attr.name,
                        attr.default
                    );
                }
            }
            checked += 1;
        }
    }
    assert!(checked > 1300, "{checked}");
    for want in [
        "model",
        "Folder",
        "BusinessActor",
        "AccessRelationship",
        "ArchimateDiagramModel",
        "DiagramObject",
        "Connection",
        "Group",
        "Note",
        "DiagramModelReference",
        "Bounds",
        "Property",
        "DiagramModelBendpoint",
    ] {
        assert!(seen.contains(want), "no {want} in the corpus");
    }
}

#[test]
fn schema_knows_archi_classes() {
    let obj = schema::class("DiagramObject").unwrap();
    let attrs: Vec<_> = obj.attributes.iter().map(|a| a.name).collect();
    assert_eq!(
        attrs,
        [
            "id",
            "name",
            "targetConnections",
            "font",
            "fontColor",
            "lineWidth",
            "lineColor",
            "textAlignment",
            "fillColor",
            "alpha",
            "textPosition",
            "imagePath",
            "imagePosition",
            "archimateElement",
            "type"
        ]
    );
    let kids: Vec<_> = obj.children.iter().map(|c| c.name).collect();
    assert_eq!(kids, ["bounds", "feature", "sourceConnection", "child"]);
    let bounds = schema::class("Bounds").unwrap();
    let defaults: Vec<_> = bounds
        .attributes
        .iter()
        .map(|a| (a.name, a.default))
        .collect();
    assert_eq!(
        defaults,
        [
            ("x", Some("0")),
            ("y", Some("0")),
            ("width", Some("-1")),
            ("height", Some("-1"))
        ]
    );
    let actor = schema::class("BusinessActor").unwrap();
    let kids: Vec<_> = actor.children.iter().map(|c| c.name).collect();
    assert_eq!(kids, ["feature", "documentation", "property"]);
    assert_eq!(
        actor.children[2].ty,
        Some("Property"),
        "properties are typed"
    );
    let note = schema::class("Note").unwrap();
    assert!(note.child("content").is_some());
    let rel = schema::class("AccessRelationship").unwrap();
    let attrs: Vec<_> = rel.attributes.iter().map(|a| a.name).collect();
    assert_eq!(
        attrs,
        ["name", "id", "profiles", "source", "target", "accessType"]
    );
}
