//! What is wrong with a model: the problems panel and `strata check`.
//!
//! - Errors: relationships ArchiMate 3.2 does not allow ([`crate::rules`], the check of Archi's
//!   "Illegal relation" validator, `InvalidRelationsChecker`, which also covers its
//!   `JunctionsChecker`), references to missing ids, ids used twice, relationships without an
//!   end, connections whose ends do not show their relationship's ends or that their target
//!   does not list in `targetConnections`, and concepts or views outside the folder Archi
//!   expects. Archi's `ModelChecker` refuses to open a model with most of these.
//! - Notes: empty views (Archi's `EmptyViewsChecker` advice).
//! - Specializations, each with a repair the app offers ([`Fix`]): a reference to a missing
//!   specialization and one of another concept type (errors: Archi's `ModelChecker` refuses
//!   both), more than one on a concept (Archi's UI uses only the first), two with the same name
//!   and type, an image the file does not hold (warnings), and an unused one (a note).
//!
//! Lines are counted in the document as it would be saved now, so they stay right after edits.

use serde::Serialize;

use crate::commands::{Repair, display_name};
use crate::metamodel::{FolderType, element_type};
use crate::model::{Model, RefKind, ViewKind};
use crate::query::ItemKind;
use crate::xml::NodeId;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Severity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProblemKind {
    /// A relationship ArchiMate 3.2 does not allow.
    InvalidRelationship,
    DanglingReference,
    DuplicateId,
    /// A relationship without a source or target attribute.
    MissingEnd,
    /// A connection whose ends do not show its relationship's ends.
    ConnectionEnds,
    /// A connection missing from its target's `targetConnections`, or a listed id that does not
    /// end there.
    TargetConnections,
    /// A concept or view outside the top-level folder Archi keeps it in.
    WrongFolder,
    EmptyView,
    /// A concept with more than one specialization.
    ProfileCount,
    /// A concept whose specialization is for another concept type.
    ProfileType,
    /// Two specializations with the same name (ignoring case) and concept type.
    DuplicateProfile,
    /// A specialization image the file does not hold.
    ProfileImage,
    UnusedProfile,
}

/// A repair for a problem: what the app's button says, and what it runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Fix {
    pub label: &'static str,
    pub repair: Repair,
}

/// One problem (`Problem` in `web/src/model.ts`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    pub kind: ProblemKind,
    pub severity: Severity,
    pub message: String,
    /// The item to reveal: a concept, view, diagram object or connection.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// The view `id` is drawn in, for diagram objects and connections.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// Line in the file as it would be saved now, 1-based.
    pub line: usize,
    /// What repairs it, when the app can.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fix: Option<Fix>,
    #[serde(skip)]
    node: Option<NodeId>,
}

/// The validator's findings (`Report` in `web/src/model.ts`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Errors first, then warnings and notes, each in file order.
    pub problems: Vec<Problem>,
    /// Relationships checked against ArchiMate 3.2's rules.
    pub relationships: usize,
    pub errors: usize,
    pub warnings: usize,
    pub infos: usize,
}

impl Report {
    pub fn has_errors(&self) -> bool {
        self.errors > 0
    }
}

struct Collect<'a> {
    m: &'a Model,
    out: Vec<Problem>,
}

impl Collect<'_> {
    fn push(&mut self, kind: ProblemKind, severity: Severity, node: NodeId, message: String) {
        let m = self.m;
        let doc = m.doc();
        let part = matches!(doc.name(node), "child" | "sourceConnection");
        let view = part
            .then(|| {
                doc.ancestors(node)
                    .find(|&a| doc.name(a) == "element")
                    .and_then(|v| m.id(v).map(|s| s.into_owned()))
            })
            .flatten();
        self.out.push(Problem {
            kind,
            severity,
            message,
            id: m.id(node).map(|s| s.into_owned()),
            view,
            line: 0,
            fix: None,
            node: Some(node),
        });
    }

    /// Like [`Collect::push`], with a repair.
    fn push_fix(
        &mut self,
        kind: ProblemKind,
        severity: Severity,
        node: NodeId,
        message: String,
        fix: Fix,
    ) {
        self.push(kind, severity, node, message);
        self.out.last_mut().expect("pushed").fix = Some(fix);
    }
}

