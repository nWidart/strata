//! `strata`: command-line tools for Archi `.archimate` models. `roundtrip`, `check` and `gen`
//! arrive with milestones M1 and M4 (see POC-PLAN.md).

use std::process::ExitCode;

const USAGE: &str = "\
Usage: strata [--version | --help]

Command-line tools for Archi .archimate models (ArchiMate 3.2).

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
    match args.first().map(String::as_str) {
        Some("-V" | "--version") => Ok(format!("strata {}\n", env!("CARGO_PKG_VERSION"))),
        Some("-h" | "--help") | None => Ok(USAGE.to_string()),
        Some(other) => Err(format!("unknown command `{other}`\n\n{USAGE}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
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
    }
}
