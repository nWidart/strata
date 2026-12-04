//! Reconnecting a connection's end (Archi's reconnect): what changes in the file, how the
//! relationship's other connections follow, and what is refused.

mod common;

use common::*;

use strata_core::commands::End;
use strata_core::{Command, Editor};

/// v1 has everything; v2 shows Ann, Clerk and Bob with the assignment; v3 shows Ann and Clerk
/// with the assignment and an association on it, but not Bob.
const MODEL: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="R" id="m" version="5.0.0">
  <folder name="Business" id="fb" type="business">
    <element xsi:type="archimate:BusinessActor" name="Ann" id="a1"/>
    <element xsi:type="archimate:BusinessActor" name="Bob" id="a2"/>
    <element xsi:type="archimate:BusinessRole" name="Clerk" id="r1"/>
    <element xsi:type="archimate:BusinessRole" name="Agent" id="r2"/>
    <element xsi:type="archimate:BusinessObject" name="Order" id="o"/>
  </folder>
  <folder name="Relations" id="fr" type="relations">
    <element xsi:type="archimate:AssignmentRelationship" id="ra" source="a1" target="r1"/>
    <element xsi:type="archimate:AssignmentRelationship" id="rb" source="a2" target="r2"/>
    <element xsi:type="archimate:AssociationRelationship" id="rs" source="o" target="ra"/>
    <element xsi:type="archimate:AssociationRelationship" id="rs2" source="ra" target="o"/>
  </folder>
  <folder name="Views" id="fv" type="diagrams">
    <element xsi:type="archimate:ArchimateDiagramModel" name="V1" id="v1">
      <child xsi:type="archimate:DiagramObject" id="d-a1" archimateElement="a1">
        <bounds x="12" y="12" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c-ra" targetConnections="c-rs" source="d-a1" target="d-r1" archimateRelationship="ra">
          <sourceConnection xsi:type="archimate:Connection" id="c-rs2" source="c-ra" target="d-o" archimateRelationship="rs2"/>
        </sourceConnection>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d-r1" targetConnections="c-ra" archimateElement="r1">
        <bounds x="300" y="12" width="120" height="55"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d-a2" targetConnections="c-plain" archimateElement="a2">
        <bounds x="12" y="200" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c-rb" source="d-a2" target="d-r2" archimateRelationship="rb"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d-r2" targetConnections="c-rb" archimateElement="r2">
        <bounds x="300" y="200" width="120" height="55"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d-a1b" archimateElement="a1">
        <bounds x="12" y="400" width="120" height="55"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d-o" targetConnections="c-rs2" archimateElement="o">
        <bounds x="200" y="120" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c-rs" source="d-o" target="c-ra" archimateRelationship="rs"/>
      </child>
      <child xsi:type="archimate:Note" id="d-note" textAlignment="1">
        <bounds x="500" y="300" width="185" height="80"/>
        <sourceConnection id="c-plain" source="d-note" target="d-a2"/>
      </child>
    </element>
    <element xsi:type="archimate:ArchimateDiagramModel" name="V2" id="v2">
      <child xsi:type="archimate:DiagramObject" id="d2-a1" archimateElement="a1">
        <bounds x="12" y="12" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c2-ra" source="d2-a1" target="d2-r1" archimateRelationship="ra"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d2-r1" targetConnections="c2-ra" archimateElement="r1">
        <bounds x="300" y="12" width="120" height="55"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d2-a2" archimateElement="a2">
        <bounds x="12" y="200" width="120" height="55"/>
      </child>
    </element>
    <element xsi:type="archimate:ArchimateDiagramModel" name="V3" id="v3">
      <child xsi:type="archimate:DiagramObject" id="d3-a1" archimateElement="a1">
        <bounds x="12" y="12" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c3-ra" targetConnections="c3-rs" source="d3-a1" target="d3-r1" archimateRelationship="ra"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d3-r1" targetConnections="c3-ra" archimateElement="r1">
        <bounds x="300" y="12" width="120" height="55"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="d3-o" archimateElement="o">
        <bounds x="200" y="120" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c3-rs" source="d3-o" target="c3-ra" archimateRelationship="rs"/>
      </child>
    </element>
  </folder>
</archimate:model>
"##;

fn reconnect(id: &str, end: End, to: &str) -> Command {
    Command::Reconnect {
        id: id.into(),
        end,
        to: to.into(),
    }
}

