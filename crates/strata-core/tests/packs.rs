//! Specialization packs (PLAN.md §7, Presets; `presets/packs/README.md`). This test is the
//! pack builder: it builds `presets/packs/<pack>.archimate` from `presets/packs/<pack>/manifest.json`
//! and its icons, and fails when a checked-in pack is stale. `scripts/build-packs` rewrites
//! them (`STRATA_UPDATE_PACKS=1`).
//!
//! A built pack is a normal Archi model (an archive) holding only Archi's default folders, a
//! purpose and the pack's specializations with their images, in Archi's canonical form, so
//! Archi opens and re-saves it unchanged (the oracle checks it). Everything in it is derived
//! from the manifest, so a rebuild gives the same bytes: ids are hashes of the pack and the
//! specialization's name and type, image names hashes of the image's bytes (two kinds with the
//! same icon share one image), and the archive's entries are dated 2026-01-01.
//!
//! Icons are PNG files, used as they are (vendor icons, drawn by `scripts/vendor-icons.ts`), or
//! SVG files strata drew, rendered here at 24 x 24 px by a tiny rasterizer (`packs/svg.rs`).

#[path = "packs/svg.rs"]
mod svg;

use std::path::{Path, PathBuf};

use serde::Deserialize;
use strata_core::Editor;
use strata_core::archive::{self, Archive, DosTime};
use strata_core::metamodel::element_type;
use strata_core::xml::{escape_attr, escape_text};

