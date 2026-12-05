//! Commands, undo and redo: locality (a change touches only its lines), EMF's canonical form
//! for new attributes and elements, the delete cascade's integrity, the incremental index, and
//! do/undo identity over random command sequences.

mod common;

use common::*;

use strata_core::commands::StyleEdit;
use strata_core::geometry::Point;
use strata_core::model::RefKind;
use strata_core::{Command, Editor, Model};

const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const CASES: &[u8] = include_bytes!("../../../fixtures/viewer-cases.archimate");
const CRLF: &[u8] = include_bytes!("../../../fixtures/archi/compatibility_test1.archimate");

#[test]
fn renaming_the_model_reports_the_model_changed() {
    let mut e = editor(CASES);
    let out = run(
        &mut e,
        Command::Rename {
            id: "m1".into(),
            name: "Claims".into(),
        },
    );
    assert!(text(&e).contains("name=\"Claims\" id=\"m1\""));
    assert_eq!(out.delta.upserted, ["m1"]);
    assert!(out.delta.removed.is_empty());
    assert_undo_redo(&mut e, CASES);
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
fn choosing_a_figure_changes_only_the_type_attribute() {
    let mut e = editor(ARCHISURANCE);
    let before = text(&e);
    // 3786 is drawn as its alternate figure: back to the box, EMF's default, removes `type`.
    let out = run(
        &mut e,
        Command::SetFigure {
            ids: vec!["3786".into()],
            figure: 0,
        },
    );
    let (old, new) = changed(&before, &text(&e));
    assert_eq!(
        old,
        [
            r##"      <child xsi:type="archimate:DiagramObject" id="3786" targetConnections="3816 3800 e43d33f7" fillColor="#0080ff" archimateElement="674" type="1">
"##
        ]
    );
    assert_eq!(
        new,
        [
            r##"      <child xsi:type="archimate:DiagramObject" id="3786" targetConnections="3816 3800 e43d33f7" fillColor="#0080ff" archimateElement="674">
"##
        ]
    );
    assert_eq!(out.delta.upserted, ["3786"]);
    assert_eq!(out.delta.views.len(), 1);
    assert!(!out.delta.tree);
    // And to the alternate figure: `type` goes last, where EMF writes it.
    run(
        &mut e,
        Command::SetFigure {
            ids: vec!["4071".into(), "3786".into()],
            figure: 1,
        },
    );
    let (_, new) = changed(&before, &text(&e));
    assert_eq!(
        new,
        [
            r##"        <child xsi:type="archimate:DiagramObject" id="4071" fillColor="#ff8080" archimateElement="1337" type="1">
"##
        ]
    );
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Change the figure of 2 elements")
    );
    assert_index_current(&e);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

/// The lines that differ between two texts of the same number of lines, as they are after.
fn edited_lines(before: &str, after: &str) -> Vec<String> {
    let (a, b): (Vec<_>, Vec<_>) = (before.lines().collect(), after.lines().collect());
    assert_eq!(a.len(), b.len(), "lines were added or removed");
    a.iter()
        .zip(&b)
        .filter(|(x, y)| x != y)
        .map(|(_, y)| y.to_string())
        .collect()
}

fn style(ids: &[&str], edit: StyleEdit) -> Command {
    Command::SetStyle {
        ids: ids.iter().map(|s| s.to_string()).collect(),
        style: edit,
    }
}

#[test]
fn a_style_edit_changes_only_its_attribute_in_schema_order() {
    let mut e = editor(CASES);
    let before = text(&e);
    let out = run(
        &mut e,
        style(&["d-app"], StyleEdit::FillColor(Some("#FF8000".into()))),
    );
    let (old, new) = changed(&before, &text(&e));
    assert_eq!(
        old,
        [
            "      <child xsi:type=\"archimate:DiagramObject\" id=\"d-app\" targetConnections=\"c-flow2\" archimateElement=\"app\">\n"
        ]
    );
    assert_eq!(
        new,
        [
            "      <child xsi:type=\"archimate:DiagramObject\" id=\"d-app\" targetConnections=\"c-flow2\" fillColor=\"#ff8000\" archimateElement=\"app\">\n"
        ],
        "lower case, between targetConnections and archimateElement as EMF writes it"
    );
    assert_eq!(out.delta.upserted, ["d-app"]);
    assert_eq!(out.delta.focus.as_deref(), Some("v-cases"));
    assert!(!out.delta.tree);
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Change the fill colour of “Claims system”")
    );
    // Font, font colour, line width and alignment land in the same tag, in schema order.
    for edit in [
        StyleEdit::Font(Some("1|Arial|9.0|1|".into())),
        StyleEdit::FontColor(Some("#000080".into())),
        StyleEdit::LineWidth(Some(2)),
        StyleEdit::TextAlignment(Some(4)),
        StyleEdit::TextPosition(Some(2)),
        StyleEdit::Alpha(Some(128)),
    ] {
        run(&mut e, style(&["d-app"], edit));
    }
    let (_, new) = changed(&before, &text(&e));
    assert_eq!(
        new,
        [
            "      <child xsi:type=\"archimate:DiagramObject\" id=\"d-app\" targetConnections=\"c-flow2\" font=\"1|Arial|9.0|1|\" fontColor=\"#000080\" lineWidth=\"2\" textAlignment=\"4\" fillColor=\"#ff8000\" alpha=\"128\" textPosition=\"2\" archimateElement=\"app\">\n"
        ]
    );
    assert_undo_redo(&mut e, CASES);
    assert_archi_invariants_with(&e, "styles", CASES_DANGLING);
}

