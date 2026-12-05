//! Differential test against Archi itself: strata edits a model and saves it, Archi's command
//! line loads that file and saves it again, and the two files must be byte-identical. That
//! checks both that Archi opens what strata writes (it refuses dangling references, for one)
//! and that strata writes Archi's canonical form (EMF's attribute and child order, defaults left
//! out, its escaping), so Archi's next save does not reflow anything.
//!
//! The test is opt-in: it runs only when `STRATA_REQUIRE_ORACLE` is set, and then a missing
//! Archi fails it. Archi's command line is not headless on macOS: Eclipse's launcher and Archi
//! show error dialogs on the desktop when a model or the launch fails, so it never runs as part
//! of a plain `cargo test`. Archi is looked for in `STRATA_ARCHI`, then
//! `/Applications/Archi.app/Contents/MacOS/Archi` (macOS) and `/opt/Archi/Archi` (Linux).
//!
//! Archi's command line runs one model at a time: concurrent runs share Eclipse's configuration
//! area (Archi starts with `-cleanConfig`) and corrupt it, so the scenarios run one after the
//! other, about two seconds each.

use std::path::{Path, PathBuf};
use std::process::Command as Process;

use strata_core::commands::{BoundsChange, NewEnd, Place, Point, Route, StyleEdit};
use strata_core::{Command, Editor};

const ARCHISURANCE: &[u8] = include_bytes!("../../../fixtures/archi/Archisurance.archimate");
const TESTMODEL1: &[u8] = include_bytes!("../../../fixtures/archi/testmodel1.archimate");

fn archi() -> Option<PathBuf> {
    let candidates = [
        std::env::var_os("STRATA_ARCHI").map(PathBuf::from),
        Some(PathBuf::from(
            "/Applications/Archi.app/Contents/MacOS/Archi",
        )),
        Some(PathBuf::from("/opt/Archi/Archi")),
    ];
    candidates.into_iter().flatten().find(|p| p.exists())
}

/// Loads `input` in Archi and saves it to `output`. `Err` with Archi's log when Archi did not
/// save (it exits 0 even when the model fails to load).
fn archi_round_trip(archi: &Path, input: &Path, output: &Path) -> Result<Vec<u8>, String> {
    let _ = std::fs::remove_file(output);
    let out = Process::new(archi)
        .args([
            "-application",
            "com.archimatetool.commandline.app",
            "-consoleLog",
            "-nosplash",
            "--abortOnException",
            "--loadModel",
        ])
        .arg(input)
        .arg("--saveModel")
        .arg(output)
        .output()
        .map_err(|e| format!("cannot run {}: {e}", archi.display()))?;
    let log = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let saved = log.contains("[Core] Saved model");
    let failed = log.contains("Exception") || log.contains("incompatible");
    match std::fs::read(output) {
        Ok(bytes) if saved && !failed => Ok(bytes),
        _ => Err(log),
    }
}

fn b(id: &str, x: Option<i32>, y: Option<i32>, w: Option<i32>, h: Option<i32>) -> BoundsChange {
    BoundsChange {
        id: id.into(),
        x,
        y,
        width: w,
        height: h,
    }
}

fn bounds(items: Vec<BoundsChange>) -> Command {
    Command::SetBounds {
        items,
        nudge: false,
    }
}

fn route(id: &str, points: &[(i32, i32)]) -> Route {
    Route {
        id: id.into(),
        points: points.iter().map(|&(x, y)| Point { x, y }).collect(),
    }
}

fn s(v: &str) -> String {
    v.to_string()
}

