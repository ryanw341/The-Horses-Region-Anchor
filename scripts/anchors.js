/*
 * Core anchoring logic for The Horses Region Controls.
 *
 * An anchor is a flag stored on the RegionDocument:
 *
 *   flags["the-horses-region-anchor"].anchor = {
 *     tokenId:   <id of the token the region follows>,
 *     origin:    { x, y },   // token centre when the anchor was last synced
 *     elevation: <number>    // token elevation when the anchor was last synced
 *   }
 *
 * Storing the link on the region rather than the token means a token may carry
 * any number of regions while each region follows exactly one token, and the
 * link is removed for free when the region is deleted.
 *
 * Because region shapes hold absolute canvas coordinates, following a token is
 * a matter of translating every shape by the token's movement delta. The delta
 * is always measured against the stored origin rather than against the token
 * update payload, so a move applied late — or missed entirely because no GM was
 * connected — still lands in the right place on the next sync.
 */

import { MODULE_ID, FLAG_ANCHOR, FLAG_TEMPLATES, SOCKET_NAME } from './settings.js';
import { buildRegionTemplate, instantiateRegionTemplate } from './templates.js';
import {
  translateShapes,
  tokenCenter,
  shiftElevation,
  isSignificantDelta
} from './shapes.js';

/**
 * Marks a region update as this module following a token, rather than a user
 * editing the region. Template refreshes ignore these, so ordinary movement
 * never rewrites a token's stored templates.
 */
const SYNC_OPTIONS = { [MODULE_ID]: { sync: true } };

export class RegionAnchorManager {
  constructor() {
    /** @type {string|null} Token armed by the first hotkey press, awaiting a region */
    this.pendingTokenId = null;
    /** @type {string|null} Scene the pending token belongs to */
    this.pendingSceneId = null;
  }

  /* -------------------------------------------- */
  /*  Utilities                                   */
  /* -------------------------------------------- */

  /**
   * Show a notification unless the user has muted them.
   * @param {string} message Text to display
   * @param {string} [type=info] Notification severity
   */
  notify(message, type = 'info') {
    if (!game.settings.get(MODULE_ID, 'showNotifications')) return;
    ui.notifications?.[type]?.(message);
  }

  /**
   * Whether this client is the one GM responsible for writing region updates.
   * Foundry designates a single active GM, which keeps every other connected
   * GM from applying the same update in parallel.
   * @returns {boolean} True if this client should perform region writes
   */
  get isPrimaryGM() {
    if (!game.user.isGM) return false;
    const designated = game.users.activeGM;
    if (designated) return designated.id === game.user.id;
    // Fall back to the lowest-id active GM if core does not designate one.
    const gms = game.users.filter(u => u.isGM && u.active).sort((a, b) => a.id.localeCompare(b.id));
    return gms[0]?.id === game.user.id;
  }

  /**
   * Resolve a scene's grid cell dimensions in pixels.
   *
   * Square grids expose a single `size`, while hex grids distinguish `sizeX`
   * from `sizeY`. Reading all three with fallbacks keeps this correct on both
   * without depending on which shape a given core version returns.
   *
   * @param {Scene} scene Scene to measure
   * @returns {{sizeX: number, sizeY: number}} Cell dimensions in pixels
   */
  gridSize(scene) {
    const grid = scene?.grid ?? {};
    const base = grid.size ?? scene?.dimensions?.size ?? 100;
    return {
      sizeX: grid.sizeX ?? base,
      sizeY: grid.sizeY ?? base
    };
  }

