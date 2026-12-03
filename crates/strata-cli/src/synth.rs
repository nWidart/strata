//! `strata gen`: a synthetic, valid model for performance tests, written as Archi writes it.
//! The same seed and sizes always give the same bytes.

use std::fmt::Write;

use strata_core::metamodel::FolderType;
use strata_core::xml::escape_attr;
use strata_core::{Aspect, ELEMENT_TYPES, ElementType};

/// xorshift64*: small, fast and deterministic; no dependency needed.
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Rng {
        Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }

    /// An Archi id: `id-` and 32 hex digits (`UUIDFactory`).
    fn id(&mut self) -> String {
        format!("id-{:016x}{:016x}", self.next(), self.next())
    }
}

pub struct Options {
    pub elements: usize,
    pub views: usize,
    pub seed: u64,
    /// Relationships per element (1.0 by default). Above 1, elements relate to several earlier
    /// elements of their view, for dense views in the canvas performance test.
    pub density: f64,
}

struct El {
    id: String,
    ty: &'static ElementType,
    name: String,
}

struct Rel {
    id: String,
    ty: &'static str,
    source: usize,
    target: usize,
}

const FOLDERS: [(&str, &str, Option<FolderType>); 9] = [
    ("Strategy", "strategy", Some(FolderType::Strategy)),
    ("Business", "business", Some(FolderType::Business)),
    ("Application", "application", Some(FolderType::Application)),
    (
        "Technology &amp; Physical",
        "technology",
        Some(FolderType::Technology),
    ),
    ("Motivation", "motivation", Some(FolderType::Motivation)),
    (
        "Implementation &amp; Migration",
        "implementation_migration",
        Some(FolderType::ImplementationMigration),
    ),
    ("Other", "other", Some(FolderType::Other)),
    ("Relations", "relations", None),
    ("Views", "diagrams", None),
];

/// What `generate` wrote, for checking the index against it.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Counts {
    pub elements: usize,
    pub relationships: usize,
    pub views: usize,
    pub diagram_objects: usize,
    pub groups: usize,
    pub notes: usize,
    pub connections: usize,
    pub bendpoints: usize,
}

pub fn generate(o: &Options) -> (String, Counts) {
    let mut rng = Rng::new(o.seed);
    let views = o.views.max(1);
    let types: Vec<_> = ELEMENT_TYPES
        .iter()
        .filter(|t| t.aspect != Aspect::Connector)
        .collect();
    let els: Vec<El> = (0..o.elements)
        .map(|i| {
            let ty = types[rng.below(types.len())];
            let name = if i % 17 == 0 {
                format!("R&D {} {i}", ty.label)
            } else {
                format!("{} {i}", ty.label)
            };
            El {
                id: rng.id(),
                ty,
                name,
            }
        })
        .collect();
    // Each element relates to an earlier one in the same view, so every relationship can be
    // drawn. Association is valid between any two elements; composition and aggregation
    // between two elements of the same type.
    let mut rels = Vec::new();
    for i in views..els.len() {
        // floor((k + 1) d) - floor(k d) relationships for the k-th element: d on average.
        let k = (i - views) as f64;
        let n = ((k + 1.0) * o.density).floor() - (k * o.density).floor();
        let mut used = Vec::new();
        for _ in 0..n as usize {
            let j = i - views * (1 + rng.below((i / views).min(8)));
            if used.contains(&j) {
                continue;
            }
            used.push(j);
            let ty = if els[i].ty == els[j].ty {
                ["CompositionRelationship", "AggregationRelationship"][rng.below(2)]
            } else {
                "AssociationRelationship"
            };
            rels.push(Rel {
                id: rng.id(),
                ty,
                source: i,
                target: j,
            });
        }
    }
    let mut c = Counts {
        elements: els.len(),
        relationships: rels.len(),
        views,
        ..Counts::default()
    };

    let mut out = String::with_capacity(o.elements * 900 + 4096);
    out.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    let _ = writeln!(
        out,
        "<archimate:model xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" \
         xmlns:archimate=\"http://www.archimatetool.com/archimate\" name=\"Synthetic {}\" \
         id=\"{}\" version=\"5.0.0\">",
        o.elements,
        rng.id()
    );
    for (label, ty, folder) in FOLDERS {
        let id = rng.id();
        let members: Vec<usize> = match folder {
            Some(f) => (0..els.len()).filter(|&i| els[i].ty.folder == f).collect(),
            None => Vec::new(),
        };
        let empty = members.is_empty() && folder.is_some();
        let _ = write!(out, "  <folder name=\"{label}\" id=\"{id}\" type=\"{ty}\"");
        if empty {
            out.push_str("/>\n");
            continue;
        }
        out.push_str(">\n");
        for i in members {
            element(&mut out, &els[i], i, &mut rng);
        }
        if ty == "relations" {
            for r in &rels {
                let _ = writeln!(
                    out,
                    "    <element xsi:type=\"archimate:{}\" id=\"{}\" source=\"{}\" target=\"{}\"/>",
                    r.ty, r.id, els[r.source].id, els[r.target].id
                );
            }
        }
        if ty == "diagrams" {
            for v in 0..views {
                view(&mut out, v, views, &els, &rels, &mut rng, &mut c);
            }
        }
        out.push_str("  </folder>\n");
    }
    out.push_str(
        "  <purpose>A synthetic model from strata gen, for performance tests.</purpose>\n",
    );
    out.push_str("</archimate:model>\n");
    (out, c)
}

