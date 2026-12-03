use strata_core::model::{LoadError, ObjectKind, RefKind, Stats, ViewKind};
use strata_core::xml::{Document, Edit, NodeKind};
use strata_core::{Model, NodeId};

const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const ZIPPED: &[u8] = include_bytes!("../../../fixtures/archi/model_zipped.archimate");

/// Every plain-XML fixture, with whether it opens as a model (pre-4.0 files do not).
const FIXTURES: &[(&str, &[u8], bool)] = &[
    ("Archisurance", ARCHISURANCE, true),
    (
        "compatibility_test1",
        include_bytes!("../../../fixtures/archi/compatibility_test1.archimate"),
        true,
    ),
    (
        "compatibility_test2",
        include_bytes!("../../../fixtures/archi/compatibility_test2.archimate"),
        false,
    ),
    (
        "compatibility_test3",
        include_bytes!("../../../fixtures/archi/compatibility_test3.archimate"),
        true,
    ),
    (
        "modelimporter-test",
        include_bytes!("../../../fixtures/archi/modelimporter-test.archimate"),
        true,
    ),
    (
        "reports-test",
        include_bytes!("../../../fixtures/archi/reports-test.archimate"),
        true,
    ),
    (
        "testCopySnapshot",
        include_bytes!("../../../fixtures/archi/testCopySnapshot.archimate"),
        true,
    ),
    (
        "testDeleteHandler",
        include_bytes!("../../../fixtures/archi/testDeleteHandler.archimate"),
        true,
    ),
    (
        "testFindReplace",
        include_bytes!("../../../fixtures/archi/testFindReplace.archimate"),
        true,
    ),
    (
        "testmodel1",
        include_bytes!("../../../fixtures/archi/testmodel1.archimate"),
        true,
    ),
    (
        "azure-aks",
        include_bytes!("../../../fixtures/azure-aks.archimate"),
        true,
    ),
];

fn fixture(name: &str) -> &'static [u8] {
    FIXTURES.iter().find(|f| f.0 == name).unwrap().1
}

fn archisurance() -> Model {
    Model::load(ARCHISURANCE.to_vec()).unwrap()
}

#[test]
fn every_fixture_round_trips_byte_for_byte() {
    for &(name, bytes, opens) in FIXTURES {
        let doc = Document::parse(bytes).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(doc.save() == bytes, "{name}: document save differs");
        match Model::load(bytes.to_vec()) {
            Ok(m) => {
                assert!(opens, "{name} should be refused");
                assert!(m.save() == bytes, "{name}: model save differs");
            }
            Err(e) => assert!(!opens, "{name}: {e}"),
        }
    }
}

#[test]
fn archisurance_counts() {
    let m = archisurance();
    assert_eq!(
        m.stats(),
        Stats {
            folders: 26,
            elements: 120,
            relationships: 176,
            views: 17,
            diagram_objects: 222,
            groups: 15,
            view_references: 12,
            connections: 199,
            bendpoints: 38,
            documentation: 1,
            ..Stats::default()
        }
    );
    assert_eq!(m.name().as_deref(), Some("Archisurance"));
    assert_eq!(m.version(), "5.0.0");
    assert!(!m.is_newer_than_archi());
    assert_eq!(m.folders.iter().filter(|f| f.typed).count(), 9);
}

