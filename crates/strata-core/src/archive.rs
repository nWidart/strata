//! Archi's archive format: a ZIP file holding the model as `model.xml` and the images its
//! diagrams show under `images/`. Archi writes it when a model has images (and is not in a Git
//! folder); otherwise a `.archimate` file is the plain XML.
//!
//! What Archi does (`com.archimatetool.editor.model.IArchiveManager` and
//! `impl.ArchiveManager`, Archi master `ef9a6a38`):
//!
//! - **Detecting**: a file is an archive when it opens as a ZIP with a `model.xml` entry
//!   (`IArchiveManager.FACTORY.isArchiveFile`). The model is read from `model.xml`, images from
//!   every entry whose name starts with `images/` (`loadImagesFromModelFile`).
//! - **Saving** (`saveModel`): with `java.util.zip.ZipOutputStream`, `model.xml` first, then
//!   each image the model refers to by an `imagePath` attribute and that is loaded
//!   (`saveImagesToArchiveFile`), deflated, with data descriptors (flags `0x0808`, version 20).
//!   Images no longer referred to are dropped. When the model refers to no loaded image
//!   (`hasImages`), Archi saves plain XML instead. In a folder holding `.git`, Archi saves plain
//!   XML and the images as files in an `images` folder next to it (`useArchiveFormat`).
//! - **Adding** an image (`addImageFromFile`, `addByteContentEntry`): bytes equal to an image
//!   already held are not added again (that image's path is used); otherwise they must decode
//!   as an image, and are named `images/` + `EcoreUtil.generateUUID()` + the file's extension.
//!
//! strata departs from Archi in one place, by decision (PLAN.md, Decisions): an archive that no
//! longer refers to any image stays an archive (a ZIP holding `model.xml` alone), which Archi
//! reads, instead of turning back into plain XML. A plain model that gains its first image is
//! saved as an archive as Archi saves it (the app says so once), or, beside a `.git` folder, as
//! plain XML with an `images` folder (the desktop app writes the folder).
//!
//! strata copies every kept image entry byte for byte (local header, compressed data and data
//! descriptor) and rewrites only `model.xml`, deflated like Archi's. Archi makes a new
//! `ZipEntry` for each entry, so `ZipOutputStream` stamps every one with the save time (DOS
//! date and time, local); strata stamps `model.xml` when it rewrites it and the caller gives
//! the time ([`DosTime`]), and keeps the images' dates, so they stay byte for byte. An archive
//! whose model and images did not change saves byte-identical, dates included.

use std::fmt;

/// The model's entry in an archive.
pub const MODEL_ENTRY: &str = "model.xml";
/// Where Archi keeps images in an archive.
pub const IMAGES_PREFIX: &str = "images/";

const LOCAL: u32 = 0x0403_4b50;
const CENTRAL: u32 = 0x0201_4b50;
const END: u32 = 0x0605_4b50;
const DESCRIPTOR: u32 = 0x0807_4b50;
/// General purpose flag bit 3: sizes and CRC follow the data in a data descriptor.
const HAS_DESCRIPTOR: u16 = 0x0008;
const STORED: u16 = 0;
const DEFLATED: u16 = 8;
/// Archi's level: `ZipOutputStream`'s default, zlib's 6.
const LEVEL: u8 = 6;

/// A ZIP entry's modification time: MS-DOS time and date fields, in local time, as Java's
/// `ZipEntry.setTime` stores it (2-second resolution, years 1980 to 2107).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DosTime {
    pub time: u16,
    pub date: u16,
}

impl DosTime {
    /// From a local date and time (`month` 1-12, `day` 1-31); years before 1980 give Java's
    /// 1980-01-01 00:00 and later ones than 2107 its last representable day.
    pub fn new(year: u32, month: u32, day: u32, hour: u32, minute: u32, second: u32) -> DosTime {
        if year < 1980 {
            return DosTime {
                time: 0,
                date: (1 << 5) | 1,
            };
        }
        let year = year.min(2107);
        DosTime {
            time: ((hour.min(23) << 11) | (minute.min(59) << 5) | (second.min(59) / 2)) as u16,
            date: (((year - 1980) << 9) | (month.clamp(1, 12) << 5) | day.clamp(1, 31)) as u16,
        }
    }
}

/// Whether these bytes start like a ZIP file (an archive model, or not a model at all).
pub fn looks_like_zip(bytes: &[u8]) -> bool {
    bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06")
}

