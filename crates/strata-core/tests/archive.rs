//! Archi's archive format (`fixtures/archi/model_zipped.archimate`: `model.xml` and two images):
//! opening, saving unchanged byte for byte, edits saved into `model.xml` with images copied
//! byte for byte, images no longer used dropped (an archive with none left stays an archive, by
//! decision), and images added to an archive or to a plain model.

use strata_core::archive::{Archive, ArchiveImage, DosTime, MODEL_ENTRY, crc32};
use strata_core::{Command, Editor, LoadError, Model};

const ZIPPED: &[u8] = include_bytes!("../../../fixtures/archi/model_zipped.archimate");
const JPG: &str = "images/_F9Ip0Jb1EeOiBL92y1mEug.jpg";
const PNG: &str = "images/_Mpy0QJbjEeOMRJdWZYcr1g.png";

/// Each entry of a ZIP file as written: (name, local header + data + descriptor bytes), from
/// the central directory. An independent, minimal reading of the format for the checks below.
fn raw_entries(zip: &[u8]) -> Vec<(String, Vec<u8>)> {
    let u16_at = |at: usize| u16::from_le_bytes([zip[at], zip[at + 1]]) as usize;
    let u32_at = |at: usize| u32::from_le_bytes(zip[at..at + 4].try_into().unwrap()) as usize;
    let end = (0..zip.len() - 21)
        .rev()
        .find(|&i| zip[i..i + 4] == [0x50, 0x4b, 0x05, 0x06])
        .unwrap();
    let (count, cd) = (u16_at(end + 10), u32_at(end + 16));
    let mut at = cd;
    let mut offsets = Vec::new();
    for _ in 0..count {
        assert_eq!(&zip[at..at + 4], b"PK\x01\x02");
        let name_len = u16_at(at + 28);
        let name = String::from_utf8(zip[at + 46..at + 46 + name_len].to_vec()).unwrap();
        offsets.push((name, u32_at(at + 42)));
        at += 46 + name_len + u16_at(at + 30) + u16_at(at + 32);
    }
    let mut out = Vec::new();
    for (i, (name, start)) in offsets.iter().enumerate() {
        let end = offsets.get(i + 1).map_or(cd, |o| o.1);
        out.push((name.clone(), zip[*start..end].to_vec()));
    }
    out
}

fn model_xml(zip: &[u8]) -> Vec<u8> {
    Archive::read(zip.to_vec()).unwrap().1
}

fn editor() -> Editor {
    let mut e = Editor::load(ZIPPED.to_vec()).unwrap();
    e.seed_ids(7);
    e
}

/// The ids of the two notes showing the PNG (View1) and the one showing the JPG (View2).
const PNG_NOTES: [&str; 2] = [
    "id-ee48132c98aa4c48857cf758872f32f7",
    "id-afc062590d784274a7e9c808d2d246da",
];
const JPG_NOTE: &str = "id-9fca5f42c67a4e8b84431b6088fc2461";

#[test]
fn an_archive_opens_with_its_images_and_saves_byte_identical() {
    let e = editor();
    assert!(e.is_archive());
    assert_eq!(e.model().name().unwrap(), "Zip Test");
    assert_eq!(e.model().stats().views, 2);
    assert_eq!(
        e.images(),
        vec![
            ArchiveImage {
                path: JPG.into(),
                size: 6546
            },
            ArchiveImage {
                path: PNG.into(),
                size: 26511
            },
        ]
    );
    // The images inflate to what the ZIP's checksums say.
    let png = e.image(PNG).unwrap();
    assert!(png.starts_with(b"\x89PNG"));
    assert_eq!(crc32(&png), 0x56e0_1b89);
    assert!(e.image("model.xml").is_none(), "only images are images");
    assert_eq!(
        e.save(),
        ZIPPED,
        "an unmodified archive saves byte-identical"
    );
}

#[test]
fn model_xml_round_trips_byte_for_byte() {
    let (archive, xml) = Archive::read(ZIPPED.to_vec()).unwrap();
    let model = Model::load(xml.clone()).unwrap();
    assert_eq!(model.save(), xml, "model.xml as read is model.xml as saved");
    // Writing the same XML gives the archive back, even when it has to be rebuilt.
    let paths = model.image_paths();
    assert_eq!(paths, vec![PNG.to_string(), JPG.to_string()]);
    assert_eq!(archive.write(&xml, &paths, &[], None), ZIPPED);
}