/// The pack icons' size, as `web/src/packIcons.ts` draws a user's icons.
const ICON_SIZE: usize = 24;
const PACKS: [&str; 5] = ["azure", "aws", "google-cloud", "kubernetes", "generic"];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    name: String,
    description: String,
    /// The default property key of the pack's vendor type ids (documentation).
    #[serde(default)]
    property_key: Option<String>,
    /// Where vendor icons come from (documentation).
    #[serde(default)]
    icon_source: Option<serde_json::Value>,
    #[serde(default)]
    defaults: Defaults,
    entries: Vec<Entry>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Entry {
    name: String,
    concept_type: String,
    category: String,
    icon: String,
    #[serde(default)]
    vendor_icon: Option<serde_json::Value>,
    #[serde(default)]
    defaults: Defaults,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Defaults {
    #[serde(default)]
    properties: Vec<Property>,
    #[serde(default)]
    fill_color: Option<String>,
    #[serde(default)]
    label_expression: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Property {
    key: String,
    value: String,
}

fn packs_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../presets/packs")
}

fn manifest(pack: &str) -> Manifest {
    let path = packs_dir().join(pack).join("manifest.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// FNV-1a, 128 bits: stable across Rust versions and machines.
fn hash(bytes: &[u8]) -> u128 {
    let mut h: u128 = 0x6c62272e07bb014262b821756295c58d;
    for &b in bytes {
        h ^= b as u128;
        h = h.wrapping_mul(0x0000000001000000000000000000013B);
    }
    h
}

/// An id as Archi makes them ("id-" and 32 hex digits), from `key`.
fn id(key: &str) -> String {
    format!("id-{:032x}", hash(key.as_bytes()))
}

/// An image name as Archi makes them (`images/_` and 22 base64url characters, the form of
/// `EcoreUtil.generateUUID`), from the image's bytes.
fn image_path(bytes: &[u8]) -> String {
    const B64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let h = hash(bytes);
    let name: String = (0..22)
        .map(|i| B64[((h >> (i * 6)) & 63) as usize] as char)
        .collect();
    format!("{}_{name}.png", archive::IMAGES_PREFIX)
}

/// An icon's PNG bytes: a PNG file as it is, an SVG file rendered.
fn icon(pack: &str, file: &str) -> Vec<u8> {
    let path = packs_dir().join(pack).join("icons").join(file);
    let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    if file.ends_with(".png") {
        return bytes;
    }
    assert!(
        file.ends_with(".svg"),
        "{pack}/{file}: an icon is a .png or .svg file"
    );
    let text = String::from_utf8(bytes).expect("an SVG file is UTF-8");
    let rgba = svg::render(&text, ICON_SIZE).unwrap_or_else(|e| panic!("{pack}/{file}: {e}"));
    svg::png(&rgba, ICON_SIZE, ICON_SIZE)
}

const FOLDERS: [(&str, &str); 9] = [
    ("Strategy", "strategy"),
    ("Business", "business"),
    ("Application", "application"),
    ("Technology & Physical", "technology"),
    ("Motivation", "motivation"),
    ("Implementation & Migration", "implementation_migration"),
    ("Other", "other"),
    ("Relations", "relations"),
    ("Views", "diagrams"),
];

fn attr(name: &str, value: &str) -> String {
    format!(" {name}=\"{}\"", escape_attr(value, b'"'))
}

/// The pack's purpose: its description and where its icons come from.
fn purpose(m: &Manifest) -> String {
    let icons = match m
        .icon_source
        .as_ref()
        .and_then(|s| s.get("name"))
        .and_then(|n| n.as_str())
    {
        Some(name) => format!(
            "Icons: {name}, under their owner's terms, not strata's MIT licence (see presets/packs/README.md in strata)."
        ),
        None => "Icons: drawn by strata (MIT).".to_string(),
    };
    format!(
        "strata pack “{}”: {} Import its specializations in strata (Import specializations…) or copy them in Archi. {icons}",
        m.name, m.description
    )
}

/// Builds a pack's `.archimate` from its manifest and icons. Without an element of an
/// `xsi:type`, EMF declares no `xsi` namespace.
fn build(pack: &str) -> Vec<u8> {
    let m = manifest(pack);
    let mut images: Vec<(String, Vec<u8>)> = Vec::new();
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<archimate:model xmlns:archimate=\"http://www.archimatetool.com/archimate\"",
    );
    xml.push_str(&attr("name", &format!("{} specializations", m.name)));
    xml.push_str(&attr("id", &id(&format!("strata-pack/{pack}"))));
    xml.push_str(" version=\"5.0.0\">\n");
    for (name, ty) in FOLDERS {
        xml.push_str(&format!(
            "  <folder{}{}{}/>\n",
            attr("name", name),
            attr("id", &id(&format!("strata-pack/{pack}/folder/{ty}"))),
            attr("type", ty)
        ));
    }
    xml.push_str(&format!(
        "  <purpose>{}</purpose>\n",
        escape_text(&purpose(&m), "\n")
    ));
    for e in &m.entries {
        let bytes = icon(pack, &e.icon);
        let path = image_path(&bytes);
        if !images.iter().any(|(p, _)| *p == path) {
            images.push((path.clone(), bytes));
        }
        xml.push_str("  <profile");
        xml.push_str(&attr("name", &e.name));
        xml.push_str(&attr(
            "id",
            &id(&format!(
                "strata-pack/{pack}/{}/{}",
                e.concept_type,
                e.name.to_lowercase()
            )),
        ));
        xml.push_str(&attr("imagePath", &path));
        xml.push_str(&attr("conceptType", &e.concept_type));
        xml.push_str("/>\n");
    }
    xml.push_str("</archimate:model>\n");
    let images: Vec<(&str, &[u8])> = images
        .iter()
        .map(|(p, b)| (p.as_str(), b.as_slice()))
        .collect();
    Archive::create(
        xml.as_bytes(),
        &images,
        Some(DosTime::new(2026, 1, 1, 0, 0, 0)),
    )
}

#[test]
fn built_packs_are_up_to_date() {
    let update = std::env::var_os("STRATA_UPDATE_PACKS").is_some();
    let mut stale = Vec::new();
    for pack in PACKS {
        let built = build(pack);
        let path = packs_dir().join(format!("{pack}.archimate"));
        if update {
            std::fs::write(&path, &built).unwrap();
        } else if std::fs::read(&path).ok().as_deref() != Some(&built[..]) {
            stale.push(path.display().to_string());
        }
    }
    assert!(
        stale.is_empty(),
        "stale packs: {}; run scripts/build-packs (STRATA_UPDATE_PACKS=1 cargo test -p strata-core --test packs)",
        stale.join(", ")
    );
}

/// What `strata check` checks: no errors and no warnings (an unused specialization is a note,
/// and a pack's are all unused). Every specialization is there with its image, at the icon size.
#[test]
fn every_pack_passes_the_check_and_holds_its_kinds() {
    for pack in PACKS {
        let m = manifest(pack);
        let mut e = Editor::load(build(pack)).unwrap();
        let report = e.problems().clone();
        assert_eq!(
            (report.errors, report.warnings),
            (0, 0),
            "{pack}: {:?}",
            report.problems
        );
        let profiles = e.model().profile_list();
        assert_eq!(profiles.len(), m.entries.len(), "{pack}");
        for (p, entry) in profiles.iter().zip(&m.entries) {
            assert_eq!(
                (p.name.as_str(), p.concept_type.as_str()),
                (entry.name.as_str(), entry.concept_type.as_str())
            );
            let image = e
                .image(p.image.as_deref().expect("every kind has an image"))
                .unwrap();
            assert_eq!(
                archive::image_size(&image),
                Some((ICON_SIZE as u32, ICON_SIZE as u32)),
                "{pack}: {}",
                p.name
            );
        }
        assert_eq!(e.save(), build(pack), "{pack}: a pack round-trips");
    }
}

/// Kinds are told apart by name and type, across packs, as imports merge them; every kind is an
/// element type that can show an image; defaults are well formed; every icon file is used.
#[test]
fn manifests_are_well_formed() {
    let mut seen: Vec<(String, String, &str)> = Vec::new();
    for pack in PACKS {
        let m = manifest(pack);
        assert!(!m.name.is_empty() && !m.description.is_empty(), "{pack}");
        let mut used = Vec::new();
        for e in &m.entries {
            let ty = element_type(&e.concept_type).unwrap_or_else(|| {
                panic!(
                    "{pack}: {}: {} is not an element type",
                    e.name, e.concept_type
                )
            });
            assert_ne!(ty.name, "Junction", "{pack}: {}", e.name);
            assert!(!e.category.is_empty(), "{pack}: {}", e.name);
            let key = (e.name.to_lowercase(), e.concept_type.clone());
            if let Some(other) = seen.iter().find(|s| (&s.0, &s.1) == (&key.0, &key.1)) {
                panic!(
                    "{pack}: “{}” ({}) is also in {}",
                    e.name, e.concept_type, other.2
                );
            }
            seen.push((key.0, key.1, pack));
            for d in [&m.defaults, &e.defaults] {
                if let Some(fill) = &d.fill_color {
                    assert!(
                        fill.len() == 7
                            && fill.starts_with('#')
                            && fill[1..].chars().all(|c| c.is_ascii_hexdigit()),
                        "{pack}: {fill}"
                    );
                }
                assert!(
                    d.properties
                        .iter()
                        .all(|p| !p.key.is_empty() && !p.value.is_empty()),
                    "{pack}: {}",
                    e.name
                );
                assert!(
                    d.label_expression.as_ref().is_none_or(|l| !l.is_empty()),
                    "{pack}: {}",
                    e.name
                );
            }
            if let (Some(key), false) = (&m.property_key, e.defaults.properties.is_empty()) {
                assert!(
                    e.defaults.properties.iter().any(|p| &p.key == key),
                    "{pack}: {} uses another key",
                    e.name
                );
            }
            let vendor_names = match &e.vendor_icon {
                None => true,
                Some(serde_json::Value::String(s)) => !s.is_empty(),
                Some(serde_json::Value::Array(a)) => {
                    a.iter().all(|v| v.as_str().is_some_and(|s| !s.is_empty()))
                }
                Some(_) => false,
            };
            assert!(
                vendor_names,
                "{pack}: {}: vendorIcon is a file name or a list of them",
                e.name
            );
            used.push(e.icon.clone());
        }
        let dir = packs_dir().join(pack).join("icons");
        for file in std::fs::read_dir(&dir).unwrap() {
            let name = file.unwrap().file_name().into_string().unwrap();
            assert!(used.contains(&name), "{pack}: icons/{name} is not used");
        }
    }
}

/// The rasterizer draws what the icon says: a filled square covers its pixels, a stroke is
/// anti-aliased, and the PNG decodes at its size.
#[test]
fn the_rasterizer_draws_shapes() {
    let square = svg::render(
        r##"<svg viewBox="0 0 4 4" fill="#ff0000" stroke="none"><rect x="1" y="1" width="2" height="2"/></svg>"##,
        4,
    )
    .unwrap();
    let alpha: Vec<u8> = square.chunks(4).map(|p| p[3]).collect();
    assert_eq!(
        alpha,
        [0, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0]
    );
    assert_eq!(&square[5 * 4..5 * 4 + 3], &[255, 0, 0]);
    let line = svg::render(
        r##"<svg viewBox="0 0 24 24" fill="none" stroke="#2f9e5a" stroke-width="1.5"><path d="M4 12.25h16"/></svg>"##,
        24,
    )
    .unwrap();
    let row = |y: usize| line[(y * 24 + 12) * 4 + 3];
    // The stroke spans y 11.5 to 13: row 11 half covered, row 12 fully, row 13 not.
    assert_eq!((row(12), row(11), row(13), row(5)), (255, 128, 0, 0));
    let png = svg::png(&line, 24, 24);
    assert_eq!(archive::image_size(&png), Some((24, 24)));
    assert!(svg::render("<svg viewBox=\"0 0 24 24\"><text/></svg>", 24).is_err());
}