#[test]
fn archisurance_references_resolve() {
    let m = archisurance();
    let d = m.doc();
    // Every relationship and connection end, diagram element and view reference resolves.
    assert!(
        m.relationships
            .iter()
            .all(|r| r.source.is_some() && r.target.is_some())
    );
    assert!(
        m.connections
            .iter()
            .all(|c| c.source.is_some() && c.target.is_some() && c.relationship.is_some())
    );
    for o in &m.objects {
        let want = matches!(o.kind, ObjectKind::Element | ObjectKind::Reference);
        assert_eq!(o.target.is_some(), want, "{:?}", m.id(o.node));
    }
    // A view reference points at a view.
    let r = m
        .objects
        .iter()
        .find(|o| o.kind == ObjectKind::Reference)
        .unwrap();
    let target = r.target.unwrap();
    assert!(m.views.iter().any(|v| v.node == target));
    assert!(
        m.referrers(target)
            .iter()
            .any(|x| x.kind == RefKind::ViewReference)
    );

    // Reverse references: an element knows its relationships and its appearances.
    let customer = m.by_id("1337").expect("Client actor");
    assert_eq!(m.doc().attr(customer, "name").as_deref(), Some("Client"));
    assert_eq!(m.element(customer).unwrap().ty.name, "BusinessActor");
    let shown = m.appearances(customer).count();
    assert!(shown > 0);
    for from in m.appearances(customer) {
        assert_eq!(d.attr_raw(from, "archimateElement"), Some("1337"));
    }
    let rels = m
        .referrers(customer)
        .iter()
        .filter(|x| matches!(x.kind, RefKind::Source | RefKind::Target))
        .count();
    assert!(rels > 0);

    // Bounds, bendpoints and documentation read from the document.
    let o = m
        .objects
        .iter()
        .find(|o| o.kind == ObjectKind::Element)
        .unwrap();
    let b = m.bounds(o.node).unwrap();
    assert!(b.width > 0 && b.height > 0);
    let bent = m
        .connections
        .iter()
        .find(|c| !m.bendpoints(c.node).is_empty())
        .unwrap();
    assert!(!m.bendpoints(bent.node).is_empty());
    assert_eq!(
        m.documentation(m.root()).as_deref(),
        Some("An example of a fictional Insurance company.")
    );
    // Nested objects: the parent of an object in a group is the group.
    let nested = m
        .objects
        .iter()
        .find(|o| o.parent != o.view)
        .expect("a nested object");
    assert!(d.name(nested.parent) == "child");
}

#[test]
fn views_sketches_canvases_and_unknowns() {
    let m = Model::load(fixture("reports-test").to_vec()).unwrap();
    let s = m.stats();
    assert_eq!((s.views, s.sketch_views, s.canvas_views), (1, 1, 1));
    assert_eq!((s.groups, s.notes, s.diagram_objects), (2, 1, 3));
    assert_eq!(s.other_objects, 7);
    assert_eq!(s.connections, 2);
    let sketch = m.views.iter().find(|v| v.kind == ViewKind::Sketch).unwrap();
    // A sketch connection (no xsi:type) still belongs to its view.
    assert!(
        m.connections
            .iter()
            .any(|c| c.view == sketch.node && c.relationship.is_none())
    );

    let m = Model::load(fixture("compatibility_test3").to_vec()).unwrap();
    assert_eq!((m.stats().unknown, m.stats().elements), (3, 0));

    // A newer model opens; its unknown elements are kept.
    let m = Model::load(fixture("compatibility_test1").to_vec()).unwrap();
    assert!(m.is_newer_than_archi());
    assert!(m.save() == fixture("compatibility_test1"));

    let m = Model::load(fixture("modelimporter-test").to_vec()).unwrap();
    let ba1 = m
        .elements
        .iter()
        .find(|e| m.doc().attr(e.node, "name").as_deref() == Some("BA1"))
        .unwrap();
    assert_eq!(
        m.documentation(ba1.node).as_deref(),
        Some("BA1 Documentation")
    );
    let props = m.properties(ba1.node);
    assert_eq!(props.len(), 1);
    assert_eq!((&*props[0].0, &*props[0].1), ("p1", "v1"));
    let user = m.folders.iter().find(|f| !f.typed).unwrap();
    assert_eq!(m.doc().attr(user.node, "name").as_deref(), Some("Folder1"));
    assert!(user.parent.is_some());
    assert_eq!(m.stats().properties, 9);
}

