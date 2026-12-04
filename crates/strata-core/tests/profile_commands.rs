//! Editing specializations: each command changes only its own lines, undoes to the original
//! bytes and keeps the index current; added images and the save format; the label expression;
//! the specialization problems and their repairs (`fixtures/specialization-problems.archimate`).

mod common;

use common::{assert_index_current, assert_undo_redo, changed, editor, run, text};
use strata_core::commands::{NewEnd, Place, Repair};
use strata_core::validate::{ProblemKind, Severity};
use strata_core::{Command, Editor};

const SPECS: &[u8] = include_bytes!("../../../fixtures/specializations.archimate");
const PROBLEMS: &[u8] = include_bytes!("../../../fixtures/specialization-problems.archimate");
const FUNCTION_PNG: &str = "images/_s1FuncIcon0YQI9BEfCZHKJ.png";
const AKS_PNG: &str = "images/_s1AksIcon00YQI9BEfCZHKJ.png";

/// A small plain model in Archi's form: two nodes, a flow between them, one view.
const PLAIN: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="m" id="id-m" version="5.0.0">
  <folder name="Technology &amp; Physical" id="f-tech" type="technology">
    <element xsi:type="archimate:Node" name="A" id="n-a"/>
    <element xsi:type="archimate:Node" name="B" id="n-b"/>
  </folder>
  <folder name="Relations" id="f-rel" type="relations">
    <element xsi:type="archimate:FlowRelationship" id="r-flow" source="n-a" target="n-b"/>
  </folder>
  <folder name="Views" id="f-views" type="diagrams">
    <element xsi:type="archimate:ArchimateDiagramModel" name="V" id="v">
      <child xsi:type="archimate:DiagramObject" id="o-a" archimateElement="n-a">
        <bounds x="24" y="24" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c-flow" source="o-a" target="o-b" archimateRelationship="r-flow"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="o-b" targetConnections="c-flow" archimateElement="n-b">
        <bounds x="240" y="24" width="120" height="55"/>
      </child>
    </element>
  </folder>
  <profile name="Azure Function" id="p-func" conceptType="Node"/>
</archimate:model>
"#;

fn plain() -> Editor {
    let mut e = editor(PLAIN.as_bytes());
    e.seed_ids(7);
    e
}

fn s(v: &str) -> String {
    v.to_string()
}

fn create(name: Option<&str>, ty: &str) -> Command {
    Command::CreateProfile {
        name: name.map(s),
        concept_type: s(ty),
        image: None,
        assign: None,
    }
}

fn refused(e: &mut Editor, c: Command) -> String {
    let before = e.save();
    let err = e.execute(&c, 0.0).expect_err("refused").0;
    assert!(e.save() == before, "a refused command changed nothing");
    err
}

fn png(n: usize) -> Vec<u8> {
    let specs = editor(SPECS);
    specs.image([FUNCTION_PNG, AKS_PNG][n]).unwrap()
}

#[test]
fn create_profile_adds_one_line_after_the_others() {
    let mut e = plain();
    let before = text(&e);
    let o = run(&mut e, create(Some("AKS Cluster"), "Node"));
    let id = o.created.profiles[0].clone();
    assert!(o.delta.profiles);
    let (removed, added) = changed(&before, &text(&e));
    assert!(removed.is_empty());
    assert_eq!(
        added,
        [format!(
            "  <profile name=\"AKS Cluster\" id=\"{id}\" conceptType=\"Node\"/>\n"
        )]
    );
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Create specialization “AKS Cluster”")
    );
    assert_index_current(&e);
    assert_undo_redo(&mut e, PLAIN.as_bytes());
}