#[test]
fn default_removes_the_attribute() {
    let mut e = editor(CASES);
    // d-service has fillColor and fontColor; Default takes them out, leaving the rest.
    run(&mut e, style(&["d-service"], StyleEdit::FillColor(None)));
    run(&mut e, style(&["d-service"], StyleEdit::FontColor(None)));
    assert!(text(&e).contains(
        "<child xsi:type=\"archimate:DiagramObject\" id=\"d-service\" targetConnections=\"c-realize\" archimateElement=\"service\">"
    ));
    // A value equal to EMF's default is removed too, and setting it where it is absent
    // changes nothing.
    let mut e = editor(CASES);
    for edit in [
        StyleEdit::Alpha(Some(255)),
        StyleEdit::LineWidth(Some(1)),
        StyleEdit::TextAlignment(Some(2)),
        StyleEdit::TextPosition(Some(0)),
        StyleEdit::Gradient(Some(-1)),
        StyleEdit::LineAlpha(Some(255)),
        StyleEdit::DeriveLineColor(Some(true)),
    ] {
        run(&mut e, style(&["d-app"], edit));
    }
    assert!(e.save() == CASES);
    // d-object's hand-written textAlignment="1" goes back to the default: only it is removed.
    run(
        &mut e,
        style(&["d-object"], StyleEdit::TextAlignment(Some(2))),
    );
    assert!(text(&e).contains(
        "<child xsi:type=\"archimate:DiagramObject\" id=\"d-object\" archimateElement=\"object\" targetConnections=\"c-read c-write\">"
    ));
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn features_are_feature_elements_removed_at_their_default() {
    let mut e = editor(CASES);
    let before = text(&e);
    run(&mut e, style(&["d-app"], StyleEdit::Gradient(Some(0))));
    run(&mut e, style(&["d-app"], StyleEdit::LineAlpha(Some(100))));
    run(
        &mut e,
        style(&["d-app"], StyleEdit::DeriveLineColor(Some(false))),
    );
    let (old, new) = changed(&before, &text(&e));
    assert!(old.is_empty());
    assert_eq!(
        new,
        [
            "        <feature name=\"gradient\" value=\"0\"/>\n",
            "        <feature name=\"lineAlpha\" value=\"100\"/>\n",
            "        <feature name=\"deriveElementLineColor\" value=\"false\"/>\n",
        ],
        "after bounds, before sourceConnection, appended as FeaturesEList does"
    );
    let view = e.model().view("v-cases").unwrap();
    let s = &view.nodes.iter().find(|n| n.id == "d-app").unwrap().style;
    assert_eq!(
        (s.gradient, s.line_alpha, s.derive_line_color),
        (Some(0), Some(100), Some(false))
    );
    // A new value changes `value` in place; the default removes the element and its line.
    run(&mut e, style(&["d-app"], StyleEdit::Gradient(Some(3))));
    assert!(text(&e).contains("<feature name=\"gradient\" value=\"3\"/>"));
    run(&mut e, style(&["d-app"], StyleEdit::LineAlpha(None)));
    run(&mut e, style(&["d-app"], StyleEdit::Gradient(Some(-1))));
    run(
        &mut e,
        style(&["d-app"], StyleEdit::DeriveLineColor(Some(true))),
    );
    assert!(e.save() == CASES);
    assert_undo_redo(&mut e, CASES);
    assert_archi_invariants_with(&e, "features", CASES_DANGLING);
}

#[test]
fn a_connection_label_is_in_the_middle_by_default() {
    // DiagramModelConnection.TEXT_POSITION_EDEFAULT is the middle (1), not the ecore's 0.
    let mut e = editor(CASES);
    let before = text(&e);
    run(
        &mut e,
        style(&["c-realize"], StyleEdit::TextPosition(Some(0))),
    );
    let (_, new) = changed(&before, &text(&e));
    assert_eq!(
        new,
        [
            "          <sourceConnection xsi:type=\"archimate:Connection\" id=\"c-realize\" textPosition=\"0\" source=\"d-process\" target=\"d-service\" archimateRelationship=\"r-realize\"/>\n"
        ]
    );
    run(
        &mut e,
        style(&["c-realize"], StyleEdit::TextPosition(Some(1))),
    );
    assert!(e.save() == CASES, "the middle is the default: removed");
    run(
        &mut e,
        style(
            &["c-realize", "c-serve"],
            StyleEdit::LineColor(Some("#c00000".into())),
        ),
    );
    run(&mut e, style(&["c-realize"], StyleEdit::LineWidth(Some(3))));
    assert_eq!(
        edited_lines(&before, &text(&e)),
        [
            "          <sourceConnection xsi:type=\"archimate:Connection\" id=\"c-realize\" lineWidth=\"3\" lineColor=\"#c00000\" source=\"d-process\" target=\"d-service\" archimateRelationship=\"r-realize\"/>",
            "        <sourceConnection xsi:type=\"archimate:Connection\" id=\"c-serve\" lineColor=\"#c00000\" source=\"d-service\" target=\"d-role\" archimateRelationship=\"r-serve\"/>",
        ]
    );
    assert_undo_redo(&mut e, CASES);
    assert_archi_invariants_with(&e, "connection styles", CASES_DANGLING);
}

#[test]
fn a_style_edit_of_several_is_one_undo_entry() {
    let mut e = editor(ARCHISURANCE);
    let before = text(&e);
    run(
        &mut e,
        style(
            &["3786", "4071"],
            StyleEdit::FillColor(Some("#ffffff".into())),
        ),
    );
    let lines = edited_lines(&before, &text(&e));
    assert_eq!(lines.len(), 2);
    assert!(lines.iter().all(|l| l.contains("fillColor=\"#ffffff\"")));
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Change the fill colour of 2 objects")
    );
    e.undo();
    assert!(e.save() == ARCHISURANCE, "one undo restores both");
}