#[test]
fn profiles_and_connection_to_connection() {
    let src = r##"<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="P" id="m" version="5.0.0">
  <folder name="Business" id="fb" type="business">
    <element xsi:type="archimate:BusinessActor" name="A" id="a" profiles="p1"/>
    <element xsi:type="archimate:BusinessRole" name="B" id="b"/>
    <element xsi:type="archimate:BusinessObject" name="O" id="o"/>
  </folder>
  <folder name="Relations" id="fr" type="relations">
    <element xsi:type="archimate:AssignmentRelationship" id="r1" source="a" target="b"/>
    <element xsi:type="archimate:AssociationRelationship" id="r2" source="o" target="r1"/>
  </folder>
  <folder name="Views" id="fv" type="diagrams">
    <element xsi:type="archimate:ArchimateDiagramModel" name="V" id="v">
      <child xsi:type="archimate:DiagramObject" id="da" archimateElement="a">
        <bounds x="10" y="10" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c1" source="da" target="db" archimateRelationship="r1"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="db" targetConnections="c1" archimateElement="b">
        <bounds x="300" y="10"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="do" archimateElement="o">
        <bounds x="150" y="200" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="c2" source="do" target="c1" archimateRelationship="r2"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="dx" archimateElement="missing"/>
    </element>
  </folder>
  <profile name="Customer" id="p1" conceptType="BusinessActor"/>
</archimate:model>
"##;
    let m = Model::load(src.as_bytes().to_vec()).unwrap();
    let s = m.stats();
    assert_eq!((s.profiles, s.connections, s.dangling), (1, 2, 1));
    let p1 = m.by_id("p1").unwrap();
    let a = m.by_id("a").unwrap();
    assert_eq!(m.referrers(p1)[0].from, a);
    // A connection whose target is another connection, for a relationship on a relationship.
    let c1 = m.by_id("c1").unwrap();
    let c2 = m.connections.iter().find(|c| c.target == Some(c1)).unwrap();
    assert_eq!(m.id(c2.node).as_deref(), Some("c2"));
    let r1 = m.by_id("r1").unwrap();
    assert!(m.relationships.iter().any(|r| r.target == Some(r1)));
    // Missing width and height take EMF's -1.
    let db = m.by_id("db").unwrap();
    assert_eq!(
        (m.bounds(db).unwrap().width, m.bounds(db).unwrap().height),
        (-1, -1)
    );
    assert!(m.by_id("nope").is_none());
}

/// Every prefix of a file is what a truncated download or a crash mid-write leaves behind: it
/// must parse or fail with a clean error, never panic.
#[test]
fn every_prefix_parses_or_errors_cleanly() {
    let src = ARCHISURANCE;
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get());
    std::thread::scope(|s| {
        for t in 0..threads {
            s.spawn(move || {
                for len in (t..src.len()).step_by(threads) {
                    let prefix = &src[..len];
                    match Document::parse(prefix) {
                        Ok(doc) => {
                            assert!(doc.save() == prefix);
                            // Only a parsed document can get as far as the index.
                            let _ = Model::index(doc);
                        }
                        Err(e) => {
                            assert!(e.line >= 1 && e.column >= 1 && e.offset <= len);
                            assert!(!e.message.is_empty());
                        }
                    }
                }
            });
        }
    });
    // The whole file minus its trailing newline is still a complete model.
    assert!(Model::load(src[..src.len() - 1].to_vec()).is_ok());
}

#[test]
fn crlf_bom_unicode_entities_cdata_and_comments_round_trip() {
    let src = "\u{FEFF}<?xml version=\"1.0\" encoding=\"UTF-8\"?>\r\n\
<!-- saved by hand -->\r\n\
<archimate:model xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" xmlns:archimate=\"http://www.archimatetool.com/archimate\" name=\"Caf\u{e9} &amp; B\u{e4}r &#x1F600;\" id=\"m\" version=\"4.9.0\">\r\n\
  <folder name=\"Business\" id=\"fb\" type=\"business\">\r\n\
    <element xsi:type=\"archimate:BusinessActor\" name='\u{65e5}\u{672c}\u{8a9e} &lt;x&gt;' id=\"a\">\r\n\
      <documentation>line 1\r\nline 2 &amp; <![CDATA[<raw> & stuff]]></documentation>\r\n\
      <?strata hint?>\r\n\
    </element>\r\n\
  </folder>\r\n\
  <unknown-thing keep=\"me\"><x/></unknown-thing>\r\n\
</archimate:model>\r\n";
    let doc = Document::parse(src).unwrap();
    assert_eq!(doc.kind(doc.children(NodeId::DOCUMENT)[0]), NodeKind::Bom);
    assert!(doc.save() == src.as_bytes());
    assert_eq!(doc.line_ending(), "\r\n");
    let m = Model::load(src.as_bytes().to_vec()).unwrap();
    assert!(m.save() == src.as_bytes());
    assert_eq!(m.name().as_deref(), Some("Caf\u{e9} & B\u{e4}r \u{1F600}"));
    let a = m.by_id("a").unwrap();
    assert_eq!(
        m.doc().attr(a, "name").as_deref(),
        Some("\u{65e5}\u{672c}\u{8a9e} <x>")
    );
    assert_eq!(
        m.documentation(a).as_deref(),
        Some("line 1\nline 2 & <raw> & stuff")
    );
    assert_eq!(m.stats().elements, 1);
}

