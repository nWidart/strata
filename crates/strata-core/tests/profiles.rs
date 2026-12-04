//! Specializations and the images objects draw (`fixtures/specializations.archimate`, an
//! archive saved by Archi 5.5.0: element and relationship specializations with and without
//! images, every image position, an object's own image, a group, a note, a view reference and
//! an image object with images).

use std::collections::HashMap;

use strata_core::archive::media_type;
use strata_core::profiles::ProfileData;
use strata_core::view::ViewNode;
use strata_core::{Command, Editor, Model};

const FIXTURE: &[u8] = include_bytes!("../../../fixtures/specializations.archimate");
const FUNCTION_PNG: &str = "images/_s1FuncIcon0YQI9BEfCZHKJ.png";
const AKS_PNG: &str = "images/_s1AksIcon00YQI9BEfCZHKJ.png";
const PHOTO_PNG: &str = "images/_s1Photo0000YQI9BEfCZHKJ.png";
const UNUSED_PNG: &str = "images/_s1Unused000YQI9BEfCZHKJ.png";

fn editor() -> Editor {
    Editor::load(FIXTURE.to_vec()).unwrap()
}

fn profile(id: &str, name: &str, ty: &str, image: Option<&str>, uses: usize) -> ProfileData {
    ProfileData {
        id: id.into(),
        name: name.into(),
        concept_type: ty.into(),
        image: image.map(str::to_string),
        uses,
    }
}

fn nodes(m: &Model) -> HashMap<String, ViewNode> {
    m.view("v-main")
        .unwrap()
        .nodes
        .into_iter()
        .map(|n| (n.id.clone(), n))
        .collect()
}

#[test]
fn the_fixture_saves_byte_identical() {
    let e = editor();
    assert!(e.is_archive());
    assert_eq!(e.save(), FIXTURE);
    assert_eq!(e.model().stats().profiles, 6);
    assert_eq!(e.model().stats().dangling, 0);
}

#[test]
fn specializations_are_listed_with_their_image_and_use_count() {
    let e = editor();
    assert_eq!(
        e.model().profile_list(),
        vec![
            profile(
                "p-function",
                "Azure Function",
                "Node",
                Some(FUNCTION_PNG),
                3
            ),
            profile("p-aks", "AKS Cluster", "Node", Some(AKS_PNG), 1),
            profile("p-vm", "Virtual Machine", "Node", None, 1),
            profile(
                "p-team",
                "Team",
                "BusinessActor",
                Some("images/_s1TeamIcon0YQI9BEfCZHKJ.png"),
                1
            ),
            profile("p-calls", "Calls", "FlowRelationship", None, 1),
            profile(
                "p-unused",
                "Unused",
                "ApplicationComponent",
                Some(UNUSED_PNG),
                0
            ),
        ]
    );
    // Every image is in the archive and is a PNG the app can show.
    for p in e.model().profile_list() {
        if let Some(image) = p.image {
            assert_eq!(media_type(&e.image(&image).unwrap()), Some("image/png"));
        }
    }
}

#[test]
fn concepts_and_tree_rows_name_their_specialization() {
    let e = editor();
    let m = e.model();
    assert_eq!(
        m.concept("e-orders").unwrap().specializations,
        ["p-function"]
    );
    assert_eq!(m.concept("r-calls").unwrap().specializations, ["p-calls"]);
    assert!(m.concept("e-plain").unwrap().specializations.is_empty());
    let rows = m.folder_children(Some("f-technology")).unwrap();
    let row = |name: &str| rows.iter().find(|r| r.name == name).unwrap();
    assert_eq!(row("Cluster").specialization.as_deref(), Some("p-aks"));
    assert_eq!(row("Plain node").specialization, None);
    let relations = m.folder_children(Some("f-relations")).unwrap();
    let calls = relations.iter().find(|r| r.id == "r-calls").unwrap();
    assert_eq!(calls.specialization.as_deref(), Some("p-calls"));
}