/// (name, model, commands)
fn scenarios() -> Vec<(&'static str, &'static [u8], Vec<Command>)> {
    vec![
        (
            "move and resize",
            ARCHISURANCE,
            vec![
                bounds(vec![b("4071", Some(500), Some(84), None, None)]),
                bounds(vec![b("4071", Some(0), Some(0), None, None)]),
                bounds(vec![
                    b("4072", None, None, Some(200), Some(-1)),
                    b("4073", Some(12), Some(24), Some(-1), Some(80)),
                ]),
            ],
        ),
        (
            // Phase 1: the figure `type` attribute, added where EMF writes it and removed at
            // its default.
            "figure type",
            ARCHISURANCE,
            vec![
                Command::SetFigure {
                    ids: vec![s("4071"), s("4072")],
                    figure: 1,
                },
                Command::SetFigure {
                    ids: vec![s("3786")],
                    figure: 0,
                },
            ],
        ),
        (
            // Phase 1: appearance. Attributes in schema order, features appended, defaults
            // (including a connection label's middle) removed.
            "appearance",
            ARCHISURANCE,
            {
                let style = |ids: &[&str], style: StyleEdit| Command::SetStyle {
                    ids: ids.iter().map(|i| s(i)).collect(),
                    style,
                };
                vec![
                    style(&["4071", "4072"], StyleEdit::FillColor(Some(s("#ff8000")))),
                    style(&["4071"], StyleEdit::Alpha(Some(120))),
                    style(&["4071"], StyleEdit::Font(Some(s("1|Arial|11.0|3|")))),
                    style(&["4071"], StyleEdit::FontColor(Some(s("#000080")))),
                    style(&["4071"], StyleEdit::TextAlignment(Some(1))),
                    style(&["4071"], StyleEdit::TextPosition(Some(2))),
                    style(&["4071"], StyleEdit::LineWidth(Some(3))),
                    style(&["4071"], StyleEdit::Gradient(Some(2))),
                    style(&["4071"], StyleEdit::LineAlpha(Some(60))),
                    style(&["4071"], StyleEdit::DeriveLineColor(Some(false))),
                    style(&["4071"], StyleEdit::LineColor(Some(s("#c00000")))),
                    style(&["3786"], StyleEdit::FillColor(None)),
                    style(&["3816"], StyleEdit::TextPosition(Some(0))),
                    style(&["3816"], StyleEdit::LineColor(Some(s("#008000")))),
                    style(&["3816"], StyleEdit::LineWidth(Some(2))),
                ]
            },
        ),
        (
            // M4: what Archi writes for new elements, relationships, notes and groups. Not run
            // yet against Archi (pending a manual oracle run); tests/create.rs checks the form.
            "create and connect",
            ARCHISURANCE,
            {
                let place = |x, y| Place {
                    view: s("3722"),
                    parent: None,
                    x,
                    y,
                    width: None,
                    height: None,
                };
                vec![
                    Command::CreateElement {
                        profile: None,
                        element_type: s("Capability"),
                        name: Some(s("Claims handling")),
                        place: None,
                        preset: None,
                    },
                    Command::CreateElement {
                        profile: None,
                        element_type: s("BusinessActor"),
                        name: None,
                        place: Some(place(24, 600)),
                        preset: None,
                    },
                    Command::CreateElement {
                        profile: None,
                        element_type: s("Grouping"),
                        name: None,
                        place: Some(place(240, 600)),
                        preset: None,
                    },
                    Command::CreateElement {
                        profile: None,
                        element_type: s("Junction"),
                        name: None,
                        place: Some(place(700, 600)),
                        preset: None,
                    },
                    Command::Connect {
                        profile: None,
                        view: s("3722"),
                        source: Some(s("3735")),
                        target: Some(s("3737")),
                        new_end: None,
                        relationship_type: s("AssociationRelationship"),
                        name: Some(s("talks to")),
                    },
                    Command::Connect {
                        profile: None,
                        view: s("3722"),
                        source: Some(s("3732")),
                        target: None,
                        new_end: Some(NewEnd {
                            profile: None,
                            concept: None,
                            element_type: Some(s("BusinessRole")),
                            name: Some(s("Claims clerk")),
                            parent: None,
                            x: 800,
                            y: 360,
                            width: None,
                            height: None,
                            preset: None,
                        }),
                        relationship_type: s("AssociationRelationship"),
                        name: None,
                    },
                    Command::AddToView {
                        concept: s("556"),
                        place: place(900, 40),
                        connections: true,
                    },
                    Command::AddNote {
                        place: place(24, 720),
                        text: Some(s("Line one\nLine & two")),
                    },
                    Command::AddGroup {
                        place: place(300, 720),
                        name: None,
                    },
                ]
            },
        ),
        (
            "rename with escaping",
            ARCHISURANCE,
            vec![
                Command::Rename {
                    id: s("1337"),
                    name: s("Client <&> \"VIP\" 'x'\tend ]]> é 😀"),
                },
                // An unnamed relationship gains a name before its id.
                Command::Rename {
                    id: s("1381"),
                    name: s("plays"),
                },
                Command::Rename {
                    id: s("ecc8b6ec"),
                    name: s("Group > renamed"),
                },
                Command::Rename {
                    id: s("3722"),
                    name: s("A view & more"),
                },
            ],
        ),
        (
            "documentation",
            ARCHISURANCE,
            vec![
                Command::SetDocumentation {
                    id: s("1337"),
                    text: s("Line 1\nLine 2 with \"quotes\" & <tags> and ]]> end\n\tTabbed"),
                },
                Command::SetDocumentation {
                    id: s("3722"),
                    text: s("A view's documentation comes after its children."),
                },
                Command::SetDocumentation {
                    id: s("ecc8b6ec"),
                    text: s("A group's documentation"),
                },
                Command::SetDocumentation {
                    id: s("1381"),
                    text: s("On a relationship"),
                },
                Command::SetDocumentation {
                    id: s("11f5304f"),
                    text: s("The model's purpose"),
                },
                Command::SetDocumentation {
                    id: s("8c90fdfa"),
                    text: s("A folder's documentation"),
                },
            ],
        ),
        (
            "properties",
            ARCHISURANCE,
            vec![
                Command::SetDocumentation {
                    id: s("1337"),
                    text: s("Documented"),
                },
                Command::AddProperty {
                    id: s("1337"),
                    index: None,
                    key: s("owner"),
                    value: s("Sales & Marketing"),
                },
                Command::AddProperty {
                    id: s("1337"),
                    index: Some(0),
                    key: s("empty value"),
                    value: s(""),
                },
                Command::AddProperty {
                    id: s("1337"),
                    index: None,
                    key: s(""),
                    value: s("no key"),
                },
                Command::SetProperty {
                    id: s("1337"),
                    index: 1,
                    key: s("owner"),
                    value: s("Sales"),
                },
                Command::MoveProperty {
                    id: s("1337"),
                    from: 2,
                    to: 0,
                },
                Command::AddProperty {
                    id: s("8c90fdfa"),
                    index: None,
                    key: s("folder"),
                    value: s("property"),
                },
                Command::AddProperty {
                    id: s("3722"),
                    index: None,
                    key: s("view"),
                    value: s("property"),
                },
                Command::AddProperty {
                    id: s("11f5304f"),
                    index: None,
                    key: s("model"),
                    value: s("property"),
                },
                Command::RemoveProperty {
                    id: s("1337"),
                    index: 2,
                },
            ],
        ),
        (
            "remove from view",
            ARCHISURANCE,
            vec![
                // A group with its nested objects and every connection attached to them.
                Command::RemoveFromView {
                    cut: false,
                    ids: vec![s("ecc8b6ec")],
                },
                Command::RemoveFromView {
                    cut: false,
                    ids: vec![s("3757")],
                },
                Command::RemoveFromView {
                    cut: false,
                    ids: vec![s("3735"), s("3737")],
                },
            ],
        ),
        (
            "delete from model",
            ARCHISURANCE,
            vec![
                Command::DeleteFromModel {
                    ids: vec![s("1337")],
                },
                Command::DeleteFromModel {
                    ids: vec![s("1778")],
                },
                Command::DeleteFromModel {
                    ids: vec![s("3722")],
                },
            ],
        ),
        (
            // The tree's New › ArchiMate View, in the Views folder (by default and by id).
            "new views",
            ARCHISURANCE,
            vec![
                Command::CreateView {
                    folder: None,
                    name: None,
                },
                Command::CreateView {
                    folder: Some(s("e64e9b49")),
                    name: Some(s("Claims & <Payments> \"Q4\"")),
                },
            ],
        ),
        (
            // The library's status, owner and tags (PLAN.md §9, L2): the model's own properties,
            // added, changed and one removed again.
            "library status, owner and tags",
            ARCHISURANCE,
            [
                ("Status", "Draft"),
                ("Owner", "Ana & Bo <EA>"),
                ("Tags", "payments, \"core\""),
                ("Status", "Approved"),
                ("Owner", ""),
            ]
            .into_iter()
            .map(|(key, value)| Command::SetPropertyValue {
                id: s("11f5304f"),
                key: s(key),
                value: s(value),
            })
            .collect(),
        ),
        (
            // The relationship matrix (PLAN.md §10, X2): relationships on no view.
            "matrix relationships",
            ARCHISURANCE,
            vec![
                Command::CreateRelationship {
                    source: s("1399"),
                    target: s("1407"),
                    relationship_type: s("RealizationRelationship"),
                },
                Command::CreateRelationship {
                    source: s("1393"),
                    target: s("1399"),
                    relationship_type: s("FlowRelationship"),
                },
            ],
        ),
        (
            // Auto-layout (PLAN.md §12): bounds, a container resized, new bendpoints on a
            // connection that had none (its tag opens), one changed in place, one already straight.
            "layout",
            ARCHISURANCE,
            vec![Command::ApplyLayout {
                view: s("4165"),
                bounds: vec![
                    b("4196", Some(864), Some(72), None, None),
                    b("4194", Some(696), Some(216), None, None),
                    b("4174", Some(240), Some(24), Some(468), Some(504)),
                ],
                routes: vec![
                    route("4a9bb550", &[(756, 300), (900, 300)]),
                    route("4220", &[(900, 360)]),
                    route("40d54571", &[]),
                ],
            }],
        ),
        ("notes and another model", TESTMODEL1, vec![]),
    ]
}

