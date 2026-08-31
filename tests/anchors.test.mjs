import test from 'node:test';
import assert from 'node:assert/strict';

// buildSyncUpdate is the heart of the module: it turns "the token is here now"
// into the region update that keeps the anchor honest. It reads a handful of
// Foundry globals, so stub just enough of them to exercise it directly.
const MODULE_ID = 'the-horses-region-anchor';
const FLAG_PATH = `flags.${MODULE_ID}.anchor`;

let followElevation = false;
globalThis.game = {
  settings: { get: (_module, key) => (key === 'followElevation' ? followElevation : true) },
  users: { activeGM: null, filter: () => [] },
  user: { id: 'gm', isGM: true }
};

const { RegionAnchorManager } = await import('../scripts/anchors.js');

/**
 * Build a stand-in RegionDocument carrying an anchor flag.
 */
function makeRegion({ shapes, anchor, elevation = { bottom: null, top: null } }) {
  return {
    id: 'region1',
    name: 'Test Region',
    elevation,
    parent: { id: 'scene1', grid: { sizeX: 100, sizeY: 100 } },
    getFlag: (module, key) => (module === MODULE_ID && key === 'anchor' ? anchor : null),
    toObject: () => ({ shapes: structuredClone(shapes) })
  };
}

/**
 * Build a stand-in TokenDocument.
 */
function makeToken({ x, y, elevation = 0 }) {
  return { id: 'token1', name: 'Test Token', x, y, width: 1, height: 1, elevation };
}

