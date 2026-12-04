//! Specialization commands (Archi's *profiles*): create, rename, re-image and delete a
//! specialization, give a concept one, and the repairs the problems panel offers.
//!
//! What Archi does (5.5.0, `ProfilesManagerDialog`, `SetProfileCommand`,
//! `ArchimateModelUtils.getProfileByNameAndType`):
//!
//! - A name is unique per concept type, compared ignoring case; a blank name is refused. A new
//!   specialization is named "Specialization 1", "Specialization 2", … the first that is free.
//! - Only elements other than a Junction have an image; relationships and junctions do not.
//! - Deleting a specialization removes it from every concept that has it, then the
//!   `<profile>` itself.
//! - The UI gives a concept exactly one specialization: `SetProfileCommand` clears the list and
//!   adds one (or none). Everything uses the first (`getPrimaryProfile`).
//!
//! Importing (from a pack or another model) merges by `(name, conceptType)`, as Archi's model
//! importer matches them: a specialization the model already has is kept untouched, a new one
//! is appended with a new id. A pack's kind is added the same way on first use.
//!
//! `<profile name="…" id="…" imagePath="…" conceptType="…"/>` is written in the schema's order,
//! after the model's other children (EMF writes profiles last); a concept's `profiles` attribute
//! goes after its name and id.

use serde::{Deserialize, Serialize};

use super::create::attr;
use super::{CommandError, Tx, display_name, label_name, node_of, refuse, subject_of};
use crate::metamodel::{element_type, relationship_type};
use crate::model::{Model, RefKind};
use crate::schema;
use crate::xml::NodeId;

/// Archi's prefix for new specialization names (`ProfilesManagerDialog_13`).
const NEW_NAME: &str = "Specialization";

/// A specialization to import or to add on first use, by name and concept type, with an image
/// the session holds (see [`crate::Editor::add_image`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewProfile {
    pub name: String,
    pub concept_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
}

/// A repair the problems panel offers (`Repair` in `web/src/model.ts`), run as a command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Repair {
    /// Remove the ids in a concept's `profiles` that name no specialization.
    RemoveProfileReferences { concept: String },
    /// Keep a concept's first specialization only.
    KeepFirstProfile { concept: String },
    /// Remove the specializations of a concept that are for another concept type.
    RemoveMismatchedProfiles { concept: String },
    /// Give every concept that has `remove` the specialization `keep` instead, then delete
    /// `remove` (two specializations with the same name and type).
    MergeProfiles { keep: String, remove: String },
    /// Delete an unused specialization.
    DeleteProfile { profile: String },
    /// Choose an image for a specialization whose image the file does not hold: the app asks
    /// for a file, adds it and sets it (`SetProfileImage`); not a command by itself.
    ChooseImage { profile: String },
}

/// A concept type a specialization can narrow: an element or relationship type. Returns
/// whether it can have an image (elements other than a Junction).
fn concept_type(ty: &str) -> Result<bool, CommandError> {
    if let Some(e) = element_type(ty) {
        return Ok(e.name != "Junction");
    }
    if relationship_type(ty).is_some() {
        return Ok(false);
    }
    refuse(format!(
        "{ty} is not an ArchiMate element or relationship type"
    ))
}

/// A type's label for messages ("Node", "Flow relationship").
fn type_label(ty: &str) -> String {
    element_type(ty)
        .map(|e| e.label.to_string())
        .or_else(|| relationship_type(ty).map(|r| format!("{} relationship", r.label)))
        .unwrap_or_else(|| ty.to_string())
}

impl Model {
    /// The specialization with this name (ignoring case) for this concept type, as Archi finds
    /// it: the first in file order.
    pub fn profile_by_name(&self, name: &str, concept_type: &str) -> Option<NodeId> {
        let name = name.to_lowercase();
        self.profiles.iter().map(|p| p.node).find(|&p| {
            self.doc().attr(p, "conceptType").as_deref() == Some(concept_type)
                && self.name_of(p).to_lowercase() == name
        })
    }

    /// The concepts that have a specialization, in file order, each once.
    pub fn profile_users(&self, profile: NodeId) -> Vec<NodeId> {
        let mut out: Vec<NodeId> = self
            .referrers(profile)
            .iter()
            .filter(|r| r.kind == RefKind::Profile)
            .map(|r| r.from)
            .collect();
        out.dedup();
        out
    }

