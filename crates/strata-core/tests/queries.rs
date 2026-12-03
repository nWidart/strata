//! The read-only queries the viewer makes (tree, view, concept, search, problems), over
//! Archisurance, fixtures/viewer-cases.archimate and fixtures/azure-aks.archimate.

use strata_core::Model;
use strata_core::geometry::Point;
use strata_core::model::ObjectKind;
use strata_core::query::ItemKind;
use strata_core::validate::ProblemKind;

fn load(path: &str) -> Model {
    let bytes = std::fs::read(format!("{}/../../{path}", env!("CARGO_MANIFEST_DIR"))).unwrap();
    Model::load(bytes).unwrap()
}

fn archisurance() -> Model {
    load("fixtures/archi/Archisurance.archimate")
}

fn cases() -> Model {
    load("fixtures/viewer-cases.archimate")
}

#[test]
fn metamodel_serializes_once_for_the_session() {
    let json = serde_json::to_value(strata_core::metamodel()).unwrap();
    assert_eq!(json["elements"].as_array().unwrap().len(), 61);
}

#[test]
fn tree_lists_top_level_folders_then_children_lazily() {
    let m = archisurance();
    let top = m.folder_children(None).unwrap();
    let names: Vec<_> = top.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "Strategy",
            "Business",
            "Application",
            "Technology & Physical",
            "Motivation",
            "Implementation & Migration",
            "Other",
            "Relations",
            "Views"
        ]
    );
    assert!(top.iter().all(|f| f.kind == ItemKind::Folder));
    let count = |ty: &str| top.iter().find(|f| f.ty.as_deref() == Some(ty)).unwrap();
    assert_eq!(count("relations").count, 176);
    assert_eq!(count("diagrams").count, 17);
    assert!(!count("strategy").has_children);
    // 120 elements across the element folders.
    let elements: usize = top
        .iter()
        .filter(|f| !matches!(f.ty.as_deref(), Some("relations" | "diagrams")))
        .map(|f| f.count)
        .sum();
    assert_eq!(elements, 120);

    // Inside Business: subfolders first, by name.
    let business = m.folder_children(Some(&count("business").id)).unwrap();
    let names: Vec<_> = business.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(
        names[..3],
        ["Actors", "Functions", "Information"],
        "folders sorted"
    );
    assert!(business.iter().all(|f| f.kind == ItemKind::Folder));

    let views = m.folder_children(Some(&count("diagrams").id)).unwrap();
    assert_eq!(views.len(), 17);
    assert!(views.iter().all(|v| v.kind == ItemKind::View));
    assert_eq!(views[0].name, "Actor Cooperation view", "sorted by name");

    // Not a folder.
    assert!(m.folder_children(Some("556")).is_none());
    assert!(m.folder_children(Some("nope")).is_none());
}

#[test]
fn tree_marks_concepts_unused_in_views_and_names_relationship_ends() {
    let m = cases();
    let business = m.folder_children(Some("f-business")).unwrap();
    let unused = business.iter().find(|i| i.id == "unused").unwrap();
    assert!(!unused.used);
    assert!(business.iter().find(|i| i.id == "actor").unwrap().used);
    let rels = m.folder_children(Some("f-relations")).unwrap();
    let assign = rels.iter().find(|r| r.id == "r-assign").unwrap();
    assert_eq!(assign.kind, ItemKind::Relationship);
    assert_eq!(
        (assign.source.as_deref(), assign.target.as_deref()),
        (Some("Customer"), Some("Insurant"))
    );
    assert_eq!(
        m.locate("r-assign").unwrap(),
        ["f-relations"],
        "folder path"
    );
    assert_eq!(
        archisurance().locate("556").unwrap(),
        ["8c90fdfa", "2966482c"]
    );
}

