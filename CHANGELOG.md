# Changelog

## 1.2.1

- Save template shape coordinates and dimensions in scene distance units, marked
  with geometry version 2. Restore pixel geometry using the destination scene's
  grid size and distance, with integer rounding only after placement.
- Preserve the real-world size and token-relative offset of circles, ellipses,
  rectangles, and polygons across scenes. Preserve rotation, holes, appearance,
  behaviors, and elevation bounds, including v14's topInclusive field.
- Preserve unversioned templates' exact prior materialization behavior by default.
  Add optional legacy source-grid settings for templates with a known source scale.
- Expose scaleShapes and a GM-only migrateTemplates helper on the module API.
  Migration logs per-actor before/after results, skips v2/future templates, and
  can safely be run again. It updates world actor prototypes only.
- Save actor templates from live geometry even when a secondary GM uses the
  save-to-actor keybinding. Live movement, synchronization, socket handling,
  translateShapes, and isSignificantDelta are unchanged.

## 1.2.0

- Renamed the displayed module to **The Horses Region Controls**. The module ID,
  repository, and install URL are unchanged, preserving existing installations,
  saved anchors, settings, and keybindings.
- Added a GM right-click menu on the Regions layer's Select tool. It lists every
  visible region under the pointer, from front to back. Select a covered region
  by name without moving it, or open its configuration with the gear button.
- Added up/down buttons to move a region above or below the next overlapping
  region. Stacking order is saved on the scene and restored when it loads.
- Locked regions remain listed and configurable, with selection and ordering
  disabled until unlocked. Right-dragging still pans the canvas.
- Stacking changes leave region shapes, elevation bounds, anchors, and behavior
  priority untouched. Scene-specific stacking flags are not copied into portable
  anchor templates or recreated regions.
- Added regression tests for region ordering, overlap picking, and safe updates.

## 1.1.1

- Fixed duplicated regions losing their opacity, and any other field the
  template did not name. Templates now copy the whole region and transform only
  the fields that need it, so unrecognised fields survive duplication.
- Flags belonging to other modules now survive duplication too, while this
  module's own anchor flag is correctly left behind.
- Deleting an anchored token now deletes its regions by default. The setting
  that governs this is now "Delete Regions With Their Token"; turn it off to
  leave the regions on the scene, unanchored.

## 1.1.0

- Copy/pasting a token now duplicates its anchored regions, anchored to the copy.
- Regions can be saved to an actor with `Shift+Alt+A`, so every token dropped
  from that actor is created with them. Pressing it with no anchored regions
  clears what was saved.
- Region colour, GM-only visibility, elevation band and behaviours all travel
  with a duplicated region.
- New setting, Recreate Regions on New Tokens, to turn duplication off.

## 1.0.1

- Fixed anchored regions lagging one move behind their token. The token document
  is not settled when the updateToken hook fires and can still report the
  pre-move position, so the destination is now taken from the update payload.
  The first move previously measured a delta of zero and every move after it
  replayed the previous move's delta.
- Player moves now send their destination to the GM, whose own copy of the
  document was equally stale. The GM honours a destination only from a user who
  already owns the token.

## 1.0.0

Initial release.

- Anchor a Scene Region to a Token with `Shift+R`, release with `Shift+Alt+R`.
- Anchored regions follow their token, preserving the offset they had when anchored.
- Rectangle, circle, ellipse and polygon shapes are all translated, including holes.
- Player-moved tokens are relayed to the active GM, who applies the region update.
- Anchors self-heal: deltas are measured from the last synced position, so moves
  made while no GM was connected are caught up in one step.
- Optional elevation following and scene-load re-sync.