/// "Connection in “View”" or "Diagram object 123", for messages about diagram parts.
fn part_label(m: &Model, node: NodeId) -> String {
    let doc = m.doc();
    let holder = match doc.name(node) {
        "child" => "An object",
        "sourceConnection" => "A connection",
        _ => return display_name(m, node),
    };
    match doc.ancestors(node).find(|&a| doc.name(a) == "element") {
        Some(v) => {
            let name = m.name_of(v);
            if name.is_empty() {
                format!("{holder} in an unnamed view")
            } else {
                format!("{holder} in “{name}”")
            }
        }
        None => holder.to_string(),
    }
}

impl Model {
    /// Validates the model: every problem, with counts. Every specialization image counts as
    /// held (see [`Model::validate_with`]).
    pub fn validate(&self) -> Report {
        self.validate_with(&|_| true)
    }

    /// Validates the model, with `has_image` telling which images the file holds.
    pub fn validate_with(&self, has_image: &dyn Fn(&str) -> bool) -> Report {
        let mut c = Collect {
            m: self,
            out: Vec::new(),
        };
        self.check_references(&mut c);
        self.check_profiles(&mut c, has_image);
        let relationships = self.check_relationships(&mut c);
        self.check_connections(&mut c);
        self.check_folders(&mut c);
        for v in &self.views {
            let doc = self.doc();
            if v.kind == ViewKind::Archimate
                && !doc.elements(v.node).any(|n| doc.name(n) == "child")
            {
                c.push(
                    ProblemKind::EmptyView,
                    Severity::Info,
                    v.node,
                    format!("{} is empty", display_name(self, v.node)),
                );
            }
        }
        let mut problems = c.out;
        let nodes: Vec<NodeId> = problems.iter().filter_map(|p| p.node).collect();
        if !nodes.is_empty() {
            let lines = self.doc().lines_of(&nodes);
            for (p, line) in problems.iter_mut().zip(lines) {
                p.line = line;
            }
        }
        problems.sort_by_key(|p| (p.severity, p.line));
        let count = |s| problems.iter().filter(|p| p.severity == s).count();
        Report {
            errors: count(Severity::Error),
            warnings: count(Severity::Warning),
            infos: count(Severity::Info),
            problems,
            relationships,
        }
    }