#[test]
fn every_archisurance_view_resolves_its_objects_and_connections() {
    let m = archisurance();
    let mut objects = 0;
    let mut connections = 0;
    let mut bendpoints = 0;
    let mut expected = Vec::new();
    for v in &m.views {
        let id = m.id(v.node).unwrap().into_owned();
        let view = m.view(&id).unwrap();
        objects += view.nodes.len();
        connections += view.connections.len();
        bendpoints += view
            .connections
            .iter()
            .map(|c| c.bendpoints.len())
            .sum::<usize>();
        expected.push((
            view.name.clone(),
            view.nodes.len(),
            view.connections.iter().filter(|c| !c.hidden).count(),
        ));
        // Parents come before their children; every connection has a routed line.
        let mut seen = std::collections::HashSet::new();
        for n in &view.nodes {
            if let Some(p) = &n.parent {
                assert!(seen.contains(p), "{} before its parent", n.id);
            }
            seen.insert(n.id.clone());
            assert!(n.bounds.width > 0 && n.bounds.height > 0);
        }
        for c in &view.connections {
            assert_eq!(c.points.len(), c.bendpoints.len() + 2, "{}", c.id);
        }
    }
    // 222 diagram objects + 15 groups + 12 view references.
    assert_eq!(objects, 249);
    assert_eq!(connections, 199);
    assert_eq!(bendpoints, 38);
    // Nothing is nested directly in what it connects to, so nothing is hidden.
    assert_eq!(expected.iter().map(|e| e.2).sum::<usize>(), 199);
    assert!(expected.contains(&("Layered View".to_string(), 37, 28)));
    assert!(expected.contains(&("Business Process View".to_string(), 21, 26)));
    assert!(m.view("556").is_none(), "an element is not a view");
}

#[test]
fn archisurance_view_carries_style_nesting_and_view_info() {
    let m = archisurance();
    let v = m.view("4056").unwrap();
    assert_eq!(v.name, "Layered View");
    assert_eq!(v.viewpoint.as_deref(), Some("layered"));
    // Groups hold nested elements with bounds relative to the group.
    let group = v
        .nodes
        .iter()
        .find(|n| n.kind == ObjectKind::Group)
        .unwrap();
    let child = v
        .nodes
        .iter()
        .find(|n| n.parent.as_deref() == Some(&group.id))
        .unwrap();
    assert_eq!(child.absolute.x, group.absolute.x + child.bounds.x as f64);
    assert_eq!(child.absolute.y, group.absolute.y + child.bounds.y as f64);
    assert!(v.nodes.iter().any(|n| n.style.fill_color.is_some()));
    // View references name the view they open.
    let refs = m.view("3641").unwrap();
    assert!(
        refs.nodes
            .iter()
            .all(|n| n.kind != ObjectKind::Reference || n.view_ref.is_some())
    );
    assert!(
        refs.nodes
            .iter()
            .any(|n| n.kind == ObjectKind::Reference && n.name == "Layered View")
    );
}

#[test]
fn bendpoints_are_placed_as_archi_places_them() {
    let m = archisurance();
    // Archisurance line 497: <bendpoint startX="111" startY="38" endX="-104" endY="28"/>
    let (view, conn) = m
        .views
        .iter()
        .find_map(|v| {
            let id = m.id(v.node)?.into_owned();
            let view = m.view(&id)?;
            let c = view.connections.iter().find(|c| {
                c.bendpoints.len() == 1
                    && (c.bendpoints[0].start_x, c.bendpoints[0].start_y) == (111, 38)
            })?;
            Some((view.clone(), c.clone()))
        })
        .unwrap();
    let centre = |id: &str| {
        let n = view.nodes.iter().find(|n| n.id == id).unwrap();
        let a = n.absolute;
        (
            a.x + (a.width / 2.0).floor(),
            a.y + (a.height / 2.0).floor(),
        )
    };
    let (s, t) = (centre(&conn.source), centre(&conn.target));
    let b = conn.points[1];
    assert_eq!(
        b,
        Point::new(
            ((s.0 + 111.0) * 0.5 + (t.0 - 104.0) * 0.5).floor(),
            ((s.1 + 38.0) * 0.5 + (t.1 + 28.0) * 0.5).floor()
        )
    );
}