/// The width and height an image's header gives (PNG, JPEG, GIF, BMP, ICO; TIFF is accepted
/// at any size): `None` when the bytes do not decode as an image Archi shows (SWT's
/// `ImageData` reads these formats). Only the header is read, not the pixels.
pub fn image_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let be16 = |at: usize| {
        bytes
            .get(at..at + 2)
            .map(|s| u16::from_be_bytes([s[0], s[1]]) as u32)
    };
    let be32 = |at: usize| {
        bytes
            .get(at..at + 4)
            .map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
    };
    let le16 = |at: usize| {
        bytes
            .get(at..at + 2)
            .map(|s| u16::from_le_bytes([s[0], s[1]]) as u32)
    };
    let le32 = |at: usize| {
        bytes
            .get(at..at + 4)
            .map(|s| i32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    };
    let size = match media_type(bytes)? {
        "image/png" if bytes.get(12..16) == Some(b"IHDR") => (be32(16)?, be32(20)?),
        "image/gif" => (le16(6)?, le16(8)?),
        "image/bmp" => (le32(18)?.unsigned_abs(), le32(22)?.unsigned_abs()),
        "image/x-icon" => {
            let (w, h) = (*bytes.get(6)? as u32, *bytes.get(7)? as u32);
            (if w == 0 { 256 } else { w }, if h == 0 { 256 } else { h })
        }
        "image/tiff" => (1, 1),
        "image/jpeg" => {
            // The first start-of-frame marker holds the size.
            let mut at = 2;
            loop {
                if *bytes.get(at)? != 0xff {
                    return None;
                }
                let marker = *bytes.get(at + 1)?;
                if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
                    break (be16(at + 7)?, be16(at + 5)?);
                }
                at += 2 + be16(at + 2)? as usize;
            }
        }
        _ => return None,
    };
    (size.0 > 0 && size.1 > 0).then_some(size)
}

/// The extension Archi gives an image of this media type when the file name has none.
pub fn extension(media_type: &str) -> &'static str {
    match media_type {
        "image/png" => ".png",
        "image/jpeg" => ".jpg",
        "image/gif" => ".gif",
        "image/bmp" => ".bmp",
        "image/x-icon" => ".ico",
        "image/tiff" => ".tif",
        _ => "",
    }
}

/// The media type of an image's bytes, by its signature; `None` for anything else.
pub fn media_type(bytes: &[u8]) -> Option<&'static str> {
    const SIGNATURES: &[(&[u8], &str)] = &[
        (b"\x89PNG\r\n\x1a\n", "image/png"),
        (b"\xff\xd8\xff", "image/jpeg"),
        (b"GIF87a", "image/gif"),
        (b"GIF89a", "image/gif"),
        (b"BM", "image/bmp"),
        (b"\x00\x00\x01\x00", "image/x-icon"),
        (b"II*\x00", "image/tiff"),
        (b"MM\x00*", "image/tiff"),
    ];
    SIGNATURES
        .iter()
        .find(|(sig, _)| bytes.starts_with(sig))
        .map(|&(_, ty)| ty)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ArchiveError {
    /// Not a readable ZIP file; says what is wrong.
    Corrupt(String),
    /// A ZIP file without `model.xml`: not an Archi model.
    NoModel,
    /// ZIP features Archi never writes (ZIP64, encryption, other compression methods).
    Unsupported(String),
}

impl fmt::Display for ArchiveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ArchiveError::Corrupt(why) => write!(f, "the archive is damaged: {why}"),
            ArchiveError::NoModel => write!(
                f,
                "this ZIP file holds no model.xml, so it is not an Archi model archive"
            ),
            ArchiveError::Unsupported(what) => {
                write!(f, "the archive uses {what}, which Archi does not write")
            }
        }
    }
}

impl std::error::Error for ArchiveError {}

fn corrupt(why: &str) -> ArchiveError {
    ArchiveError::Corrupt(why.to_string())
}

/// One entry, as found in the file: where its bytes are, and its central directory record.
#[derive(Debug, Clone)]
struct Entry {
    name: String,
    method: u16,
    flags: u16,
    crc: u32,
    compressed: usize,
    size: usize,
    /// The local header, compressed data and data descriptor: `bytes[local..local + len]`.
    local: usize,
    len: usize,
    /// Where the compressed data starts.
    data: usize,
    /// The central directory record: `bytes[central..central + central_len]`.
    central: usize,
    central_len: usize,
}