    fn check_references(&self, c: &mut Collect) {
        for (from, kind, missing) in &self.dangling {
            let what = match kind {
                RefKind::Source => "source",
                RefKind::Target => "target",
                RefKind::Element => "element",
                RefKind::Relationship => "relationship",
                RefKind::ViewReference => "referenced view",
                RefKind::ConnectionSource => "connection source",
                RefKind::ConnectionTarget => "connection target",
                RefKind::Profile => "specialization",
            };
            let label = match self.doc().name(*from) {
                "child" | "sourceConnection" => part_label(self, *from),
                _ => {
                    let holder = match self.item_kind(*from) {
                        Some(ItemKind::Relationship) => "Relationship",
                        Some(ItemKind::View) => "View",
                        _ => "Element",
                    };
                    let name = self.name_of(*from);
                    if name.is_empty() {
                        self.id(*from)
                            .map(|i| format!("{holder} {i}"))
                            .unwrap_or_else(|| holder.to_string())
                    } else {
                        format!("{holder} “{name}”")
                    }
                }
            };
            let message = format!("{label} refers to a missing {what} ({missing})");
            match (kind, self.id(*from)) {
                (RefKind::Profile, Some(concept)) => c.push_fix(
                    ProblemKind::DanglingReference,
                    Severity::Error,
                    *from,
                    message,
                    Fix {
                        label: "Remove reference",
                        repair: Repair::RemoveProfileReferences {
                            concept: concept.into_owned(),
                        },
                    },
                ),
                _ => c.push(
                    ProblemKind::DanglingReference,
                    Severity::Error,
                    *from,
                    message,
                ),
            }
        }
        for (id, nodes) in self.duplicates() {
            let lines = self.doc().lines_of(&nodes);
            c.push(
                ProblemKind::DuplicateId,
                Severity::Error,
                nodes[0],
                format!(
                    "The id {} is used {} times (lines {})",
                    crate::xml::decode(&id, true),
                    nodes.len(),
                    lines
                        .iter()
                        .map(|l| l.to_string())
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
            );
        }
    }

    fn check_profiles(&self, c: &mut Collect, has_image: &dyn Fn(&str) -> bool) {
        let doc = self.doc();
        let concepts = self
            .elements
            .iter()
            .map(|e| (e.node, e.ty.name))
            .chain(self.relationships.iter().map(|r| (r.node, r.ty.name)));
        let mut concepts: Vec<(NodeId, &str)> = concepts.collect();
        concepts.sort_unstable_by_key(|&(n, _)| n);
        for (node, ty) in concepts {
            let Some(list) = doc.attr_raw(node, "profiles") else {
                continue;
            };
            let Some(id) = self.id(node).map(|s| s.into_owned()) else {
                continue;
            };
            let what = display_name(self, node);
            let mut valid = 0;
            let mut wrong: Vec<String> = Vec::new();
            for raw in list.split_whitespace() {
                match self.by_id(raw) {
                    Some(p) if self.is_profile(p) => {
                        valid += 1;
                        let wants = doc.attr(p, "conceptType").unwrap_or_default();
                        if wants != ty {
                            wrong.push(format!("“{}” ({wants})", self.name_of(p)));
                        }
                    }
                    // A missing id is reported as a dangling reference.
                    None => {}
                    Some(_) => c.push_fix(
                        ProblemKind::DanglingReference,
                        Severity::Error,
                        node,
                        format!("{what} refers to {raw} as a specialization, which it is not"),
                        Fix {
                            label: "Remove reference",
                            repair: Repair::RemoveProfileReferences {
                                concept: id.clone(),
                            },
                        },
                    ),
                }
            }
            if !wrong.is_empty() {
                c.push_fix(
                    ProblemKind::ProfileType,
                    Severity::Error,
                    node,
                    format!(
                        "{what} is a {ty} but has the specialization {} of another type",
                        wrong.join(", ")
                    ),
                    Fix {
                        label: "Remove specialization",
                        repair: Repair::RemoveMismatchedProfiles {
                            concept: id.clone(),
                        },
                    },
                );
            }
            if valid > 1 {
                c.push_fix(
                    ProblemKind::ProfileCount,
                    Severity::Warning,
                    node,
                    format!("{what} has {valid} specializations; Archi uses only the first"),
                    Fix {
                        label: "Keep first",
                        repair: Repair::KeepFirstProfile { concept: id },
                    },
                );
            }
        }
        let mut seen: Vec<(String, String, NodeId)> = Vec::new();
        for p in self.profiles.iter().map(|p| p.node) {
            let Some(id) = self.id(p).map(|s| s.into_owned()) else {
                continue;
            };
            let name = self.name_of(p);
            let ty = doc.attr(p, "conceptType").unwrap_or_default().into_owned();
            let key = (name.to_lowercase(), ty.clone());
            match seen.iter().find(|s| (&s.0, &s.1) == (&key.0, &key.1)) {
                Some(&(_, _, first)) => c.push_fix(
                    ProblemKind::DuplicateProfile,
                    Severity::Warning,
                    p,
                    format!("Two specializations of {ty} are named “{name}”"),
                    Fix {
                        label: "Merge into one",
                        repair: Repair::MergeProfiles {
                            keep: self.id(first).map(|s| s.into_owned()).unwrap_or_default(),
                            remove: id.clone(),
                        },
                    },
                ),
                None => seen.push((key.0, key.1, p)),
            }
            if let Some(image) = doc.attr(p, "imagePath").filter(|i| !i.is_empty())
                && !has_image(&image)
            {
                c.push_fix(
                    ProblemKind::ProfileImage,
                    Severity::Warning,
                    p,
                    format!("The image of specialization “{name}” ({image}) is not in the file"),
                    Fix {
                        label: "Choose image",
                        repair: Repair::ChooseImage {
                            profile: id.clone(),
                        },
                    },
                );
            }
            if self.profile_users(p).is_empty() {
                c.push_fix(
                    ProblemKind::UnusedProfile,
                    Severity::Info,
                    p,
                    format!("Specialization “{name}” ({ty}) is not used"),
                    Fix {
                        label: "Delete",
                        repair: Repair::DeleteProfile { profile: id },
                    },
                );
            }
        }
    }

    /// Checks every relationship against the rules; returns how many were checked.
    fn check_relationships(&self, c: &mut Collect) -> usize {
        let doc = self.doc();
        let mut checked = 0;
        for r in &self.relationships {
            let (Some(s), Some(t)) = (r.source, r.target) else {
                // A missing id is reported as a dangling reference; a missing attribute here.
                for end in ["source", "target"] {
                    if doc.attr_raw(r.node, end).is_none() {
                        let name = self.name_of(r.node);
                        let what = if name.is_empty() {
                            format!("A {} relationship", r.ty.label)
                        } else {
                            format!("{} “{name}”", r.ty.label)
                        };
                        c.push(
                            ProblemKind::MissingEnd,
                            Severity::Error,
                            r.node,
                            format!("{what} has no {end}"),
                        );
                    }
                }
                continue;
            };
            checked += 1;
            if let Err(refusal) = self.relationship_verdict(s, t, r.ty) {
                let named = self.name_of(r.node);
                let what = if named.is_empty() {
                    r.ty.label.to_string()
                } else {
                    format!("{} “{named}”", r.ty.label)
                };
                c.push(
                    ProblemKind::InvalidRelationship,
                    Severity::Error,
                    r.node,
                    format!(
                        "{what} from {} to {}: {}",
                        display_name(self, s),
                        display_name(self, t),
                        self.explain(refusal, r.ty, s, t)
                    ),
                );
            }
        }
        checked
    }

    fn check_connections(&self, c: &mut Collect) {
        let doc = self.doc();
        let shown = |part: NodeId| {
            self.object(part)
                .and_then(|o| o.target)
                .or_else(|| self.connection(part).and_then(|c| c.relationship))
        };
        for conn in &self.connections {
            let id = doc.attr_raw(conn.node, "id").unwrap_or("");
            if let (Some(rel), Some(s), Some(t)) = (conn.relationship, conn.source, conn.target)
                && let Some(r) = self.relationship(rel)
            {
                let (ss, ts) = (shown(s), shown(t));
                if ss != r.source || ts != r.target {
                    let name = |n: Option<NodeId>| {
                        n.map_or("nothing".to_string(), |n| display_name(self, n))
                    };
                    c.push(
                        ProblemKind::ConnectionEnds,
                        Severity::Error,
                        conn.node,
                        format!(
                            "{} draws {} from {} to {}, but its ends show {} and {}",
                            part_label(self, conn.node),
                            r.ty.label,
                            name(r.source),
                            name(r.target),
                            name(ss),
                            name(ts)
                        ),
                    );
                }
            }
            if let Some(t) = conn.target {
                let listed = doc.attr_raw(t, "targetConnections").unwrap_or("");
                if !listed.split_whitespace().any(|x| x == id) {
                    let on = if doc.name(t) == "sourceConnection" {
                        "a connection"
                    } else {
                        "an object"
                    };
                    c.push(
                        ProblemKind::TargetConnections,
                        Severity::Error,
                        conn.node,
                        format!(
                            "{} ends on {on} whose targetConnections does not list it",
                            part_label(self, conn.node)
                        ),
                    );
                }
            }
        }
        let parts = self
            .objects
            .iter()
            .map(|o| o.node)
            .chain(self.connections.iter().map(|c| c.node));
        for node in parts {
            let Some(list) = doc.attr_raw(node, "targetConnections") else {
                continue;
            };
            for listed in list.split_whitespace() {
                let ok = self
                    .by_id(listed)
                    .and_then(|n| self.connection(n))
                    .is_some_and(|c| c.target == Some(node));
                // A missing id is already a dangling reference only for indexed attributes,
                // which targetConnections is not.
                if !ok {
                    c.push(
                        ProblemKind::TargetConnections,
                        Severity::Error,
                        node,
                        format!(
                            "{} lists {listed} in targetConnections, but no connection with that id ends there",
                            part_label(self, node)
                        ),
                    );
                }
            }
        }
    }

    fn check_folders(&self, c: &mut Collect) {
        let doc = self.doc();
        let root = doc.root();
        let top = |n: NodeId| {
            doc.ancestors(n)
                .filter(|&a| doc.name(a) == "folder" && doc.parent(a) == Some(root))
                .last()
        };
        let mut check = |node: NodeId, want: &str, what: &str| {
            let Some(f) = top(node) else { return };
            if doc.attr_raw(f, "type") != Some(want) {
                c.push(
                    ProblemKind::WrongFolder,
                    Severity::Error,
                    node,
                    format!(
                        "{} is in the “{}” folder; Archi keeps {what} in the {} folder",
                        display_name(self, node),
                        self.name_of(f),
                        folder_label(want)
                    ),
                );
            }
        };
        for e in &self.elements {
            let ty = element_type(e.ty.name).expect("an element type");
            check(e.node, ty.folder.as_str(), &format!("{}s", ty.label));
        }
        for r in &self.relationships {
            check(r.node, FolderType::Relations.as_str(), "relationships");
        }
        for v in &self.views {
            check(v.node, "diagrams", "views");
        }
    }
}

fn folder_label(ty: &str) -> &'static str {
    match ty {
        "strategy" => "Strategy",
        "business" => "Business",
        "application" => "Application",
        "technology" => "Technology & Physical",
        "motivation" => "Motivation",
        "implementation_migration" => "Implementation & Migration",
        "other" => "Other",
        "relations" => "Relations",
        "diagrams" => "Views",
        _ => "expected",
    }
}

