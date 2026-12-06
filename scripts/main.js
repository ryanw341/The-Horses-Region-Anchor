/*
 * The Horses Region Controls - entry point.
 *
 * Wires anchoring and region controls into Foundry's lifecycle hooks.
 * This file registers settings, keybindings and listeners.
 */

import { MODULE_ID, SOCKET_NAME, registerSettings, registerKeybindings } from './settings.js';
import { RegionAnchorManager } from './anchors.js';
import { RegionControls } from './controls.js';
import { migrateTemplates } from './migration.js';
import { scaleShapes } from './template-geometry.js';

Hooks.once('init', () => {
  console.log('The Horses Region Controls | Initializing');

  registerSettings();

  const manager = new RegionAnchorManager();
  game.regionAnchor = manager;
  const controls = new RegionControls();
  game.regionControls = controls;
  controls.registerHooks();
  registerKeybindings(manager);

  Hooks.on('updateToken', (tokenDoc, change, options, userId) => {
    manager.onUpdateToken(tokenDoc, change, options, userId);
  });

  Hooks.on('deleteToken', tokenDoc => {
    manager.onDeleteToken(tokenDoc);
  });

  // Copy/pasted tokens and tokens dragged from an actor both carry their flags,
  // so a newly created token already describes the regions it should have.
  Hooks.on('createToken', tokenDoc => {
    manager.onCreateToken(tokenDoc);
  });

  // Keep stored templates in step with edits to the live regions. Region
  // behaviours are embedded in the region, so their changes route through the
  // parent document.
  Hooks.on('updateRegion', (regionDoc, change, options) => {
    manager.onRegionMutated(regionDoc, options);
  });

  Hooks.on('deleteRegion', regionDoc => {
    manager.onRegionMutated(regionDoc);
  });

  for (const hook of ['createRegionBehavior', 'updateRegionBehavior', 'deleteRegionBehavior']) {
    Hooks.on(hook, behavior => {
      if (behavior?.parent) manager.onRegionMutated(behavior.parent);
    });
  }

  // Selecting a token on one scene and a region on another is never valid, so
  // drop the armed token whenever the viewed scene changes.
  Hooks.on('canvasReady', canvas => {
    if (manager.pendingSceneId && manager.pendingSceneId !== canvas.scene?.id) manager.clearPending();
    if (game.settings.get(MODULE_ID, 'resyncOnLoad')) manager.resyncScene(canvas.scene);
  });
});

Hooks.once('ready', () => {
  const manager = game.regionAnchor;

  const module = game.modules.get(MODULE_ID);
  module.api = { ...module.api, migrateTemplates, scaleShapes };

  // Players cannot write to regions, so their moves are relayed to the GM.
  game.socket.on(SOCKET_NAME, data => manager.onSocket(data));

  console.log('The Horses Region Controls | Ready');
});
