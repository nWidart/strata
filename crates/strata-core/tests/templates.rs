//! New models (PLAN.md §7, S4; `strata_core::template`): the empty model is what Archi writes for
//! File › New › Empty Model, line for line; a starter's copy and a model made from an Archi
//! template (`.architemplate`, plain or with the model as a nested archive) get new ids for
//! everything that has one, with every reference following, as Archi's template wizard does.
//!
//! `fixtures/new-model.archimate` is Archi 5.5.0's own empty model: its command line
//! (`--createEmptyModel --saveModel`) wrote the root and the nine folders; the GUI's
//! `EditorModelManager.createNewModel` adds the name "(new model)" and one "Default View", which
//! were added in Archi's form, and Archi's command line re-saves the file byte for byte.

use std::collections::{HashMap, HashSet};

use strata_core::archive::{self, DosTime};
use strata_core::ids::IdGen;
use strata_core::template::{self, NEW_MODEL_NAME};
use strata_core::xml::Document;
use strata_core::{Editor, LoadError};

const NEW_MODEL: &[u8] = include_bytes!("../../../fixtures/new-model.archimate");
const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const SPECIALIZATIONS: &[u8] = include_bytes!("../../../fixtures/specializations.archimate");

/// The model's XML with its ids replaced by the same sequence in document order (and the
/// version made 5.0.0): two models that differ only by their ids give the same text.
fn normalized(xml: &[u8]) -> String {
    let doc = Document::parse(xml.to_vec()).unwrap();
    template::renew_ids(&doc, &mut IdGen::new(0), None)
}

fn model_xml(e: &Editor) -> Vec<u8> {
    e.model().save()
}

/// Every `id` attribute's value, in document order.
fn ids(xml: &[u8]) -> Vec<String> {
    let doc = Document::parse(xml.to_vec()).unwrap();
    let root = doc.root();
    std::iter::once(root)
        .chain(doc.descendants(root))
        .filter_map(|n| doc.attr(n, "id").map(|v| v.into_owned()))
        .collect()
}

#[test]
fn a_new_model_is_archis_empty_model_line_for_line() {
    let e = Editor::new_model(42);
    let ours = String::from_utf8(e.save()).unwrap();
    let theirs = normalized(NEW_MODEL);
    let ours_n = normalized(ours.as_bytes());
    assert_eq!(
        ours_n.lines().collect::<Vec<_>>(),
        theirs.lines().collect::<Vec<_>>()
    );
    assert_eq!(ours_n, theirs, "and the same line endings");
    // Archi's ids: "id-" and a version 4 UUID's 32 hex digits, all different.
    let all = ids(ours.as_bytes());
    assert_eq!(all.len(), 11, "the model, nine folders and the view");
    assert!(all.iter().all(|id| id.len() == 35 && id.starts_with("id-")));
    assert_eq!(all.iter().collect::<HashSet<_>>().len(), all.len());
    assert_ne!(Editor::new_model(43).save(), e.save(), "seeded apart");
    // Unsaved but clean, as Archi's (closing it untouched asks nothing), and valid.
    assert!(!e.history().dirty);
    assert_eq!(e.model().summary().name, NEW_MODEL_NAME);
    let mut e = e;
    let report = e.problems().clone();
    assert_eq!((report.errors, report.warnings), (0, 0));
}

#[test]
fn a_copy_has_new_ids_and_the_same_model() {
    for source in [ARCHISURANCE, SPECIALIZATIONS] {
        let original = Editor::load(source.to_vec()).unwrap();
        let copy = Editor::copy_of(source.to_vec(), 7).unwrap();
        let (before, after) = (model_xml(&original), model_xml(&copy));
        assert_eq!(normalized(&before), normalized(&after), "only ids change");
        let old: HashSet<_> = ids(&before).into_iter().collect();
        let new = ids(&after);
        assert_eq!(new.len(), old.len());
        assert!(new.iter().all(|id| !old.contains(id)), "every id is new");
        assert_eq!(new.iter().collect::<HashSet<_>>().len(), new.len());
        assert_eq!(copy.model().summary().name, original.model().summary().name);
        // References follow: the copy reports the same problems (none dangling).
        let mut copy = copy;
        let mut original = original;
        assert_eq!(copy.problems().errors, original.problems().errors);
        assert_eq!(
            copy.model().summary().stats.dangling,
            original.model().summary().stats.dangling
        );
        // Images are kept, an archive stays an archive, and the copy is clean.
        assert_eq!(copy.is_archive(), original.is_archive());
        let images = |e: &Editor| {
            e.images()
                .iter()
                .map(|i| (i.path.clone(), e.image(&i.path).unwrap()))
                .collect::<Vec<_>>()
        };
        assert_eq!(images(&copy), images(&original));
        assert!(!copy.history().dirty);
        // Reproducible for a seed, apart for another.
        assert_eq!(
            model_xml(&Editor::copy_of(source.to_vec(), 7).unwrap()),
            after
        );
        assert_ne!(
            model_xml(&Editor::copy_of(source.to_vec(), 8).unwrap()),
            after
        );
    }
}

#[test]
fn a_copy_makes_later_ids_from_its_seed() {
    let mut a = Editor::copy_of(ARCHISURANCE.to_vec(), 7).unwrap();
    let copied: HashSet<_> = ids(&model_xml(&a)).into_iter().collect();
    let out = a
        .execute(
            &strata_core::Command::CreateElement {
                element_type: "BusinessActor".into(),
                name: None,
                place: None,
                profile: None,
                preset: None,
            },
            0.0,
        )
        .unwrap();
    let created = &out.created.concepts[0];
    assert!(!copied.contains(created), "no id is made twice");
}

