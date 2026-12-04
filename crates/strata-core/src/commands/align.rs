//! Alignment tools, ported from the GEF actions Archi's diagram editor offers (View › Position):
//! `AlignmentAction` (left, center, right, top, middle, bottom), `MatchWidthAction`,
//! `MatchHeightAction`, `MatchSizeAction`, and Archi's own `DefaultEditPartSizeAction`.
//!
//! - The **primary selection** is the last object of `ids`, as GEF's primary is the last
//!   selected; the others line up with it, or take its size.
//! - **Align** works on the selection without the objects inside a selected one
//!   (`ToolUtilities.getSelectionWithoutDependants`). It needs two or more objects, the primary
//!   among them, all in the same container (`AlignmentAction.getOperationSet`). A centred or
//!   middled object's offset is rounded down, as Draw2d's `PrecisionRectangle` rounds.
//! - **Match** gives every other selected object the primary's width, height or both.
//! - **Default size** writes the figure's default size (`getDefaultSize`): the type's size, or
//!   larger for a container, to hold its children plus 10 px. An object already that size is
//!   left alone; one at Archi's -1 default size gets the size written, as Archi writes it.
//!
//! Sizes are the drawn ones, so an object at the -1 default size counts as the size it shows.
//! Each tool is one `SetBounds`: one undo step, with only the values that change written.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::{BoundsChange, CommandError, Tx, node_of, refuse, views};
use crate::model::Model;
use crate::view::ViewNode;
use crate::xml::NodeId;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Alignment {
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
}

impl Alignment {
    fn label(self) -> &'static str {
        match self {
            Alignment::Left => "Align left",
            Alignment::Center => "Align center",
            Alignment::Right => "Align right",
            Alignment::Top => "Align top",
            Alignment::Middle => "Align middle",
            Alignment::Bottom => "Align bottom",
            Alignment::MatchWidth => "Match width",
            Alignment::MatchHeight => "Match height",
            Alignment::MatchSize => "Match size",
            Alignment::DefaultSize => "Default size",
        }
    }
}

/// An object's bounds as drawn, relative to its parent.
#[derive(Clone, Copy)]
struct Drawn {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

/// The objects of `ids` in their view, as drawn, with the view's other objects for context.
struct Selection {
    nodes: Vec<ViewNode>,
    drawn: HashMap<String, Drawn>,
    selected: Vec<String>,
}

impl Selection {
    fn of(m: &Model, ids: &[String]) -> Result<Selection, CommandError> {
        let mut view: Option<NodeId> = None;
        for id in ids {
            let node = node_of(m, id)?;
            let doc = m.doc();
            if doc.name(node) != "child" {
                return refuse(format!("{id} is not a diagram object"));
            }
            let owner = doc.ancestors(node).find(|&a| doc.name(a) == "element");
            if view.is_some() && view != owner {
                return refuse("The objects to align are in different views");
            }
            view = owner;
        }
        let data = view
            .and_then(|v| m.doc().attr_raw(v, "id"))
            .and_then(|id| m.view(id));
        let nodes = data.map(|d| d.nodes).unwrap_or_default();
        let by_id: HashMap<&str, &ViewNode> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        let drawn = nodes
            .iter()
            .map(|n| {
                let (px, py) = n
                    .parent
                    .as_deref()
                    .and_then(|p| by_id.get(p))
                    .map_or((0.0, 0.0), |p| (p.absolute.x, p.absolute.y));
                let d = Drawn {
                    x: (n.absolute.x - px).round() as i32,
                    y: (n.absolute.y - py).round() as i32,
                    width: n.absolute.width.round() as i32,
                    height: n.absolute.height.round() as i32,
                };
                (n.id.clone(), d)
            })
            .collect();
        Ok(Selection {
            drawn,
            selected: ids.to_vec(),
            nodes,
        })
    }

    fn node(&self, id: &str) -> Option<&ViewNode> {
        self.nodes.iter().find(|n| n.id == id)
    }

