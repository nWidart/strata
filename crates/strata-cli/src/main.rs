//! `strata`: command-line tools for Archi `.archimate` models.

mod synth;

use std::alloc::{GlobalAlloc, Layout, System};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use strata_core::Editor;
use strata_core::validate::Severity;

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
  check <file> [--json]      validate against ArchiMate 3.2 and Archi's model checks;
                             exit 1 when there are errors, 2 when the file cannot be read
  stats <file>               count folders, concepts, views and diagram content
  profiles <file> [--json]   list the specializations, their type, image and use count
  bench <file>               time commands, undo and validation (the 5 ms command gate)
  gen --elements N [--views V] [--density D] [--seed S] --out <file>
                             write a synthetic model for performance tests

  -V, --version  print the version
  -h, --help     print this help
";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("check") {
        let rest = args[1..].iter().map(String::as_str);
        return match file_and_flag(rest, "--json").and_then(|(file, json)| check(file, json)) {
            Ok((out, errors)) => {
                print!("{out}");
                if errors {
                    ExitCode::from(1)
                } else {
                    ExitCode::SUCCESS
                }
            }
            Err(e) => {
                eprintln!("strata: {e}");
                ExitCode::from(2)
            }
        };
    }
    match run(args) {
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
        Some("bench") => {
            let (file, _) = file_and_flag(rest(), "")?;
            bench(file)
        }
        Some("roundtrip") => {
            let (file, time) = file_and_flag(rest(), "--time")?;
            roundtrip(file, time)
        }
        Some("stats") => {
            let (file, _) = file_and_flag(rest(), "")?;
            stats(file)
        }
        Some("profiles") => {
            let (file, json) = file_and_flag(rest(), "--json")?;
            profiles(file, json)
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
    let editor = Editor::load(bytes).map_err(|e| format!("{file}: {e}"))?;
    let model = editor.model();
    let open_ms = ms(t);
    let open_peak = PEAK.load(Ordering::Relaxed).saturating_sub(base);
    let held = CURRENT.load(Ordering::Relaxed).saturating_sub(base);
    let t = Instant::now();
    let saved = editor.save();
    let save_ms = ms(t);
    let total_peak = PEAK.load(Ordering::Relaxed).saturating_sub(base);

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

/// `strata check`: the validator's report as `file:line: severity: message` lines and a
/// summary, or as JSON; also whether there are errors (the exit status).
fn check(file: &str, json: bool) -> Result<(String, bool), String> {
    let mut editor = Editor::load(read(file)?).map_err(|e| format!("{file}: {e}"))?;
    let report = editor.problems().clone();
    let errors = report.has_errors();
    if json {
        #[derive(serde::Serialize)]
        struct Out<'a> {
            file: &'a str,
            #[serde(flatten)]
            report: &'a strata_core::validate::Report,
        }
        let mut out = serde_json::to_string_pretty(&Out {
            file,
            report: &report,
        })
        .map_err(|e| e.to_string())?;
        out.push('\n');
        return Ok((out, errors));
    }
    let mut out = String::new();
    for p in &report.problems {
        let severity = match p.severity {
            Severity::Error => "error",
            Severity::Warning => "warning",
            Severity::Info => "note",
        };
        out.push_str(&format!("{file}:{}: {severity}: {}\n", p.line, p.message));
    }
    let n = |count: usize, one: &str| match count {
        1 => format!("1 {one}"),
        _ => format!("{count} {one}s"),
    };
    out.push_str(&format!(
        "{file}: {}, {}, {}; {} checked against ArchiMate 3.2\n",
        n(report.errors, "error"),
        n(report.warnings, "warning"),
        n(report.infos, "note"),
        n(report.relationships, "relationship"),
    ));
    Ok((out, errors))
}

fn stats(file: &str) -> Result<String, String> {
    let editor = Editor::load(read(file)?).map_err(|e| format!("{file}: {e}"))?;
    let model = editor.model();
    let mut out = format!(
        "{}: \"{}\", version {}\n",
        file,
        model.name().unwrap_or_default(),
        model.version()
    );
    for (label, n) in model.stats().rows() {
        out.push_str(&format!("  {label:<20} {n:>8}\n"));
    }
    if editor.is_archive() {
        out.push_str(&format!(
            "  {:<20} {:>8}\n",
            "archive images",
            editor.images().len()
        ));
    }
    if model.is_newer_than_archi() {
        out.push_str("  note: written by a newer Archi; unknown content is kept on save\n");
    }
    Ok(out)
}

/// `strata profiles`: the specializations (Archi's profiles), in file order, with the concept
/// type each narrows, its use count and its image.
fn profiles(file: &str, json: bool) -> Result<String, String> {
    let editor = Editor::load(read(file)?).map_err(|e| format!("{file}: {e}"))?;
    let list = editor.model().profile_list();
    if json {
        let mut out = serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?;
        out.push('\n');
        return Ok(out);
    }
    let n = list.len();
    let mut out = format!(
        "{file}: {n} specialization{}\n",
        if n == 1 { "" } else { "s" }
    );
    let width =
        |f: fn(&strata_core::profiles::ProfileData) -> usize| list.iter().map(f).max().unwrap_or(0);
    let (name_w, type_w) = (
        width(|p| p.name.chars().count()),
        width(|p| p.concept_type.len()),
    );
    for p in &list {
        let uses = match p.uses {
            1 => "1 use".to_string(),
            u => format!("{u} uses"),
        };
        let pad = name_w - p.name.chars().count();
        let line = format!(
            "  {}{:pad$}  {:<type_w$}  {uses:>8}  {}",
            p.name,
            "",
            p.concept_type,
            p.image.as_deref().unwrap_or("")
        );
        out.push_str(line.trim_end());
        out.push('\n');
    }
    Ok(out)
}

/// `strata bench`: what each kind of command costs on this model, with the validation the app
/// runs after it (none when the command cannot change the report; see
/// `validate::may_change_report`). Median and worst of several runs, in milliseconds.
fn bench(file: &str) -> Result<String, String> {
    use strata_core::Command;
    let t = Instant::now();
    let mut editor = Editor::load(read(file)?).map_err(|e| format!("{file}: {e}"))?;
    editor.seed_ids(1);
    let open_ms = ms(t);
    let m = editor.model();
    let view = m
        .views
        .iter()
        .filter_map(|v| m.id(v.node).map(|id| id.into_owned()))
        .filter_map(|id| m.view(&id))
        .find(|v| v.nodes.iter().filter(|n| n.concept.is_some()).count() >= 2)
        .ok_or("the model has no view with two elements")?;
    let objects: Vec<_> = view.nodes.iter().filter(|n| n.concept.is_some()).collect();
    let (a, b) = (objects[0].clone(), objects[1].clone());
    let element = a.concept.clone().unwrap();
    let t = Instant::now();
    editor.problems();
    let validate_ms = ms(t);

    let mut out = format!(
        "{file}: {} bytes\n  open (parse, index)      {open_ms:8.1} ms\n  validate (whole model)   {validate_ms:8.1} ms\n\n  {:<24} {:>8} {:>8} {:>10}\n",
        editor.save().len(),
        "command (median, worst)",
        "execute",
        "worst",
        "+validate"
    );
    let mut row = |label: &str, commands: &mut dyn FnMut(usize) -> Command, undo: bool| {
        let mut times = Vec::new();
        let mut with_validation = Vec::new();
        for i in 0..15 {
            let command = commands(i);
            let t = Instant::now();
            let o = editor
                .execute(&command, (i * 1000) as f64)
                .unwrap_or_else(|e| panic!("{label}: {e}"));
            times.push(ms(t));
            editor.problems();
            with_validation.push(ms(t));
            assert!(
                !o.revalidate || label != "nudge",
                "a nudge keeps the report"
            );
            if undo {
                editor.undo();
                editor.problems();
            }
        }
        let median = |v: &mut Vec<f64>| {
            v.sort_by(f64::total_cmp);
            (v[v.len() / 2], v[v.len() - 1])
        };
        let (med, worst) = median(&mut times);
        let (with, _) = median(&mut with_validation);
        out.push_str(&format!(
            "  {label:<24} {med:8.2} {worst:8.2} {with:10.2}\n"
        ));
    };
    let json = |v: serde_json::Value| -> Command { serde_json::from_value(v).expect("a command") };
    let (aid, vid) = (a.id.clone(), view.id.clone());
    row(
        "nudge",
        &mut |i| {
            json(serde_json::json!({"type": "setBounds", "nudge": true,
                "items": [{"id": aid, "x": a.bounds.x + 12 * (i as i32 + 1)}]}))
        },
        false,
    );
    row(
        "move",
        &mut |i| {
            json(serde_json::json!({"type": "setBounds",
                "items": [{"id": aid, "x": a.bounds.x + 5 * (i as i32 + 1), "y": a.bounds.y + 3}]}))
        },
        false,
    );
    row(
        "rename",
        &mut |i| {
            json(
                serde_json::json!({"type": "rename", "id": element, "name": format!("Renamed {i}")}),
            )
        },
        false,
    );
    row(
        "documentation",
        &mut |i| {
            json(
                serde_json::json!({"type": "setDocumentation", "id": element, "text": format!("Line one\nline {i}")}),
            )
        },
        false,
    );
    row(
        "add property",
        &mut |i| {
            json(
                serde_json::json!({"type": "addProperty", "id": element, "key": format!("k{i}"), "value": "v"}),
            )
        },
        true,
    );
    row(
        "create element in view",
        &mut |i| {
            json(
                serde_json::json!({"type": "createElement", "elementType": "BusinessActor",
                "place": {"view": vid, "x": 2000 + 24 * i as i32, "y": 2000}}),
            )
        },
        true,
    );
    let bid = b.id.clone();
    row(
        "connect (association)",
        &mut |_| {
            json(
                serde_json::json!({"type": "connect", "view": vid, "source": aid, "target": bid,
                "relationshipType": "AssociationRelationship"}),
            )
        },
        true,
    );
    row(
        "delete from model",
        &mut |_| json(serde_json::json!({"type": "deleteFromModel", "ids": [element]})),
        true,
    );
    let mut undo_times = Vec::new();
    for _ in 0..15 {
        let t = Instant::now();
        editor.undo();
        undo_times.push(ms(t));
        editor.redo();
    }
    undo_times.sort_by(f64::total_cmp);
    out.push_str(&format!(
        "  {:<24} {:8.2} {:8.2}\n",
        "undo",
        undo_times[undo_times.len() / 2],
        undo_times[undo_times.len() - 1]
    ));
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
    fn check_reports_planted_problems_and_fails() {
        let file = format!(
            "{}/../../fixtures/problems.archimate",
            env!("CARGO_MANIFEST_DIR")
        );
        let (out, errors) = check(&file, false).unwrap();
        assert!(errors);
        let lines: Vec<_> = out.lines().collect();
        assert_eq!(lines.len(), 15, "{out}");
        assert!(lines[0].starts_with(&format!("{file}:13: error: “Misplaced Actor” is in")));
        assert!(lines[13].contains(": note: “Empty” is empty"));
        assert_eq!(
            lines[14],
            format!(
                "{file}: 13 errors, 0 warnings, 1 note; 8 relationships checked against ArchiMate 3.2"
            )
        );
        let (json, _) = check(&file, true).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["file"], file);
        assert_eq!(v["errors"], 13);
        assert_eq!(v["problems"].as_array().unwrap().len(), 14);
        assert_eq!(v["problems"][2]["kind"], "invalidRelationship");
        assert_eq!(v["problems"][2]["id"], "r-bad-assign");
    }

    #[test]
    fn check_passes_a_valid_model() {
        let (out, errors) = check(&fixture("Archisurance"), false).unwrap();
        assert!(!errors);
        assert!(
            out.ends_with(
                "0 errors, 0 warnings, 0 notes; 176 relationships checked against ArchiMate 3.2\n"
            ),
            "{out}"
        );
        // An archive is checked like plain XML.
        let (out, errors) = check(&fixture("model_zipped"), false).unwrap();
        assert!(!errors && out.contains("0 errors"), "{out}");
        assert!(check("/nonexistent.archimate", true).is_err());
    }

    #[test]
    fn profiles_lists_specializations_with_their_use() {
        let file = format!(
            "{}/../../fixtures/specializations.archimate",
            env!("CARGO_MANIFEST_DIR")
        );
        let out = run(args(&["profiles", &file])).unwrap();
        let lines: Vec<_> = out.lines().collect();
        assert_eq!(lines[0], format!("{file}: 6 specializations"));
        assert_eq!(
            lines[1],
            "  Azure Function   Node                    3 uses  images/_s1FuncIcon0YQI9BEfCZHKJ.png"
        );
        assert_eq!(
            lines[5],
            "  Calls            FlowRelationship         1 use"
        );
        let json = run(args(&["profiles", &file, "--json"])).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v[0]["name"], "Azure Function");
        assert_eq!(v[0]["uses"], 3);
        let out = run(args(&["profiles", &fixture("Archisurance")])).unwrap();
        assert!(out.ends_with(": 0 specializations\n"), "{out}");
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
        let out = run(args(&["roundtrip", &fixture("model_zipped")])).unwrap();
        assert!(out.contains("identical (32770 bytes"), "{out}");
        let out = run(args(&["stats", &fixture("model_zipped")])).unwrap();
        assert!(out.contains("archive images"), "{out}");
        let err = run(args(&["roundtrip", &fixture("compatibility_test2")])).unwrap_err();
        assert!(err.contains("1.6.1"), "{err}");
    }

    #[test]
    fn bench_times_every_kind_of_command() {
        let out = run(args(&["bench", &fixture("Archisurance")])).unwrap();
        for row in [
            "validate (whole model)",
            "nudge",
            "rename",
            "connect (association)",
            "undo",
        ] {
            assert!(out.contains(row), "{row} in {out}");
        }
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