/// An archive model's container: everything but the model's XML, which the [`crate::Model`]
/// holds. Keeps the file's bytes, so images are written back exactly as read.
#[derive(Debug, Clone)]
pub struct Archive {
    bytes: Vec<u8>,
    entries: Vec<Entry>,
    /// Index of `model.xml` in `entries`.
    model: usize,
    /// The end of central directory record's comment.
    comment: (usize, usize),
}

/// An image in an archive (`ArchiveImage` in `web/src/model.ts`).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ArchiveImage {
    /// The entry name, as models refer to it (`images/_Mpy0QJbjEeOMRJdWZYcr1g.png`).
    pub path: String,
    /// Bytes, uncompressed.
    pub size: usize,
}

fn u16_at(b: &[u8], at: usize) -> Result<u16, ArchiveError> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(|| corrupt("it ends early"))
}

fn u32_at(b: &[u8], at: usize) -> Result<u32, ArchiveError> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| corrupt("it ends early"))
}

fn put_u32(b: &mut [u8], at: usize, v: u32) {
    b[at..at + 4].copy_from_slice(&v.to_le_bytes());
}

fn put_u16(b: &mut [u8], at: usize, v: u16) {
    b[at..at + 2].copy_from_slice(&v.to_le_bytes());
}

impl Archive {
    /// Reads an archive: the container and `model.xml`'s bytes (inflated and checked).
    pub fn read(bytes: Vec<u8>) -> Result<(Archive, Vec<u8>), ArchiveError> {
        let (entries, comment) = read_directory(&bytes)?;
        let model = entries
            .iter()
            .position(|e| e.name == MODEL_ENTRY)
            .ok_or(ArchiveError::NoModel)?;
        let archive = Archive {
            entries,
            model,
            comment,
            bytes,
        };
        let xml = archive.inflate(&archive.entries[model])?;
        Ok((archive, xml))
    }

    fn inflate(&self, e: &Entry) -> Result<Vec<u8>, ArchiveError> {
        inflate(&self.bytes, e)
    }
}

/// A ZIP file's entries, from its central directory, and where the end record's comment is.
fn read_directory(b: &[u8]) -> Result<(Vec<Entry>, (usize, usize)), ArchiveError> {
    // The end of central directory record: 22 bytes and a comment of up to 64 KiB.
    let lowest = b.len().saturating_sub(22 + 0xffff);
    let end = (lowest..=b.len().saturating_sub(22))
        .rev()
        .find(|&i| u32_at(b, i).ok() == Some(END))
        .ok_or_else(|| corrupt("it has no central directory"))?;
    let count = u16_at(b, end + 10)? as usize;
    let cd_size = u32_at(b, end + 12)? as usize;
    let cd_offset = u32_at(b, end + 16)? as usize;
    let comment_len = u16_at(b, end + 20)? as usize;
    if count == 0xffff || cd_offset == 0xffff_ffff || cd_size == 0xffff_ffff {
        return Err(ArchiveError::Unsupported("ZIP64".into()));
    }
    if cd_offset + cd_size > end || end + 22 + comment_len > b.len() {
        return Err(corrupt("its central directory is out of place"));
    }
    let mut entries = Vec::with_capacity(count);
    let mut at = cd_offset;
    for _ in 0..count {
        if u32_at(b, at)? != CENTRAL {
            return Err(corrupt("a central directory record is missing"));
        }
        let flags = u16_at(b, at + 8)?;
        let method = u16_at(b, at + 10)?;
        let crc = u32_at(b, at + 16)?;
        let compressed = u32_at(b, at + 20)? as usize;
        let size = u32_at(b, at + 24)? as usize;
        let name_len = u16_at(b, at + 28)? as usize;
        let extra_len = u16_at(b, at + 30)? as usize;
        let comment_len = u16_at(b, at + 32)? as usize;
        let local = u32_at(b, at + 42)? as usize;
        let name = b
            .get(at + 46..at + 46 + name_len)
            .ok_or_else(|| corrupt("it ends early"))?;
        // Java writes names in UTF-8 (flag bit 11); others are read the same way.
        let name = String::from_utf8_lossy(name).into_owned();
        if flags & 1 != 0 {
            return Err(ArchiveError::Unsupported("encryption".into()));
        }
        if method != STORED && method != DEFLATED {
            return Err(ArchiveError::Unsupported(format!(
                "compression method {method}"
            )));
        }
        if compressed == 0xffff_ffff || size == 0xffff_ffff || local == 0xffff_ffff {
            return Err(ArchiveError::Unsupported("ZIP64".into()));
        }
        let central_len = 46 + name_len + extra_len + comment_len;
        if u32_at(b, local)? != LOCAL {
            return Err(corrupt(&format!("the entry {name} is missing")));
        }
        let data = local + 30 + u16_at(b, local + 26)? as usize + u16_at(b, local + 28)? as usize;
        let mut end_of_entry = data + compressed;
        if flags & HAS_DESCRIPTOR != 0 {
            // A data descriptor, with or without its optional signature.
            end_of_entry += if u32_at(b, end_of_entry).ok() == Some(DESCRIPTOR) {
                16
            } else {
                12
            };
        }
        if end_of_entry > cd_offset {
            return Err(corrupt(&format!("the entry {name} runs past its end")));
        }
        entries.push(Entry {
            name,
            method,
            flags,
            crc,
            compressed,
            size,
            local,
            len: end_of_entry - local,
            data,
            central: at,
            central_len,
        });
        at += central_len;
    }
    Ok((entries, (end + 22, comment_len)))
}