#[test]
fn errors_carry_line_and_column() {
    let err = Document::parse("<a>\n  <b>\n</a>").unwrap_err();
    assert_eq!((err.line, err.column), (3, 1));
    assert!(
        err.to_string()
            .starts_with("line 3, column 1: `</a>` does not match `<b>`")
    );
    let err = Document::parse("<a x=\"caf\u{e9}\" y='1' y='2'/>").unwrap_err();
    // Columns count characters: `é` is one column, two bytes.
    assert_eq!((err.line, err.column, err.offset), (1, 19, 19));
}

#[test]
fn refuses_old_versions_archives_doctypes_and_non_models() {
    let model = |version: &str| {
        format!(
            "<archimate:model xmlns:archimate=\"http://www.archimatetool.com/archimate\" name=\"x\" id=\"m\"{version}/>"
        )
    };
    let load = |s: String| Model::load(s.into_bytes());
    let e = load(model(" version=\"3.1.1\"")).unwrap_err();
    assert_eq!(e, LoadError::Version(Some("3.1.1".into())));
    assert!(e.to_string().contains("3.1.1 is older than 4.0.0"));
    assert_eq!(load(model("")).unwrap_err(), LoadError::Version(None));
    assert_eq!(
        load(model(" version=\"x\"")).unwrap_err(),
        LoadError::Version(None)
    );
    assert!(load(model(" version=\"4.0.0\"")).is_ok());
    assert!(load(model(" version=\"4.0\"")).is_ok());
    assert_eq!(
        Model::load(fixture("compatibility_test2").to_vec()).unwrap_err(),
        LoadError::Version(Some("1.6.1".into()))
    );

    let e = Model::load(ZIPPED.to_vec()).unwrap_err();
    assert_eq!(e, LoadError::Archive);
    assert!(e.to_string().contains("not as plain XML"), "{e}");

    let e =
        Model::load(b"<?xml version=\"1.0\"?>\n<!DOCTYPE x [<!ENTITY e \"boom\">]>\n<x/>".to_vec())
            .unwrap_err();
    let LoadError::Xml(xml) = &e else {
        panic!("{e:?}")
    };
    assert_eq!((xml.line, xml.column), (2, 1));
    assert!(xml.message.contains("DOCTYPE"));

    let e = Model::load(b"<html/>".to_vec()).unwrap_err();
    assert_eq!(e, LoadError::NotAModel("html".into()));
}

// ---- edits ------------------------------------------------------------------------------

