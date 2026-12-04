//! New models, as Archi makes them: the empty model of File › New › Empty Model, and a copy of a
//! starter model or of an Archi template (`.architemplate`, File › New › Model from Template)
//! with new ids. Both are unsaved: the app asks where to save them.
//!
//! What Archi does (Archi 5.5.0):
//!
//! - **Empty model** (`EditorModelManager.createNewModel`): named "(new model)", with the nine
//!   default folders of `ArchimateModel.addDefaultFolders` (Strategy, Business, Application,
//!   Technology & Physical, Motivation, Implementation & Migration, Other, Relations, Views),
//!   one ArchiMate view "Default View" in Views, version 5.0.0 (`ModelVersion.VERSION`), and
//!   ids `id-` + a UUID's 32 hex digits (`UUIDFactory.createID`). Its command stack is clean:
//!   closing it untouched asks nothing.
//! - **Template** (`NewArchimateModelFromTemplateWizard.createNewModel`): an `.architemplate`
//!   is a ZIP file holding `manifest.xml` (name, description, key thumbnail), thumbnails under
//!   `Thumbnails/` and the model as `model.archimate`, which is itself an archive (a ZIP with
//!   `model.xml` and images) when the model has images (`TemplateManager`,
//!   `SaveArchimateModelAsTemplateWizard`). Archi opens the model, prefixes its name with
//!   "(new) ", sets version 5.0.0, forgets its file and gives every object with an id a new one
//!   (`UUIDFactory.generateNewIDs`): the model, folders, concepts, views, diagram objects,
//!   connections and specializations. References follow, as EMF resolves them by object.
//!
//! strata copies its bundled starters the way Archi copies a template, keeping their name.

use crate::archive::{self, Zip};
use crate::ids::IdGen;
use crate::xml::{Attr, Document, escape_attr};

/// The name Archi gives a new empty model.
pub const NEW_MODEL_NAME: &str = "(new model)";
/// What Archi puts before the name of a model made from a template.
pub const TEMPLATE_PREFIX: &str = "(new) ";
/// Archi's model version (`ModelVersion.VERSION`), which a new model and a copy get.
pub const MODEL_VERSION: &str = "5.0.0";

/// A template's entry holding the model.
pub const TEMPLATE_MODEL_ENTRY: &str = "model.archimate";
/// A template's manifest entry.
pub const TEMPLATE_MANIFEST_ENTRY: &str = "manifest.xml";

/// Archi's default folders, in order: name and `type`.
pub const DEFAULT_FOLDERS: [(&str, &str); 9] = [
    ("Strategy", "strategy"),
    ("Business", "business"),
    ("Application", "application"),
    ("Technology & Physical", "technology"),
    ("Motivation", "motivation"),
    ("Implementation & Migration", "implementation_migration"),
    ("Other", "other"),
    ("Relations", "relations"),
    ("Views", "diagrams"),
];

/// The attributes that refer to other objects by id (EMF's non-containment references):
/// a relationship's ends, a concept's specializations, the concept or view a diagram object
/// or connection shows, a connection's ends and an object's incoming connections.
const REFERENCES: [&str; 7] = [
    "source",
    "target",
    "profiles",
    "archimateElement",
    "archimateRelationship",
    "model",
    "targetConnections",
];

/// The bytes Archi writes for a new empty model (File › New › Empty Model), with new ids.
pub fn empty_model(ids: &mut IdGen) -> Vec<u8> {
    let mut xml = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<archimate:model \
         xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" \
         xmlns:archimate=\"http://www.archimatetool.com/archimate\" name=\"{}\" id=\"{}\" \
         version=\"{MODEL_VERSION}\">\n",
        escape_attr(NEW_MODEL_NAME, b'"'),
        ids.next_id()
    );
    for (name, ty) in DEFAULT_FOLDERS {
        let folder = format!(
            "  <folder name=\"{}\" id=\"{}\" type=\"{ty}\"",
            escape_attr(name, b'"'),
            ids.next_id()
        );
        if ty == "diagrams" {
            xml.push_str(&format!(
                "{folder}>\n    <element xsi:type=\"archimate:ArchimateDiagramModel\" \
                 name=\"Default View\" id=\"{}\"/>\n  </folder>\n",
                ids.next_id()
            ));
        } else {
            xml.push_str(&format!("{folder}/>\n"));
        }
    }
    xml.push_str("</archimate:model>\n");
    xml.into_bytes()
}