#[test]
fn new_names_are_archis_and_names_are_unique_per_type_ignoring_case() {
    let mut e = plain();
    let o = run(&mut e, create(None, "Node"));
    let names = |e: &Editor| {
        e.model()
            .profile_list()
            .into_iter()
            .map(|p| p.name)
            .collect::<Vec<_>>()
    };
    assert_eq!(names(&e).last().unwrap(), "Specialization 1");
    run(&mut e, create(None, "Node"));
    assert_eq!(names(&e).last().unwrap(), "Specialization 2");
    // The same name for another type is fine.
    run(&mut e, create(Some("Azure Function"), "Device"));
    assert!(refused(&mut e, create(Some("azure FUNCTION"), "Node")).contains("already"));
    assert!(refused(&mut e, create(Some("   "), "Node")).contains("needs a name"));
    assert!(refused(&mut e, create(Some("X"), "Nothing")).contains("not an ArchiMate"));
    // Renaming to another's name is refused; a change of case of its own is not.
    let first = o.created.profiles[0].clone();
    assert!(
        refused(
            &mut e,
            Command::RenameProfile {
                id: first.clone(),
                name: s("Specialization 2")
            }
        )
        .contains("already")
    );
    run(
        &mut e,
        Command::RenameProfile {
            id: first,
            name: s("SPECIALIZATION 1"),
        },
    );
    assert_index_current(&e);
}

#[test]
fn rename_changes_only_the_name_and_every_object_follows() {
    let mut e = editor(SPECS);
    let before = text_of(&e);
    let o = run(
        &mut e,
        Command::RenameProfile {
            id: s("p-function"),
            name: s("Function App"),
        },
    );
    let after = text_of(&e);
    let (removed, added) = changed(&before, &after);
    assert_eq!(removed.len(), 1);
    assert_eq!(
        added,
        [s(
            "  <profile name=\"Function App\" id=\"p-function\" imagePath=\"images/_s1FuncIcon0YQI9BEfCZHKJ.png\" conceptType=\"Node\"/>\n"
        )]
    );
    // The concepts that have it are redrawn (their labels and tree rows name it).
    assert!(o.delta.profiles);
    assert!(o.delta.upserted.contains(&s("e-orders")));
    assert!(o.delta.views.contains(&s("v-main")));
    assert_undo_redo(&mut e, SPECS);
}

/// `model.xml` of an archive editor, as text.
fn text_of(e: &Editor) -> String {
    String::from_utf8(e.model().save()).unwrap()
}

#[test]
fn set_profile_image_changes_one_attribute_and_refuses_relationships() {
    let mut e = editor(SPECS);
    let before = text_of(&e);
    run(
        &mut e,
        Command::SetProfileImage {
            id: s("p-vm"),
            image: Some(s(AKS_PNG)),
        },
    );
    let (removed, added) = changed(&before, &text_of(&e));
    assert_eq!(
        (removed, added),
        (
            vec![s(
                "  <profile name=\"Virtual Machine\" id=\"p-vm\" conceptType=\"Node\"/>\n"
            )],
            vec![s(
                "  <profile name=\"Virtual Machine\" id=\"p-vm\" imagePath=\"images/_s1AksIcon00YQI9BEfCZHKJ.png\" conceptType=\"Node\"/>\n"
            )]
        )
    );
    // Its object draws it now.
    let vm = e
        .model()
        .view("v-main")
        .unwrap()
        .nodes
        .into_iter()
        .find(|n| n.id == "o-vm")
        .unwrap();
    assert_eq!(vm.image.as_deref(), Some(AKS_PNG));
    assert!(
        refused(
            &mut e,
            Command::SetProfileImage {
                id: s("p-calls"),
                image: Some(s(AKS_PNG))
            }
        )
        .contains("has no image")
    );
    assert!(
        refused(
            &mut e,
            Command::SetProfileImage {
                id: s("p-vm"),
                image: Some(s("images/nothing.png"))
            }
        )
        .contains("holds no image")
    );
    run(
        &mut e,
        Command::SetProfileImage {
            id: s("p-function"),
            image: None,
        },
    );
    assert_undo_redo(&mut e, SPECS);
}

