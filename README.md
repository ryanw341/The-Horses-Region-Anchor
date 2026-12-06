# The Horses Region Controls

Select and reorder overlapping Scene Regions, and anchor regions to tokens so they travel together.

Previously called **The Horse's Region Anchor**. The module ID and install URL are unchanged, so existing installations update normally and keep their anchors, settings, and keybindings.

## Overlapping regions

As a GM, open the **Regions** layer and choose the **Select** tool, then right-click where regions overlap. The menu lists the visible regions at that point, from front to back.

- **Click a region's name** to select it, including regions covered by others. Its position and shape stay unchanged.
- **Up/down arrows** move a region above or below the next overlapping region. The new stacking order is saved on the scene and restored when it loads.
- **The gear button** opens the region's configuration. Locked regions appear in the list, but their selection and arrow buttons stay disabled until unlocked.

Right-dragging still pans the canvas. The menu is only available to GMs using the Regions layer's Select tool.

These controls change display and selection order. They do not change elevation bounds, behavior priority, shapes, or anchors. Stacking is specific to the scene: the module's private stacking flags are not carried into anchor templates or regions recreated from copied tokens.

## Anchoring regions

Link a region to a token so that wherever the token goes, the region follows: a poison cloud that drifts with a creature, a paladin's aura, a moving pressure plate, or a searchlight cone on a patrolling guard.

**To anchor a region:**

1. Select a token and press `Shift+R`. The token is armed and a notification confirms it.
2. Switch to the Regions layer, click the region you want, and press `Shift+R` again.

The two are now linked. If you happen to have both a token and a region selected already, a single `Shift+R` links them immediately.

The region does **not** move when you anchor it. Whatever offset it has from the token at that moment is the offset it keeps — so draw the region exactly where it should sit relative to the token, then anchor it.

**To release an anchor:** select the region (or the token) and press `Shift+Alt+R`. Selecting a token releases every region anchored to it. The region stays where it is.

All keybindings are GM-only and can be rebound under *Configure Controls > The Horses Region Controls*.

## Duplicating tokens

Anchoring a region also records it on the token itself, as a snapshot stored relative to the token's centre. Foundry carries token flags through copy/paste and through an actor's prototype token, so that snapshot is all the module needs to rebuild the region elsewhere.

**Copy/paste a token** and its regions are recreated around the copy, anchored to it. The duplicates keep the original's shape, offset, colour, opacity, visibility, elevation band and region behaviours. Scene-specific stacking order is left behind.

**To attach regions to an actor**, select a token that has them and press `Shift+Alt+A`. The regions are stored on the actor's prototype token, and every token dragged out of that actor from then on is created with its own copy of them. Pressing the same key with a token that has no anchored regions clears what was stored.

Because the snapshot is stored relative to the token, ordinary movement never invalidates it — only genuine edits to the region do, and those refresh it automatically.

Note that each duplicate is a real, independent region. Dropping twenty tokens from an actor that carries two regions creates forty regions.

### Templates across different scene grids

Newly saved templates store geometry in **scene distance units**, marked with
`flags["the-horses-region-anchor"].geometry = { version: 2, units: "distance" }`.
The source conversion is `pixels / (grid.size / grid.distance)`. Token-relative
offsets and shape dimensions both use that conversion; destination geometry is
converted back to pixels and rounded after placement. Circles, ellipses,
rectangles, and polygons are supported. Rotations, holes, behaviors, and elevation
bounds are not scaled. Elevation is already in scene distance units.

For a **120 ft radius** with 5 ft grid squares:

| Source grid | Stored radius | Destination grid | Created radius |
| --- | --- | --- | --- |
| 140 px | 120 ft | 140 px | 3360 px |
| 140 px | 120 ft | 60 px | 1440 px |
| 140 px | 120 ft | 31 px | 744 px |
| 31 px | 120 ft | 140 px | 3360 px |

Here 24 is the radius in **grid squares**, not feet. Different destination grid
distances are also handled. Distance labels are not converted between systems
such as feet and meters: use the same unit convention across scenes.

A source grid without a valid size/distance ratio stores explicit v2 `"px"`
geometry instead. Distance templates require a valid destination ratio. Unknown
shape types or geometry versions are rejected rather than silently resized.
Foundry v14 also has additional shape types beyond the four supported by this
module's existing anchor movement.

### Existing saved regions and migration