    /// The selection without the objects inside a selected one.
    fn without_dependants(&self) -> Vec<&str> {
        let selected: HashSet<&str> = self.selected.iter().map(String::as_str).collect();
        let parent = |id: &str| self.node(id).and_then(|n| n.parent.clone());
        let carried = |id: &str| {
            let mut at = parent(id);
            while let Some(p) = at {
                if selected.contains(p.as_str()) {
                    return true;
                }
                at = parent(&p);
            }
            false
        };
        self.selected
            .iter()
            .map(String::as_str)
            .filter(|id| !carried(id))
            .collect()
    }

    /// The figure's default size: the type's, grown to hold the children plus 10 px.
    fn default_size(&self, m: &Model, id: &str) -> Option<(i32, i32)> {
        let n = self.node(id)?;
        let (mut w, mut h) = m.default_size(m.by_id(id)?, n.kind);
        for c in self
            .nodes
            .iter()
            .filter(|c| c.parent.as_deref() == Some(id))
        {
            let d = self.drawn[&c.id];
            w = w.max(d.x + d.width + 10);
            h = h.max(d.y + d.height + 10);
        }
        Some((w, h))
    }
}

/// The bounds changes one alignment tool makes; empty when it does not apply.
pub(crate) fn changes(
    m: &Model,
    ids: &[String],
    how: Alignment,
) -> Result<Vec<BoundsChange>, CommandError> {
    let sel = Selection::of(m, ids)?;
    let Some(primary) = ids.last() else {
        return Ok(Vec::new());
    };
    let change = |id: &str| BoundsChange {
        id: id.to_string(),
        x: None,
        y: None,
        width: None,
        height: None,
    };
    let mut out = Vec::new();
    match how {
        Alignment::Left
        | Alignment::Center
        | Alignment::Right
        | Alignment::Top
        | Alignment::Middle
        | Alignment::Bottom => {
            let parts = sel.without_dependants();
            let parent = |id: &str| sel.node(id).map(|n| n.parent.clone());
            if parts.len() < 2
                || !parts.contains(&primary.as_str())
                || parts.iter().any(|p| parent(p) != parent(primary))
            {
                return Ok(Vec::new());
            }
            let r = sel.drawn[primary.as_str()];
            for id in parts.into_iter().filter(|id| *id != primary) {
                let d = sel.drawn[id];
                let mut c = change(id);
                match how {
                    Alignment::Left => c.x = Some(r.x),
                    Alignment::Center => c.x = Some(r.x + (r.width - d.width).div_euclid(2)),
                    Alignment::Right => c.x = Some(r.x + r.width - d.width),
                    Alignment::Top => c.y = Some(r.y),
                    Alignment::Middle => c.y = Some(r.y + (r.height - d.height).div_euclid(2)),
                    _ => c.y = Some(r.y + r.height - d.height),
                }
                if c.x.is_some_and(|x| x != d.x) || c.y.is_some_and(|y| y != d.y) {
                    out.push(c);
                }
            }
        }
        Alignment::MatchWidth | Alignment::MatchHeight | Alignment::MatchSize => {
            let Some(&r) = sel.drawn.get(primary.as_str()) else {
                return Ok(Vec::new());
            };
            let width = how != Alignment::MatchHeight;
            let height = how != Alignment::MatchWidth;
            for id in ids.iter().filter(|id| *id != primary) {
                let d = sel.drawn[id.as_str()];
                let mut c = change(id);
                if width && d.width != r.width {
                    c.width = Some(r.width);
                }
                if height && d.height != r.height {
                    c.height = Some(r.height);
                }
                if c.width.is_some() || c.height.is_some() {
                    out.push(c);
                }
            }
        }
        Alignment::DefaultSize => {
            for id in ids {
                let Some((w, h)) = sel.default_size(m, id) else {
                    continue;
                };
                let n = sel.node(id).expect("in the view");
                if n.default_size || n.bounds.width != w || n.bounds.height != h {
                    let mut c = change(id);
                    c.width = Some(w);
                    c.height = Some(h);
                    out.push(c);
                }
            }
        }
    }
    Ok(out)
}

/// Runs one alignment tool on `ids` (the last is the primary selection).
pub fn align(tx: &mut Tx, ids: &[String], how: Alignment) -> Result<(), CommandError> {
    let items = changes(tx.m, ids, how)?;
    if items.is_empty() {
        return Ok(());
    }
    views::set_bounds(tx, &items, false)?;
    tx.label(how.label());
    Ok(())
}