#[test]
fn style_edits_are_refused_where_archi_offers_none() {
    let mut e = editor(CASES);
    for c in [
        // A junction has fill and line only; a connection no fill; nothing else at all.
        style(&["d-and"], StyleEdit::Font(Some("1|Arial|9.0|0|".into()))),
        style(&["d-app", "d-and"], StyleEdit::Gradient(Some(0))),
        style(&["c-realize"], StyleEdit::FillColor(Some("#ffffff".into()))),
        style(&["c-realize"], StyleEdit::Gradient(Some(1))),
        style(&["v-cases"], StyleEdit::FillColor(Some("#ffffff".into()))),
        style(&["s1"], StyleEdit::FillColor(Some("#ffffff".into()))),
        style(&["app"], StyleEdit::FillColor(Some("#ffffff".into()))),
        style(&[], StyleEdit::FillColor(None)),
        // Values Archi cannot hold.
        style(&["d-app"], StyleEdit::FillColor(Some("red".into()))),
        style(&["d-app"], StyleEdit::FillColor(Some("#12345".into()))),
        style(&["d-app"], StyleEdit::Alpha(Some(256))),
        style(&["d-app"], StyleEdit::LineWidth(Some(4))),
        style(&["d-app"], StyleEdit::TextAlignment(Some(3))),
        style(&["d-app"], StyleEdit::TextPosition(Some(3))),
        style(&["d-app"], StyleEdit::Gradient(Some(4))),
        style(&["d-app"], StyleEdit::Font(Some("Arial 9".into()))),
        style(&["d-app"], StyleEdit::Font(Some("1||9.0|0|".into()))),
    ] {
        assert!(e.execute(&c, 0.0).is_err(), "{c:?}");
    }
    assert!(e.save() == CASES);
    // What a junction does take.
    run(
        &mut e,
        style(&["d-and"], StyleEdit::FillColor(Some("#202020".into()))),
    );
    run(&mut e, style(&["d-and"], StyleEdit::LineAlpha(Some(10))));
}

#[test]
fn a_style_edit_arrives_as_json() {
    let c: Command = serde_json::from_str(
        r##"{"type":"setStyle","ids":["d-app"],"style":{"key":"fillColor","value":"#ff0000"}}"##,
    )
    .unwrap();
    assert_eq!(
        c,
        style(&["d-app"], StyleEdit::FillColor(Some("#ff0000".into())))
    );
    let c: Command = serde_json::from_str(
        r#"{"type":"setStyle","ids":["d-app"],"style":{"key":"deriveLineColor","value":null}}"#,
    )
    .unwrap();
    assert_eq!(c, style(&["d-app"], StyleEdit::DeriveLineColor(None)));
}

#[test]
fn only_elements_other_than_junctions_have_another_figure() {
    let mut e = editor(CASES);
    for (id, figure) in [("d-and", 1), ("d-note", 1), ("c-note", 1), ("d-service", 2)] {
        let c = Command::SetFigure {
            ids: vec!["d-service".into(), id.into()],
            figure,
        };
        assert!(e.execute(&c, 0.0).is_err(), "{c:?}");
    }
    assert!(e.save() == CASES);
}

