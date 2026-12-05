//! `ApplyLayout`: an automatic layout written as bounds and bendpoints, in one undo step,
//! changing only what moved.

mod common;

use common::*;

use strata_core::commands::{BoundsChange, Point, Route};
use strata_core::{Command, Editor, geometry};

const CASES: &[u8] = include_bytes!("../../../fixtures/viewer-cases.archimate");

fn layout(bounds: Vec<BoundsChange>, routes: Vec<Route>) -> Command {
    Command::ApplyLayout {
        view: "v-cases".into(),
        bounds,
        routes,
    }
}

fn route(id: &str, points: &[(i32, i32)]) -> Route {
    Route {
        id: id.into(),
        points: points.iter().map(|&(x, y)| Point { x, y }).collect(),
    }
}

fn route_of(e: &Editor, connection: &str) -> Vec<geometry::Point> {
    let v = e.model().view("v-cases").unwrap();
    v.connections
        .iter()
        .find(|c| c.id == connection)
        .unwrap()
        .points
        .clone()
}

/// Moves d-actor and d-role apart and routes c-assign between them with two bendpoints.
fn sample() -> Command {
    layout(
        vec![
            bounds("d-actor", Some(48), Some(48), None, None),
            bounds("d-role", Some(48), Some(240), None, None),
        ],
        vec![route("c-assign", &[(108, 150), (108, 180)])],
    )
}

#[test]
fn a_layout_is_one_step_through_the_given_points() {
    let mut e = editor(CASES);
    let before = text(&e);
    let out = run(&mut e, sample());
    assert_eq!(out.history.undo.as_deref(), Some("Lay out “Cases”"));
    let points = route_of(&e, "c-assign");
    assert_eq!(
        &points[1..3],
        [
            geometry::Point::new(108.0, 150.0),
            geometry::Point::new(108.0, 180.0)
        ],
        "the bendpoints are stored from the objects' new places"
    );
    // Only the two bounds lines change, and the connection gains its bendpoints (its
    // self-closing tag opens to hold them).
    let after = text(&e);
    let gone: Vec<&str> = before.lines().filter(|l| !after.contains(l)).collect();
    let added: Vec<&str> = after.lines().filter(|l| !before.contains(l)).collect();
    assert_eq!(gone.len(), 3, "{gone:#?}");
    assert_eq!(gone.iter().filter(|l| l.contains("<bounds")).count(), 2);
    assert!(gone.iter().any(|l| l.contains(r#"id="c-assign""#)));
    assert!(
        added.iter().all(|l| {
            l.contains("<bounds") || l.contains("<bendpoint") || l.contains("sourceConnection")
        }),
        "{added:#?}"
    );
    assert_eq!(added.iter().filter(|l| l.contains("<bendpoint")).count(), 2);
    assert_index_current(&e);
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn laying_out_again_changes_nothing() {
    let mut e = editor(CASES);
    run(&mut e, sample());
    let laid = text(&e);
    let out = run(&mut e, sample());
    assert_eq!(text(&e), laid);
    assert_eq!(
        out.history.undo.as_deref(),
        Some("Lay out “Cases”"),
        "no second entry"
    );
    e.undo().unwrap();
    assert_eq!(e.save(), CASES);
}

#[test]
fn existing_bendpoints_are_changed_in_place_or_removed() {
    let mut e = editor(CASES);
    // c-special has one bendpoint: a one-point route changes that line only.
    let before = text(&e);
    run(
        &mut e,
        layout(vec![], vec![route("c-special", &[(250, 100)])]),
    );
    let (old, new) = changed(&before, &text(&e));
    assert_eq!((old.len(), new.len()), (1, 1));
    assert!(old[0].contains("<bendpoint") && new[0].contains("<bendpoint"));
    assert_eq!(
        route_of(&e, "c-special")[1],
        geometry::Point::new(250.0, 100.0)
    );
    // An empty route makes it straight.
    run(&mut e, layout(vec![], vec![route("c-special", &[])]));
    assert_eq!(route_of(&e, "c-special").len(), 2);
    assert!(!text(&e).contains(r#"startX="-150""#));
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn a_connection_ending_on_a_routed_one_aims_at_its_new_route() {
    let mut e = editor(CASES);
    // c-assoc ends on c-assign; both get bendpoints in one layout.
    run(
        &mut e,
        layout(
            vec![],
            vec![
                route("c-assign", &[(84, 150)]),
                route("c-assoc", &[(150, 200)]),
            ],
        ),
    );
    assert_eq!(
        route_of(&e, "c-assign")[1],
        geometry::Point::new(84.0, 150.0)
    );
    assert_eq!(
        route_of(&e, "c-assoc")[1],
        geometry::Point::new(150.0, 200.0)
    );
    assert_undo_redo(&mut e, CASES);
}

#[test]
fn layouts_are_refused_outside_their_view() {
    let mut e = editor(CASES);
    for (command, why) in [
        (
            layout(vec![bounds("d2-actor", Some(0), None, None, None)], vec![]),
            "not an object of this view",
        ),
        (
            layout(vec![], vec![route("d-actor", &[])]),
            "d-actor is not a connection",
        ),
        (
            Command::ApplyLayout {
                view: "v-sketch".into(),
                bounds: vec![],
                routes: vec![],
            },
            "Sketch views are not supported yet",
        ),
        (
            layout(vec![], vec![route("nope", &[])]),
            "nothing has the id",
        ),
    ] {
        let err = e.execute(&command, 0.0).unwrap_err().to_string();
        assert!(err.contains(why), "{command:?}: {err}");
    }
    assert_eq!(e.save(), CASES);
    // The Manhattan router routes connections itself: bounds only.
    let manhattan = String::from_utf8(CASES.to_vec()).unwrap().replacen(
        r#"id="v-cases""#,
        r#"id="v-cases" connectionRouterType="2""#,
        1,
    );
    let mut e = editor(manhattan.as_bytes());
    let err = e.execute(&sample(), 0.0).unwrap_err();
    assert!(err.to_string().contains("Manhattan"), "{err}");
    run(
        &mut e,
        layout(
            vec![bounds("d-actor", Some(48), None, None, None)],
            vec![route("c-assign", &[])],
        ),
    );
}