    /// Archi's name for a new specialization of `concept_type`: "Specialization 1", or the next
    /// number that is free.
    pub fn new_profile_name(&self, concept_type: &str) -> String {
        (1..)
            .map(|n| format!("{NEW_NAME} {n}"))
            .find(|n| self.profile_by_name(n, concept_type).is_none())
            .expect("a free name")
    }
}

/// A specialization by id, refused for anything else.
fn profile_of(tx: &Tx, id: &str) -> Result<NodeId, CommandError> {
    let node = node_of(tx.m, id)?;
    if !tx.m.is_profile(node) {
        return refuse(format!("{id} is not a specialization"));
    }
    Ok(node)
}

/// The concept a command is about (a diagram object or connection stands for what it shows).
pub(super) fn concept_of(tx: &Tx, id: &str) -> Result<(NodeId, &'static str), CommandError> {
    let node = subject_of(tx.m, node_of(tx.m, id)?);
    match tx.m.concept_type(node) {
        Some(ty) => Ok((node, ty)),
        None => refuse(format!(
            "{} is not an element or relationship",
            display_name(tx.m, node)
        )),
    }
}

/// A name as Archi takes it: one line, not blank.
fn valid_name(name: &str) -> Result<String, CommandError> {
    let one_line: String = name
        .chars()
        .map(|c| if matches!(c, '\r' | '\n') { ' ' } else { c })
        .collect();
    if one_line.trim().is_empty() {
        return refuse("A specialization needs a name");
    }
    Ok(one_line)
}

fn refuse_taken(name: &str, ty: &str) -> Result<(), CommandError> {
    refuse(format!(
        "There is already a specialization “{name}” for {}",
        type_label(ty)
    ))
}