  /**
   * Resolve the position a token is moving to.
   *
   * The token document is not reliably settled when the updateToken hook fires
   * — it can still report the position the token held before the move — so the
   * update payload wins wherever it carries a value. Reading the document
   * instead produced a region that trailed one move behind forever: the first
   * move measured a delta of zero, and every move after that applied the
   * previous move's delta.
   *
   * Falling back to the document covers the callers that have no payload, such
   * as the scene-load re-sync, where the document has long since settled.
   *
   * @param {TokenDocument} tokenDoc Token that moved
   * @param {Object} [change] The update payload, when there is one
   * @returns {{x: number, y: number, width: number, height: number, elevation: number}} Destination
   */
  tokenPosition(tokenDoc, change = {}) {
    return {
      x: change.x ?? tokenDoc.x,
      y: change.y ?? tokenDoc.y,
      width: change.width ?? tokenDoc.width,
      height: change.height ?? tokenDoc.height,
      elevation: change.elevation ?? tokenDoc.elevation ?? 0
    };
  }

  /**
   * Read the anchor flag from a region document.
   * @param {RegionDocument} regionDoc Region to inspect
   * @returns {?Object} The anchor data, or null if the region is not anchored
   */
  getAnchor(regionDoc) {
    return regionDoc?.getFlag?.(MODULE_ID, FLAG_ANCHOR) ?? null;
  }

  /**
   * Every region on a scene anchored to the given token.
   * @param {TokenDocument} tokenDoc Token to look up
   * @returns {RegionDocument[]} Anchored regions
   */
  regionsAnchoredTo(tokenDoc) {
    const scene = tokenDoc?.parent;
    if (!scene) return [];
    return scene.regions.filter(r => this.getAnchor(r)?.tokenId === tokenDoc.id);
  }

  /* -------------------------------------------- */
  /*  Hotkey handling                             */
  /* -------------------------------------------- */

  /**
   * Handle the anchor hotkey.
   *
   * If a token and a region are both selected, anchor them straight away.
   * Otherwise the press arms the selected token and a second press — after the
   * user has switched to the Regions layer and clicked a region — completes the
   * link. Arming is necessary because selecting a region generally means
   * leaving the Token layer, which can clear the token selection.
   */
  handleAnchorKey() {
    if (!game.user.isGM) return this.notify('Only a GM can anchor regions.', 'warn');

    const regions = canvas.regions?.controlled?.map(r => r.document) ?? [];
    const tokens = canvas.tokens?.controlled?.map(t => t.document) ?? [];

    // Both selected: link immediately, no arming step needed.
    if (regions.length && tokens.length === 1) {
      this.clearPending();
      return this.anchorRegions(regions, tokens[0]);
    }

    // A region is selected and a token was armed by a previous press.
    if (regions.length && this.pendingTokenId) {
      const token = this.getPendingToken();
      this.clearPending();
      if (!token) return this.notify('The armed token is no longer available.', 'warn');
      return this.anchorRegions(regions, token);
    }

    // Arm the selected token and wait for a region.
    if (tokens.length === 1) {
      this.pendingTokenId = tokens[0].id;
      this.pendingSceneId = tokens[0].parent?.id ?? null;
      return this.notify(`${tokens[0].name} armed — now select a region and press the key again.`);
    }

    if (tokens.length > 1) return this.notify('Select a single token to anchor regions to.', 'warn');
    if (regions.length) return this.notify('Select a token first, then press the key again with a region selected.', 'warn');
    return this.notify('Select a token or a region first.', 'warn');
  }

  /**
   * Handle the release hotkey. Releases the selected regions, plus every region
   * anchored to the selected tokens.
   */
  handleReleaseKey() {
    if (!game.user.isGM) return this.notify('Only a GM can release anchors.', 'warn');
    this.clearPending();

    const targets = new Map();
    for (const region of canvas.regions?.controlled ?? []) {
      if (this.getAnchor(region.document)) targets.set(region.document.id, region.document);
    }
    for (const token of canvas.tokens?.controlled ?? []) {
      for (const region of this.regionsAnchoredTo(token.document)) targets.set(region.id, region);
    }

    if (!targets.size) return this.notify('No anchored regions are selected.', 'warn');
    return this.releaseRegions([...targets.values()]);
  }