#[test]
fn objects_draw_the_image_archi_draws_where_archi_puts_it() {
    let e = editor();
    let nodes = nodes(e.model());
    let image = |id: &str| {
        let n = &nodes[id];
        (n.image.as_deref(), n.image_position)
    };
    // The specialization's image at every position; 2 (top right) is the default.
    for p in 0..=9 {
        let id = match p {
            9 => "o-fill".to_string(),
            p => format!("o-pos{p}"),
        };
        assert_eq!(image(&id), (Some(AKS_PNG), Some(p)), "{id}");
    }
    assert_eq!(image("o-orders"), (Some(FUNCTION_PNG), Some(2)));
    assert_eq!(
        image("o-billing"),
        (Some(FUNCTION_PNG), Some(2)),
        "alternate figure"
    );
    // No image: a specialization without one, none at all, or an own image without
    // `imageSource` (Archi ignores it).
    assert_eq!(image("o-vm"), (None, None));
    assert_eq!(image("o-plain"), (None, None));
    assert_eq!(image("o-ignored"), (None, None));
    // `imageSource` 1: the object's own image instead of its specialization's.
    assert_eq!(image("o-custom"), (Some(PHOTO_PNG), Some(4)));
    // Groups, notes, view references and image objects draw their own.
    assert_eq!(image("o-group"), (Some(PHOTO_PNG), Some(2)));
    assert_eq!(image("o-note"), (Some(PHOTO_PNG), Some(9)));
    assert_eq!(image("o-reference"), (Some(PHOTO_PNG), Some(6)));
    assert_eq!(image("o-image"), (Some(AKS_PNG), Some(2)));
    assert_eq!(nodes["o-always"].icon_visible, Some(1));
    assert_eq!(nodes["o-never"].icon_visible, Some(2));
    assert_eq!(nodes["o-orders"].icon_visible, None);
}

#[test]
fn use_counts_follow_edits() {
    let mut e = editor();
    e.execute(
        &Command::DeleteFromModel {
            ids: vec!["e-orders".into()],
        },
        0.0,
    )
    .unwrap();
    let uses = |e: &Editor, id: &str| {
        e.model()
            .profile_list()
            .into_iter()
            .find(|p| p.id == id)
            .unwrap()
            .uses
    };
    assert_eq!(uses(&e, "p-function"), 2);
    assert_eq!(
        uses(&e, "p-calls"),
        0,
        "the relationship went with its source"
    );
    e.undo().unwrap();
    assert_eq!(uses(&e, "p-function"), 3);
    assert_eq!(uses(&e, "p-calls"), 1);
    assert_eq!(e.save(), FIXTURE);
}

#[test]
fn an_edit_keeps_every_image_including_an_unused_specializations() {
    let mut e = editor();
    e.execute(
        &Command::Rename {
            id: "e-plain".into(),
            name: "Renamed".into(),
        },
        0.0,
    )
    .unwrap();
    let saved = Editor::load(e.save()).unwrap();
    let mut kept: Vec<_> = saved.images().into_iter().map(|i| i.path).collect();
    kept.sort();
    let mut all: Vec<_> = editor().images().into_iter().map(|i| i.path).collect();
    all.sort();
    assert_eq!(kept, all);
    assert!(kept.iter().any(|p| p == UNUSED_PNG));
}

/// A small plain model for the cases the fixture does not hold.
fn plain(concept_attrs: &str, object: &str) -> Model {
    Model::load(
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="m" id="m" version="5.0.0">
  <folder name="Technology &amp; Physical" id="f" type="technology">
    <element xsi:type="archimate:Node" name="n" id="n" {concept_attrs}/>
  </folder>
  <folder name="Views" id="fv" type="diagrams">
    <element xsi:type="archimate:ArchimateDiagramModel" name="v" id="v">
      {object}
    </element>
  </folder>
  <profile name="A" id="pa" imagePath="images/a.png" conceptType="Node"/>
  <profile name="B" id="pb" imagePath="images/b.png" conceptType="Node"/>
</archimate:model>
"#
        )
        .into_bytes(),
    )
    .unwrap()
}

#[test]
fn the_first_specialization_is_drawn_and_dangling_ids_are_skipped() {
    let object = r#"<child xsi:type="archimate:DiagramObject" id="o" archimateElement="n"><bounds x="0" y="0" width="120" height="55"/></child>"#;
    let m = plain(r#"profiles="missing pb pa""#, object);
    assert_eq!(m.concept("n").unwrap().specializations, ["pb", "pa"]);
    let v = m.view("v").unwrap();
    assert_eq!(v.nodes[0].image.as_deref(), Some("images/b.png"));
}

#[test]
fn any_image_source_but_0_draws_the_objects_own_image() {
    let object = |source: &str| {
        format!(
            r#"<child xsi:type="archimate:DiagramObject" id="o" imagePath="images/own.png" archimateElement="n"><bounds x="0" y="0" width="120" height="55"/>{source}</child>"#
        )
    };
    let image = |source: &str| {
        plain(r#"profiles="pa""#, &object(source))
            .view("v")
            .unwrap()
            .nodes[0]
            .image
            .clone()
    };
    assert_eq!(image("").as_deref(), Some("images/a.png"));
    assert_eq!(
        image(r#"<feature name="imageSource" value="0"/>"#).as_deref(),
        Some("images/a.png")
    );
    assert_eq!(
        image(r#"<feature name="imageSource" value="1"/>"#).as_deref(),
        Some("images/own.png")
    );
    assert_eq!(
        image(r#"<feature name="imageSource" value="2"/>"#).as_deref(),
        Some("images/own.png")
    );
}
