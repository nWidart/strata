//! Commands, undo and redo: locality (a change touches only its lines), EMF's canonical form
//! for new attributes and elements, the delete cascade's integrity, the incremental index, and
//! do/undo identity over random command sequences.

use strata_core::commands::BoundsChange;
use strata_core::model::RefKind;
use strata_core::{Command, Editor, Model};

const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const CASES: &[u8] = include_bytes!("../../../fixtures/viewer-cases.archimate");
const CRLF: &[u8] = include_bytes!("../../../fixtures/archi/compatibility_test1.archimate");

fn editor(bytes: &[u8]) -> Editor {
    Editor::load(bytes.to_vec()).unwrap()
}

fn text(e: &Editor) -> String {
    String::from_utf8(e.save()).unwrap()
}

/// The lines that differ: (removed, added), after the common prefix and suffix lines.
fn changed(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
    let a: Vec<_> = before.split_inclusive('\n').collect();
    let b: Vec<_> = after.split_inclusive('\n').collect();
    let pre = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let suf = a[pre..]
        .iter()
        .rev()
        .zip(b[pre..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let own = |v: &[&str]| v.iter().map(|s| s.to_string()).collect();
    (own(&a[pre..a.len() - suf]), own(&b[pre..b.len() - suf]))
}

fn run(e: &mut Editor, c: Command) -> strata_core::Outcome {
    e.execute(&c, 0.0)
        .unwrap_or_else(|err| panic!("{c:?}: {err}"))
}

fn bounds(
    id: &str,
    x: Option<i32>,
    y: Option<i32>,
    w: Option<i32>,
    h: Option<i32>,
) -> BoundsChange {
    BoundsChange {
        id: id.into(),
        x,
        y,
        width: w,
        height: h,
    }
}

fn set_bounds(items: Vec<BoundsChange>) -> Command {
    Command::SetBounds {
        items,
        nudge: false,
    }
}

/// The index kept up to date by the commands equals one built from the saved bytes.
fn assert_index_current(e: &Editor) {
    let fresh = Model::load(e.save()).unwrap();
    assert_eq!(
        e.model().index_fingerprint(),
        fresh.index_fingerprint(),
        "the incremental index differs from a rebuilt one"
    );
}

/// What Archi checks when it opens and saves a model (EMF id resolution and Archi's
/// `ModelChecker`): every connection is listed in its target's `targetConnections` and sits
/// under its source, every listed id is a connection ending there, the relationship a
/// connection shows joins the concepts its ends show, and nothing refers to a missing id.
fn assert_archi_invariants(e: &Editor, context: &str) {
    let m = e.model();
    let doc = m.doc();
    assert_eq!(m.stats().dangling, 0, "{context}: dangling references");
    let shown = |n: strata_core::NodeId| {
        let attr = if doc.name(n) == "child" {
            "archimateElement"
        } else {
            "archimateRelationship"
        };
        doc.attr_raw(n, attr).map(str::to_string)
    };
    for c in &m.connections {
        let id = doc.attr_raw(c.node, "id").unwrap();
        let (Some(source), Some(target)) = (c.source, c.target) else {
            panic!("{context}: connection {id} has a missing end");
        };
        assert_eq!(
            doc.parent(c.node),
            Some(source),
            "{context}: {id} not under its source"
        );
        let listed = doc.attr_raw(target, "targetConnections").unwrap_or("");
        assert!(
            listed.split_whitespace().any(|t| t == id),
            "{context}: {id} not in its target's targetConnections"
        );
        if let Some(rel) = c.relationship {
            assert_eq!(
                shown(source).as_deref(),
                doc.attr_raw(rel, "source"),
                "{context}: {id} source end"
            );
            assert_eq!(
                shown(target).as_deref(),
                doc.attr_raw(rel, "target"),
                "{context}: {id} target end"
            );
        }
    }
    for o in &m.objects {
        let Some(list) = doc.attr_raw(o.node, "targetConnections") else {
            continue;
        };
        for t in list.split_whitespace() {
            let c = m
                .by_id(t)
                .unwrap_or_else(|| panic!("{context}: targetConnections lists missing {t}"));
            assert_eq!(doc.name(c), "sourceConnection", "{context}: {t}");
            assert_eq!(
                m.connection(c).and_then(|c| c.target),
                Some(o.node),
                "{context}: {t} ends elsewhere"
            );
        }
        if o.kind == strata_core::model::ObjectKind::Element {
            assert!(o.target.is_some(), "{context}: an object shows nothing");
        }
    }
    for r in &m.relationships {
        assert!(
            r.source.is_some() && r.target.is_some(),
            "{context}: relationship end missing"
        );
    }
}

/// Undo every entry: the original bytes come back; redo them all: the edited bytes again.
fn assert_undo_redo(e: &mut Editor, original: &[u8]) {
    let edited = e.save();
    while e.undo().is_some() {}
    assert!(
        e.save() == original,
        "undo did not restore the original bytes"
    );
    assert!(!e.history().dirty);
    assert_index_current(e);
    while e.redo().is_some() {}
    assert!(
        e.save() == edited,
        "redo did not give the edited bytes again"
    );
    assert_index_current(e);
}

#[test]
fn moving_one_object_changes_only_its_bounds_line() {
    let mut e = editor(ARCHISURANCE);
    let before = text(&e);
    let out = run(
        &mut e,
        set_bounds(vec![bounds("4071", Some(500), Some(84), None, None)]),
    );
    let (old, new) = changed(&before, &text(&e));
    assert_eq!(old.len(), 1);
    assert_eq!(new.len(), 1);
    assert!(old[0].contains("<bounds") && new[0].contains("<bounds x=\"500\" y=\"84\""));
    assert_eq!(out.delta.upserted, ["4071"]);
    assert!(!out.delta.tree, "a move does not change the tree");
    assert_eq!(
        out.delta.focus.as_deref(),
        Some(out.delta.views[0].as_str())
    );
    assert_eq!(out.history.undo.as_deref(), Some("Move “Client”"));
    assert!(out.history.dirty);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn bounds_follow_emf_defaults() {
    let mut e = editor(CASES);
    // d-event has `<bounds x="12" y="130"/>`: default size, which a move keeps.
    run(
        &mut e,
        set_bounds(vec![bounds("d-event", Some(0), Some(144), None, None)]),
    );
    assert!(
        text(&e).contains("<bounds y=\"144\"/>"),
        "x=0 is EMF's default: not written"
    );
    run(
        &mut e,
        set_bounds(vec![bounds("d-event", Some(24), None, Some(130), Some(-1))]),
    );
    assert!(
        text(&e).contains("<bounds x=\"24\" y=\"144\" width=\"130\"/>"),
        "new attributes in schema order, -1 height left out"
    );
    run(
        &mut e,
        set_bounds(vec![bounds("d-event", None, None, Some(-1), None)]),
    );
    assert!(text(&e).contains("<bounds x=\"24\" y=\"144\"/>"));
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn moving_several_objects_is_one_entry() {
    let mut e = editor(ARCHISURANCE);
    let out = run(
        &mut e,
        set_bounds(vec![
            bounds("4071", Some(500), None, None, None),
            bounds("4072", Some(600), None, None, None),
            bounds("4073", Some(700), None, None, None),
        ]),
    );
    assert_eq!(out.history.undo.as_deref(), Some("Move 3 elements"));
    e.undo().unwrap();
    assert!(e.save() == ARCHISURANCE);
}

#[test]
fn nudges_merge_into_one_undo() {
    let mut e = editor(ARCHISURANCE);
    let nudge = |x| Command::SetBounds {
        items: vec![bounds("4071", Some(x), None, None, None)],
        nudge: true,
    };
    e.execute(&nudge(100), 0.0).unwrap();
    e.execute(&nudge(112), 200.0).unwrap();
    e.execute(&nudge(124), 450.0).unwrap();
    let moved = e.save();
    e.execute(&nudge(136), 2000.0).unwrap();
    e.undo().unwrap();
    assert!(e.save() == moved, "the late nudge is its own entry");
    e.undo().unwrap();
    assert!(e.save() == ARCHISURANCE, "three quick nudges undo at once");
}

#[test]
fn rename_writes_emf_escaping_on_one_line() {
    let mut e = editor(ARCHISURANCE);
    let before = text(&e);
    let out = run(
        &mut e,
        Command::Rename {
            id: "1337".into(),
            name: "Client <&> \"VIP\" 'x'\tend".into(),
        },
    );
    let (old, new) = changed(&before, &text(&e));
    assert_eq!((old.len(), new.len()), (1, 1));
    assert!(
        new[0].contains("name=\"Client &lt;&amp;> &quot;VIP&quot; 'x'&#x9;end\""),
        "{}",
        new[0]
    );
    assert!(out.delta.tree);
    assert_eq!(out.delta.upserted, ["1337"]);
    // Every view showing Client is redrawn.
    let m = e.model();
    let client = m.by_id("1337").unwrap();
    let mut views: Vec<String> = m
        .appearances(client)
        .filter_map(|o| m.doc().ancestors(o).find(|&a| m.doc().name(a) == "element"))
        .filter_map(|v| m.id(v).map(|s| s.into_owned()))
        .collect();
    views.sort();
    views.dedup();
    let mut got = out.delta.views.clone();
    got.sort();
    assert_eq!(got, views);
    assert_eq!(
        out.delta.focus, None,
        "nothing to bring forward for a rename"
    );
    // Renaming through a diagram object renames its concept.
    run(
        &mut e,
        Command::Rename {
            id: "4071".into(),
            name: "Customer".into(),
        },
    );
    assert_eq!(e.model().name_of(client), "Customer");
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn naming_an_unnamed_relationship_puts_name_before_id() {
    let mut e = editor(CASES);
    run(
        &mut e,
        Command::Rename {
            id: "r-assign".into(),
            name: "plays".into(),
        },
    );
    assert!(text(&e).contains(
        "<element xsi:type=\"archimate:AssignmentRelationship\" name=\"plays\" id=\"r-assign\""
    ));
    // An empty name is EMF's default: the attribute goes.
    run(
        &mut e,
        Command::Rename {
            id: "r-assign".into(),
            name: String::new(),
        },
    );
    assert!(
        text(&e).contains("<element xsi:type=\"archimate:AssignmentRelationship\" id=\"r-assign\"")
    );
    // A note's name is its text.
    run(
        &mut e,
        Command::Rename {
            id: "d-note".into(),
            name: "Line 1\nLine 2 & more".into(),
        },
    );
    assert!(text(&e).contains("<content>Line 1\nLine 2 &amp; more</content>"));
    // A group's name is its own.
    run(
        &mut e,
        Command::Rename {
            id: "d-group".into(),
            name: "Claims area".into(),
        },
    );
    assert!(text(&e).contains("id=\"d-group\" name=\"Claims area\""));
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn documentation_goes_where_emf_writes_it() {
    let mut e = editor(CASES);
    // `role` is self-closing: it opens, documentation inside.
    run(
        &mut e,
        Command::SetDocumentation {
            id: "role".into(),
            text: "Plays a part.\nTwo lines \"quoted\"".into(),
        },
    );
    assert!(text(&e).contains(
        "<element xsi:type=\"archimate:BusinessRole\" name=\"Insurant\" id=\"role\">\n      <documentation>Plays a part.\nTwo lines &quot;quoted&quot;</documentation>\n    </element>"
    ));
    // Before existing properties.
    run(
        &mut e,
        Command::AddProperty {
            id: "actor".into(),
            index: None,
            key: "k".into(),
            value: "v".into(),
        },
    );
    run(
        &mut e,
        Command::SetDocumentation {
            id: "actor".into(),
            text: "Doc".into(),
        },
    );
    let t = text(&e);
    let doc = t.find("<documentation>Doc</documentation>").unwrap();
    let prop = t.find("<property key=\"k\" value=\"v\"/>").unwrap();
    assert!(doc < prop);
    // A view's documentation comes after its children, as Archi writes it.
    run(
        &mut e,
        Command::SetDocumentation {
            id: "v-other".into(),
            text: "Other".into(),
        },
    );
    assert!(
        text(&e).contains("</child>\n      <documentation>Other</documentation>\n    </element>")
    );
    // Editing in place, then clearing removes it.
    run(
        &mut e,
        Command::SetDocumentation {
            id: "process".into(),
            text: "New text".into(),
        },
    );
    assert!(text(&e).contains("<documentation>New text</documentation>"));
    run(
        &mut e,
        Command::SetDocumentation {
            id: "process".into(),
            text: String::new(),
        },
    );
    assert!(!text(&e).contains("New text"));
    // The model's documentation is its purpose, after properties.
    run(
        &mut e,
        Command::SetDocumentation {
            id: "m1".into(),
            text: "Purpose".into(),
        },
    );
    assert!(text(&e).contains("  <purpose>Purpose</purpose>\n</archimate:model>"));
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn documentation_in_a_crlf_file_uses_crlf() {
    // The model's documentation is its `purpose`, after the unknown elements.
    let mut e = editor(CRLF);
    run(
        &mut e,
        Command::SetDocumentation {
            id: "70efed0e".into(),
            text: "a\nb\r\nc".into(),
        },
    );
    let t = text(&e);
    assert!(
        t.ends_with(
            "</somethingelse>\r\n  <purpose>a\r\nb&#xD;\r\nc</purpose>\r\n</archimate:model>\r\n"
        ),
        "{t}"
    );
    assert!(!t.replace("\r\n", "").contains('\n'));
    assert_undo_redo(&mut e, CRLF);
}

#[test]
fn properties_are_added_edited_reordered_and_removed() {
    let mut e = editor(CASES);
    let props = |e: &Editor| e.model().property_list(e.model().by_id("process").unwrap());
    run(
        &mut e,
        Command::AddProperty {
            id: "process".into(),
            index: Some(1),
            key: "cost".into(),
            value: "".into(),
        },
    );
    assert!(text(&e).contains(
        "<property key=\"owner\" value=\"Claims team\"/>\n      <property key=\"cost\"/>\n      <property key=\"sla\""
    ));
    run(
        &mut e,
        Command::SetProperty {
            id: "process".into(),
            index: 1,
            key: "".into(),
            value: "€ 12 & up".into(),
        },
    );
    assert!(text(&e).contains("<property value=\"€ 12 &amp; up\"/>"));
    run(
        &mut e,
        Command::MoveProperty {
            id: "process".into(),
            from: 0,
            to: 2,
        },
    );
    let keys: Vec<_> = props(&e).into_iter().map(|p| p.key).collect();
    assert_eq!(keys, ["", "sla", "owner"]);
    run(
        &mut e,
        Command::RemoveProperty {
            id: "process".into(),
            index: 0,
        },
    );
    assert_eq!(props(&e).len(), 2);
    // Through a diagram object: the concept's properties.
    let out = run(
        &mut e,
        Command::AddProperty {
            id: "d-actor".into(),
            index: None,
            key: "a".into(),
            value: "b".into(),
        },
    );
    assert_eq!(out.delta.upserted, ["actor"]);
    assert!(
        text(&e).contains("id=\"actor\">\n      <property key=\"a\" value=\"b\"/>\n    </element>")
    );
    // A folder's properties come before its elements.
    run(
        &mut e,
        Command::AddProperty {
            id: "f-other".into(),
            index: None,
            key: "x".into(),
            value: "".into(),
        },
    );
    assert!(text(&e).contains("type=\"other\">\n    <property key=\"x\"/>\n    <element"));
    assert!(
        e.execute(
            &Command::RemoveProperty {
                id: "process".into(),
                index: 9
            },
            0.0
        )
        .is_err()
    );
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn remove_from_view_takes_nested_objects_and_attached_connections() {
    let mut e = editor(CASES);
    let before = Model::load(CASES.to_vec()).unwrap().stats();
    // The group holds d-process and d-event; their connections go too, and connections
    // attached to those (c-note ends on the group).
    let out = run(
        &mut e,
        Command::RemoveFromView {
            ids: vec!["d-group".into()],
        },
    );
    let t = text(&e);
    for gone in [
        "d-group",
        "d-process",
        "d-event",
        "c-realize",
        "c-read",
        "c-flow1",
        "c-trigger",
        "c-or",
        "c-note",
    ] {
        assert!(
            !t.contains(&format!("id=\"{gone}\"")),
            "{gone} should be gone"
        );
        assert!(
            out.delta.removed.contains(&gone.to_string()),
            "{gone} in delta"
        );
    }
    // Targets that stay lose the removed connections from targetConnections.
    assert!(
        t.contains("id=\"d-service\" fillColor"),
        "c-realize was d-service's only one"
    );
    assert!(t.contains("id=\"d-object\" textAlignment=\"1\" archimateElement=\"object\" targetConnections=\"c-write\""));
    assert!(t.contains("id=\"d-and\" archimateElement=\"and\""));
    assert!(out.delta.tree, "concepts may no longer be shown");
    assert_eq!(out.delta.focus.as_deref(), Some("v-cases"));
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Remove “Claims” from view")
    );
    let after = e.model().stats();
    assert_eq!(
        after.elements, before.elements,
        "concepts stay in the model"
    );
    assert_eq!(after.groups, before.groups - 1);
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn removing_a_connection_that_others_end_on() {
    let mut e = editor(CASES);
    // c-assoc ends on c-assign: removing c-assign removes c-assoc too.
    run(
        &mut e,
        Command::RemoveFromView {
            ids: vec!["c-assign".into()],
        },
    );
    let t = text(&e);
    assert!(!t.contains("id=\"c-assign\"") && !t.contains("id=\"c-assoc\""));
    assert!(t.contains("id=\"d-role\" targetConnections=\"c-serve\""));
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn delete_from_model_cascades_and_leaves_nothing_dangling() {
    let mut e = editor(ARCHISURANCE);
    let m = e.model();
    let client = m.by_id("1337").unwrap();
    let rels = m
        .referrers(client)
        .iter()
        .filter(|r| matches!(r.kind, RefKind::Source | RefKind::Target))
        .count();
    assert!(rels > 0);
    let shown = m.appearances(client).count();
    let impact = m.delete_impact(&["1337".into()]).unwrap();
    assert_eq!(impact.items[0].name, "Client");
    assert_eq!(impact.relationships, rels);
    assert!(impact.views.iter().map(|v| v.objects).sum::<usize>() >= shown);
    let before = m.stats();
    let out = run(
        &mut e,
        Command::DeleteFromModel {
            ids: vec!["1337".into()],
        },
    );
    assert!(out.diagnostics.is_empty(), "{:?}", out.diagnostics);
    let after = e.model().stats();
    assert_eq!(after.elements, before.elements - 1);
    assert_eq!(after.relationships, before.relationships - rels);
    assert_eq!(after.dangling, 0);
    assert!(out.delta.removed.contains(&"1337".to_string()));
    assert_eq!(out.history.undo.as_deref(), Some("Delete “Client”"));
    let fresh = Model::load(e.save()).unwrap();
    assert_eq!(
        fresh.stats().dangling,
        0,
        "no dangling reference in the saved file"
    );
    assert!(fresh.by_id("1337").is_none());
    assert_index_current(&e);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn deleting_a_relationship_takes_relationships_on_it() {
    let mut e = editor(CASES);
    // r-assoc's target is r-assign: deleting r-assign deletes r-assoc, and both connections.
    let impact = e.model().delete_impact(&["r-assign".into()]).unwrap();
    assert_eq!(impact.relationships, 1);
    run(
        &mut e,
        Command::DeleteFromModel {
            ids: vec!["c-assign".into()],
        },
    );
    let t = text(&e);
    for gone in ["r-assign", "r-assoc", "c-assign", "c-assoc"] {
        assert!(!t.contains(&format!("id=\"{gone}\"")), "{gone}");
    }
    // Only the planted dangling reference of the fixture is left.
    assert_eq!(e.model().stats().dangling, 1);
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn deleting_a_view_removes_references_to_it() {
    let mut e = editor(CASES);
    let impact = e.model().delete_impact(&["v-other".into()]).unwrap();
    assert_eq!(impact.views.len(), 1);
    assert_eq!(impact.views[0].id, "v-cases");
    let out = run(
        &mut e,
        Command::DeleteFromModel {
            ids: vec!["v-other".into()],
        },
    );
    let t = text(&e);
    assert!(!t.contains("v-other") && !t.contains("d-ref") && !t.contains("d2-actor"));
    assert!(out.delta.removed.contains(&"v-other".to_string()));
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn refused_commands_change_nothing() {
    let mut e = editor(CASES);
    for c in [
        Command::Rename {
            id: "nope".into(),
            name: "x".into(),
        },
        Command::SetBounds {
            items: vec![bounds("actor", Some(1), None, None, None)],
            nudge: false,
        },
        Command::DeleteFromModel {
            ids: vec!["f-business".into()],
        },
        Command::SetDocumentation {
            id: "d-note".into(),
            text: "x".into(),
        },
        Command::RemoveFromView {
            ids: vec!["actor".into()],
        },
    ] {
        assert!(e.execute(&c, 0.0).is_err(), "{c:?}");
    }
    assert!(e.save() == CASES);
    assert!(!e.history().dirty);
    assert_eq!(e.history().undo, None);
}

#[test]
fn undo_reports_the_view_to_bring_forward() {
    let mut e = editor(ARCHISURANCE);
    run(
        &mut e,
        set_bounds(vec![bounds("4071", Some(1), None, None, None)]),
    );
    let undo = e.undo().unwrap();
    assert!(undo.delta.focus.is_some());
    assert_eq!(undo.history.redo.as_deref(), Some("Move “Client”"));
    assert!(!undo.history.dirty);
    let redo = e.redo().unwrap();
    assert_eq!(redo.delta.focus, undo.delta.focus);
    assert!(redo.history.dirty);
    e.mark_saved();
    assert!(!e.history().dirty);
}

/// Random command sequences on Archisurance: after each, the incremental index equals a
/// rebuilt one and the file reloads without dangling references; undoing everything gives the
/// original bytes, redoing everything the edited bytes.
#[test]
fn random_command_sequences_undo_to_the_original_bytes() {
    for seed in [1u64, 2, 3, 4, 5, 6, 11, 12, 13] {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut rand = move |n: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % n.max(1) as u64) as usize
        };
        let mut e = editor(ARCHISURANCE);
        for step in 0..40 {
            let m = e.model();
            let id = |n| m.id(n).unwrap().into_owned();
            let objects: Vec<_> = m.objects.iter().map(|o| o.node).collect();
            let concepts: Vec<_> = m
                .elements
                .iter()
                .map(|x| x.node)
                .chain(m.relationships.iter().map(|r| r.node))
                .collect();
            let conns: Vec<_> = m.connections.iter().map(|c| c.node).collect();
            let pick = |v: &[strata_core::NodeId], r: usize| v[r % v.len()];
            let command = match rand(9) {
                0 | 1 => {
                    let o = pick(&objects, rand(objects.len()));
                    set_bounds(vec![bounds(
                        &id(o),
                        Some(rand(600) as i32),
                        Some(rand(400) as i32),
                        (rand(3) == 0).then(|| 40 + rand(200) as i32),
                        (rand(3) == 0).then(|| 30 + rand(100) as i32),
                    )])
                }
                2 => Command::Rename {
                    id: id(pick(&concepts, rand(concepts.len()))),
                    name: format!("n{step} <&> \"q\""),
                },
                3 => Command::SetDocumentation {
                    id: id(pick(&concepts, rand(concepts.len()))),
                    text: if rand(3) == 0 {
                        String::new()
                    } else {
                        format!("doc {step}\nline 2")
                    },
                },
                4 => Command::AddProperty {
                    id: id(pick(&concepts, rand(concepts.len()))),
                    index: None,
                    key: format!("k{step}"),
                    value: if rand(2) == 0 {
                        String::new()
                    } else {
                        "v & w".into()
                    },
                },
                5 if !conns.is_empty() => Command::RemoveFromView {
                    ids: vec![id(pick(&conns, rand(conns.len())))],
                },
                6 => Command::RemoveFromView {
                    ids: vec![id(pick(&objects, rand(objects.len())))],
                },
                7 => Command::DeleteFromModel {
                    ids: vec![id(pick(&concepts, rand(concepts.len())))],
                },
                _ => {
                    // Edit or reorder the properties of something that has some.
                    let with: Vec<_> = concepts
                        .iter()
                        .copied()
                        .filter(|&c| m.properties(c).len() > 1)
                        .collect();
                    if with.is_empty() {
                        continue;
                    }
                    let c = pick(&with, rand(with.len()));
                    let n = m.properties(c).len();
                    if rand(2) == 0 {
                        Command::MoveProperty {
                            id: id(c),
                            from: rand(n),
                            to: rand(n),
                        }
                    } else {
                        Command::SetProperty {
                            id: id(c),
                            index: rand(n),
                            key: format!("k{step}"),
                            value: String::new(),
                        }
                    }
                }
            };
            e.execute(&command, step as f64 * 1000.0)
                .unwrap_or_else(|err| panic!("seed {seed} step {step} {command:?}: {err}"));
            if step % 4 == 0 {
                assert_index_current(&e);
            }
            let fresh = Model::load(e.save()).unwrap();
            assert_eq!(
                fresh.stats().dangling,
                0,
                "seed {seed} step {step} {command:?}"
            );
        }
        assert_index_current(&e);
        assert_undo_redo(&mut e, ARCHISURANCE);
        assert_archi_invariants(&e, &format!("seed {seed} after redo"));
    }
}

/// The routes the canvas asks for while dragging equal the routes of the view once the move is
/// made, for every connection that moves; nested objects are carried with their parent.
#[test]
fn drag_routes_match_the_routes_after_the_move() {
    use strata_core::view::BoundsOverride;
    for (bytes, view, moved) in [
        (CASES, "v-cases", vec![("d-group", 60, 340)]),
        (
            CASES,
            "v-cases",
            vec![("d-actor", 300, 40), ("d-object", 200, 260)],
        ),
        (ARCHISURANCE, "3722", vec![("3733", 240, 96)]),
    ] {
        let mut e = editor(bytes);
        let overrides: Vec<BoundsOverride> = moved
            .iter()
            .map(|&(id, x, y)| BoundsOverride {
                id: id.into(),
                x: Some(x),
                y: Some(y),
                width: None,
                height: None,
            })
            .collect();
        let live = e.model().routes(view, &overrides);
        assert!(!live.is_empty(), "{view}: some connection moves");
        let before = e.model().view(view).unwrap();
        run(
            &mut e,
            set_bounds(
                moved
                    .iter()
                    .map(|&(id, x, y)| bounds(id, Some(x), Some(y), None, None))
                    .collect(),
            ),
        );
        let after = e.model().view(view).unwrap();
        for r in &live {
            let c = after.connections.iter().find(|c| c.id == r.id).unwrap();
            assert_eq!(r.points, c.points, "{view}: {}", r.id);
        }
        // Connections left out did not move.
        for c in &after.connections {
            if !live.iter().any(|r| r.id == c.id) {
                let old = before.connections.iter().find(|o| o.id == c.id).unwrap();
                assert_eq!(
                    old.points, c.points,
                    "{view}: {} moved but was not reported",
                    c.id
                );
            }
        }
    }
}