#[test]
fn delete_profile_clears_it_from_every_concept_first() {
    let mut e = editor(SPECS);
    let before = text_of(&e);
    assert_eq!(e.model().profile_uses("p-function").unwrap().len(), 3);
    run(
        &mut e,
        Command::DeleteProfile {
            id: s("p-function"),
        },
    );
    let after = text_of(&e);
    let (removed, _) = changed(&before, &after);
    assert!(removed.iter().any(|l| l.contains("id=\"p-function\"")));
    assert!(!after.contains("p-function"), "no reference is left");
    assert!(after.contains(
        "<element xsi:type=\"archimate:Node\" name=\"Orders function\" id=\"e-orders\"/>"
    ));
    assert_eq!(e.model().stats().dangling, 0);
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Delete specialization “Azure Function”")
    );
    assert_undo_redo(&mut e, SPECS);
}

#[test]
fn set_concept_profile_replaces_the_list_with_one() {
    let mut e = editor(PROBLEMS);
    let before = text(&e);
    run(
        &mut e,
        Command::SetConceptProfile {
            concept: s("o-two"),
            profile: Some(s("p-two")),
        },
    );
    let (removed, added) = changed(&before, &text(&e));
    assert_eq!(
        (removed, added),
        (
            vec![s(
                "    <element xsi:type=\"archimate:Node\" name=\"Two\" id=\"n-two\" profiles=\"p-ok p-two\"/>\n"
            )],
            vec![s(
                "    <element xsi:type=\"archimate:Node\" name=\"Two\" id=\"n-two\" profiles=\"p-two\"/>\n"
            )]
        )
    );
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Set the specialization of “Two” to “Second”")
    );
    run(
        &mut e,
        Command::SetConceptProfile {
            concept: s("n-two"),
            profile: None,
        },
    );
    assert!(text(&e).contains("<element xsi:type=\"archimate:Node\" name=\"Two\" id=\"n-two\"/>"));
    assert!(
        refused(
            &mut e,
            Command::SetConceptProfile {
                concept: s("n-two"),
                profile: Some(s("p-actor"))
            }
        )
        .contains("specialization of Business Actor, not of Node")
    );
    assert_undo_redo(&mut e, PROBLEMS);
}

#[test]
fn a_concept_gains_profiles_after_its_name_and_id() {
    let mut e = plain();
    let before = text(&e);
    run(
        &mut e,
        Command::SetConceptProfile {
            concept: s("n-a"),
            profile: Some(s("p-func")),
        },
    );
    let (_, added) = changed(&before, &text(&e));
    assert_eq!(
        added,
        [s(
            "    <element xsi:type=\"archimate:Node\" name=\"A\" id=\"n-a\" profiles=\"p-func\"/>\n"
        )]
    );
    assert_undo_redo(&mut e, PLAIN.as_bytes());
}