/// The raw ids in a concept's `profiles` attribute.
fn profile_ids(tx: &Tx, concept: NodeId) -> Vec<String> {
    tx.doc()
        .attr_raw(concept, "profiles")
        .unwrap_or("")
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

/// Writes a concept's `profiles` list; an empty list removes the attribute (EMF writes none).
fn put_profile_ids(tx: &mut Tx, concept: NodeId, ids: &[String]) -> Result<(), CommandError> {
    let value = (!ids.is_empty()).then(|| ids.join(" "));
    tx.put_attr(concept, "profiles", value.as_deref())
}

/// A specialization's concept type (`Node`).
fn type_of(tx: &Tx, profile: NodeId) -> String {
    tx.doc()
        .attr(profile, "conceptType")
        .unwrap_or_default()
        .into_owned()
}

/// A node's id.
fn id_of(tx: &Tx, node: NodeId) -> String {
    tx.m.id(node).unwrap_or_default().into_owned()
}

/// The quoted name of a specialization, for labels.
fn quoted(tx: &Tx, profile: NodeId) -> String {
    format!("“{}”", tx.m.name_of(profile))
}

/// Gives `concept` exactly the specialization `profile` (Archi's `SetProfileCommand`),
/// refused when the specialization is for another concept type.
pub(super) fn assign(tx: &mut Tx, concept: NodeId, profile: NodeId) -> Result<(), CommandError> {
    let ty = tx.m.concept_type(concept).unwrap_or_default();
    let wants = type_of(tx, profile);
    if wants != ty {
        return refuse(format!(
            "“{}” is a specialization of {}, not of {}",
            tx.m.name_of(profile),
            type_label(&wants),
            type_label(ty)
        ));
    }
    put_profile_ids(tx, concept, &[id_of(tx, profile)])
}

/// The specialization `id` names, for a concept being created.
pub(super) fn profile_for_new(tx: &Tx, id: Option<&str>) -> Result<Option<NodeId>, CommandError> {
    id.map(|id| profile_of(tx, id)).transpose()
}

/// Writes a new `<profile>` after the model's others and returns it. The caller checks the
/// name, the type and the image.
fn insert_profile(
    tx: &mut Tx,
    name: &str,
    ty: &str,
    image: Option<&str>,
) -> Result<NodeId, CommandError> {
    let id = tx.new_id();
    let mut xml = String::from("<profile");
    xml.push_str(&attr("name", name));
    xml.push_str(&attr("id", &id));
    if let Some(image) = image {
        xml.push_str(&attr("imagePath", image));
    }
    xml.push_str(&attr("conceptType", ty));
    xml.push_str("/>");
    let root = tx.doc().root();
    let before = schema::class_of(tx.doc(), root)
        .and_then(|c| schema::child_before(tx.doc(), root, c, "profile"));
    let profile = tx.insert_xml(root, before, &xml)?;
    tx.created().profiles.push(id);
    Ok(profile)
}

/// The model's specialization named `p.name` (ignoring case) for `p.concept_type`, or, when it
/// has none, a new one with `p`'s image (an image only where the type can show one). Returns it
/// and whether it was added.
pub(super) fn find_or_add(tx: &mut Tx, p: &NewProfile) -> Result<(NodeId, bool), CommandError> {
    let can_image = concept_type(&p.concept_type)?;
    let name = valid_name(&p.name)?;
    if let Some(existing) = tx.m.profile_by_name(&name, &p.concept_type) {
        return Ok((existing, false));
    }
    let image = p.image.as_deref().filter(|i| can_image && !i.is_empty());
    Ok((insert_profile(tx, &name, &p.concept_type, image)?, true))
}

/// Imports specializations: each one the model does not have by name and type is appended
/// with a new id; those it has are left untouched. Refused when none is new.
pub fn import(tx: &mut Tx, profiles: &[NewProfile]) -> Result<(), CommandError> {
    let mut added = Vec::new();
    for p in profiles {
        let (node, new) = find_or_add(tx, p)?;
        if new {
            added.push(node);
        }
    }
    tx.label(match added.as_slice() {
        [] => return refuse("The model already has these specializations"),
        [one] => format!("Import specialization {}", quoted(tx, *one)),
        many => format!("Import {} specializations", many.len()),
    });
    Ok(())
}

pub fn create(
    tx: &mut Tx,
    name: Option<&str>,
    ty: &str,
    image: Option<&str>,
    assign_to: Option<&str>,
) -> Result<(), CommandError> {
    let can_image = concept_type(ty)?;
    let name = match name {
        Some(n) => valid_name(n)?,
        None => tx.m.new_profile_name(ty),
    };
    if tx.m.profile_by_name(&name, ty).is_some() {
        refuse_taken(&name, ty)?;
    }
    let image = image.filter(|i| !i.is_empty());
    if image.is_some() && !can_image {
        return refuse(format!(
            "A specialization of {} has no image",
            type_label(ty)
        ));
    }
    let target = assign_to.map(|c| concept_of(tx, c)).transpose()?;
    let profile = insert_profile(tx, &name, ty, image)?;
    if let Some((concept, _)) = target {
        assign(tx, concept, profile)?;
    }
    tx.label(format!("Create specialization “{name}”"));
    Ok(())
}

pub fn rename(tx: &mut Tx, id: &str, name: &str) -> Result<(), CommandError> {
    let profile = profile_of(tx, id)?;
    let name = valid_name(name)?;
    let old = tx.m.name_of(profile);
    let ty = type_of(tx, profile);
    // Archi allows a change of case of its own name.
    if old.to_lowercase() != name.to_lowercase() && tx.m.profile_by_name(&name, &ty).is_some() {
        refuse_taken(&name, &ty)?;
    }
    tx.put_attr(profile, "name", Some(&name))?;
    tx.label(format!("Rename specialization “{old}” to “{name}”"));
    Ok(())
}

/// Sets (or, with `None`, removes) a specialization's image, an entry the session holds.
pub fn set_image(tx: &mut Tx, id: &str, image: Option<&str>) -> Result<(), CommandError> {
    let profile = profile_of(tx, id)?;
    let ty = type_of(tx, profile);
    let image = image.filter(|i| !i.is_empty());
    if image.is_some() && !concept_type(&ty).unwrap_or(false) {
        return refuse(format!(
            "A specialization of {} has no image",
            type_label(&ty)
        ));
    }
    tx.put_attr(profile, "imagePath", image)?;
    let what = quoted(tx, profile);
    tx.label(match image {
        Some(_) => format!("Change the image of specialization {what}"),
        None => format!("Remove the image of specialization {what}"),
    });
    Ok(())
}

/// Removes `profile` from every concept that has it, then deletes it (Archi's rule).
fn remove_profile(tx: &mut Tx, profile: NodeId) -> Result<(), CommandError> {
    let id = id_of(tx, profile);
    for concept in tx.m.profile_users(profile) {
        let kept: Vec<String> = profile_ids(tx, concept)
            .into_iter()
            .filter(|p| *p != id)
            .collect();
        put_profile_ids(tx, concept, &kept)?;
    }
    tx.detach(profile)
}

pub fn delete(tx: &mut Tx, id: &str) -> Result<(), CommandError> {
    let profile = profile_of(tx, id)?;
    let label = format!("Delete specialization {}", quoted(tx, profile));
    remove_profile(tx, profile)?;
    tx.label(label);
    Ok(())
}

/// Gives a concept exactly one specialization, or none (Archi's `SetProfileCommand`).
pub fn set_concept(tx: &mut Tx, concept: &str, profile: Option<&str>) -> Result<(), CommandError> {
    let (node, _) = concept_of(tx, concept)?;
    let what = label_name(tx.m, node, false);
    match profile {
        Some(p) => {
            let profile = profile_of(tx, p)?;
            assign(tx, node, profile)?;
            let name = quoted(tx, profile);
            tx.label(format!("Set the specialization of {what} to {name}"));
        }
        None => {
            put_profile_ids(tx, node, &[])?;
            tx.label(format!("Remove the specialization of {what}"));
        }
    }
    Ok(())
}

pub fn repair(tx: &mut Tx, repair: &Repair) -> Result<(), CommandError> {
    // Keeps the ids of a concept's list that `keep` accepts (given the specialization each
    // names, if any).
    let keep_profiles = |tx: &mut Tx, concept: &str, keep: &dyn Fn(&Tx, Option<NodeId>) -> bool| {
        let (node, _) = concept_of(tx, concept)?;
        let kept: Vec<String> = profile_ids(tx, node)
            .into_iter()
            .filter(|id| keep(tx, tx.m.by_id(id).filter(|&p| tx.m.is_profile(p))))
            .collect();
        put_profile_ids(tx, node, &kept)?;
        Ok::<NodeId, CommandError>(node)
    };
    match repair {
        Repair::RemoveProfileReferences { concept } => {
            let node = keep_profiles(tx, concept, &|_, p| p.is_some())?;
            let what = label_name(tx.m, node, false);
            tx.label(format!("Remove missing specializations from {what}"));
        }
        Repair::KeepFirstProfile { concept } => {
            let (node, _) = concept_of(tx, concept)?;
            let first: Vec<String> =
                tx.m.primary_profile(node)
                    .map(|p| id_of(tx, p))
                    .into_iter()
                    .collect();
            put_profile_ids(tx, node, &first)?;
            let what = label_name(tx.m, node, false);
            tx.label(format!("Keep the first specialization of {what}"));
        }
        Repair::RemoveMismatchedProfiles { concept } => {
            let (_, ty) = concept_of(tx, concept)?;
            let node = keep_profiles(tx, concept, &|tx, p| p.is_none_or(|p| type_of(tx, p) == ty))?;
            let what = label_name(tx.m, node, false);
            tx.label(format!("Remove the wrong specialization from {what}"));
        }
        Repair::MergeProfiles { keep, remove } => {
            let (k, r) = (profile_of(tx, keep)?, profile_of(tx, remove)?);
            if k == r {
                return refuse("A specialization cannot be merged into itself");
            }
            if type_of(tx, k) != type_of(tx, r) {
                return refuse("Only specializations of the same type can be merged");
            }
            let (keep_id, remove_id) = (keep.to_string(), remove.to_string());
            for concept in tx.m.profile_users(r) {
                let mut ids: Vec<String> = Vec::new();
                for id in profile_ids(tx, concept) {
                    let id = if id == remove_id { keep_id.clone() } else { id };
                    if !ids.contains(&id) {
                        ids.push(id);
                    }
                }
                put_profile_ids(tx, concept, &ids)?;
            }
            tx.detach(r)?;
            let name = quoted(tx, k);
            tx.label(format!("Merge the specializations named {name}"));
        }
        Repair::DeleteProfile { profile } => delete(tx, profile)?,
        Repair::ChooseImage { .. } => {
            return refuse("Choose an image file for the specialization");
        }
    }
    Ok(())
}
