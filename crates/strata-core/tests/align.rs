//! Alignment tools (`Command::Align`), ported from GEF's `AlignmentAction` and
//! `MatchSizeAction` and Archi's `DefaultEditPartSizeAction`: exact bytes, one undo step, and
//! the cases where a tool does nothing.

mod common;

use common::*;
use strata_core::Command;
use strata_core::commands::Alignment::{self, *};

const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const CASES: &[u8] = include_bytes!("../../../fixtures/viewer-cases.archimate");

fn align(ids: &[&str], alignment: Alignment) -> Command {
    Command::Align {
        ids: ids.iter().map(|s| s.to_string()).collect(),
        alignment,
    }
}

/// Runs one tool on Archisurance and returns the changed lines, checking the undo label,
/// undo and redo, and the invariants.
fn on_archisurance(ids: &[&str], alignment: Alignment) -> (Vec<String>, Vec<String>) {
    let mut e = editor(ARCHISURANCE);
    run(&mut e, align(ids, alignment));
    let lines = changed(std::str::from_utf8(ARCHISURANCE).unwrap(), &text(&e));
    assert_archi_invariants(&e, "align");
    assert_undo_redo(&mut e, ARCHISURANCE);
    // One undo step.
    e.undo();
    assert!(e.save() == ARCHISURANCE && e.history().undo.is_none());
    lines
}

fn lines(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| format!("{s}\n")).collect()
}

// Actor Cooperation view (4165): 4196 at 850,74 120×60; 4194 at 700,204 120×60; 4195 at
// 850,204 139×60; 4193 at 200,224 20×21.

#[test]
fn align_left_lines_up_with_the_primary_selection() {
    let (removed, added) = on_archisurance(&["4196", "4195", "4194"], Left);
    assert_eq!(
        removed,
        lines(&[
            r#"        <bounds x="850" y="74" width="120" height="60"/>"#,
            r#"      </child>"#,
            r#"      <child xsi:type="archimate:DiagramObject" id="4194" archimateElement="1546">"#,
            r#"        <bounds x="700" y="204" width="120" height="60"/>"#,
            r#"        <sourceConnection xsi:type="archimate:Connection" id="b2305fb4" source="4194" target="4186" archimateRelationship="81b9d07c"/>"#,
            r#"        <sourceConnection xsi:type="archimate:Connection" id="4a9bb550" source="4194" target="4195" archimateRelationship="2891eb9f"/>"#,
            r#"      </child>"#,
            r#"      <child xsi:type="archimate:DiagramObject" id="4195" targetConnections="4219 4a9bb550" archimateElement="528">"#,
            r#"        <bounds x="850" y="204" width="139" height="60"/>"#,
        ])
    );
    assert_eq!(
        added[0],
        "        <bounds x=\"700\" y=\"74\" width=\"120\" height=\"60\"/>\n"
    );
    assert_eq!(added[1..added.len() - 1], removed[1..removed.len() - 1]);
    assert_eq!(
        added.last().unwrap(),
        "        <bounds x=\"700\" y=\"204\" width=\"139\" height=\"60\"/>\n"
    );
}

#[test]
fn centre_middle_and_the_other_edges() {
    let x = |a: &[String]| a[0].clone();
    // Centred on 4195 (139 wide): 850 + (139 - 120) / 2, rounded down.
    let (_, added) = on_archisurance(&["4196", "4195"], Center);
    assert_eq!(
        x(&added),
        "        <bounds x=\"859\" y=\"74\" width=\"120\" height=\"60\"/>\n"
    );
    // Right edges on 4196's (970).
    let (_, added) = on_archisurance(&["4195", "4196"], Right);
    assert_eq!(
        added.last().unwrap(),
        "        <bounds x=\"831\" y=\"204\" width=\"139\" height=\"60\"/>\n"
    );
    // Middled on 4193 (21 high): 224 + (21 - 60) / 2, rounded down to 204.
    let (_, added) = on_archisurance(&["4196", "4193"], Middle);
    assert_eq!(
        x(&added),
        "        <bounds x=\"850\" y=\"204\" width=\"120\" height=\"60\"/>\n"
    );
    // Top and bottom on 4193.
    let (_, added) = on_archisurance(&["4196", "4193"], Top);
    assert_eq!(
        x(&added),
        "        <bounds x=\"850\" y=\"224\" width=\"120\" height=\"60\"/>\n"
    );
    let (_, added) = on_archisurance(&["4196", "4193"], Bottom);
    assert_eq!(
        x(&added),
        "        <bounds x=\"850\" y=\"185\" width=\"120\" height=\"60\"/>\n"
    );
}