#[test]
fn creating_with_a_profile_is_one_step() {
    let mut e = plain();
    run(&mut e, create(Some("Calls"), "FlowRelationship"));
    let calls = e
        .model()
        .profile_list()
        .into_iter()
        .find(|p| p.name == "Calls")
        .unwrap()
        .id;
    let after_profile = e.save();
    let place = Place {
        view: s("v"),
        parent: None,
        x: 24,
        y: 200,
        width: None,
        height: None,
    };
    let o = run(
        &mut e,
        Command::CreateElement {
            element_type: s("Node"),
            name: Some(s("Orders")),
            place: Some(place),
            profile: Some(s("p-func")),
            preset: None,
        },
    );
    let id = &o.created.concepts[0];
    assert_eq!(e.model().concept(id).unwrap().specializations, ["p-func"]);
    let object = o.created.objects[0].clone();
    let o = run(
        &mut e,
        Command::Connect {
            view: s("v"),
            source: Some(s("o-a")),
            target: Some(object),
            new_end: None,
            relationship_type: s("FlowRelationship"),
            name: None,
            profile: Some(calls.clone()),
        },
    );
    let rel = &o.created.concepts[0];
    assert_eq!(
        e.model().concept(rel).unwrap().specializations,
        std::slice::from_ref(&calls)
    );
    // A new end with a specialization.
    let o = run(
        &mut e,
        Command::Connect {
            view: s("v"),
            source: Some(s("o-b")),
            target: None,
            new_end: Some(NewEnd {
                concept: None,
                element_type: Some(s("Node")),
                name: None,
                profile: Some(s("p-func")),
                parent: None,
                x: 400,
                y: 200,
                width: None,
                height: None,
                preset: None,
            }),
            relationship_type: s("FlowRelationship"),
            name: None,
            profile: None,
        },
    );
    let end = e.model().concept(&o.created.concepts[0]).unwrap();
    assert_eq!(end.specializations, ["p-func"]);
    // Named after its specialization, as Archi names it.
    assert_eq!(end.name, "Azure Function");
    // A specialization of another type is refused, and nothing is created.
    assert!(
        refused(
            &mut e,
            Command::CreateElement {
                element_type: s("Device"),
                name: None,
                place: None,
                profile: Some(s("p-func")),
                preset: None,
            }
        )
        .contains("not of Device")
    );
    assert_undo_redo(&mut e, PLAIN.as_bytes());
    e.undo();
    e.undo();
    e.undo();
    assert!(e.save() == after_profile, "each creation is one undo step");
}

#[test]
fn create_profile_with_an_image_and_assign_is_one_step() {
    let mut e = plain();
    let path = e.add_image(png(0), Some("Function.PNG")).unwrap();
    assert!(
        path.starts_with("images/_") && path.ends_with(".png"),
        "{path}"
    );
    assert_eq!(path.len(), "images/".len() + 23 + 4);
    // The same bytes again: the same image.
    assert_eq!(e.add_image(png(0), Some("other.png")).unwrap(), path);
    assert!(e.add_image(b"not an image".to_vec(), None).is_err());
    assert!(
        e.save() == PLAIN.as_bytes(),
        "adding an image changes no byte"
    );
    assert!(!e.saves_as_archive());
    run(
        &mut e,
        Command::CreateProfile {
            name: Some(s("AKS Cluster")),
            concept_type: s("Node"),
            image: Some(path.clone()),
            assign: Some(s("o-b")),
        },
    );
    assert_eq!(e.model().concept("n-b").unwrap().specializations.len(), 1);
    let node = e
        .model()
        .view("v")
        .unwrap()
        .nodes
        .into_iter()
        .find(|n| n.id == "o-b")
        .unwrap();
    assert_eq!(node.image.as_deref(), Some(path.as_str()));
    // The plain model now refers to an image: it is saved as an archive, model.xml first.
    assert!(e.saves_as_archive());
    let zip = e.save();
    assert!(zip.starts_with(b"PK\x03\x04\x14\x00\x08\x08\x08\x00"));
    assert_eq!(&zip[30..39], b"model.xml");
    let reopened = Editor::load(zip).unwrap();
    assert!(reopened.is_archive());
    assert_eq!(reopened.model().save(), e.model().save());
    assert_eq!(reopened.image(&path).unwrap(), png(0));
    assert_eq!(
        reopened
            .images()
            .iter()
            .map(|i| i.path.clone())
            .collect::<Vec<_>>(),
        std::slice::from_ref(&path)
    );
    // Beside a .git folder: plain XML and the image as a file.
    let (xml, images) = e.save_with_images_folder();
    assert_eq!(xml, e.model().save());
    assert_eq!(images, [(path, png(0))]);
    // Undone, it is the plain model again.
    e.undo();
    assert!(e.save() == PLAIN.as_bytes());
    assert!(!e.saves_as_archive());
}

