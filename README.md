# strata

A desktop-first ArchiMate 3.2 modelling app that reads and writes [Archi](https://www.archimatetool.com)
`.archimate` files. The file stays the source of truth: every edit becomes a minimal change computed
by a Rust core (compiled to wasm), so saving an untouched model is byte-identical and a `git diff`
shows only what you changed.

Status: milestone M5, polish and demo: the PoC is complete. Open a model (plain XML, or Archi's
archive format with images) or the bundled Archisurance sample, browse its views and concepts, move
and resize objects on the grid, rename, edit documentation and properties, remove from a view or
delete from the model, undo and redo, and save (atomically on the desktop, as a download in the
browser). Create elements (the dock, `E` and fuzzy search, a double-click, a drag from the model
tree), notes and groups, and relationships offering only what ArchiMate 3.2 allows; the problems
panel and `strata check` report what is wrong with a model. Light and dark themes, a keyboard
shortcut for everything (⌘/ lists them), and a macOS app. Archi opens what strata saves and
re-saves it unchanged. See [POC-PLAN.md](POC-PLAN.md) for the plan and [docs/DEMO.md](docs/DEMO.md)
for a 15-minute click-through.

![Archisurance's Layered View in strata](docs/overview-light.png)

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
CI=true npm run build   # strata.app and a .dmg in src-tauri/target/release/bundle (unsigned);
                        # CI=true skips the Finder window that lays out the .dmg
```

The `Desktop bundles` workflow builds the macOS, Windows and Linux bundles on GitHub (by hand or on
pushes to main), unsigned; its header lists the secrets that signing will need.

## Release

Pushing a `v*` tag runs the `Release` workflow. It checks the tag against the versions in
`Cargo.toml` and `desktop/src-tauri/Cargo.toml`, publishes the desktop bundles (with a `SHA256SUMS`)
as a GitHub release, and deploys the web app to <https://nwidart.github.io/strata/>. The release
notes are the tag's `## <version>` section of `CHANGELOG.md`, or GitHub's generated notes when there
is none; a tag with a suffix (`v1.2.3-beta.1`) makes a pre-release. The `Pages` workflow redeploys
the web app by hand.

```sh
git tag v0.1.0 && git push origin v0.1.0   # after the version bump has merged to main
```

## How it works

```
crates/strata-core   lossless XML arena (xml/), model index (model.rs), ArchiMate metamodel, EMF's
                     serialization order (schema.rs, generated from Archi's ecore), relationship rules
                     (rules.rs, generated from Archi's relationships.xml), the validator (validate.rs),
                     read-only queries (query.rs, view.rs), Archi's diagram geometry (geometry.rs), and
                     editing: commands/, the undo journal (history.rs) and the Editor that holds both
crates/strata-wasm   wasm-bindgen bindings: a stateful Session (bytes in and out, JSON out)
crates/strata-cli    `strata`: command-line tools (roundtrip, check, stats, gen)
fixtures/archi/      Archi's test models (MIT), the round-trip corpus
fixtures/            viewer-cases.archimate: what Archisurance lacks (connection to connection, …)
                     azure-aks.archimate: a cloud sample, a shop on AKS with Service Bus and Event Hubs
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

Editing builds on those primitives:

- **Commands** (`commands/`: move and resize, rename, documentation, properties, remove from view,
  delete from model with its cascade) apply primitives through `Model::apply_edit`, which keeps the
  index current node by node (no rebuild), and return what changed (a delta naming the concepts,
  views and objects touched), so the web app drops only those from its caches.
- **EMF's canonical form**: a new attribute or element goes where Archi (EMF) writes it, from tables
  generated out of Archi's `archimate.ecore` (`scripts/gen-schema`); a value equal to EMF's default
  is removed rather than written (`x="0"`, `width="-1"`, an empty name); text and attributes are
  escaped as `XMLSaveImpl.Escape` does. Moving one object changes only its `bounds` line, and Archi
  re-saves what strata wrote byte for byte.
- **Undo** (`history.rs`) is a journal of each command's primitives and their inverses; undo puts
  back the same nodes and the same bytes. Arrow-key nudges within 500 ms merge into one entry;
  the model is dirty while the journal position differs from the saved one.
- **Dragging** asks the core every animation frame for the routes of the connections that move
  (`Session.routes`, Archi's geometry in Rust: under 1 ms for a 500-object view), so there is one
  implementation of Archi's routing; the drop is one command.
- **Creating** (`commands/create.rs`) writes what Archi writes for the same action: an element in the
  default folder for its type, named after it, with an `id-` + 32 hex id; an object at the figure's
  default size, never left of or above its parent's origin; a relationship at the end of the
  Relations folder with its connection under the source and its id appended to the target's
  `targetConnections`. A connection to a new element creates both in one undo step. Dropping a
  concept from the tree adds connections for its relationships to what the view shows, as Archi's
  drop does. Archi paints a view's objects in file order and fills groups, so a new group or
  grouping goes before the first object it overlaps (behind it) rather than last, where it would
  hide what it covers; the canvas stacks objects in file order too, with groups filled, so it
  shows what Archi shows.

**Relationship rules** live in the core only. `rules.rs` holds Archi's `relationships.xml` compiled to
a 62 x 62 table of 11-bit masks (the 61 element types and Archi's "Relationship" pseudo-concept for
relationships as ends), generated by `scripts/gen-rules` with a staleness test, plus the rules Archi
applies on top (`ArchimateModelUtils`): no relationship from a relationship to one of its own ends,
a junction's relationships all of one type (Grouping and Location may still aggregate or compose
it), and a relationship through a junction allowed between the concepts on both sides. The canvas
asks the core what a connection may reach (`Session.connectOptions`) and dims the rest; the command
refuses anything else with the reason.

**Archives** (`archive.rs`): Archi saves a model with images as a ZIP holding `model.xml` and
`images/…` (`ArchiveManager`). strata reads it with its own small ZIP reader (and `miniz_oxide`
for deflate), edits `model.xml` like any model, and saves as Archi would: `model.xml` first,
deflated, then the images the model still shows, copied byte for byte (their compressed entries
too, with their dates); when no image is left, plain XML. A rewritten `model.xml` is dated with
the save time, as Archi dates what it writes. An unchanged archive saves byte-identical. Images are not
drawn yet: objects showing one get a placeholder.

**Validation** (`validate.rs`, the problems panel and `strata check`) reports relationships the rules
refuse, references to missing ids, ids used twice, relationships without an end, connections whose
ends do not show their relationship's ends or that their target's `targetConnections` misses,
concepts outside the folder Archi expects (Archi's `ModelChecker` refuses those models) and empty
views, each with its line in the file as it would be saved. Validating a 20 MB model takes about
100 ms, so it is kept off the command path: the core keeps the report across edits that cannot
change it (moves, resizes, nudges, properties), and the app revalidates once edits pause. Commands
take under 0.5 ms in the core on that model (`strata bench`).

```sh
cargo run -p strata-cli -- check fixtures/problems.archimate           # exit 1: every planted problem
cargo run -p strata-cli -- check fixtures/archi/Archisurance.archimate --json
cargo run -p strata-cli -- roundtrip fixtures/archi/Archisurance.archimate --time
cargo run -p strata-cli -- stats fixtures/archi/Archisurance.archimate
cargo run --release -p strata-cli -- bench /tmp/big.archimate            # each command's cost, and validation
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
`STRATA_SCREENSHOTS=1 npm run test:e2e` also writes `docs/notation-*.png`, `docs/viewer-*.png`
(start screen, three Archisurance views and the inspector in both themes, and Paper),
`docs/edit-*.png` (the inspector while editing, a rename on the canvas, the delete confirmation) and
the M4 ones: `docs/create-*.png` (the dock's types, the element picker, an empty view),
`docs/connect-*.png` (a connection being dragged, the relationship popover), `docs/problems-*.png`,
and the M5 ones: `docs/overview-*.png` (the hero shots) and `docs/polish-*.png` (the shortcuts
panel, About, picking a view, ⌘P with no match, a sketch view, an archive's images, and the start
screen refusing malformed XML and an Archi 1.x model).

`web/e2e/demo.spec.ts` runs the demo script (POC-PLAN.md §2) end to end and checks the saved
file's diff line by line and with `strata check` (it runs the CLI through `cargo`).
`STRATA_PERF_MODEL=/tmp/big.archimate npm run test:e2e -- perf` times commands in the browser on a
large model.

`scripts/gen-schema` regenerates `crates/strata-core/src/schema/generated.rs` from
`fixtures/archi/archimate.ecore`, and `scripts/gen-rules` regenerates
`crates/strata-core/src/rules/generated.rs` from `fixtures/archi/relationships.xml`; `cargo test` fails
while either is stale.

The Archi oracle (`crates/strata-core/tests/oracle.rs`) edits models, saves them, has Archi's command
line load and save each one, and requires Archi's bytes to equal strata's. It is opt-in, because
Archi's command line opens error dialogs on the desktop when something fails:

```sh
STRATA_REQUIRE_ORACLE=1 cargo test -p strata-core --test oracle -- --nocapture
# Archi from /Applications/Archi.app or /opt/Archi, or STRATA_ARCHI=/path/to/Archi
```

Run one Archi at a time: concurrent runs share and corrupt its Eclipse configuration area.

The canvas performance gate (500 objects, 800 connections, 60 fps pan and drag) is measured by hand on
a production build (`npm run build && npx vite preview`), opening `/tmp/dense.archimate` from above and
recording `requestAnimationFrame` intervals while wheel-panning or dragging objects.

## License

MIT, see [LICENSE](LICENSE). ArchiMate is a registered trademark of The Open Group; strata is
compatible with ArchiMate 3.2 and Archi files and is not certified.
