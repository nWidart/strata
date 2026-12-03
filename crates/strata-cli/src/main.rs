//! `strata`: command-line tools for Archi `.archimate` models. `check` arrives with milestone M4
//! (see POC-PLAN.md).

mod synth;

use std::alloc::{GlobalAlloc, Layout, System};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use strata_core::Model;

/// Counts heap bytes in use and their peak, for `--time`. Costs two atomic adds per allocation.
struct Counting;

static CURRENT: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

fn grew(by: usize) {
    let now = CURRENT.fetch_add(by, Ordering::Relaxed) + by;
    PEAK.fetch_max(now, Ordering::Relaxed);
}

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        // SAFETY: forwarded unchanged to the system allocator.
        let p = unsafe { System.alloc(layout) };
        if !p.is_null() {
            grew(layout.size());
        }
        p
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: forwarded unchanged to the system allocator.
        unsafe { System.dealloc(ptr, layout) };
        CURRENT.fetch_sub(layout.size(), Ordering::Relaxed);
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        // SAFETY: forwarded unchanged to the system allocator.
        let p = unsafe { System.realloc(ptr, layout, new_size) };
        if !p.is_null() {
            if new_size >= layout.size() {
                grew(new_size - layout.size());
            } else {
                CURRENT.fetch_sub(layout.size() - new_size, Ordering::Relaxed);
            }
        }
        p
    }
}

#[global_allocator]
static ALLOC: Counting = Counting;

/// Resets the peak to the current use, and returns the current use.
fn reset_peak() -> usize {
    let now = CURRENT.load(Ordering::Relaxed);
    PEAK.store(now, Ordering::Relaxed);
    now
}

const USAGE: &str = "\
Usage: strata <command> [options]

Command-line tools for Archi .archimate models (ArchiMate 3.2).

Commands:
  roundtrip <file> [--time]  load and save in memory; fail if the bytes differ
  stats <file>               count folders, concepts, views and diagram content
  gen --elements N [--views V] [--density D] [--seed S] --out <file>
                             write a synthetic model for performance tests

  -V, --version  print the version
  -h, --help     print this help
";

