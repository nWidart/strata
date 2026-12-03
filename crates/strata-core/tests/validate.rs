//! The validator over `fixtures/problems.archimate`, where each kind of problem is planted:
//! every one is reported, with its severity, the item to reveal and its line, and nothing else
//! is. Lines follow edits, and Archi's own test models validate as Archi's rules say.

use strata_core::validate::{ProblemKind, Severity};
use strata_core::{Command, Editor, Model};

const PROBLEMS: &[u8] = include_bytes!("../../../fixtures/problems.archimate");
const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const DELETE_HANDLER: &[u8] = include_bytes!("../../../fixtures/archi/testDeleteHandler.archimate");

/// The line of the first line of the fixture containing `needle`.
fn line_of(needle: &str) -> usize {
    let text = std::str::from_utf8(PROBLEMS).unwrap();
    text.lines().position(|l| l.contains(needle)).unwrap() + 1
}

#[test]
fn every_planted_problem_is_reported() {
    let m = Model::load(PROBLEMS.to_vec()).unwrap();
    let report = m.validate();
    let found: Vec<_> = report
        .problems
        .iter()
        .map(|p| (p.kind, p.id.as_deref().unwrap_or(""), p.line))
        .collect();
    use ProblemKind::*;
    let want = [
        (WrongFolder, "misplaced", line_of("id=\"misplaced\"")),
        (DuplicateId, "twin", line_of("id=\"twin\"")),
        (
            InvalidRelationship,
            "r-bad-assign",
            line_of("id=\"r-bad-assign\""),
        ),
        (
            InvalidRelationship,
            "r-bad-special",
            line_of("id=\"r-bad-special\""),
        ),
        (
            InvalidRelationship,
            "r-bad-trigger",
            line_of("id=\"r-bad-trigger\""),
        ),
        (
            InvalidRelationship,
            "r-junction-in",
            line_of("id=\"r-junction-in\""),
        ),
        (
            InvalidRelationship,
            "r-junction-out",
            line_of("id=\"r-junction-out\""),
        ),
        (
            InvalidRelationship,
            "r-own-end",
            line_of("id=\"r-own-end\""),
        ),
        (
            DanglingReference,
            "r-dangling",
            line_of("id=\"r-dangling\""),
        ),
        (MissingEnd, "r-no-source", line_of("id=\"r-no-source\"")),
        (TargetConnections, "d-role", line_of("id=\"d-role\"")),
        (ConnectionEnds, "c-reversed", line_of("id=\"c-reversed\"")),
        (
            TargetConnections,
            "c-unlisted",
            line_of("id=\"c-unlisted\""),
        ),
        (EmptyView, "empty-view", line_of("id=\"empty-view\"")),
    ];
    assert_eq!(found, want);
    assert_eq!((report.errors, report.warnings, report.infos), (13, 0, 1));
    assert!(report.has_errors());
    // The relationships with both ends, each checked against the rules.
    assert_eq!(report.relationships, 8);
    let by = |id: &str| {
        report
            .problems
            .iter()
            .find(|p| p.id.as_deref() == Some(id))
            .unwrap()
    };
    assert_eq!(
        by("r-bad-assign").message,
        "Assignment from “Claim” to “Customer”: ArchiMate 3.2 does not allow Assignment from Business Object to Business Actor"
    );
    assert!(
        by("r-junction-in")
            .message
            .contains("already has Flow relationships")
    );
    assert!(by("r-own-end").message.contains("its own ends"));
    assert_eq!(by("empty-view").severity, Severity::Info);
    // Diagram parts carry their view, to be revealed there.
    assert_eq!(by("c-reversed").view.as_deref(), Some("view"));
    assert_eq!(by("r-bad-assign").view, None);
    let json = serde_json::to_value(&report).unwrap();
    assert_eq!(json["problems"][0]["kind"], "wrongFolder");
    assert_eq!(json["problems"][0]["severity"], "error");
    assert_eq!(json["relationships"], 8);
}

#[test]
fn a_valid_model_has_no_problems() {
    let r = Model::load(ARCHISURANCE.to_vec()).unwrap().validate();
    assert!(r.problems.is_empty(), "{:#?}", r.problems);
    assert_eq!(r.relationships, 176);
}

#[test]
fn archis_own_test_model_holds_relationships_its_rules_refuse() {
    // testDeleteHandler (from Archi's tests) has an Access from an Artifact to a Contract and a
    // Specialization between different types; Archi's validator flags both too.
    let r = Model::load(DELETE_HANDLER.to_vec()).unwrap().validate();
    let invalid: Vec<_> = r
        .problems
        .iter()
        .filter(|p| p.kind == ProblemKind::InvalidRelationship)
        .map(|p| p.message.as_str())
        .collect();
    assert_eq!(invalid.len(), 2, "{invalid:#?}");
    assert!(invalid[0].ends_with("does not allow Access from Artifact to Contract"));
    assert!(invalid[1].ends_with(
        "does not allow Specialization from Application Component to Application Collaboration"
    ));
}

#[test]
fn lines_follow_edits_and_fixes_clear_problems() {
    let mut e = Editor::load(PROBLEMS.to_vec()).unwrap();
    // Ten lines above the relationships: every line moves down by the lines added.
    let before = e.model().validate();
    e.execute(
        &Command::AddProperty {
            id: "actor".into(),
            index: None,
            key: "k".into(),
            value: "v".into(),
        },
        0.0,
    )
    .unwrap();
    let after = e.model().validate();
    let line = |r: &strata_core::validate::Report, id: &str| {
        r.problems
            .iter()
            .find(|p| p.id.as_deref() == Some(id))
            .unwrap()
            .line
    };
    // `<element .../>` became `<element ...>`, a property line and `</element>`: two more lines.
    assert_eq!(
        line(&after, "r-bad-assign"),
        line(&before, "r-bad-assign") + 2
    );
    assert_eq!(line(&after, "misplaced"), line(&before, "misplaced") + 2);
    // Deleting an invalid relationship clears its problem; undo brings it back.
    e.execute(
        &Command::DeleteFromModel {
            ids: vec!["r-bad-assign".into()],
        },
        0.0,
    )
    .unwrap();
    let r = e.model().validate();
    assert!(
        r.problems
            .iter()
            .all(|p| p.id.as_deref() != Some("r-bad-assign"))
    );
    assert_eq!(r.errors, before.errors - 1);
    e.undo();
    assert_eq!(e.model().validate().errors, before.errors);
}
