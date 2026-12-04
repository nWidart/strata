//! Property commands: add, edit, remove and reorder the `<property key value>` children of a
//! concept, view, folder, group, note or connection. An empty key or value is written as EMF
//! writes it: the attribute is left out.

use super::{CommandError, Tx, display_name, node_of, refuse, subject_of};
use crate::schema;
use crate::xml::{NodeId, escape_attr, xml_safe};

/// The item that holds the properties, checked to have them.
fn holder(tx: &Tx, id: &str) -> Result<NodeId, CommandError> {
    let node = subject_of(tx.m, node_of(tx.m, id)?);
    if !schema::class_of(tx.doc(), node).is_some_and(|c| c.child("property").is_some()) {
        return refuse(format!("{} has no properties", display_name(tx.m, node)));
    }
    Ok(node)
}

fn properties(tx: &Tx, node: NodeId) -> Vec<NodeId> {
    let doc = tx.doc();
    doc.elements(node)
        .filter(|&p| doc.name(p) == "property")
        .collect()
}

fn property_at(tx: &Tx, node: NodeId, index: usize) -> Result<NodeId, CommandError> {
    properties(tx, node)
        .get(index)
        .copied()
        .ok_or_else(|| CommandError(format!("there is no property {}", index + 1)))
}

/// Where a property inserted at `index` goes: before the property now at `index`, else before
/// the first child the schema writes after properties, else last.
fn insert_before(tx: &Tx, node: NodeId, index: usize) -> Option<NodeId> {
    let props = properties(tx, node);
    if let Some(&p) = props.get(index) {
        return Some(p);
    }
    let doc = tx.doc();
    schema::class_of(doc, node).and_then(|c| schema::child_before(doc, node, c, "property"))
}

fn property_xml(key: &str, value: &str) -> String {
    let mut xml = String::from("<property");
    for (name, v) in [("key", key), ("value", value)] {
        if !v.is_empty() {
            xml.push_str(&format!(" {name}=\"{}\"", escape_attr(&xml_safe(v), b'"')));
        }
    }
    xml.push_str("/>");
    xml
}

fn label_key(key: &str) -> String {
    if key.is_empty() {
        "property".into()
    } else {
        format!("property “{key}”")
    }
}

pub fn add(
    tx: &mut Tx,
    id: &str,
    index: Option<usize>,
    key: &str,
    value: &str,
) -> Result<(), CommandError> {
    let node = holder(tx, id)?;
    let count = properties(tx, node).len();
    let index = index.unwrap_or(count).min(count);
    let before = insert_before(tx, node, index);
    tx.insert_xml(node, before, &property_xml(key, value))?;
    tx.label(format!("Add {}", label_key(key)));
    Ok(())
}

pub fn set(
    tx: &mut Tx,
    id: &str,
    index: usize,
    key: &str,
    value: &str,
) -> Result<(), CommandError> {
    let node = holder(tx, id)?;
    let p = property_at(tx, node, index)?;
    tx.put_attr(p, "key", Some(key))?;
    tx.put_attr(p, "value", Some(value))?;
    tx.label(format!("Edit {}", label_key(key)));
    Ok(())
}

pub fn remove(tx: &mut Tx, id: &str, index: usize) -> Result<(), CommandError> {
    let node = holder(tx, id)?;
    let p = property_at(tx, node, index)?;
    let key = tx.doc().attr(p, "key").unwrap_or_default().into_owned();
    tx.detach(p)?;
    tx.label(format!("Remove {}", label_key(&key)));
    Ok(())
}

pub fn set_value(tx: &mut Tx, id: &str, key: &str, value: &str) -> Result<(), CommandError> {
    let node = holder(tx, id)?;
    let doc = tx.doc();
    let found = properties(tx, node)
        .iter()
        .position(|&p| doc.attr(p, "key").as_deref() == Some(key));
    match found {
        Some(i) if value.is_empty() => remove(tx, id, i),
        Some(i) => set(tx, id, i, key, value),
        None if value.is_empty() => Ok(()),
        None => add(tx, id, None, key, value),
    }
}

/// Moves the property at `from` to position `to` (both counted among the properties).
pub fn reorder(tx: &mut Tx, id: &str, from: usize, to: usize) -> Result<(), CommandError> {
    let node = holder(tx, id)?;
    let p = property_at(tx, node, from)?;
    let count = properties(tx, node).len();
    if to >= count {
        return refuse(format!("there is no property {}", to + 1));
    }
    if from == to {
        return Ok(());
    }
    tx.detach(p)?;
    let before = insert_before(tx, node, to);
    tx.attach(node, before, p)?;
    tx.label("Reorder properties");
    Ok(())
}
