//! Packs in a model (PLAN.md §7, S3): importing specializations from a pack or another model
//! (merged by name and type, images copied and stored once, one undo step), adding a pack's
//! kind on first use, and a kind's defaults written onto the new element as plain data.

mod common;

use common::{assert_index_current, assert_undo_redo, changed, editor, run, text};
use strata_core::commands::{NewEnd, NewProfile, Place, Preset, PropertyDefault};
use strata_core::{Command, Editor};

const AZURE: &[u8] = include_bytes!("../../../presets/packs/azure.archimate");
const AWS: &[u8] = include_bytes!("../../../presets/packs/aws.archimate");
const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const SPECS: &[u8] = include_bytes!("../../../fixtures/specializations.archimate");

fn s(v: &str) -> String {
    v.to_string()
}

fn pick(name: &str, ty: &str) -> NewProfile {
    NewProfile {
        name: s(name),
        concept_type: s(ty),
        image: None,
    }
}

fn archisurance() -> Editor {
    let mut e = editor(ARCHISURANCE);
    e.seed_ids(3);
    e
}

/// The pack's image for a kind.
fn pack_image(pack: &[u8], name: &str) -> Vec<u8> {
    let p = editor(pack);
    let profile = p
        .model()
        .profile_list()
        .into_iter()
        .find(|x| x.name == name)
        .unwrap();
    p.image(&profile.image.unwrap()).unwrap()
}

#[test]
fn importing_a_pack_adds_the_picks_with_their_images_in_one_step() {
    let mut e = archisurance();
    let before = text(&e);
    let picks = [
        pick("Function App", "Node"),
        pick("App Service", "Node"),
        pick("Azure Subnet", "CommunicationNetwork"),
    ];
    let done = e.import_profiles(AZURE.to_vec(), &picks).unwrap();
    assert_eq!(done.added, ["Function App", "App Service", "Azure Subnet"]);
    assert!(done.skipped.is_empty());
    let outcome = done.outcome.unwrap();
    assert_eq!(outcome.created.profiles.len(), 3);
    assert!(outcome.delta.profiles);
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Import 3 specializations")
    );
    // Three `<profile>` lines appended, each with its image, and nothing else.
    let (removed, added) = changed(&before, &String::from_utf8(e.model().save()).unwrap());
    assert!(removed.is_empty(), "{removed:?}");
    assert_eq!(added.len(), 3, "{added:?}");
    let list = e.model().profile_list();
    for (p, name) in list
        .iter()
        .zip(["Function App", "App Service", "Azure Subnet"])
    {
        assert_eq!(p.name, name);
        let image = p.image.as_deref().unwrap();
        assert_eq!(e.image(image).unwrap(), pack_image(AZURE, name), "{name}");
    }
    assert!(
        e.saves_as_archive(),
        "a plain model that gains images saves as an archive"
    );
    assert_index_current(&e);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

#[test]
fn importing_twice_adds_nothing_and_stores_each_image_once() {
    let mut e = archisurance();
    let picks = [
        pick("Function App", "Node"),
        pick("SQL Server Engine", "SystemSoftware"),
    ];
    e.import_profiles(AZURE.to_vec(), &picks).unwrap();
    let once = e.save();
    let images = e.images().len();
    let again = e.import_profiles(AZURE.to_vec(), &picks).unwrap();
    assert!(again.outcome.is_none(), "nothing to do: no undo step");
    assert!(again.added.is_empty());
    assert_eq!(again.skipped, ["Function App", "SQL Server Engine"]);
    assert_eq!(e.images().len(), images, "no image added again");
    assert!(e.save() == once);
    assert_eq!(
        e.history().undo.as_deref(),
        Some("Import 2 specializations")
    );
}

/// Names match ignoring case and types exactly, as Archi's importer matches them; what the
/// model has is kept untouched, picks named twice are added once.
#[test]
fn import_merges_by_name_and_type() {
    let mut e = editor(SPECS);
    e.seed_ids(5);
    // The fixture has "AKS Cluster" (Node) with its own image; the pack's "AKS cluster" is
    // the same kind.
    let mine = e
        .model()
        .profile_list()
        .into_iter()
        .find(|p| p.name == "AKS Cluster")
        .unwrap();
    let done = e
        .import_profiles(
            AZURE.to_vec(),
            &[
                pick("aks cluster", "Node"),
                pick("Key Vault", "Node"),
                pick("KEY VAULT", "Node"),
            ],
        )
        .unwrap();
    assert_eq!(done.added, ["Key Vault"]);
    assert_eq!(done.skipped, ["AKS Cluster", "Key Vault"]);
    let after = e.model().profile_list();
    let kept = after.iter().find(|p| p.id == mine.id).unwrap();
    assert_eq!(kept, &mine, "the model's own specialization is untouched");
    let new = after.last().unwrap();
    assert_eq!(new.name, "Key Vault");
    assert!(after.iter().filter(|p| p.name == "Key Vault").count() == 1);
    assert_ne!(
        new.id,
        editor(AZURE).model().profile_list()[0].id,
        "a new id"
    );
}