  /**
   * Resolve the armed token document, if it still exists.
   * @returns {?TokenDocument} The armed token
   */
  getPendingToken() {
    if (!this.pendingTokenId) return null;
    const scene = this.pendingSceneId ? game.scenes.get(this.pendingSceneId) : canvas.scene;
    return scene?.tokens.get(this.pendingTokenId) ?? null;
  }

  /** Discard any armed token. */
  clearPending() {
    this.pendingTokenId = null;
    this.pendingSceneId = null;
  }

  /* -------------------------------------------- */
  /*  Anchoring and releasing                     */
  /* -------------------------------------------- */

  /**
   * Anchor one or more regions to a token.
   *
   * The regions are not moved: whatever offset they currently have from the
   * token is the offset they keep, so a GM can draw a region wherever it should
   * sit relative to the token and anchor it in place.
   *
   * @param {RegionDocument[]} regionDocs Regions to anchor
   * @param {TokenDocument} tokenDoc Token to follow
   */
  async anchorRegions(regionDocs, tokenDoc) {
    const scene = tokenDoc.parent;
    if (!scene) return;

    const valid = regionDocs.filter(r => r.parent?.id === scene.id);
    if (!valid.length) return this.notify('The region and token must be on the same scene.', 'warn');

    const grid = this.gridSize(scene);
    const anchor = {
      tokenId: tokenDoc.id,
      origin: tokenCenter(tokenDoc, grid.sizeX, grid.sizeY),
      elevation: tokenDoc.elevation ?? 0
    };

    const updates = valid.map(region => ({
      _id: region.id,
      [`flags.${MODULE_ID}.${FLAG_ANCHOR}`]: anchor
    }));

    await scene.updateEmbeddedDocuments('Region', updates);
    await this.refreshTemplates(tokenDoc);
    const label = valid.length === 1 ? `"${valid[0].name}"` : `${valid.length} regions`;
    this.notify(`Anchored ${label} to ${tokenDoc.name}.`);
  }

  /**
   * Remove the anchor flag from regions, leaving them where they are.
   * @param {RegionDocument[]} regionDocs Regions to release
   */
  async releaseRegions(regionDocs) {
    const byScene = new Map();
    // Note the owning tokens before the anchors go, or they cannot be found.
    const owners = new Map();
    for (const region of regionDocs) {
      const scene = region.parent;
      if (!scene) continue;
      const tokenId = this.getAnchor(region)?.tokenId;
      const token = tokenId ? scene.tokens.get(tokenId) : null;
      if (token) owners.set(token.id, token);
      if (!byScene.has(scene)) byScene.set(scene, []);
      byScene.get(scene).push({
        _id: region.id,
        [`flags.${MODULE_ID}.-=${FLAG_ANCHOR}`]: null
      });
    }

    let count = 0;
    for (const [scene, updates] of byScene) {
      await scene.updateEmbeddedDocuments('Region', updates);
      count += updates.length;
    }
    for (const token of owners.values()) await this.refreshTemplates(token);
    this.notify(`Released ${count} region ${count === 1 ? 'anchor' : 'anchors'}.`);
  }

  /* -------------------------------------------- */
  /*  Following                                   */
  /* -------------------------------------------- */

  /**
   * Build the update needed to bring one region back in line with its token.
   * @param {RegionDocument} regionDoc Anchored region
   * @param {TokenDocument} tokenDoc Token it follows
   * @param {Object} [position] Destination, defaulting to the token's current position
   * @returns {?Object} An embedded-document update, or null if nothing moved
   */
  buildSyncUpdate(regionDoc, tokenDoc, position) {
    const anchor = this.getAnchor(regionDoc);
    if (!anchor) return null;

    const target = position ?? this.tokenPosition(tokenDoc);
    const grid = this.gridSize(regionDoc.parent);
    const center = tokenCenter(target, grid.sizeX, grid.sizeY);
    const dx = center.x - (anchor.origin?.x ?? center.x);
    const dy = center.y - (anchor.origin?.y ?? center.y);
    const dz = (target.elevation ?? 0) - (anchor.elevation ?? 0);
    if (!isSignificantDelta(dx, dy, dz)) return null;

    const update = {
      _id: regionDoc.id,
      shapes: translateShapes(regionDoc.toObject().shapes, dx, dy),
      [`flags.${MODULE_ID}.${FLAG_ANCHOR}`]: {
        tokenId: anchor.tokenId,
        origin: center,
        elevation: target.elevation ?? 0
      }
    };

    // The stored elevation is refreshed on every sync regardless, so enabling
    // the setting later does not replay the whole accumulated climb at once.
    if (dz && game.settings.get(MODULE_ID, 'followElevation')) {
      update.elevation = shiftElevation(regionDoc.elevation, dz);
    }

    return update;
  }

