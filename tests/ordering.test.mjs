import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FLAG_ORDER,
  regionOrder,
  orderedRegions,
  buildOrderUpdates,
  hasRegionOrder,
  overlappingRegions
} from '../scripts/ordering.js';

const MODULE_ID = 'the-horses-region-anchor';
const ORDER_PATH = `flags.${MODULE_ID}.stackOrder`;

function region(id, order, elevation = { bottom: 0, top: 20 }) {
  return {
    id,
    flags: { [MODULE_ID]: { stackOrder: order } },
    elevation,
    getFlag(namespace, name) { return this.flags[namespace]?.[name]; }
  };
}

function applyOrderUpdates(documents, updates) {
  const byId = new Map(updates.map(update => [update._id, update[ORDER_PATH]]));
  return documents.map(document => region(
    document.id,
    byId.has(document.id) ? byId.get(document.id) : document.getFlag(MODULE_ID, FLAG_ORDER),
    document.elevation
  ));
}

function ids(documents) {
  return documents.map(document => document.id);
}

test('reads finite numeric stack orders, including zero and negative orders', () => {
  assert.equal(FLAG_ORDER, 'stackOrder');
  for (const value of [-5, 0, 2.5, 100]) assert.equal(regionOrder(region('a', value)), value);
  for (const value of [undefined, null, NaN, Infinity, -Infinity, '5', true, {}]) {
    assert.equal(regionOrder(region('a', value)), 0);
  }
});

test('custom ordering is enabled only by a finite numeric saved flag', () => {
  assert.equal(hasRegionOrder([]), false);
  assert.equal(hasRegionOrder([region('a'), region('b', Infinity), region('c', '2')]), false);
  assert.equal(hasRegionOrder([region('a'), region('b', 0)]), true);
  assert.equal(hasRegionOrder([region('a', -4)]), true);
});

test('orders bottom to top by saved order, then top and bottom elevation', () => {
  const documents = [
    region('last', 1, { bottom: -100, top: -50 }),
    region('higher-bottom', 0, { bottom: 5, top: 30 }),
    region('higher-top', 0, { bottom: -10, top: 40 }),
    region('lower-bottom', 0, { bottom: 0, top: 30 }),
    region('first', -1, { bottom: 100, top: 200 })
  ];
  const originalIds = ids(documents);
  assert.deepEqual(ids(orderedRegions(documents)), [
    'first', 'lower-bottom', 'higher-bottom', 'higher-top', 'last'
  ]);
  assert.deepEqual(ids(documents), originalIds, 'sorting must not mutate the scene collection');
});

test('equal orders and elevations keep the original scene collection order', () => {
  const documents = [region('z'), region('a', NaN), region('m', 0)];
  assert.deepEqual(ids(orderedRegions(documents)), ['z', 'a', 'm']);
});

test('unbounded elevations sort without NaN breaking bottom-elevation comparisons', () => {
  const documents = [
    region('upper-unbounded', 0, { bottom: 10, top: null }),
    region('fully-unbounded', 0, { bottom: null, top: null }),
    region('finite', 0, { bottom: 0, top: 50 }),
    region('lower-unbounded', 0, { bottom: null, top: 50 })
  ];
  assert.deepEqual(ids(orderedRegions(documents)), [
    'lower-unbounded', 'finite', 'fully-unbounded', 'upper-unbounded'
  ]);
});

test('document elevation getters take precedence over raw elevation fields', () => {
  const first = region('first', 0, { bottom: 100, top: 200 });
  const second = region('second', 0, { bottom: 0, top: 20 });
  Object.defineProperties(first, { top: { get: () => 10 }, bottom: { get: () => 0 } });
  Object.defineProperties(second, { top: { get: () => 10 }, bottom: { get: () => 5 } });
  assert.deepEqual(ids(orderedRegions([second, first])), ['first', 'second']);
});

test('moving up crosses the nearest overlapping region and skips unrelated regions', () => {
  const documents = ['a', 'unrelated', 'b', 'c'].map((id, rank) => region(id, rank));
  const updates = buildOrderUpdates(documents, 'a', 'up', ['a', 'b', 'c']);
  assert.deepEqual(ids(orderedRegions(applyOrderUpdates(documents, updates))), ['unrelated', 'b', 'a', 'c']);
  assert.deepEqual(updates.map(update => update._id).sort(), ['a', 'b', 'unrelated']);
});

test('moving down crosses the nearest overlapping region and preserves other relative order', () => {
  const documents = ['a', 'b', 'unrelated', 'c', 'last'].map((id, rank) => region(id, rank));
  const updates = buildOrderUpdates(documents, 'c', 'down', ['a', 'b', 'c']);
  assert.deepEqual(ids(orderedRegions(applyOrderUpdates(documents, updates))), ['a', 'c', 'b', 'unrelated', 'last']);
});

