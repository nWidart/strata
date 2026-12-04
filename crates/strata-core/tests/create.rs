//! Creating elements, relationships, notes and groups, and adding existing concepts to a view:
//! the fragments have the form Archi writes (compared with what Archi wrote in the fixtures),
//! each command touches only its own lines, undo gives the original bytes back, the index stays
//! current, invalid relationships are refused, and random create and delete sequences keep
//! Archi's invariants.

mod common;

use std::collections::BTreeSet;

use common::*;
use strata_core::commands::{NewEnd, Place};
use strata_core::metamodel::{ELEMENT_TYPES, relationship_type};
use strata_core::rules;
use strata_core::{Command, Editor, Model, NodeId};

const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const TESTMODEL: &[u8] = include_bytes!("../../../fixtures/archi/testmodel1.archimate");
const ARCHI_WRITTEN: &[&[u8]] = &[
    ARCHISURANCE,
    TESTMODEL,
    include_bytes!("../../../fixtures/archi/modelimporter-test.archimate"),
    include_bytes!("../../../fixtures/archi/reports-test.archimate"),
    include_bytes!("../../../fixtures/archi/testCopySnapshot.archimate"),
    include_bytes!("../../../fixtures/archi/testDeleteHandler.archimate"),
    include_bytes!("../../../fixtures/archi/testFindReplace.archimate"),
];

/// The Business Function View of Archisurance.
const VIEW: &str = "3722";

fn seeded(bytes: &[u8]) -> Editor {
    let mut e = editor(bytes);
    e.seed_ids(42);
    e
}

fn place(view: &str, parent: Option<&str>, x: i32, y: i32) -> Place {
    Place {
        view: view.into(),
        parent: parent.map(str::to_string),
        x,
        y,
        width: None,
        height: None,
    }
}

fn create(ty: &str, name: Option<&str>, at: Option<Place>) -> Command {
    Command::CreateElement {
        profile: None,
        element_type: ty.into(),
        name: name.map(str::to_string),
        place: at,
        preset: None,
    }
}

fn connect(view: &str, source: &str, target: &str, ty: &str) -> Command {
    Command::Connect {
        profile: None,
        view: view.into(),
        source: Some(source.into()),
        target: Some(target.into()),
        new_end: None,
        relationship_type: ty.into(),
        name: None,
    }
}