  /**
   * Bring every region anchored to a token back in line with it. Only the
   * primary GM writes; other clients route through requestSync().
   * @param {TokenDocument} tokenDoc Token that moved
   * @param {Object} [position] Destination, defaulting to the token's current position
   */
  async syncToken(tokenDoc, position) {
    if (!this.isPrimaryGM) return;
    const regions = this.regionsAnchoredTo(tokenDoc);
    if (!regions.length) return;

    const target = position ?? this.tokenPosition(tokenDoc);
    const updates = regions
      .map(region => this.buildSyncUpdate(region, tokenDoc, target))
      .filter(Boolean);
    if (!updates.length) return;

    await tokenDoc.parent.updateEmbeddedDocuments('Region', updates, SYNC_OPTIONS);
  }

  /**
   * Ask the primary GM to sync a token's anchored regions.
   *
   * The destination travels with the request because the GM's copy of the token
   * document is no fresher than the mover's — re-reading it there would trail a
   * move behind in exactly the same way. The GM only honours a destination sent
   * by a user who already owns the token, so this grants no reach that dragging
   * the token would not.
   *
   * @param {TokenDocument} tokenDoc Token that moved
   * @param {Object} position Destination the token is moving to
   */
  requestSync(tokenDoc, position) {
    if (!game.users.activeGM) return; // No GM connected; the next sync catches up.
    game.socket.emit(SOCKET_NAME, {
      type: 'sync',
      sceneId: tokenDoc.parent?.id,
      tokenId: tokenDoc.id,
      userId: game.user.id,
      position
    });
  }

  /**
   * Snap every anchored region on a scene to its token. Repairs drift left by
   * moves made while no GM was connected.
   * @param {Scene} scene Scene to repair
   */
  async resyncScene(scene) {
    if (!this.isPrimaryGM || !scene) return;

    const updates = [];
    for (const region of scene.regions) {
      const anchor = this.getAnchor(region);
      if (!anchor) continue;
      const token = scene.tokens.get(anchor.tokenId);
      if (!token) continue;
      const update = this.buildSyncUpdate(region, token);
      if (update) updates.push(update);
    }

    if (updates.length) await scene.updateEmbeddedDocuments('Region', updates, SYNC_OPTIONS);
  }


  /* -------------------------------------------- */
  /*  Templates                                   */
  /* -------------------------------------------- */

  /**
   * The region templates stored on a token document.
   * @param {TokenDocument} tokenDoc Token to inspect
   * @returns {Object[]} Stored templates, or an empty array
   */
  getTemplates(tokenDoc) {
    return tokenDoc?.getFlag?.(MODULE_ID, FLAG_TEMPLATES) ?? [];
  }

  /** Capture live regions using their scene's pixel-to-distance conversion. */
  buildTemplates(tokenDoc) {
    const grid = this.gridSize(tokenDoc.parent);
    const center = tokenCenter(this.tokenPosition(tokenDoc), grid.sizeX, grid.sizeY);
    return this.regionsAnchoredTo(tokenDoc)
      .map(region => buildRegionTemplate(region.toObject(), center, region.parent.grid));
  }

