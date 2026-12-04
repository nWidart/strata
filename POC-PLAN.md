# PoC plan: an ArchiMate modelling app that reads and writes Archi's `.archimate`

Working name in this plan: **strata** (placeholder, see open questions). Target location: `/Users/nicolaswidart/Sites/projects/strata`, a new repo.

Archi facts marked *(verified)* were checked against `archimatetool/archi` master today; *(unverified)* ones must be checked before code depends on them. Nothing was built or run for this plan.

## 1. umlaut's architecture and what is reused

`/Users/nicolaswidart/Sites/projects/umlaut-new-demos` is a git worktree of the same repo on branch `new-demos` (new fixtures and demos, same architecture), so there is one reference, not two.

### What umlaut is

| Concern | umlaut | File(s) |
|---|---|---|
| Layout | Cargo workspace `crates/*`, plus `web/`, `desktop/`, `fixtures/`, `scripts/` | `Cargo.toml`, `README.md` |
| Core | Rust, lossless rowan CST where every byte lives in exactly one token; semantic model; commands return minimal `TextEdit[]` | `crates/umlaut-core/src/{syntax,parser,model,edit,refactor,package,notes}.rs` |
| Bindings | wasm-bindgen free functions, JSON strings in and out | `crates/umlaut-wasm/src/lib.rs`, `web/src/core.ts`, `scripts/build-wasm.sh` |
| Contract | Hand-mirrored TS types, changed together with the Rust side | `web/src/model.ts` |
| Web | React 19, Vite 7, TS strict, `@xyflow/react` 12 canvas, elkjs, CodeMirror source pane, no state library (`useState` plus `useSyncExternalStore`) | `web/src/App.tsx`, `nodes.tsx`, `edges.tsx`, `routing.ts`, `geometry.ts` |
| Actions | One registry feeds the ⌘K palette, shortcuts and context menus | `web/src/actions.ts`, `CommandPalette.tsx`, `ContextMenu.tsx`, `fuzzy.ts` |
| Shell | `Host` interface: browser (IndexedDB, hash routes) or Tauri, chosen at runtime | `web/src/host.ts`, `tauriHost.ts`, `browserLibrary.ts` |
| Desktop | Tauri 2 in its own Cargo workspace: open/save/watch, recents, menus, updater | `desktop/src-tauri/src/{lib,document,watch,recent,updates}.rs` |
| Design | One `styles.css` with CSS custom-property tokens (slate neutrals, blue accent), `data-theme` light/dark/system, bundled Inter and JetBrains Mono, inline 16px monoline SVG icons | `web/src/styles.css`, `theme.ts`, `icons.tsx` |
| Canvas chrome | Creation dock, viewport pill, hint pill, empty-canvas prompt, toast | `CanvasDock.tsx`, `ViewportPill.tsx`, `EmptyCanvas.tsx`, `toast.ts` |
| Tests | Rust unit/integration (byte round-trip, every-prefix, edits), a differential oracle against the PlantUML jar, Playwright e2e with a `window.__umlaut` hook | `crates/umlaut-core/tests/{core,oracle}.rs`, `web/e2e/helpers.ts` |
| Process | `AGENTS.md` imported by `CLAUDE.md`; a worktree per change; `Area: what changed` commits; exact-pinned npm versions; three CI jobs; cargo-dist release | `AGENTS.md`, `.github/workflows/ci.yml`, `dist-workspace.toml` |

### Reused unchanged

- **Repo and process:** monorepo layout, `AGENTS.md`/`CLAUDE.md` rules, CI job structure, release pipeline, version pinning.
- **Web stack:** React, Vite, TypeScript, xyflow and Playwright at the same versions.
- **App plumbing:** the action registry, command palette, context menu, fuzzy search, theme, toast, splitter, text input and host abstraction.
- **Design system:** every token in `styles.css`, the fonts and the icon drawing style.
- **Desktop:** the Tauri shell with file watching, recents, updater and CSP.

### Divergences, each because ArchiMate does not fit

1. **Span arena instead of rowan.** Models are machine-written XML that I expect to reach tens of MB (an assumption; confirm with a real model). I estimate rowan at 6–8× source size in memory, and it gives no stable node identity across edits. An arena whose nodes hold byte spans into the original buffer keeps umlaut's invariant (every source byte in exactly one span) at roughly 1.5–2× memory, with O(1) edits and stable node ids. Both figures are estimates to measure in M1.
2. **Stateful core session.** umlaut re-parses the whole text on every command. Here the wasm side holds a `Session`; commands mutate it and return a small model delta.
3. **Undo lives in the core.** There is no CodeMirror text to carry history, so the core keeps a journal of inverse tree primitives.
4. **No source pane and no elkjs in the PoC.** XML is not a human editing surface, and Archi layouts are stored, not computed. Auto-layout becomes a later differentiator.
5. **Bytes, not text, across the host boundary.** The archive variant is a ZIP, and line endings must survive untouched. umlaut's CRLF-to-LF conversion in `document.rs` is dropped.
6. **A small `store.ts` instead of one large `App.tsx`.** Tree, tabs, canvas and inspector share state. It uses `useSyncExternalStore`, the pattern already in `theme.ts` and `host.ts`, with no new dependency.
7. **No custom edge router.** Archi connections are straight segments through stored bendpoints, so `routing.ts` is not ported.
8. **Start screen instead of the Library.** One `.archimate` file is a whole model. The diagram library becomes recents plus a sample; the layout of `LibraryPage.tsx` is reused.
9. **Screenshot tests for notation.** umlaut has none; 61 element glyphs and 11 line styles need them.