/// A line with its attribute values replaced by `#` (ids, names, coordinates differ; the form
/// must not).
fn form(line: &str) -> String {
    let mut out = String::new();
    let mut rest = line.trim_end();
    while let Some(i) = rest.find("=\"") {
        out.push_str(&rest[..i + 2]);
        rest = &rest[i + 2..];
        let end = rest.find('"').unwrap();
        out.push('#');
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// The forms of every line Archi wrote in the fixtures.
fn archi_forms() -> BTreeSet<String> {
    ARCHI_WRITTEN
        .iter()
        .flat_map(|b| {
            String::from_utf8(b.to_vec())
                .unwrap()
                .lines()
                .map(form)
                .collect::<Vec<_>>()
        })
        .collect()
}

/// Every added line has a form Archi itself wrote somewhere in the fixtures.
fn assert_archi_form(added: &[String]) {
    let forms = archi_forms();
    for line in added {
        assert!(
            forms.contains(&form(line)),
            "no Archi-written line has the form of {line:?} ({:?})",
            form(line)
        );
    }
}

/// Lines removed and added, as multisets: for changes in several places of the file, where a
/// prefix and suffix diff would also count the unchanged lines between them.
fn delta_lines(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
    let mut count: std::collections::BTreeMap<&str, i64> = Default::default();
    for l in before.split_inclusive('\n') {
        *count.entry(l).or_default() -= 1;
    }
    for l in after.split_inclusive('\n') {
        *count.entry(l).or_default() += 1;
    }
    let (mut removed, mut added) = (Vec::new(), Vec::new());
    for (l, n) in count {
        for _ in 0..n.abs() {
            if n < 0 {
                removed.push(l.to_string());
            } else {
                added.push(l.to_string());
            }
        }
    }
    (removed, added)
}

fn id_of(e: &Editor, n: NodeId) -> String {
    e.model().id(n).unwrap().into_owned()
}

fn is_archi_id(id: &str) -> bool {
    id.len() == 35
        && id.starts_with("id-")
        && id[3..]
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[test]
fn a_new_element_goes_at_the_end_of_its_default_folder() {
    let mut e = seeded(ARCHISURANCE);
    let before = text(&e);
    let o = run(&mut e, create("BusinessActor", None, None));
    assert_eq!(o.history.undo.as_deref(), Some("Create Business Actor"));
    assert_eq!(o.created.concepts.len(), 1);
    assert!(o.created.objects.is_empty());
    let id = &o.created.concepts[0];
    assert!(is_archi_id(id), "{id}");
    let (removed, added) = changed(&before, &text(&e));
    assert!(removed.is_empty());
    assert_eq!(
        added,
        [format!(
            "    <element xsi:type=\"archimate:BusinessActor\" name=\"Business Actor\" id=\"{id}\"/>\n"
        )]
    );
    // In the Business folder, after its last element (Archisurance's Business folder holds
    // subfolders only, so after the last subfolder).
    let m = e.model();
    let node = m.by_id(id).unwrap();
    let folder = m.doc().parent(node).unwrap();
    assert_eq!(m.doc().attr_raw(folder, "type"), Some("business"));
    assert!(o.delta.tree && o.delta.upserted.contains(id));
    assert_archi_form(&added);
    assert_index_current(&e);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn every_element_type_goes_to_archis_folder() {
    let mut e = seeded(ARCHISURANCE);
    for t in &ELEMENT_TYPES {
        let o = run(&mut e, create(t.name, Some("x <&> \"q\""), None));
        let m = e.model();
        let node = m.by_id(&o.created.concepts[0]).unwrap();
        let folder = m.doc().parent(node).unwrap();
        assert_eq!(
            m.doc().attr_raw(folder, "type"),
            Some(t.folder.as_str()),
            "{}",
            t.name
        );
        assert_eq!(m.name_of(node), "x <&> \"q\"");
    }
    assert!(text(&e).contains("name=\"x &lt;&amp;> &quot;q&quot;\""));
    assert_index_current(&e);
    assert_archi_invariants(&e, "all types");
    assert_eq!(e.model().validate().errors, 0);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn an_empty_folder_opens_like_emf_writes_it() {
    // Archisurance's Strategy folder is `<folder .../>`.
    let mut e = seeded(ARCHISURANCE);
    let before = text(&e);
    let o = run(&mut e, create("Capability", Some("Claims handling"), None));
    let id = &o.created.concepts[0];
    let (removed, added) = changed(&before, &text(&e));
    assert_eq!(
        removed,
        [
            "  <folder name=\"Strategy\" id=\"b93703cf-9575-4d9f-b27f-3423eba81f8a\" type=\"strategy\"/>\n"
        ]
    );
    assert_eq!(
        added,
        [
            "  <folder name=\"Strategy\" id=\"b93703cf-9575-4d9f-b27f-3423eba81f8a\" type=\"strategy\">\n".to_string(),
            format!("    <element xsi:type=\"archimate:Capability\" name=\"Claims handling\" id=\"{id}\"/>\n"),
            "  </folder>\n".to_string(),
        ]
    );
    assert_archi_form(&added);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn a_new_element_in_a_view_gets_an_object_at_the_default_size() {
    let mut e = seeded(ARCHISURANCE);
    let before = text(&e);
    let o = run(
        &mut e,
        create(
            "ApplicationComponent",
            Some("Claims App"),
            Some(place(VIEW, None, 48, 24)),
        ),
    );
    assert_eq!(o.created.objects.len(), 1);
    let (obj, el) = (&o.created.objects[0], &o.created.concepts[0]);
    let after = text(&e);
    let (removed, added) = delta_lines(&before, &after);
    assert!(removed.is_empty());
    assert_eq!(
        added.len(),
        4,
        "the element and three lines of object: {added:#?}"
    );
    assert!(after.contains(&format!(
        "      <child xsi:type=\"archimate:DiagramObject\" id=\"{obj}\" archimateElement=\"{el}\">\n        <bounds x=\"48\" y=\"24\" width=\"120\" height=\"55\"/>\n      </child>\n    </element>"
    )));
    assert_eq!(o.delta.focus.as_deref(), Some(VIEW));
    assert!(o.delta.views.contains(&VIEW.to_string()));
    let m = e.model();
    let v = m.view(VIEW).unwrap();
    let n = v.nodes.iter().find(|n| &n.id == obj).unwrap();
    assert_eq!((n.bounds.width, n.bounds.height), (120, 55));
    assert_eq!(n.concept.as_deref(), Some(el.as_str()));
    // Last child of the view: drawn on top, where Archi appends it.
    let view = m.by_id(VIEW).unwrap();
    let last = m
        .doc()
        .elements(view)
        .filter(|&c| m.doc().name(c) == "child")
        .last()
        .unwrap();
    assert_eq!(id_of(&e, last), *obj);
    assert_archi_form(&added);
    assert_index_current(&e);
    assert_archi_invariants(&e, "create in view");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn nested_objects_take_their_parents_coordinates() {
    let mut e = seeded(ARCHISURANCE);
    // Into the "3733" box (a function holding other objects), before nothing: children go last.
    let o = run(
        &mut e,
        create(
            "BusinessProcess",
            None,
            Some(place(VIEW, Some("3733"), 12, 24)),
        ),
    );
    let m = e.model();
    let obj = m.by_id(&o.created.objects[0]).unwrap();
    assert_eq!(m.doc().parent(obj), m.by_id("3733"));
    let v = m.view(VIEW).unwrap();
    let n = v
        .nodes
        .iter()
        .find(|n| n.id == o.created.objects[0])
        .unwrap();
    let parent = v.nodes.iter().find(|n| n.id == "3733").unwrap();
    assert_eq!(n.absolute.x, parent.absolute.x + 12.0);
    assert_eq!(n.parent.as_deref(), Some("3733"));
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn notes_groups_and_groupings_take_archis_defaults() {
    let mut e = seeded(TESTMODEL);
    let before = text(&e);
    let view = e.model().views[0].node;
    let view = id_of(&e, view);
    let note = run(
        &mut e,
        Command::AddNote {
            place: place(&view, None, 24, 300),
            text: Some("Line one\nLine & two".into()),
        },
    );
    assert_eq!(note.history.undo.as_deref(), Some("Add note"));
    let group = run(
        &mut e,
        Command::AddGroup {
            place: place(&view, None, 300, 300),
            name: None,
        },
    );
    assert_eq!(group.history.undo.as_deref(), Some("Add group"));
    let grouping = run(
        &mut e,
        create("Grouping", None, Some(place(&view, None, 24, 500))),
    );
    let junction = run(
        &mut e,
        create("Junction", None, Some(place(&view, None, 600, 500))),
    );
    let t = text(&e);
    let (n, g) = (&note.created.objects[0], &group.created.objects[0]);
    assert!(t.contains(&format!(
        "      <child xsi:type=\"archimate:Note\" id=\"{n}\" textAlignment=\"1\">\n        <bounds x=\"24\" y=\"300\" width=\"185\" height=\"80\"/>\n        <content>Line one\nLine &amp; two</content>\n      </child>\n"
    )), "{t}");
    assert!(t.contains(&format!(
        "      <child xsi:type=\"archimate:Group\" id=\"{g}\" name=\"Group\" textAlignment=\"1\">\n        <bounds x=\"300\" y=\"300\" width=\"400\" height=\"140\"/>\n      </child>\n"
    )), "{t}");
    let (go, gc) = (&grouping.created.objects[0], &grouping.created.concepts[0]);
    assert!(t.contains(&format!(
        "<child xsi:type=\"archimate:DiagramObject\" id=\"{go}\" textAlignment=\"1\" archimateElement=\"{gc}\">\n        <bounds x=\"24\" y=\"500\" width=\"400\" height=\"140\"/>"
    )), "{t}");
    assert!(t.contains(&format!(
        "<element xsi:type=\"archimate:Junction\" name=\"Junction\" id=\"{}\"/>",
        junction.created.concepts[0]
    )));
    assert!(t.contains("<bounds x=\"600\" y=\"500\" width=\"15\" height=\"15\"/>"));
    // A group holds new objects.
    run(
        &mut e,
        create("BusinessRole", None, Some(place(&view, Some(g), 12, 30))),
    );
    assert!(
        e.execute(
            &create("BusinessRole", None, Some(place(&view, Some(n), 1, 1))),
            0.0
        )
        .unwrap_err()
        .0
        .contains("note cannot hold")
    );
    // Every line has a form Archi wrote, except the grouping's left alignment (GroupingUIProvider),
    // which no fixture shows, and the note's second line of text.
    let (_, added) = delta_lines(&before, &text(&e));
    assert_archi_form(
        &added
            .into_iter()
            .filter(|l| !l.contains(go.as_str()) && !l.contains("Line "))
            .collect::<Vec<_>>(),
    );
    assert_index_current(&e);
    assert_archi_invariants(&e, "notes and groups");
    assert_undo_redo(&mut e, TESTMODEL);
}

#[test]
fn connect_creates_the_relationship_and_its_connection() {
    let mut e = seeded(ARCHISURANCE);
    let a = run(
        &mut e,
        create(
            "BusinessActor",
            Some("Broker"),
            Some(place(VIEW, None, 24, 600)),
        ),
    );
    let r = run(
        &mut e,
        create(
            "BusinessRole",
            Some("Intermediary"),
            Some(place(VIEW, None, 240, 600)),
        ),
    );
    let (ao, ae) = (a.created.objects[0].clone(), a.created.concepts[0].clone());
    let (ro, re) = (r.created.objects[0].clone(), r.created.concepts[0].clone());
    let before = text(&e);
    let o = run(&mut e, connect(VIEW, &ao, &ro, "AssignmentRelationship"));
    assert_eq!(
        o.history.undo.as_deref(),
        Some("Create Assignment relationship from “Broker” to “Intermediary”")
    );
    let (c, rel) = (&o.created.connections[0], &o.created.concepts[0]);
    let (removed, added) = delta_lines(&before, &text(&e));
    assert_eq!(
        (removed.len(), added.len()),
        (1, 3),
        "{removed:#?} {added:#?}"
    );
    // The relationship at the end of the Relations folder, the connection under its source,
    // its id in the target's targetConnections: nothing else changes.
    let removed: Vec<_> = removed.iter().map(|l| l.trim().to_string()).collect();
    let added_t: Vec<_> = added.iter().map(|l| l.trim().to_string()).collect();
    assert!(added_t.contains(&format!(
        "<element xsi:type=\"archimate:AssignmentRelationship\" id=\"{rel}\" source=\"{ae}\" target=\"{re}\"/>"
    )), "{added_t:#?}");
    assert!(added_t.contains(&format!(
        "<sourceConnection xsi:type=\"archimate:Connection\" id=\"{c}\" source=\"{ao}\" target=\"{ro}\" archimateRelationship=\"{rel}\"/>"
    )), "{added_t:#?}");
    assert!(added_t.contains(&format!(
        "<child xsi:type=\"archimate:DiagramObject\" id=\"{ro}\" targetConnections=\"{c}\" archimateElement=\"{re}\">"
    )), "{added_t:#?}");
    assert!(removed.iter().any(|l| l.contains(&ro)));
    assert_archi_form(&added);
    let v = e.model().view(VIEW).unwrap();
    let conn = v.connections.iter().find(|x| &x.id == c).unwrap();
    assert_eq!(
        (conn.source.as_str(), conn.target.as_str()),
        (ao.as_str(), ro.as_str())
    );
    assert_eq!(conn.relationship.as_deref(), Some(rel.as_str()));
    // A second connection to the same object appends to its targetConnections.
    let b = run(
        &mut e,
        create(
            "BusinessActor",
            Some("Agent"),
            Some(place(VIEW, None, 24, 700)),
        ),
    );
    let o2 = run(
        &mut e,
        connect(VIEW, &b.created.objects[0], &ro, "AssignmentRelationship"),
    );
    let t = text(&e);
    assert!(t.contains(&format!(
        "targetConnections=\"{c} {}\"",
        o2.created.connections[0]
    )));
    assert_index_current(&e);
    assert_archi_invariants(&e, "connect");
    assert_eq!(e.model().validate().errors, 0);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn connect_adds_to_an_existing_target_connections_list() {
    // 3737 lists "3742 3745"; a new connection to it joins the end of the list.
    let mut e = seeded(ARCHISURANCE);
    let before = text(&e);
    let rels = e.model().valid_relationships(
        e.model().by_id("495").unwrap(),
        e.model().by_id("483").unwrap(),
    );
    let first = rules::types_in(rels).next().unwrap();
    let o = run(&mut e, connect(VIEW, "3735", "3737", first.name));
    let (removed, added) = delta_lines(&before, &text(&e));
    assert_eq!((removed.len(), added.len()), (1, 3));
    let c = &o.created.connections[0];
    assert!(
        removed
            .iter()
            .any(|l| l.contains("targetConnections=\"3742 3745\""))
    );
    assert!(
        added
            .iter()
            .any(|l| l.contains(&format!("targetConnections=\"3742 3745 {c}\"")))
    );
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn invalid_relationships_are_refused_with_the_reason() {
    let mut e = seeded(ARCHISURANCE);
    let obj = run(
        &mut e,
        create(
            "BusinessObject",
            Some("Policy"),
            Some(place(VIEW, None, 0, 600)),
        ),
    );
    let act = run(
        &mut e,
        create(
            "BusinessActor",
            Some("Broker"),
            Some(place(VIEW, None, 240, 600)),
        ),
    );
    let note = run(
        &mut e,
        Command::AddNote {
            place: place(VIEW, None, 500, 600),
            text: None,
        },
    );
    let saved = e.save();
    let undo = e.history().undo;
    let (o, a, n) = (
        &obj.created.objects[0],
        &act.created.objects[0],
        &note.created.objects[0],
    );
    let err = e
        .execute(&connect(VIEW, o, a, "AssignmentRelationship"), 0.0)
        .unwrap_err();
    assert_eq!(
        err.0,
        "ArchiMate 3.2 does not allow Assignment from Business Object to Business Actor"
    );
    for (s, t, ty, why) in [
        (
            o.as_str(),
            a.as_str(),
            "NopeRelationship",
            "not an ArchiMate relationship type",
        ),
        (
            o.as_str(),
            n.as_str(),
            "AssociationRelationship",
            "Notes take plain connections",
        ),
        (
            o.as_str(),
            "nothing",
            "AssociationRelationship",
            "nothing has the id",
        ),
        (
            o.as_str(),
            "d8a3a65d",
            "AssociationRelationship",
            "not in this view",
        ),
    ] {
        let err = e.execute(&connect(VIEW, s, t, ty), 0.0).unwrap_err();
        assert!(err.0.contains(why), "{s} -> {t} {ty}: {}", err.0);
    }
    // A relationship cannot join two relationships, and a connection's relationship cannot be
    // related to its own end.
    let err = e
        .execute(
            &connect(VIEW, "3745", "3750", "AssociationRelationship"),
            0.0,
        )
        .unwrap_err();
    assert_eq!(err.0, "A relationship cannot join two relationships");
    let err = e
        .execute(
            &connect(VIEW, "3735", "3745", "AssociationRelationship"),
            0.0,
        )
        .unwrap_err();
    assert!(err.0.contains("own ends"), "{}", err.0);
    // A refused connect with a new end creates nothing.
    let err = e
        .execute(
            &Command::Connect {
                profile: None,
                view: VIEW.into(),
                source: Some(o.clone()),
                target: None,
                new_end: Some(NewEnd {
                    profile: None,
                    concept: None,
                    element_type: Some("BusinessActor".into()),
                    name: None,
                    parent: None,
                    x: 0,
                    y: 0,
                    width: None,
                    height: None,
                    preset: None,
                }),
                relationship_type: "AssignmentRelationship".into(),
                name: None,
            },
            0.0,
        )
        .unwrap_err();
    assert!(err.0.contains("does not allow"));
    assert!(e.save() == saved, "a refused command changed the file");
    assert_eq!(e.history().undo, undo);
    assert_index_current(&e);
}

#[test]
fn only_the_reverse_direction_may_be_valid() {
    // An actor is assigned to a role, not the other way round: dropping from the role onto the
    // actor, the app offers "Reverse direction", which connects the other way round.
    let mut e = seeded(ARCHISURANCE);
    let a = run(
        &mut e,
        create("BusinessActor", None, Some(place(VIEW, None, 24, 600))),
    );
    let r = run(
        &mut e,
        create("BusinessRole", None, Some(place(VIEW, None, 240, 600))),
    );
    let m = e.model();
    let (an, rn) = (
        m.by_id(&a.created.concepts[0]).unwrap(),
        m.by_id(&r.created.concepts[0]).unwrap(),
    );
    let assignment = relationship_type("AssignmentRelationship").unwrap();
    assert_eq!(m.valid_relationships(rn, an) & rules::bit(assignment), 0);
    assert_ne!(m.valid_relationships(an, rn) & rules::bit(assignment), 0);
    let (ao, ro) = (a.created.objects[0].clone(), r.created.objects[0].clone());
    assert!(
        e.execute(&connect(VIEW, &ro, &ao, "AssignmentRelationship"), 0.0)
            .is_err()
    );
    run(&mut e, connect(VIEW, &ao, &ro, "AssignmentRelationship"));
    assert_archi_invariants(&e, "reversed");
}

#[test]
fn connecting_to_a_new_element_is_one_undo_step() {
    let mut e = seeded(ARCHISURANCE);
    let before = text(&e);
    let o = run(
        &mut e,
        Command::Connect {
            profile: None,
            view: VIEW.into(),
            source: Some("3732".into()),
            target: None,
            new_end: Some(NewEnd {
                profile: None,
                concept: None,
                element_type: Some("BusinessService".into()),
                name: Some("Claim Registration".into()),
                parent: None,
                x: 800,
                y: 360,
                width: None,
                height: None,
                preset: None,
            }),
            relationship_type: "RealizationRelationship".into(),
            name: None,
        },
    );
    assert_eq!(o.created.objects.len(), 1);
    assert_eq!(o.created.connections.len(), 1);
    assert_eq!(
        o.created.concepts.len(),
        2,
        "the element and the relationship"
    );
    assert!(
        o.history
            .undo
            .as_deref()
            .unwrap()
            .starts_with("Create Realization relationship from")
    );
    let (_, added) = delta_lines(&before, &text(&e));
    assert_archi_form(&added);
    assert_archi_invariants(&e, "new end");
    e.undo().unwrap();
    assert!(
        e.save() == ARCHISURANCE,
        "one undo removes the element, its object and the relationship"
    );
    assert_index_current(&e);
    // The new end may be the source, and an existing concept.
    let o = run(
        &mut e,
        Command::Connect {
            profile: None,
            view: VIEW.into(),
            source: None,
            target: Some("3732".into()),
            new_end: Some(NewEnd {
                profile: None,
                concept: Some("1337".into()),
                element_type: None,
                name: None,
                parent: None,
                x: 800,
                y: 500,
                width: None,
                height: None,
                preset: None,
            }),
            relationship_type: "AssociationRelationship".into(),
            name: Some("knows".into()),
        },
    );
    assert!(
        o.created.concepts.len() == 1,
        "no new element for an existing concept"
    );
    assert!(
        text(&e).contains(
            "<element xsi:type=\"archimate:AssociationRelationship\" name=\"knows\" id=\""
        )
    );
    assert_archi_invariants(&e, "existing end");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn adding_an_existing_concept_shows_it_with_its_relationships() {
    let mut e = seeded(ARCHISURANCE);
    let elements = e.model().stats().elements;
    // "Client" (1337) is related to things in the Actor Cooperation view; add it to the
    // Business Function View, where 528 (related to it?) may be shown: count the connections
    // Archi's drop would add.
    let o = run(
        &mut e,
        Command::AddToView {
            concept: "556".into(),
            place: place(VIEW, None, 900, 40),
            connections: true,
        },
    );
    assert_eq!(
        o.history.undo.as_deref(),
        Some("Add “Handle Claim” to view")
    );
    assert_eq!(e.model().stats().elements, elements, "no duplicate concept");
    let m = e.model();
    let obj = m.by_id(&o.created.objects[0]).unwrap();
    let handle = m.by_id("556").unwrap();
    let view = m.by_id(VIEW).unwrap();
    // One connection per relationship of Handle Claim to each object already showing its
    // other end in this view.
    let shown: BTreeSet<NodeId> = m
        .objects
        .iter()
        .filter(|x| x.view == view && x.node != obj)
        .filter_map(|x| x.target)
        .collect();
    let expected: usize = m
        .relationships_of(handle)
        .iter()
        .map(|&r| {
            let r = m.relationship(r).unwrap();
            let other = if r.source == Some(handle) {
                r.target
            } else {
                r.source
            }
            .unwrap();
            m.objects
                .iter()
                .filter(|x| x.view == view && x.node != obj && x.target == Some(other))
                .count()
        })
        .sum();
    assert_eq!(o.created.connections.len(), expected);
    assert!(!shown.is_empty());
    assert_archi_invariants(&e, "add to view");
    assert_index_current(&e);
    // Without connections: only the object.
    let o = run(
        &mut e,
        Command::AddToView {
            concept: "556".into(),
            place: place(VIEW, None, 900, 200),
            connections: false,
        },
    );
    assert!(o.created.connections.is_empty());
    // A relationship whose ends are shown becomes a connection; a view, a view reference.
    let o = run(
        &mut e,
        Command::AddToView {
            concept: "1762".into(),
            place: place(VIEW, None, 0, 0),
            connections: true,
        },
    );
    assert_eq!(o.created.connections.len(), 1);
    let o = run(
        &mut e,
        Command::AddToView {
            concept: "3761".into(),
            place: place(VIEW, None, 0, 700),
            connections: true,
        },
    );
    let t = text(&e);
    assert!(t.contains(&format!(
        "<child xsi:type=\"archimate:DiagramModelReference\" id=\"{}\" model=\"3761\">",
        o.created.objects[0]
    )));
    assert!(
        e.execute(
            &Command::AddToView {
                concept: VIEW.into(),
                place: place(VIEW, None, 0, 0),
                connections: true
            },
            0.0
        )
        .is_err()
    );
    assert_archi_invariants(&e, "add relationship and reference");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn crlf_files_get_crlf_fragments() {
    let crlf = String::from_utf8(ARCHISURANCE.to_vec())
        .unwrap()
        .replace('\n', "\r\n")
        .into_bytes();
    let mut e = seeded(&crlf);
    let view = id_of(&e, e.model().views[0].node);
    run(
        &mut e,
        create("BusinessActor", None, Some(place(&view, None, 0, 0))),
    );
    run(
        &mut e,
        Command::AddNote {
            place: place(&view, None, 0, 100),
            text: Some("a\nb".into()),
        },
    );
    let t = text(&e);
    assert!(!t.replace("\r\n", "").contains('\n'), "a bare LF crept in");
    assert!(t.contains("<content>a\r\nb</content>"));
    assert_undo_redo(&mut e, &crlf);
}

/// Random create, connect, add, remove and delete sequences: after each step the index equals a
/// rebuilt one and Archi's invariants hold; no relationship the rules refuse is ever created;
/// undoing everything gives the original bytes.
#[test]
fn random_create_and_delete_sequences_keep_the_invariants() {
    let types: Vec<&str> = ELEMENT_TYPES.iter().map(|t| t.name).collect();
    for seed in [1u64, 2, 3, 4, 5, 6, 7, 8] {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut rand = move |n: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % n.max(1) as u64) as usize
        };
        let mut e = seeded(ARCHISURANCE);
        e.seed_ids(seed);
        let errors = e.model().validate().errors;
        for step in 0..30 {
            let m = e.model();
            let view = m.by_id(VIEW).unwrap();
            let id = |n: NodeId| m.id(n).unwrap().into_owned();
            let objects: Vec<_> = m
                .objects
                .iter()
                .filter(|o| o.view == view && o.kind == strata_core::model::ObjectKind::Element)
                .map(|o| o.node)
                .collect();
            let elements: Vec<_> = m.elements.iter().map(|x| x.node).collect();
            let command = match rand(8) {
                0 | 1 => create(
                    types[rand(types.len())],
                    None,
                    (rand(2) == 0).then(|| place(VIEW, None, rand(800) as i32, rand(600) as i32)),
                ),
                2 | 3 if objects.len() > 1 => {
                    let (s, t) = (objects[rand(objects.len())], objects[rand(objects.len())]);
                    let (sc, tc) = (
                        m.object(s).unwrap().target.unwrap(),
                        m.object(t).unwrap().target.unwrap(),
                    );
                    let mask = m.valid_relationships(sc, tc);
                    let all: Vec<_> = rules::types_in(rules::ALL).collect();
                    let ty = all[rand(all.len())];
                    let c = connect(VIEW, &id(s), &id(t), ty.name);
                    if mask & rules::bit(ty) == 0 {
                        // Refused, and nothing changes.
                        let saved = e.save();
                        assert!(
                            e.execute(&c, 0.0).is_err(),
                            "seed {seed} step {step}: {c:?} allowed"
                        );
                        assert!(e.save() == saved);
                        continue;
                    }
                    c
                }
                4 => Command::AddToView {
                    concept: id(elements[rand(elements.len())]),
                    place: place(VIEW, None, rand(800) as i32, rand(600) as i32),
                    connections: rand(2) == 0,
                },
                5 if !objects.is_empty() => Command::RemoveFromView {
                    cut: false,
                    ids: vec![id(objects[rand(objects.len())])],
                },
                6 => Command::DeleteFromModel {
                    ids: vec![id(elements[rand(elements.len())])],
                },
                _ => Command::AddNote {
                    place: place(VIEW, None, rand(800) as i32, 0),
                    text: Some(format!("n{step}")),
                },
            };
            e.execute(&command, step as f64 * 1000.0)
                .unwrap_or_else(|err| panic!("seed {seed} step {step} {command:?}: {err}"));
            assert_index_current(&e);
            assert_archi_invariants(&e, &format!("seed {seed} step {step} {command:?}"));
            assert!(
                e.model().validate().errors <= errors,
                "seed {seed} step {step} {command:?} made the model invalid"
            );
        }
        assert_undo_redo(&mut e, ARCHISURANCE);
        let fresh = Model::load(e.save()).unwrap();
        assert_eq!(fresh.stats().dangling, 0);
    }
}

#[test]
fn connect_options_list_what_each_part_may_reach() {
    let mut e = seeded(ARCHISURANCE);
    let a = run(
        &mut e,
        create("BusinessActor", None, Some(place(VIEW, None, 24, 600))),
    );
    let r = run(
        &mut e,
        create("BusinessRole", None, Some(place(VIEW, None, 240, 600))),
    );
    let n = run(
        &mut e,
        Command::AddNote {
            place: place(VIEW, None, 480, 600),
            text: None,
        },
    );
    let (ao, ro) = (&a.created.objects[0], &r.created.objects[0]);
    let m = e.model();
    let options = m.connect_options(VIEW, ao).unwrap();
    let assignment = rules::bit(relationship_type("AssignmentRelationship").unwrap());
    let association = rules::bit(relationship_type("AssociationRelationship").unwrap());
    assert_ne!(options.targets[ro].forward & assignment, 0);
    assert_eq!(options.targets[ro].reverse & assignment, 0);
    assert!(
        !options.targets.contains_key(&n.created.objects[0]),
        "notes take no relationship"
    );
    assert!(!options.targets.contains_key(ao.as_str()), "not itself");
    // Connections are ends too: an element may be associated with a relationship.
    assert_eq!(options.targets["3745"].forward, association);
    assert_eq!(
        options.new_element["BusinessRole"].forward,
        rules::allowed("BusinessActor", "BusinessRole")
    );
    assert_eq!(
        options.new_element["BusinessRole"].reverse,
        rules::allowed("BusinessRole", "BusinessActor")
    );
    // The view's Business Process Cooperation viewpoint limits the new elements offered.
    let vp = strata_core::viewpoints::viewpoint("business_process_cooperation").unwrap();
    assert_eq!(
        options.new_element.len(),
        strata_core::metamodel::ELEMENT_TYPES
            .iter()
            .filter(|t| vp.allows(t.name))
            .count()
    );
    assert!(!options.new_element.contains_key("Goal"));
    // From a connection, other connections are out of reach.
    let from_conn = m.connect_options(VIEW, "3745").unwrap();
    assert_eq!(from_conn.targets["3750"], rules::Masks::default());
    assert!(m.connect_options(VIEW, &n.created.objects[0]).is_none());
    assert!(m.connect_options("nope", ao).is_none());
}

/// Undo labels name unnamed items by what they are, so they read naturally ("Create Assignment
/// relationship", "Move Business Actor") instead of naming nothing.
#[test]
fn undo_labels_read_naturally_for_unnamed_items() {
    let mut e = seeded(ARCHISURANCE);
    let a = run(
        &mut e,
        create("BusinessActor", None, Some(place(VIEW, None, 24, 600))),
    );
    let r = run(
        &mut e,
        create(
            "BusinessRole",
            Some("Agent"),
            Some(place(VIEW, None, 240, 600)),
        ),
    );
    let (ao, ae) = (a.created.objects[0].clone(), a.created.concepts[0].clone());
    let ro = r.created.objects[0].clone();
    let label = |o: strata_core::Outcome| o.history.undo.unwrap();
    // An element named after its type is named; cleared, it is unnamed.
    assert_eq!(
        label(run(
            &mut e,
            Command::Rename {
                id: ae.clone(),
                name: String::new()
            }
        )),
        "Clear the name of “Business Actor”"
    );
    assert_eq!(
        label(run(
            &mut e,
            set_bounds(vec![bounds(&ao, Some(36), None, None, None)])
        )),
        "Move Business Actor"
    );
    let c = run(&mut e, connect(VIEW, &ao, &ro, "AssignmentRelationship"));
    let rel = c.created.concepts[0].clone();
    assert_eq!(
        label(c),
        "Create Assignment relationship from a Business Actor to “Agent”"
    );
    assert_eq!(
        label(run(
            &mut e,
            Command::SetDocumentation {
                id: rel.clone(),
                text: "Why".into()
            }
        )),
        "Edit the documentation of Assignment relationship"
    );
    assert_eq!(
        label(run(
            &mut e,
            Command::Rename {
                id: ae.clone(),
                name: "Broker".into()
            }
        )),
        "Name Business Actor “Broker”"
    );
    assert_eq!(
        label(run(&mut e, Command::DeleteFromModel { ids: vec![rel] })),
        "Delete Assignment relationship"
    );
}

/// Where `id`'s line is in the saved text.
fn line_of(t: &str, id: &str) -> usize {
    let at = t
        .find(&format!(" id=\"{id}\""))
        .unwrap_or_else(|| panic!("{id} not saved"));
    t[..at].matches('\n').count()
}

#[test]
fn a_new_group_goes_behind_the_objects_it_overlaps() {
    // Archi paints children in file order and fills groups, so a group written after the
    // objects it covers hides them in Archi. Top level of the Business Function View, in file
    // order: 3732 (610,360 150x120), 3733 (200,120 360x360, holding 3735, 3737, 3740, ...),
    // 3741 (20,30 120x450), 3731 (610,30 150x300).
    let mut e = seeded(ARCHISURANCE);
    let group = |x, y, parent: Option<&str>| Command::AddGroup {
        place: place(VIEW, parent, x, y),
        name: None,
    };
    // Overlaps 3731 only: before it, after 3741.
    let g = run(&mut e, group(590, 10, None)).created.objects[0].clone();
    let t = text(&e);
    assert!(line_of(&t, "3741") < line_of(&t, &g) && line_of(&t, &g) < line_of(&t, "3731"));
    assert!(
        t.contains(&format!(
            "    </child>\n      <child xsi:type=\"archimate:Group\" id=\"{g}\" name=\"Group\" textAlignment=\"1\">\n        <bounds x=\"590\" y=\"10\" width=\"400\" height=\"140\"/>\n      </child>\n      <child xsi:type=\"archimate:DiagramObject\" id=\"3731\""
        )),
        "{t}"
    );
    // A grouping too: overlapping 3741 and 3733, it goes before the first of them in the file.
    let grouping = run(
        &mut e,
        create("Grouping", None, Some(place(VIEW, None, 100, 100))),
    );
    let gg = &grouping.created.objects[0];
    let t = text(&e);
    assert!(line_of(&t, "3732") < line_of(&t, gg) && line_of(&t, gg) < line_of(&t, "3733"));
    // Nested: in 3733 at its origin it overlaps 3740 (20,20) but not 3735 or 3737 below it.
    let n = run(&mut e, group(0, 0, Some("3733"))).created.objects[0].clone();
    let t = text(&e);
    assert!(line_of(&t, "3737") < line_of(&t, &n) && line_of(&t, &n) < line_of(&t, "3740"));
    // Overlapping nothing, it goes last, as Archi appends it.
    let last = run(&mut e, group(900, 700, None)).created.objects[0].clone();
    let t = text(&e);
    assert!(line_of(&t, "3731") < line_of(&t, &last));
    let view = t.find("id=\"3722\"").unwrap();
    let end = view + t[view..].find("\n    </element>").unwrap();
    assert!(t[view..end].trim_end().ends_with(&format!(
        "<child xsi:type=\"archimate:Group\" id=\"{last}\" name=\"Group\" textAlignment=\"1\">\n        <bounds x=\"900\" y=\"700\" width=\"400\" height=\"140\"/>\n      </child>"
    )));
    // An ordinary element still goes on top, last.
    let el = run(
        &mut e,
        create("BusinessActor", None, Some(place(VIEW, None, 600, 20))),
    );
    let t = text(&e);
    assert!(line_of(&t, &last) < line_of(&t, &el.created.objects[0]));
    assert_index_current(&e);
    assert_archi_invariants(&e, "groups behind");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn new_objects_never_get_negative_coordinates() {
    // Pressing N near the view's left edge centres the note on the pointer; Archi puts new
    // objects at the click (never left of or above the parent's origin).
    let mut e = seeded(ARCHISURANCE);
    let note = run(
        &mut e,
        Command::AddNote {
            place: place(VIEW, None, -12, 40),
            text: None,
        },
    );
    let group = run(
        &mut e,
        Command::AddGroup {
            place: place(VIEW, Some("3733"), 30, -7),
            name: None,
        },
    );
    let element = run(
        &mut e,
        create("BusinessActor", None, Some(place(VIEW, None, -60, -27))),
    );
    let t = text(&e);
    let bounds_of = |id: &str| {
        let at = t.find(&format!(" id=\"{id}\"")).unwrap();
        let b = at + t[at..].find("<bounds").unwrap();
        t[b..b + t[b..].find("/>").unwrap() + 2].to_string()
    };
    assert_eq!(
        bounds_of(&note.created.objects[0]),
        "<bounds y=\"40\" width=\"185\" height=\"80\"/>"
    );
    assert_eq!(
        bounds_of(&group.created.objects[0]),
        "<bounds x=\"30\" width=\"400\" height=\"140\"/>"
    );
    assert_eq!(
        bounds_of(&element.created.objects[0]),
        "<bounds width=\"120\" height=\"55\"/>"
    );
    assert_undo_redo(&mut e, ARCHISURANCE);
}

const AKS: &[u8] = include_bytes!("../../../fixtures/azure-aks.archimate");

fn create_view(folder: Option<&str>, name: Option<&str>) -> Command {
    Command::CreateView {
        folder: folder.map(str::to_string),
        name: name.map(str::to_string),
    }
}

/// The tree's New › ArchiMate View: one line, last in the Views folder, named as Archi names
/// it, with no viewpoint; undo gives the original bytes back.
#[test]
fn creates_a_view_last_in_the_views_folder() {
    let mut e = seeded(ARCHISURANCE);
    let before = text(&e);
    let out = run(&mut e, create_view(None, None));
    let id = &out.created.views[0];
    assert!(id.starts_with("id-") && id.len() == 35, "{id}");
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Create view “New ArchiMate View”")
    );
    let (removed, added) = changed(&before, &text(&e));
    assert!(removed.is_empty());
    assert_eq!(
        added,
        [format!(
            "    <element xsi:type=\"archimate:ArchimateDiagramModel\" name=\"New ArchiMate View\" id=\"{id}\"/>\n"
        )]
    );
    // Last in the folder: right before its closing tag.
    let t = text(&e);
    let at = t.find(&added[0]).unwrap() + added[0].len();
    assert!(t[at..].starts_with("  </folder>\n  <purpose>"));
    let m = e.model();
    let view = m.view(id).unwrap();
    assert_eq!(view.name, "New ArchiMate View");
    assert!(view.viewpoint.is_none());
    assert!(view.nodes.is_empty());
    assert_index_current(&e);
    assert_archi_invariants(&e, "create view");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

/// A view goes into the subfolder asked for, with the subfolder's indentation; ids are new
/// each time, and a name is escaped and kept on one line.
#[test]
fn creates_views_in_a_subfolder_with_new_ids() {
    let mut e = seeded(AKS);
    let before = text(&e);
    let first = run(&mut e, create_view(Some("f-views-deployment"), None));
    let second = run(
        &mut e,
        create_view(Some("f-views-deployment"), Some("A & <b>\n\"c\"")),
    );
    let (a, b) = (&first.created.views[0], &second.created.views[0]);
    assert_ne!(a, b);
    let (removed, added) = changed(&before, &text(&e));
    assert!(removed.is_empty());
    assert_eq!(
        added,
        [
            format!(
                "      <element xsi:type=\"archimate:ArchimateDiagramModel\" name=\"New ArchiMate View\" id=\"{a}\"/>\n"
            ),
            format!(
                "      <element xsi:type=\"archimate:ArchimateDiagramModel\" name=\"A &amp; &lt;b> &quot;c&quot;\" id=\"{b}\"/>\n"
            ),
        ]
    );
    let m = e.model();
    assert_eq!(
        m.locate(b).unwrap(),
        ["f-diagrams".to_string(), "f-views-deployment".to_string()]
    );
    assert_eq!(e.problems().errors, 0);
    assert_undo_redo(&mut e, AKS);
}

/// Only the Views folder and its folders take a view.
#[test]
fn refuses_a_view_outside_the_views_folder() {
    let mut e = seeded(ARCHISURANCE);
    // The Business folder, one of its folders, a view and an element.
    for id in ["8c90fdfa", "2966482c", "3722", "1337"] {
        assert!(
            e.execute(&create_view(Some(id), None), 0.0).is_err(),
            "{id}"
        );
    }
    assert_eq!(e.save(), ARCHISURANCE);
    // The Views folder itself, by id, is the default.
    let by_id = run(&mut e, create_view(Some("e64e9b49"), None));
    assert!(by_id.created.views.len() == 1);
}

/// An empty Views folder (`<folder .../>`) opens around the new view; CRLF line endings stay.
#[test]
fn creates_a_view_in_an_empty_views_folder_keeping_line_endings() {
    let original = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n<archimate:model xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xmlns:archimate=\"http://www.archimatetool.com/archimate\" name=\"m\" id=\"m\" version=\"5.0.0\">\r\n  <folder name=\"Views\" id=\"views\" type=\"diagrams\"/>\r\n</archimate:model>\r\n";
    let mut e = seeded(original.as_bytes());
    let id = run(&mut e, create_view(None, None)).created.views[0].clone();
    assert_eq!(
        text(&e),
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n<archimate:model xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xmlns:archimate=\"http://www.archimatetool.com/archimate\" name=\"m\" id=\"m\" version=\"5.0.0\">\r\n  <folder name=\"Views\" id=\"views\" type=\"diagrams\">\r\n    <element xsi:type=\"archimate:ArchimateDiagramModel\" name=\"New ArchiMate View\" id=\"{id}\"/>\r\n  </folder>\r\n</archimate:model>\r\n"
        )
    );
    assert_undo_redo(&mut e, original.as_bytes());
}

fn create_relationship(source: &str, target: &str, ty: &str) -> Command {
    Command::CreateRelationship {
        source: source.into(),
        target: target.into(),
        relationship_type: ty.into(),
    }
}

#[test]
fn create_relationship_adds_it_to_the_model_on_no_view() {
    let mut e = seeded(ARCHISURANCE);
    let before = text(&e);
    // Financial Application (1399) realizes CIS (1407), from the relationship matrix.
    let o = run(
        &mut e,
        create_relationship("1399", "1407", "RealizationRelationship"),
    );
    assert_eq!(
        o.history.undo.as_deref(),
        Some("Create Realization relationship from “Financial Application” to “CIS”")
    );
    let rel = &o.created.concepts[0];
    assert!(o.created.objects.is_empty() && o.created.connections.is_empty());
    // One line: the relationship at the end of the Relations folder.
    let (removed, added) = delta_lines(&before, &text(&e));
    assert!(removed.is_empty(), "{removed:#?}");
    assert_eq!(
        added
            .iter()
            .map(|l| l.trim().to_string())
            .collect::<Vec<_>>(),
        [format!(
            "<element xsi:type=\"archimate:RealizationRelationship\" id=\"{rel}\" source=\"1399\" target=\"1407\"/>"
        )]
    );
    assert_archi_form(&added);
    let c = e.model().concept(rel).unwrap();
    assert!(c.views.is_empty());
    assert_index_current(&e);
    assert_archi_invariants(&e, "create relationship");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn create_relationship_is_refused_where_the_rules_or_ends_do_not_allow_it() {
    let mut e = seeded(ARCHISURANCE);
    let saved = e.save();
    // A service does not realize a component; a view is not a concept; an unknown type.
    for (source, target, ty) in [
        ("1407", "1399", "RealizationRelationship"),
        ("3722", "1407", "AssociationRelationship"),
        ("1399", "1407", "LikesRelationship"),
        ("1399", "nope", "AssociationRelationship"),
    ] {
        let err = e
            .execute(&create_relationship(source, target, ty), 0.0)
            .unwrap_err();
        assert!(!err.0.is_empty(), "{source} {target} {ty}");
    }
    assert_eq!(e.save(), saved);
    assert!(e.history().undo.is_none());
}
