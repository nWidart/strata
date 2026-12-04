# Demo: a click-through on the desktop app

The PoC's demo script (PLAN.md §2) by hand, on the macOS desktop build, about 15 minutes.
The browser part runs automatically as `web/e2e/demo.spec.ts`; the steps marked **desktop only**
are what it cannot cover: native dialogs, saving in place, the close prompt and the file watch.

## Before you start

1. Build the app (or use a CI artifact from the `Desktop bundles` workflow):

   ```sh
   cd web && npm ci && cd ../desktop && npm ci
   CI=true npm run build    # CI=true skips the Finder window that lays out the .dmg
   ```

   The app is `desktop/src-tauri/target/release/bundle/macos/strata.app`, the disk image
   `…/bundle/dmg/strata_0.1.0_aarch64.dmg`. It is not signed: the first time, right-click the app
   and choose **Open**, or run `xattr -dr com.apple.quarantine strata.app`.
2. Make a scratch copy of the sample in a Git repository, so you can see the diff at the end:

   ```sh
   mkdir -p /tmp/strata-demo && cd /tmp/strata-demo && git init -q
   cp <repo>/fixtures/archi/Archisurance.archimate . && git add . && git commit -qm original
   ```

## The script

1. **Open.** Launch strata. The start screen offers *Open a model…* (⌘O), the sample and recent
   files. **Desktop only:** press ⌘O and pick `/tmp/strata-demo/Archisurance.archimate` in the
   native dialog (or drop the file on the window). The window title reads `Archisurance — strata`.
2. **Browse the tree.** Press ⌘⇧M: the sidebar shows the model's folders and the tree has the
   focus. Walk it with ↓ and →, open *Business › Actors*, select *Customer*: the inspector shows
   its type, folder, relations and the six views it appears in. ⌘⇧V goes back to the views.
3. **Open views.** Open *Layered View* and *Business Process View* from the sidebar (or ⌘P and a
   few letters). Each opens in a tab; ⌃Tab cycles them. The title follows the active view.
4. **Move and resize.** In *Business Process View*, press ⌘1 for 100%. Drag *Damage Occured*: it
   snaps to the 12 px grid. Select *Damage Claim* and drag its bottom-right handle. Arrow keys
   nudge by 12 px, ⇧ arrows by 1 px; quick nudges undo as one step. A dot appears in the title
   and next to the model name: there are unsaved changes.
5. **Rename.** Select *Insurer*, press ↵ (or F2), type `Insurance company`, ↵.
6. **Documentation and properties.** Select *Customer*. In the inspector, type a documentation
   text, then *Add property*: `Segment` = `Retail`, ↵.
7. **Add an element.** Point at an empty spot, press E, type `bp`: *Business Process* is first;
   ↵ creates it under the pointer, named in place. Type `Assess fraud risk`, ↵.
8. **Draw a relationship.** Hover the new process and drag from the knob on its right edge to
   *Damage Claim*. While dragging, what cannot be related dims. On release, the popover lists only
   the types ArchiMate 3.2 allows (*Access*, *Association*, …), numbered; the others sit under
   *Not allowed by ArchiMate 3.2*, disabled. Pick *Access* (or press its number).
9. **Undo.** Select *Pay* and press ⌫: it leaves the view. ⌘Z brings it back; ⇧⌘Z would redo.
   The toolbar's undo button says what it undoes (*Undo Remove “Pay” from view*).
10. **Problems.** The toolbar says *No problems*; click it for the panel: 177 relationships
    checked against ArchiMate 3.2.
11. **Save. Desktop only:** ⌘S writes the file in place (atomically); the dot goes away. Then:

    ```sh
    cd /tmp/strata-demo && git diff --stat && git diff
    ```

    Only the lines you touched changed: two `bounds` lines, the renamed element, *Customer*'s
    documentation and property, the new element, relationship, object and connection, and the
    `targetConnections` of *Damage Claim*. `cargo run -p strata-cli -- check
    /tmp/strata-demo/Archisurance.archimate` reports 0 errors.

## Desktop behaviour to try

- **Close prompt.** Make any change, then ⌘W (or the red close button): *Save changes to
  “Archisurance”?* with Save, Don't Save and Cancel. ⌘Q asks the same before quitting.
- **File watch.** With the model open and saved, change the file elsewhere, for example
  `sed -i '' 's/Insurance company/Insurer/' /tmp/strata-demo/Archisurance.archimate`.
  strata asks *“Archisurance.archimate” changed on disk*: ↵ reloads (keeping your tabs). With
  unsaved changes, it warns that reloading loses them, and ↵ (or Esc) keeps them instead.
  strata's own saves never ask.
- **Save As.** ⇧⌘S opens the native save dialog; the window then edits the new file, and its
  title names it.
- **Recent files.** File › Open Recent lists the models you opened by file name (with the folder
  where two share a name), the start screen (the back arrow at the top left) with their folders. A
  file reached through a symbolic link (`/tmp` is `/private/tmp` on macOS) is listed once.
- **Menus and keys.** ⌘/ lists every shortcut; Edit has Select All (⌘A: every object on the
  canvas, or the text of the field being edited) and Delete; View has the panes and zoom with
  their keys; Help › Keyboard Shortcuts and strata › About strata (the version) are there too.
- **Naming in place.** A new element, note or group opens its name (or text) for typing; ↵, Esc or
  a click elsewhere keeps what you typed. Renaming something that already existed, Esc gives up
  and keeps the old name.
- **Archive models.** Open `fixtures/archi/model_zipped.archimate` (a ZIP with images): its notes
  draw their image, the inspector says it is kept in the archive, and saving writes the archive
  back with the images unchanged.
- **Specializations.** Open `fixtures/specializations.archimate`: objects draw their
  specialization's image where Archi puts it (every position, and filled), the tree names each
  concept's specialization, and the inspector shows it under the type.
- **Refusals.** `fixtures/archi/compatibility_test2.archimate` (an Archi 1.x model) is refused
  with a note on how to convert it; a damaged file shows the line and column, and is not touched.
- **Dark theme.** The sun, moon and screen buttons top right. In dark theme, a view's explicit
  colours are darkened; *Paper* (in the viewport pill) shows the view light with its exact colours.

Optionally, open the saved file in Archi and save it there: Archi rewrites it without changes
(the opt-in oracle test checks this; see the README).