/// An entry's bytes, inflated and checked.
fn inflate(bytes: &[u8], e: &Entry) -> Result<Vec<u8>, ArchiveError> {
    let raw = &bytes[e.data..e.data + e.compressed];
    let out = match e.method {
        STORED => raw.to_vec(),
        _ => miniz_oxide::inflate::decompress_to_vec_with_limit(raw, e.size)
            .map_err(|_| corrupt(&format!("{} does not inflate", e.name)))?,
    };
    if out.len() != e.size || crc32(&out) != e.crc {
        return Err(corrupt(&format!("{} fails its checksum", e.name)));
    }
    Ok(out)
}

/// Any ZIP file, read for its files (a vendor's icon set the user downloaded).
#[derive(Debug, Clone)]
pub struct Zip {
    bytes: Vec<u8>,
    entries: Vec<Entry>,
}

impl Zip {
    pub fn read(bytes: Vec<u8>) -> Result<Zip, ArchiveError> {
        let (entries, _) = read_directory(&bytes)?;
        Ok(Zip { bytes, entries })
    }

    /// The names of its files (not folders), in file order.
    pub fn names(&self) -> Vec<String> {
        self.entries
            .iter()
            .filter(|e| !e.name.ends_with('/'))
            .map(|e| e.name.clone())
            .collect()
    }

    /// A file's bytes; `None` when there is no such file or it does not inflate.
    pub fn file(&self, name: &str) -> Option<Vec<u8>> {
        let e = self.entries.iter().find(|e| e.name == name)?;
        inflate(&self.bytes, e).ok()
    }
}

impl Archive {
    /// The images in the archive (entries under `images/`), in file order.
    pub fn images(&self) -> Vec<ArchiveImage> {
        self.entries
            .iter()
            .filter(|e| e.name.starts_with(IMAGES_PREFIX))
            .map(|e| ArchiveImage {
                path: e.name.clone(),
                size: e.size,
            })
            .collect()
    }

    /// An image's bytes, inflated; `None` when the archive has no such image.
    pub fn image(&self, path: &str) -> Option<Vec<u8>> {
        let e = self
            .entries
            .iter()
            .find(|e| e.name == path && e.name.starts_with(IMAGES_PREFIX))?;
        self.inflate(e).ok()
    }