  /**
   * Rewrite a token's stored templates from the regions currently anchored to
   * it. Rebuilding the whole list rather than patching it keeps the stored copy
   * honest no matter what changed — a resized shape, a new behaviour, a deleted
   * region.
   *
   * @param {TokenDocument} tokenDoc Token whose templates should be refreshed
   */
  async refreshTemplates(tokenDoc) {
    if (!this.isPrimaryGM || !tokenDoc?.parent) return;
    // A token being deleted is already out of its collection; there is nothing
    // left to write templates to, and updating it would throw.
    if (!tokenDoc.parent.tokens?.get(tokenDoc.id)) return;

    const templates = this.buildTemplates(tokenDoc);

    // Skip writes that would change nothing. Creating a region with inline
    // behaviours fires the behaviour hooks, which would otherwise rewrite the
    // identical template straight back onto the token.
    const stored = this.getTemplates(tokenDoc);
    if (JSON.stringify(stored) === JSON.stringify(templates)) return;
    if (!templates.length && !stored.length) return;

    if (!templates.length) {
      await tokenDoc.update({ [`flags.${MODULE_ID}.-=${FLAG_TEMPLATES}`]: null });
      return;
    }
    await tokenDoc.update({ [`flags.${MODULE_ID}.${FLAG_TEMPLATES}`]: templates });
  }

  /**
   * Recreate a token's stored regions around it and anchor them.
   *
   * This is what makes a copy/pasted token — or one dragged out of an actor —
   * arrive with its regions intact, since Foundry carries token flags through
   * both of those paths on its own.
   *
   * @param {TokenDocument} tokenDoc Newly created token
   */
  async materializeTemplates(tokenDoc) {
    if (!this.isPrimaryGM) return;
    if (!game.settings.get(MODULE_ID, 'materializeOnCreate')) return;

    const templates = this.getTemplates(tokenDoc);
    if (!templates.length) return;
    // A token that somehow already has live regions needs no duplicates.
    if (this.regionsAnchoredTo(tokenDoc).length) return;

    const scene = tokenDoc.parent;
    const grid = this.gridSize(scene);
    const center = tokenCenter(this.tokenPosition(tokenDoc), grid.sizeX, grid.sizeY);
    const anchor = {
      tokenId: tokenDoc.id,
      origin: center,
      elevation: tokenDoc.elevation ?? 0
    };

    // The regions are born anchored, so no follow-up update is needed. The
    // anchor merges into the template's flags rather than replacing them, so
    // any other module's region configuration survives duplication too.
    const createData = templates.map(template => {
      const data = instantiateRegionTemplate(template, center, scene.grid, {
        legacyTemplateGridSize: game.settings.get(MODULE_ID, 'legacyTemplateGridSize'),
        legacyTemplateGridDistance: game.settings.get(MODULE_ID, 'legacyTemplateGridDistance')
      });
      return {
        ...data,
        flags: { ...data.flags, [MODULE_ID]: { [FLAG_ANCHOR]: anchor } }
      };
    });

    await scene.createEmbeddedDocuments('Region', createData);
  }

  /**
   * Handle the save-to-actor hotkey. Copies the selected token's anchored
   * regions onto its actor's prototype token so every token dropped from that
   * actor is created with them.
   */
  async handleSaveToActorKey() {
    if (!game.user.isGM) return this.notify('Only a GM can save regions to an actor.', 'warn');

    const tokens = canvas.tokens?.controlled?.map(t => t.document) ?? [];
    if (tokens.length !== 1) return this.notify('Select a single token whose regions you want to save.', 'warn');

    const tokenDoc = tokens[0];
    // Unlinked tokens expose a synthetic actor whose prototype does not persist,
    // so always write to the actor in the sidebar.
    const actor = tokenDoc.baseActor ?? game.actors.get(tokenDoc.actorId);
    if (!actor) return this.notify('That token has no actor to save to.', 'warn');

    await this.refreshTemplates(tokenDoc);
    // Read live geometry even for a secondary GM, who does not refresh token
    // flags. Saving to the actor must never copy stale pixel-only templates.
    const templates = this.buildTemplates(tokenDoc);

    if (!templates.length) {
      await actor.update({ [`prototypeToken.flags.${MODULE_ID}.-=${FLAG_TEMPLATES}`]: null });
      return this.notify(`Cleared saved regions from ${actor.name}.`);
    }

    await actor.update({ [`prototypeToken.flags.${MODULE_ID}.${FLAG_TEMPLATES}`]: templates });
    const count = templates.length;
    this.notify(`Saved ${count} ${count === 1 ? 'region' : 'regions'} to ${actor.name}. New tokens will be created with them.`);
  }

