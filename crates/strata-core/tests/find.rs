//! Find and replace (`Model::find`, `Command::Replace`), ported from Archi's Find/Replace dialog
//! and its model tree and diagram editor providers.

mod common;

use common::*;
use strata_core::Command;
use strata_core::find::FindQuery;

const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const CASES: &[u8] = include_bytes!("../../../fixtures/viewer-cases.archimate");

fn query(text: &str) -> FindQuery {
    FindQuery {
        text: text.into(),
        ..FindQuery::default()
    }
}

fn found(e: &strata_core::Editor, q: &FindQuery) -> Vec<String> {
    e.model().find(q).into_iter().map(|h| h.id).collect()
}

fn replace(q: &FindQuery, with: &str, ids: Option<&[&str]>) -> Command {
    Command::Replace {
        query: q.clone(),
        with: with.into(),
        ids: ids.map(|ids| ids.iter().map(|s| s.to_string()).collect()),
    }
}

fn cases() -> &'static str {
    std::str::from_utf8(CASES).unwrap()
}

#[test]
fn find_in_the_model_follows_the_options() {
    let e = editor(CASES);
    let mut q = query("claim");
    // Elements in tree order; relationships only when asked.
    assert_eq!(
        found(&e, &q),
        ["process", "event", "service", "object", "function", "app"]
    );
    q.relations = true;
    assert_eq!(
        found(&e, &q),
        [
            "process", "event", "service", "object", "function", "app", "r-flow1"
        ]
    );
    q.relations = false;
    q.whole_word = true;
    assert_eq!(found(&e, &q), ["process", "event", "service", "object"]);
    q.whole_word = false;
    q.case_sensitive = true;
    assert_eq!(found(&e, &q), ["process"]);
    // Views are found; an empty text finds nothing.
    assert_eq!(found(&e, &query("other view")), ["v-other"]);
    assert!(found(&e, &query("")).is_empty());
    // Hits carry the subject, its kind and where the text is (UTF-16 offsets).
    let hit = &e.model().find(&query("claim"))[0];
    assert_eq!(
        (hit.subject.as_str(), hit.text.as_str(), hit.marks.clone()),
        ("process", "Handle claim", vec![[7, 12]])
    );
}

#[test]
fn folders_are_found_when_asked_but_not_the_top_level_ones() {
    let e = editor(ARCHISURANCE);
    let mut q = query("business");
    q.whole_word = true;
    assert!(!found(&e, &q).contains(&"10ad9578".to_string()));
    q.folders = true;
    let ids = found(&e, &q);
    assert!(ids.contains(&"10ad9578".to_string()));
    assert!(
        !ids.contains(&"8c90fdfa".to_string()),
        "a top-level folder cannot be renamed"
    );
}

#[test]
fn find_in_a_view_lists_its_objects_and_connections() {
    let e = editor(CASES);
    let mut q = query("claim");
    q.view = Some("v-cases".into());
    let hits = e.model().find(&q);
    let ids: Vec<_> = hits.iter().map(|h| h.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "d-object",
            "d-group",
            "d-process",
            "d-event",
            "d-service",
            "d-app",
            "d-function",
            "d-process2"
        ]
    );
    // A group is its own subject; an object stands for its element.
    assert_eq!((hits[1].subject.as_str(), hits[1].kind), ("d-group", None));
    assert_eq!(hits[7].subject, "process");
    q.relations = true;
    assert!(found(&e, &q).contains(&"c-flow1".to_string()));
    // A note's text.
    let mut q = query("plain connection");
    q.view = Some("v-cases".into());
    assert_eq!(e.model().find(&q).len(), 1);
}

#[test]
fn replace_all_renames_every_match_in_one_step() {
    let mut e = editor(CASES);
    let mut q = query("claim");
    q.whole_word = true;
    run(&mut e, replace(&q, "Case", None));
    let (removed, added) = changed(cases(), &text(&e));
    let names = |v: &[String]| v.iter().filter(|l| l.contains("name=")).count();
    assert_eq!(names(&removed), 4);
    assert_eq!(removed.len(), added.len());
    let t = text(&e);
    for name in [
        "Handle Case",
        "Case received",
        "Case service",
        "name=\"Case\"",
    ] {
        assert!(t.contains(name), "{name}");
    }
    // Not whole words: left alone.
    assert!(t.contains("Claims system"));
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Replace “claim” with “Case” in 4 names")
    );
    assert_archi_invariants_with(&e, "replace", &["r-dangling"]);
    assert_undo_redo(&mut e, CASES);
    e.undo();
    assert!(
        e.save() == CASES && e.history().undo.is_none(),
        "one undo step"
    );
}

#[test]
fn replace_in_a_view_renames_each_concept_once_and_notes_too() {
    let mut e = editor(CASES);
    let mut q = query("claim");
    q.view = Some("v-cases".into());
    run(&mut e, replace(&q, "case", None));
    let t = text(&e);
    // d-process and d-process2 show one process: renamed once.
    assert!(t.contains("name=\"Handle case\""));
    assert!(t.contains("name=\"cases\" targetConnections"), "the group");
    assert!(e.history().undo.as_deref().unwrap().ends_with("in 7 names"));
    assert_undo_redo(&mut e, CASES);

    let mut e = editor(CASES);
    let mut q = query("note");
    q.view = Some("v-cases".into());
    run(&mut e, replace(&q, "memo", None));
    let (removed, added) = changed(cases(), &text(&e));
    assert_eq!(removed.len(), 1);
    assert_eq!(added, vec![removed[0].replace("A note", "A memo")]);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn replace_only_the_hits_given() {
    let mut e = editor(CASES);
    let q = query("claim");
    run(&mut e, replace(&q, "Case", Some(&["event"])));
    let (removed, added) = changed(cases(), &text(&e));
    assert_eq!(
        removed,
        lines(&[
            r#"    <element xsi:type="archimate:BusinessEvent" name="Claim received" id="event"/>"#
        ])
    );
    assert_eq!(
        added,
        lines(&[
            r#"    <element xsi:type="archimate:BusinessEvent" name="Case received" id="event"/>"#
        ])
    );
    // The replacement is taken literally.
    let mut e = editor(CASES);
    run(&mut e, replace(&q, "$0\\", Some(&["object"])));
    assert!(text(&e).contains("name=\"$0\\\" id=\"object\""));
}

#[test]
fn a_replace_that_changes_nothing_adds_no_step() {
    let mut e = editor(CASES);
    for c in [
        replace(&query("nothing like this"), "x", None),
        replace(&query("claim"), "claim", Some(&["process"])),
        replace(&query("claim"), "x", Some(&[])),
    ] {
        run(&mut e, c);
    }
    assert!(e.save() == CASES && !e.history().dirty);
}

#[test]
fn replace_commands_round_trip_as_json() {
    let c: Command = serde_json::from_str(
        r#"{"type":"replace","query":{"text":"a","wholeWord":true,"view":"v"},"with":"b"}"#,
    )
    .unwrap();
    let mut q = query("a");
    q.whole_word = true;
    q.view = Some("v".into());
    assert_eq!(c, replace(&q, "b", None));
}

fn lines(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| format!("{s}\n")).collect()
}