/// An `.architemplate` as Archi's "Save As Template" writes one: the manifest, a thumbnail and
/// the model (plain XML, or an archive when the model has images).
fn architemplate(model: &[u8]) -> Vec<u8> {
    let manifest = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<manifest type=\"model\" timestamp=\"1764806400000\">\n  <name>Team template</name>\n  <description>Folders &amp; views we start from</description>\n  <key-thumbnail>Thumbnails/1.png</key-thumbnail>\n</manifest>\n";
    // A thumbnail's bytes (strata does not read them).
    let png = b"\x89PNG\r\n\x1a\nthumbnail";
    archive::zip(
        &[
            (template::TEMPLATE_MANIFEST_ENTRY, manifest.as_bytes()),
            ("Thumbnails/1.png", png),
            (template::TEMPLATE_MODEL_ENTRY, model),
        ],
        Some(DosTime::new(2026, 1, 1, 0, 0, 0)),
    )
}

#[test]
fn an_archi_template_opens_as_a_new_model() {
    for (source, archive) in [(ARCHISURANCE, false), (SPECIALIZATIONS, true)] {
        let bytes = architemplate(source);
        assert!(template::is_template(&bytes));
        let t = template::read_template(bytes.clone()).unwrap();
        assert_eq!(
            (t.name.as_str(), t.description.as_str()),
            ("Team template", "Folders & views we start from")
        );
        assert_eq!(t.model, source);
        let original = Editor::load(source.to_vec()).unwrap();
        let e = Editor::from_template(bytes, 3).unwrap();
        // Archi's name, version and new ids; the nested archive's images are kept.
        assert_eq!(
            e.model().summary().name,
            format!("(new) {}", original.model().summary().name)
        );
        assert_eq!(e.model().summary().version, "5.0.0");
        assert_eq!(e.is_archive(), archive);
        assert_eq!(e.images().len(), original.images().len());
        let old: HashSet<_> = ids(&model_xml(&original)).into_iter().collect();
        assert!(ids(&model_xml(&e)).iter().all(|id| !old.contains(id)));
        let name = |n: &str| format!("name=\"{n}\"");
        let base = &original.model().summary().name;
        assert_eq!(
            normalized(&model_xml(&original)).replacen(
                &name(base),
                &name(&format!("(new) {base}")),
                1
            ),
            normalized(&model_xml(&e)),
            "only the name and the ids change"
        );
        assert!(!e.history().dirty);
    }
}

#[test]
fn templates_are_told_apart_from_models() {
    assert!(!template::is_template(ARCHISURANCE));
    assert!(!template::is_template(SPECIALIZATIONS), "a model archive");
    let no_model = archive::zip(&[("manifest.xml", b"<manifest/>")], None);
    assert!(!template::is_template(&no_model));
    let err = Editor::from_template(no_model, 1).unwrap_err();
    assert!(matches!(err, LoadError::Template(_)));
    assert!(err.to_string().contains("no model.archimate"), "{err}");
    // A template whose model is broken says where.
    let broken = architemplate(b"<archimate:model");
    let err = Editor::from_template(broken, 1).unwrap_err();
    assert!(matches!(err, LoadError::InTemplate(_)), "{err}");
    // A template without a manifest still opens (Archi needs only the model).
    let bare = archive::zip(&[(template::TEMPLATE_MODEL_ENTRY, ARCHISURANCE)], None);
    let t = template::read_template(bare).unwrap();
    assert_eq!((t.name, t.description), (String::new(), String::new()));
}

#[test]
fn a_copy_keeps_references_to_unknown_ids_and_the_files_form() {
    // CRLF line endings, an unknown attribute and a dangling reference survive the copy.
    let xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n<archimate:model xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xmlns:archimate=\"http://www.archimatetool.com/archimate\" name=\"M\" id=\"m\" version=\"4.9.0\">\r\n  <folder name=\"Business\" id=\"f\" type=\"business\">\r\n    <element xsi:type=\"archimate:BusinessActor\" name=\"A\" id=\"a\" x-extra=\"a\"/>\r\n  </folder>\r\n  <folder name=\"Relations\" id=\"r\" type=\"relations\">\r\n    <element xsi:type=\"archimate:AssociationRelationship\" id=\"rel\" source=\"a\" target=\"elsewhere\"/>\r\n  </folder>\r\n</archimate:model>\r\n";
    let e = Editor::copy_of(xml.as_bytes().to_vec(), 9).unwrap();
    let out = String::from_utf8(e.save()).unwrap();
    let map: HashMap<_, _> = ids(xml.as_bytes())
        .into_iter()
        .zip(ids(out.as_bytes()))
        .collect();
    let expected = xml
        .replace("version=\"4.9.0\"", "version=\"5.0.0\"")
        .replace("id=\"m\"", &format!("id=\"{}\"", map["m"]))
        .replace("id=\"f\"", &format!("id=\"{}\"", map["f"]))
        .replace("id=\"a\"", &format!("id=\"{}\"", map["a"]))
        .replace("id=\"r\"", &format!("id=\"{}\"", map["r"]))
        .replace("id=\"rel\"", &format!("id=\"{}\"", map["rel"]))
        .replace("source=\"a\"", &format!("source=\"{}\"", map["a"]));
    assert_eq!(out, expected);
}