/// A seeded random sequence of every command on Archisurance.
fn random_commands(seed: u64) -> Vec<Command> {
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut rand = move |n: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state % n.max(1) as u64) as usize
    };
    let mut e = Editor::load(ARCHISURANCE.to_vec()).unwrap();
    let mut out = Vec::new();
    for step in 0..60 {
        let m = e.model();
        let id = |n| m.id(n).unwrap().into_owned();
        let objects: Vec<_> = m.objects.iter().map(|o| o.node).collect();
        let concepts: Vec<_> = m
            .elements
            .iter()
            .map(|x| x.node)
            .chain(m.relationships.iter().map(|r| r.node))
            .collect();
        let c = concepts[rand(concepts.len())];
        let command = match rand(8) {
            0 | 1 => bounds(vec![b(
                &id(objects[rand(objects.len())]),
                Some(rand(600) as i32),
                Some(rand(400) as i32),
                (rand(3) == 0).then(|| 40 + rand(200) as i32),
                (rand(3) == 0).then(|| 30 + rand(100) as i32),
            )]),
            2 => Command::Rename {
                id: id(c),
                name: format!("n{step} <&> \"q\""),
            },
            3 => Command::SetDocumentation {
                id: id(c),
                text: format!("doc {step}\nline \"2\""),
            },
            4 => Command::AddProperty {
                id: id(c),
                index: Some(rand(3)),
                key: format!("k{step}"),
                value: if rand(2) == 0 { s("") } else { s("v & w") },
            },
            5 => Command::RemoveFromView {
                cut: false,
                ids: vec![id(objects[rand(objects.len())])],
            },
            6 if rand(3) == 0 => Command::DeleteFromModel { ids: vec![id(c)] },
            _ => Command::SetDocumentation {
                id: id(c),
                text: s(""),
            },
        };
        e.execute(&command, 0.0).unwrap();
        out.push(command);
    }
    out
}

