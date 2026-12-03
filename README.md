# strata

A desktop-first ArchiMate 3.2 modelling app that reads and writes [Archi](https://www.archimatetool.com)
`.archimate` files. The file stays the source of truth: every edit becomes a minimal change computed
by a Rust core (compiled to wasm), so saving an untouched model is byte-identical and a `git diff`
shows only what you changed.

Status: milestone M1 (lossless core: open, index and save models; no UI for them yet). See [POC-PLAN.md](POC-PLAN.md) for the plan.

## Run

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
cd web && npm install && npm run dev        # builds the wasm core first
```

Desktop app (also needs the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)):

```sh
cd web && npm install && cd ../desktop && npm install
npm run dev
```

## How it works

```
crates/strata-core   lossless XML arena (xml/), model index (model.rs), ArchiMate metamodel
crates/strata-wasm   wasm-bindgen bindings: a stateful Session (bytes in and out, JSON out)
crates/strata-cli    `strata`: command-line tools (roundtrip, stats, gen)
fixtures/archi/      Archi's test models (MIT), the round-trip corpus
web/                 React app; today the notation sheet
desktop/             Tauri 2 app wrapping web/
```

The JSON contract between core and web is `web/src/model.ts`.

The core keeps every byte of the file in exactly one span of an arena, so saving concatenates
spans and an unmodified model saves byte-identical. Edits go through six reversible primitives
(set, add and remove an attribute; insert and remove a child; set text) that write new bytes to
an append-only buffer, copying the surrounding indentation and line ending.

```sh
cargo run -p strata-cli -- roundtrip fixtures/archi/Archisurance.archimate --time
cargo run -p strata-cli -- stats fixtures/archi/Archisurance.archimate
cargo run --release -p strata-cli -- gen --elements 24000 --views 240 --out /tmp/big.archimate  # ~20 MB
```

## Test

```sh
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test
cd web && npm ci && npm run typecheck && npm run test:e2e
cd desktop/src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

Browser tests use the installed Google Chrome (or `PW_CHANNEL=chromium` after
`npx playwright install chromium`) and port 5320 (override with `PORT`).
`STRATA_SCREENSHOTS=1 npm run test:e2e` also writes `docs/notation-light.png` and `docs/notation-dark.png`.

## License

MIT, see [LICENSE](LICENSE). ArchiMate is a registered trademark of The Open Group; strata is
compatible with ArchiMate 3.2 and Archi files and is not certified.