fn element(out: &mut String, e: &El, i: usize, rng: &mut Rng) {
    let _ = write!(
        out,
        "    <element xsi:type=\"archimate:{}\" name=\"{}\" id=\"{}\"",
        e.ty.name,
        escape_attr(&e.name, b'"'),
        e.id
    );
    if !i.is_multiple_of(5) {
        out.push_str("/>\n");
        return;
    }
    out.push_str(">\n");
    let _ = writeln!(
        out,
        "      <documentation>Generated {} number {i}.&#xD;\nSecond line &amp; more.</documentation>",
        e.ty.label
    );
    let _ = writeln!(
        out,
        "      <property key=\"owner\" value=\"team-{}\"/>",
        rng.below(40)
    );
    out.push_str("    </element>\n");
}

/// A view with every `views`th element: a group holding the first four, a note, the rest in a
/// grid, and a connection for each relationship.
fn view(
    out: &mut String,
    v: usize,
    views: usize,
    els: &[El],
    rels: &[Rel],
    rng: &mut Rng,
    c: &mut Counts,
) {
    let members: Vec<usize> = (v..els.len()).step_by(views).collect();
    let obj_ids: Vec<String> = members.iter().map(|_| rng.id()).collect();
    let slot = |i: usize| members.binary_search(&i).ok();
    // Connections by source slot, and the ids each target slot lists in `targetConnections`.
    let mut outgoing: Vec<Vec<(String, usize, &Rel)>> = vec![Vec::new(); members.len()];
    let mut incoming: Vec<Vec<String>> = vec![Vec::new(); members.len()];
    for r in rels {
        if let (Some(s), Some(t)) = (slot(r.source), slot(r.target)) {
            let id = rng.id();
            incoming[t].push(id.clone());
            outgoing[s].push((id, t, r));
        }
    }
    let _ = writeln!(
        out,
        "    <element xsi:type=\"archimate:ArchimateDiagramModel\" name=\"View {v}\" id=\"{}\">",
        rng.id()
    );
    let grouped = members.len().min(4);
    let object = |out: &mut String,
                  k: usize,
                  indent: &str,
                  x: i32,
                  y: i32,
                  rng: &mut Rng,
                  c: &mut Counts| {
        let _ = write!(
            out,
            "{indent}<child xsi:type=\"archimate:DiagramObject\" id=\"{}\"",
            obj_ids[k]
        );
        if !incoming[k].is_empty() {
            let _ = write!(out, " targetConnections=\"{}\"", incoming[k].join(" "));
        }
        let _ = writeln!(out, " archimateElement=\"{}\">", els[members[k]].id);
        let _ = writeln!(
            out,
            "{indent}  <bounds x=\"{x}\" y=\"{y}\" width=\"120\" height=\"55\"/>"
        );
        for (id, t, r) in &outgoing[k] {
            let _ = write!(
                out,
                "{indent}  <sourceConnection xsi:type=\"archimate:Connection\" id=\"{id}\" source=\"{}\" target=\"{}\" archimateRelationship=\"{}\"",
                obj_ids[k], obj_ids[*t], r.id
            );
            c.connections += 1;
            if rng.below(10) == 0 {
                let _ = writeln!(
                    out,
                    ">\n{indent}    <bendpoint startX=\"{}\" startY=\"{}\" endX=\"-{}\" endY=\"-{}\"/>\n{indent}  </sourceConnection>",
                    rng.below(200),
                    rng.below(200),
                    rng.below(200),
                    rng.below(200)
                );
                c.bendpoints += 1;
            } else {
                out.push_str("/>\n");
            }
        }
        let _ = writeln!(out, "{indent}</child>");
        c.diagram_objects += 1;
    };
    if grouped > 0 {
        let _ = writeln!(
            out,
            "      <child xsi:type=\"archimate:Group\" id=\"{}\" name=\"Group {v}\" textAlignment=\"1\">",
            rng.id()
        );
        out.push_str("        <bounds x=\"12\" y=\"12\" width=\"600\" height=\"120\"/>\n");
        for k in 0..grouped {
            object(out, k, "        ", 12 + 144 * k as i32, 36, rng, c);
        }
        out.push_str("      </child>\n");
        c.groups += 1;
    }
    for k in grouped..members.len() {
        let n = (k - grouped) as i32;
        object(
            out,
            k,
            "      ",
            12 + 144 * (n % 12),
            156 + 84 * (n / 12),
            rng,
            c,
        );
    }
    let _ = writeln!(
        out,
        "      <child xsi:type=\"archimate:Note\" id=\"{}\" textAlignment=\"1\">\n        <bounds x=\"636\" y=\"12\" width=\"185\" height=\"80\"/>\n        <content>Generated view {v}</content>\n      </child>",
        rng.id()
    );
    c.notes += 1;
    out.push_str("    </element>\n");
}