test('moves a region by the distance its token travelled', () => {
  const manager = new RegionAnchorManager();
  const region = makeRegion({
    shapes: [{ type: 'circle', x: 50, y: 50, radius: 200 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 }
  });
  // Token started centred at (50, 50) and is now centred at (350, 250).
  const update = manager.buildSyncUpdate(region, makeToken({ x: 300, y: 200 }));

  assert.equal(update._id, 'region1');
  assert.deepEqual(update.shapes[0], { type: 'circle', x: 350, y: 250, radius: 200 });
});

test('preserves the offset between a region and its token', () => {
  const manager = new RegionAnchorManager();
  // The region sits 500px to the right of the token and must stay there.
  const region = makeRegion({
    shapes: [{ type: 'rectangle', x: 550, y: 50, width: 100, height: 100 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 }
  });
  const update = manager.buildSyncUpdate(region, makeToken({ x: 0, y: 400 }));

  // Token centre moved from (50,50) to (50,450): dx 0, dy +400.
  assert.equal(update.shapes[0].x, 550);
  assert.equal(update.shapes[0].y, 450);
});

test('records the new token centre so the next move measures from there', () => {
  const manager = new RegionAnchorManager();
  const region = makeRegion({
    shapes: [{ type: 'circle', x: 0, y: 0, radius: 10 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 }
  });
  const update = manager.buildSyncUpdate(region, makeToken({ x: 100, y: 100, elevation: 20 }));

  assert.deepEqual(update[FLAG_PATH], {
    tokenId: 'token1',
    origin: { x: 150, y: 150 },
    elevation: 20
  });
});

test('returns null when the token has not actually moved', () => {
  const manager = new RegionAnchorManager();
  const region = makeRegion({
    shapes: [{ type: 'circle', x: 0, y: 0, radius: 10 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 }
  });
  assert.equal(manager.buildSyncUpdate(region, makeToken({ x: 0, y: 0 })), null);
});

test('returns null for a region that is not anchored', () => {
  const manager = new RegionAnchorManager();
  const region = makeRegion({ shapes: [], anchor: null });
  assert.equal(manager.buildSyncUpdate(region, makeToken({ x: 500, y: 500 })), null);
});

test('catches up in one step after several unsynced moves', () => {
  const manager = new RegionAnchorManager();
  // The origin flag still holds the position from three moves ago because no
  // GM was connected to apply them. One sync must cover the whole distance.
  const region = makeRegion({
    shapes: [{ type: 'circle', x: 50, y: 50, radius: 100 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 }
  });
  const update = manager.buildSyncUpdate(region, makeToken({ x: 950, y: 750 }));

  assert.equal(update.shapes[0].x, 1000);
  assert.equal(update.shapes[0].y, 800);
});

test('leaves elevation alone when the setting is off', () => {
  followElevation = false;
  const manager = new RegionAnchorManager();
  const region = makeRegion({
    shapes: [{ type: 'circle', x: 50, y: 50, radius: 10 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 },
    elevation: { bottom: 0, top: 10 }
  });
  const update = manager.buildSyncUpdate(region, makeToken({ x: 100, y: 0, elevation: 30 }));

  assert.equal(update.elevation, undefined);
  assert.equal(update[FLAG_PATH].elevation, 30, 'stored elevation still tracks the token');
});

test('shifts elevation with the token when the setting is on', () => {
  followElevation = true;
  const manager = new RegionAnchorManager();
  const region = makeRegion({
    shapes: [{ type: 'circle', x: 50, y: 50, radius: 10 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 },
    elevation: { bottom: 0, top: 10 }
  });
  const update = manager.buildSyncUpdate(region, makeToken({ x: 0, y: 0, elevation: 30 }));

  assert.deepEqual(update.elevation, { bottom: 30, top: 40 });
  followElevation = false;
});

test('syncs on an elevation-only change so the stored value never goes stale', () => {
  followElevation = false;
  const manager = new RegionAnchorManager();
  const region = makeRegion({
    shapes: [{ type: 'circle', x: 50, y: 50, radius: 10 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 }
  });
  const update = manager.buildSyncUpdate(region, makeToken({ x: 0, y: 0, elevation: 15 }));

  assert.notEqual(update, null, 'an elevation change alone must still produce an update');
  assert.equal(update[FLAG_PATH].elevation, 15);
});

test('translates a multi-shape region as one rigid body', () => {
  const manager = new RegionAnchorManager();
  const region = makeRegion({
    shapes: [
      { type: 'circle', x: 50, y: 50, radius: 100 },
      { type: 'polygon', points: [0, 0, 100, 0, 100, 100] },
      { type: 'circle', x: 50, y: 50, radius: 40, hole: true }
    ],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 }
  });
  const update = manager.buildSyncUpdate(region, makeToken({ x: 200, y: 0 }));

  // Token centre moved from (50,50) to (250,50): dx +200, dy 0.
  assert.equal(update.shapes[0].x, 250);
  assert.deepEqual(update.shapes[1].points, [200, 0, 300, 0, 300, 100]);
  assert.equal(update.shapes[2].x, 250);
  assert.equal(update.shapes[2].hole, true, 'holes travel with the region');
});

test('falls back to a square grid size when sizeX/sizeY are absent', () => {
  const manager = new RegionAnchorManager();
  assert.deepEqual(manager.gridSize({ grid: { size: 150 } }), { sizeX: 150, sizeY: 150 });
});

test('prefers distinct hex grid dimensions when present', () => {
  const manager = new RegionAnchorManager();
  assert.deepEqual(manager.gridSize({ grid: { size: 100, sizeX: 100, sizeY: 86 } }), { sizeX: 100, sizeY: 86 });
});

test('falls back to scene dimensions, then to 100, for grid size', () => {
  const manager = new RegionAnchorManager();
  assert.deepEqual(manager.gridSize({ dimensions: { size: 70 } }), { sizeX: 70, sizeY: 70 });
  assert.deepEqual(manager.gridSize(undefined), { sizeX: 100, sizeY: 100 });
});

// Regression: the token document is not settled when updateToken fires, so it
// can still report the pre-move position. Reading it made the region trail one
// move behind — the first move measured zero, and each move after replayed the
// previous one. The destination must come from the update payload.

test('uses the update payload rather than the stale document position', () => {
  const manager = new RegionAnchorManager();
  const staleToken = makeToken({ x: 0, y: 0 });        // document still says (0,0)
  const change = { x: 300, y: 200 };                    // but the move is to (300,200)
  const region = makeRegion({
    shapes: [{ type: 'circle', x: 50, y: 50, radius: 100 }],
    anchor: { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 }
  });

  const position = manager.tokenPosition(staleToken, change);
  const update = manager.buildSyncUpdate(region, staleToken, position);

  assert.notEqual(update, null, 'the first move must produce an update');
  assert.equal(update.shapes[0].x, 350, 'region follows to the destination, not the old position');
  assert.equal(update.shapes[0].y, 250);
});

test('does not lag across a sequence of moves', () => {
  const manager = new RegionAnchorManager();
  let anchor = { tokenId: 'token1', origin: { x: 50, y: 50 }, elevation: 0 };
  const shapes = [{ type: 'circle', x: 50, y: 50, radius: 100 }];
  let current = { x: 0, y: 0 };

  // Each move: the document still holds the previous position, the payload
  // holds the new one. The region must land on the new one every time.
  for (const destination of [{ x: 100, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 400 }]) {
    const region = makeRegion({ shapes: structuredClone(shapes), anchor });
    const staleToken = makeToken(current);
    const position = manager.tokenPosition(staleToken, destination);
    const update = manager.buildSyncUpdate(region, staleToken, position);

    // The region centre must equal the token centre it was anchored on top of.
    assert.equal(update.shapes[0].x, destination.x + 50);
    assert.equal(update.shapes[0].y, destination.y + 50);

    shapes[0] = update.shapes[0];
    anchor = update[FLAG_PATH];
    current = destination;
  }
});

test('keeps unchanged axes when the payload is partial', () => {
  const manager = new RegionAnchorManager();
  const token = makeToken({ x: 100, y: 250, elevation: 5 });
  // A purely horizontal move only carries x.
  assert.deepEqual(manager.tokenPosition(token, { x: 700 }), {
    x: 700, y: 250, width: 1, height: 1, elevation: 5
  });
});

test('falls back to the document when there is no payload', () => {
  const manager = new RegionAnchorManager();
  const token = makeToken({ x: 100, y: 250, elevation: 5 });
  assert.deepEqual(manager.tokenPosition(token), {
    x: 100, y: 250, width: 1, height: 1, elevation: 5
  });
});