#[test]
fn an_archive_gains_an_added_image_as_a_new_entry() {
    let mut e = editor(SPECS);
    // The archive already holds these bytes.
    assert_eq!(e.add_image(png(1), None).unwrap(), AKS_PNG);
    // New bytes: a GIF of 1 x 1.
    let gif = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;".to_vec();
    let path = e.add_image(gif.clone(), None).unwrap();
    assert!(path.ends_with(".gif"));
    run(
        &mut e,
        Command::SetProfileImage {
            id: s("p-vm"),
            image: Some(path.clone()),
        },
    );
    let saved = Editor::load(e.save()).unwrap();
    assert_eq!(saved.image(&path).unwrap(), gif);
    assert_eq!(
        saved.image(FUNCTION_PNG).unwrap(),
        png(0),
        "the others are kept"
    );
    e.undo();
    assert!(e.save() == SPECS);
}

#[test]
fn images_from_a_folder_are_held_under_their_path() {
    let model = PLAIN.replace(
        "<profile name=\"Azure Function\" id=\"p-func\" conceptType=\"Node\"/>",
        "<profile name=\"Azure Function\" id=\"p-func\" imagePath=\"images/_f.png\" conceptType=\"Node\"/>",
    );
    let mut e = editor(model.as_bytes());
    let missing = |e: &mut Editor| {
        e.problems()
            .problems
            .iter()
            .filter(|p| p.kind == ProblemKind::ProfileImage)
            .count()
    };
    assert_eq!(missing(&mut e), 1);
    assert!(!e.load_image("images/_f.png", b"nope".to_vec()));
    assert!(e.load_image("images/_f.png", png(0)));
    assert_eq!(missing(&mut e), 0);
    assert_eq!(e.image("images/_f.png").unwrap(), png(0));
}

#[test]
fn the_specialization_label_is_a_feature_and_is_rendered() {
    let mut e = editor(SPECS);
    let before = text_of(&e);
    run(
        &mut e,
        Command::SetLabelExpression {
            ids: vec![s("o-orders"), s("o-plain")],
            expression: Some(s(strata_core::view::SPECIALIZATION_LABEL)),
        },
    );
    let (_, added) = changed(&before, &text_of(&e));
    assert!(added.iter().any(|l| l.contains(
        "<feature name=\"labelExpression\" value=\"${name}${if:${specialization}: «${specialization}»}\"/>"
    )), "{added:?}");
    let nodes = e.model().view("v-main").unwrap().nodes;
    let label = |id: &str| nodes.iter().find(|n| n.id == id).unwrap().label.clone();
    assert_eq!(
        label("o-orders").as_deref(),
        Some("Orders function «Azure Function»")
    );
    assert_eq!(label("o-plain").as_deref(), Some("Plain node"));
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Change the label of 2 objects")
    );
    run(
        &mut e,
        Command::SetLabelExpression {
            ids: vec![s("o-orders")],
            expression: None,
        },
    );
    assert_undo_redo(&mut e, SPECS);
}

#[test]
fn labels_render_as_archi_renders_them() {
    use strata_core::view::render_label;
    assert_eq!(render_label("${name}", "A", "").as_deref(), Some("A"));
    assert_eq!(
        render_label(
            "${name}${if:${specialization}: «${specialization}»}",
            "A",
            "S"
        )
        .as_deref(),
        Some("A «S»")
    );
    assert_eq!(
        render_label(
            "${name}${if:${specialization}: «${specialization}»}",
            "A",
            ""
        )
        .as_deref(),
        Some("A")
    );
    assert_eq!(
        render_label("${if:${specialization}:yes:no}", "A", "").as_deref(),
        Some("no")
    );
    assert_eq!(
        render_label("${nvl:${specialization}:none}", "A", "").as_deref(),
        Some("none")
    );
    assert_eq!(
        render_label("a\\nb\\:c", "A", "").as_deref(),
        Some("a\nb:c")
    );
    // Anything strata does not render: no label (the name is drawn).
    assert_eq!(render_label("${property:cost}", "A", ""), None);
    assert_eq!(render_label("$model{name}", "A", ""), None);
}

