//! Specializations (Archi's *profiles*): the model's `<profile>` list, the specializations a
//! concept has, and the image a diagram object draws, chosen as Archi chooses it.
//!
//! What Archi does (Archi 5.5.0, `IconicDelegate.getImagePath`, `DiagramModelArchimateObject`):
//!
//! - A concept's `profiles` attribute lists specialization ids. Archi's UI sets at most one and
//!   everything uses the first (`getPrimaryProfile`); strata lists them all.
//! - An object showing an element draws its specialization's image unless its `imageSource`
//!   feature is set to anything but 0 (1 is "Custom"), when it draws its own `imagePath`. Its own
//!   image is ignored otherwise, even when set.
//! - Groups, notes, view references and image objects draw their own `imagePath`.
//! - `imagePosition` 0–8 is top-left to bottom-right row by row, 9 fills the figure (cover fit);
//!   the default is 2 (top right). Images are drawn at their pixel size, clipped to the figure.
//! - The `iconVisible` feature: 0 (default) shows the type's icon only when no image is drawn,
//!   1 always, 2 never.

use serde::Serialize;

use crate::model::{Model, ObjectKind, RefKind};
use crate::query::ItemRef;
use crate::xml::NodeId;

/// A specialization for the app (`ProfileData` in `web/src/model.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileData {
    pub id: String,
    pub name: String,
    /// The concept type it narrows (`Node`, `FlowRelationship`).
    pub concept_type: String,
    /// Its image: an archive entry (`images/….png`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// Concepts that have it.
    pub uses: usize,
}

/// Archi's `imagePosition` default: top right.
pub const DEFAULT_IMAGE_POSITION: i32 = 2;

impl Model {
    /// Whether `node` is one of the model's specializations.
    pub fn is_profile(&self, node: NodeId) -> bool {
        self.profiles
            .binary_search_by(|p| p.node.cmp(&node))
            .is_ok()
    }

    /// The model's specializations, in file order.
    pub fn profile_list(&self) -> Vec<ProfileData> {
        self.profiles
            .iter()
            .map(|p| {
                let mut uses: Vec<NodeId> = self
                    .referrers(p.node)
                    .iter()
                    .filter(|r| r.kind == RefKind::Profile)
                    .map(|r| r.from)
                    .collect();
                uses.dedup();
                ProfileData {
                    id: self.id(p.node).map(|s| s.into_owned()).unwrap_or_default(),
                    name: self.name_of(p.node),
                    concept_type: self
                        .doc()
                        .attr(p.node, "conceptType")
                        .map(|s| s.into_owned())
                        .unwrap_or_default(),
                    image: self.own_image(p.node),
                    uses: uses.len(),
                }
            })
            .collect()
    }

    /// The concepts that have the specialization `id`, in file order; `None` when `id` is not
    /// a specialization.
    pub fn profile_uses(&self, id: &str) -> Option<Vec<ItemRef>> {
        let node = self.by_id(id).filter(|&n| self.is_profile(n))?;
        Some(
            self.profile_users(node)
                .into_iter()
                .filter_map(|c| self.item_ref(c))
                .collect(),
        )
    }

    /// A concept's specializations, in its `profiles` order; ids that are not a specialization
    /// are left out (the validator reports them).
    pub fn concept_profiles(&self, concept: NodeId) -> impl Iterator<Item = NodeId> + '_ {
        self.doc()
            .attr_raw(concept, "profiles")
            .unwrap_or("")
            .split_whitespace()
            .filter_map(|id| self.by_id(id))
            .filter(|&p| self.is_profile(p))
    }

    /// The specialization Archi uses: the first.
    pub fn primary_profile(&self, concept: NodeId) -> Option<NodeId> {
        self.concept_profiles(concept).next()
    }

    /// A node's own `imagePath`, when set.
    fn own_image(&self, node: NodeId) -> Option<String> {
        self.doc()
            .attr(node, "imagePath")
            .filter(|p| !p.is_empty())
            .map(|p| p.into_owned())
    }

    /// The image a diagram object draws (Archi's `IconicDelegate.getImagePath`): for an object
    /// showing an element, its specialization's image unless its `imageSource` says its own;
    /// for any other object, its own.
    pub fn object_image(&self, object: NodeId, kind: ObjectKind) -> Option<String> {
        if kind != ObjectKind::Element
            || crate::view::int_feature(self, object, "imageSource").unwrap_or(0) != 0
        {
            return self.own_image(object);
        }
        let concept = self.object(object)?.target?;
        self.primary_profile(concept)
            .and_then(|p| self.own_image(p))
    }
}
