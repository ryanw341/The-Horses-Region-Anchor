/*
 * Settings and keybinding registration for The Horses Region Controls.
 */

export const MODULE_ID = 'the-horses-region-anchor';
export const FLAG_ANCHOR = 'anchor';
export const FLAG_TEMPLATES = 'regions';
export const SOCKET_NAME = `module.${MODULE_ID}`;

/**
 * Register world and client settings. Called from the init hook.
 */
export function registerSettings() {
  game.settings.register(MODULE_ID, 'followElevation', {
    name: 'Follow Token Elevation',
    hint: 'When a token changes elevation, shift its anchored regions by the same amount. Regions with an unbounded top or bottom keep that end unbounded.',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, 'materializeOnCreate', {
    name: 'Recreate Regions on New Tokens',
    hint: 'When a token carrying saved regions is created — by copy/paste, or by dragging an actor onto the scene — recreate those regions around it and anchor them. Turn this off to duplicate tokens without their regions.',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, 'legacyTemplateGridSize', {
    name: 'Legacy Template Source Grid Size',
    hint: 'Source grid size in pixels for old saved regions that have no geometry version. Leave blank to preserve their original pixel sizes. Set this only when you know the grid size they were saved on. Newly saved regions do not use this assumption.',
    scope: 'world',
    config: true,
    type: new foundry.data.fields.NumberField({ nullable: true, initial: null, positive: true }),
    default: null
  });

  game.settings.register(MODULE_ID, 'legacyTemplateGridDistance', {
    name: 'Legacy Template Source Grid Distance',
    hint: 'Distance units per source grid square for legacy templates, usually 5 feet. Used only when a legacy source grid size is set or when migrating old templates.',
    scope: 'world',
    config: true,
    type: new foundry.data.fields.NumberField({ nullable: false, initial: 5, positive: true }),
    default: 5
  });

  game.settings.register(MODULE_ID, 'resyncOnLoad', {
    name: 'Re-sync Anchors on Scene Load',
    hint: 'When a scene is loaded, snap every anchored region to its token. This repairs drift from moves made while no GM was connected.',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, 'deleteWithToken', {
    name: 'Delete Regions With Their Token',
    hint: 'When an anchored token is deleted, delete the regions anchored to it. Turn this off to leave them on the scene instead, no longer anchored to anything.',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, 'showNotifications', {
    name: 'Show Anchor Notifications',
    hint: 'Show a notification when an anchor is created, released or awaiting a region selection.',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true
  });
}

/**
 * Register the anchor and release keybindings.
 *
 * Both bindings sit on the same key with different modifier sets, which
 * Foundry matches exactly, so Shift+R and Shift+Alt+R do not collide.
 *
 * @param {RegionAnchorManager} manager The live manager instance
 */
export function registerKeybindings(manager) {
  game.keybindings.register(MODULE_ID, 'anchor-region', {
    name: 'Anchor Region to Token',
    hint: 'With a token selected, press once to arm; then select a region and press again to anchor it. If a token and a region are both selected, anchors them immediately.',
    editable: [{ key: 'KeyR', modifiers: ['Shift'] }],
    restricted: true,
    onDown: () => {
      manager.handleAnchorKey();
      return true;
    }
  });

  game.keybindings.register(MODULE_ID, 'save-regions-to-actor', {
    name: "Save Regions to Actor",
    hint: "Store the selected token's anchored regions on its actor's prototype token, so every token dropped from that actor gets them. With no anchored regions selected, clears what was stored.",
    editable: [{ key: 'KeyA', modifiers: ['Shift', 'Alt'] }],
    restricted: true,
    onDown: () => {
      manager.handleSaveToActorKey();
      return true;
    }
  });

  game.keybindings.register(MODULE_ID, 'release-region', {
    name: 'Release Region Anchor',
    hint: 'Release the anchor on the selected regions, or on every region anchored to the selected tokens.',
    editable: [{ key: 'KeyR', modifiers: ['Shift', 'Alt'] }],
    restricted: true,
    onDown: () => {
      manager.handleReleaseKey();
      return true;
    }
  });
}