fn problems_of(e: &mut Editor) -> Vec<(ProblemKind, Severity, String)> {
    e.problems()
        .problems
        .iter()
        .map(|p| (p.kind, p.severity, p.id.clone().unwrap_or_default()))
        .collect()
}

#[test]
fn the_problems_fixture_reports_each_planted_case_with_a_fix() {
    let mut e = editor(PROBLEMS);
    let report = e.problems().clone();
    let found: Vec<(ProblemKind, Severity, Option<&str>, Option<&str>)> = report
        .problems
        .iter()
        .map(|p| {
            (
                p.kind,
                p.severity,
                p.id.as_deref(),
                p.fix.as_ref().map(|f| f.label),
            )
        })
        .collect();
    use ProblemKind::*;
    use Severity::*;
    assert_eq!(
        found,
        [
            (
                DanglingReference,
                Error,
                Some("n-dangling"),
                Some("Remove reference")
            ),
            (
                ProfileType,
                Error,
                Some("n-wrong"),
                Some("Remove specialization")
            ),
            (ProfileCount, Warning, Some("n-two"), Some("Keep first")),
            (
                DuplicateProfile,
                Warning,
                Some("p-dup"),
                Some("Merge into one")
            ),
            (ProfileImage, Warning, Some("p-image"), Some("Choose image")),
            (UnusedProfile, Info, Some("p-unused"), Some("Delete")),
        ]
    );
    assert_eq!(
        report.problems[3].fix.as_ref().unwrap().repair,
        Repair::MergeProfiles {
            keep: s("p-ok"),
            remove: s("p-dup")
        }
    );
}

#[test]
fn each_repair_resolves_its_problem() {
    let mut e = editor(PROBLEMS);
    e.seed_ids(3);
    // Apply the first fix offered until none is left; each removes its own problem. Keeping the
    // first or removing a mismatch leaves a specialization unused, which is then deleted too.
    for _ in 0..20 {
        let Some((kind, id, repair)) = e
            .problems()
            .problems
            .iter()
            .find_map(|p| p.fix.clone().map(|f| (p.kind, p.id.clone(), f.repair)))
        else {
            break;
        };
        if let Repair::ChooseImage { profile } = &repair {
            let path = e.add_image(png(0), Some("chosen.png")).unwrap();
            run(
                &mut e,
                Command::SetProfileImage {
                    id: profile.clone(),
                    image: Some(path),
                },
            );
        } else {
            run(&mut e, Command::Repair { repair });
        }
        assert!(
            !e.problems()
                .problems
                .iter()
                .any(|p| p.kind == kind && p.id == id),
            "{kind:?} on {id:?} is repaired"
        );
        assert_index_current(&e);
    }
    assert_eq!(
        e.model().concept("n-dup").unwrap().specializations,
        ["p-ok"]
    );
    assert_eq!(
        e.model().concept("n-two").unwrap().specializations,
        ["p-ok"]
    );
    assert!(
        e.model()
            .concept("n-wrong")
            .unwrap()
            .specializations
            .is_empty()
    );
    assert!(
        e.model()
            .concept("n-dangling")
            .unwrap()
            .specializations
            .is_empty()
    );
    assert_eq!(e.model().stats().dangling, 0);
    assert!(problems_of(&mut e).is_empty(), "{:?}", problems_of(&mut e));
    assert_undo_redo(&mut e, PROBLEMS);
}

#[test]
fn merging_keeps_one_reference_when_a_concept_has_both() {
    let model = String::from_utf8(PROBLEMS.to_vec())
        .unwrap()
        .replace("profiles=\"p-ok p-two\"", "profiles=\"p-dup p-ok\"");
    let mut e = editor(model.as_bytes());
    run(
        &mut e,
        Command::Repair {
            repair: Repair::MergeProfiles {
                keep: s("p-ok"),
                remove: s("p-dup"),
            },
        },
    );
    assert_eq!(
        e.model().concept("n-two").unwrap().specializations,
        ["p-ok"]
    );
    assert_index_current(&e);
}
