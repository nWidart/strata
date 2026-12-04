//! What the library shows of a model without opening it: its name, purpose and properties,
//! counts, elements by layer, its views in tree order, its named elements (for search across the
//! library) and a miniature of its cover view. Computed once per file
//! and cached by the app (`web/src/libraryIndex.ts`); serializes to `Overview` in
//! `web/src/model.ts`.

use serde::Serialize;

use crate::commands::{Command, CommandError};
use crate::editor::Editor;
use crate::metamodel::Layer;
use crate::model::{Model, ObjectKind};
use crate::query::ItemKind;
use crate::query::Property;

/// At most this many boxes and lines in a cover: enough for a card, small to cache.
const MAX_BOXES: usize = 400;
const MAX_LINES: usize = 600;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub name: String,
    /// The model's `purpose`.
    pub purpose: String,
    /// The model's own properties, in file order.
    pub properties: Vec<Property>,
    pub elements: usize,
    pub relationships: usize,
    /// Elements per layer, in `Layer::ALL` order, layers without elements left out.
    pub layers: Vec<LayerCount>,
    /// Every view, in the model tree's order (folders first, then by name).
    pub views: Vec<ViewEntry>,
    /// Every element with a name, in file order.
    pub named_elements: Vec<NamedElement>,
    /// The first view in that order that draws something; `None` when none does.
    pub cover: Option<Cover>,
    /// The file is Archi's archive format (see [`Editor::overview`]).
    pub archive: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct LayerCount {
    pub layer: Layer,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct ViewEntry {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct NamedElement {
    pub id: String,
    pub name: String,
    /// The element's type (`BusinessActor`).
    #[serde(rename = "type")]
    pub ty: &'static str,
}

/// A view reduced to its boxes and lines, in view coordinates.
#[derive(Debug, Clone, Serialize)]
pub struct Cover {
    /// The view's id.
    pub view: String,
    /// `[x, y, width, height]` of everything drawn.
    pub extent: [f64; 4],
    pub boxes: Vec<CoverBox>,
    /// Each line's points, flattened: `[x0, y0, x1, y1, …]`.
    pub lines: Vec<Vec<f64>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CoverBox {
    /// `[x, y, width, height]`, absolute.
    pub r: [f64; 4],
    /// The element's layer (`business`), or `group`, `note` or `other`.
    pub k: BoxKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum BoxKind {
    Layer(Layer),
    /// `group`, `note` or `other`.
    Shape(&'static str),
}

impl Model {
    pub fn overview(&self) -> Overview {
        let mut counts = [0; Layer::ALL.len()];
        for e in &self.elements {
            counts[Layer::ALL
                .iter()
                .position(|&l| l == e.ty.layer)
                .unwrap_or(0)] += 1;
        }
        let layers = Layer::ALL
            .into_iter()
            .zip(counts)
            .filter(|&(_, count)| count > 0)
            .map(|(layer, count)| LayerCount { layer, count })
            .collect();
        let views = self.views_in_tree_order();
        let doc = self.doc();
        let named_elements = self
            .elements
            .iter()
            .filter_map(|e| {
                let name = doc.attr(e.node, "name").filter(|n| !n.is_empty())?;
                Some(NamedElement {
                    id: self.id(e.node)?.into_owned(),
                    name: name.into_owned(),
                    ty: e.ty.name,
                })
            })
            .collect();
        let cover = views.iter().find_map(|v| self.cover(&v.id));
        Overview {
            name: self.name().unwrap_or_default().into_owned(),
            purpose: self
                .documentation(self.root())
                .unwrap_or_default()
                .into_owned(),
            properties: self.property_list(self.root()),
            elements: self.elements.len(),
            relationships: self.relationships.len(),
            layers,
            views,
            named_elements,
            cover,
            archive: false,
        }
    }

    /// Views as the model tree lists them: the top-level folders in file order, in each folder
    /// its subfolders first, then its views by name.
    fn views_in_tree_order(&self) -> Vec<ViewEntry> {
        let mut out = Vec::new();
        let mut stack: Vec<String> = self
            .folder_children(None)
            .unwrap_or_default()
            .into_iter()
            .rev()
            .map(|f| f.id)
            .collect();
        while let Some(folder) = stack.pop() {
            let items = self.folder_children(Some(&folder)).unwrap_or_default();
            let (folders, rest): (Vec<_>, Vec<_>) =
                items.into_iter().partition(|i| i.kind == ItemKind::Folder);
            out.extend(
                rest.into_iter()
                    .filter(|i| i.kind == ItemKind::View)
                    .map(|i| ViewEntry {
                        id: i.id,
                        name: i.name,
                    }),
            );
            stack.extend(folders.into_iter().rev().map(|f| f.id));
        }
        out
    }

    /// The view `view` as a cover: its boxes and lines; `None` when it draws nothing.
    pub fn cover(&self, view: &str) -> Option<Cover> {
        let data = self.view(view)?;
        if data.nodes.is_empty() {
            return None;
        }
        let boxes = data
            .nodes
            .iter()
            .take(MAX_BOXES)
            .map(|n| CoverBox {
                r: [
                    n.absolute.x,
                    n.absolute.y,
                    n.absolute.width,
                    n.absolute.height,
                ],
                k: match n.kind {
                    ObjectKind::Element => {
                        n.ty.as_deref()
                            .and_then(crate::metamodel::element_type)
                            .map_or(BoxKind::Shape("other"), |t| BoxKind::Layer(t.layer))
                    }
                    ObjectKind::Group => BoxKind::Shape("group"),
                    ObjectKind::Note => BoxKind::Shape("note"),
                    _ => BoxKind::Shape("other"),
                },
            })
            .collect();
        let lines = data
            .connections
            .iter()
            .take(MAX_LINES)
            .filter(|c| c.points.len() >= 2)
            .map(|c| c.points.iter().flat_map(|p| [p.x, p.y]).collect())
            .collect();
        let e = data.extent;
        Some(Cover {
            view: data.id,
            extent: [e.x, e.y, e.width, e.height],
            boxes,
            lines,
        })
    }
}

impl Editor {
    /// The model's overview, saying whether its file is an archive.
    pub fn overview(&self) -> Overview {
        Overview {
            archive: self.is_archive(),
            ..self.model().overview()
        }
    }

    /// Sets one of the model's own properties, as the library does for its status, owner and
    /// tags ([`Command::SetPropertyValue`]: an empty value removes it).
    pub fn set_model_property(&mut self, key: &str, value: &str) -> Result<(), CommandError> {
        let model = self.model();
        let id = model.id(model.root()).unwrap_or_default().into_owned();
        let command = Command::SetPropertyValue {
            id,
            key: key.into(),
            value: value.into(),
        };
        self.execute(&command, 0.0).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::BoxKind;
    use crate::Model;
    use crate::metamodel::Layer;

    #[test]
    fn archisurance_overview() {
        let bytes = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../fixtures/archi/Archisurance.archimate"
        ))
        .unwrap();
        let model = Model::load(bytes).unwrap();
        let o = model.overview();
        assert_eq!(o.name, "Archisurance");
        assert_eq!(o.elements, 120);
        assert_eq!(o.relationships, 176);
        assert_eq!(o.views.len(), 17);
        assert!(o.named_elements.len() > 100 && o.named_elements.len() <= 120);
        assert!(
            o.named_elements
                .iter()
                .any(|e| e.name == "Customer" && e.ty == "BusinessRole")
        );
        assert_eq!(o.layers.iter().map(|l| l.count).sum::<usize>(), 120);
        let cover = o.cover.expect("a cover");
        assert_eq!(cover.view, o.views[0].id, "the first view draws something");
        assert!(
            cover
                .boxes
                .iter()
                .any(|b| b.k == BoxKind::Layer(Layer::Business))
        );
        assert!(!cover.lines.is_empty());
        assert!(cover.lines.iter().all(|l| l.len() >= 4 && l.len() % 2 == 0));
    }

    #[test]
    fn a_model_without_views_has_no_cover() {
        let model = Model::load(
            br#"<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:archimate="http://www.archimatetool.com/archimate" name="Empty" id="m" version="5.0.0">
  <folder name="Views" id="v" type="diagrams"/>
  <purpose>Nothing yet.</purpose>
  <property key="Status" value="Draft"/>
</archimate:model>
"#
            .to_vec(),
        )
        .unwrap();
        let o = model.overview();
        assert_eq!(
            (o.name.as_str(), o.purpose.as_str()),
            ("Empty", "Nothing yet.")
        );
        assert!(o.views.is_empty() && o.cover.is_none() && o.layers.is_empty());
        assert_eq!(
            (o.properties[0].key.as_str(), o.properties[0].value.as_str()),
            ("Status", "Draft")
        );
    }

    #[test]
    fn the_library_sets_a_model_property_in_the_file() {
        let bytes = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../fixtures/viewer-cases.archimate"
        ))
        .unwrap();
        let mut editor = crate::Editor::load(bytes).unwrap();
        editor.set_model_property("Owner", "Claims team").unwrap();
        let o = editor.overview();
        assert_eq!(
            (o.properties[0].key.as_str(), o.properties[0].value.as_str()),
            ("Owner", "Claims team")
        );
        editor.set_model_property("Owner", "").unwrap();
        assert!(editor.overview().properties.is_empty());
    }
}
