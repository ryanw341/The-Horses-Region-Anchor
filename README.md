# The Horse's Region Anchor

Anchor a Scene Region to a Token so the region travels with it.

Foundry's Scene Regions are powerful but stationary — they sit where you draw them. This module links a region to a token so that wherever the token goes, the region follows: a poison cloud that drifts with the creature exhaling it, a paladin's aura, a moving pressure plate, a searchlight cone on a patrolling guard.

## Usage

**To anchor a region:**

1. Select a token and press `Shift+R`. The token is armed and a notification confirms it.
2. Switch to the Regions layer, click the region you want, and press `Shift+R` again.

The two are now linked. If you happen to have both a token and a region selected already, a single `Shift+R` links them immediately.

The region does **not** move when you anchor it. Whatever offset it has from the token at that moment is the offset it keeps — so draw the region exactly where it should sit relative to the token, then anchor it.

**To release an anchor:** select the region (or the token) and press `Shift+Alt+R`. Selecting a token releases every region anchored to it. The region stays where it is.

All keybindings are GM-only and can be rebound under *Configure Controls → The Horse's Region Anchor*.

## Duplicating tokens

Anchoring a region also records it on the token itself, as a snapshot stored relative to the token's centre. Foundry carries token flags through copy/paste and through an actor's prototype token, so that snapshot is all the module needs to rebuild the region elsewhere.

**Copy/paste a token** and its regions are recreated around the copy, anchored to it. The duplicates keep the original's shape, offset, colour, visibility, elevation band and region behaviours.

**To attach regions to an actor**, select a token that has them and press `Shift+Alt+A`. The regions are stored on the actor's prototype token, and every token dragged out of that actor from then on is created with its own copy of them. Pressing the same key with a token that has no anchored regions clears what was stored.

Because the snapshot is stored relative to the token, ordinary movement never invalidates it — only genuine edits to the region do, and those refresh it automatically.

Note that each duplicate is a real, independent region. Dropping twenty tokens from an actor that carries two regions creates forty regions.

## Player-moved tokens

Only GMs are permitted to modify Region documents in Foundry, so when a player drags their own token the module relays a request to the active GM, who performs the update. This is transparent in play — the player needs no permissions and does nothing special.

If no GM is connected, region updates are simply skipped. Nothing breaks and nothing drifts permanently: anchors record the token's position at the last successful sync, so the next update covers the whole accumulated distance in one step. **Re-sync Anchors on Scene Load** (on by default) also repairs every anchor on the scene when a GM loads it.

## Settings

| Setting | Scope | Default | Effect |
| --- | --- | --- | --- |
| Recreate Regions on New Tokens | World | On | Rebuild a token's saved regions when it is created by copy/paste or dragged from an actor. |
| Follow Token Elevation | World | Off | Shift a region's elevation band when its token changes elevation. Unbounded ends stay unbounded. |
| Re-sync Anchors on Scene Load | World | On | Snap every anchored region to its token when a scene loads. |
| Delete Regions With Their Token | World | On | Deleting a token deletes the regions anchored to it. Turn off to leave them on the scene, unanchored. |
| Show Anchor Notifications | Client | On | Show notifications when anchoring, releasing, or arming a token. |

## Known limitations

**Region behaviours may not fire for stationary tokens.** Foundry computes region events such as `Token Enters` and `Token Exits` from the *token's* movement path. When an anchored region sweeps over a token that is standing still, that token has not moved, so the behaviour may not trigger. Behaviours attached to the anchored region still work normally for tokens that move into or out of it under their own power. Verify this against your own behaviours before building an encounter on it.

**The region snaps; the token glides.** A token update commits immediately and the on-screen animation plays afterwards, so the region arrives at the destination slightly ahead of the token sprite. Over short moves this is barely visible.

**Regions are not visual effects.** A region's appearance is limited to what Foundry offers natively — a border colour and a visibility mode (`Layer`, `Gamemaster`, `Always`). There is no fill-opacity control, so if you want a tinted aura with an opacity slider, a region is the wrong tool.

## Compatibility

Foundry VTT v13 (minimum), verified on v14. System-agnostic.

## Installation

Paste this manifest URL into Foundry's *Install Module* dialog:

```
https://raw.githubusercontent.com/ryanw341/The-Horses-Region-Anchor/main/module.json
```

## Development

The geometry and sync logic are pure functions with no Foundry dependencies, covered by a node test suite:

```bash
npm test
```

Requires Node 21 or later, since the test script passes a glob to `node --test`.

Tests also run in CI before any release is packaged.
