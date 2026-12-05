# UI components: moving to Base UI and TanStack

The web app builds its widgets by hand: dialogs, menus, popovers, tabs, lists and selects. Each
one carries its own focus handling, dismissal and positioning, and they drift apart. Base UI
(`@base-ui/react`) supplies unstyled, accessible primitives for these, and TanStack supplies
headless logic for virtual lists and tables. This document maps each hand-rolled widget to the
component that replaces it, in the order to do it. Every step is its own branch, under the usual
rules in AGENTS.md.

Done so far: tooltips (`web/src/Tooltip.tsx`), dialogs (`Modal` in `web/src/Dialog.tsx`), menus
(`web/src/ContextMenu.tsx`, the dock's menu in `web/src/CanvasDock.tsx`), the command palette and
Go to (`web/src/PaletteSearch.tsx`), view tabs (`web/src/Tabs.tsx`), toasts (`web/src/toast.tsx`),
toolbars, the canvas popovers (`web/src/SurfacePopover.tsx`, the layout options in
`web/src/ViewportPill.tsx`), the sidebar tree's windowing (`web/src/ModelTree.tsx`, TanStack
Virtual), and the form controls and matrix pickers (`web/src/controls.tsx`).

## What stays as it is

- Our styles and tokens. Base UI is unstyled; each part gets the class names the CSS already uses.
- The action registry (`web/src/actions.ts`) and its keys. The desktop menus and the shortcuts
  panel read it. TanStack Hotkeys (0.x) would add a second source of keys, not replace one.
- The canvas (`@xyflow/react`), and the layout (`elkjs`).
- `Splitter.tsx`. Base UI has no splitter, and ours is 118 lines.
- `InlineEdit.tsx` and `TextInput.tsx`. They hold our commit and Esc rules, and `TextInput` keeps
  password managers off; `Input` from Base UI can sit under them later without changing callers.

## The mapping