#[test]
fn cases_view_resolves_default_sizes_junctions_and_connection_ends() {
    let m = cases();
    let v = m.view("v-cases").unwrap();
    let node = |id: &str| v.nodes.iter().find(|n| n.id == id).unwrap();
    let conn = |id: &str| v.connections.iter().find(|c| c.id == id).unwrap();

    // -1 sizes: 120 × 55 for elements and references, 15 × 15 for junctions, 185 × 80 for
    // notes; a group grows to hold its children plus 10.
    assert!(node("d-actor").default_size);
    assert_eq!(
        (node("d-actor").bounds.width, node("d-actor").bounds.height),
        (120, 55)
    );
    assert_eq!(
        (node("d-or").bounds.width, node("d-or").bounds.height),
        (15, 15)
    );
    assert_eq!(
        (node("d-ref").bounds.width, node("d-ref").bounds.height),
        (120, 55)
    );
    assert_eq!(
        (node("d-note").bounds.width, node("d-note").bounds.height),
        (260, 80)
    );
    assert_eq!(
        (node("d-group").bounds.width, node("d-group").bounds.height),
        (400, 195)
    );
    assert_eq!(node("d-or").junction, Some("or"));
    assert_eq!(node("d-and").junction, Some("and"));
    assert_eq!(
        node("d-note").name,
        "A note with a plain connection.\nSecond line."
    );
    assert_eq!(node("d-ref").name, "Other view");
    assert_eq!(node("d-ref").view_ref.as_deref(), Some("v-other"));
    assert_eq!(
        node("d-group").documentation,
        "The claims process and what it uses."
    );
    assert_eq!(
        node("d-service").style.fill_color.as_deref(),
        Some("#0080c0")
    );
    assert_eq!(
        node("d-service").style.font_color.as_deref(),
        Some("#ffffff")
    );
    assert_eq!(node("d-event").style.text_position, Some(1));

    // Side by side: a horizontal line through the middle of the overlap.
    assert_eq!(
        conn("c-assign").points,
        [Point::new(144.0, 61.0), Point::new(324.0, 61.0)]
    );
    // A rounded (behaviour) figure: the anchor follows its 20 × 20 corner arc.
    assert_eq!(conn("c-realize").points[0], Point::new(175.0, 345.0));
    // A connection to a connection ends at the midpoint of that connection's line.
    let assoc = conn("c-assoc");
    assert!(assoc.target_is_connection);
    assert_eq!(assoc.points[1], Point::new(234.0, 61.0));
    // Bendpoints: the ends aim at the nearest bendpoint.
    assert_eq!(
        conn("c-read").points,
        [
            Point::new(132.0, 336.0),
            Point::new(132.0, 274.0),
            Point::new(180.0, 255.0)
        ]
    );
    // A connection to an object nested directly in its source is hidden, as in Archi.
    assert!(conn("c-compose").hidden);
    assert!(!conn("c-note").hidden);
    assert_eq!(conn("c-note").ty, "Connection");
    // Relationship attributes.
    assert_eq!(conn("c-read").access_type, Some(1));
    assert_eq!(conn("c-write").access_type, Some(0));
    assert_eq!(conn("c-influence").strength.as_deref(), Some("++"));
    assert_eq!(conn("c-directed").directed, Some(true));
    assert_eq!(conn("c-assign").directed, None);
    // A connection is listed after any connection it ends on.
    let at = |id: &str| v.connections.iter().position(|c| c.id == id).unwrap();
    assert!(at("c-assign") < at("c-assoc"));

    let sketch = m.view("v-sketch").unwrap();
    assert_eq!(sketch.unsupported_objects, 1);
    assert!(sketch.nodes.is_empty());
    assert!(m.view("v-empty").unwrap().nodes.is_empty());
}