Unversioned templates contain pixels with no recorded source grid. By default,
they keep the exact prior placement behavior. The module does not guess their
source grid or automatically rewrite them on startup.

For old templates captured on a **140 px / 5 ft** grid, set **Legacy Template Source
Grid Size** to **140** and leave **Legacy Template Source Grid Distance** at **5**.
This rescales legacy templates as new tokens are created without changing their
stored data. Leave the size blank to disable this assumption. These settings do
not affect v2 templates.

To permanently convert all world actors' old prototype-token templates, run this
as a GM after updating and reloading:

```js
const result = await game.modules.get("the-horses-region-anchor").api.migrateTemplates({
  assumeGridSize: 140,
  assumeGridDistance: 5
});
console.log(result);
```

Omitting the arguments uses the legacy source-grid settings. The default distance
assumption is 5; a positive source size is required. Use the command only when that
assumption is appropriate for the old templates being converted. For templates
saved from mixed source grids, re-save each from its known source scene instead.

The helper logs each actor's before/after geometry and returns counts and errors.
V2 and future-version templates are skipped, so running it twice does not rescale
them again. An actor whose conversion fails is reported and left unchanged while
other actors continue. Compendia, existing scene tokens, and live regions are not
modified. Existing wrongly sized live regions must be replaced or corrected
separately; actor migration affects future drops.

Old polygons with an explicit rotation origin require re-saving from their source
scene: older templates retained an absolute pivot without recording the source
token center, so that pivot cannot be safely reconstructed. New v2 polygons store
their pivots relative to the token along with their points.

The API also exposes `scaleShapes(shapes, factor)`, which returns scaled copies of
the supported shapes without modifying the input or rounding distance values.

## Player-moved tokens

Only GMs are permitted to modify Region documents in Foundry, so when a player drags their own token the module relays a request to the active GM, who performs the update. This is transparent in play — the player needs no permissions and does nothing special.

If no GM is connected, region updates are simply skipped. Nothing breaks and nothing drifts permanently: anchors record the token's position at the last successful sync, so the next update covers the whole accumulated distance in one step. **Re-sync Anchors on Scene Load** (on by default) also repairs every anchor on the scene when a GM loads it.

## Settings

| Setting | Scope | Default | Effect |
| --- | --- | --- | --- |
| Recreate Regions on New Tokens | World | On | Rebuild a token's saved regions when it is created by copy/paste or dragged from an actor. |
| Legacy Template Source Grid Size | World | Blank (`null`) | Optional original pixel grid size for unversioned templates. Blank preserves their old pixel sizing. |
| Legacy Template Source Grid Distance | World | 5 | Original distance units per grid square when interpreting or migrating legacy templates. |
| Follow Token Elevation | World | Off | Shift a region's elevation band when its token changes elevation. Unbounded ends stay unbounded. |
| Re-sync Anchors on Scene Load | World | On | Snap every anchored region to its token when a scene loads. |
| Delete Regions With Their Token | World | On | Deleting a token deletes the regions anchored to it. Turn off to leave them on the scene, unanchored. |
| Show Anchor Notifications | Client | On | Show notifications when anchoring, releasing, or arming a token. |

## Known limitations

**Region behaviours may not fire for stationary tokens.** Foundry computes region events such as `Token Enters` and `Token Exits` from the *token's* movement path. When an anchored region sweeps over a token that is standing still, that token has not moved, so the behaviour may not trigger. Behaviours attached to the anchored region still work normally for tokens that move into or out of it under their own power. Verify this against your own behaviours before building an encounter on it.

**The region snaps; the token glides.** A token update commits immediately and the on-screen animation plays afterwards, so the region arrives at the destination slightly ahead of the token sprite. Over short moves this is barely visible.

**Region appearance uses Foundry's native controls.** These include colour, visibility, and, in v14, opacity. The module preserves those settings when duplicating regions; it does not add animated visual effects.

## Compatibility

Foundry VTT v13 (minimum), verified on v14. System-agnostic.

## Installation

Paste this manifest URL into Foundry's *Install Module* dialog:

```
https://raw.githubusercontent.com/ryanw341/The-Horses-Region-Anchor/main/module.json
```

## Development

Geometry, anchor synchronization, template copying and scaling, migration, stacking order, and overlap picking are covered by a Node test suite using lightweight Foundry stubs:

```bash
npm test
```

Requires Node 21 or later, since the test script passes a glob to `node --test`.

Tests also run in CI before any release is packaged.