/// Attributes the validator never reads, wherever they are: appearance and relationship
/// details that cannot make a model invalid or change a message.
const UNCHECKED_ATTRS: &[&str] = &[
    "fillColor",
    "lineColor",
    "fontColor",
    "font",
    "alpha",
    "lineAlpha",
    "lineWidth",
    "textAlignment",
    "textPosition",
    "gradient",
    "iconColor",
    "imagePosition",
    "accessType",
    "strength",
    "directed",
    "viewpoint",
];

/// Whether applied primitives (each with its inverse, as [`crate::commands::delta`] takes them)
/// may change what [`Model::validate`] reports. Moving and resizing (attributes of `bounds`),
/// bendpoints, properties, appearance and documentation that keeps its line count cannot: they
/// change no reference, type, folder or name, and no line number. Anything else may.
pub fn may_change_report(m: &Model, pairs: &[(crate::xml::Edit, crate::xml::Edit)]) -> bool {
    use crate::xml::Edit;
    let doc = m.doc();
    let newlines = |s: &str| s.bytes().filter(|&b| b == b'\n').count();
    let attr_ok = |node: NodeId, attr: Option<crate::xml::Attr>| {
        if matches!(doc.name(node), "bounds" | "bendpoint" | "property") {
            return attr.is_none_or(|a| newlines(doc.str(a.full)) == 0);
        }
        attr.is_some_and(|a| {
            UNCHECKED_ATTRS.contains(&doc.attr_name(&a)) && newlines(doc.str(a.full)) == 0
        })
    };
    let neutral = |e: Edit, other: Edit| match e {
        Edit::SetAttr { node, attr, .. } | Edit::AddAttr { node, attr, .. } => {
            attr_ok(node, Some(attr))
        }
        // The removed attribute is the one its inverse adds back.
        Edit::RemoveAttr { node, .. } => match other {
            Edit::AddAttr { attr, .. } => attr_ok(node, Some(attr)),
            _ => attr_ok(node, None),
        },
        Edit::SetText { node, span } => {
            let Edit::SetText {
                span: other_span, ..
            } = other
            else {
                return false;
            };
            doc.parent(node)
                .is_some_and(|p| matches!(doc.name(p), "documentation" | "purpose"))
                && newlines(doc.str(span)) == newlines(doc.str(other_span))
        }
        Edit::InsertChild { .. } | Edit::RemoveChild { .. } => false,
    };
    !pairs.iter().all(|&(a, b)| neutral(a, b) && neutral(b, a))
}
