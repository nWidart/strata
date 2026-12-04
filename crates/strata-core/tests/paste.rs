//! Copy, cut, paste and duplicate, ported from Archi's `CopySnapshot` (and its tests,
//! `CopySnapshotTests`) and the model tree's `DuplicateCommandHandler`.

mod common;

use std::collections::HashSet;

use common::*;

use strata_core::commands::{Point, Snapshot};
use strata_core::{Command, Editor, Model, NodeId};

const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const SNAPSHOT: &[u8] = include_bytes!("../../../fixtures/archi/testCopySnapshot.archimate");
const CASES: &[u8] = include_bytes!("../../../fixtures/viewer-cases.archimate");

fn seeded(bytes: &[u8]) -> Editor {
    let mut e = editor(bytes);
    e.seed_ids(42);
    e
}

/// Every diagram object and connection of a view.
fn all_parts(m: &Model, view: &str) -> Vec<String> {
    let v = m.by_id(view).unwrap();
    m.view_parts(v)
        .chain(m.objects.iter().filter(|o| o.view == v).map(|o| o.node))
        .map(|n| m.id(n).unwrap().into_owned())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect()
}

fn count(m: &Model, view: &str) -> (usize, usize) {
    let v = m.by_id(view).unwrap();
    (
        m.objects.iter().filter(|o| o.view == v).count(),
        m.connections.iter().filter(|c| c.view == v).count(),
    )
}

/// A paste as the app makes it: the top-left of the copied objects `at` the pointer (Archi's
/// `calculateXYOffset`), else moved by `offset` both ways.
fn paste(view: &str, snapshot: &Snapshot, at: Option<(i32, i32)>, offset: i32) -> Command {
    let offset = match at {
        Some((x, y)) => Point {
            x: x - snapshot.origin.x,
            y: y - snapshot.origin.y,
        },
        None => Point {
            x: offset,
            y: offset,
        },
    };
    Command::Paste {
        view: view.into(),
        snapshot: snapshot.clone(),
        offset,
    }
}