## 2. PoC scope

**Demo script:** open Archisurance, browse the tree, open views with correct notation, move and resize, rename, edit documentation and properties, add an element, draw a relationship with only valid types offered, undo, save, and reopen in Archi with a minimal `git diff`.

### In scope

- Open plain-XML `.archimate` files, model version 4.0 or later (ArchiMate 3.x).
- Lossless save: an unmodified file saves byte-identical; an edited file differs only on touched elements; unknown elements and attributes survive.
- Start screen: open, drag-drop, recents, bundled Archisurance sample.
- Model tree (folders, concepts, views), virtualised, with ⌘P go-to-anything.
- View tabs rendering `ArchimateDiagramModel`:
  - all 61 element types in box-with-icon form (verified count: 60 plus Junction);
  - Junction, Grouping, Group, Note and view reference shapes;
  - nesting, stored bounds, `fillColor`, `alpha`, `lineColor`, `fontColor`, `textAlignment`;
  - 11 relationship notations, bendpoints, and connections that end on connections.
- Canvas editing: select (click, shift, marquee), move, resize, grid snap at 12, nudge, delete from view, delete from model with cascade.
- Inspector: name, documentation, properties, relationship attributes (`accessType`, `strength`, `directed`), "appears in views", relations in and out.
- Create an element and a relationship, filtered by Archi's `relationships.xml`.
- Problems panel on open: invalid relationships, dangling references, duplicate ids. This answers the "imports accept invalid relationships silently" complaint for native files; no importer is built.
- Undo/redo, dirty state, ⌘S. Desktop saves to disk and watches the file; the browser downloads.
- Light and dark themes, command palette, shortcuts.
- CLI: `strata roundtrip <file>` and `strata check <file>`.

### Stretch (M5, only if on schedule)

- Archive format: open and save the ZIP with `images/` copied byte-for-byte; images are not rendered. If this slips, the app refuses archive files with a clear message. *(Done in M5.)*

### Out of the PoC

- Alternative figure shapes (`type="1"` renders in box form; the attribute is preserved).
- Editing bendpoints, re-parenting on canvas, and editing connection-to-connection links.
- Sketch and Canvas views (listed in the tree, opened as "not yet supported", preserved on save).
- Images, specialization icons, appearance editing, viewpoint filtering, derived relations.
- All import/export, reports, coArchi, scripting, auto-layout, matrix view, gap analysis.

## 3. Architecture

### Layout

```
crates/strata-core   lossless XML document, ArchiMate model, rules, commands, history, validation
crates/strata-wasm   wasm-bindgen Session (JSON in/out, bytes for load/save)
crates/strata-cli    strata roundtrip | check | gen (synthetic models for perf)
web/                 React + xyflow app
desktop/             Tauri 2 shell, own Cargo workspace
fixtures/archi/      vendored Archi sample models (MIT, with attribution)
scripts/             build-wasm.sh, check-version.sh, gen-schema, fetch-archi.sh
```

### `strata-core` modules

| Module | Responsibility |
|---|---|
| `xml/lexer.rs`, `xml/tree.rs` | Own lossless tokenizer and span arena. Rejects DOCTYPE, as Archi does *(verified)*. Entities are kept raw and decoded on read. |
| `xml/write.rs` | Emits new or changed fragments in EMF's canonical form: attribute order, 2-space indent, `/>` when childless, EMF escaping, the file's own line ending. |
| `schema.rs` | Generated from a vendored `archimate.ecore` by `scripts/gen-schema`: per-type attribute order, child order, defaults. A test fails when it is stale. |
| `metamodel.rs` | 61 element types with layer and aspect, 11 relationship types, and the default folder per type. |
| `rules.rs` | `relationships.xml` compiled to a 61×61 table of 11-bit masks, plus Archi's rules for junctions and relationship endpoints, ported from `ArchimateModelUtils` and `RelationshipsMatrix`. |
| `model.rs` | Semantic index over the arena: id to node, folders, concepts, views, reverse references. |
| `commands/` | `concepts.rs`, `views.rs`, `properties.rs`, mirroring umlaut's `refactor.rs`/`edit.rs` split. |
| `history.rs` | Undo journal. |
| `validate.rs` | Diagnostics. |
| `archive.rs` | ZIP variant (stretch). |

### Lossless round-trip strategy

- **Nodes** are `Element { name, attrs[], open-tag tail, children[], close tag }`, `Text`, or `Other` (comment, PI, CDATA, anything unknown). Each field is a span into the original buffer or an append-only "added" buffer.
- **Save** walks the tree and concatenates spans. Untouched bytes are copied verbatim, so byte identity for an unmodified file holds by construction, not by imitating EMF.
- **Unknown content** is just nodes and attributes the semantic layer does not interpret. It is never dropped or reordered.
- **Edits** go through six primitives: `SetAttr`, `AddAttr`, `RemoveAttr`, `InsertChild`, `RemoveChild`, `SetText`.
- **New fragments** copy a sibling's indentation (as umlaut's `insert_point` does) and follow `schema.rs` ordering, so Archi's next save does not reflow them. A mismatch here is cosmetic, not data loss. *(verified in M3: EMF writes attributes in `getEAllStructuralFeatures` order and child elements with Archi's `kind="element"` features moved last in `BasicExtendedMetaData.getAllElements` order, so a view's `documentation` follows its children and a model's `purpose` its properties; defaults are not written (`x="0"`, `width="-1"`, empty strings); attributes escape `& < "` and tab/LF/CR as `&#x9;`/`&#xA;`/`&#xD;` but not `>`, text escapes `& < "`, CR as `&#xD;` and `>` only after `]]`. Every Archi-written fixture follows the generated tables, and Archi re-saves strata's edits byte for byte.)*
- **Structural details the commands must maintain:**
  - `targetConnections` on the target diagram object is a space-separated id list.
  - Nested `bounds` are relative to the parent.
  - A connection is a `sourceConnection` child of its source object.
  - New ids are `id-` plus 32 hex characters *(verified in `UUIDFactory`)*.
  - The model `version` attribute is never bumped.

