# strata

A desktop-first ArchiMate 3.2 modelling app that reads and writes [Archi](https://www.archimatetool.com)
`.archimate` files. The file stays the source of truth: every edit becomes a minimal change computed
by a Rust core (compiled to wasm), so saving an untouched model is byte-identical and a `git diff`
shows only what you changed.

Status: milestone M2, a read-only viewer: open a model (or the bundled Archisurance sample), browse its
views and concepts, and read every ArchiMate view drawn as Archi draws it. Editing and saving arrive in M3.
See [POC-PLAN.md](POC-PLAN.md) for the plan.

![Archisurance's Business Process View in strata](docs/viewer-inspector-light.png)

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
crates/strata-core   lossless XML arena (xml/), model index (model.rs), ArchiMate metamodel,
                     read-only queries (query.rs, view.rs) and Archi's diagram geometry (geometry.rs)
crates/strata-wasm   wasm-bindgen bindings: a stateful Session (bytes in and out, JSON out)
crates/strata-cli    `strata`: command-line tools (roundtrip, stats, gen)
fixtures/archi/      Archi's test models (MIT), the round-trip corpus
fixtures/            viewer-cases.archimate: what Archisurance lacks (connection to connection, …)
web/                 React app: start screen, model tree, tabs, xyflow canvas, inspector
desktop/             Tauri 2 app wrapping web/: opens and watches files, recent files, menus
```

The JSON contract between core and web is `web/src/model.ts`.

The web app asks the core for one folder of the tree, one view or one concept at a time
(`Session.folderChildren`, `view`, `concept`, `search`, `problems`). A view comes with every
connection already routed the way Archi routes it: orthogonal anchors (Archi's default), bendpoints
stored as offsets from the source and target centres, ends on other connections at their midpoint,
and connections nested directly in their other end hidden (see `geometry.rs` for the Archi sources).
`web/src/viewGraph.ts` is the only place a view becomes xyflow nodes and edges.

The core keeps every byte of the file in exactly one span of an arena, so saving concatenates
spans and an unmodified model saves byte-identical. Edits go through six reversible primitives
(set, add and remove an attribute; insert and remove a child; set text) that write new bytes to
an append-only buffer, copying the surrounding indentation and line ending.

```sh
cargo run -p strata-cli -- roundtrip fixtures/archi/Archisurance.archimate --time
cargo run -p strata-cli -- stats fixtures/archi/Archisurance.archimate
cargo run --release -p strata-cli -- gen --elements 24000 --views 240 --out /tmp/big.archimate  # ~20 MB
cargo run --release -p strata-cli -- gen --elements 500 --views 1 --density 1.7 --out /tmp/dense.archimate  # one view: 500 objects, 811 connections
```

## Test

```sh
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test
cd web && npm ci && npm run typecheck && npm run test:e2e
cd desktop/src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

Browser tests use the installed Google Chrome (or `PW_CHANNEL=chromium` after
`npx playwright install chromium`) and port 5320 (override with `PORT`).
`STRATA_SCREENSHOTS=1 npm run test:e2e` also writes `docs/notation-*.png` and `docs/viewer-*.png`
(start screen, three Archisurance views and the inspector in both themes, and Paper).

The canvas performance gate (500 objects, 800 connections, 60 fps pan) is measured by hand on a
production build (`npm run build && npx vite preview`), opening `/tmp/dense.archimate` from above and
recording `requestAnimationFrame` intervals while wheel-panning.

## License

MIT, see [LICENSE](LICENSE). ArchiMate is a registered trademark of The Open Group; strata is
compatible with ArchiMate 3.2 and Archi files and is not certified.