/// The lines that differ between two texts: (removed, added), after the common prefix and
/// suffix lines.
fn changed_lines<'a>(before: &'a str, after: &'a str) -> (Vec<&'a str>, Vec<&'a str>) {
    let a: Vec<_> = before.split_inclusive('\n').collect();
    let b: Vec<_> = after.split_inclusive('\n').collect();
    let pre = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let suf = a[pre..]
        .iter()
        .rev()
        .zip(b[pre..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    (
        a[pre..a.len() - suf].to_vec(),
        b[pre..b.len() - suf].to_vec(),
    )
}

fn text(m: &Document) -> String {
    String::from_utf8(m.save()).unwrap()
}

#[test]
fn edits_touch_only_their_lines_and_undo_to_the_original_bytes() {
    let original = std::str::from_utf8(ARCHISURANCE).unwrap();
    let m = archisurance();
    let customer = m.by_id("1337").unwrap();
    let object = m.appearances(customer).next().unwrap();
    let bounds = m.doc().child_named(object, "bounds").unwrap();
    let folder = m.doc().parent(customer).unwrap();
    let view = m.views[0].node;
    let mut doc = m.into_document();
    let mut undo: Vec<Vec<Edit>> = Vec::new();

    // Move: one bounds line.
    undo.push(doc.set_attr(bounds, "x", "999").unwrap());
    let after = text(&doc);
    let (old, new) = changed_lines(original, &after);
    assert_eq!((old.len(), new.len()), (1, 1));
    assert!(old[0].contains("<bounds") && new[0].contains("x=\"999\""));

    // Rename with characters that need escaping: one element line.
    let before = text(&doc);
    undo.push(doc.set_attr(customer, "name", "Customer & \"Co\"").unwrap());
    let after = text(&doc);
    let (old, new) = changed_lines(&before, &after);
    assert_eq!((old.len(), new.len()), (1, 1));
    assert!(new[0].contains("name=\"Customer &amp; &quot;Co&quot;\""));

    // Add documentation to a self-closing element: that line becomes three.
    let before = text(&doc);
    let (_, u) = doc
        .insert_element(
            customer,
            None,
            "<documentation>Our customers</documentation>",
        )
        .unwrap();
    undo.push(u);
    let after = text(&doc);
    let (old, new) = changed_lines(&before, &after);
    assert_eq!(old.len(), 1);
    assert_eq!(
        new.concat(),
        "      <element xsi:type=\"archimate:BusinessActor\" name=\"Customer &amp; &quot;Co&quot;\" id=\"1337\">\n        <documentation>Our customers</documentation>\n      </element>\n"
    );

    // Add an element to a folder: one new line, indented like its siblings.
    let before = text(&doc);
    let (added, u) = doc
        .insert_element(
            folder,
            Some(customer),
            "<element xsi:type=\"archimate:BusinessRole\" name=\"New\" id=\"id-00000000000000000000000000000001\"/>",
        )
        .unwrap();
    undo.push(u);
    let after = text(&doc);
    let (old, new) = changed_lines(&before, &after);
    assert!(old.is_empty());
    assert_eq!(
        new,
        [
            "      <element xsi:type=\"archimate:BusinessRole\" name=\"New\" id=\"id-00000000000000000000000000000001\"/>\n"
        ]
    );
    assert_eq!(doc.parent(added), Some(folder));

    // Remove a nested element with children: exactly its lines go.
    let before = text(&doc);
    let first_child = doc.child_named(view, "child").unwrap();
    let removed = doc.node_xml(first_child);
    undo.push(doc.remove_element(first_child).unwrap());
    let after = text(&doc);
    let (old, new) = changed_lines(&before, &after);
    assert!(new.is_empty());
    assert_eq!(old.concat().trim(), removed.trim());

    // The new bytes still parse and index.
    let edited = Model::load(doc.save()).unwrap();
    assert_eq!(edited.stats().elements, 121);

    // Undo everything, newest first: the original bytes come back.
    for u in undo.into_iter().rev() {
        doc.apply_all(u).unwrap();
    }
    assert!(doc.save() == ARCHISURANCE);
}

#[test]
fn edits_keep_crlf() {
    let src = fixture("compatibility_test1");
    let mut doc = Document::parse(src).unwrap();
    let root = doc.root();
    let (_, u) = doc
        .insert_element(root, None, "<purpose>New</purpose>")
        .unwrap();
    let out = String::from_utf8(doc.save()).unwrap();
    assert!(out.ends_with(
        "bogus element</somethingelse>\r\n  <purpose>New</purpose>\r\n</archimate:model>\r\n"
    ));
    assert!(!out.replace("\r\n", "").contains('\n'));
    doc.apply_all(u).unwrap();
    assert!(doc.save() == src);
}

/// A random sequence of edits, undone in reverse, gives back the original bytes; every
/// intermediate state saves to a document that parses.
#[test]
fn random_edit_sequences_undo_to_identity() {
    let mut seed = 0x9E37_79B9_7F4A_7C15u64;
    let mut rand = move |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    };
    let mut doc = Document::parse(ARCHISURANCE).unwrap();
    let elements: Vec<NodeId> = doc.descendants(NodeId::DOCUMENT).collect();
    let mut undo = Vec::new();
    for step in 0..300 {
        let node = elements[rand(elements.len())];
        if doc.parent(node).is_none() {
            continue; // removed earlier
        }
        let result = match rand(5) {
            0 => doc.set_attr(node, "name", &format!("n{step} <&>")),
            1 => doc.add_attr(node, None, &format!("a{step}"), "v"),
            2 => match doc.attrs(node).first() {
                Some(a) => {
                    let name = doc.attr_name(a).to_string();
                    doc.remove_attr(node, &name)
                }
                None => continue,
            },
            3 => doc
                .insert_element(node, None, &format!("<x n=\"{step}\">\n  <y/>\n</x>"))
                .map(|(_, u)| u),
            _ if node != doc.root() => doc.remove_element(node),
            _ => continue,
        };
        undo.push(result.unwrap());
        if step % 50 == 0 {
            Document::parse(doc.save()).unwrap();
        }
    }
    for u in undo.into_iter().rev() {
        doc.apply_all(u).unwrap();
    }
    assert!(doc.save() == ARCHISURANCE);
}