/// The scenarios apply without Archi (so the opt-in run below fails only on Archi's verdict).
#[test]
fn oracle_scenarios_apply() {
    for (name, model, commands) in scenarios() {
        let mut e = Editor::load(model.to_vec()).unwrap();
        for c in &commands {
            e.execute(c, 0.0)
                .unwrap_or_else(|err| panic!("{name}: {c:?}: {err}"));
        }
        assert_eq!(e.model().stats().dangling, 0, "{name}");
    }
}

#[test]
fn archi_resaves_strata_edits_unchanged() {
    if std::env::var_os("STRATA_REQUIRE_ORACLE").is_none() {
        eprintln!("skipped: set STRATA_REQUIRE_ORACLE=1 to run Archi (it may show dialogs)");
        return;
    }
    let archi =
        archi().expect("STRATA_REQUIRE_ORACLE is set but Archi was not found (set STRATA_ARCHI)");
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join("oracle");
    std::fs::create_dir_all(&dir).unwrap();
    let mut failures = Vec::new();
    let mut all = scenarios();
    for seed in [11, 12, 13] {
        all.push(("random commands", ARCHISURANCE, random_commands(seed)));
    }
    for (i, (name, model, commands)) in all.into_iter().enumerate() {
        let mut e = Editor::load(model.to_vec()).unwrap();
        let mut commands = commands;
        if commands.is_empty() {
            commands = note_commands(&e);
        }
        for c in &commands {
            e.execute(c, 0.0)
                .unwrap_or_else(|err| panic!("{name}: {c:?}: {err}"));
        }
        let ours = e.save();
        assert!(ours != model, "{name}: the commands changed nothing");
        let input = dir.join(format!("{i}-strata.archimate"));
        let output = dir.join(format!("{i}-archi.archimate"));
        std::fs::write(&input, &ours).unwrap();
        match archi_round_trip(&archi, &input, &output) {
            Err(log) => failures.push(format!("{name}: Archi did not load and save it:\n{log}")),
            Ok(theirs) if theirs != ours => failures.push(format!(
                "{name}: Archi's save differs:\n{}",
                diff(&ours, &theirs)
            )),
            Ok(_) => eprintln!("{name}: Archi re-saves strata's file byte for byte"),
        }
    }
    // The control: a file not in Archi's canonical form (a literal `"` in text, which EMF
    // writes as `&quot;`) does come back different, so the comparison above can fail.
    let control = String::from_utf8(ARCHISURANCE.to_vec()).unwrap().replacen(
        "<documentation>Customer Information Service</documentation>",
        "<documentation>Customer \"Information\" Service</documentation>",
        1,
    );
    assert!(control.as_bytes() != ARCHISURANCE);
    let input = dir.join("control-strata.archimate");
    let output = dir.join("control-archi.archimate");
    std::fs::write(&input, &control).unwrap();
    match archi_round_trip(&archi, &input, &output) {
        Ok(theirs) => assert!(
            theirs != control.as_bytes(),
            "the control came back unchanged"
        ),
        Err(log) => failures.push(format!("control: Archi did not load it:\n{log}")),
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}

/// Edits on testmodel1's notes and groups: note text, group documentation and properties.
fn note_commands(e: &Editor) -> Vec<Command> {
    let m = e.model();
    let id = |n| m.id(n).unwrap().into_owned();
    let note = m
        .objects
        .iter()
        .find(|o| o.kind == strata_core::model::ObjectKind::Note)
        .expect("testmodel1 has a note");
    let mut commands = vec![
        Command::Rename {
            id: id(note.node),
            name: s("Note text\nsecond line & \"more\""),
        },
        bounds(vec![b(
            &id(note.node),
            Some(36),
            Some(48),
            Some(200),
            Some(90),
        )]),
    ];
    if let Some(group) = m
        .objects
        .iter()
        .find(|o| o.kind == strata_core::model::ObjectKind::Group)
    {
        commands.push(Command::SetDocumentation {
            id: id(group.node),
            text: s("Group documentation"),
        });
        commands.push(Command::AddProperty {
            id: id(group.node),
            index: None,
            key: s("k"),
            value: s("v"),
        });
    }
    commands
}

/// The lines that differ, as a small unified-style listing.
fn diff(ours: &[u8], theirs: &[u8]) -> String {
    let a = String::from_utf8_lossy(ours);
    let b = String::from_utf8_lossy(theirs);
    let a: Vec<&str> = a.lines().collect();
    let b: Vec<&str> = b.lines().collect();
    let pre = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let suf = a[pre..]
        .iter()
        .rev()
        .zip(b[pre..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let mut out = format!("@@ line {} @@\n", pre + 1);
    for l in &a[pre..a.len() - suf] {
        out.push_str(&format!("- {l}\n"));
    }
    for l in &b[pre..b.len() - suf] {
        out.push_str(&format!("+ {l}\n"));
    }
    out
}

/// What Archi reads from a file: whether it is an archive, the model's XML and the images by
/// path. The ZIP itself differs between strata and Archi (Archi dates every entry with the save
/// time and orders images by a `HashSet`).
type Contents = (bool, Vec<u8>, Vec<(Vec<u8>, String)>);

fn contents(bytes: &[u8]) -> Contents {
    let e = Editor::load(bytes.to_vec()).unwrap();
    let mut images: Vec<_> = e
        .images()
        .into_iter()
        .map(|i| (e.image(&i.path).unwrap(), i.path))
        .collect();
    images.sort_by(|a, b| a.1.cmp(&b.1));
    (e.is_archive(), e.model().save(), images)
}

/// `fixtures/specializations.archimate`, an archive: Archi loads it and saves the same
/// `model.xml` and the same images. The ZIP itself differs (Archi dates every entry with the
/// save time and orders images by a `HashSet`), so the entries are compared.
#[test]
fn archi_resaves_the_specializations_fixture_unchanged() {
    if std::env::var_os("STRATA_REQUIRE_ORACLE").is_none() {
        eprintln!("skipped: set STRATA_REQUIRE_ORACLE=1 to run Archi (it may show dialogs)");
        return;
    }
    let archi =
        archi().expect("STRATA_REQUIRE_ORACLE is set but Archi was not found (set STRATA_ARCHI)");
    let fixture: &[u8] = include_bytes!("../../../fixtures/specializations.archimate");
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join("oracle-archive");
    std::fs::create_dir_all(&dir).unwrap();
    let input = dir.join("specializations.archimate");
    let output = dir.join("specializations-archi.archimate");
    std::fs::write(&input, fixture).unwrap();
    let theirs = archi_round_trip(&archi, &input, &output)
        .unwrap_or_else(|log| panic!("Archi did not load and save it:\n{log}"));
    // (model.xml, images sorted by name)
    let entries = |zip: &[u8]| {
        let e = Editor::load(zip.to_vec()).unwrap();
        assert!(e.is_archive());
        let mut images: Vec<_> = e
            .images()
            .into_iter()
            .map(|i| (e.image(&i.path).unwrap(), i.path))
            .collect();
        images.sort_by(|a, b| a.1.cmp(&b.1));
        let xml = strata_core::archive::Archive::read(zip.to_vec()).unwrap().1;
        (xml, images)
    };
    let (ours_xml, ours_images) = entries(fixture);
    let (theirs_xml, theirs_images) = entries(&theirs);
    assert!(
        theirs_xml == ours_xml,
        "Archi's model.xml differs:\n{}",
        diff(&ours_xml, &theirs_xml)
    );
    assert_eq!(theirs_images, ours_images, "Archi's images differ");
    eprintln!("specializations fixture: Archi re-saves model.xml and its images byte for byte");
}

/// Archisurance edited by every specialization command: one with an added image (so the plain
/// model becomes an archive), one assigned on create and on connect, a rename, the
/// specialization label, and one created, used and deleted again.
fn specialization_edits() -> Editor {
    let specs =
        Editor::load(include_bytes!("../../../fixtures/specializations.archimate").to_vec())
            .unwrap();
    let icon = specs.image("images/_s1FuncIcon0YQI9BEfCZHKJ.png").unwrap();
    let mut e = Editor::load(ARCHISURANCE.to_vec()).unwrap();
    let run = |e: &mut Editor, c: Command| {
        e.execute(&c, 0.0)
            .unwrap_or_else(|err| panic!("{c:?}: {err}"))
    };
    let image = e.add_image(icon, Some("core.png")).unwrap();
    let core = run(
        &mut e,
        Command::CreateProfile {
            name: Some(s("Core system")),
            concept_type: s("ApplicationComponent"),
            image: Some(image),
            assign: Some(s("4112")),
        },
    )
    .created
    .profiles[0]
        .clone();
    run(
        &mut e,
        Command::SetConceptProfile {
            concept: s("1399"),
            profile: Some(core.clone()),
        },
    );
    let flow = run(
        &mut e,
        Command::CreateProfile {
            name: None,
            concept_type: s("FlowRelationship"),
            image: None,
            assign: None,
        },
    )
    .created
    .profiles[0]
        .clone();
    run(
        &mut e,
        Command::Connect {
            view: s("4056"),
            source: Some(s("4112")),
            target: Some(s("4113")),
            new_end: None,
            relationship_type: s("FlowRelationship"),
            name: Some(s("sync")),
            profile: Some(flow),
        },
    );
    run(
        &mut e,
        Command::CreateElement {
            element_type: s("ApplicationComponent"),
            name: Some(s("Ledger")),
            place: Some(Place {
                view: s("4056"),
                parent: None,
                x: 700,
                y: 600,
                width: None,
                height: None,
            }),
            profile: Some(core.clone()),
            preset: None,
        },
    );
    run(
        &mut e,
        Command::RenameProfile {
            id: core,
            name: s("Core & \"legacy\" system"),
        },
    );
    run(
        &mut e,
        Command::SetLabelExpression {
            ids: vec![s("4112"), s("4113")],
            expression: Some(s(strata_core::view::SPECIALIZATION_LABEL)),
        },
    );
    let gone = run(
        &mut e,
        Command::CreateProfile {
            name: Some(s("Temporary")),
            concept_type: s("BusinessActor"),
            image: None,
            assign: Some(s("1337")),
        },
    )
    .created
    .profiles[0]
        .clone();
    run(&mut e, Command::DeleteProfile { id: gone });
    e
}

/// Archisurance with pack kinds: Azure's "Function App" created on first use with its
/// defaults (property, fill, label), and AWS's and Kubernetes' kinds imported.
fn pack_edits() -> Editor {
    let azure = include_bytes!("../../../presets/packs/azure.archimate");
    let pack = Editor::load(azure.to_vec()).unwrap();
    let function = pack
        .model()
        .profile_list()
        .into_iter()
        .find(|p| p.name == "Function App")
        .unwrap();
    let mut e = Editor::load(ARCHISURANCE.to_vec()).unwrap();
    let image = e
        .add_image(pack.image(&function.image.unwrap()).unwrap(), None)
        .unwrap();
    let preset = strata_core::commands::Preset {
        profile: s("Function App"),
        image: Some(image),
        properties: vec![strata_core::commands::PropertyDefault {
            key: s("azure.resourceType"),
            value: s("Microsoft.Web/sites"),
        }],
        fill_color: Some(s("#e8f1fb")),
        label_expression: Some(s(strata_core::view::SPECIALIZATION_LABEL)),
    };
    e.execute(
        &Command::CreateElement {
            element_type: s("Node"),
            name: None,
            place: Some(Place {
                view: s("4056"),
                parent: None,
                x: 700,
                y: 600,
                width: None,
                height: None,
            }),
            profile: None,
            preset: Some(preset),
        },
        0.0,
    )
    .unwrap();
    for (bytes, picks) in [
        (
            &include_bytes!("../../../presets/packs/aws.archimate")[..],
            vec![("Lambda Function", "Node"), ("AWS Region", "Grouping")],
        ),
        (
            &include_bytes!("../../../presets/packs/kubernetes.archimate")[..],
            vec![
                ("Pod", "Node"),
                ("Kubernetes Service", "TechnologyInterface"),
            ],
        ),
    ] {
        let picks: Vec<_> = picks
            .into_iter()
            .map(|(name, ty)| strata_core::commands::NewProfile {
                name: s(name),
                concept_type: s(ty),
                image: None,
            })
            .collect();
        e.import_profiles(bytes.to_vec(), &picks).unwrap();
    }
    e
}

/// The planted specialization problems, each repaired as the problems panel would.
fn repaired_problems() -> Editor {
    let mut e = Editor::load(
        include_bytes!("../../../fixtures/specialization-problems.archimate").to_vec(),
    )
    .unwrap();
    while let Some(repair) = e
        .problems()
        .problems
        .iter()
        .find_map(|p| p.fix.clone().map(|f| f.repair))
    {
        let c = match repair {
            strata_core::commands::Repair::ChooseImage { profile } => Command::SetProfileImage {
                id: profile,
                image: None,
            },
            repair => Command::Repair { repair },
        };
        e.execute(&c, 0.0).unwrap();
    }
    e
}

#[test]
fn specialization_edits_apply() {
    let e = specialization_edits();
    assert!(e.saves_as_archive());
    assert_eq!(e.model().stats().dangling, 0);
    assert!(repaired_problems().problems().problems.is_empty());
    let mut packs = pack_edits();
    assert!(packs.saves_as_archive());
    assert_eq!(packs.model().profile_list().len(), 5);
    assert_eq!(packs.problems().errors, 0);
}

/// Archi opens Archisurance edited by the specialization commands, and the repaired problems
/// fixture, and saves the same `model.xml` and images (the ZIP entries' dates differ).
#[test]
fn archi_resaves_specialization_edits_unchanged() {
    if std::env::var_os("STRATA_REQUIRE_ORACLE").is_none() {
        eprintln!("skipped: set STRATA_REQUIRE_ORACLE=1 to run Archi (it may show dialogs)");
        return;
    }
    let archi =
        archi().expect("STRATA_REQUIRE_ORACLE is set but Archi was not found (set STRATA_ARCHI)");
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join("oracle-specializations");
    std::fs::create_dir_all(&dir).unwrap();
    let mut failures = Vec::new();
    for (name, e) in [
        ("specialization edits", specialization_edits()),
        ("repaired problems", repaired_problems()),
        ("pack kinds", pack_edits()),
    ] {
        let ours = e.save();
        let input = dir.join(format!("{name}-strata.archimate"));
        let output = dir.join(format!("{name}-archi.archimate"));
        std::fs::write(&input, &ours).unwrap();
        let theirs = match archi_round_trip(&archi, &input, &output) {
            Ok(theirs) => theirs,
            Err(log) => {
                failures.push(format!("{name}: Archi did not load and save it:\n{log}"));
                continue;
            }
        };
        let (ours, theirs) = (contents(&ours), contents(&theirs));
        if ours.0 != theirs.0 {
            failures.push(format!(
                "{name}: archive {} but Archi's {}",
                ours.0, theirs.0
            ));
        } else if ours.1 != theirs.1 {
            failures.push(format!(
                "{name}: Archi's model differs:\n{}",
                diff(&ours.1, &theirs.1)
            ));
        } else if ours.2 != theirs.2 {
            failures.push(format!("{name}: Archi's images differ"));
        } else {
            eprintln!("{name}: Archi re-saves the model and its images byte for byte");
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}

/// Every built pack (`presets/packs/*.archimate`): Archi opens it and saves the same
/// `model.xml` and images (the ZIP entries' dates differ).
#[test]
fn archi_resaves_every_pack_unchanged() {
    if std::env::var_os("STRATA_REQUIRE_ORACLE").is_none() {
        eprintln!("skipped: set STRATA_REQUIRE_ORACLE=1 to run Archi (it may show dialogs)");
        return;
    }
    let archi =
        archi().expect("STRATA_REQUIRE_ORACLE is set but Archi was not found (set STRATA_ARCHI)");
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join("oracle-packs");
    std::fs::create_dir_all(&dir).unwrap();
    let packs = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../presets/packs");
    let mut failures = Vec::new();
    for pack in ["azure", "aws", "google-cloud", "kubernetes", "generic"] {
        let ours = std::fs::read(packs.join(format!("{pack}.archimate"))).unwrap();
        let input = dir.join(format!("{pack}.archimate"));
        let output = dir.join(format!("{pack}-archi.archimate"));
        std::fs::write(&input, &ours).unwrap();
        let theirs = match archi_round_trip(&archi, &input, &output) {
            Ok(theirs) => theirs,
            Err(log) => {
                failures.push(format!("{pack}: Archi did not load and save it:\n{log}"));
                continue;
            }
        };
        let (ours, theirs) = (contents(&ours), contents(&theirs));
        if ours.1 != theirs.1 {
            failures.push(format!(
                "{pack}: Archi's model differs:\n{}",
                diff(&ours.1, &theirs.1)
            ));
        } else if ours != theirs {
            failures.push(format!("{pack}: Archi's images differ"));
        } else {
            eprintln!("{pack}: Archi re-saves the pack and its images byte for byte");
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}

/// The starter models (`presets/starters/starters.json`): id and bytes.
fn starters() -> Vec<(String, Vec<u8>)> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let cards: Vec<serde_json::Value> = serde_json::from_slice(
        &std::fs::read(root.join("presets/starters/starters.json")).unwrap(),
    )
    .unwrap();
    cards
        .iter()
        .map(|c| {
            let id = c["id"].as_str().unwrap().to_string();
            let bytes =
                std::fs::read(root.join(format!("presets/starters/{id}.archimate"))).unwrap();
            (id, bytes)
        })
        .collect()
}

/// An `.architemplate` as Archi's "Save As Template" writes one (see `tests/templates.rs`).
fn architemplate(model: &[u8]) -> Vec<u8> {
    let manifest = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<manifest type=\"model\" timestamp=\"1764806400000\">\n  <name>Template</name>\n  <description/>\n</manifest>\n";
    strata_core::archive::zip(
        &[
            ("manifest.xml", manifest.as_bytes()),
            ("model.archimate", model),
        ],
        None,
    )
}

/// S4: a new empty model, every starter, a starter's copy with new ids and a model made from an
/// Archi template (plain, and an archive nested in the template): Archi opens each and saves
/// the same model and images.
#[test]
fn archi_resaves_new_models_and_starters_unchanged() {
    if std::env::var_os("STRATA_REQUIRE_ORACLE").is_none() {
        eprintln!("skipped: set STRATA_REQUIRE_ORACLE=1 to run Archi (it may show dialogs)");
        return;
    }
    let archi =
        archi().expect("STRATA_REQUIRE_ORACLE is set but Archi was not found (set STRATA_ARCHI)");
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join("oracle-starters");
    std::fs::create_dir_all(&dir).unwrap();
    let specializations = include_bytes!("../../../fixtures/specializations.archimate");
    let mut cases: Vec<(String, Vec<u8>)> = vec![
        ("new model".into(), Editor::new_model(5).save()),
        (
            "template".into(),
            Editor::from_template(architemplate(ARCHISURANCE), 6)
                .unwrap()
                .save(),
        ),
        (
            "template with images".into(),
            Editor::from_template(architemplate(specializations), 7)
                .unwrap()
                .save(),
        ),
    ];
    for (id, bytes) in starters() {
        let copy = Editor::copy_of(bytes.clone(), 8).unwrap().save();
        cases.push((id.clone(), bytes));
        cases.push((format!("{id} copy"), copy));
    }
    let mut failures = Vec::new();
    for (name, ours) in cases {
        let input = dir.join(format!("{name}.archimate"));
        let output = dir.join(format!("{name}-archi.archimate"));
        std::fs::write(&input, &ours).unwrap();
        let theirs = match archi_round_trip(&archi, &input, &output) {
            Ok(theirs) => theirs,
            Err(log) => {
                failures.push(format!("{name}: Archi did not load and save it:\n{log}"));
                continue;
            }
        };
        let (ours, theirs) = (contents(&ours), contents(&theirs));
        if ours.1 != theirs.1 {
            failures.push(format!(
                "{name}: Archi's model differs:\n{}",
                diff(&ours.1, &theirs.1)
            ));
        } else if ours != theirs {
            failures.push(format!("{name}: Archi's images or form differ"));
        } else {
            eprintln!("{name}: Archi re-saves it byte for byte");
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}

/// Archi's own "new model from template" (its command line's `--createEmptyModel <template>`,
/// the template wizard's code) and strata's make the same model, but for the new ids: the same
/// name ("(new) …"), version, objects, references and images.
#[test]
fn archi_and_strata_make_the_same_model_from_a_template() {
    if std::env::var_os("STRATA_REQUIRE_ORACLE").is_none() {
        eprintln!("skipped: set STRATA_REQUIRE_ORACLE=1 to run Archi (it may show dialogs)");
        return;
    }
    let archi =
        archi().expect("STRATA_REQUIRE_ORACLE is set but Archi was not found (set STRATA_ARCHI)");
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join("oracle-templates");
    std::fs::create_dir_all(&dir).unwrap();
    let normalized = |xml: &[u8]| {
        let doc = strata_core::xml::Document::parse(xml.to_vec()).unwrap();
        strata_core::template::renew_ids(&doc, &mut strata_core::ids::IdGen::new(0), None)
    };
    let mut failures = Vec::new();
    for (name, model) in [
        ("plain", ARCHISURANCE.to_vec()),
        (
            "with images",
            include_bytes!("../../../fixtures/specializations.archimate").to_vec(),
        ),
    ] {
        let template = dir.join(format!("{name}.architemplate"));
        let output = dir.join(format!("{name}-archi.archimate"));
        std::fs::write(&template, architemplate(&model)).unwrap();
        let _ = std::fs::remove_file(&output);
        let out = Process::new(&archi)
            .args([
                "-application",
                "com.archimatetool.commandline.app",
                "-consoleLog",
                "-nosplash",
                "--abortOnException",
                "--createEmptyModel",
            ])
            .arg(&template)
            .arg("--saveModel")
            .arg(&output)
            .output()
            .unwrap();
        let Ok(theirs) = std::fs::read(&output) else {
            failures.push(format!(
                "{name}: Archi made no model:\n{}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            ));
            continue;
        };
        let ours = Editor::from_template(architemplate(&model), 9)
            .unwrap()
            .save();
        let (ours, theirs) = (contents(&ours), contents(&theirs));
        let (a, b) = (normalized(&ours.1), normalized(&theirs.1));
        if a != b {
            failures.push(format!(
                "{name}: the models differ:\n{}",
                diff(a.as_bytes(), b.as_bytes())
            ));
        } else if (ours.0, &ours.2) != (theirs.0, &theirs.2) {
            failures.push(format!("{name}: the images or the form differ"));
        } else {
            eprintln!("{name}: Archi and strata make the same model from the template");
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n\n"));
}