/// A copy of a model's XML as Archi copies a template: every element with an `id` gets a new
/// one and every reference follows, the version becomes 5.0.0 and, with `prefix`, the name gets
/// it in front. Everything else is kept byte for byte: the file's form, unknown elements and
/// attributes, line endings. A reference to an id the model does not have is kept as it is.
pub fn renew_ids(doc: &Document, ids: &mut IdGen, prefix: Option<&str>) -> String {
    let root = doc.root();
    let all: Vec<_> = std::iter::once(root)
        .chain(doc.descendants(root))
        .filter(|&n| doc.is_element(n))
        .collect();
    let mut new_ids = std::collections::HashMap::new();
    // (start, end, replacement) of attribute values, in file order.
    let mut edits: Vec<(usize, usize, String)> = Vec::new();
    for &n in &all {
        for a in doc.attrs(n) {
            if doc.attr_name(a) == "id" {
                let id = ids.next_id();
                new_ids
                    .entry(doc.attr_raw_value(a).to_string())
                    .or_insert_with(|| id.clone());
                edits.push(value_edit(a, id));
            }
        }
    }
    for &n in &all {
        for a in doc.attrs(n) {
            let name = doc.attr_name(a);
            let value = doc.attr_raw_value(a);
            if n == root && name == "version" {
                edits.push(value_edit(a, MODEL_VERSION.to_string()));
            } else if let Some(p) = prefix.filter(|_| n == root && name == "name") {
                let renamed = format!("{p}{}", doc.attr_value(a));
                edits.push(value_edit(
                    a,
                    escape_attr(&renamed, quote(doc, a)).into_owned(),
                ));
            } else if n != root
                && REFERENCES.contains(&name)
                && value.split_whitespace().any(|v| new_ids.contains_key(v))
            {
                let mapped: Vec<&str> = value
                    .split_whitespace()
                    .map(|v| new_ids.get(v).map_or(v, String::as_str))
                    .collect();
                edits.push(value_edit(a, mapped.join(" ")));
            }
        }
    }
    edits.sort_by_key(|e| e.0);
    let src = doc.source();
    let mut out = String::with_capacity(src.len());
    let mut at = 0;
    for (start, end, value) in edits {
        out.push_str(&src[at..start]);
        out.push_str(&value);
        at = end;
    }
    out.push_str(&src[at..]);
    out
}

fn value_edit(a: &Attr, value: String) -> (usize, usize, String) {
    let span = a.value_span();
    (span.start as usize, span.end() as usize, value)
}

/// The quote character around an attribute's value.
fn quote(doc: &Document, a: &Attr) -> u8 {
    let span = a.value_span();
    doc.source().as_bytes()[span.end() as usize]
}

/// An Archi template (`.architemplate`): its manifest's name and description and the model's
/// bytes (plain XML or an archive).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Template {
    pub name: String,
    pub description: String,
    pub model: Vec<u8>,
}

/// Why a template could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemplateError(pub String);

impl std::fmt::Display for TemplateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for TemplateError {}

/// Whether the bytes are an Archi template: a ZIP file with a `model.archimate` entry and no
/// `model.xml` (which would make it a model archive).
pub fn is_template(bytes: &[u8]) -> bool {
    archive::looks_like_zip(bytes)
        && Zip::read(bytes.to_vec()).is_ok_and(|z| {
            let names = z.names();
            names.iter().any(|n| n == TEMPLATE_MODEL_ENTRY)
                && !names.iter().any(|n| n == archive::MODEL_ENTRY)
        })
}

/// Reads an Archi template: the model entry and, when there is one, the manifest's name and
/// description (empty when missing, as Archi shows them).
pub fn read_template(bytes: Vec<u8>) -> Result<Template, TemplateError> {
    let zip = Zip::read(bytes)
        .map_err(|e| TemplateError(format!("this template could not be read: {e}")))?;
    let model = zip.file(TEMPLATE_MODEL_ENTRY).ok_or_else(|| {
        TemplateError(format!(
            "this template has no {TEMPLATE_MODEL_ENTRY}, which Archi writes in every template"
        ))
    })?;
    let manifest = zip
        .file(TEMPLATE_MANIFEST_ENTRY)
        .and_then(|b| Document::parse(b).ok());
    let field = |name: &str| {
        manifest
            .as_ref()
            .and_then(|d| {
                d.child_named(d.root(), name)
                    .map(|n| d.text(n).trim().to_string())
            })
            .unwrap_or_default()
    };
    Ok(Template {
        name: field("name"),
        description: field("description"),
        model,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renewing_ids_maps_references_and_keeps_everything_else() {
        let xml = "<?xml version=\"1.0\"?>\r\n<archimate:model xmlns:archimate=\"a\" name='A &amp; B' id=\"m\" version=\"4.9.0\">\r\n  \
                   <folder id=\"f\"><element xsi:type=\"archimate:Node\" id=\"n\" profiles=\"p q\" x:keep=\"n\"/>\
                   <element id=\"r\" source=\"n\" target=\"gone\"/></folder>\r\n  <profile id=\"p\"/>\r\n</archimate:model>\r\n";
        let doc = Document::parse(xml).unwrap();
        let out = renew_ids(&doc, &mut IdGen::new(1), Some(TEMPLATE_PREFIX));
        let mut g = IdGen::new(1);
        let [m, f, n, r, p] = [(); 5].map(|_| g.next_id());
        assert_eq!(
            out,
            format!(
                "<?xml version=\"1.0\"?>\r\n<archimate:model xmlns:archimate=\"a\" name='(new) A &amp; B' id=\"{m}\" version=\"5.0.0\">\r\n  \
                 <folder id=\"{f}\"><element xsi:type=\"archimate:Node\" id=\"{n}\" profiles=\"{p} q\" x:keep=\"n\"/>\
                 <element id=\"{r}\" source=\"{n}\" target=\"gone\"/></folder>\r\n  <profile id=\"{p}\"/>\r\n</archimate:model>\r\n"
            )
        );
    }

    #[test]
    fn an_empty_model_parses_with_archis_folders() {
        let bytes = empty_model(&mut IdGen::new(3));
        let m = crate::Model::load(bytes).unwrap();
        assert_eq!(m.summary().name, NEW_MODEL_NAME);
        assert_eq!(m.summary().stats.views, 1);
    }
}