#[test]
fn match_width_height_and_size_take_the_primary_size() {
    let (_, added) = on_archisurance(&["4196", "4195"], MatchWidth);
    assert_eq!(
        added[0],
        "        <bounds x=\"850\" y=\"74\" width=\"139\" height=\"60\"/>\n"
    );
    let (_, added) = on_archisurance(&["4196", "4193"], MatchHeight);
    assert_eq!(
        added[0],
        "        <bounds x=\"850\" y=\"74\" width=\"120\" height=\"21\"/>\n"
    );
    let (removed, added) = on_archisurance(&["4196", "4194", "4193"], MatchSize);
    assert_eq!(removed.len(), added.len());
    assert_eq!(
        added[0],
        "        <bounds x=\"850\" y=\"74\" width=\"20\" height=\"21\"/>\n"
    );
    assert_eq!(
        added[3],
        "        <bounds x=\"700\" y=\"204\" width=\"20\" height=\"21\"/>\n"
    );
}

#[test]
fn default_size_is_the_figure_size_or_what_holds_the_children() {
    let (_, added) = on_archisurance(&["4196"], DefaultSize);
    assert_eq!(
        added,
        lines(&[r#"        <bounds x="850" y="74" width="120" height="55"/>"#])
    );
    // Business Function View: 3733 holds six objects; the furthest end at 343 × 320.
    let (_, added) = on_archisurance(&["3733"], DefaultSize);
    assert_eq!(
        added,
        lines(&[r#"        <bounds x="200" y="120" width="353" height="330"/>"#])
    );

    // A Function drawn as its alternate figure is square.
    let mut e = editor(ARCHISURANCE);
    run(
        &mut e,
        Command::SetFigure {
            ids: vec!["3735".into()],
            figure: 1,
        },
    );
    let before = text(&e);
    run(&mut e, align(&["3735"], DefaultSize));
    let (_, added) = changed(&before, &text(&e));
    assert_eq!(
        added,
        lines(&[r#"          <bounds x="15" y="260" width="55" height="55"/>"#])
    );

    // At Archi's -1 default size the size is written, as Archi writes it.
    let mut e = editor(CASES);
    run(&mut e, align(&["d-group"], DefaultSize));
    let (removed, added) = changed(std::str::from_utf8(CASES).unwrap(), &text(&e));
    assert_eq!(
        removed,
        lines(&[r#"        <bounds x="24" y="300" width="-1" height="-1"/>"#])
    );
    let view = e.model().view("v-cases").unwrap();
    let group = view.nodes.iter().find(|n| n.id == "d-group").unwrap();
    assert_eq!(
        added,
        vec![format!(
            "        <bounds x=\"24\" y=\"300\" width=\"{}\" height=\"{}\"/>\n",
            group.absolute.width, group.absolute.height
        )]
    );
    assert!(!group.default_size);
    // Once written, the object is at its default size: nothing more to do.
    let saved = e.save();
    run(&mut e, align(&["d-group"], DefaultSize));
    assert!(e.save() == saved);
    e.undo();
    assert!(e.save() == CASES);
}

#[test]
fn tools_that_do_not_apply_change_nothing() {
    let mut e = editor(ARCHISURANCE);
    for c in [
        // One object: nothing to align with.
        align(&["4196"], Left),
        align(&["4196"], MatchSize),
        // Different containers (3735 is inside 3733).
        align(&["3735", "3732"], Top),
        // The primary inside another selected object, which carries it.
        align(&["3733", "3735"], Left),
        align(&["3735", "3733"], Left),
        // Already aligned, or already the size.
        align(&["4195", "4196"], Left),
        align(&["4196", "4194"], MatchSize),
        align(&["4195"], Center),
    ] {
        run(&mut e, c);
    }
    assert!(e.save() == ARCHISURANCE);
    assert!(!e.history().dirty);
    // Objects inside the same container align.
    run(&mut e, align(&["3735", "3737"], Left));
    let (_, added) = changed(std::str::from_utf8(ARCHISURANCE).unwrap(), &text(&e));
    assert_eq!(
        added,
        lines(&[r#"          <bounds x="20" y="260" width="150" height="60"/>"#])
    );
}

#[test]
fn refused_alignments_change_nothing() {
    let mut e = editor(ARCHISURANCE);
    for c in [
        align(&["nope", "4196"], Left),
        align(&["507", "4196"], Left),
        // Objects of two views.
        align(&["4196", "3735"], Left),
    ] {
        assert!(e.execute(&c, 0.0).is_err(), "{c:?}");
    }
    assert!(e.save() == ARCHISURANCE);
}

#[test]
fn the_undo_label_names_the_tool() {
    let mut e = editor(ARCHISURANCE);
    run(&mut e, align(&["4196", "4194"], Middle));
    assert_eq!(e.history().undo.as_deref(), Some("Align middle"));
}