fn main() -> ExitCode {
    match run(std::env::args().skip(1).collect()) {
        Ok(out) => {
            print!("{out}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("strata: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run(args: Vec<String>) -> Result<String, String> {
    let rest = || args[1..].iter().map(String::as_str);
    match args.first().map(String::as_str) {
        Some("-V" | "--version") => Ok(format!("strata {}\n", env!("CARGO_PKG_VERSION"))),
        Some("-h" | "--help") | None => Ok(USAGE.to_string()),
        Some("roundtrip") => {
            let (file, time) = file_and_flag(rest(), "--time")?;
            roundtrip(file, time)
        }
        Some("stats") => {
            let (file, _) = file_and_flag(rest(), "")?;
            stats(file)
        }
        Some("gen") => gen_command(rest()),
        Some(other) => Err(format!("unknown command `{other}`\n\n{USAGE}")),
    }
}

fn file_and_flag<'a>(
    args: impl Iterator<Item = &'a str>,
    flag: &str,
) -> Result<(&'a str, bool), String> {
    let mut file = None;
    let mut on = false;
    for a in args {
        if !flag.is_empty() && a == flag {
            on = true;
        } else if a.starts_with('-') || file.is_some() {
            return Err(format!("unexpected argument `{a}`\n\n{USAGE}"));
        } else {
            file = Some(a);
        }
    }
    Ok((
        file.ok_or_else(|| format!("missing <file>\n\n{USAGE}"))?,
        on,
    ))
}

fn read(file: &str) -> Result<Vec<u8>, String> {
    std::fs::read(file).map_err(|e| format!("{file}: {e}"))
}

fn ms(since: Instant) -> f64 {
    since.elapsed().as_secs_f64() * 1000.0
}

fn mb(bytes: usize) -> f64 {
    bytes as f64 / (1024.0 * 1024.0)
}

fn roundtrip(file: &str, time: bool) -> Result<String, String> {
    let base = reset_peak();
    let t = Instant::now();
    let bytes = read(file)?;
    let read_ms = ms(t);
    let size = bytes.len();
    let original = bytes.clone();
    // Measure open without the comparison copy above.
    let base = base + size;
    reset_peak();
    let t = Instant::now();
    let model = Model::load(bytes).map_err(|e| format!("{file}: {e}"))?;
    let open_ms = ms(t);
    let open_peak = PEAK.load(Ordering::Relaxed) - base;
    let held = CURRENT.load(Ordering::Relaxed) - base;
    let t = Instant::now();
    let saved = model.save();
    let save_ms = ms(t);
    let total_peak = PEAK.load(Ordering::Relaxed) - base;

    if saved != original {
        let at = saved
            .iter()
            .zip(&original)
            .position(|(a, b)| a != b)
            .unwrap_or(saved.len().min(original.len()));
        let line = original[..at].iter().filter(|&&b| b == b'\n').count() + 1;
        return Err(format!(
            "{file}: saved bytes differ from the file at byte {at} (line {line}); {} bytes saved, \
             {size} read",
            saved.len()
        ));
    }
    let s = model.stats();
    let mut out = format!(
        "{file}: identical ({size} bytes, {} nodes; {} elements, {} relationships, {} views)\n",
        model.doc().node_count(),
        s.elements,
        s.relationships,
        s.views + s.sketch_views + s.canvas_views
    );
    if time {
        let x = |n: usize| n as f64 / size.max(1) as f64;
        out.push_str(&format!(
            "  read          {read_ms:8.1} ms\n  parse+index   {open_ms:8.1} ms\n  save          {save_ms:8.1} ms\n  heap held     {:8.1} MB ({:.2}x file, incl. the source bytes)\n  peak at open  {:8.1} MB ({:.2}x file)\n  peak at save  {:8.1} MB ({:.2}x file, incl. the saved copy)\n",
            mb(held),
            x(held),
            mb(open_peak),
            x(open_peak),
            mb(total_peak),
            x(total_peak),
        ));
    }
    Ok(out)
}

fn stats(file: &str) -> Result<String, String> {
    let model = Model::load(read(file)?).map_err(|e| format!("{file}: {e}"))?;
    let mut out = format!(
        "{}: \"{}\", version {}\n",
        file,
        model.name().unwrap_or_default(),
        model.version()
    );
    for (label, n) in model.stats().rows() {
        out.push_str(&format!("  {label:<20} {n:>8}\n"));
    }
    if model.is_newer_than_archi() {
        out.push_str("  note: written by a newer Archi; unknown content is kept on save\n");
    }
    Ok(out)
}

fn gen_command<'a>(mut args: impl Iterator<Item = &'a str>) -> Result<String, String> {
    let mut o = synth::Options {
        elements: 0,
        views: 10,
        seed: 1,
        density: 1.0,
    };
    let mut out = None;
    while let Some(a) = args.next() {
        let mut value = || {
            args.next()
                .ok_or_else(|| format!("`{a}` needs a value\n\n{USAGE}"))
        };
        let number = |v: &str| {
            v.parse::<usize>()
                .map_err(|_| format!("`{a}` needs a number, got `{v}`"))
        };
        match a {
            "--elements" => o.elements = number(value()?)?,
            "--views" => o.views = number(value()?)?,
            "--seed" => o.seed = number(value()?)? as u64,
            "--density" => {
                let v = value()?;
                o.density = v
                    .parse::<f64>()
                    .ok()
                    .filter(|d| (0.0..=8.0).contains(d))
                    .ok_or_else(|| format!("`--density` needs a number from 0 to 8, got `{v}`"))?
            }
            "--out" => out = Some(value()?),
            _ => return Err(format!("unexpected argument `{a}`\n\n{USAGE}")),
        }
    }
    let out = out.ok_or_else(|| format!("missing --out <file>\n\n{USAGE}"))?;
    if o.elements == 0 {
        return Err(format!("missing --elements N\n\n{USAGE}"));
    }
    let (xml, c) = synth::generate(&o);
    std::fs::write(out, &xml).map_err(|e| format!("{out}: {e}"))?;
    Ok(format!(
        "{out}: {:.1} MB, {} elements, {} relationships, {} views, {} diagram objects, {} connections\n",
        mb(xml.len()),
        c.elements,
        c.relationships,
        c.views,
        c.diagram_objects,
        c.connections
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    fn fixture(name: &str) -> String {
        format!(
            "{}/../../fixtures/archi/{name}.archimate",
            env!("CARGO_MANIFEST_DIR")
        )
    }

    #[test]
    fn prints_the_version() {
        let want = format!("strata {}\n", env!("CARGO_PKG_VERSION"));
        assert_eq!(run(args(&["--version"])), Ok(want.clone()));
        assert_eq!(run(args(&["-V"])), Ok(want));
    }

    #[test]
    fn refuses_unknown_commands() {
        assert!(
            run(args(&["frobnicate"]))
                .unwrap_err()
                .contains("frobnicate")
        );
        assert_eq!(run(args(&[])), Ok(USAGE.to_string()));
        assert!(
            run(args(&["roundtrip"]))
                .unwrap_err()
                .contains("missing <file>")
        );
        assert!(
            run(args(&["stats", "a", "b"]))
                .unwrap_err()
                .contains("unexpected")
        );
        assert!(
            run(args(&["gen", "--out", "x"]))
                .unwrap_err()
                .contains("--elements")
        );
    }

    #[test]
    fn roundtrip_reports_identity_and_timing() {
        let out = run(args(&["roundtrip", &fixture("Archisurance"), "--time"])).unwrap();
        assert!(out.contains("identical (110250 bytes"), "{out}");
        assert!(out.contains("176 relationships, 17 views"), "{out}");
        assert!(out.contains("parse+index"), "{out}");
        let err = run(args(&["roundtrip", &fixture("model_zipped")])).unwrap_err();
        assert!(err.contains("not supported yet"), "{err}");
        let err = run(args(&["roundtrip", &fixture("compatibility_test2")])).unwrap_err();
        assert!(err.contains("1.6.1"), "{err}");
    }

    #[test]
    fn stats_lists_counts() {
        let out = run(args(&["stats", &fixture("Archisurance")])).unwrap();
        assert!(out.contains("\"Archisurance\", version 5.0.0"), "{out}");
        assert!(out.contains("diagram objects           222"), "{out}");
        assert!(out.contains("bendpoints                 38"), "{out}");
    }

    #[test]
    fn gen_writes_a_model_that_round_trips() {
        let dir = std::env::temp_dir().join(format!("strata-gen-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("gen.archimate");
        let file = file.to_str().unwrap();
        let out = run(args(&[
            "gen",
            "--elements",
            "300",
            "--views",
            "3",
            "--out",
            file,
        ]))
        .unwrap();
        assert!(out.contains("300 elements"), "{out}");
        assert!(
            run(args(&["roundtrip", file]))
                .unwrap()
                .contains("identical")
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