  /* -------------------------------------------- */
  /*  Hook handlers                               */
  /* -------------------------------------------- */

  /**
   * React to a token move. Only the client that performed the move acts on it,
   * so the update is issued exactly once.
   * @param {TokenDocument} tokenDoc Token that changed
   * @param {Object} change The update payload
   * @param {Object} options Update options
   * @param {string} userId Id of the user who made the change
   */
  onUpdateToken(tokenDoc, change, options, userId) {
    if (userId !== game.user.id) return;
    if (!('x' in change || 'y' in change || 'elevation' in change)) return;
    if (!this.regionsAnchoredTo(tokenDoc).length) return;

    const position = this.tokenPosition(tokenDoc, change);
    if (game.user.isGM) this.syncToken(tokenDoc, position);
    else this.requestSync(tokenDoc, position);
  }

  /**
   * Clean up when an anchored token is deleted — either deleting its regions
   * alongside it, or leaving them behind unanchored, per the world setting.
   * @param {TokenDocument} tokenDoc Token being deleted
   */
  async onDeleteToken(tokenDoc) {
    if (!this.isPrimaryGM) return;
    if (this.pendingTokenId === tokenDoc.id) this.clearPending();

    const regions = this.regionsAnchoredTo(tokenDoc);
    if (!regions.length) return;

    if (game.settings.get(MODULE_ID, 'deleteWithToken')) {
      await tokenDoc.parent.deleteEmbeddedDocuments('Region', regions.map(r => r.id));
    } else {
      await this.releaseRegions(regions);
    }
  }

  /**
   * Recreate stored regions around a newly created token. Covers copy/paste and
   * dragging an actor onto the scene alike, since both carry token flags.
   * @param {TokenDocument} tokenDoc Newly created token
   */
  onCreateToken(tokenDoc) {
    this.materializeTemplates(tokenDoc);
  }

  /**
   * Keep a token's stored templates in step with edits to its anchored regions.
   *
   * Updates this module makes while following a token are skipped: they change
   * a region's absolute position but not its position relative to the token, so
   * the template is already correct and rewriting it on every step would mean a
   * token flag write per move.
   *
   * @param {RegionDocument} regionDoc Region that changed
   * @param {Object} [options] Update options
   */
  onRegionMutated(regionDoc, options = {}) {
    if (options?.[MODULE_ID]?.sync) return;
    if (!this.isPrimaryGM) return;

    const anchor = this.getAnchor(regionDoc);
    if (!anchor) return;

    const token = regionDoc.parent?.tokens?.get(anchor.tokenId);
    if (token) this.refreshTemplates(token);
  }

  /**
   * Handle an incoming socket request from a non-GM client.
   * @param {Object} data Socket payload
   */
  onSocket(data) {
    if (data?.type !== 'sync' || !this.isPrimaryGM) return;
    const scene = game.scenes.get(data.sceneId);
    const token = scene?.tokens.get(data.tokenId);
    if (!token) return;

    // Take the sender's destination only if they could have moved the token
    // themselves; otherwise fall back to whatever the GM's document reports.
    const sender = game.users.get(data.userId);
    const trusted = sender && token.testUserPermission(sender, 'OWNER');
    this.syncToken(token, trusted ? data.position : undefined);
  }
}