| Widget | Today | Replace with | Notes |
| --- | --- | --- | --- |
| Tooltips | native `title` | Base UI Tooltip | Done: `data-tip` on any element, one tooltip, one delegated listener. |
| Confirmations (`Dialog.tsx`), shortcuts, about, new model, import specializations, export, library | native `<dialog>` | Base UI Alert Dialog, Dialog | Done: one `Modal`; confirmations are alert dialogs, which a press outside does not answer. Focus goes back to where it was. |
| Context menu (`ContextMenu.tsx`) | positioned `div`, own keys | Base UI Menu at the pointer | Done: a Menu anchored where the right-click was, since each target builds its own items (Base UI's Context Menu wants one trigger area). Submenus and typeahead come with it. |
| Dock "More" menu (`CanvasDock.tsx`) | own menu, `useDismissOutside` | Base UI Menu | Done: the grid of types stays as items in groups; ↑ and ↓ move by row, and the picker's key still leaves for the picker. |
| Connect, nested-relationship and element pickers (`ConnectPopover`, `NestedPopover`, `ElementPicker`) | positioned `div`s | Base UI Popover; ElementPicker's search as Combobox | Done: one `SurfacePopover`, anchored to a box or point on the canvas or matrix (a virtual anchor) and kept inside it; beside the target it flips left, then below. Number keys (1–9), R and Enter-takes-last-used stay our handlers; Base UI closes on Esc or a press outside, and other keys stay in the popover. Focus moves in as it opens (Base UI waits a frame, and an Esc pressed meanwhile reached the canvas) and is not given back on close. The picker's list is an inline Combobox: the first ↓ highlights the first item, and Enter with nothing highlighted takes it. |
| Layout options (`ViewportPill`) | positioned `div`, `useDismissOutside` | Base UI Popover | Done: anchored to the layout buttons; focus returns to the chevron, except after Run. |
| Command palette, Go to (`CommandPalette`, `GoTo`) | `<dialog>` with own list keys | Base UI Dialog with Combobox (or Autocomplete) inside | Done: a `Modal` around an inline Autocomplete (`PaletteSearch.tsx`), which highlights, moves and clicks. The search stays in the core and `fuzzy.ts`. A choice closes the palette before it runs, so focus it moves stays put. |
| Matrix pickers (`MatrixPane` row/column/direction) | native `popover` | Base UI Popover, Select, Toggle Group | Done: the axis and relationship pickers are Popovers, the folder a Select, the types Checkboxes, the direction a Toggle Group. |
| Selects (Inspector, Appearance, library status/sort/target, export, specializations, nested relationships) | native `<select>` | Base UI Select | Done: one `Select` in `controls.tsx`; a place sets only its size. Typeahead and arrow keys come with it, and the global shortcuts stay quiet while its list is open. |
| Number, checkbox, colour fields (Appearance) | native inputs | Base UI Number Field, Checkbox; colour stays native | Done: `NumberInput` commits on Enter or leaving the field, not on each arrow key (one undo step), and Esc puts the value back; `Check` holds its label. Base UI has no colour picker. |
| Segmented controls (theme toggle, sidebar mode, library grid/list, find options) | buttons with `aria-pressed` | Base UI Toggle Group (or Radio Group) | Done: a single choice of a value (alignment, figure, export and find scope, the layout options) is a Radio Group (`Segmented`); a set of tools (theme, library layout, matrix direction) a Toggle Group (`ToggleChoice`), inside the workspace Toolbar for the theme; bold, italic and the find options are Toggles. Each is one tab stop with arrow keys. The sidebar's Views/Model switch stays tabs, on Base UI Tabs. |
| View tabs (`Tabs.tsx`) | buttons with `role="tab"` | Base UI Tabs | Done: ← and → move between tabs, Enter or Space opens one. Middle-click close, the × buttons, ⌃Tab and the context menu stay ours. |
| Toasts (`toast.ts`) | one message, timer | Base UI Toast | Done: `toast(message, action?)` from anywhere; up to three stack, newest at the bottom, in a live region (F6 focuses it). The same message again restarts its timer. |
| Toolbars (workspace toolbar, dock, viewport pill) | `div role="toolbar"` | Base UI Toolbar | Done: ← and → move between buttons, wrapping at the ends; each toolbar is one tab stop. Disabled buttons are skipped. |
| Sidebar tree (`ModelTree.tsx`) | own 26 px row windowing | TanStack Virtual | Done: 10 fewer lines; keyboard, drag, rename and the menu stay ours. On 47,768 rows (`e2e/perf.spec.ts`), End and Home draw the row in the frame after the key (5–15 ms; main drew an empty frame first and the row 21–33 ms after); opening the largest folder 117–144 ms (main 122–125 ms); scrolling holds 60 fps on both. |
| Go to's list (`GoTo.tsx`) | every view drawn | TanStack Virtual, Base UI's `virtualized` Autocomplete | Done: `PaletteRows` draws only the rows in sight; the keys still reach every result, which scrolls into view. On CORA (357 views) with the CPU slowed fourfold, opening went from 188 to 75 ms and scrolling's main-thread time from 1,075 to 595 ms. The command palette's list stays whole: it does not grow with the model. |
| Matrix grid (`MatrixPane.tsx`) | own 2-D windowing | TanStack Virtual (rows and columns) | Tried and kept ours: two virtualizers each render once per scrolled frame, so scrolling 24,000 × 24,000 with the CPU slowed sixfold dropped up to 17 of 120 frames (ours: none), for about 15 fewer lines. Opening was the same (60 ms). |
| Library list (`LibraryPage.tsx`) | `<table>`, `sortEntries` | TanStack Table, with TanStack Virtual for large libraries | Only when columns grow (resizing, more sorts); today's sort is small. |

## Order

1. Dialogs: the base for the palette and Go to, and the most focus code to remove. Done.
2. Menus: context menu, then the dock's menu. Done.
3. Popovers and pickers, then the palette and Go to (Combobox). Done.
4. Selects, fields and segmented controls, in one branch for a uniform look. Done.
5. Tabs, toasts and toolbars. Done.
6. TanStack Virtual in the tree, then the matrix. Measure with `e2e/perf.spec.ts` before and after.
   Done for the tree; the matrix keeps its own windowing (see the mapping).
7. TanStack Table in the library, if its columns grow.

## For each step

- Add only the package the step uses, pinned exactly (`@tanstack/react-virtual` arrives with
  step 6, not before).
- Keep the existing Playwright tests passing unchanged where they test behaviour, not markup;
  update selectors only where the markup must change.
- Check both themes, and refresh the screenshots in `docs/` that show the widget.
