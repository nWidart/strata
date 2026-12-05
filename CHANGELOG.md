# Changelog

## 0.3.0

### Model

- Relationship matrices are saved in the model, each as one model property, and listed by name
  in a new Matrices tab of the sidebar (⌘⇧X). Open, rename, duplicate and delete matrices there.
  New relationship matrix saves the matrix right away, named after its axes. Matrices that were
  only open as tabs in 0.2.0 are not carried over.

### Interface

- Resize the problems and specializations panels from their top edge, and double-click the edge
  to hide a panel. Each panel remembers its height.

## 0.2.0

### Library

- A library of models replaces the start screen, with status, owner and tags for each model and
  search across models.
- New model creates a blank model or one from a starter, and opens Archi templates. The starters
  are listed under Examples and open unsaved, like the sample.
- A browser model saves into the library. Save as downloads a copy.

### Views and canvas

- Create views from the palette and the model tree. A new model opens its only view, and the
  model's name is editable from the toolbar.
- Choose a view's viewpoint. The viewpoint filters what is offered and ghosts what it does not
  allow.
- Lay out a view, a selection or a container's contents with elkjs, with options for algorithm,
  direction, lines and spacing, in one undo step.
- Add, move and remove connection bendpoints, and drag a connection's end onto another object or
  connection.
- Move objects into and out of containers, with Archi's nested relationships.
- Copy, cut, paste and duplicate, with Archi's copy snapshot.
- Align objects, match their size and restore the default size, with Archi's Position tools.
- Draw Archi's alternate figures and choose an object's figure in the inspector.
- Edit fill, line, font and text of objects and connections in the inspector.
- A new element from the dock is placed in sight, clear of other objects and connections. The
  creation dock fits the canvas, and panes start closed where they would cover it.

### Specializations

- Show specializations and their images on the canvas, tree and inspector, as Archi does.
- Assign and manage specializations, create them as kinds and repair their problems.
- Specialization packs for Azure, AWS, Google Cloud, Kubernetes and generic building blocks.

### Model

- Find and replace names in a view or the whole model.
- A relationship matrix of elements against elements. Add a relationship from an empty cell and
  delete a cell's relationships.
- Export views as PNG and SVG, export again, and copy a view as an image.

### Interface

- Menus, dialogs, popovers, tooltips, toasts, tabs and form controls use Base UI. Tooltips show
  soon after hover.
- The sidebar tree and Go to's list draw only their visible rows, so large models stay fast.

### Desktop

- Each model opens in its own window. Opening a model that is already open brings its window to
  the front.

### Fixes

- Lay out view is enabled again after a layout ends.
- E in the dock popover opens the element picker, as its footer says.
- Elements created from a pack kind are named after their type.
