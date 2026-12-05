# Plan: strata, an ArchiMate modelling app that reads and writes Archi's `.archimate`

Sections 1 to 5 are the proof-of-concept plan. The PoC is complete (M5) and those sections stay as
the record of how strata is built. Section 6 is the roadmap, section 7 the plan for Phase 2, section 8 the plan for Phase 3,
section 9 the plan for the library, section 10 the relationship matrix, section 11 the plan for Phase 4 and section 12
auto-layout.
From Phase 2 on strata is a product, not a PoC: new work is planned and described as such.

Archi facts marked *(verified)* were checked against `archimatetool/archi` master; *(unverified)*
ones must be checked before code depends on them.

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
| No model open | The library (section 9); before it, a start screen with "Open a model", "Open the Archisurance sample", a drop zone and recents |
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

## 6. Roadmap

**Phase 1 — Complete the editor (in progress)**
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
- *(Status: multi-window done in the desktop app, one window per model as Mac document apps work
  (Archi instead opens every model in one window's tree). Open…, a recent file, a drop and a file
  handed over by the OS open in the window that asked when it shows nothing yet, else in a new
  window a little below and right of it; a model already open, or opening, in a window brings
  that window to the front instead. Window > New Window (⌘N) opens one on the start screen. Each
  window has its own model, title, unsaved changes and file watch, and the menus act on the
  focused window. Closing a window with unsaved changes asks in that window; quitting asks each
  window with unsaved changes in turn, and Cancel stops the quit. Rust keeps the windows and
  decides where a file opens (`desktop/src-tauri/src/windows.rs`). The browser app stays one
  model per tab.)*
- Alternative figures, bendpoint editing, re-parenting with nested-relationship prompts, connection-to-connection editing.
- Appearance editing, viewpoints (filter the palette), copy/paste, alignment tools, find and
  replace.
- Multi-window.
- Images and specializations move to Phase 2.

**Phase 2 — Specializations and presets**
- Archi's specializations in full, with images (on specializations and on objects), a new model,
  and bundled presets: specialization packs and starter models. Planned in section 7. It starts
  while the last Phase 1 items finish; both touch the inspector and the creation dock, so branches
  rebase on each other's merges.
- *(Status: complete with S4; S1 to S4 are in section 7.)*

**Phase 3 — Collaboration (hosted, paid)**
- Accounts and workspaces, hosted models with versions, comments, concurrent editing with
  automatic merges, and share links, in the web app and the desktop app alike. No Git in the
  product. Planned in section 8. coArchi is dropped for now (decision 7 of 2026-12-04).
- *(Status: on hold until strata shows adoption, share links included (decision 19).)*

**Relationship matrix**
- Elements × elements with the relationships between them, filtered by type, folder and
  relationship type, and editable. Planned in section 10.
- *(Status: X1, X2 and X3 done; see section 10.)*

**Auto-layout (next)**
- Lay out a view, or a selection, with elkjs, written into the file as bounds and bendpoints in
  one undo step. Planned in section 12.

**Library (alongside Phase 2)**
- A library of models in place of the start screen: folders, model cards with thumbnails,
  stars, status and owner, and search across every model. Planned in section 9.
- *(Status: L1 and L2 done; see section 9.)*

**Phase 4 — Archi parity for data exchange**
- Open Exchange Format import and export, CSV import and export, image export (PNG, SVG, PDF), an HTML report, Sketch and Canvas views, older model versions via a port of `ModelCompatibility`. Planned in section 11, with XLSX.

**Phase 5 — Analysis parity**
- Validator (Archi's "hammer" rules), Navigator, Visualiser (the graph around a concept), derived relationships, "model relations" analysis.

**Phase 6 — Automation**
- A scripting API to replace jArchi.

**Differentiators, placed against the complaints**

| Complaint | Answer | When |
|---|---|---|
| Slow on large models | Span arena, lazy tree, performance gates in CI | PoC |
| Dated Eclipse UI | This design system; keyboard-first | PoC |
| Imports accept invalid relationships silently | Problems panel and `strata check` in the PoC; every importer produces a validation report that must be acknowledged | PoC, then Phase 4 |
| Painful Git collaboration | Minimal-diff saves in the PoC; hosted workspaces with versions, comments and automatic merges, with no Git to learn | PoC, then Phase 3 |
| Sharing with people who do not model means exporting reports | Share links: read-only views that can be commented on | Phase 3 |
| No matrix view | Relationship matrix (elements × elements, filtered by type or folder), editable | After Phase 1 |
| No gap analysis | Compare two plateaus, two files or two Git revisions; added, removed and changed, on canvas and as a table | After Phase 5 |
| Paid Excel export | Free XLSX export and import | Phase 4 |
| Blank-page start; vendor services must be modelled by hand | Specialization packs (Azure, AWS, Google Cloud, Kubernetes) and starter models, stored as Archi specializations so Archi still opens the file | Phase 2 |
| Archi computes no layout; imported and generated views are piles to untangle | Auto-layout with elkjs (layered, tree, organic, grid), written as bounds and bendpoints Archi reads | After the matrix |

## 7. Phase 2: specializations and presets

ArchiMate types are generic on purpose: Azure Functions, an AKS cluster and an on-premises server
are all a Node. A specialization (ArchiMate 3.1 and later; a *profile* in Archi's file) names a
narrower kind of one concept type, such as "Azure Function" on Node, and may carry an image. Archi
draws that image on the object and offers it in the tree and properties. Phase 2 supports
specializations completely and uses them to ship presets, so a user starts with Azure, AWS,
Google Cloud or Kubernetes building blocks instead of a blank palette. `fixtures/azure-aks.archimate`
shows the problem today: 14 Azure services, all plain Nodes told apart only by name and an
`azure.resourceType` property.

**Demo script:** on the start screen, create a model from the "Web app on Azure" starter; add an
Azure Function from the dock and see the Function icon on its Node; drag an AKS cluster from the
picker; connect them with only valid relationships offered; import the AWS pack; rename a
specialization in the specializations manager and see every object follow; save; open the file in
Archi and see the same specializations and images; `git diff` shows only the touched lines.

### Scope

In scope:
- Read, draw, assign, create, rename, re-image and delete specializations, on elements and on
  relationships, with undo and minimal diffs.
- Images: draw a specialization's image on objects, in the tree, picker, dock and inspector, and
  draw and choose an object's own image (`imagePath` on a diagram object, Archi's image figure and
  "Image" property). Both read the same archive entries, so they ship together.
- Specializations in creation: the dock, the E picker and ⌘K list them as creatable kinds.
- Defaults on create: a pack may give a specialization default properties (such as
  `azure.resourceType`), a fill colour and a label expression. They live in the pack manifest, not
  in `<profile>`, and are written onto the new object as ordinary properties, `fillColor` and
  label expression, so Archi reads plain data. Archi users ask for this and Archi cannot do it
  ([#877](https://github.com/archimatetool/archi/issues/877),
  [#900](https://github.com/archimatetool/archi/issues/900),
  [#1026](https://github.com/archimatetool/archi/issues/1026)).
- A one-click «specialization» label: writes the label expression users type by hand today,
  `${name}${if:${specialization}: «${specialization}»}`, so Archi draws the same label.
- Problems for specializations, with repair actions. Archi cannot save a model with a dangling
  specialization reference and gives no hint
  ([#1272](https://github.com/archimatetool/archi/issues/1272)); coArchi merges leave concepts with
  two and Archi then fails ([#1265](https://github.com/archimatetool/archi/issues/1265)).
- Copy and paste between models brings the specializations and images the copied concepts use,
  merged by name and type (today such references are dropped).
- New empty model.
- Presets: specialization packs (bundled and from any model) and starter models.
- CLI: `strata profiles <file>` lists specializations and their use.

Out of Phase 2:
- More than one specialization per concept. The file allows a list, Archi's UI sets one; strata
  shows and keeps a list but edits only the first, as Archi does *(verified: Archi 5.5.0's
  `SetProfileCommand` clears the list and adds one; drawing, labels and properties use the first,
  `getPrimaryProfile`)*.
- Online pack gallery or updates; packs ship with the app or come from a file.
- Defining viewpoints from a "toolbox" view of allowed elements and specializations (an idea from
  Archi's maintainers, [#900](https://github.com/archimatetool/archi/issues/900)); it fits "any
  model is a pack" and belongs with custom viewpoints.

### File format

Facts from the vendored `archimate.ecore` *(verified)*:
- `Profile` has `name`, `id`, `specialization` (boolean, default `true`, so not written),
  `conceptType` (a type name such as `Node` or `FlowRelationship`) and `imagePath`.
- The model holds them as `<profile>` children, an element feature, so EMF writes them after
  folders, `purpose` and properties; `schema.rs` already knows the place.
- Every concept (elements and relationships) has `profiles`, a non-containment reference written
  as a space-separated id list attribute, like `targetConnections`.
- A diagram object has `imagePath` and `imagePosition` (default 2).

Checked for S1 against Archi 5.5.0's source (the installed Archi, used as the oracle)
*(verified)*:
- **Image source.** Only an object showing an element has a choice, the `imageSource` feature
  (`<feature name="imageSource" value="1"/>` after `<bounds>`; 0 "From Specialization" is the
  default and never written, 1 "Custom"). With 0 it draws its first specialization's image, or
  nothing: its own `imagePath` is ignored even when set. With any other value it draws its own
  (`IconicDelegate.getImagePath`, `DiagramModelArchimateObject.useProfileImage`). Groups, notes,
  view references and image objects always draw their own `imagePath`.
- **Image position.** `imagePosition` 0–8 is top-left, top-centre, top-right, middle-left, … ,
  bottom-right; 9 fills the figure (cover fit, centred and cropped); the default is 2, top right
  (`IIconic`). A value out of range draws at the draw area's top-left without offsets.
- **Image size.** Drawn at pixel size, unscaled, clipped to the figure (`IconicDelegate`
  without a maximum size, as every ArchiMate figure, group and note creates it). The draw area
  is the figure, inset by some figures: 2 px for rounded boxes, 5 px for motivation's cut
  corners, a Node's 3D box its front face; a group moves top positions below its tab. An image
  object (`DiagramModelImage`) stretches its image to its bounds.
- **Type icon.** The `iconVisible` feature: 0 (default) draws the type's icon only when no
  image is drawn, 1 always, 2 never (`AbstractDiagramModelObjectFigure.isIconVisible`). So by
  default an image replaces the corner icon; strata follows Archi, so views match side by side.
- **Tree icon.** Archi 5.5.0 shows no specialization image in the model tree; later versions
  have a preference for it (`showSpecializationIconsInModelTree`), off by default, elements
  only, scaled to fit 16 × 16. strata shows the image and the specialization's name.
- **Relationships and junctions** cannot have a specialization image: Archi's specializations
  manager offers none for them (`ProfilesManagerDialog`).

Checked for S2 against Archi's source *(verified)*:
- **Names** are unique per `(name, conceptType)`: the name ignoring case, the type exactly
  (`ArchimateModelUtils`). A blank name is refused; new ones are "Specialization 1",
  "Specialization 2", … A specialization's type cannot change while a concept uses it.
- **Deleting a used specialization** asks, then removes it from every concept that has it, then
  deletes it. strata lists those concepts before asking.
- **An added image** is named `images/` + `EcoreUtil.generateUUID()` (`_` and 22 base64url
  characters) + the file's extension in lower case, and is stored once: bytes already held give
  that image's path (`ArchiveManager.addByteContentEntry`). The bytes must decode as an image.
- **Saving** (`ArchiveManager.saveModel`, `useArchiveFormat`): an archive (a ZIP: `model.xml`
  first, then the images the model refers to) whenever the model refers to an image it holds,
  unless a `.git` folder sits next to the file; then plain XML and the images as files in an
  `images` folder beside it, read back from there on load. With no image referred to, plain XML.
  What strata does is decision 12 of 2026-12-04.

Core after S1: `model.rs` indexes `<profile>` and `RefKind::Profile`, `profiles.rs` lists the
specializations with their use counts and resolves the image each object draws, `validate.rs`
reports dangling specialization references, and `archive.rs` copies images byte for byte. The
app shows them (canvas, tree, inspector).

Core after S2: `commands/profiles.rs` creates, renames, deletes and assigns specializations and
sets their images, each one undo step; creating an element or a relationship may give it one in
the same step. `Editor::add_image` holds an image file's bytes (no byte of the model changes until
something refers to it), `archive.rs` writes new entries as Archi's `ZipOutputStream` does, and
`validate.rs` reports the specialization problems with a one-click repair each. `view.rs` renders
the label expressions strata knows (`${name}`, `${specialization}`, `${if:…}`, `${nvl:…}`).

### Design

**Data contract (`web/src/model.ts`):**
- `metamodel()` stays the type table. The model's specializations come from `profiles()`:
  id, name, conceptType, image key, use count. They change by delta like other entities.
- `concept(id)` gains `specializations: string[]`; view nodes and connections gain the image key to
  draw (resolved in the core from the object's image source and the specialization).
- `image(key)` returns bytes and a media type once per image; the web keeps blob URLs per model and
  revokes them on close.

**Commands (`commands/profiles.rs`), each one journal entry with an inverse:**
- `CreateProfile { name, conceptType, image? }`, `RenameProfile`, `SetProfileImage`,
  `DeleteProfile` (follows Archi's rule for concepts using it).
- `SetConceptProfile { concept, profile | none }`; refused when `conceptType` does not match.
- `CreateElement` and `CreateConnection` take an optional profile, so creating an Azure Function is
  one undo step.
- `ImportProfiles { source bytes, names }`: merges the chosen ones by `(name, conceptType)`, as
  Archi's model importer and the jArchi CSV scripts match them. Existing ones are kept
  untouched; new ones are appended with new ids; their images are copied, de-duplicated by content.
  Returns what was added and what was skipped.
- `AddImage` stores bytes under Archi's naming in the session's image set; the save writes it.

**UI:**
- Inspector: a "Specialization" row under the type, a select of the specializations for this type
  plus "None" and "New specialization…". Shown on elements and relationships.
- Canvas: the image drawn at its `imagePosition`, at Archi's size, in Archi's draw area. As in
  Archi (`iconVisible`), the type glyph gives way to an image unless the object asks for it; the
  inspector and tree still name the type. Box forms and the Node's 3D box use Archi's draw areas;
  other alternate figures use the whole box (Archi insets some of them).
- Tree, dock, picker, ⌘K: a specialization appears as "Azure Function" with its image and the base
  type as a muted suffix ("Node"). Fuzzy search matches both ("func" and "node" find it).
  Specializations group under their pack name in the dock's layer popover.
- Specializations manager (⌘K "Manage specializations", and from the inspector): a sheet listing
  them by layer and type, with image, name, use count; rename inline, change image, delete (with the
  list of affected concepts), "Select uses". Not modal, like the problems panel.
- Library (section 9): "New model" opens a dialog with "Blank" and the starter cards (name,
  one-line description, thumbnail); the model is created in the folder the library shows. The
  bundled Archisurance sample stays under Examples in the library's sidebar, with the starters.
- Import: ⌘K "Import specializations…" offers the bundled packs and "From a model file…", then a
  checklist grouped by category; nothing is added unasked. A summary toast says "Added 23, skipped
  2 already present". Creating a pack's kind from the dock or picker adds that one specialization
  on first use, so a model holds only what it uses. One Archi user with 200+ specializations saw
  imports take over a minute ([forum 1389](https://forum.archimatetool.com/index.php?topic=1389.0)).

**Problems, each with a repair:**
- a dangling specialization reference: "Remove reference";
- more than one specialization on a concept: "Keep first";
- a concept whose specialization has another `conceptType`: "Remove specialization";
- two specializations with the same name and type: "Merge into one" (re-point uses, delete the
  other);
- a specialization image missing from the archive: "Choose image";
- an unused specialization (info, not a warning): "Delete".

Repairs open models Archi itself refuses to save, which matters most to Git and coArchi users.

### Presets

**Packs** are `.archimate` files that hold only specializations and their images. A pack is a
normal Archi model, so Archi users can open it too, and any model can serve as a pack.

| Pack | Content (first cut, reviewed before S3) |
|---|---|
| Azure | compute, containers, serverless, data, messaging, networking, identity, monitoring |
| AWS | the same groups |
| Google Cloud | the same groups |
| Kubernetes | cluster, node pool, namespace, workload kinds, ingress, service, config, secret, volume |
| Generic | web app, API, worker, database, cache, queue, topic, file store, identity provider, gateway, CDN |

- Source: `presets/packs/<pack>/manifest.json` (name, conceptType, icon file, category, defaults)
  and icons;
  `scripts/build-packs` writes `presets/packs/<pack>.archimate`; a test fails when a built pack is
  stale, as with `gen-schema`.
- Icons: vendor icon sets have their own terms. Microsoft, AWS and Google publish architecture
  icons for diagrams. Decided in S3 (decision 13 of 2026-12-04): the Azure and AWS packs bundle
  the official icons under their diagram-use terms, resized only; the Kubernetes pack bundles the
  Kubernetes Icons Set under CC BY 4.0; Google Cloud's icons are not bundled, and its pack ships
  strata-drawn monoline icons. In every pack, the user can bring the vendor's set (a folder or the
  vendor's ZIP), matched by file name. The terms and attributions are in
  `presets/packs/README.md` and `THIRD-PARTY-NOTICES.md`.
- Icon size: PNGs at 24–32 px, so they look right in Archi, which draws images at pixel size;
  strata draws them smoothed at the glyph's size.
- Names: human-readable ("Lambda Function"), with the vendor type id as a default property
  (`AWS::Lambda::Function`, `Microsoft.Web/sites`), so models made with community sync scripts
  ([archi-aws](https://github.com/MaksimAniskov/archi-aws),
  [archi-azure-sync](https://github.com/swidz/archi-azure-sync)) can be lined up with strata's.

**Mapping rule.** Every pack maps services to types with one rule, the convention
`fixtures/azure-aks.archimate` already uses. A specialization names a thing you provision, so it
sits on a structure type; what that thing offers (a Technology Service) belongs to the user's model,
not to the pack.

| What it is | Type | Azure | AWS | Google Cloud | Kubernetes |
|---|---|---|---|---|---|
| A resource you provision that runs or holds something: compute, a managed platform, a managed database, a queue, a gateway, a monitor | Node | Virtual Machine, AKS, App Service, Functions, Container Apps, Azure SQL, Cosmos DB, Service Bus, Event Hubs, Front Door, Application Gateway, Key Vault, Storage account, Monitor | EC2, EKS, Lambda, ECS, RDS, DynamoDB, SQS, SNS, API Gateway, CloudFront, ALB, S3 bucket, CloudWatch | Compute Engine, GKE, Cloud Run, Cloud Functions, Cloud SQL, Firestore, Pub/Sub, Cloud Load Balancing, Cloud Storage bucket | Cluster, Node pool, Pod, Deployment, StatefulSet, DaemonSet, Job |
| Software that runs on a resource | System Software | SQL Server engine, Linux image | — | — | Kubernetes version, ingress controller, operator |
| A network or network segment | Communication Network | Virtual Network, Subnet | VPC, Subnet | VPC network, Subnet | Cluster network |
| A link between two networks | Path | VNet peering, VPN Gateway connection, ExpressRoute circuit | VPC peering, Transit Gateway attachment, Direct Connect | VPC peering, Cloud VPN tunnel, Interconnect | — |
| An endpoint others call | Technology Interface | Private Endpoint, public endpoint | VPC endpoint | Private Service Connect endpoint | Service, Ingress |
| What gets deployed or stored | Artifact | Container image, function package, ARM/Bicep template | Container image, Lambda package, CloudFormation template | Container image, Terraform module | Helm chart, manifest, ConfigMap, Secret |
| A grouping with no behaviour of its own | Grouping | Subscription, Resource group, Region | Account, Region | Project, Region | Namespace |

`archi-azure-sync` also maps Azure resources to Node by default, but Functions to Technology
Function; strata keeps Functions a Node, by the rule above.

Why Node for managed services rather than Technology Service: a Node can be assigned the artifacts
it runs and the system software it contains, realizes the services the model needs, and carries
the properties of one provisioned resource (SKU, region, `azure.resourceType`). A Technology
Service has no place to put those, and one service per vendor offering duplicates the catalogue.
A model that wants the service view adds a Technology Service realized by the Node.

The tables list examples, not the full catalogue; each pack's manifest is reviewed before S3.

**Starter models** are bundled `.archimate` files with folders, elements, specializations and a few
views: "Web app on Azure" (from `azure-aks.archimate`, rewritten with the Azure pack), "Serverless
on AWS", "Microservices on Kubernetes", "Capability map", "Application landscape", "EA repository
skeleton" (TOGAF-style folders and one sample per type), "Archisurance" (the existing sample).
Each holds only the specializations it uses. Starting from one copies it with new ids, as Archi
copies a template, into the library (section 9).

**Archi templates:** strata also opens `.architemplate` files (Archi's File › New › Model from
Template) the same way, so community templates work as starters, such as
[ea-repository-foundation](https://github.com/knowhawk/ea-repository-foundation) (TOGAF 10) and
[architecture-landscape](https://github.com/knowhawk/architecture-landscape) (NAF v4.1). The
format *(verified in Archi 5.5.0's `com.archimatetool.templates`)*: a ZIP with `manifest.xml`
(name, description, key thumbnail), thumbnails under `Thumbnails/` and the model as
`model.archimate`, itself an archive (a nested ZIP with `model.xml` and images) when the model has
images. Archi's File › New › Model from Template opens that model, puts "(new) " before its name,
sets version 5.0.0, forgets its file and gives every object with an id a new one
(`UUIDFactory.generateNewIDs`), references following; the command stack stays clean, so closing
it untouched asks nothing.

**New model** writes what Archi writes for File › New › Empty Model *(verified in Archi 5.5.0:
`EditorModelManager.createNewModel`, `ArchimateModel.addDefaultFolders`, `ModelVersion`)*: the
root named "(new model)" with an id and version 5.0.0, the nine default folders (Strategy,
Business, Application, Technology & Physical, Motivation, Implementation & Migration, Other,
Relations, Views) and one view, "Default View"; ids are `id-` and a UUID's 32 hex digits.
`fixtures/new-model.archimate` is that model in Archi's form, which Archi re-saves unchanged.

### Milestones

**S1 — Images and specializations shown (M)**
- `profiles()`, `image()`, image keys on view objects; drawing on canvas, tree, inspector.
- A fixture `fixtures/specializations.archimate` (archive: element and relationship
  specializations, with and without images, at several image positions, plus an object image),
  written in Archi's form and saved by Archi's command line, which re-saves it unchanged.
- *Accepted when:* the fixture round-trips byte-identical; its views match Archi side by side in
  both themes; every unverified fact above that S1 relies on is checked.

**S2 — Assign and manage (M)**
- Commands, inspector row, specializations manager, specializations in the dock, picker and ⌘K,
  the «specialization» label, problems with repairs, `strata profiles`.
- *Accepted when:* each command, then undo, gives the original bytes; each changes only its own
  lines in `git diff`; a model edited this way opens in Archi (oracle run) with the same
  specializations; a problems fixture reports each planted case.

**S3 — Packs (M)**
- Pack format, `build-packs`, the five packs, selective import from a pack or a model, add on
  first use, defaults on create.
- *Accepted when:* importing a pack twice adds nothing the second time and stores each image once;
  an object created from a pack kind carries its defaults as plain properties, fill and label, and
  Archi shows them; every pack passes `strata check` and opens in Archi; you approve the mapping table and icons, and
  the icon licences are recorded in `presets/packs/README.md`.

**S4 — New model and starters (S)**
- New model, starter cards, the starters, opening `.architemplate` files.
- *Accepted when:* a new empty model has Archi's form line for line; every starter passes
  `strata check`, opens in Archi, and has no unused specialization from its pack unless intended;
  the demo script above runs end to end in the browser (Playwright) and on the desktop build.
- *(Status: done. The core makes the new model (`template::empty_model`, checked line for line
  against `fixtures/new-model.archimate`) and copies a starter or an Archi template with new ids
  (`template::renew_ids`, which edits only id and reference values, so the copy keeps the file's
  form byte for byte). New model lives in the library (section 9): the header's New model, ⌘K
  "New model" and the desktop's File › New Model open a dialog with Blank and the six starter
  cards (name, one line, thumbnail); the model is made in the folder the library shows, named
  after the model ("(new model)", "Web app on Azure", numbered when taken), and opens (on the
  desktop, in another window when this one shows a model). The Archisurance sample stays under
  Examples and is not a starter; Examples also lists the starters, opened as they are, unsaved. The starters are in `presets/starters`, built by
  `scripts/build-starters` (the test `crates/strata-core/tests/starters.rs`) from a source per
  starter: "Web app on Azure" rewrites `azure-aks.archimate` with 18 Azure pack kinds through
  strata's own commands; the others are written out (folders, elements with pack kinds,
  relationships checked against the rules, views with layout). Each passes `strata check` with
  nothing to report and holds only the specializations it uses. A thumbnail is the card's view as
  the library draws a cover (`Model::cover`, kept as `<id>.cover.json`, drawn by
  `Thumbnail.tsx`), and the build fails when a starter or its thumbnail is stale. An
  `.architemplate` imported into the library (Import…, a drop) adds the model Archi makes from it;
  opened with Open… or from the desktop's file associations, it is that model with no file yet,
  so the first save asks where. The oracle has Archi 5.5.0 re-save the new model, every starter
  and its copy unchanged, and make the same model as strata from a template, plain and nested.
  `web/e2e/starters.spec.ts` runs the demo script in the browser and checks the saved model's
  diff and `strata check`. Departures: a starter keeps its name (Archi's "(new) " prefix is for
  templates only); the E picker adds the AKS cluster under the pointer (it has no drag).)*

### Risks and questions

| Risk or question | Plan |
|---|---|
| Vendor icon licences forbid bundling | Checked before S3; fallback icons keep packs useful |
| Users disagree with the mapping (is App Service a Node or a Technology Service?) | One rule, written down above; packs are data, and users rename or replace their copies |
| Images grow files and slow large models | Images decoded lazily, once per model; the 500-node gate includes images |
| A plain-XML model gains its first image | Decided in S2 (decision 12 of 2026-12-04): an archive as in Archi, or plain XML and an `images` folder beside a `.git` folder; the user is told once |
| Pack updates change ids | Packs merge by name and type, never by id, so a newer pack does not duplicate |
| Archi's UI allows one specialization per concept | Show a list, edit the first; confirm in S1 |

## 8. Phase 3: collaboration

A team works on shared models in a hosted workspace: everyone sees the latest version, comments
on elements and views, resolves comments, and edits at the same time without losing work. Users
never meet Git or any of its words. The product speaks of models, versions, changes, comments and
conflicts. Collaboration is the paid product; the editor on local files stays free and MIT.

**Demo script:** sign in with Microsoft; create a workspace and invite a colleague; upload an
`.archimate` model; the colleague opens it in the browser, comments on an element and @mentions
you; you get a notification, open the comment from the desktop app, reply, and resolve it; both of
you edit the model at once and save, and strata merges the changes; you edit the same element's
name as the colleague and choose which to keep; the history lists every version with author and
time; you send a share link to someone without an account, who views and comments; download the
model and Archi opens it.

### Product shape

| | Free | Paid workspace |
|---|---|---|
| Editor on local `.archimate` files, desktop and browser | yes | yes |
| Hosted models, versions and history | | yes |
| Comments, mentions, notifications | | yes |
| Concurrent editing with merges | | yes |
| Share links | | yes |
| Members and roles | | yes |

- **Roles:** owner (billing, members), editor, commenter, viewer. Per workspace; per-model
  permissions come later if customers ask.
- **Desktop and web are both clients** of the same workspace (decision 6 of 2026-12-04). The
  desktop app signs in and opens hosted models as it opens local files; local files keep working
  without an account.
- **The file stays the source of truth.** A hosted model is an `.archimate` file and its versions;
  "Download" gives the file, which Archi opens. Comments, mentions and resolution state live on the
  server, never in the file.
- **Billing:** per seat, monthly or yearly, through Stripe subscriptions; a trial workspace.
  Commenters and viewers could be free seats so stakeholders join at no cost (to decide with
  pricing).

### Architecture

- **Hosting:** the web app (static Vite build with the wasm core) and its API on Vercel.
- **Backend services:** Supabase in an EU region:
  - Postgres for users, workspaces, members, models, versions, comments and notifications, with
    row-level security as a second line behind the API's checks;
  - Supabase Auth for sign-in with Microsoft (Entra ID) and Google, magic links as a fallback;
  - Storage for version files;
  - Realtime for new comments, presence ("Anna is viewing"), and "a newer version exists".

  One provider keeps the first version small. Vercel functions cannot hold WebSocket connections,
  so live features go through Supabase Realtime, not the API.
- **Versions are snapshots,** not Git commits: each save stores the file (compressed) and a
  `versions` row (model, number, parent, author, time, message, size). History, diff between two
  versions and restore come from strata-core comparing snapshots. Git is not used, visibly or
  underneath.
- **Saves use optimistic concurrency.** A client saves "version N+1 on top of N". If the head has
  moved, the client fetches the base and the head and merges in its own wasm core, then saves on
  top of the head. Merging on the client avoids server time and memory limits on large models, and
  reuses the core that already makes minimal edits.
- **Merging** is a three-way merge in strata-core over model entities (concepts, views, objects,
  connections, properties) keyed by id, not over text:
  - different entities or different attributes merge automatically;
  - the same attribute changed both ways is a conflict, shown as "Anna and you both changed the
    name of Order service: keep which?";
  - a deletion against an edit is a conflict;
  - the merged result is checked (`validate.rs`); a merge that would create a dangling reference
    is a conflict.
- **The server does not trust clients:** it checks membership and role on every request, file
  size and that an upload parses as an `.archimate` model, using the core compiled for the server
  (Rust on Vercel functions, or a small worker if limits get in the way).
- **Comments** anchor to a model id plus one of: a concept id, a diagram object or connection id,
  or a view id with a point. Stable ids keep anchors valid across edits; a comment whose target is
  deleted stays in the thread list, marked "on a deleted element". Threads have replies, mentions,
  resolve and reopen.
- **Desktop sign-in:** the system browser with OAuth PKCE and a deep link back into the Tauri app;
  the same API as the web app.
- **Portability:** the API is plain HTTP handlers over Postgres and object storage, not tied to
  Vercel-only features, so a customer-hosted or another-cloud deployment stays possible later.
- **Code:** the editor stays MIT in this repository. The server and the paid features live in a
  private repository (decision 10 of 2026-12-04); the clients talk to it only through its HTTP API,
  so this repository never depends on private code.

### Milestones

**C1 — Accounts and workspaces (M)**
- Sign-in (Microsoft, Google, magic link) on web and desktop; workspaces, invitations, roles;
  Stripe subscription and trial; account deletion and data export.
- *Accepted when:* a user signs in on both clients and sees the same workspaces; a viewer cannot
  edit through the API (tested against the API, not only the UI); deleting an account removes its
  data.

**C2 — Hosted models and versions (M)**
- Upload, open, save, history, diff between versions, restore, download; offline edits of a hosted
  model saved when back online.
- *Accepted when:* an uploaded model downloads byte-identical; every save makes a version; restore
  makes a new version, never rewrites history; a 20 MB model opens and saves within the existing
  performance gates plus network time.

**C3 — Comments (M)**
- Threads on concepts, objects, connections and views; replies, mentions, resolve, reopen;
  in-app and email notifications; a comments panel with filters (open, mine, mentioning me).
- *Accepted when:* comments appear for other members without reload; anchors survive moves,
  renames and re-parenting; a resolved thread can be reopened; comments never appear in the
  downloaded file.

**C4 — Concurrent editing (L)**
- Optimistic saves, three-way merge in strata-core, the conflict chooser, presence.
- *Accepted when:* randomised tests merge concurrent command sequences and check that the result
  equals applying both when they do not conflict, and that every conflict is reported; merged
  files pass `strata check` and open in Archi; two browsers editing one model in Playwright merge
  without losing either change.

**C5 — Share links (S)**
- Read-only links to a model or one view, optional expiry, optional commenting by signed-in guests,
  revocable.
- *Accepted when:* a revoked link stops working at once; a link to one view reveals nothing else
  of the model through the API.

Live co-editing (every keystroke shared, with cursors) comes after C5 if customers ask;
asynchronous saves with merges cover most architecture work.

### Risks and questions

| Risk or question | Plan |
|---|---|
| A wrong merge loses work | Merges work on entities by id; randomised merge tests in C4; every version kept, so restore always works |
| Enterprise customers require EU hosting, single sign-on or self-hosting | EU region from the start; SAML/OIDC single sign-on when a customer asks; portable API |
| Security of hosted customer models | Role checks on every request, row-level security underneath, a review before C1 ships; no model content in logs |
| Vercel or Supabase limits on large models | Merge on the client; measure upload and open on the 20 MB model in C2 |
| Pricing and free seats | Research later; decide before C1 ships |
| Archi users in the team | They download the file and upload a new version; strata merges it like any other save |

## 9. The library

The start screen offers Open and the sample, and nothing to keep many models in order. The library
replaces it: every model in one place, by folder, with what an architect checks before opening
one (what it covers, its state, who owns it, when it changed), and search across all of them. It
follows umlaut's library page (`LibraryPage.tsx`, `library.ts`, `library.rs`); the unit is a
model, not a diagram, because one `.archimate` file holds a whole model and its views.

**Demo script:** the desktop app opens on the library in `~/Documents/strata`; import two models
from Finder by dropping them; make a folder "Payments" and drag a model into it; star it; switch
to the list; open a model from its card, which opens in its own window; edit and save it; back in
the library its card shows the new time; rename it and move it to the Trash. The same in the
browser, where the library lives in the browser and saving a library model writes it back there.

### What architects need (research, 2026-12-04)

- Models are organised by domain and portfolio first (capabilities, applications, technology,
  transformation), not by the org chart, which reorganisations break. Folders do this.
- Each model carries a few facts: owner, lifecycle status, and whether it is the current or a
  target state. Lifecycle changes ask "what does this affect?" across models.
- Elements are reused across models, so "where is CRM used?" is asked of the whole library,
  not of one model.
- Approved patterns and reference models are kept apart from project work (TOGAF's reference
  library and landscape).
- Models go stale: recency, ownership and problems must show without opening the model.

Sources: [TOGAF Architecture Repository](https://pubs.opengroup.org/architecture/togaf91-doc/m/chap41.html),
[TOGAF Architecture Partitioning](https://pubs.opengroup.org/architecture/togaf91-doc/arch/chap40.html),
[structuring a 500-application landscape](https://niluswebsite.pages.dev/blog/how_we_structured_archimate_models_for_a_500-application_enterprise_landscape/),
[Bizzdesign on model repositories](https://bizzdesign.com/blog/archimate-modeling-in-practice-using-a-model-repository),
[Sparx EA packages](https://sparxsystems.com/enterprise_architect_user_guide/16.0/packagetasks.htm).
The design mock: <https://claude.ai/artifact/1Wgm6RhuLCnVBfYM9W8vku>.

### Where the library lives

- **Desktop:** one folder on disk, `~/Documents/strata` by default, changed with "Change…"
  (decision 15). Its subfolders are the library's folders and its `.archimate` files the models,
  so the library stays plain files that Git, a sync folder or Archi read as they are. Hidden
  entries, symbolic links and an `images` folder beside a model (decision 12) are not listed.
  Which folder it is and which models are starred is kept in `library.json` in the app's config
  folder. Files outside the library still open with Open…, a drop on the window or recents.
- **Browser:** IndexedDB, as umlaut's `browserLibrary.ts`: folders and models (their bytes),
  private to the browser. Saving a library model writes it back there; Download gives the file.
  A model opened with Open… outside the library, or an example, is added to the library on its
  first save; Save as downloads a copy and leaves the model where it was.
- **Phase 3:** a hosted workspace is another place in the sidebar, with the same page.

Every path is relative to the library and checked (`library.rs`, as umlaut's), so the web app
cannot reach outside it. A model open in a window cannot be renamed, moved or trashed from the
library ("Close it first"); Rust knows which files windows show (`windows.rs`).

### Design

- **Sidebar:** Home, All models, Starred, the folder tree (drop targets for moves, "+" for a new
  folder), Examples (the Archisurance sample and the starters, each opened as an unsaved copy), and at the foot the
  library's location ("Change…" on the desktop, "Saved in this browser") and the theme switch.
- **Header:** the scope's title or folder breadcrumbs, a count, Import…, New folder and New model
  (S4: Blank or a starter, made in the shown folder).
- **Bar:** search ("/" or ⌘F), sort (last edited, name, date created), grid or list.
- **Home:** "Pick up where you left off" (recent models, newest first: the recents list on the
  desktop, library models by last edit in the browser), the folders, then recently edited models.
- **Card:** a thumbnail of the model's cover view, the model's name (from the file, the file name
  when it has none), the counts of views and elements, when it was edited, its folder outside a
  folder scope, a star, and a ⋯ menu. A card whose file does not open says why, as the start
  screen's error panel does, and still offers Rename and Move to Trash.
- **List:** name with a small thumbnail, views, elements, edited, folder.
- **Detail panel** (selecting a card; opening is a double click, ↵ or Open): a larger thumbnail,
  the model's purpose, file path and format (plain XML or archive), the counts of elements by
  layer, and its views, each opening the model at that view.
- **Menu:** Open, Star, Rename…, Move to…, Duplicate, Reveal in Finder (desktop), Download
  (browser), Move to Trash (desktop; deleting for good asks first in the browser).
- **Import:** files dropped on the page, or Import…, are copied into the shown folder; a single
  one then opens. Only `.archimate` files are taken, and `.architemplate` files, which add the
model Archi makes from them (S4); a name in use gets " 2".
- **Thumbnails:** the cover view is the first view of the Views folder in tree order (decision
  17), drawn as boxes in their layer tint and lines, no text, in both themes. A model with no
  view shows its layer counts instead.
- **Summaries:** what a card shows comes from a core query, `overview` (name, purpose, counts,
  elements by layer, views, the cover's boxes and lines), run in a Web Worker so a large model
  does not stall the page, visible cards first, and cached in IndexedDB by path, size and
  modification time (decision 16). The desktop reads files by path for it; nothing is parsed
  twice while a file is unchanged.

### Model metadata (L2)

Status, owner and tags are model properties in the file (decision 14): `Status` (Draft, In
review, Approved, Retired), `Owner` and `Tags` (comma-separated). Archi shows and keeps them, Git
diffs them, and they travel with the file. They are edited in the detail panel and in the model's
properties in the inspector, through the core's property commands, so the save is the usual
minimal edit. A value the library does not know (a status in another language) is shown as it is
and not offered as a filter.

### Search across the library (L2)

One box finds models (name, purpose, tags), views and elements across every model. An element hit
lists the models it appears in, by name and type ("Customer Relationship Management · Application
Component · in 4 models"); a view hit opens the model at that view. Names come from the same
cached `overview`, extended with element and view names and types, so search never opens files.

### Milestones

**L1 — The library (M)**
- Desktop library folder (`desktop/src-tauri/src/library.rs`) and browser library
  (`web/src/browserLibrary.ts`); the library page in place of the start screen; folders, cards
  with thumbnails, list, sort, search by name, star, rename, move (drag and Move to…), duplicate,
  import, Trash, reveal, download; the detail panel; `overview` in the core and its worker cache.
- *Accepted when:* the library lists only models and folders and never reaches outside its folder
  (Rust tests for paths, names, stars following renames, as umlaut's); a library model saved in
  the browser reopens with the edit; a 20 MB model's card fills in without blocking the page;
  thumbnails are checked in both themes; the demo script above runs in Playwright (browser) and
  by hand on the desktop build.
- *(Status: done in the browser and the desktop code. `web/e2e/library.spec.ts` runs the demo
  script in the browser; `library.rs` has the Rust tests for paths, names and stars following
  renames; `docs/library-*.png` show the page in both themes. The opt-in gate in
  `web/e2e/perf.spec.ts` imports the synthetic 20 MB model and checks that no frame takes
  100 ms or more while its card fills in (about 0.8 s, frames at 17 ms). Not yet done: the demo
  script by hand on the desktop build. Follow-ups: resolve library paths in Rust (Windows
  separators), keep a model's cached overview across a rename, compute overviews natively and
  copy files in Rust on the desktop, prune the overview cache.)*

**L2 — Metadata and search (M)**
- Status, owner and tags; status filter and list columns; search across models, views and
  elements. (New model in the library came with S4.)
- *Accepted when:* editing status changes one `property` element in `git diff`; Archi opens the
  file and shows the properties; search over 50 models answers within 50 ms from the cache.
- *(Status: done. `library.spec.ts` checks the one-line diff, and times search over 50 models
  reloaded from the cache, keystroke to frame: 18 ms median. The oracle has Archi re-save a model
  whose status, owner and tags were set, changed and removed, unchanged. Still to check by hand:
  the properties in Archi's Properties view.)*

### Risks and questions

| Risk or question | Plan |
|---|---|
| A large library is slow to summarise the first time | Worker, visible cards first, cache by size and time; cards show the file name until ready |
| Another program changes the folder | Reload on window focus and after each library action, as umlaut does |
| A model is open while the library renames or trashes it | Refused with "Close it first" |
| Property names clash with a team's own (`Status` already used) | Shown as they are; a team setting for the keys comes later if asked |
| Browser storage is cleared by the user or the browser | Said in the sidebar ("Saved in this browser"); Download on every model |

## 10. The relationship matrix

Archi shows relationships only on views and in the Analysis tab of one concept at a time. "Which
applications support which processes?" means opening view after view. A matrix answers it on one
screen: rows of elements, columns of elements, and in each cell the relationships between the two.
Sparx EA (Relationship Matrix) and Bizzdesign (cross-reference tables) offer this, and architects
use it for coverage and gap checks: an empty row is an application that supports nothing, an empty
column is a process that nothing supports. Archi has no matrix; this is the differentiator in
section 6.

**Demo script:** on Archisurance, open a new matrix from ⌘K; rows are Application Components,
columns Application Services; the cells show each relationship's glyph (CRM System realizes
CIS); "Hide empty" leaves only what is connected; selecting a cell shows its relationships in
the inspector; clicking an empty cell offers the relationship types the rules allow from row to
column, and choosing Realization adds the relationship to the model; undo removes it; Delete on
a filled cell deletes its relationships from the model, after asking;
the saved file differs by the added relationship's lines only.

### Design

- **A matrix is a tab** in the workspace beside the views, with a grid icon. ⌘K "New
  relationship matrix" opens one, Application Components × Application Services to start. A
  model can have several matrix tabs open.
- **Saved in the model, by name** (X3, decision 20). Archi has no matrix, but it keeps any
  property: each matrix is one property of the model, key `strata:matrix`, whose value is its
  id, name and settings (rows, columns, relationship types, direction, hide empty) as JSON. It
  travels with the file and Git, Archi re-saves it unchanged and shows it in Properties, and a
  change is one line in `git diff`. The sidebar has a third list, Matrices (⌘⇧X), beside Views
  and Model: by name, click or ↵ to open, F2 or a double-click to rename, ⌫ to delete, and a menu
  with Rename, Duplicate and Delete; the tab's menu has them too. New relationship matrix saves
  one at once, named after its axes, and puts its name in edit there. Changing a setting is one
  undo step, as any edit.
- **Axes:** each axis is a set of element types and, optionally, one folder (its subfolders
  included). The axis bar shows them as chips, each with a picker grouped by layer. Rows and
  columns swap with one button. Elements sort by name; rows and columns are virtualized, so a
  model with 24,000 elements scrolls without stalling.
- **Relationship types:** all by default; a chip set narrows them. **Direction:** row to column
  (the default), column to row, or both, shown with an arrow in the corner.
- **Cells:** the relationship's glyph (`RelationshipGlyph`), pointing from row to column or
  mirrored when it runs from column to row; with several, the first one's glyph and their
  count. A hover lists them by type and name. Rows and columns with no relationship are
  dimmed, or hidden with "Hide empty".
- **Selection:** a cell, row header or column header is selected with the mouse or the arrow
  keys. A cell's relationships show in the inspector (one, or the multi-selection view); a header
  shows its element. ↵ on a header goes to the element in the tree. A cell with several
  relationships lists them in the inspector, each one a link to it.
- **Editing:** ↵ or a click on an empty cell opens the connect popover's type list, limited to
  the types the rules allow from the row's element to the column's (`relationshipsBetween`). The
  new relationship goes into the Relations folder and on no view, through a new core command,
  `CreateRelationship { source, target, relationshipType }`. Delete on a cell deletes its
  relationships from the model with `DeleteFromModel`, after asking, with the views that show
  them listed. Every edit is one undo step.
- **Performance:** a core query, `matrix(rows, columns, types, direction)`, returns the axis
  elements and the filled cells only (sparse), computed in the core from its relationship index,
  so the web app never walks the model.

Derived relationships in cells come with Phase 5. CSV and XLSX export of a matrix come with
Phase 4.

### Milestones

**X1 — Read the matrix (M)**
- `matrix()` in the core and wasm; the matrix tab, axis and type pickers, direction, hide empty,
  virtualized grid, selection and inspector, settings kept per model.
- *Accepted when:* Rust tests check cells and direction on a fixture; on the 20 MB synthetic
  model a matrix of all elements × all elements opens within 200 ms and scrolls without frames
  over 50 ms; the read part of the demo script runs in Playwright; screenshots in both themes.
- *(Status: done. `Model::matrix` (`crates/strata-core/src/matrix.rs`) returns the axes by name
  and the filled cells only, with Rust tests on Archisurance for cells, direction, swapped axes,
  types, folders and a relationship to itself. The tab is `MatrixPane.tsx`: pickers in
  popovers, a grid that renders only the rows and columns in view under sticky headers, arrow
  keys, and the inspector following the selection; open matrices are kept in localStorage by
  the model's id (`matrix.ts`). `web/e2e/matrix.spec.ts` runs the read part of the demo script;
  the opt-in gate in `perf.spec.ts` opens 24,000 × 24,000 on the synthetic model in 59 ms and
  scrolls it with frames at 17 ms; `docs/matrix-*.png` show it in both themes. Departures: no
  model tree entry (matrices are not in the file, so the tree has nowhere to list them), and
  no specialization image in cells.)*

**X2 — Edit in the matrix (S)**
- `CreateRelationship`; the type list on empty cells; delete with the views warning; undo.
- *Accepted when:* creating then undoing gives the original bytes; a created relationship changes
  only its own lines in `git diff`; the oracle has Archi re-save a model with matrix-made
  relationships unchanged; the whole demo script runs in Playwright.
- *(Status: done. `CreateRelationship` (`commands/create.rs`) adds the relationship at the end of
  the Relations folder with the rules' checks and refusals of `Connect`, and no connection;
  Rust tests check its one added line, undo and redo, and refusals, and the oracle has Archi
  re-save two matrix-made relationships unchanged. A click or ↵ on an empty cell opens the
  connect popover (`ConnectPopover`) for the row's and the column's elements, from the column's
  when the matrix reads column to row, with R for the other way; Delete or ⌫ on a filled cell
  runs Delete from model, whose dialog lists the views that show its relationships.
  `web/e2e/matrix.spec.ts` runs the whole demo script. Departure: the delete dialog asks every
  time, as Delete from model does elsewhere, not only when a view shows the relationship.)*

**X3 — Saved and named matrices (S)**
- Matrices saved in the model as properties, the sidebar's Matrices list, rename, duplicate and
  delete; the tab is titled by the matrix's name. Replaces keeping open matrices in localStorage.
- *Accepted when:* a new matrix adds one `property` line to the file and a change of settings or
  name changes only that line; delete closes the tab and undo brings it back; a saved file opens
  with its matrices listed and as they were.
- *(Status: done. `matrix.ts` reads and writes the properties (`savedMatrices`, `matrixValue`);
  `MatrixList.tsx` is the list; `matrix.spec.ts` runs the whole flow, with the one-line diffs and
  the file opened again. Matrices left open in localStorage by X1 are not carried over: they were
  never in the file.)*

### Risks and questions

| Risk or question | Plan |
|---|---|
| A large axis (thousands of elements) is unreadable even when fast | Folder filter and "Hide empty"; a search box on each axis |
| A relationship on no view surprises Archi users | It is ordinary in Archi's model tree; the inspector's Analysis lists it, and the tree shows it in Relations |
| A matrix's property shows in the model's Properties, in Archi and the inspector | Its key names it as strata's (`strata:matrix`). JSON broken by a hand edit is left as it is, and that matrix drops out of the list |

## 11. Phase 4: data exchange

Archi users move models in and out of Archi in five ways: pictures of views for documents and
slides, CSV for spreadsheets and scripts, the Open Group Exchange Format for other tools, an
HTML report for readers who do not model, and models older than Archi 4 or drawn on Sketch and
Canvas views. strata has none of these yet. A user who depends on any one of them keeps Archi
installed, so each one is a reason not to switch. This phase reaches parity with Archi on all
five, adds XLSX (Archi's Excel export is a paid plugin; see section 6), and keeps strata's rule:
the `.archimate` file is the source of truth, and an import changes it only by minimal edits.

The Archi facts below were read in `archimatetool/archi` master (2026-12-05) *(verified)*, with
the source file named; facts not read in the source are marked *(unverified)*.

**Demo script:** on Archisurance, export the Business Process view as SVG and PNG at 200 %, and
the PNG matches Archi's export side by side; export the model as CSV, change a name and add an
element in a spreadsheet, and import the CSV back: one undo step, and the file differs by those
two changes only; import a CSV with an invalid relationship and get a report of every problem
before anything changes; export the model to the Exchange Format, which validates against the
Open Group's XSD, and import it back into a new model that Archi's own import matches byte for
byte; write the HTML report and open it from the disk; open a model with a Sketch view and a
Canvas view, and both draw as in Archi and can be edited; open an Archi 3 model and save it as
a 5.0.0 model that Archi re-saves unchanged.

### What Archi does

- **Image export** (`editor/diagram/actions/ExportAsImageAction.java`, `ImageExportProvider.java`,
  `com.archimatetool.export.svg`): the active view only. PNG, BMP and JPEG with one option,
  scale 25–400 %, and a fixed 10 px margin, no transparent background. SVG and PDF (Batik and
  FOP) with "Set viewBox bounds", "Render text as shapes" (on by default), "Embed fonts" (off)
  and a text-clipping workaround.
- **CSV** (`com.archimatetool.csv`): three files, `<prefix>elements.csv`, `relations.csv` and
  `properties.csv`, always all three. Headers `"ID","Type","Name","Documentation","Specialization"`,
  `"ID","Type","Name","Documentation","Source","Target","Specialization"` and `"ID","Key","Value"`;
  the model itself is the first row of `elements.csv` (type `ArchimateModel`). Types are class
  names (`BusinessActor`, `AssignmentRelationship`). Influence strength, access type, directed
  and junction type travel as pseudo-properties (`Influence_Strength`, `Access_Type`,
  `Directed`, `Junction_Type`). Every field quoted, CRLF, no trailing newline, rows sorted by
  type then name. Options: comma, semicolon or tab; UTF-8, UTF-8 with BOM or the platform
  encoding; strip newlines; "Excel compatible" (leading zeros and formula characters escaped).
  Import reads UTF-8, guesses the delimiter, matches by id (a known id updates name,
  documentation and specialization, an unknown one creates), refuses an invalid relationship
  ("Invalid relationship"), and merges the result into the open model as one undoable
  "Import Model" through `com.archimatetool.modelimporter`. It stops at the first error.
- **Open Exchange Format** (`org.opengroup.archimate.xmlexchange`): namespace
  `http://www.opengroup.org/xsd/archimate/3.0/`, schema 3.1, bundled XSDs. Export writes
  elements, relationships, property definitions (`propid-N`), organizations (optional),
  Dublin Core metadata, one language, ArchiMate views with nodes, connections, absolute bounds
  and bendpoints, colours and fonts; notes become labels, groups containers. It drops sketch and
  canvas views, images, gradients, text alignment, specialization images (the specialization
  name travels as a property) and three viewpoints with no mapping. Ids starting with a digit
  get `id-`. Import always validates against the XSD, always makes a new model, keeps ids, and
  does not check relationship rules (`XMLModelImporter.java`).
- **HTML report** (`com.archimatetool.reports`): a folder: `index.html` with the model tree, an
  element page and a view page per concept and view, view PNGs with clickable image maps, tabs
  for documentation, properties and analysis, a tree filter, and an SQL query tab (alasql). It
  uses StringTemplate, jQuery and Bootstrap 3, all bundled, so it opens from the disk
  *(unverified: no remote dependency was found)*. The Jasper report (HTML, PDF, DOCX, PPTX,
  RTF, ODT) is out of scope.
- **Sketch views** (`archimate:SketchModel`): Actor, Sticky (8 colours, holds children), Group
  and four line kinds (`type` bitmask on `sourceConnection`); a background (none, brown paper,
  cork). **Canvas views** (namespace `canvas`, `com.archimatetool.canvas/model/canvas.ecore`):
  Block, Sticky (with notes), Image and connections, objects that can be locked, a hint title and
  content, and canvas templates (`.archicanvas`).
- **Older models** (`editor/model/compatibility/`, `model/util/ConverterExtendedMetadata.java`):
  Archi writes `version="5.0.0"`. At parse time it renames ArchiMate 2 types (`UsedByRelationship`
  to Serving, `Network` to Communication Network, `AndJunction` to Junction and others); then
  handlers run by version: default sizes (< 3.0.0), ArchiMate 2 to 3 folders (< 4.0.0), group text
  alignment (< 4.4.0), outline opacity (4.0.1 and 4.4.0), and the swapped default and alternate
  figures of 13 element types (< 5.0.0, `Archimate32Handler`).

### Design

- **Exchange lives in the core.** Every format is read and written by `strata-core`, so the
  browser, the desktop app and the CLI share one implementation, and Rust tests and the Archi
  oracle check it. The web app only picks files and shows reports. Image export is the
  exception: it draws with the web app's notation (below).
- **Imports are edits, and every import reports before it changes anything.** An import into
  the open model (CSV, XLSX, another `.archimate` model) is planned in full first: the core
  returns what it would add, update and refuse, every problem at once, not the first. The user
  reviews the report and applies it, or cancels; applied, it is one undo step of ordinary
  commands, so the file changes only where the import changed something, and nothing else is
  reformatted. This is the "validation report that must be acknowledged" of section 6. An
  invalid relationship is refused as Archi refuses it.
- **An import that makes a new model writes it in Archi's form.** The Exchange Format import
  builds a new `.archimate` the way `template::empty_model` builds a new model, element by
  element in Archi's order and formatting, so the oracle can compare it with Archi's own import
  byte for byte.
- **Exports match Archi's bytes where Archi has a format.** CSV and the Exchange Format follow
  Archi's writers exactly (quoting, order, line endings, ids), so a script or a diff that works
  on Archi's output works on strata's. The oracle runs Archi's CLI exports (`csv.export`,
  `xmlexchange.export`) on the same models and compares.
- **Where it is in the app:** ⌘K and the desktop's File menu get Export… and Import…. How
  export and import look and behave is designed in E0 before any of it is built; the proposal
  to start E0 from is below. Every format offers Archi's options with Archi's defaults. The browser
  downloads a file (a ZIP when there are several, written by `archive.rs`); the desktop asks
  where to save. The CLI gets `strata export <file> --format csv|xlsx|oef|html|svg|png` and
  `strata import`, for scripts and CI.
- **Export and import UI (proposal for E0):**
  - **A modal dialog with a live preview, not a side panel.** Export is a task done once and
    left: it needs the full window for a preview at the chosen size, and it must not take the
    inspector's place or stay open while the user edits. One dialog, Export, for every format:
    the format on the left (Image: SVG, PNG, PDF; Data: CSV, XLSX, Open Exchange Format;
    Report: HTML), that format's settings in the middle, and on the right a preview (the
    image at its scale, the first rows of each CSV file, the report's first page) with the
    output's size and file names. Nothing is written until Export.
  - **What it exports** heads the dialog: the active view, the selection, every view (images, as
    a ZIP or a folder), or the whole model (data and report). The dialog opens on what fits the
    focus: a view tab offers the view, the library or the tree offers the model.
  - **Settings are remembered** per model and per format, and ⌘K "Export again" (⇧⌘E) repeats
    the last export with no dialog, for the edit-export-paste loop of documents and slides.
    Copy as image (⇧⌘C) puts a PNG on the clipboard with the last image settings.
  - **Import is a second dialog** in two steps: pick the file or files (or drop them on the
    window), then the report: counts of what is added, updated and refused, the rows grouped by
    problem, each one linked to its line in the file and to the concept it touches. Import is
    disabled while any problem is unresolved, unless the format allows keeping it (Exchange).
  - **Keyboard and states:** every setting reachable by keyboard; the preview updates as
    settings change without blocking typing; long exports show progress in the dialog and can
    be cancelled; an error says which object or row failed.
- **Image export (SVG, PNG, PDF):** a view is drawn to a standalone SVG by the same shapes,
  glyphs and colours as the canvas (`figures.tsx`, `shapes.tsx`, `archimateIcons.tsx`), with
  labels laid out into `<text>` lines by measuring with the canvas's font, since the canvas's
  HTML labels cannot go into an SVG file. Options: scale, margin (Archi's 10 px), transparent
  or white background, the selection only or the whole view, and Paper colours or the theme's.
  PNG draws that SVG into an `OffscreenCanvas`. PDF: the SVG converted to vector PDF; the
  library is chosen in E4 (see the risks). Text stays text (searchable, smaller), unlike Archi's
  default of text as shapes. Copy as image (PNG and SVG on the clipboard) comes free.
- **CSV and XLSX:** CSV is Archi's three files and options exactly. XLSX holds the same three
  tables as three sheets of one workbook, written and read by the core (a ZIP of SpreadsheetML,
  no new dependency), with Excel's own types instead of Archi's "Excel compatible" escaping.
  Import takes Archi's CSV files (any one of the three picks the others by prefix) or the
  workbook. The relationship matrix exports its grid as CSV and XLSX (section 10).
- **Open Exchange Format:** export with Archi's options (organizations, language, Dublin Core
  metadata, validation); import into a new model. strata does not ship an XSD validator; the
  core checks what the importer relies on and reports it, and Rust tests validate the exports
  against the bundled XSDs with `xmllint` *(test-time only; the XSDs are the Open Group's and
  their licence must be checked before they are committed)*. Unlike Archi, the import reports
  relationships the rules forbid; they are kept, flagged in Problems, because refusing them
  would lose another tool's model.
- **HTML report:** one self-contained `index.html` (data, SVG views and a small script inlined),
  rather than Archi's folder of pages: it can be mailed, opened from the disk or put on any web
  server, and it needs no library. Content follows Archi's: the model tree, a page per concept
  and view with documentation (Markdown rendered, as Archi does), properties and relationships,
  views drawn as SVG where every element and view reference is a link, and a search over names.
  Archi's SQL query tab is left out. The views come from the image exporter, so the report is
  built in the web app (and the desktop), not in the CLI, until the drawing moves out of React.
- **Sketch and Canvas views:** drawn and edited like ArchiMate views, with their own docks:
  Sketch's Actor, Sticky in Archi's 8 colours, Group and the four line kinds, and its
  background; Canvas's Block, Sticky with notes, Image, lines, locking and the hint. New sketch
  and canvas views from the tree and ⌘K. Canvas templates are not ported. Today strata lists
  these views as not supported and keeps them byte for byte; that stays true for everything
  this does not edit.
- **Older models:** strata opens 4.0.0 and later today and refuses older files. Two parts:
  - **4.x files (4.0.0 to 4.9):** drawn as Archi draws them after its handlers (the swapped
    figures before 5.0.0, group text alignment before 4.4.0, outline opacity in 4.0.1 and 4.4.0)
    *(to check: strata draws 4.x figures as 5.0.0 ones today)*. The file is not rewritten on
    open; an edit that depends on the version (setting a figure) writes the value the file's
    version means.
  - **ArchiMate 2 files (before 4.0.0):** opened through a conversion, a port of Archi's
    renames and handlers done as core commands, so the converted model differs from the file
    only where Archi's conversion changes it. It opens as a new, unsaved model ("Converted from
    Archi 3"), never written over the original; the oracle compares it with Archi's conversion.

### Milestones

**E0 — Design export and import (S)**
- The interaction and visual design of the Export and Import dialogs before any format is
  built: the panel-or-dialog decision, the layout of format, settings and preview, what each
  format's settings are (Archi's options, which ones strata adds or drops, and their defaults),
  remembered settings and "Export again", the import report, and the empty, progress, error
  and cancelled states, for both the browser and the desktop.
- Delivered as an interactive mockup (HTML, in strata's design tokens, both themes) with every
  format's settings and the import report on Archisurance's real data, plus the settings table
  per format written into this section.
- *Accepted when:* you approve the mockup and the settings table; the decisions are recorded
  here; E1 to E4 refer to it instead of designing their own dialogs.
- *(Status: done, approved 2026-12-05. The mockup is `docs/design/export-import.html` (open it in
  a browser; it draws Archisurance's Business Process View and real CSV, workbook and Exchange
  output). It settles the proposal above: one modal Export dialog (scope at the top, formats
  left, settings middle, live preview right, destination and ⇧⌘E in the footer, progress,
  error and done states) and a two-step Import dialog whose report resolves each problem in
  place (the suggested fix or skip the row) or by Check again after fixing the files; Import
  stays disabled until no problem is left. The settings per format:*

  | Format | Setting | Archi | strata | |
  |---|---|---|---|---|
  | PNG | Scale | 100 %, 25–400 | 200 %, 25–400 | changed: sharp on high-density screens and slides |
  | PNG | Margin | 10 px, fixed | 10 px, 0–60 | added |
  | PNG, SVG | Background | White | White or transparent | added |
  | Image | Colours | The model's | The model's (Paper) or the app's theme | added |
  | Image | What | The open view | The view, the selection, or every view as a ZIP | added |
  | SVG, PDF | Text | As shapes | As text (shapes offered) | changed: selectable, searchable, smaller |
  | SVG, PDF | Embed fonts | Off | Off | same |
  | SVG | viewBox fields | Editable | Automatic | dropped: the margin covers it |
  | SVG, PDF | Text clipping workaround | Off | None | dropped: a Batik bug |
  | PDF | Page | Fit to the view | Fit, A4 or Letter landscape | added |
  | CSV | Delimiter, encoding, prefix, strip newlines, Excel compatible | Comma, UTF-8, none, off, off | The same | same |
  | XLSX | Workbook | Paid plugin | Three sheets with Archi's CSV columns | added |
  | Exchange | Organizations, language, validate, copy schemas, Dublin Core | On, system, on, off, 15 fields | The same; title and description prefilled | same |
  | HTML | Form | A folder of pages | One self-contained file | changed |
  | HTML | Views | PNG with image maps | SVG, every element a link | changed |
  | HTML | Theme | Light | Follows the reader | added |
  | HTML | `hide_from_export` | Honoured | Honoured | same |
  | HTML | SQL query tab | Yes | No | dropped |

**E1 — Image export (M)**
- The Export dialog from E0, with the image formats; the standalone SVG drawing of a view; SVG
  and PNG export with scale, margin, background and selection; copy as image; export again; ⌘K and the desktop menu; `strata export --format svg|png` waits for
  the drawing to leave React and is not part of E1.
- *Accepted when:* every view of Archisurance and the notation sheet export to SVG and PNG; the
  PNGs match Archi's exports side by side in both Paper and theme colours (a screenshot test per
  figure kind); an exported SVG opens in a browser, Inkscape and PowerPoint with its text as text;
  the 20 MB synthetic model's largest view exports in under 2 s.
- *(Status: done in the browser and the desktop code. The Export dialog (`ExportDialog.tsx`)
  offers PNG and SVG for this view, the selection or every view as a ZIP (the core's ZIP
  writer), and remembers its settings per model and per format; "Export again" (⇧⌘E) and "Copy
  as image" (⇧⌘C) are in ⌘K and the desktop's File menu has Export…. A view is drawn offscreen
  by the canvas's own components and its DOM read back as a standalone SVG with computed styles
  (`imageExport.tsx`, `domToSvg.ts`), so the notation has one source; labels are `<text>`
  lines. Text as shapes waits for PDF (it needs a font parser) and is shown disabled.
  `export.spec.ts` checks the dialog, settings, both scopes and the ZIP; `export-figures.spec.ts`
  compares every figure kind's PNG with the canvas at 100 % in Paper and theme colours (the
  comparison is with strata's canvas, which matches Archi's figures, not with Archi's own
  exports); the 20 MB model's largest view exports in 0.1 s (`perf.spec.ts`, opt-in). Opening
  the SVG in Inkscape and PowerPoint is not tested automatically.)*

**E2 — CSV and XLSX (M)**
- Export with Archi's options; import into the open model with the report and one undo step;
  XLSX both ways; the matrix's grid as CSV and XLSX; `strata export|import --format csv|xlsx`.
- *Accepted when:* strata's CSV export of Archisurance and of the fixtures equals Archi's
  `csv.export` byte for byte for every option; Archi's CSV test files (`tests/com.archimatetool.
  csv.tests/testdata`) import as Archi imports them; an import then undo gives the original bytes;
  an import changes only the lines of what it changed in `git diff`; a CSV with an invalid
  relationship, an unknown type and a missing id reports all three and changes nothing; Archi
  re-saves an imported model unchanged (oracle).

**E3 — Open Exchange Format (M)**
- Export with organizations, language, metadata and validation; import into a new model, with
  the report; `strata export|import --format oef`.
- *Accepted when:* strata's export of Archisurance equals Archi's `xmlexchange.export` byte for
  byte and validates against the XSD; Archi's exchange test files import into the same model
  Archi's import makes, byte for byte (oracle); export then import keeps every concept, property,
  folder and view Archi's round trip keeps.

**E4 — PDF and the HTML report (M)**
- PDF export of a view; the single-file HTML report from ⌘K and the desktop menu.
- *Accepted when:* a view's PDF has selectable text and matches its SVG; the report of
  Archisurance opens from the disk with no network, every element and view has its page, every
  view's elements link to their pages, and search finds by name (Playwright on the written
  file); the 20 MB model's report is written in under 10 s and opens in under 3 s.

**E5 — Sketch and Canvas views (M)**
- Drawing every sketch and canvas object and line; the two docks; editing (move, resize, text,
  colours, lines, lock, hint); new sketch and canvas views.
- *Accepted when:* a fixture with every sketch and canvas object, written by Archi, draws as in
  Archi side by side in both themes; each new command, then undo, gives the original bytes;
  Archi re-saves a model edited this way unchanged (oracle); the notation sheet shows them.

**E6 — Older models (S)**
- 4.x drawn as Archi draws it; the ArchiMate 2 conversion as a new, unsaved model.
- *Accepted when:* Archi's `compatibility_test1-3` and older fixtures open; each converted model
  equals what Archi saves after opening the same file (oracle), and a 4.x model draws its swapped
  figures as Archi does (screenshot against Archi).

**E7 — Import an Archi model (S, optional)**
- Archi's "Import model" (`com.archimatetool.modelimporter`): another `.archimate` merged into
  the open one by id, with "update existing objects", as one undo step with the report. It is
  what E2's import is built on, so it is cheap once E2 is done; it is in the roadmap only if you
  want it.

Order: E0 first (one design for every format), then E1 (smallest, most asked for, and the drawing E4 needs), then E2 and E3 (the data
formats, sharing the import report), then E4, E5 and E6. Each milestone is its own branch and
pull request.

### Risks and questions

| Risk or question | Plan |
|---|---|
| PDF needs a library or the platform: the browser's print gives a page, not a view-sized PDF, and Tauri's print is *(unverified)* | Decide in E4: a pinned vector library (for example `svg2pdf.js` with `jsPDF`, MIT) or a small PDF writer in the core for the shapes strata draws |
| Text measured in the web app differs from Archi's SWT layout, so labels wrap differently | Same font and size as the canvas; screenshot tests against Archi per figure; an exact match is not a goal, readable labels are |
| Archi's exchange XSDs may not be redistributable | Check the Open Group's licence before committing them; otherwise the tests download them, and only CI validates |
| A large CSV import (thousands of rows) as one transaction | The core plans it without the UI; the performance gate is 10,000 rows in under 1 s |
| Archi refuses imports with invalid relationships; another tool's Exchange file often has some | CSV refuses as Archi does; the Exchange import keeps them and flags them in Problems (above) |
| The HTML report as one file grows large for big models | Measure in E4 on the 20 MB model; fall back to a folder with one data file if it is over 50 MB |
| A 4.x model edited in strata keeps its old version | It stays a valid 4.x file that Archi upgrades on its next save; strata never upgrades the version silently |

## 12. Auto-layout

Archi stores a layout and never computes one: every object is placed by hand, and a view built
from an import, a script or a starter is a pile to untangle. Archi has no layout command
*(verified in Archi 5.5: the editor plugin has no layout action; Zest's layouts serve only the
Navigator and Visualiser)*. strata lays out a view
with [elkjs](https://github.com/kieler/elkjs) (the Eclipse Layout Kernel compiled to JavaScript,
which umlaut already uses) and writes the result into the file as Archi would store a layout drawn
by hand: bounds and bendpoints, nothing else. This is the differentiator in section 6.

**Demo script:** on Archisurance, open a view and scramble it; ⌘K "Lay out view" places every object in layers with orthogonal lines,
groups and nested elements resized to hold their children; ⌘Z puts every object back in one
step; ⇧⌘Z redoes it; the saved file differs only on `bounds` lines and `bendpoint` elements; Archi
opens it and draws the same picture.

### Scope

- **A whole view, then a selection.** A1 lays out the whole view. A2 adds "Lay out selection":
  the selected objects of one container are arranged among themselves, at the top-left of their
  current bounds, and the rest of the view does not move. The contents of one group or element
  are laid out by selecting them (or with "Lay out contents" on the container).
- **ArchiMate views only.** Sketch and Canvas views are not drawn yet (Phase 4).
- **Out of scope:** incremental layout that keeps the user's mental map (ELK's interactive mode),
  animating the move, layout on create or paste, and a layout stored in the file. A preview before
  applying is not needed: one undo step puts everything back.

### Design

- **ELK runs in the web app, the result reaches the file through one core command.** The web app
  builds the ELK graph from `view(id)`, runs ELK and sends the result as a new command,
  `ApplyLayout { view, bounds: BoundsChange[], routes: Route[] }`, where a `Route` is a connection
  id and its bendpoints in absolute view coordinates. The core applies the bounds as `SetBounds`
  does (EMF defaults removed, `-1` kept where the size does not change), then replaces each
  routed connection's bendpoints, computing their stored offsets (`geometry::offsets`) from the
  new bounds. All of it is one journal entry, "Lay out ‹view›". A value that does not change
  writes nothing, and a connection whose bendpoints come out equal keeps its elements, so laying
  out a laid-out view twice is a no-op in the file. The layout rules stay in TypeScript beside
  ELK; the core only checks and writes, as it does for a drag.
- **Graph.** Every diagram object is an ELK node at its current size (Archi's default sizes
  resolved). Leaves keep their size; only containers (groups and elements holding children) are
  resized, to hold their laid-out children with padding that leaves room for the container's
  label. Nesting is ELK hierarchy (`elk.hierarchyHandling: INCLUDE_CHILDREN`), so lines between
  objects in different containers are laid out in one pass. Positions are rounded to whole pixels;
  spacing is a multiple of the grid (12 px). The laid-out view keeps its current top-left, so it
  does not jump on the canvas.
- **Edges.** A connection between two objects is an ELK edge, plain note and group connections
  included. Left out of ELK: connections that end on a connection (ELK joins nodes only),
  connections hidden because they are nested (they stay untouched), and loops on one object (they
  keep their bendpoints, which are stored relative to the object and move with it).
- **Bendpoints are written, not cleared.** ELK's layered algorithm routes lines orthogonally; the
  inner points of each route become the connection's bendpoints. Archi's `OrthogonalAnchor`
  aims straight at the first and last bendpoint when it lies within the object's width or
  height, which ELK's routes guarantee, so Archi draws the same right angles from the stored
  points. A connection that ends on a connection gets its bendpoints removed, so it runs straight
  to the middle of its target line wherever that line now goes. In a view drawn with the
  Manhattan router (`router` 2) no bendpoints are sent: the core refuses them there, as it does
  for a drag, and Archi routes those lines itself. A2 adds "Straight lines", which clears the
  bendpoints of every routed connection instead.
- **Where it lives (decided 2026-12-05).** A split button in the viewport pill, after Fit, as in
  umlaut: the button lays out the selection when two or more objects of one container are
  selected, else the view; its chevron opens the options popover above the pill. The top toolbar
  holds model-wide controls and the creation dock creates, so neither takes it. "Lay out
  selection" and "Lay out contents" are also in the object's menu, "Lay out view" in the canvas
  menu, all three in ⌘K, and ⇧⌘L lays out the view.
- **Algorithms and options (A2).** A popover from the command, remembered per model by the app
  (not in the file), as matrix settings are:
  - *Layered* (`layered`, the default): direction down, right, up or left. With "Keep ArchiMate
    layers" (on by default, and always on in A1), ELK's partitioning puts Motivation, Strategy,
    Business, Application, Technology and Physical, then Implementation & Migration, in bands in
    that order, as architects draw layered views. A group takes the topmost band of the elements
    it holds. The layer of each type comes from `metamodel()`. Serving, Realization and
    Specialization lines are given to ELK reversed, so what is served or realized sits above.
  - *Tree* (`mrtree`): for composition and aggregation hierarchies such as capability maps.
  - *Organic* (`stress`): for dense views with no direction.
  - *Grid* (`rectpacking`): for views with few or no lines, such as an application landscape.
  - *Lines* (layered only; decided 2026-12-05): orthogonal (the default), polyline (diagonal
    segments) or straight (no bendpoints). The other algorithms route no lines, so they always
    make them straight. ELK's splines are left out: Archi stores bendpoints, not curves. Switching
    a view to Archi's Manhattan router (`connectionRouterType`) needs a core command and is not
    part of A2.
  - *Spacing*: compact, normal or roomy (24, 36 or 48 px between objects).
- **Off the main thread.** elkjs runs in its own Web Worker (`elk-worker.min.js`, about 1.5 MB),
  loaded on the first layout, so the canvas keeps responding. While it runs, a pill on the canvas
  says "Laying out…" with Cancel (and Esc), which terminates the worker. The result is applied only
  if the view has not changed since it was read (the history position is the same); otherwise it is
  dropped with a toast.
- **Licence.** elkjs is "EPL-2.0 OR GPL-3.0-or-later"; strata takes it under EPL-2.0, a weak,
  file-level copyleft that allows an unmodified library inside an MIT program. elkjs is used
  unmodified as a dependency; strata's own code stays MIT. EPL-2.0 asks that a binary
  distribution say where the library's source is: THIRD-PARTY-NOTICES.md gets an elkjs entry
  (version, licence, source URL), and the About dialog links to it. Pinned at `0.12.2` (npm's
  `latest`, the version umlaut uses).

### Milestones

**A1 — Lay out a whole view (M)**
- `ApplyLayout` in the core, wasm and `model.ts`; elkjs pinned, in a worker; layered layout, down,
  with nesting, routes written as bendpoints and connection-to-connection lines straightened;
  "Lay out view" in ⌘K and the canvas menu; the running pill with Cancel; the licence notice.
- *Accepted when:* Rust tests show bounds and bendpoints written in one undo step, undo giving
  the original bytes, stored offsets that route back to the given points through the new bounds,
  a second identical layout changing nothing, and routes refused in a Manhattan view; in
  Playwright, a scrambled view laid out has no overlapping siblings and every child inside its
  parent, the saved diff touches only `bounds` and `bendpoint` lines, one undo restores the file
  byte for byte, and a change made while ELK runs drops the result; the oracle has Archi re-save a
  laid-out model unchanged; on `strata gen --elements 500 --views 1 --density 1.7` the layout
  finishes in under 5 s with no main-thread frame over 50 ms.
- *(Status: done. `ApplyLayout` (`commands/views.rs`) writes bounds as `SetBounds` does and
  reuses a connection's `<bendpoint>` elements in order, with offsets worked out from the new
  bounds in one pass (`Model::bendpoint_offsets`), so a connection ending on a routed one aims at
  its new route; `crates/strata-core/tests/layout.rs` covers it, and the oracle's "layout"
  scenario has Archi 5.5 re-save it byte for byte. `web/src/layout.ts` builds the ELK graph
  (layered, down, `INCLUDE_CHILDREN`, orthogonal routes in root coordinates, the bands above),
  runs elkjs 0.12.2 in its worker, keeps the view's top-left and rounds absolute coordinates so
  right angles survive. "Lay out view" is in ⌘K, the canvas menu and ⇧⌘L; the pill's Cancel or
  Esc terminates the worker; the result is dropped when `view()` no longer returns the same
  object. `web/e2e/layout.spec.ts` runs the demo script, cancel and the stale drop. The dense
  gate: 1.65 s, no long task while ELK runs, 15 ms in the core to apply 500 bounds and 811
  routes; above 150 objects ELK's thoroughness drops to 1 (15 s otherwise). Departures: ELK's
  model-order option is off (it cost 5× on dense views), and flows and triggers stack downward
  inside a band, see the risks.)*

**A2 — Options and selection (M)**
- The options popover (algorithm, direction, ArchiMate layer bands, spacing, straight lines),
  remembered per model; "Lay out selection" and "Lay out contents".
- *Accepted when:* with layer bands, every Business object sits above every Application object
  and that above every Technology object on Archisurance's Layered View; laying out a selection
  moves only the selected objects and keeps their top-left; each algorithm runs on a fixture
  view in Playwright; screenshots of a laid-out view in both themes in `docs/`.
- *(Status: done. `web/src/layout.ts` takes `LayoutOptions` (kept per model in localStorage,
  `strata.layout.<model id>`) and a scope: the selection's outermost objects, all in one
  container, or a container's children, laid out with what they hold at their old top-left; the
  containers around them grow (never shrink) to hold them, and lines to a moved object that ELK
  did not route are made straight. Tree, organic and grid run one container at a time, innermost
  first, sizing each container from its children: ELK's `mrtree` reports a graph too short when
  its objects differ in height, and `stress` lets objects overlap, so `sporeOverlap` follows it.
  `web/e2e/layout.spec.ts` runs each algorithm on the Layered View (no overlapping siblings,
  children inside parents, one undo back to the original bytes), straight lines, the kept
  options, and selection and contents moving only those objects at their top-left;
  `docs/layout-*.png` show the popover in both themes. Not done: laying out flow and triggering
  chains as rows of their own, see the risks.)*

### Tests

- **Rust** (`crates/strata-core/tests/layout.rs`): `ApplyLayout` on
  `fixtures/viewer-cases.archimate` and Archisurance: one journal entry, byte-identical undo,
  minimal edits (only `bounds` attributes and `bendpoint` elements change), idempotence, nested
  bounds kept relative to the parent, Manhattan refusal, unknown or foreign ids refused.
- **Playwright** (`web/e2e/layout.spec.ts`): the demo script; overlap and containment checks on
  the laid-out view through `window.__strata`; the diff check; cancel and the stale-result drop.
- **Oracle**: a laid-out fixture re-saved by Archi byte for byte.
- **Performance**: the opt-in gate in `layout.spec.ts` (`STRATA_PERF_DENSE`) times layout on the
  dense synthetic view.

### Risks and questions

| Risk or question | Plan |
|---|---|
| ELK's right angles look bent in Archi if its anchors do not aim as expected | A1 checks Archi's drawing of a laid-out fixture by hand and with the oracle; if needed, straight lines become the default |
| Layered layout of a dense 500-object view takes several seconds | Worker plus Cancel; the A1 gate measures it; if too slow, Organic or Grid is offered for large views |
| A layout throws away hand-made arrangement | One undo step; "Lay out selection" in A2 limits the blast radius |
| Leaf objects keep sizes too small for their labels | Out of scope; Default size (alignment tools) fixes them first |
| Snap positions to the grid? | No (decided 2026-12-05): snapping moves objects off ELK's routes, so lines would bend. Spacing on the grid keeps most positions near it |
| Flow and triggering chains stack downward inside a band (Register, Accept, Valuate, Pay in a column), where architects draw them left to right | Found in A1. Leaving them out of ELK puts them in one row but in no particular order, with straight lines crossing boxes; ELK's in-layer order constraints do not keep nodes in one layer. A2 tries laying out such chains as rows of their own |
| EPL-2.0 obligations in the bundled web and desktop app | Notice and source link in THIRD-PARTY-NOTICES.md and About; the library is not modified |

## 13. Open questions and risks

Questions and risks for the PoC, answered by the decisions below. Phases 2 and 3 have their own in sections 7 and 8.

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

## Decisions (2026-12-04)

1. Phase order: Phase 1 finishes the editor, Phase 2 is specializations and presets, then
   collaboration (Phase 3).
2. Vendor icons: bundle only where the licence allows; otherwise strata-drawn icons, and users add
   vendor icons themselves.
3. Pack mapping: the rule in section 7 (provisioned resources are Nodes), reviewed per pack before
   S3.
4. The PoC is complete; from Phase 2 on the plan and the app are not called a PoC. `POC-PLAN.md`
   becomes `PLAN.md`.
5. Community research (Archi issues, forum, cloud sync scripts, community templates) added to
   Phase 2: defaults on create, the «specialization» label, selective import, repair actions,
   `.architemplate` starters, enterprise starters.
6. The desktop app is a client of the same hosted features as the web app; local files keep
   working without an account. This replaces "desktop first" (decision 3 of 2026-12-03) for
   collaboration.
7. coArchi is dropped for now (replaces decision 5 of 2026-12-03). Collaboration is strata's own,
   hosted, with no Git in the product.
8. Collaboration features are paid; the editor on local files stays free and MIT.
9. Hosting (proposed, to confirm before C1): the web app and API on Vercel; Supabase (EU region) for the database, sign-in, file
   storage and live updates. Sign-in arrives first in Phase 3 (C1), with Microsoft and Google.
10. The server and the paid features live in a private repository; the editor stays MIT here.
11. Pricing, including free seats for viewers and commenters, is researched later and decided
    before C1 ships.
12. A plain-XML model that gains its first image is saved as Archi saves it: an archive (a ZIP,
    `model.xml` first, then the images it refers to). When a `.git` folder sits next to the file
    (desktop), it stays plain XML and the images are written to an `images` folder beside it,
    and read back from there when it opens. The user is told once, when the save changes the
    file's form. An archive that loses all its images stays an archive, unlike Archi (which then
    saves plain XML); Archi reads it either way.
13. Pack icons: the Azure and AWS packs bundle the official icons (Azure_Public_Service_Icons,
    AWS Architecture Icons) under their diagram-use terms, unmodified except resized to 24 px PNG;
    Google Cloud icons are not bundled (no licence; brand approval needed), so that pack has
    strata-drawn icons; the Kubernetes pack uses the Kubernetes Icons Set under CC BY 4.0, with
    attribution. These icons are not covered by strata's MIT licence. Every pack accepts icons the
    user brings (a folder or the vendor's ZIP). Replaces decision 2 for Azure and AWS.
14. Library models keep their status, owner and tags as model properties in the file (`Status`,
    `Owner`, `Tags`), not in an app-side file, so they travel with the file and Archi shows them.
15. The desktop library is one folder on disk (default `~/Documents/strata`); files elsewhere
    still open with Open…, a drop or recents.
16. What a library card shows comes from a core query run once per file and cached by path, size
    and modification time.
17. A model's thumbnail is its first view in the Views folder; choosing another cover comes later.
18. The library comes in two steps: L1 (folders, cards, list, star, rename, move, Trash, import)
    and L2 (status and owner, search across models). New model with starters (S4) lands in the
    library's header.
19. Phase 3 is on hold until strata shows adoption. That includes share links, hosted or not.
    The relationship matrix comes next.
20. Relationship matrices are saved in the model as properties (`strata:matrix`, settings as
    JSON) and listed by name in the sidebar, as decision 14 keeps library metadata: they travel
    with the file and Git, and Archi keeps them. Replaces "not stored in the file" (section 10).

## Decisions (2026-12-05)

1. Auto-layout (section 12) is approved. A1 lays out a whole view; A2 adds options and the
   selection.
2. "Keep ArchiMate layers" is on by default.
3. Laid-out positions are not snapped to the grid, so ELK's right angles survive.
4. elkjs is taken under EPL-2.0, unmodified, pinned at 0.12.2, with a notice in
   THIRD-PARTY-NOTICES.md and About.