### Data model sent to the web (`web/src/model.ts`, hand-mirrored)

- `metamodel()` once: types, layers, labels, and the allowed-relationship table. The TS side has no copy of the rules.
- `folderChildren(id)`, lazily per expanded folder.
- `view(id)` when a tab opens: nodes (id, parent, concept ref, bounds, style), connections (id, source, target, relationship ref, bendpoints, style).
- `concept(id)` for the inspector: documentation, properties, relations, views.
- `search(query, limit)` runs in Rust.
- Every command returns `{ delta, history: { undo, redo, dirty }, diagnostics? }`, where the delta lists upserted and removed entities by id.

### Rendering

- **Canvas:** xyflow, as in umlaut. Archi nesting maps to xyflow `parentId` with relative positions, matching the file's relative bounds. Resize uses `NodeResizer`.
- **Nodes:** an HTML box with CSS for fill, border and corner style, an inline SVG glyph top-right, and a wrapped label. Sizes come from the file, so umlaut's text measurement in `geometry.ts` is not needed.
- **Edges:** one custom edge type. The path is a polyline through bendpoints, clipped at node borders. Markers follow the `MarkerDefs` pattern in `edges.tsx`.
- **Bendpoints:** stored as offsets from the source and target centres *(verified in M2: `DiagramConnectionEditPart.refreshBendpoints` makes Draw2d `RelativeBendpoint`s with weight `(i + 1) / (n + 1)`; ends use Archi's default `OrthogonalAnchor`; see `crates/strata-core/src/geometry.rs`)*.
- **Connection-to-connection:** xyflow edges only join nodes, so each such endpoint gets an invisible zero-size anchor node at the target edge's midpoint. Render-only in the PoC *(connections onto connections are created since M4 and reconnected since Phase 1)*.
- **Swap-out path:** view-to-xyflow mapping lives in one module (`viewGraph.ts`), so the renderer can be replaced if the performance gate fails.

### Undo/redo

- Each command records its primitives and their inverses as one labelled journal entry ("Move 3 elements").
- Arena nodes are never freed, so undoing a delete reinserts the same node and its original bytes.
- Repeated arrow-key nudges within 500 ms merge into one entry.
- Dirty means the journal position differs from the saved position.
- ⌘Z applies to the model, not per view. If the change is in another tab, that tab is focused.

### Performance plan

| Risk | Plan | Gate (synthetic 20 MB model from `strata gen`) |
|---|---|---|
| Parse and memory | Span arena, bytes passed once | Open under 1 s, memory under 3× file size |
| Command latency | Stateful session, id index, small JSON deltas | Under 5 ms per command |
| Model tree | Lazy children, own fixed-row windowing (no dependency) | Smooth scrolling a 100k-row folder |
| Search | In Rust | Under 30 ms per keystroke |
| Large views | `onlyRenderVisibleElements`, memoised nodes, drag state local until drop | 60 fps pan and drag at 500 nodes and 800 edges |
| Blocking the UI | Core on the main thread, as in umlaut, with `core.ts` the only caller | If open blocks for more than 1 s, move load to a Worker in M5 |
| Save | One O(n) concatenation; temp file plus rename on desktop | Under 300 ms |

## 4. Design system and UX

**Principle:** quiet chrome, the diagram is the content. One accent colour; layer colours appear only on ArchiMate objects and their icons.

### Layout

```
┌ toolbar 40px: ← start │ model name • │ breadcrumb │ undo redo │ ⌘K search │ problems │ theme ┐
├ sidebar 280 ┬ tab strip 34px ─────────────────────────────────────────┬ inspector 320 ┤
│ Views|Model │                                                         │ Identity       │
│ tree        │              canvas                                     │ Documentation  │
│ rows 26px   │                                                         │ Properties     │
│             │  [viewport pill]      [creation dock]                   │ Relations      │
│             │                                                         │ Appears in     │
├─────────────┴─ problems panel (collapsed to a count by default) ──────┴────────────────┤
```

- **Sidebar:** resizable 220–480 px (`Splitter.tsx`), toggled with ⌘\. A segmented switch selects *Views* (the diagrams folder, the default) or *Model* (the typed folders).
- **Tree rows:** twisty, 16px type icon in its layer colour, name, and a muted count on folders. Concepts not used in any view are shown in italic secondary text.
- **Inspector:** toggled with ⌘I. With nothing selected it shows the open view's own name, viewpoint and documentation, so it is never blank.
- **Tabs:** one per open view. Middle-click closes; ⌃Tab cycles.
- **Narrow windows:** under 1100 px the inspector overlays; under 760 px the sidebar overlays too.

### Typography and density

- UI: Inter Variable 13px; 12.5px in the tree; 11px uppercase for section headings, as in `.palette-heading`.
- Canvas labels: Inter 12px/15px, centred, wrapping, weight 500.
- JetBrains Mono only for ids, file paths and the XML peek.
- Two densities: compact (26px rows, the default) and comfortable (30px).
- Dialog, radius and shadow values are umlaut's: radii 6/8/12 and `--shadow-node`, `--shadow-pop`, `--shadow-dialog`.

### Colour tokens

All existing umlaut tokens carry over. The additions follow umlaut's `--kind-*-fg` plus `color-mix` pattern: one hue token per layer per theme, with fill and border derived from it.

```css
.am-node {
  background: color-mix(in srgb, var(--layer) var(--layer-tint), var(--surface-node));
  border: 1px solid color-mix(in srgb, var(--layer) 48%, var(--surface-node));
}
```

| Token | Convention it keeps | Light (start value) | Dark (start value) |
|---|---|---|---|
| `--layer-strategy-fg` | tan | `#a8763e` | `#d6a56a` |
| `--layer-business-fg` | yellow | `#c9a400` | `#e5c94a` |
| `--layer-application-fg` | blue | `#0e8fc4` | `#5cc0ea` |
| `--layer-technology-fg` | green | `#2e9a57` | `#5fcf88` |
| `--layer-physical-fg` | olive green | `#6b9a2e` | `#9ccf5f` |
| `--layer-motivation-fg` | violet | `#6d5bd0` | `#a99cf0` |
| `--layer-implementation-fg` | rose | `#c2477a` | `#ee86b0` |
| `--layer-location-fg` | orange | `#d9731f` | `#f0a060` |
| `--layer-other-fg` | neutral (grouping, junction) | `#64748b` | `#94a3b8` |

- `--layer-tint` is 16% in light and 22% in dark; yellow gets a higher tint so it still reads as yellow.
- These hexes are starting values, not final. M0 tunes them on a notation sheet with AA contrast checks for labels.
- The file does not store a fill when the user never set one; Archi's default comes from preferences *(verified in `ColorFactory`)*. Our tints are therefore a free design choice and change nothing in the file.
- An explicit `fillColor` in the file is the user's intent. Light theme renders it as-is. Dark theme keeps the hue and lowers lightness, with a per-view "Paper" toggle that renders the view light inside dark chrome.
- Colour is never the only signal: every object carries its type glyph.

### Iconography and notation

- **Glyphs:** 61 element glyphs in a new `archimateIcons.tsx`, drawn like `GLYPHS` in `icons.tsx` (16-unit viewBox, 1.6 stroke, round caps), following the standard's symbols. The same glyph serves the tree, palette, dock, inspector and node corner.
- **Node corners by aspect:** square for structure, rounded (8px) for behaviour, cut corners for motivation.
- **Special shapes:** Grouping is a dashed frame with a tab. Group is a solid frame with a tab, reusing the `.uml-package` treatment. Note has the folded-corner callout from `.uml-note`. Junction is a 14px disc, filled for *and*, hollow for *or*. A view reference is a card with a diagram glyph and link affordance.

**Relationships:**

| Relationship | Line | Source end | Target end |
|---|---|---|---|
| Composition | solid | filled diamond | none |
| Aggregation | solid | hollow diamond | none |
| Assignment | solid | filled dot | filled arrow |
| Realization | dashed | none | hollow triangle |
| Serving | solid | none | open arrow |
| Access | dotted | open arrow on read | open arrow on write |
| Influence | dashed | none | open arrow, strength label |
| Association | solid | none | none (half arrow when directed) |
| Triggering | solid | none | filled arrow |
| Flow | dashed | none | filled arrow |
| Specialization | solid | none | hollow triangle |

`accessType` is an integer attribute, default 0 *(verified in the ecore)*. The mapping of its values to arrow ends must be read from Archi's access relationship constants before M2.

### Interaction model

**Selection:**
- Click, shift-click, marquee on empty canvas, ⌘A, Esc clears.
- Selecting on canvas highlights the concept in the tree and loads the inspector; selecting in the tree offers "Reveal in view".
- Hovering a node fades unrelated edges (umlaut's `.dimmed`).

**Keyboard-first (all in `actions.ts`, so palette, menus and keys agree):**

| Key | Action |
|---|---|
| ⌘K | Command palette |
| ⌘P | Go to element or view |
| E, or double-click canvas | Element picker at cursor |
| R, or drag from a node handle | Connect |
| N / G | Note / Group |
| Enter or F2 | Rename inline |
| Arrows / ⇧Arrows | Nudge 12 px / 1 px |
| ⌫ | Remove from view |
| ⌘⌫ | Delete from model (confirms, listing affected views) |
| ⌘Z / ⇧⌘Z | Undo / Redo |
| ⌘S | Save |
| ⌘0 / ⌘1 | Fit / 100% |
| Space-drag | Pan |
| ⌘\ / ⌘I | Sidebar / Inspector |

**Element creation:**
- Archi shows one palette of every type at once. Here the dock holds the last-used types, a layer-grouped popover, and the E picker with fuzzy search ("bp" finds Business Process).
- Dragging a concept from the tree onto the canvas adds a reference to the existing concept instead of creating a duplicate.
- Typing a name that already exists for that type offers "Use existing".

**Connection creation with rule filtering:**
1. While dragging, nodes with no valid relationship from the source dim to 40% and show a not-allowed cursor. Valid targets get the accent ring.
2. On drop, a popover lists only the valid relationship types, each with a line preview (the pattern from umlaut's edge toolbar), numbered 1–9. Enter takes the default: the last-used type when valid, else the first valid.
3. Invalid types sit collapsed under "Not allowed by ArchiMate 3.2", disabled.
4. If only the reverse direction is valid, the popover offers "Reverse direction".
5. Dropping on empty canvas opens the element picker filtered to types that can be related, then creates both, mirroring umlaut's `onConnectEnd`.

**Feedback:** toasts for refusals with the reason; the hint pill for the current mode; nothing modal except destructive confirmations.

### Empty and edge states

| State | What is shown |
|---|---|
| No model open | Start screen: "Open a model" (primary), "Open the Archisurance sample", a drop zone, recents |
| Model open, no tab | "Pick a view" with the view count and recently opened views |
| Empty view | The `EmptyCanvas.tsx` pattern: "This view is empty", quick-create buttons, key hints |
| No search match | "No match. Create element 'X'…" |
| No problems | "No problems. 176 relationships checked against ArchiMate 3.2" |
| Unsupported view type | "Sketch views are not supported yet. This view is kept unchanged when you save." |
| File changed on disk | The reload prompt from `tauriHost.ts` |
| Parse failure | The error with line and column; the file is never touched |

### Accessibility

- Visible focus rings (`--accent-ring`); `role="tree"` with arrow-key navigation.
- `prefers-reduced-motion` respected, as `styles.css` already does.
- All canvas actions are reachable from the palette.

## 5. Milestones, acceptance criteria and tests

Sizes are relative (S/M/L), not dates.

**M0 — Scaffold and design sheet (S)**
- Repo created from umlaut's skeleton: workspace, wasm build, web, desktop, CI, `AGENTS.md`.
- A notation sheet page renders all 61 glyphs, node styles and 11 relationships in both themes.
- *Accepted when:* CI is green on an empty app, and you approve the notation sheet.

**M1 — Lossless core (L)**
- Tokenizer, arena, semantic index, `strata roundtrip`, `strata gen`.
- *Accepted when:*
  - every corpus file round-trips byte-identical;
  - Archisurance indexes as 17 views, 222 diagram objects, 199 connections, 38 bendpoints, 15 groups, 12 view references, 26 folders, 176 relationships and 120 elements (counted from the file today);
  - the performance gates for parse and memory pass, or the plan is revised.

**M2 — Viewer (L)**
- Start screen, tree, tabs, canvas rendering, read-only inspector, ⌘P.
- *Accepted when:*
  - all 17 Archisurance views render with correct shapes, nesting, colours, line styles, arrowheads and bendpoints, judged side by side against Archi exports;
  - the 500-node view gate passes.

**M3 — Edit and save (M)**
- Move, resize, rename, documentation, properties, both deletes, undo/redo, save on desktop and browser.
- *Accepted when:*
  - moving one node changes only its `bounds` line in `git diff`;
  - any command followed by undo gives the original bytes;
  - deleting from the model leaves no dangling reference;
  - Archi opens the saved file without errors.

**M4 — Create and validate (M)**
- Element picker, connect flow, rules, problems panel, `strata check`.
- *Accepted when:*
  - the allowed table equals `relationships.xml` for every pair;
  - an invalid relationship cannot be created from the UI;
  - a fixture with planted invalid relationships reports each one;
  - a file we created, loaded and re-saved by Archi, is byte-identical.
- *(Status after M4: the first three are tested (`tests/rules.rs`, `tests/create.rs`,
  `tests/validate.rs`, `web/e2e/connect.spec.ts`, `fixtures/problems.archimate`). The Archi round
  trip of created fragments was not run, since Archi was not to be launched; instead every new line
  is checked to have the form of a line Archi wrote in the fixtures (`tests/create.rs`), except a
  grouping's `textAlignment="1"`, which no fixture shows (it follows `GroupingUIProvider`). Pending:
  one manual oracle run over a model with created elements, relationships, notes and groups.
  `relationships.xml` in Archi 5.5.0 and at the vendored master commit differ only in line endings;
  `ArchimateModelUtils` gained the Grouping and Location junction exception after 5.5.0, which strata
  follows.)*

**M5 — Polish and demo (M)**
- Dark-theme pass, empty states, keyboard audit, desktop bundle, archive stretch, the demo script.
- *Accepted when:* the demo script runs end to end on the macOS desktop build and in the browser.
- *(Status after M5: the demo script runs end to end in the browser as `web/e2e/demo.spec.ts`,
  which also checks that the saved file differs from Archisurance only on the 5 touched lines and
  14 added ones, reopens, and passes `strata check`; `docs/DEMO.md` is the click-through on the
  desktop app, which builds as an unsigned `strata.app` (11.7 MiB) and `.dmg` (3.9 MiB), and in CI
  (`desktop-bundles.yml`) for macOS, Windows and Linux. The desktop run of the script is manual and
  was not done by the agent. Archive stretch done: `archive.rs` reads and writes Archi's ZIP
  format (verified against `ArchiveManager`/`IArchiveManager` at the vendored commit: a ZIP with a
  `model.xml` entry is an archive; `images/` entries are the images; saving writes `model.xml`
  then the referenced images, deflated with data descriptors, or plain XML when no image is
  referenced; in a folder holding `.git` Archi uses plain XML with an `images` folder, which strata
  does not imitate: an archive stays an archive). Images are copied byte for byte; one dependency
  added, `miniz_oxide` 0.9.1, for deflate. Validation is kept off the command path (the core keeps
  the report across edits that cannot change it, the app revalidates 300 ms after edits pause):
  on the 20 MB model, commands take 0.1–0.4 ms median in the browser's core (2.1 ms worst) and
  the next frame follows at once; validation takes ~100–130 ms when it runs. Also: dark theme pass,
  edge states, keyboard audit with a shortcuts panel (⌘/), About, window titles, natural undo
  labels, the macOS icon on Apple's grid.)*

### Test strategy

- **Rust, mirroring `tests/core.rs`:**
  - byte round-trip over the corpus;
  - every-prefix robustness (no panic, clean error);
  - CRLF and Unicode;
  - edit locality (a line diff touches only the expected lines);
  - do/undo identity over random command sequences;
  - id and reference integrity after every command.
- **Archi oracle, mirroring `tests/oracle.rs`:** Archi's CLI has `--loadModel` and `--saveModel` *(verified)*. *(Run in M3 against Archi 5.5: `Archi -application com.archimatetool.commandline.app -consoleLog -nosplash --abortOnException --loadModel X --saveModel Y`. It exits 0 even when loading fails, so the test checks for `[Core] Saved model`. It is not headless on macOS: a failed load or launch opens an error dialog, so the test is opt-in, and concurrent runs corrupt Archi's configuration area.)* The test saves through Archi and compares bytes. It skips without Archi unless `STRATA_REQUIRE_ORACLE` is set, as `UMLAUT_REQUIRE_ORACLE` works. CI runs it on Linux; whether Archi's CLI needs xvfb is to be confirmed.
- **Rules:** port the cases in Archi's `RelationshipsMatrixTests`.
- **Playwright, mirroring `web/e2e/helpers.ts`:** a `window.__strata` hook, the page-error fixture, and specs per feature (open, tree, canvas, connect, inspector, palette, save, desktop host).
- **Screenshots:** the notation sheet and three Archisurance views, both themes, Linux CI only (fonts are bundled, so rendering is stable there).
- **Corpus (paths confirmed in the Archi repo, MIT):**
  - `tests/com.archimatetool.testsupport/testdata/models/Archisurance.archimate` (110 KB, 1,403 lines)
  - `tests/com.archimatetool.editor.tests/testdata/models/`: `compatibility_test1-3`, `testmodel1`, `testCopySnapshot`, `testDeleteHandler`, `testFindReplace`, and `model_zipped.archimate` for the archive variant
  - `tests/com.archimatetool.modelimporter.tests/testdata/test.archimate`
  - `tests/com.archimatetool.reports.tests/testdata/test.archimate`
- **More corpus, to confirm:** I believe ArchiMetal and other samples live in a separate `archimatetool/ArchiModels` repo but did not check. Add one or two of your own real models (kept out of the repo) as the true large-model test.

## 6. Post-PoC roadmap

**Phase 1 — Complete the editor**
- *(Status: alternative figures done. Every element except Junction draws its alternate figure,
  ported from Archi's `diagram/figures/elements`, and the inspector switches between box and
  alternate figure (`SetFigure`). Anchors follow `OrthogonalAnchor.getCornerDimension`, so a
  Service's pill and a Value's ellipse round their corners. Gradients, opacity and line width
  apply to alternate figures since appearance editing.)*
- *(Status: bendpoint editing done, ported from Archi's `ManualBendpointEditPolicy` and its
  Create, Move and Delete Bendpoint commands. A selected connection shows a solid handle on each
  bendpoint and a hollow one in the middle of each segment; a drag snaps to the grid (⌥ places
  freely), and a bendpoint dropped on the line through its neighbours, within 7 px, is removed,
  as GEF's `BendpointEditPolicy` does. Delete bendpoints (Archi's `DeleteBendpointsAction`) is in
  the connection's menu. A new bendpoint is stored as its offsets from the two ends' reference
  points, so it lands where it was dropped; a view with the Manhattan router offers no handles.
  The core routes the connection, and those ending on it, every frame of the drag.)*
- *(Status: re-parenting done, ported from Archi's `ArchimateContainerLayoutPolicy` and
  `CreateNestedArchimateConnectionsWithDialogCommand`. A drag dropped over an element's box or a
  group (the topmost under the pointer, outlined while dragging) moves the objects into it, and
  over empty canvas to the top of the view; the moved `child` goes last among its new siblings,
  its lines re-indented, clamped to the container's corner as `createAddCommand` does. Dropped
  inside an element, a popover (not Archi's modal dialog) offers the default
  `NEW_RELATIONS_TYPES` that ArchiMate allows, a Specialization from the child; None keeps the
  move. Connections for relationships already joining the parent and a new child are added, as
  Archi adds them; strata draws one ending on a relationship the way the relationship goes,
  where Archi starts it at the parent. Junctions no longer take children, as in Archi.)*
- *(Status: connection-to-connection editing done. Relationships to and from relationships were
  already created by the connect gesture (M4); now either end of a selected connection drags onto
  another object or connection, ported from Archi's `ArchimateDiagramConnectionPolicy` reconnect
  and `ReconnectDiagramConnectionCommand`. The core lists what the end may go to
  (`reconnectOptions`, Archi's `isValidConnection`); the relationship's end changes with it, its
  other connections in the view follow, and in other views they move to the first object showing
  the new end or are removed where none does, which a toast reports instead of Archi's dialog. A
  loop on one object gets Archi's three bendpoints. Departures: only the end that moved changes
  place in the file, and a connection may not end on one that ends on it.)*
- *(Status: appearance editing done, ported from Archi's `FillColorSection`, `LineSection`,
  `LineSection2`, `FontSection`, `TextAlignmentSection` and `DiagramConnectionLabelPositionSection`.
  The inspector's Appearance section sets fill colour, gradient, opacity, line colour (with
  "From fill", the `deriveElementLineColor` feature), line width, line opacity, font and font
  colour, alignment and position on every selected object and connection in one step
  (`SetStyle`); it offers only what all of them have, after each `IObjectUIProvider` (a junction
  fill and line, an image opacity and line width, a connection line, font and text). Default
  removes the attribute, or the `<feature>` for `gradient`, `lineAlpha` and
  `deriveElementLineColor`, written as `FeaturesEList.putString` writes them. A connection's
  label defaults to the middle: Archi sets `TEXT_POSITION_EDEFAULT` in Java, not in the ecore, so
  the schema generator now carries that default. The canvas draws fill and line opacity, line
  width, gradients (also on alternate figures, as SVG gradients) and, as Archi does, an object's
  line colour only once it stops deriving it from the fill. The font's family is kept in the file
  but drawn in the app's font. Line style (`lineStyle`) is not edited yet.)*
- *(Status: viewpoints done, ported from Archi's `ViewpointManager`, `Viewpoint` and
  `viewpoints.xml`, which strata-core compiles to a table (`scripts/gen-viewpoints`) and sends in
  `metamodel()` with the types each viewpoint allows. The view inspector chooses the viewpoint
  (None, then every viewpoint by name, as Archi's Viewpoint section lists them), written as the
  view's `viewpoint` attribute (`SetViewpoint`; None removes it, EMF's default). The dock, the
  command palette's "New …" actions and the element picker offer only the element types it
  allows, and `connectOptions` only the new elements and relationship types it allows, as
  Archi's palette and magic connector do; Junction and Grouping are always allowed. Objects it
  does not allow, and connections whose relationship or either end it does not allow, are drawn
  ghosted (Archi's default `VIEWPOINTS_GHOST_DIAGRAM_ELEMENTS`). Existing concepts may still be
  added from the tree or the picker, as Archi allows a drop. Not ported: Archi's preferences to
  show the full palette or hide disallowed objects, greying the model tree
  (`TreeViewpointFilterProvider`) and the hammer's viewpoint check.)*
- *(Status: copy and paste done, ported from Archi's `CopySnapshot`, `PasteAction` and
  `DuplicateCommandHandler`. The core's `copySnapshot` takes the selected objects (the topmost
  ones with their children) and the connections between them, as Archi's automatic connections,
  and keeps them as XML, so a paste works after the originals change, are cut or deleted.
  `Paste` gives every object a new id; it copies the concepts when the target is another model,
  an original was deleted or the view already shows one, adding " (copy)" to element names in
  the same model, and otherwise shows the same concepts. The copied objects' top-left goes where
  the canvas was last pressed since the last copy or paste, else 10 px further each time. Cut is
  copy and Remove from view. Duplicate (⌘D, and the tree's menu) copies an element or a view
  with " (copy)", last in its folder; a duplicated view opens. Each is one undo step. The
  desktop app's Edit menu sends native clipboard events, which carry the snapshot as
  `application/x-strata-snapshot` so another window can paste it. Departures: the clipboard is
  kept when the model closes, so objects paste into another model; Paste Special is not offered;
  view references to a view the target model lacks are dropped, and so are image and
  specialization references the target model lacks.)*
- *(Status: alignment tools done, ported from GEF's `AlignmentAction` and `MatchSizeAction` and
  Archi's `DefaultEditPartSizeAction`: align left, center, right, top, middle and bottom, match
  width, height and size, and default size, in the canvas menu's Position submenu and the
  command palette. The last object selected is the primary selection, which the selection keeps
  in click order. Align needs two or more objects in one container, leaving out those inside a
  selected one; offsets round down as Draw2d's `PrecisionRectangle` does. Default size is the
  figure's size (now square, 55 × 55, for a Function or Principle drawn as its alternate figure,
  as Archi's `getDefaultSquareSize`), grown to hold a container's children plus 10 px, and is
  written out where the file had Archi's -1, as Archi writes it. The core works each tool out
  (`Align`) and applies it as one `SetBounds`, so one undo step. Departure: an image-filled
  object's default size is not its image's size.)*
- *(Status: find and replace done, ported from Archi's `FindReplaceDialog`,
  `TreeModelViewerFindReplaceProvider` and `DiagramEditorFindReplaceProvider`. ⌘F opens a panel
  over the canvas. It searches names, as Archi does (not documentation): in the open view its
  objects (an element's name, a group's, a note's text, a view reference's view name) and, with
  Relations, its connections; in the model elements and views, relationships with Relations and
  the user's folders with Folders (the top-level folders cannot be renamed). Match case and Whole
  word follow `AbstractFindReplaceProvider` (Unicode case, `\b` boundaries). ↵ and ⇧↵ select the
  next and previous match on the canvas or in the model tree, Select all selects every match in
  the view, Replace renames the current match and moves on, Replace all renames every match. The
  core finds (`find`) and replaces (`Replace`, one undo step; a concept shown twice in a view is
  renamed once). ⌘P's `search` ranks fuzzy matches, which does not fit Archi's substring match, so
  `find` is a query of its own beside it. Departures: with Whole word only whole
  words are replaced (Archi replaces every occurrence), the replacement is literal (Archi's
  `replaceAll` reads `$` and `\`), hits come in file order rather than the tree's sorted order,
  the model's own name is not searched, and there is no "All Models" scope.)*
- Alternative figures, bendpoint editing, re-parenting with nested-relationship prompts, connection-to-connection editing.
- Appearance editing, images and archive format, specializations and profile icons.
- Viewpoints (filter the palette), copy/paste, alignment tools, find and replace, multi-window.

**Phase 2 — Archi parity for data exchange**
- Open Exchange Format import and export, CSV import and export, image export (PNG, SVG, PDF), an HTML report, Sketch and Canvas views, older model versions via a port of `ModelCompatibility`.

**Phase 3 — Analysis parity**
- Validator (Archi's "hammer" rules), Navigator, Visualiser (the graph around a concept), derived relationships, "model relations" analysis.

**Phase 4 — Collaboration and automation**
- coArchi repository format, a Git panel, a scripting API to replace jArchi.

**Differentiators, placed against the complaints**

| Complaint | Answer | When |
|---|---|---|
| Slow on large models | Span arena, lazy tree, performance gates in CI | PoC |
| Dated Eclipse UI | This design system; keyboard-first | PoC |
| Imports accept invalid relationships silently | Problems panel and `strata check` in the PoC; every importer produces a validation report that must be acknowledged | PoC, then Phase 2 |
| Painful Git collaboration | Minimal-diff saves in the PoC; semantic diff, a merge driver and a three-way merge UI | PoC, then Phase 4 |
| No matrix view | Relationship matrix (elements × elements, filtered by type or folder), editable | After Phase 1 |
| No gap analysis | Compare two plateaus, two files or two Git revisions; added, removed and changed, on canvas and as a table | After Phase 3 |
| Paid Excel export | Free XLSX export and import | Phase 2 |

Auto-layout with elkjs, which umlaut already integrates, is a further differentiator.

## 7. Open questions and risks

**Questions for you**

1. **Name.** "strata" is a placeholder. The crate names, bundle identifier and `window.__strata` hook follow from it.
2. **Licence and business model.** MIT like umlaut, or a product? This decides whether to keep the public GitHub release flow.
3. **Primary target.** Desktop first with the browser as a demo, or both equal? The browser cannot save in place without the File System Access API.
4. **Real models.** Can you supply one or two large real models (size, element count, archive or plain)? The performance gates and the archive decision depend on them.
5. **coArchi.** Do your users rely on it today? If so, its repository format moves up the roadmap.
6. **Older files.** Is refusing pre-4.0 (ArchiMate 2.x) models acceptable for the PoC?
7. **Dark canvas.** Is the "Paper" toggle acceptable, or must explicit fill colours always render exactly?

**Risks**

| Risk | Mitigation |
|---|---|
| Our new fragments differ from EMF's canonical form (escaping, ordering, line endings on Windows are *unverified*) | The Archi oracle test from M3; mismatches are cosmetic because Archi normalises on save |
| Label wrapping differs from Archi's fonts, so text overflows boxes sized in Archi | Clip with ellipsis and a tooltip; compare on Archisurance in M2 |
| xyflow struggles with very large views or the anchor-node workaround | The M2 gate; the mapping is isolated in `viewGraph.ts` for a renderer swap |
| Notation fidelity (61 glyphs, corner rules) is judged by experts | The M0 notation sheet is reviewed by you before any canvas work |
| Scope creep toward parity during the PoC | The out-of-scope list in section 2 is the contract |
| Archive files with images are common in real use | Stretch item; otherwise a clear refusal that never corrupts |
| "ArchiMate" is an Open Group trademark | Describe the app as compatible with ArchiMate 3.2 and Archi files; do not claim certification |
| Vendored ecore and rules drift from Archi | `gen-schema` staleness test; record the Archi commit in `fixtures/archi/README` |

### Critical Files for Implementation

- `/Users/nicolaswidart/Sites/projects/umlaut/crates/umlaut-core/src/edit.rs` — the minimal-edit command pattern and indentation-preserving insertion to carry into `strata-core/src/commands/`
- `/Users/nicolaswidart/Sites/projects/umlaut/crates/umlaut-wasm/src/lib.rs` — the JSON-in/out wasm surface to extend with a stateful `Session`
- `/Users/nicolaswidart/Sites/projects/umlaut/web/src/actions.ts` — the action registry behind palette, shortcuts and menus, reused as-is
- `/Users/nicolaswidart/Sites/projects/umlaut/web/src/styles.css` — the design tokens and component styles the new layer tokens extend
- `/Users/nicolaswidart/Sites/projects/umlaut/web/src/host.ts` — the browser/Tauri host abstraction, to change from text to bytes
## Decisions (2026-12-03)

1. Name: **strata** (for now).
2. Licence: MIT, same release flow as umlaut.
3. Target: desktop first (Tauri); browser build is secondary.
4. Real large models: none available yet. Use synthetic `strata gen` models for the performance gates.
5. coArchi: yes, architects rely on it. Move the coArchi repository format up the roadmap (right after Phase 1).
6. Pre-4.0 (ArchiMate 2.x) files: refused in the PoC, until the work version of Archi is known.
7. Dark canvas and explicit fill colours: option (c). Default fills use strata tints; explicit `fillColor` is darkened in dark theme; a per-view "Paper" toggle renders the view light with exact colours. The file is never changed.
