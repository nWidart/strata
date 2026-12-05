# strata

A desktop-first ArchiMate 3.2 modelling app for [Archi](https://www.archimatetool.com) `.archimate`
files. The file stays the source of truth: a Rust core (compiled to wasm) turns every edit into a
minimal change. An untouched model saves byte-identical, and `git diff` shows only what you changed.

![Archisurance's Layered View in strata](docs/overview-light.png)

## Status

The proof of concept is complete. Phase 1 (finish the editor) is in progress and Phase 2
(specializations and presets) is complete. See [PLAN.md](PLAN.md) for the plan and roadmap, and
[docs/DEMO.md](docs/DEMO.md) for a 15-minute click-through.

- New model in the library: Blank (Archi's File › New › Empty Model) or a starter (Web app on
  Azure, Serverless on AWS, Microservices on Kubernetes, Capability map, Application landscape,
  EA repository skeleton), copied with new ids into the folder the library shows. Archi templates
  (`.architemplate`) import as the model Archi makes from them.
- See specializations: objects draw their image as Archi does, and the tree and inspector name them.
- Give a concept a specialization in the inspector, create new ones there or in the
  specializations manager (rename, change the image, delete, select its uses), create them from
  the dock, the picker and ⌘K, and show «specialization» in a label in one click.
- Create Azure, AWS, Google Cloud, Kubernetes and generic kinds from the bundled packs: the
  specialization is added on first use, with the vendor type id, fill and label as defaults; or
  import chosen specializations from a pack or another model (⌘K › Import specializations…).
- Browse views and concepts; move, resize, rename, edit documentation and properties.
- Add, move and remove a connection's bendpoints with Archi's handles, or remove them all.
- Drag a connection's end onto another object or connection; the relationship and its other views follow, as in Archi.
- Drag objects into and out of element boxes and groups; dropped inside an element, choose the nested relationship Archi offers.
- Draw elements in box form or as Archi's alternate figures, and switch between them in the
  inspector.
- Edit fill colour, gradient, opacity, line colour, width and opacity, font, font colour and text
  alignment and position of objects and connections, one or many at once; Default removes the value.
- Create elements, notes, groups and relationships (only those ArchiMate 3.2 allows).
- Create views from ⌘K or the Views folders' menu in the tree, as Archi's New › ArchiMate View does.
- Choose a view's viewpoint in the inspector: the dock, palette, picker and connect offer only what it allows, and objects it does not allow are ghosted, as in Archi.
- Remove from a view or delete from the model, with undo and redo.
- Copy, cut and paste diagram objects within a view, between views or between models, and duplicate elements and views, as Archi does.
- Find and replace names in a view or across the model (⌘F), as Archi's Find/Replace does.
- Lay out a view, a selection or a container's contents automatically (⇧⌘L, or the layout button
  beside zoom) with elkjs: layered with ArchiMate layers in bands, tree, organic or grid, in any
  direction, with right-angled, polyline or straight lines; groups and nested elements sized to
  hold their children; written as bounds and bendpoints, in one undo step.
- Align objects with the last one selected, match its width or height, or give them their default size, as Archi's Position tools do.
- In the desktop app, each model opens in its own window; opening a model that is already open brings its window to the front.
- Problems panel and `strata check` report what is wrong with a model; specialization problems
  have a one-click repair.
- Light and dark themes, a shortcut for everything (⌘/ lists them), and a macOS app.
- Archi opens what strata saves and re-saves it unchanged.

## Run

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
cd web && npm install && npm run dev        # builds the wasm core first
```

Desktop app (needs the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)):

```sh
cd web && npm install && cd ../desktop && npm install
npm run dev
CI=true npm run build   # unsigned strata.app and .dmg in src-tauri/target/release/bundle
```

`CI=true` skips the Finder window that lays out the `.dmg`. The `Desktop bundles` workflow builds
unsigned macOS, Windows and Linux bundles on GitHub.

## Release

```sh
git tag v0.1.0 && git push origin v0.1.0   # after the version bump has merged to main
```

The `Release` workflow then:

- checks the tag against `Cargo.toml` and `desktop/src-tauri/Cargo.toml`;
- publishes the desktop bundles and `SHA256SUMS` as a GitHub release;
- deploys the web app to <https://nwidart.github.io/strata/>.

Release notes come from the tag's `## <version>` section in `CHANGELOG.md`. A suffixed tag
(`v1.2.3-beta.1`) makes a pre-release. The `Pages` workflow redeploys the web app by hand.

## Layout

```
crates/strata-core   lossless XML arena, model index, metamodel, relationship rules,
                     validator, Archi's diagram geometry, editing commands and undo
crates/strata-wasm   wasm-bindgen bindings: a stateful Session (bytes in and out, JSON out)
crates/strata-cli    `strata`: roundtrip, check, stats, bench, gen
fixtures/archi/      Archi's test models (MIT), the round-trip corpus
fixtures/            extra cases: viewer-cases, azure-aks, problems, specializations, specialization-problems,
                     new-model (Archi's empty model)
web/                 React app: library, model tree, tabs, xyflow canvas, inspector
desktop/             Tauri 2 app wrapping web/: the library folder, file watching, recent files, menus
presets/packs/       specialization packs: manifests, icons and the built .archimate files
presets/starters/    starter models: sources, the built .archimate files and their thumbnails
```

## How it works

- **Lossless core.** Every byte of the file lives in one span of an arena. Saving concatenates
  spans. Edits use six reversible primitives that copy the surrounding indentation and line ending.
- **Commands** (`commands/`) apply primitives through `Model::apply_edit`. They update the index in
  place and return a delta, so the web app drops only what changed from its caches.
- **EMF's canonical form.** New attributes and elements go where Archi writes them, from tables
  generated out of `archimate.ecore`. Default values are removed. Moving an object changes only its
  `bounds` line.
- **Undo** (`history.rs`) is a journal of primitives and their inverses. Arrow-key nudges within
  500 ms merge into one entry.
- **Geometry** (`geometry.rs`) routes connections the way Archi does. While dragging, the canvas
  asks the core for routes every frame (under 1 ms for 500 objects).
- **Creating** (`commands/create.rs`) writes what Archi writes for the same action: default folder,
  name, id format, size and placement. New groups go behind the first object they overlap.
- **Auto-layout** (`web/src/layout.ts`): elkjs runs in a worker, with the options kept per model
  in the browser (not in the file); the core's
  `ApplyLayout` writes its result as bounds and bendpoints, stored as Archi stores them, in one
  undo step. Values that do not change are not written.
- **Relationship rules** live only in the core. `rules.rs` is Archi's `relationships.xml` compiled
  to a table, plus Archi's extra rules for junctions and relationship ends. The canvas asks
  `Session.connectOptions` what a connection may reach.
- **Viewpoints** (`viewpoints.rs`): Archi's `viewpoints.xml` compiled to a table. The
  metamodel lists what each viewpoint allows; views mark the objects it does not allow as ghosts,
  and `connectOptions` offers only allowed new elements.
- **Figures**: an object's `type` attribute picks the box or Archi's alternate figure.
  `web/src/figures.tsx` ports each alternate figure from Archi's draw2d code, and the core's
  anchors follow its outline (a Service's pill, a Value's ellipse).
- **Archives** (`archive.rs`): Archi's ZIP format with `model.xml` and `images/`. strata saves it as
  Archi would; an unchanged archive saves byte-identical. A plain model that gains an image is
  saved as an archive, as in Archi, or, beside a `.git` folder (desktop), as plain XML with an
  `images` folder next to it; an archive stays an archive (PLAN.md, decision 12 of 2026-12-04).
- **Specializations** (`profiles.rs`, `commands/profiles.rs`): Archi's profiles, listed with
  their use counts, created, renamed, deleted and assigned as Archi does (names unique per type,
  ignoring case; one per concept). The core picks the image each object draws as Archi does (a
  specialization's, or the object's own), and the canvas draws it at Archi's size and position.
- **Validation** (`validate.rs`) reports refused relationships, broken references, duplicate ids,
  misplaced concepts, empty views and specialization problems, each with its line, and a repair
  where one is safe. About 100 ms on a 20 MB model, so it runs
  when edits pause.

The JSON contract between core and web is `web/src/model.ts`. `web/src/viewGraph.ts` is the only
place a view becomes xyflow nodes and edges.

## CLI

```sh
cargo run -p strata-cli -- check fixtures/problems.archimate           # exit 1: every planted problem
cargo run -p strata-cli -- check fixtures/archi/Archisurance.archimate --json
cargo run -p strata-cli -- roundtrip fixtures/archi/Archisurance.archimate --time
cargo run -p strata-cli -- stats fixtures/archi/Archisurance.archimate
cargo run -p strata-cli -- profiles fixtures/specializations.archimate  # specializations and their use
cargo run --release -p strata-cli -- gen --elements 24000 --views 240 --out /tmp/big.archimate  # ~20 MB
cargo run --release -p strata-cli -- gen --elements 500 --views 1 --density 1.7 --out /tmp/dense.archimate
cargo run --release -p strata-cli -- bench /tmp/big.archimate            # cost of each command and validation
```

## Test

```sh
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test
cd web && npm ci && npm run typecheck && npm run test:e2e
cd desktop/src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

- Browser tests run in Playwright's headless Chromium (`npx playwright install chromium`) against
  a production build served by `vite preview` on port 5320 (override with `PORT`). `HEADED=1` shows
  the browser, `PW_DEV=1` uses the dev server, `PW_CHANNEL=chrome` uses installed Google Chrome.
  Local runs use 2 workers; pass `--workers` to change it.
- `STRATA_SCREENSHOTS=1 npm run test:e2e` refreshes the screenshots in `docs/`.
- `web/e2e/demo.spec.ts` runs the demo script end to end and checks the saved file's diff;
  `web/e2e/starters.spec.ts` does the same for Phase 2's.
- `STRATA_PERF_MODEL=/tmp/big.archimate npm run test:e2e -- perf` times commands in the browser;
  `STRATA_PERF_DENSE=/tmp/dense.archimate npm run test:e2e -- layout` times auto-layout.
- `scripts/gen-schema`, `scripts/gen-rules` and `scripts/gen-viewpoints` regenerate the core's
  tables; `cargo test` fails while any is stale.
- `scripts/build-packs` rebuilds the specialization packs from their manifests and icons;
  `cargo test` fails while a built pack is stale. See [presets/packs/README.md](presets/packs/README.md).
- `scripts/build-starters` rebuilds the starter models and their thumbnails from
  `presets/starters/<id>/source.json` and the packs; `cargo test` fails while one is stale.
- Canvas performance (500 objects, 800 connections, 60 fps) is measured by hand on a production
  build (`npm run build && npx vite preview`) with `/tmp/dense.archimate`.

### Archi oracle

`crates/strata-core/tests/oracle.rs` has Archi load and save strata's output and requires identical
bytes. It is opt-in because Archi opens error dialogs when something fails. Run one Archi at a time.

```sh
STRATA_REQUIRE_ORACLE=1 cargo test -p strata-core --test oracle -- --nocapture
# Archi from /Applications/Archi.app or /opt/Archi, or STRATA_ARCHI=/path/to/Archi
```

## License

MIT, see [LICENSE](LICENSE). ArchiMate is a registered trademark of The Open Group. strata is
compatible with ArchiMate 3.2 and Archi files and is not certified.

The Azure, AWS and Kubernetes icons in the specialization packs (`presets/packs`) are not covered
by the MIT licence; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and
[presets/packs/README.md](presets/packs/README.md#vendor-icon-licences).