    /// The archive to save for this model XML: `model.xml`, the images `referenced` (by
    /// `imagePath`) that the archive holds, then `added` images (new entries, written as Java's
    /// `ZipOutputStream` writes them). An archive that refers to no image stays an archive (see
    /// the module notes). Unchanged XML and images give the original bytes. A changed
    /// `model.xml` and new entries are dated `now` (else `model.xml` keeps its date); images
    /// keep theirs.
    pub fn write(
        &self,
        xml: &[u8],
        referenced: &[String],
        added: &[(&str, &[u8])],
        now: Option<DosTime>,
    ) -> Vec<u8> {
        let images: Vec<&Entry> = self
            .entries
            .iter()
            .filter(|e| e.name.starts_with(IMAGES_PREFIX) && referenced.contains(&e.name))
            .collect();
        let model = &self.entries[self.model];
        let same_model = xml.len() == model.size
            && crc32(xml) == model.crc
            && self.inflate(model).is_ok_and(|old| old == xml);
        let same_entries = self.model == 0
            && images.len() + 1 == self.entries.len()
            && images
                .iter()
                .zip(&self.entries[1..])
                .all(|(a, b)| a.name == b.name);
        if same_model && same_entries && added.is_empty() {
            return self.bytes.clone();
        }

        let mut out = Vec::with_capacity(self.bytes.len() + xml.len() / 4);
        let mut central: Vec<u8> = Vec::new();
        // model.xml: its own local header and central record, with the new data.
        {
            let data = match model.method {
                STORED => xml.to_vec(),
                _ => miniz_oxide::deflate::compress_to_vec(xml, LEVEL),
            };
            let crc = crc32(xml);
            let offset = out.len();
            let mut header = self.bytes[model.local..model.data].to_vec();
            let mut record = self.bytes[model.central..model.central + model.central_len].to_vec();
            if let Some(now) = now.filter(|_| !same_model) {
                put_u16(&mut header, 10, now.time);
                put_u16(&mut header, 12, now.date);
                put_u16(&mut record, 12, now.time);
                put_u16(&mut record, 14, now.date);
            }
            if model.flags & HAS_DESCRIPTOR == 0 {
                put_u32(&mut header, 14, crc);
                put_u32(&mut header, 18, data.len() as u32);
                put_u32(&mut header, 22, xml.len() as u32);
            }
            out.extend_from_slice(&header);
            out.extend_from_slice(&data);
            if model.flags & HAS_DESCRIPTOR != 0 {
                for v in [DESCRIPTOR, crc, data.len() as u32, xml.len() as u32] {
                    out.extend_from_slice(&v.to_le_bytes());
                }
            }
            put_u32(&mut record, 16, crc);
            put_u32(&mut record, 20, data.len() as u32);
            put_u32(&mut record, 24, xml.len() as u32);
            put_u32(&mut record, 42, offset as u32);
            central.extend_from_slice(&record);
        }
        let entries = 1 + images.len() + added.len();
        // Images: copied byte for byte; only their offsets in the central directory change.
        for e in images {
            let offset = out.len();
            out.extend_from_slice(&self.bytes[e.local..e.local + e.len]);
            let mut record = self.bytes[e.central..e.central + e.central_len].to_vec();
            put_u32(&mut record, 42, offset as u32);
            central.extend_from_slice(&record);
        }
        let time = now.unwrap_or(DosTime {
            time: u16_at(&self.bytes, model.local + 10).unwrap_or(0),
            date: u16_at(&self.bytes, model.local + 12).unwrap_or(33),
        });
        for (name, data) in added {
            java_entry(&mut out, &mut central, name, data, time);
        }
        let (at, len) = self.comment;
        finish(&mut out, &central, entries, &self.bytes[at..at + len]);
        out
    }

    /// A new archive, as Archi's `saveModelToArchiveFile` writes one: `model.xml`, then each
    /// image, deflated, dated `now` (1980-01-01 when not given).
    pub fn create(xml: &[u8], images: &[(&str, &[u8])], now: Option<DosTime>) -> Vec<u8> {
        let mut entries = vec![(MODEL_ENTRY, xml)];
        entries.extend_from_slice(images);
        zip(&entries, now)
    }
}

/// A ZIP file of these entries, in this order, as Java's `ZipOutputStream` writes one (as
/// Archi writes its archives and `.architemplate` files), dated `now` (1980-01-01 when not
/// given).
pub fn zip(entries: &[(&str, &[u8])], now: Option<DosTime>) -> Vec<u8> {
    let time = now.unwrap_or(DosTime::new(1980, 1, 1, 0, 0, 0));
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data) in entries {
        java_entry(&mut out, &mut central, name, data, time);
    }
    finish(&mut out, &central, entries.len(), &[]);
    out
}