fn refusal(e: &mut Editor, id: &str, end: End, to: &str) -> String {
    let before = e.save();
    let err = e.execute(&reconnect(id, end, to), 0.0).unwrap_err();
    assert!(e.save() == before, "a refused reconnect changes nothing");
    err.0
}

#[test]
fn a_new_target_changes_the_ends_lists_and_the_relationship() {
    let mut e = editor(MODEL.as_bytes());
    // The association on Ann's assignment goes to Bob's.
    let out = run(&mut e, reconnect("c-rs", End::Target, "c-rb"));
    // In v1, four attributes; v3 shows Order and Ann's assignment but not Bob's, so its
    // association goes.
    let expected = MODEL
        .replace(r#"id="c-rs" source="d-o" target="c-ra""#, r#"id="c-rs" source="d-o" target="c-rb""#)
        .replace(r#"id="c-ra" targetConnections="c-rs" "#, r#"id="c-ra" "#)
        .replace(r#"id="c-rb" source"#, r#"id="c-rb" targetConnections="c-rs" source"#)
        .replace(r#"id="rs" source="o" target="ra""#, r#"id="rs" source="o" target="rb""#)
        .replace(r#"id="c3-ra" targetConnections="c3-rs" "#, r#"id="c3-ra" "#)
        .replace(
            "\n        <sourceConnection xsi:type=\"archimate:Connection\" id=\"c3-rs\" source=\"d3-o\" target=\"c3-ra\" archimateRelationship=\"rs\"/>",
            "",
        );
    assert_eq!(text(&e), expected);
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Change the target of Association relationship")
    );
    assert_eq!(
        out.diagnostics,
        [
            "Association relationship changed in the model: removed from 1 view that does not show Assignment relationship"
        ]
    );
    assert_archi_invariants(&e, "target");
    assert_index_current(&e);
    assert_undo_redo(&mut e, MODEL.as_bytes());
}

#[test]
fn a_new_source_takes_the_connection_and_what_starts_on_it() {
    let mut e = editor(MODEL.as_bytes());
    let out = run(&mut e, reconnect("c-ra", End::Source, "d-a2"));
    let after = text(&e);
    // c-ra, with c-rs2 inside it, goes last among Bob's connections.
    let expected = r#"      <child xsi:type="archimate:DiagramObject" id="d-a2" targetConnections="c-plain" archimateElement="a2">
        <bounds x="12" y="200" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c-rb" source="d-a2" target="d-r2" archimateRelationship="rb"/>
        <sourceConnection xsi:type="archimate:Connection" id="c-ra" targetConnections="c-rs" source="d-a2" target="d-r1" archimateRelationship="ra">
          <sourceConnection xsi:type="archimate:Connection" id="c-rs2" source="c-ra" target="d-o" archimateRelationship="rs2"/>
        </sourceConnection>
      </child>"#;
    assert!(after.contains(expected), "{after}");
    assert!(after.contains(
        "      <child xsi:type=\"archimate:DiagramObject\" id=\"d-a1\" archimateElement=\"a1\">\n        <bounds x=\"12\" y=\"12\" width=\"120\" height=\"55\"/>\n      </child>"
    ));
    assert!(after.contains(r#"id="ra" source="a2" target="r1""#));
    // v2 shows Bob: its connection moves to him. v3 does not: the connection goes, with the
    // association on it.
    assert!(after.contains(
        "        <bounds x=\"12\" y=\"200\" width=\"120\" height=\"55\"/>\n        <sourceConnection xsi:type=\"archimate:Connection\" id=\"c2-ra\" source=\"d2-a2\" target=\"d2-r1\" archimateRelationship=\"ra\"/>"
    ));
    assert!(!after.contains("c3-ra") && !after.contains("c3-rs"));
    assert_eq!(
        out.diagnostics,
        [
            "Assignment relationship changed in the model: reconnected in 1 other view, and removed from 1 view that does not show “Bob”"
        ]
    );
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Change the source of Assignment relationship")
    );
    assert_archi_invariants(&e, "source");
    assert_index_current(&e);
    assert_undo_redo(&mut e, MODEL.as_bytes());
}

#[test]
fn another_object_of_the_same_element_moves_only_this_connection() {
    let mut e = editor(MODEL.as_bytes());
    let out = run(&mut e, reconnect("c-ra", End::Source, "d-a1b"));
    let after = text(&e);
    assert!(after.contains(r#"id="c-ra" targetConnections="c-rs" source="d-a1b""#));
    assert!(after.contains(r#"id="ra" source="a1" target="r1""#));
    assert!(after.contains(r#"id="c2-ra" source="d2-a1""#) && after.contains("c3-ra"));
    assert!(out.diagnostics.is_empty());
    assert_archi_invariants(&e, "same element");
    assert_undo_redo(&mut e, MODEL.as_bytes());
}

#[test]
fn a_plain_connection_onto_its_own_note_gets_archis_loop() {
    let mut e = editor(MODEL.as_bytes());
    run(&mut e, reconnect("c-plain", End::Target, "d-note"));
    // 60% of 185 x 80, at least 100 x 60.
    assert!(text(&e).contains(
        "        <sourceConnection id=\"c-plain\" source=\"d-note\" target=\"d-note\">\n          <bendpoint startX=\"111\" endX=\"111\"/>\n          <bendpoint startX=\"111\" startY=\"60\" endX=\"111\" endY=\"60\"/>\n          <bendpoint startY=\"60\" endY=\"60\"/>\n        </sourceConnection>"
    ), "{}", text(&e));
    assert!(text(&e).contains(r#"id="d-note" targetConnections="c-plain""#));
    assert_archi_invariants(&e, "loop");
    assert_undo_redo(&mut e, MODEL.as_bytes());
}

#[test]
fn reconnecting_is_refused_where_archi_refuses_it() {
    let mut e = editor(MODEL.as_bytes());
    for (id, end, to, why) in [
        ("c-ra", End::Target, "d-r1", "already ends there"),
        ("c-ra", End::Source, "d-a1", "already starts there"),
        (
            "c-ra",
            End::Target,
            "d-note",
            "Notes take plain connections",
        ),
        ("c-ra", End::Target, "d2-r1", "not in this view"),
        ("c-ra", End::Target, "d-o", "does not allow Assignment"),
        ("c-ra", End::Target, "c-ra", "cannot end on itself"),
        // c-rs ends on c-ra: c-ra cannot end on it.
        ("c-ra", End::Target, "c-rs", "ends on it"),
        // c-rs2 starts on c-ra.
        ("c-ra", End::Source, "c-rs2", "ends on it"),
        ("c-rs", End::Source, "c-rb", "cannot join two relationships"),
        (
            "c-plain",
            End::Source,
            "d-a1",
            "joins a note, group or view reference",
        ),
        ("d-a1", End::Source, "d-a2", "not a connection"),
    ] {
        let err = refusal(&mut e, id, end, to);
        assert!(err.contains(why), "{id} {end:?} -> {to}: {err}");
    }
}

#[test]
fn options_are_what_the_command_accepts() {
    let e = editor(MODEL.as_bytes());
    let m = e.model();
    let options = m.reconnect_options("c-ra", End::Target).unwrap();
    assert_eq!(options, ["d-r2"]);
    let options = m.reconnect_options("c-rs", End::Target).unwrap();
    // Order may be associated with any element and with Bob's assignment, but not with the
    // association that starts on Ann's (one of its own ends' relationships).
    assert!(options.contains(&"c-rb".to_string()) && options.contains(&"d-a1".to_string()));
    assert!(!options.contains(&"c-ra".to_string()) && !options.contains(&"c-rs2".to_string()));
    for (connection, end) in [
        ("c-ra", End::Source),
        ("c-ra", End::Target),
        ("c-rs", End::Source),
        ("c-rs", End::Target),
        ("c-plain", End::Source),
        ("c-plain", End::Target),
    ] {
        let options = m.reconnect_options(connection, end).unwrap();
        let v1 = m.by_id("v1").unwrap();
        for part in m
            .objects
            .iter()
            .filter(|o| o.view == v1)
            .map(|o| o.node)
            .chain(
                m.connections
                    .iter()
                    .filter(|c| c.view == v1)
                    .map(|c| c.node),
            )
        {
            let id = m.id(part).unwrap().into_owned();
            let mut e = editor(MODEL.as_bytes());
            let ok = e.execute(&reconnect(connection, end, &id), 0.0).is_ok();
            assert_eq!(ok, options.contains(&id), "{connection} {end:?} -> {id}");
        }
    }
    assert!(m.reconnect_options("d-a1", End::Source).is_none());
}