/// Two kinds with the same image bytes, or bytes the model holds already, store one image.
#[test]
fn import_reuses_images_by_content() {
    let mut e = archisurance();
    let png = pack_image(AWS, "Lambda Function");
    let held = e.add_image(png.clone(), Some("lambda.png")).unwrap();
    e.import_profiles(AWS.to_vec(), &[pick("Lambda Function", "Node")])
        .unwrap();
    let list = e.model().profile_list();
    assert_eq!(
        list[0].image.as_deref(),
        Some(held.as_str()),
        "the bytes the model holds"
    );
    // Azure's "Function Package" and Lambda's "Lambda Deployment Package" are drawn by strata
    // with the same glyph in the same colour: one image.
    let mut e = archisurance();
    let done = e
        .import_profiles(AZURE.to_vec(), &[pick("Function Package", "Artifact")])
        .unwrap();
    assert_eq!(done.added.len(), 1);
    e.import_profiles(
        AWS.to_vec(),
        &[pick("Lambda Deployment Package", "Artifact")],
    )
    .unwrap();
    let list = e.model().profile_list();
    assert_eq!(list[0].image, list[1].image);
    assert_eq!(e.images().len(), 1);
}

/// A pick may carry an image the user brought (an icon folder) instead of the pack's.
#[test]
fn import_takes_a_users_icon() {
    let mut e = archisurance();
    let mine = editor(SPECS)
        .image("images/_s1FuncIcon0YQI9BEfCZHKJ.png")
        .unwrap();
    let path = e.add_image(mine.clone(), Some("function-app.png")).unwrap();
    let mut p = pick("Function App", "Node");
    p.image = Some(path.clone());
    e.import_profiles(AZURE.to_vec(), &[p]).unwrap();
    assert_eq!(
        e.model().profile_list()[0].image.as_deref(),
        Some(path.as_str())
    );
    assert_eq!(e.images().len(), 1, "the pack's image is not added");
}

#[test]
fn import_refuses_what_the_source_lacks() {
    let mut e = archisurance();
    let before = e.save();
    let err = e
        .import_profiles(AZURE.to_vec(), &[pick("Lambda Function", "Node")])
        .unwrap_err();
    assert!(err.0.contains("Lambda Function"), "{err}");
    let err = e.import_profiles(b"not a model".to_vec(), &[]).unwrap_err();
    assert!(!err.0.is_empty());
    assert!(e.save() == before);
}

fn place(x: i32) -> Place {
    Place {
        view: s("4056"),
        parent: None,
        x,
        y: 600,
        width: None,
        height: None,
    }
}

/// Azure's "Function App" with its manifest's defaults, its image held by the session.
fn function_app(e: &mut Editor) -> Preset {
    let image = e
        .add_image(pack_image(AZURE, "Function App"), Some("function-app.png"))
        .unwrap();
    Preset {
        profile: s("Function App"),
        image: Some(image),
        properties: vec![PropertyDefault {
            key: s("azure.resourceType"),
            value: s("Microsoft.Web/sites"),
        }],
        fill_color: Some(s("#E8F1FB")),
        label_expression: Some(s(strata_core::view::SPECIALIZATION_LABEL)),
    }
}

fn create(preset: Preset, x: i32) -> Command {
    Command::CreateElement {
        element_type: s("Node"),
        name: None,
        place: Some(place(x)),
        profile: None,
        preset: Some(preset),
    }
}