test('first reordering assigns consecutive integer ranks across the entire scene', () => {
  const documents = [region('a'), region('b'), region('c'), region('d')];
  const updates = buildOrderUpdates(documents, 'b', 'up', ['b', 'c']);
  assert.deepEqual(ids(orderedRegions(applyOrderUpdates(documents, updates))), ['a', 'c', 'b', 'd']);
  assert.deepEqual(updates.map(update => update[ORDER_PATH]).sort((a, b) => a - b), [0, 1, 2, 3]);
});

test('reordering normalizes sparse, fractional, negative, and invalid existing flags', () => {
  const documents = [region('a', -10), region('b', undefined), region('c', 2.5), region('d', 100)];
  const updates = buildOrderUpdates(documents, 'a', 'up', ['a', 'c', 'd']);
  assert.deepEqual(ids(orderedRegions(applyOrderUpdates(documents, updates))), ['b', 'c', 'a', 'd']);
  assert.deepEqual(updates.map(update => update[ORDER_PATH]).sort((a, b) => a - b), [0, 1, 2, 3]);
});

test('an edge, missing source, missing overlap, or unknown direction is a no-op', () => {
  const documents = ['a', 'b', 'c'].map((id, rank) => region(id, rank));
  for (const [id, direction, overlapIds] of [
    ['a', 'down', ['a', 'b', 'c']],
    ['c', 'up', ['a', 'b', 'c']],
    ['b', 'up', ['a', 'b']],
    ['b', 'down', ['b', 'c']],
    ['missing', 'up', ['a', 'b']],
    ['a', 'up', ['a']],
    ['a', 'up', []],
    ['a', 'sideways', ['a', 'b']]
  ]) {
    assert.deepEqual(buildOrderUpdates(documents, id, direction, overlapIds), []);
  }
  assert.deepEqual(buildOrderUpdates([], 'a', 'up', ['a', 'b']), []);
});

test('stack changes update only the stack flag and never geometry, elevation, behaviors, or anchors', () => {
  const documents = ['a', 'b'].map((id, rank) => ({
    ...region(id, rank),
    shapes: [{ type: 'circle', x: 100, y: 200, radius: 25 }],
    behaviors: [{ _id: 'behavior', type: 'teleportToken' }]
  }));
  documents[0].flags[MODULE_ID].anchor = { tokenId: 'token', origin: { x: 20, y: 30 }, elevation: 0 };
  const before = JSON.stringify(documents);
  const updates = buildOrderUpdates(documents, 'a', 'up', ['a', 'b']);
  assert.equal(updates.length, 2);
  for (const update of updates) assert.deepEqual(Object.keys(update).sort(), ['_id', ORDER_PATH].sort());
  assert.equal(JSON.stringify(documents), before, 'building updates must not mutate documents');
});

function placeable(id, { hit = true, visible = true, preview = false, destroyed = false, locked = false } = {}) {
  return {
    id,
    isVisible: visible,
    isPreview: preview,
    destroyed,
    document: {
      locked,
      polygonTree: { testPoint: () => hit },
      testPoint() { throw new Error('RegionDocument.testPoint applies elevation and must not be used'); }
    }
  };
}

test('overlap picking includes locked visible regions and excludes hidden, preview, destroyed, and missed regions', () => {
  const objects = [
    placeable('visible'),
    placeable('locked', { locked: true }),
    placeable('hidden', { visible: false }),
    placeable('preview', { preview: true }),
    placeable('destroyed', { destroyed: true }),
    placeable('miss', { hit: false })
  ];
  assert.deepEqual(ids(overlappingRegions(objects, { x: 10, y: 20 })).sort(), ['locked', 'visible']);
});

test('overlap picking uses the animated polygon tree and passes the original canvas point', () => {
  const point = { x: 10, y: 20 };
  const animatedHit = placeable('animated-hit', { hit: false });
  animatedHit.animationState = { polygonTree: { testPoint(actual) {
    assert.equal(actual, point);
    return true;
  } } };
  const animatedMiss = placeable('animated-miss', { hit: true });
  animatedMiss.animationState = { polygonTree: { testPoint: () => false } };
  assert.deepEqual(ids(overlappingRegions([animatedHit, animatedMiss], point)), ['animated-hit']);
});

test('overlap picking falls back to document polygons and skips objects with no polygon tree', () => {
  const fallback = placeable('fallback');
  fallback.animationState = {};
  const unavailable = placeable('unavailable');
  delete unavailable.document.polygonTree;
  assert.deepEqual(ids(overlappingRegions([fallback, unavailable], { x: 0, y: 0 })), ['fallback']);
  assert.deepEqual(overlappingRegions([], { x: 0, y: 0 }), []);
});