#[test]
fn an_alternate_figure_moves_the_anchor_onto_its_outline() {
    let mut e = editor(CASES);
    let end = |e: &Editor| {
        let v = e.model().view("v-cases").unwrap();
        let c = v.connections.iter().find(|c| c.id == "c-realize").unwrap();
        *c.points.last().unwrap()
    };
    let boxed = end(&e);
    run(
        &mut e,
        Command::SetFigure {
            ids: vec!["d-service".into()],
            figure: 1,
        },
    );
    // A Service's alternate figure is a pill: the line meets its rounded end, not the corner.
    // From the left at y 345: on the box's 20 × 20 corner at x 520, on the 55 × 55 pill end
    // (centre x 547.5) at 547 - trunc(cos(asin(-17.5 / 27.5)) * 27.5) = 526.
    assert_eq!(boxed, Point::new(520.0, 345.0));
    assert_eq!(end(&e), Point::new(526.0, 345.0));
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
fn a_model_property_is_set_by_key_in_one_line() {
    let mut e = editor(CASES);
    let set = |e: &mut Editor, key: &str, value: &str| {
        run(
            e,
            Command::SetPropertyValue {
                id: "m1".into(),
                key: key.into(),
                value: value.into(),
            },
        );
    };
    let before = text(&e);
    set(&mut e, "Status", "Draft");
    let (old, new) = changed(&before, &text(&e));
    assert_eq!(old.len(), 0);
    assert_eq!(new, ["  <property key=\"Status\" value=\"Draft\"/>\n"]);
    assert!(
        text(&e).ends_with("  <property key=\"Status\" value=\"Draft\"/>\n</archimate:model>\n")
    );

    let before = text(&e);
    set(&mut e, "Status", "In review");
    let (old, new) = changed(&before, &text(&e));
    assert_eq!((old.len(), new.len()), (1, 1));
    assert!(new[0].contains("value=\"In review\""));
    assert_eq!(e.model().summary().properties.len(), 1);

    set(&mut e, "Status", "");
    assert_eq!(text(&e), String::from_utf8(CASES.to_vec()).unwrap());
    assert_undo_redo(&mut e, CASES);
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
            cut: false,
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
            cut: false,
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
            cut: false,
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
            let command = match rand(20) {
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
                    cut: false,
                    ids: vec![id(pick(&conns, rand(conns.len())))],
                },
                6 => Command::RemoveFromView {
                    cut: false,
                    ids: vec![id(pick(&objects, rand(objects.len())))],
                },
                7 => Command::DeleteFromModel {
                    ids: vec![id(pick(&concepts, rand(concepts.len())))],
                },
                8 => {
                    let with: Vec<_> = m
                        .objects
                        .iter()
                        .filter(|o| {
                            o.target
                                .and_then(|t| m.element(t))
                                .is_some_and(|e| e.ty.alternate_figure)
                        })
                        .map(|o| o.node)
                        .collect();
                    Command::SetFigure {
                        ids: vec![id(pick(&with, rand(with.len())))],
                        figure: rand(2) as i32,
                    }
                }
                9 => {
                    let c = pick(&conns, rand(conns.len()));
                    let n = m.bendpoints(c).len();
                    Command::CreateBendpoint {
                        id: id(c),
                        index: rand(n + 1),
                        x: rand(900) as i32,
                        y: rand(600) as i32,
                    }
                }
                10 => {
                    let with: Vec<_> = conns
                        .iter()
                        .copied()
                        .filter(|&c| !m.bendpoints(c).is_empty())
                        .collect();
                    if with.is_empty() {
                        continue;
                    }
                    let c = pick(&with, rand(with.len()));
                    let n = m.bendpoints(c).len();
                    match rand(3) {
                        0 => Command::MoveBendpoint {
                            id: id(c),
                            index: rand(n),
                            x: rand(900) as i32,
                            y: rand(600) as i32,
                        },
                        1 => Command::DeleteBendpoint {
                            id: id(c),
                            index: rand(n),
                        },
                        _ => Command::DeleteBendpoints { ids: vec![id(c)] },
                    }
                }
                11 => {
                    // Move an object into a container of its view (or out to the view), with
                    // the first nested relationship offered, if any.
                    let o = pick(&objects, rand(objects.len()));
                    let view = m.object(o).unwrap().view;
                    let holders: Vec<_> = m
                        .objects
                        .iter()
                        .filter(|c| {
                            c.view == view
                                && c.node != o
                                && !m.doc().ancestors(c.node).any(|a| a == o)
                                && m.holds_others(c.node)
                        })
                        .map(|c| c.node)
                        .collect();
                    let parent = (!holders.is_empty() && rand(4) != 0)
                        .then(|| pick(&holders, rand(holders.len())));
                    let relationships = parent
                        .and_then(|p| m.nested_types(p, o).first().copied())
                        .map(|t| strata_core::commands::NestedRelationship {
                            child: id(o),
                            relationship_type: t.name.into(),
                        });
                    Command::Reparent {
                        view: id(view),
                        parent: parent.map(id),
                        items: vec![strata_core::commands::Placement {
                            id: id(o),
                            x: rand(300) as i32,
                            y: rand(200) as i32,
                        }],
                        relationships: relationships.into_iter().collect(),
                    }
                }
                12 => {
                    // Move one end of a connection to something it may end on.
                    let c = pick(&conns, rand(conns.len()));
                    let end = if rand(2) == 0 {
                        strata_core::commands::End::Source
                    } else {
                        strata_core::commands::End::Target
                    };
                    let options = m.reconnect_options(&id(c), end).unwrap();
                    if options.is_empty() {
                        continue;
                    }
                    Command::Reconnect {
                        id: id(c),
                        end,
                        to: options[rand(options.len())].clone(),
                    }
                }
                13 => {
                    // One appearance setting of objects or of connections, or its default.
                    let objects: Vec<_> = m
                        .objects
                        .iter()
                        .filter(|o| {
                            m.type_name(o.node) != Some("DiagramModelImage")
                                && !o
                                    .target
                                    .and_then(|t| m.element(t))
                                    .is_some_and(|e| e.ty.name == "Junction")
                        })
                        .map(|o| o.node)
                        .collect();
                    let default = rand(3) == 0;
                    let n = rand(4) as i32;
                    if rand(2) == 0 {
                        let a = pick(&objects, rand(objects.len()));
                        let b = pick(&objects, rand(objects.len()));
                        let colour = (!default).then(|| format!("#{:06x}", rand(0xffffff)));
                        let edit = match rand(7) {
                            0 => StyleEdit::FillColor(colour),
                            1 => StyleEdit::Alpha((!default).then_some(n * 80)),
                            2 => StyleEdit::LineAlpha((!default).then_some(n * 80)),
                            3 => StyleEdit::Gradient((!default).then_some(n - 1)),
                            4 => StyleEdit::DeriveLineColor((!default).then_some(n % 2 == 0)),
                            5 => StyleEdit::TextPosition((!default).then_some(n % 3)),
                            _ => StyleEdit::Font(
                                (!default).then(|| format!("1|Arial|{}.0|{}|", 8 + n, n)),
                            ),
                        };
                        Command::SetStyle {
                            ids: if a == b {
                                vec![id(a)]
                            } else {
                                vec![id(a), id(b)]
                            },
                            style: edit,
                        }
                    } else {
                        let c = pick(&conns, rand(conns.len()));
                        let edit = match rand(3) {
                            0 => StyleEdit::LineColor(
                                (!default).then(|| format!("#{:06x}", rand(0xffffff))),
                            ),
                            1 => StyleEdit::LineWidth((!default).then_some(1 + n % 3)),
                            _ => StyleEdit::TextPosition((!default).then_some(n % 3)),
                        };
                        Command::SetStyle {
                            ids: vec![id(c)],
                            style: edit,
                        }
                    }
                }
                14 => {
                    // Set (or remove) a view's viewpoint.
                    let views: Vec<_> = m
                        .views
                        .iter()
                        .filter(|v| {
                            m.view_kind(v.node) == Some(strata_core::model::ViewKind::Archimate)
                        })
                        .map(|v| v.node)
                        .collect();
                    let vps = &strata_core::viewpoints::VIEWPOINTS;
                    let r = rand(vps.len() + 1);
                    Command::SetViewpoint {
                        view: id(pick(&views, rand(views.len()))),
                        viewpoint: vps.get(r).map_or("", |v| v.id).to_string(),
                    }
                }
                15 => {
                    // Copy some objects of a view and paste them into a view.
                    let o = pick(&objects, rand(objects.len()));
                    let view = m.object(o).unwrap().view;
                    let mut ids = vec![id(o)];
                    for c in m.objects.iter().filter(|c| c.view == view) {
                        if rand(3) == 0 {
                            ids.push(id(c.node));
                        }
                    }
                    let Some(snapshot) = m.copy_snapshot(&ids) else {
                        continue;
                    };
                    let views: Vec<_> = m
                        .views
                        .iter()
                        .filter(|v| v.kind == strata_core::model::ViewKind::Archimate)
                        .map(|v| v.node)
                        .collect();
                    Command::Paste {
                        view: id(pick(&views, rand(views.len()))),
                        snapshot,
                        offset: strata_core::commands::Point {
                            x: rand(500) as i32 - 100,
                            y: rand(500) as i32 - 100,
                        },
                    }
                }
                16 => {
                    // Duplicate an element or a view.
                    let elements: Vec<_> = m.elements.iter().map(|x| x.node).collect();
                    let views: Vec<_> = m.views.iter().map(|v| v.node).collect();
                    let n = if rand(2) == 0 {
                        pick(&elements, rand(elements.len()))
                    } else {
                        pick(&views, rand(views.len()))
                    };
                    Command::Duplicate { ids: vec![id(n)] }
                }
                17 => {
                    // An alignment tool on objects of one view, the last as primary.
                    let o = pick(&objects, rand(objects.len()));
                    let view = m.object(o).unwrap().view;
                    let same: Vec<_> = m
                        .objects
                        .iter()
                        .filter(|c| c.view == view)
                        .map(|c| c.node)
                        .collect();
                    let mut ids: Vec<String> = (0..1 + rand(3))
                        .map(|_| id(pick(&same, rand(same.len()))))
                        .collect();
                    ids.dedup();
                    use strata_core::commands::Alignment::*;
                    let alignment = [
                        Left,
                        Center,
                        Right,
                        Top,
                        Middle,
                        Bottom,
                        MatchWidth,
                        MatchHeight,
                        MatchSize,
                        DefaultSize,
                    ][rand(10)];
                    Command::Align { ids, alignment }
                }
                18 => {
                    // Replace a letter in the names of the model or of a view.
                    let views: Vec<_> = m.views.iter().map(|v| v.node).collect();
                    let letters = ["a", "e", "o", "s", "Claim"];
                    Command::Replace {
                        query: strata_core::find::FindQuery {
                            text: letters[rand(letters.len())].into(),
                            case_sensitive: rand(2) == 0,
                            whole_word: rand(4) == 0,
                            view: (rand(2) == 0).then(|| id(pick(&views, rand(views.len())))),
                            relations: rand(2) == 0,
                            folders: rand(2) == 0,
                        },
                        with: ["x", "", "é\n", "a&<b"][rand(4)].into(),
                        ids: None,
                    }
                }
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
        assert_indented(&e);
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
        let live = e.model().routes(view, &overrides, &[]);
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

fn route_of(e: &Editor, view: &str, connection: &str) -> Vec<Point> {
    let v = e.model().view(view).unwrap();
    v.connections
        .iter()
        .find(|c| c.id == connection)
        .unwrap()
        .points
        .clone()
}

#[test]
fn a_new_bendpoint_is_one_line_and_the_route_passes_through_it() {
    let mut e = editor(CASES);
    let before = text(&e);
    // c-directed is self-closing: it opens to hold the bendpoint.
    let out = run(
        &mut e,
        Command::CreateBendpoint {
            id: "c-directed".into(),
            index: 0,
            x: 500,
            y: 30,
        },
    );
    let (old, new) = changed(&before, &text(&e));
    assert_eq!(old.len(), 1);
    assert!(old[0].contains(r#"id="c-directed""#) && old[0].ends_with("/>\n"));
    assert_eq!(new.len(), 3, "{new:?}");
    assert!(new[1].trim_start().starts_with("<bendpoint startX="));
    assert!(new[2].trim() == "</sourceConnection>");
    assert_eq!(
        route_of(&e, "v-cases", "c-directed")[1],
        Point::new(500.0, 30.0)
    );
    assert_eq!(out.delta.upserted, ["c-directed"]);
    assert!(!out.delta.tree);
    assert_eq!(out.delta.focus.as_deref(), Some("v-cases"));
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Add a bendpoint to Association relationship")
    );
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn bendpoints_are_added_moved_and_removed_by_index() {
    let mut e = editor(ARCHISURANCE);
    // 3757 has one bendpoint. Add one before it, nearer the source.
    let first = route_of(&e, "3722", "3757")[1];
    run(
        &mut e,
        Command::CreateBendpoint {
            id: "3757".into(),
            index: 0,
            x: 540,
            y: 300,
        },
    );
    let route = route_of(&e, "3722", "3757");
    assert_eq!(route.len(), 4);
    assert_eq!(route[1], Point::new(540.0, 300.0));
    assert_eq!(route[2], first, "the old bendpoint stays where it was");
    let text_with_two = text(&e);
    // Move the second: only its line changes.
    run(
        &mut e,
        Command::MoveBendpoint {
            id: "3757".into(),
            index: 1,
            x: 480,
            y: 420,
        },
    );
    let (old, new) = changed(&text_with_two, &text(&e));
    assert_eq!((old.len(), new.len()), (1, 1));
    assert!(old[0].contains(r#"startX="-107""#) && new[0].contains("<bendpoint "));
    assert_eq!(route_of(&e, "3722", "3757")[2], Point::new(480.0, 420.0));
    // Moving it where it is changes nothing.
    let moved = text(&e);
    run(
        &mut e,
        Command::MoveBendpoint {
            id: "3757".into(),
            index: 1,
            x: 480,
            y: 420,
        },
    );
    assert_eq!(text(&e), moved);
    // Remove the first: the route keeps the second.
    run(
        &mut e,
        Command::DeleteBendpoint {
            id: "3757".into(),
            index: 0,
        },
    );
    let route = route_of(&e, "3722", "3757");
    assert_eq!(route.len(), 3);
    assert_eq!(route[1], Point::new(480.0, 420.0));
    assert_index_current(&e);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn a_bendpoint_on_the_source_centre_writes_no_start_offsets() {
    let mut e = editor(ARCHISURANCE);
    // 3732 (the source of 3757) is at 610,360, 150 × 120: its centre is 685,420.
    run(
        &mut e,
        Command::MoveBendpoint {
            id: "3757".into(),
            index: 0,
            x: 685,
            y: 420,
        },
    );
    let t = text(&e);
    let line = t.lines().find(|l| l.contains("<bendpoint ")).unwrap();
    assert!(
        !line.contains("startX") && !line.contains("startY") && line.contains("endX="),
        "{line}"
    );
}

#[test]
fn delete_bendpoints_straightens_connections() {
    let mut e = editor(CASES);
    run(
        &mut e,
        Command::CreateBendpoint {
            id: "c-directed".into(),
            index: 0,
            x: 500,
            y: 30,
        },
    );
    let out = run(
        &mut e,
        Command::DeleteBendpoints {
            ids: vec!["c-special".into(), "c-directed".into(), "c-assign".into()],
        },
    );
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Remove the bendpoints of 2 connections")
    );
    let v = e.model().view("v-cases").unwrap();
    for id in ["c-special", "c-directed"] {
        let c = v.connections.iter().find(|c| c.id == id).unwrap();
        assert!(c.bendpoints.is_empty() && c.points.len() == 2, "{id}");
    }
    assert_eq!(
        e.execute(
            &Command::DeleteBendpoints {
                ids: vec!["c-assign".into()],
            },
            0.0,
        )
        .unwrap_err()
        .to_string(),
        "no bendpoints to remove"
    );
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn bendpoints_on_a_connection_that_ends_on_a_connection() {
    let mut e = editor(CASES);
    // c-assoc ends on c-assign: its target reference is the centre of c-assign's route.
    run(
        &mut e,
        Command::CreateBendpoint {
            id: "c-assoc".into(),
            index: 0,
            x: 250,
            y: 200,
        },
    );
    assert_eq!(
        route_of(&e, "v-cases", "c-assoc")[1],
        Point::new(250.0, 200.0)
    );
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn bendpoint_commands_are_refused_where_archi_refuses_them() {
    let create = |id: &str, index| Command::CreateBendpoint {
        id: id.into(),
        index,
        x: 0,
        y: 0,
    };
    let mut e = editor(CASES);
    for (command, why) in [
        (create("d-actor", 0), "not a connection"),
        (create("c-directed", 1), "has 0 bendpoints"),
        (
            Command::MoveBendpoint {
                id: "c-special".into(),
                index: 1,
                x: 0,
                y: 0,
            },
            "no bendpoint 1",
        ),
    ] {
        let err = e.execute(&command, 0.0).unwrap_err().to_string();
        assert!(err.contains(why), "{command:?}: {err}");
    }
    assert!(e.save() == CASES);
    // A view with the Manhattan router routes its connections itself.
    let manhattan = String::from_utf8(CASES.to_vec()).unwrap().replacen(
        r#"id="v-cases""#,
        r#"id="v-cases" connectionRouterType="2""#,
        1,
    );
    let mut e = editor(manhattan.as_bytes());
    let err = e.execute(&create("c-directed", 0), 0.0).unwrap_err();
    assert!(err.to_string().contains("Manhattan"), "{err}");
}

/// The routes the canvas asks for while a bendpoint is dragged equal the routes once the
/// command is made, including connections that end on the dragged one.
#[test]
fn bendpoint_drag_routes_match_the_routes_after_the_command() {
    use strata_core::view::BendpointsOverride;
    let mut e = editor(CASES);
    let at = Point::new(130.0, 260.0);
    let live = e.model().routes(
        "v-cases",
        &[],
        &[BendpointsOverride {
            id: "c-assign".into(),
            points: vec![at],
        }],
    );
    let ids: Vec<&str> = live.iter().map(|r| r.id.as_str()).collect();
    assert!(
        ids.contains(&"c-assign") && ids.contains(&"c-assoc"),
        "{ids:?}"
    );
    run(
        &mut e,
        Command::CreateBendpoint {
            id: "c-assign".into(),
            index: 0,
            x: 130,
            y: 260,
        },
    );
    for r in &live {
        assert_eq!(r.points, route_of(&e, "v-cases", &r.id), "{}", r.id);
    }
}

/// The relationship viewer-cases.archimate leaves dangling on purpose.
const CASES_DANGLING: &[&str] = &["r-dangling"];

fn reparent(view: &str, parent: Option<&str>, items: &[(&str, i32, i32)]) -> Command {
    nest(view, parent, items, &[])
}

fn nest(
    view: &str,
    parent: Option<&str>,
    items: &[(&str, i32, i32)],
    relationships: &[(&str, &str)],
) -> Command {
    Command::Reparent {
        view: view.into(),
        parent: parent.map(str::to_string),
        items: items
            .iter()
            .map(|&(id, x, y)| strata_core::commands::Placement {
                id: id.into(),
                x,
                y,
            })
            .collect(),
        relationships: relationships
            .iter()
            .map(|&(child, ty)| strata_core::commands::NestedRelationship {
                child: child.into(),
                relationship_type: ty.into(),
            })
            .collect(),
    }
}

/// Every element on its own line is indented one step (two spaces) deeper than its parent.
fn assert_indented(e: &Editor) {
    let s = text(e);
    let mut depth: Vec<usize> = Vec::new();
    for line in s.lines().skip(1) {
        let body = line.trim_start();
        let indent = line.len() - body.len();
        if body.starts_with("</") {
            assert_eq!(depth.pop(), Some(indent), "close tag at {indent}: {line}");
            continue;
        }
        if !body.starts_with('<') {
            continue;
        }
        if let Some(&parent) = depth.last() {
            assert_eq!(indent, parent + 2, "{line}");
        }
        // An opening tag alone on its line (not one with text that runs on).
        if body.ends_with('>') && !body.ends_with("/>") && !body.contains("</") {
            depth.push(indent);
        }
    }
}

fn parent_id(e: &Editor, id: &str) -> String {
    let m = e.model();
    let o = m.object(m.by_id(id).unwrap()).unwrap();
    m.id(o.parent).unwrap().into_owned()
}

#[test]
fn moving_an_object_into_a_group_moves_its_lines_one_level_deeper() {
    let mut e = editor(CASES);
    let out = run(
        &mut e,
        reparent("v-cases", Some("d-group"), &[("d-object", 180, 60)]),
    );
    assert_eq!(parent_id(&e, "d-object"), "d-group");
    let s = text(&e);
    let block = "        <child xsi:type=\"archimate:DiagramObject\" id=\"d-object\" textAlignment=\"1\" archimateElement=\"object\" targetConnections=\"c-read c-write\">
          <bounds x=\"180\" y=\"60\" width=\"120\" height=\"55\"/>
          <sourceConnection xsi:type=\"archimate:Connection\" id=\"c-assoc\" source=\"d-object\" target=\"c-assign\" archimateRelationship=\"r-assoc\"/>
        </child>
      </child>";
    assert!(s.contains(block), "last in the group, re-indented:\n{s}");
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Move “Claim” into “Claims”")
    );
    assert_indented(&e);
    assert_index_current(&e);
    assert_archi_invariants_with(&e, "into a group", CASES_DANGLING);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn moving_an_object_out_to_the_view_and_back() {
    let mut e = editor(CASES);
    let out = run(&mut e, reparent("v-cases", None, &[("d-event", 36, 430)]));
    assert_eq!(parent_id(&e, "d-event"), "v-cases");
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Move “Claim received” out of “Claims”")
    );
    assert!(text(&e).contains(
        "      <child xsi:type=\"archimate:DiagramObject\" id=\"d-event\" archimateElement=\"event\" textPosition=\"1\">
        <bounds x=\"36\" y=\"430\"/>"
    ));
    assert_indented(&e);
    // The last child out: the function keeps its bounds and connection.
    run(
        &mut e,
        reparent("v-cases", None, &[("d-process2", 720, 64)]),
    );
    assert_indented(&e);
    // Back in, among others that only move.
    run(
        &mut e,
        reparent(
            "v-cases",
            Some("d-group"),
            &[("d-event", 12, 130), ("d-process", 24, 36)],
        ),
    );
    assert_eq!(parent_id(&e, "d-event"), "d-group");
    assert_indented(&e);
    assert_index_current(&e);
    assert_archi_invariants_with(&e, "out and back", CASES_DANGLING);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn an_object_put_inside_another_is_clamped_to_its_corner() {
    let mut e = editor(CASES);
    run(
        &mut e,
        reparent("v-cases", Some("d-function"), &[("d-goal", -30, 100)]),
    );
    assert!(text(&e).contains("<bounds y=\"100\" width=\"120\" height=\"55\"/>"));
    // Moving within the same parent is not clamped, as Archi's SetConstraintObjectCommand.
    run(
        &mut e,
        reparent("v-cases", Some("d-function"), &[("d-goal", -30, 100)]),
    );
    assert!(text(&e).contains("<bounds x=\"-30\" y=\"100\" width=\"120\" height=\"55\"/>"));
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn nested_relationships_offered_follow_archi() {
    let e = editor(CASES);
    let m = e.model();
    let ids = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    // A grouping may compose or aggregate anything.
    let choices = m.nested_choices("d-grouping", &ids(&["d-goal"]));
    assert_eq!(choices.len(), 1);
    assert_eq!(
        choices[0].types[..2]
            .iter()
            .map(|t| t.name)
            .collect::<Vec<_>>(),
        ["CompositionRelationship", "AggregationRelationship"]
    );
    // An offered type already joins them (actor assigned to role, app accessing object).
    assert!(m.nested_choices("d-actor", &ids(&["d-role"])).is_empty());
    assert!(m.nested_choices("d-app", &ids(&["d-object"])).is_empty());
    // A junction is offered nothing; a group's children neither.
    assert!(m.nested_choices("d-grouping", &ids(&["d-and"])).is_empty());
    assert!(m.nested_choices("d-group", &ids(&["d-goal"])).is_empty());
}

#[test]
fn a_chosen_nested_relationship_is_created_with_a_hidden_connection() {
    let mut e = editor(CASES);
    let out = run(
        &mut e,
        nest(
            "v-cases",
            Some("d-grouping"),
            &[("d-goal", 24, 36)],
            &[("d-goal", "CompositionRelationship")],
        ),
    );
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Move “Pay fast” into “Front office”")
    );
    let m = e.model();
    let rel = m
        .relationships
        .iter()
        .find(|r| r.source == m.by_id("grouping") && r.target == m.by_id("goal"))
        .expect("a new relationship");
    assert_eq!(m.concept_type(rel.node), Some("CompositionRelationship"));
    let conn = m
        .connections
        .iter()
        .find(|c| c.relationship == Some(rel.node))
        .expect("its connection");
    assert_eq!(conn.source, m.by_id("d-grouping"));
    assert_eq!(conn.target, m.by_id("d-goal"));
    let view = m.view("v-cases").unwrap();
    let id = m.id(conn.node).unwrap();
    assert!(
        view.connections.iter().any(|c| c.id == id && c.hidden),
        "nested: hidden, as Archi hides it"
    );
    assert_index_current(&e);
    assert_archi_invariants_with(&e, "nested relationship", CASES_DANGLING);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn a_specialization_goes_from_the_child_to_the_parent() {
    let mut e = editor(CASES);
    // Two boxes of business roles: add a second role and put it inside the first.
    run(
        &mut e,
        Command::CreateElement {
            profile: None,
            element_type: "BusinessRole".into(),
            name: Some("Claimant".into()),
            place: Some(strata_core::commands::Place {
                view: "v-cases".into(),
                parent: None,
                x: 1100,
                y: 24,
                width: None,
                height: None,
            }),
            preset: None,
        },
    );
    let m = e.model();
    let new = m.objects.last().unwrap().node;
    let new_id = m.id(new).unwrap().into_owned();
    let types = m.nested_choices("d-role", std::slice::from_ref(&new_id));
    assert!(
        types[0]
            .types
            .iter()
            .any(|t| t.name == "SpecializationRelationship" && t.child_first)
    );
    run(
        &mut e,
        nest(
            "v-cases",
            Some("d-role"),
            &[(&new_id, 12, 30)],
            &[(&new_id, "SpecializationRelationship")],
        ),
    );
    let m = e.model();
    let shown = m.object(m.by_id(&new_id).unwrap()).unwrap().target;
    assert!(m.relationships.iter().any(|r| {
        r.source == shown
            && r.target == m.by_id("role")
            && m.concept_type(r.node) == Some("SpecializationRelationship")
    }));
    assert_archi_invariants_with(&e, "specialization", CASES_DANGLING);
}

#[test]
fn putting_an_object_inside_draws_its_missing_nested_connections() {
    let mut e = editor(CASES);
    // Without their connections in the view: app accesses object; object is about the
    // assignment drawn as c-assign (from d-actor).
    run(
        &mut e,
        Command::RemoveFromView {
            cut: false,
            ids: vec!["c-write".into(), "c-assoc".into()],
        },
    );
    let out = run(
        &mut e,
        reparent("v-cases", Some("d-app"), &[("d-object", 12, 30)]),
    );
    assert_eq!(out.created.connections.len(), 1);
    let m = e.model();
    let c = m
        .connections
        .iter()
        .find(|c| c.relationship == m.by_id("r-write"))
        .expect("the access drawn again");
    assert_eq!(
        (c.source, c.target),
        (m.by_id("d-app"), m.by_id("d-object"))
    );
    // The actor goes inside the object: the association with its assignment is drawn.
    let out = run(
        &mut e,
        reparent("v-cases", Some("d-object"), &[("d-actor", 0, 0)]),
    );
    assert_eq!(out.created.connections.len(), 1);
    let m = e.model();
    let c = m
        .connections
        .iter()
        .find(|c| c.relationship == m.by_id("r-assoc"))
        .expect("the association drawn again");
    assert_eq!(
        (c.source, c.target),
        (m.by_id("d-object"), m.by_id("c-assign"))
    );
    assert_indented(&e);
    assert_index_current(&e);
    assert_archi_invariants_with(&e, "missing connections", CASES_DANGLING);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn reparent_is_refused_where_archi_cannot_drop() {
    let e = editor(CASES);
    let cases: &[(Command, &str)] = &[
        (
            reparent("v-cases", Some("d-process"), &[("d-group", 0, 0)]),
            "cannot go inside itself",
        ),
        (
            reparent("v-cases", Some("d-note"), &[("d-goal", 0, 0)]),
            "A note cannot hold other objects",
        ),
        (
            reparent("v-cases", Some("d-and"), &[("d-goal", 0, 0)]),
            "A junction cannot hold other objects",
        ),
        (
            reparent("v-cases", Some("d-ref"), &[("d-goal", 0, 0)]),
            "A view reference cannot hold other objects",
        ),
        (
            reparent("v-cases", None, &[("d2-actor", 0, 0)]),
            "d2-actor is not an object of this view",
        ),
        (
            reparent("v-cases", None, &[("d-group", 0, 0), ("d-event", 0, 0)]),
            "moves with what holds it",
        ),
        (
            nest(
                "v-cases",
                Some("d-grouping"),
                &[("d-goal", 0, 0)],
                &[("d-goal", "TriggeringRelationship")],
            ),
            "is not offered",
        ),
        (
            nest(
                "v-cases",
                Some("d-grouping"),
                &[("d-goal", 0, 0)],
                &[("d-driver", "CompositionRelationship")],
            ),
            "is not being put inside",
        ),
        (
            nest(
                "v-cases",
                Some("d-group"),
                &[("d-goal", 0, 0)],
                &[("d-goal", "CompositionRelationship")],
            ),
            "is not offered",
        ),
        (reparent("v-cases", None, &[]), "nothing to move"),
    ];
    for (command, why) in cases {
        let mut e2 = editor(CASES);
        let err = e2.execute(command, 0.0).expect_err(why).to_string();
        assert!(err.contains(why), "{command:?}: {err}");
        assert_eq!(text(&e2), text(&e));
    }
}