#[test]
fn concept_has_documentation_properties_relations_and_views() {
    let m = cases();
    let c = m.concept("process").unwrap();
    assert_eq!(c.kind, ItemKind::Element);
    assert_eq!(c.ty, "BusinessProcess");
    assert_eq!(c.name, "Handle claim");
    assert_eq!(
        c.documentation,
        "Registers, accepts, valuates and pays a claim."
    );
    assert_eq!(c.properties.len(), 2);
    assert_eq!(
        (c.properties[0].key.as_str(), c.properties[0].value.as_str()),
        ("owner", "Claims team")
    );
    let outgoing: Vec<_> = c
        .relations
        .iter()
        .filter(|r| r.direction == "out")
        .map(|r| r.id.as_str())
        .collect();
    assert_eq!(outgoing.len(), 3);
    assert!(outgoing.contains(&"r-read"));
    let incoming: Vec<_> = c
        .relations
        .iter()
        .filter(|r| r.direction == "in")
        .map(|r| r.other.as_ref().unwrap().name.as_str())
        .collect();
    assert_eq!(incoming.len(), 2);
    assert!(incoming.contains(&"Claim received"));
    // Shown twice in one view: listed once.
    assert_eq!(c.views.len(), 1);
    assert_eq!(c.views[0].name, "Cases");
    assert_eq!(c.folders[0].name, "Business");

    let r = m.concept("r-read").unwrap();
    assert_eq!(r.kind, ItemKind::Relationship);
    assert_eq!(r.source.as_ref().unwrap().id, "process");
    assert_eq!(r.target.as_ref().unwrap().id, "object");
    assert_eq!(r.access_type, Some(1));
    // A relationship can be the end of another.
    assert_eq!(m.concept("r-assign").unwrap().relations[0].id, "r-assoc");
    assert_eq!(m.concept("or").unwrap().junction, Some("or"));
    assert!(m.concept("unused").unwrap().views.is_empty());
    assert!(m.concept("v-cases").is_none(), "a view is not a concept");
    assert!(m.concept("nope").is_none());

    let a = archisurance().concept("556").unwrap();
    assert_eq!(a.name, "Handle Claim");
    assert_eq!(a.views.len(), 4);
}

#[test]
fn search_ranks_names_and_respects_the_limit() {
    let m = archisurance();
    let hits = m.search("handle claim", 5);
    assert_eq!(hits[0].name, "Handle Claim");
    assert_eq!(hits[0].kind, ItemKind::Element);
    assert_eq!(hits[0].folder, "Processes");
    assert!(hits.len() <= 5);
    let views = m.search("layered", 10);
    assert_eq!(views[0].kind, ItemKind::View);
    // Letters in order.
    assert!(
        m.search("cdm", 50)
            .iter()
            .any(|h| h.name == "Claim Data Management")
    );
    assert!(m.search("zzzz", 10).is_empty());
    // Case-insensitive.
    assert_eq!(m.search("CUSTOMER FILE", 1)[0].name, "Customer File");
}

#[test]
fn problems_report_dangling_references_and_duplicate_ids() {
    let r = archisurance().validate();
    assert!(r.problems.is_empty(), "{:?}", r.problems);
    assert_eq!(r.relationships, 176);
    let azure = load("fixtures/azure-aks.archimate").validate();
    assert!(azure.problems.is_empty(), "{:?}", azure.problems);
    let p: Vec<_> = cases()
        .validate()
        .problems
        .into_iter()
        .filter(|p| p.kind == ProblemKind::DanglingReference)
        .collect();
    assert_eq!(p.len(), 1);
    assert_eq!(p[0].kind, ProblemKind::DanglingReference);
    assert_eq!(p[0].id.as_deref(), Some("r-dangling"));
    assert!(p[0].message.contains("missing-element"), "{}", p[0].message);

    let src = std::fs::read_to_string(format!(
        "{}/../../fixtures/viewer-cases.archimate",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
    .replace("id=\"unused\"", "id=\"actor\"");
    let m = Model::load(src.into_bytes()).unwrap();
    let dup: Vec<_> = m
        .validate()
        .problems
        .into_iter()
        .filter(|p| p.kind == ProblemKind::DuplicateId)
        .collect();
    assert_eq!(dup.len(), 1);
    assert_eq!(dup[0].id.as_deref(), Some("actor"));
    assert!(dup[0].message.contains("2 times"), "{}", dup[0].message);
}