#[cfg(test)]
mod tests {
    use super::*;
    use strata_core::Model;

    #[test]
    fn generated_models_load_with_the_written_counts() {
        let o = Options {
            elements: 2000,
            views: 7,
            seed: 42,
            density: 1.0,
        };
        let (xml, c) = generate(&o);
        assert_eq!(generate(&o).0, xml, "deterministic");
        let m = Model::load(xml.clone().into_bytes()).unwrap();
        let s = m.stats();
        assert_eq!(
            (
                s.elements,
                s.relationships,
                s.views,
                s.diagram_objects,
                s.groups,
                s.notes,
                s.connections,
                s.bendpoints
            ),
            (
                c.elements,
                c.relationships,
                c.views,
                c.diagram_objects,
                c.groups,
                c.notes,
                c.connections,
                c.bendpoints
            )
        );
        assert_eq!((s.dangling, s.duplicate_ids, s.unknown), (0, 0, 0));
        assert_eq!(c.connections, c.relationships);
        assert_eq!(s.properties, 400);
        assert!(m.save() == xml.as_bytes());
    }

    #[test]
    fn density_gives_a_dense_single_view() {
        let o = Options {
            elements: 500,
            views: 1,
            seed: 1,
            density: 1.7,
        };
        let (xml, c) = generate(&o);
        assert_eq!(c.diagram_objects, 500);
        assert!((780..=860).contains(&c.connections), "{}", c.connections);
        let m = Model::load(xml.into_bytes()).unwrap();
        assert_eq!(m.stats().connections, c.connections);
        assert_eq!(m.stats().dangling, 0);
    }
}
