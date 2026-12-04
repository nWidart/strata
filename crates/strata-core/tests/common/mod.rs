//! Helpers shared by the command tests.
#![allow(dead_code)]

use strata_core::commands::BoundsChange;
use strata_core::{Command, Editor, Model};

pub fn editor(bytes: &[u8]) -> Editor {
    Editor::load(bytes.to_vec()).unwrap()
}

pub fn text(e: &Editor) -> String {
    String::from_utf8(e.save()).unwrap()
}

/// The lines that differ: (removed, added), after the common prefix and suffix lines.
pub fn changed(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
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

pub fn run(e: &mut Editor, c: Command) -> strata_core::Outcome {
    e.execute(&c, 0.0)
        .unwrap_or_else(|err| panic!("{c:?}: {err}"))
}

pub fn bounds(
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

pub fn set_bounds(items: Vec<BoundsChange>) -> Command {
    Command::SetBounds {
        items,
        nudge: false,
    }
}

/// The index kept up to date by the commands equals one built from the saved bytes.
pub fn assert_index_current(e: &Editor) {
    let fresh = Model::load(e.model().save()).unwrap();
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
pub fn assert_archi_invariants(e: &Editor, context: &str) {
    assert_archi_invariants_with(e, context, &[]);
}

/// [`assert_archi_invariants`] for a fixture whose relationships `dangling` (by id) refer to
/// something missing on purpose.
pub fn assert_archi_invariants_with(e: &Editor, context: &str, dangling: &[&str]) {
    let m = e.model();
    let doc = m.doc();
    assert_eq!(
        m.stats().dangling,
        dangling.len(),
        "{context}: dangling references"
    );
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
        if dangling.contains(&doc.attr_raw(r.node, "id").unwrap_or_default()) {
            continue;
        }
        assert!(
            r.source.is_some() && r.target.is_some(),
            "{context}: relationship end missing"
        );
    }
}

/// Undo every entry: the original bytes come back; redo them all: the edited bytes again.
pub fn assert_undo_redo(e: &mut Editor, original: &[u8]) {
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