#[test]
fn a_pack_kind_is_added_on_first_use_with_its_defaults_in_one_step() {
    let mut e = archisurance();
    let preset = function_app(&mut e);
    let o = run(&mut e, create(preset.clone(), 700));
    assert_eq!(o.created.profiles.len(), 1, "the specialization is added");
    assert!(o.delta.profiles);
    assert_eq!(e.history().undo.as_deref(), Some("Create Node"));
    let xml = text_of(&e);
    let element = o.created.concepts[0].clone();
    // Named after its type, not its specialization (the label shows that), and given it.
    let profile = &e.model().profile_list()[0];
    assert_eq!(profile.name, "Function App");
    assert_eq!(profile.uses, 1);
    assert!(xml.contains(&format!(
        "<element xsi:type=\"archimate:Node\" name=\"Node\" id=\"{element}\" profiles=\"{}\">",
        profile.id
    )));
    assert!(xml.contains("<property key=\"azure.resourceType\" value=\"Microsoft.Web/sites\"/>"));
    // The object's fill (as Archi writes colours) and label expression.
    let object = o.created.objects[0].clone();
    assert!(xml.contains(&format!(
        "<child xsi:type=\"archimate:DiagramObject\" id=\"{object}\" fillColor=\"#e8f1fb\" archimateElement=\"{element}\">"
    )));
    assert!(xml.contains("<feature name=\"labelExpression\" value=\"${name}${if:${specialization}: «${specialization}»}\"/>"));
    // One undo step gives the original bytes back, the specialization and image included.
    assert!(e.undo().is_some());
    assert!(e.save() == ARCHISURANCE);
    assert!(e.redo().is_some());
    // The second use finds it: no second specialization.
    let o = run(&mut e, create(preset, 900));
    assert!(o.created.profiles.is_empty());
    let list = e.model().profile_list();
    assert_eq!((list.len(), list[0].uses), (1, 2));
    assert_index_current(&e);
    assert_undo_redo(&mut e, ARCHISURANCE);
}

/// The model's specialization of that name (any case) is used as it is, its image kept.
#[test]
fn first_use_finds_the_models_specialization_by_name() {
    let mut e = editor(SPECS);
    let mut preset = function_app(&mut e);
    preset.profile = s("aks CLUSTER");
    preset.fill_color = None;
    let view = e
        .model()
        .profile_list()
        .iter()
        .find(|p| p.name == "AKS Cluster")
        .cloned()
        .unwrap();
    let views: Vec<String> = text_of(&e)
        .lines()
        .filter(|l| l.contains("ArchimateDiagramModel"))
        .filter_map(|l| l.split("id=\"").nth(1)?.split('"').next().map(s))
        .collect();
    let o = run(
        &mut e,
        Command::CreateElement {
            element_type: s("Node"),
            name: Some(s("prod")),
            place: Some(Place {
                view: views[0].clone(),
                ..place(10)
            }),
            profile: None,
            preset: Some(preset),
        },
    );
    assert!(o.created.profiles.is_empty());
    let after = e.model().profile_list();
    let aks = after.iter().find(|p| p.id == view.id).unwrap();
    assert_eq!(
        (aks.image.as_ref(), aks.uses),
        (view.image.as_ref(), view.uses + 1)
    );
}

/// A pack's kind as the new end of a connection: the same specialization and defaults.
#[test]
fn a_pack_kind_as_a_new_connection_end() {
    let mut e = archisurance();
    let preset = function_app(&mut e);
    let o = run(
        &mut e,
        Command::Connect {
            view: s("4056"),
            source: Some(s("4112")),
            target: None,
            new_end: Some(NewEnd {
                concept: None,
                element_type: Some(s("Node")),
                name: None,
                profile: None,
                preset: Some(preset),
                parent: None,
                x: 700,
                y: 700,
                width: None,
                height: None,
            }),
            relationship_type: s("ServingRelationship"),
            name: None,
            profile: None,
        },
    );
    assert_eq!(o.created.profiles.len(), 1);
    let end = &o.created.concepts[0];
    assert_eq!(e.model().concept(end).unwrap().name, "Node");
    let xml = text_of(&e);
    assert!(xml.contains("value=\"Microsoft.Web/sites\""));
    assert!(xml.contains("fillColor=\"#e8f1fb\""));
}

#[test]
fn a_preset_is_refused_with_a_profile_or_an_image_the_model_lacks() {
    let mut e = archisurance();
    let mut preset = function_app(&mut e);
    let before = e.save();
    let both = Command::CreateElement {
        element_type: s("Node"),
        name: None,
        place: Some(place(0)),
        profile: Some(s("x")),
        preset: Some(preset.clone()),
    };
    assert!(e.execute(&both, 0.0).is_err());
    preset.image = Some(s("images/_missing.png"));
    let err = e.execute(&create(preset.clone(), 0), 0.0).unwrap_err();
    assert!(err.0.contains("holds no image"), "{err}");
    preset.image = None;
    preset.fill_color = Some(s("blue"));
    assert!(e.execute(&create(preset, 0), 0.0).is_err());
    assert!(e.save() == before, "a refused command changed nothing");
}

/// The saved model's XML (an archive's `model.xml`).
fn text_of(e: &Editor) -> String {
    String::from_utf8(e.model().save()).unwrap()
}