/// Appends one deflated entry as `java.util.zip.ZipOutputStream` writes it (version 20, UTF-8
/// names and a data descriptor: flags `0x0808`, no extra field), and its central record.
fn java_entry(out: &mut Vec<u8>, central: &mut Vec<u8>, name: &str, data: &[u8], at: DosTime) {
    let deflated = miniz_oxide::deflate::compress_to_vec(data, LEVEL);
    let crc = crc32(data);
    let offset = out.len() as u32;
    let flags = HAS_DESCRIPTOR | 0x0800;
    let mut header = Vec::with_capacity(30 + name.len());
    header.extend_from_slice(&LOCAL.to_le_bytes());
    for v in [20, flags, DEFLATED, at.time, at.date] {
        header.extend_from_slice(&v.to_le_bytes());
    }
    header.extend_from_slice(&[0; 12]); // crc and sizes: in the data descriptor
    header.extend_from_slice(&(name.len() as u16).to_le_bytes());
    header.extend_from_slice(&0u16.to_le_bytes());
    header.extend_from_slice(name.as_bytes());
    out.extend_from_slice(&header);
    out.extend_from_slice(&deflated);
    for v in [DESCRIPTOR, crc, deflated.len() as u32, data.len() as u32] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    central.extend_from_slice(&CENTRAL.to_le_bytes());
    for v in [20u16, 20, flags, DEFLATED, at.time, at.date] {
        central.extend_from_slice(&v.to_le_bytes());
    }
    for v in [crc, deflated.len() as u32, data.len() as u32] {
        central.extend_from_slice(&v.to_le_bytes());
    }
    // Name length, extra and comment lengths, disk, internal and external attributes.
    central.extend_from_slice(&(name.len() as u16).to_le_bytes());
    central.extend_from_slice(&[0; 12]);
    central.extend_from_slice(&offset.to_le_bytes());
    central.extend_from_slice(name.as_bytes());
}

/// Appends the central directory and its end record.
fn finish(out: &mut Vec<u8>, central: &[u8], entries: usize, comment: &[u8]) {
    let cd_offset = out.len();
    let entries = entries as u16;
    out.extend_from_slice(central);
    out.extend_from_slice(&END.to_le_bytes());
    out.extend_from_slice(&[0, 0, 0, 0]); // this disk, the disk the directory starts on
    out.extend_from_slice(&entries.to_le_bytes());
    out.extend_from_slice(&entries.to_le_bytes());
    out.extend_from_slice(&(central.len() as u32).to_le_bytes());
    out.extend_from_slice(&(cd_offset as u32).to_le_bytes());
    out.extend_from_slice(&(comment.len() as u16).to_le_bytes());
    out.extend_from_slice(comment);
}

/// CRC-32 (IEEE 802.3), as ZIP stores it.
pub fn crc32(bytes: &[u8]) -> u32 {
    const TABLE: [u32; 256] = {
        let mut t = [0u32; 256];
        let mut i = 0;
        while i < 256 {
            let mut c = i as u32;
            let mut k = 0;
            while k < 8 {
                c = if c & 1 != 0 {
                    0xedb8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
                k += 1;
            }
            t[i] = c;
            i += 1;
        }
        t
    };
    let mut c = !0u32;
    for &b in bytes {
        c = TABLE[((c ^ b as u32) & 0xff) as usize] ^ (c >> 8);
    }
    !c
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_image_types() {
        assert_eq!(media_type(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(media_type(b"\xff\xd8\xff\xe0"), Some("image/jpeg"));
        assert_eq!(media_type(b"GIF89a.."), Some("image/gif"));
        assert_eq!(media_type(b"BM...."), Some("image/bmp"));
        assert_eq!(media_type(b"<svg"), None);
        assert_eq!(media_type(b""), None);
    }

    #[test]
    fn crc32_matches_the_standard_check_value() {
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
        assert_eq!(crc32(b""), 0);
    }

    #[test]
    fn dos_times_are_packed_as_java_packs_them() {
        // 2026-12-04 15:42:37 local: 37 s is stored as 18 two-second units.
        let t = DosTime::new(2026, 12, 4, 15, 42, 37);
        assert_eq!(t.time, (15 << 11) | (42 << 5) | 18);
        assert_eq!(t.date, (46 << 9) | (12 << 5) | 4);
        assert_eq!(
            DosTime::new(1970, 1, 1, 0, 0, 0),
            DosTime { time: 0, date: 33 }
        );
    }

    #[test]
    fn damaged_archives_are_refused_with_a_reason() {
        assert!(matches!(
            Archive::read(b"PK\x03\x04 not really".to_vec()),
            Err(ArchiveError::Corrupt(_))
        ));
        // An empty ZIP: just the end record.
        let mut empty = END.to_le_bytes().to_vec();
        empty.extend_from_slice(&[0; 18]);
        assert_eq!(Archive::read(empty).unwrap_err(), ArchiveError::NoModel);
    }
}
