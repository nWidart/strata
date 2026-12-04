//! The relationship matrix (PLAN.md §10): elements on two axes, each chosen by element type and
//! folder, and in each cell the relationships between its row and its column. Only the filled
//! cells are returned, so a matrix of a large model stays small; serializes to `Matrix` in
//! `web/src/model.ts`.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::metamodel::Aspect;
use crate::model::Model;
use crate::xml::NodeId;

/// What a matrix shows (`MatrixQuery` in `web/src/model.ts`).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatrixQuery {
    pub rows: Axis,
    pub columns: Axis,
    /// Relationship types shown (`ServingRelationship`); empty shows every type.
    #[serde(default)]
    pub relationship_types: Vec<String>,
    #[serde(default)]
    pub direction: Direction,
}

/// The elements on one axis: of these types (empty for every type but junctions, which are
/// connectors), inside this folder and its subfolders when given.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Axis {
    #[serde(default)]
    pub types: Vec<String>,
    #[serde(default)]
    pub folder: Option<String>,
}

/// Which relationships a cell shows: from its row to its column, the other way, or both.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    #[default]
    Forward,
    Reverse,
    Both,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Matrix {
    /// Row elements, by name.
    pub rows: Vec<MatrixElement>,
    /// Column elements, by name.
    pub columns: Vec<MatrixElement>,
    /// The cells with at least one relationship, by row then column.
    pub cells: Vec<MatrixCell>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatrixElement {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub ty: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatrixCell {
    pub row: usize,
    pub column: usize,
    /// In file order.
    pub relationships: Vec<MatrixRelationship>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatrixRelationship {
    pub id: String,
    #[serde(rename = "type")]
    pub ty: &'static str,
    pub name: String,
    /// From the column's element to the row's.
    pub reverse: bool,
}

impl Model {
    /// The matrix `query` asks for. A folder id that is not a folder leaves its axis empty.
    pub fn matrix(&self, query: &MatrixQuery) -> Matrix {
        let (rows, row_nodes) = self.axis(&query.rows);
        let (columns, column_nodes) = self.axis(&query.columns);
        let index = |nodes: &[NodeId]| -> HashMap<NodeId, usize> {
            nodes.iter().enumerate().map(|(i, &n)| (n, i)).collect()
        };
        let (row_of, column_of) = (index(&row_nodes), index(&column_nodes));
        let forward = query.direction != Direction::Reverse;
        let reverse = query.direction != Direction::Forward;
        let mut cells: HashMap<(usize, usize), Vec<MatrixRelationship>> = HashMap::new();
        for r in &self.relationships {
            let (Some(source), Some(target)) = (r.source, r.target) else {
                continue;
            };
            if !query.relationship_types.is_empty()
                && !query.relationship_types.iter().any(|t| t == r.ty.name)
            {
                continue;
            }
            // A relationship from an element to itself shows once, even both ways.
            let ends = [
                (forward, source, target, false),
                (
                    reverse && !(forward && source == target),
                    target,
                    source,
                    true,
                ),
            ];
            for (shown, row, column, reversed) in ends {
                let (true, Some(&row), Some(&column)) =
                    (shown, row_of.get(&row), column_of.get(&column))
                else {
                    continue;
                };
                cells
                    .entry((row, column))
                    .or_default()
                    .push(MatrixRelationship {
                        id: self.id(r.node).unwrap_or_default().into_owned(),
                        ty: r.ty.name,
                        name: self.name_of(r.node),
                        reverse: reversed,
                    });
            }
        }
        let mut cells: Vec<MatrixCell> = cells
            .into_iter()
            .map(|((row, column), relationships)| MatrixCell {
                row,
                column,
                relationships,
            })
            .collect();
        cells.sort_by_key(|c| (c.row, c.column));
        Matrix {
            rows,
            columns,
            cells,
        }
    }

    /// An axis's elements, by name (then id, so namesakes keep one order), with their nodes.
    fn axis(&self, axis: &Axis) -> (Vec<MatrixElement>, Vec<NodeId>) {
        let folder = match &axis.folder {
            Some(id) => match self.by_id(id).filter(|&f| self.doc().name(f) == "folder") {
                Some(f) => Some(f),
                None => return (Vec::new(), Vec::new()),
            },
            None => None,
        };
        let mut found: Vec<(String, MatrixElement, NodeId)> = self
            .elements
            .iter()
            .filter(|e| {
                if axis.types.is_empty() {
                    e.ty.aspect != Aspect::Connector
                } else {
                    axis.types.iter().any(|t| t == e.ty.name)
                }
            })
            .filter(|e| folder.is_none_or(|f| self.doc().ancestors(e.node).any(|a| a == f)))
            .map(|e| {
                let name = self.name_of(e.node);
                let element = MatrixElement {
                    id: self.id(e.node).unwrap_or_default().into_owned(),
                    name: name.clone(),
                    ty: e.ty.name,
                };
                (name.to_lowercase(), element, e.node)
            })
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.id.cmp(&b.1.id)));
        found.into_iter().map(|(_, e, n)| (e, n)).unzip()
    }
}

#[cfg(test)]
mod tests {
    use super::{Axis, Direction, MatrixQuery};
    use crate::Model;

    fn archisurance() -> Model {
        let bytes = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../fixtures/archi/Archisurance.archimate"
        ))
        .unwrap();
        Model::load(bytes).unwrap()
    }

    fn axis(types: &[&str]) -> Axis {
        Axis {
            types: types.iter().map(|t| t.to_string()).collect(),
            folder: None,
        }
    }

    /// The cells as (row name, column name, relationship types, reversed).
    fn cells(m: &Model, q: &MatrixQuery) -> Vec<(String, String, Vec<&'static str>, bool)> {
        let x = m.matrix(q);
        x.cells
            .iter()
            .map(|c| {
                (
                    x.rows[c.row].name.clone(),
                    x.columns[c.column].name.clone(),
                    c.relationships.iter().map(|r| r.ty).collect(),
                    c.relationships.iter().any(|r| r.reverse),
                )
            })
            .collect()
    }

    #[test]
    fn components_realize_application_services() {
        let m = archisurance();
        let q = MatrixQuery {
            rows: axis(&["ApplicationComponent"]),
            columns: axis(&["ApplicationService"]),
            ..Default::default()
        };
        let x = m.matrix(&q);
        assert_eq!(x.rows.len(), 10);
        assert!(
            x.rows
                .windows(2)
                .all(|w| w[0].name.to_lowercase() <= w[1].name.to_lowercase())
        );
        assert!(x.rows.iter().all(|r| r.ty == "ApplicationComponent"));
        let found = cells(&m, &q);
        assert!(found.contains(&(
            "CRM System".into(),
            "CIS".into(),
            vec!["RealizationRelationship"],
            false
        )));
        assert!(found.iter().all(|c| !c.3));
        // Reversed, a cell shows what runs from its column's service to its row's component.
        let reverse = MatrixQuery {
            direction: Direction::Reverse,
            ..q.clone()
        };
        let back = cells(&m, &reverse);
        assert!(back.iter().all(|c| c.3) && !back.contains(&found[0]));
        // Swapped axes, reversed: the same cells, marked as running from column to row.
        let swapped = MatrixQuery {
            rows: q.columns.clone(),
            columns: q.rows.clone(),
            direction: Direction::Reverse,
            ..Default::default()
        };
        let swapped = cells(&m, &swapped);
        assert_eq!(swapped.len(), found.len());
        assert!(swapped.contains(&(
            "CIS".into(),
            "CRM System".into(),
            vec!["RealizationRelationship"],
            true
        )));
    }

    #[test]
    fn both_directions_and_relationship_types() {
        let m = archisurance();
        let components = axis(&["ApplicationComponent"]);
        let q = |direction, types: &[&str]| MatrixQuery {
            rows: components.clone(),
            columns: components.clone(),
            relationship_types: types.iter().map(|t| t.to_string()).collect(),
            direction,
        };
        let forward = cells(&m, &q(Direction::Forward, &[])).len();
        let both = m.matrix(&q(Direction::Both, &[]));
        // Each relationship between two components fills its cell and the mirrored one.
        assert_eq!(both.cells.len(), 2 * forward);
        let serving = cells(&m, &q(Direction::Forward, &["ServingRelationship"]));
        assert!(!serving.is_empty() && serving.len() < forward);
        assert!(serving.iter().all(|c| c.2 == ["ServingRelationship"]));
        assert!(serving.contains(&(
            "CRM System".into(),
            "Web portal".into(),
            vec!["ServingRelationship"],
            false
        )));
    }

    #[test]
    fn a_folder_limits_its_axis() {
        let m = archisurance();
        let business = m
            .folders
            .iter()
            .find(|f| m.doc().attr(f.node, "type").as_deref() == Some("business"))
            .unwrap();
        let id = m.id(business.node).unwrap().into_owned();
        let all = m.matrix(&MatrixQuery::default());
        let inside = m.matrix(&MatrixQuery {
            rows: Axis {
                types: Vec::new(),
                folder: Some(id),
            },
            ..Default::default()
        });
        assert_eq!(all.rows.len(), 120);
        assert!(!inside.rows.is_empty() && inside.rows.len() < all.rows.len());
        assert!(inside.rows.iter().all(|r| r.ty.starts_with("Business")
            || r.ty == "Contract"
            || r.ty == "Representation"
            || r.ty == "Product"));
        // An id that is not a folder shows nothing.
        let none = m.matrix(&MatrixQuery {
            rows: Axis {
                types: Vec::new(),
                folder: Some("1393".into()),
            },
            ..Default::default()
        });
        assert!(none.rows.is_empty() && none.cells.is_empty());
    }

    #[test]
    fn a_relationship_to_itself_shows_once() {
        let m = Model::load(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="m" id="m" version="5.0.0">
  <folder name="Application" id="f1" type="application">
    <element xsi:type="archimate:ApplicationComponent" name="A" id="a"/>
  </folder>
  <folder name="Relations" id="f2" type="relations">
    <element xsi:type="archimate:ServingRelationship" id="r" source="a" target="a"/>
  </folder>
</archimate:model>
"#
            .to_vec(),
        )
        .unwrap();
        let x = m.matrix(&MatrixQuery {
            direction: Direction::Both,
            ..Default::default()
        });
        assert_eq!(x.cells.len(), 1);
        assert_eq!(x.cells[0].relationships.len(), 1);
        assert!(!x.cells[0].relationships[0].reverse);
    }
}
