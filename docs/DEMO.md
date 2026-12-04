# Demo: a click-through on the desktop app

The PoC's demo script (PLAN.md §2) by hand, on the macOS desktop build, about 15 minutes, then
Phase 2's (PLAN.md §7): a model from a starter, with specializations. The browser part runs
automatically as `web/e2e/demo.spec.ts` and `web/e2e/starters.spec.ts`; the steps marked
**desktop only** are what they cannot cover: native dialogs, saving in place, the close prompt and
the file watch.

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

1. **Open.** Launch strata. The library offers *Open…* (⌘O), *Import…*, *New folder*, *New
   model*, the Archisurance sample under *Examples* and recent files. **Desktop only:** press ⌘O and pick `/tmp/strata-demo/Archisurance.archimate` in the native
   dialog (or drop the file on the window). The window title reads `Archisurance — strata`.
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

## The Phase 2 script: a model from a starter

1. **Start from a starter.** In the library (Window › New Window, ⌘N, gives a window showing it),
   click *New model* and pick *Web app on Azure*. It is copied with new ids, as Archi makes a
   model from a template, into the folder the library shows, and opens; nothing is dirty yet.
2. **Add an Azure Function from the dock.** Open the *Deployment* folder, then *Messaging and
   events*. In the dock, open *All element types* and pick *Function App* under
   *Specializations*; ↵ keeps its name. It is a Node named *Node*, drawn with the Function App
   icon, its label *Node «Function App»*.
3. **Add an AKS cluster from the picker.** Point at an empty spot, press E, type `aks`: *AKS
   Cluster* (Node) is first; ↵ twice.
4. **Connect them.** Drag from the function's knob to the cluster: the popover lists only what
   ArchiMate 3.2 allows between two Nodes. Pick *Serving*.
5. **Import the AWS pack.** ⌘K › *Import specializations…* › *AWS*, *Select all*, *Import*: the
   toast says how many were added.
6. **Rename a specialization.** ⌘K › *Manage specializations*. Click *Function App*, type
   `Azure Function`, ↵: both functions' labels now end in «Azure Function».
7. **Save.** ⌘S writes `Web app on Azure.archimate` in the library folder. **Desktop only:** make
   the library folder a Git repository (or copy the file into one), commit, make another change,
   save, and `git diff` shows only the touched lines. Open the file in Archi: the same
   specializations, with their images.

Also try:

- **Blank.** File › New Model (or *New model* in the library), *Blank*: Archi's empty model,
  *(new model)* with its nine folders and *Default View*, in the shown folder. With a model open,
  it opens in another window.
- **Archi templates.** Drop an `.architemplate` on the library (or *Import…*): it adds the model
  Archi's File › New › Model from Template makes, named *(new) …*, with new ids; a template whose
  model has images (a nested archive) keeps them. Opened with ⌘O or a double-click in Finder, it
  is that model with no file yet: ⌘S asks where to save it.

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