#[test]
fn edits_are_saved_into_model_xml_and_images_are_copied_unchanged() {
    let mut e = editor();
    let before = String::from_utf8(model_xml(ZIPPED)).unwrap();
    e.execute(
        &Command::Rename {
            id: "id-9e7f2e0dbf484497b1e0f3937033e5cb".into(),
            name: "Renamed view".into(),
        },
        0.0,
    )
    .unwrap();
    let saved = e.save();
    assert_ne!(saved, ZIPPED);
    // model.xml changed on one line only.
    let after = String::from_utf8(model_xml(&saved)).unwrap();
    let diff: Vec<_> = before
        .lines()
        .zip(after.lines())
        .filter(|(a, b)| a != b)
        .collect();
    assert_eq!(before.lines().count(), after.lines().count());
    assert_eq!(diff.len(), 1, "{diff:?}");
    assert!(diff[0].1.contains(r#"name="Renamed view""#));
    // model.xml first, then the images, whose entries are the original bytes.
    let (old, new) = (raw_entries(ZIPPED), raw_entries(&saved));
    let names: Vec<_> = new.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(names, [MODEL_ENTRY, JPG, PNG]);
    assert_eq!(new[1..], old[1..], "image entries are copied byte for byte");
    // Reopened, the edit is there, and so are the images.
    let reopened = Editor::load(saved.clone()).unwrap();
    assert_eq!(
        reopened
            .model()
            .view("id-9e7f2e0dbf484497b1e0f3937033e5cb")
            .unwrap()
            .name,
        "Renamed view"
    );
    assert_eq!(reopened.image(PNG), e.image(PNG));
    assert_eq!(reopened.save(), saved, "saving again changes nothing");
    // Undo gives back the original file.
    e.undo().unwrap();
    assert_eq!(e.save(), ZIPPED);
}

#[test]
fn images_no_longer_shown_are_dropped_and_an_archive_stays_one() {
    let mut e = editor();
    e.execute(
        &Command::RemoveFromView {
            cut: false,
            ids: vec![JPG_NOTE.into()],
        },
        0.0,
    )
    .unwrap();
    let saved = e.save();
    let names: Vec<_> = raw_entries(&saved).into_iter().map(|(n, _)| n).collect();
    assert_eq!(
        names,
        [MODEL_ENTRY, PNG],
        "as Archi saves only the images in use"
    );
    e.execute(
        &Command::RemoveFromView {
            cut: false,
            ids: PNG_NOTES.iter().map(|s| s.to_string()).collect(),
        },
        0.0,
    )
    .unwrap();
    // Unlike Archi (which would save plain XML), an archive stays an archive: model.xml alone.
    let alone = e.save();
    let names: Vec<_> = raw_entries(&alone).into_iter().map(|(n, _)| n).collect();
    assert_eq!(names, [MODEL_ENTRY]);
    let reopened = Editor::load(alone).unwrap();
    assert!(reopened.is_archive());
    assert_eq!(reopened.model().save(), e.model().save());
    // Undone, the images come back from the archive held in memory.
    e.undo().unwrap();
    e.undo().unwrap();
    assert_eq!(e.save(), ZIPPED);
}

#[test]
fn broken_archives_are_refused_with_a_reason() {
    // A ZIP without model.xml.
    let mut no_model = ZIPPED.to_vec();
    let at = no_model
        .windows(9)
        .rposition(|w| w == b"model.xml")
        .unwrap();
    no_model[at..at + 9].copy_from_slice(b"other.xml");
    let err = Editor::load(no_model).unwrap_err();
    assert!(matches!(err, LoadError::BadArchive(_)), "{err}");
    assert!(err.to_string().contains("no model.xml"), "{err}");
    // A damaged model.xml (its checksum no longer matches).
    let mut damaged = ZIPPED.to_vec();
    damaged[60] ^= 0xff;
    let err = Editor::load(damaged).unwrap_err().to_string();
    assert!(err.contains("model.xml"), "{err}");
    // Cut short.
    let err = Editor::load(ZIPPED[..ZIPPED.len() / 2].to_vec()).unwrap_err();
    assert!(
        err.to_string().starts_with("the archive is damaged"),
        "{err}"
    );
    // Model::load reads plain XML only.
    assert_eq!(
        Model::load(ZIPPED.to_vec()).unwrap_err(),
        LoadError::Archive
    );
}

/// The DOS time and date of each entry, from its local header and its central record.
fn entry_dates(zip: &[u8]) -> Vec<(String, [u16; 4])> {
    let u16_at = |at: usize| u16::from_le_bytes([zip[at], zip[at + 1]]);
    let u32_at = |at: usize| u32::from_le_bytes(zip[at..at + 4].try_into().unwrap()) as usize;
    let end = (0..zip.len() - 21)
        .rev()
        .find(|&i| zip[i..i + 4] == [0x50, 0x4b, 0x05, 0x06])
        .unwrap();
    let mut at = u32_at(end + 16);
    let mut out = Vec::new();
    for _ in 0..u16_at(end + 10) {
        let name_len = u16_at(at + 28) as usize;
        let name = String::from_utf8(zip[at + 46..at + 46 + name_len].to_vec()).unwrap();
        let local = u32_at(at + 42);
        out.push((
            name,
            [
                u16_at(local + 10),
                u16_at(local + 12),
                u16_at(at + 12),
                u16_at(at + 14),
            ],
        ));
        at += 46 + name_len + u16_at(at + 30) as usize + u16_at(at + 32) as usize;
    }
    out
}

#[test]
fn a_saved_model_xml_is_dated_with_the_save_time_and_images_keep_theirs() {
    // Archi's ZipOutputStream dates every entry it writes with the save time; strata dates
    // model.xml when it rewrites it and keeps the images' entries (and dates) byte for byte.
    let now = DosTime::new(2026, 12, 4, 15, 42, 37);
    let mut e = editor();
    assert_eq!(e.save_at(Some(now)), ZIPPED, "unmodified: byte-identical");
    e.execute(
        &Command::Rename {
            id: "id-9e7f2e0dbf484497b1e0f3937033e5cb".into(),
            name: "Renamed view".into(),
        },
        0.0,
    )
    .unwrap();
    let saved = e.save_at(Some(now));
    let (old, new) = (entry_dates(ZIPPED), entry_dates(&saved));
    assert_eq!(new[0].0, MODEL_ENTRY);
    assert_ne!(old[0].1, [now.time, now.date, now.time, now.date]);
    assert_eq!(new[0].1, [now.time, now.date, now.time, now.date]);
    assert_eq!(new[1..], old[1..], "images keep their dates");
    assert_eq!(raw_entries(&saved)[1..], raw_entries(ZIPPED)[1..]);
    assert_eq!(model_xml(&saved), model_xml(&e.save()));
    // Without a time (the command line), model.xml keeps its date.
    assert_eq!(entry_dates(&e.save())[0].1, old[0].1);
    e.undo().unwrap();
    assert_eq!(e.save_at(Some(now)), ZIPPED);
}