fn ids(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/// `testDiagramCopyContainsAllConnectionsAndObjects`: a whole view pasted into itself gives
/// copies of its 8 objects and 11 connections (connections on connections too), showing copies
/// of the concepts, named “… (copy)”.
#[test]
fn a_whole_view_pasted_into_itself_copies_everything_with_new_concepts() {
    let mut e = seeded(SNAPSHOT);
    let m = e.model();
    assert_eq!(count(m, "fc8a98df"), (8, 11));
    let snap = m.copy_snapshot(&all_parts(m, "fc8a98df")).unwrap();
    assert_eq!((snap.objects, snap.connections), (8, 11));
    let (elements, relationships) = (m.elements.len(), m.relationships.len());
    let out = run(&mut e, paste("fc8a98df", &snap, None, 10));
    assert_eq!(out.history.undo.as_deref(), Some("Paste 8 objects"));
    let m = e.model();
    assert_eq!(count(m, "fc8a98df"), (16, 22));
    // One element per object showing one, one relationship per connection showing one.
    assert_eq!(m.elements.len(), elements + 4);
    assert_eq!(m.relationships.len(), relationships + 5);
    assert_eq!(out.created.objects.len(), 6, "the top-level objects");
    assert_eq!(out.created.connections.len(), 11);
    assert_eq!(out.created.concepts.len(), 9);
    let t = text(&e);
    assert!(t.contains(r#"name="BA1 (copy)""#));
    assert!(t.contains(r#"name="Business Role (copy)""#));
    // Relationship copies join the element copies; one joins a relationship copy.
    for id in &out.created.concepts {
        let n = m.by_id(id).unwrap();
        if let Some(r) = m.relationship(n) {
            let source = m.id(r.source.unwrap()).unwrap();
            assert!(out.created.concepts.iter().any(|c| *c == source), "{id}");
        }
    }
    // The top-level objects moved by the offset.
    let first = m.by_id(&out.created.objects[0]).unwrap();
    let b = m.bounds(first).unwrap();
    assert_eq!((b.x, b.y), (466, 58));
    assert_eq!(e.problems().errors, 0, "nothing wrong in the copy");
    assert_archi_invariants(&e, "paste into itself");
    assert_index_current(&e);
    assert_undo_redo(&mut e, SNAPSHOT);
}

/// Pasted into a view that does not show the concepts, the objects show the same concepts.
#[test]
fn pasting_into_another_view_shows_the_same_concepts() {
    let mut e = seeded(ARCHISURANCE);
    let m = e.model();
    // Layered View: Client (4071) and Insurant (4072), with the connection between them.
    let snap = m.copy_snapshot(&ids(&["4071", "4072"])).unwrap();
    assert_eq!((snap.objects, snap.connections), (2, 1));
    let (elements, relationships) = (m.elements.len(), m.relationships.len());
    let before = text(&e);
    // The Goal and Principle View shows neither.
    let out = run(&mut e, paste("16fe3cf9", &snap, None, 10));
    let m = e.model();
    assert_eq!(m.elements.len(), elements);
    assert_eq!(m.relationships.len(), relationships);
    let (_, added) = changed(&before, &text(&e));
    // Insurant (4072) comes first in the file, then Client.
    let client = m.by_id(&out.created.objects[1]).unwrap();
    assert_eq!(m.doc().attr_raw(client, "archimateElement"), Some("1337"));
    // At the top of the view: Client's absolute position (it is in a group), plus 10.
    let b = m.bounds(client).unwrap();
    let original = m.view("4056").unwrap();
    let original = original
        .nodes
        .iter()
        .find(|n| n.id == "4071")
        .unwrap()
        .absolute;
    assert_eq!((b.x, b.y), (original.x as i32 + 10, original.y as i32 + 10));
    assert!(added.iter().all(|l| !l.contains("(copy)")));
    assert!(
        added.iter().any(|l| l.contains("archimateRelationship=")),
        "the connection came along"
    );
    assert_archi_invariants(&e, "paste into another view");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

/// With a pointer position the top-left of the copied objects lands there.
#[test]
fn pasting_at_the_pointer_puts_the_top_left_there() {
    let mut e = seeded(ARCHISURANCE);
    let m = e.model();
    let snap = m.copy_snapshot(&ids(&["4071", "4072"])).unwrap();
    let out = run(&mut e, paste("16fe3cf9", &snap, Some((600, 700)), 0));
    let m = e.model();
    let xs: Vec<_> = out
        .created
        .objects
        .iter()
        .map(|id| m.bounds(m.by_id(id).unwrap()).unwrap())
        .collect();
    assert_eq!(xs.iter().map(|b| b.x).min(), Some(600));
    assert_eq!(xs.iter().map(|b| b.y).min(), Some(700));

    // One object: exactly what Archi writes, at the end of the view.
    let mut e = seeded(ARCHISURANCE);
    let snap = e.model().copy_snapshot(&ids(&["4071"])).unwrap();
    let before = text(&e);
    let out = run(&mut e, paste("16fe3cf9", &snap, Some((48, 36)), 0));
    let (removed, added) = changed(&before, &text(&e));
    assert!(removed.is_empty());
    let id = &out.created.objects[0];
    assert_eq!(
        added,
        [
            format!(
                "      <child xsi:type=\"archimate:DiagramObject\" id=\"{id}\" fillColor=\"#ff8080\" archimateElement=\"1337\">\n"
            ),
            "        <bounds x=\"48\" y=\"36\" width=\"90\" height=\"40\"/>\n".to_string(),
            "      </child>\n".to_string(),
        ]
    );
    assert_undo_redo(&mut e, ARCHISURANCE);
}

/// `testNestedConnectionIsCopied`: a container brings what it holds, and the connections
/// among what is copied; connections to anything else stay behind.
#[test]
fn containers_bring_their_children_and_only_connections_among_the_copied() {
    let mut e = seeded(SNAPSHOT);
    let m = e.model();
    // The group fc474050 holds e059ecf9; b0b06ebb joins it to the note e249378c.
    let snap = m
        .copy_snapshot(&ids(&["fc474050", "e249378c", "b0b06ebb"]))
        .unwrap();
    assert_eq!((snap.objects, snap.connections), (3, 1));
    // A selected child of a selected container is not copied twice.
    let again = m
        .copy_snapshot(&ids(&["fc474050", "e059ecf9", "e249378c"]))
        .unwrap();
    assert_eq!(again, snap);
    let out = run(&mut e, paste("fc8a98df", &snap, None, 10));
    assert_eq!(out.created.objects.len(), 2);
    assert_eq!(out.created.connections.len(), 1);
    let m = e.model();
    // The note comes first in the file, then the group.
    let group = m.by_id(&out.created.objects[1]).unwrap();
    assert_eq!(
        m.doc()
            .elements(group)
            .filter(|&c| m.doc().name(c) == "child")
            .count(),
        1
    );
    assert_archi_invariants(&e, "nested");
    assert_undo_redo(&mut e, SNAPSHOT);
}

/// A cut removes from the view with a "Cut" label; the snapshot still pastes, showing the same
/// concepts. Once a concept is deleted from the model, a paste copies it.
#[test]
fn cut_then_paste_and_paste_after_delete() {
    let mut e = seeded(ARCHISURANCE);
    let snap = e.model().copy_snapshot(&ids(&["4071", "4072"])).unwrap();
    let out = run(
        &mut e,
        Command::RemoveFromView {
            ids: ids(&["4071", "4072"]),
            cut: true,
        },
    );
    assert_eq!(out.history.undo.as_deref(), Some("Cut 2 elements"));
    let view = e.model().id(e
        .model()
        .object(e.model().by_id("4073").unwrap())
        .unwrap()
        .view);
    let view = view.unwrap().into_owned();
    let elements = e.model().elements.len();
    run(&mut e, paste(&view, &snap, None, 10));
    assert_eq!(
        e.model().elements.len(),
        elements,
        "the concepts are reused"
    );
    // Delete Client from the model: the next paste copies both concepts.
    run(
        &mut e,
        Command::DeleteFromModel {
            ids: ids(&["1337"]),
        },
    );
    let elements = e.model().elements.len();
    let out = run(&mut e, paste(&view, &snap, None, 20));
    assert_eq!(e.model().elements.len(), elements + 2);
    assert_eq!(out.created.concepts.len(), 3);
    assert_archi_invariants(&e, "cut and paste");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

/// `testCopiedObjectsHaveIdentifiersAndParentsWhenPastedToNewArchimateModel`: into another
/// model the concepts are copied (without “(copy)”), into their default folders, and a view
/// reference to a view the target lacks is left out
/// (`testCanPasteToDiagram_DifferentModelDiagramReference`).
#[test]
fn pasting_into_another_model_copies_the_concepts() {
    let source = seeded(ARCHISURANCE);
    // The Layered View's objects and connections, and the reference 3661 in the Archimate View
    // (to the Layered View, which the target does not have).
    let snap = source
        .model()
        .copy_snapshot(&all_parts(source.model(), "4056"))
        .unwrap();
    let (objects, connections) = count(source.model(), "4056");
    let mut e = seeded(SNAPSHOT);
    let out = run(&mut e, paste("fc8a98df", &snap, None, 10));
    let m = e.model();
    assert_eq!(count(m, "fc8a98df"), (8 + objects, 11 + connections));
    assert!(!text(&e).contains("(copy)"));
    for id in &out.created.concepts {
        let n = m.by_id(id).unwrap();
        let folder = m.doc().parent(n).unwrap();
        let ty = m.doc().attr_raw(folder, "type").unwrap();
        if m.relationship(n).is_some() {
            assert_eq!(ty, "relations");
        } else {
            assert_eq!(Some(ty), m.element(n).map(|e| e.ty.folder.as_str()));
        }
    }
    assert_eq!(e.problems().errors, 0);
    assert_archi_invariants(&e, "another model");
    assert_undo_redo(&mut e, SNAPSHOT);

    let reference = source.model().copy_snapshot(&ids(&["3661"])).unwrap();
    let err = e
        .execute(&paste("fc8a98df", &reference, None, 10), 0.0)
        .unwrap_err();
    assert_eq!(err.0, "Nothing copied can be pasted here");
}

#[test]
fn nothing_to_copy_gives_no_snapshot() {
    let e = editor(ARCHISURANCE);
    let m = e.model();
    assert!(m.copy_snapshot(&[]).is_none());
    // A connection alone is not copied (Archi's Copy needs an object).
    let conn = m.connections[0].node;
    assert!(
        m.copy_snapshot(&[m.id(conn).unwrap().into_owned()])
            .is_none()
    );
    // Objects of different views.
    let other = m
        .objects
        .iter()
        .find(|o| m.id(o.view).as_deref() != Some("4056"))
        .unwrap();
    assert!(
        m.copy_snapshot(&["4071".to_string(), m.id(other.node).unwrap().into_owned()])
            .is_none()
    );
    // The snapshot is plain JSON for the app.
    let snap = m.copy_snapshot(&ids(&["4071"])).unwrap();
    let json = serde_json::to_string(&snap).unwrap();
    assert_eq!(serde_json::from_str::<Snapshot>(&json).unwrap(), snap);
}

/// The tree's Duplicate: an element's copy is last in its folder, named “… (copy)”; a view's
/// copy has new ids throughout and shows the same concepts.
#[test]
fn duplicate_copies_elements_and_views() {
    let mut e = seeded(SNAPSHOT);
    let before = text(&e);
    let out = run(
        &mut e,
        Command::Duplicate {
            ids: ids(&["440788c3"]),
        },
    );
    assert_eq!(out.history.undo.as_deref(), Some("Duplicate “BA1”"));
    let (removed, added) = changed(&before, &text(&e));
    assert!(removed.is_empty());
    let id = &out.created.concepts[0];
    assert_eq!(
        added,
        [format!(
            "    <element xsi:type=\"archimate:BusinessActor\" name=\"BA1 (copy)\" id=\"{id}\"/>\n"
        )]
    );
    e.undo();

    let out = run(
        &mut e,
        Command::Duplicate {
            ids: ids(&["fc8a98df"]),
        },
    );
    let m = e.model();
    let copy = &out.created.views[0];
    assert_eq!(count(m, copy), (8, 11));
    let original: HashSet<String> = all_parts(m, "fc8a98df").into_iter().collect();
    assert!(all_parts(m, copy).iter().all(|id| !original.contains(id)));
    let shown = |view: &str| -> Vec<Option<NodeId>> {
        let v = m.by_id(view).unwrap();
        m.objects
            .iter()
            .filter(|o| o.view == v)
            .map(|o| o.target)
            .collect()
    };
    assert_eq!(shown(copy), shown("fc8a98df"));
    assert_eq!(m.name_of(m.by_id(copy).unwrap()), "Default View (copy)");
    assert_eq!(e.problems().errors, 0);
    assert_archi_invariants(&e, "duplicate view");
    assert_undo_redo(&mut e, SNAPSHOT);

    // Relationships and folders are not duplicated.
    for id in ["cf6fb437", "fe45ae79"] {
        assert!(
            e.execute(&Command::Duplicate { ids: ids(&[id]) }, 0.0)
                .is_err()
        );
    }
}

/// Copying keeps what the copied XML holds that strata does not model: unknown attributes,
/// documentation, properties and bendpoints come along.
#[test]
fn copies_keep_what_the_originals_hold() {
    let mut e = seeded(CASES);
    let m = e.model();
    let parts = all_parts(m, "v-cases");
    let snap = m.copy_snapshot(&parts).unwrap();
    let before = count(m, "v-cases");
    run(&mut e, paste("v-cases", &snap, None, 10));
    let after = count(e.model(), "v-cases");
    assert_eq!(after.0, before.0 * 2);
    assert!(after.1 <= before.1 * 2);
    assert!(
        text(&e).matches("<bendpoint").count()
            > String::from_utf8_lossy(CASES).matches("<bendpoint").count()
    );
    // The fixture's relationship r-dangling refers to a missing element on purpose.
    assert_archi_invariants_with(&e, "cases", &["r-dangling"]);
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}
