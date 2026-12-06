import test from 'node:test';
import assert from 'node:assert/strict';

import { buildRegionTemplate, instantiateRegionTemplate } from '../scripts/templates.js';

const CENTER = { x: 500, y: 500 };

function sampleRegion(overrides = {}) {
  return {
    _id: 'originalRegionId',
    name: 'Poison Cloud',
    color: '#33aa55',
    visibility: 1,
    elevation: { bottom: 0, top: 20 },
    shapes: [{ type: 'circle', x: 500, y: 500, radius: 150 }],
    behaviors: [],
    ...overrides
  };
}

test('stores shapes relative to the token centre', () => {
  // The region is centred exactly on the token, so relative to it the shape
  // sits at the origin — which is what makes the template portable.
  const template = buildRegionTemplate(sampleRegion(), CENTER);
  assert.deepEqual(template.shapes[0], { type: 'circle', x: 0, y: 0, radius: 150 });
});

test('stores an offset region at its offset', () => {
  const region = sampleRegion({ shapes: [{ type: 'circle', x: 700, y: 450, radius: 50 }] });
  const template = buildRegionTemplate(region, CENTER);
  assert.equal(template.shapes[0].x, 200);
  assert.equal(template.shapes[0].y, -50);
});

test('round-trips a region back to where it started', () => {
  const region = sampleRegion();
  const template = buildRegionTemplate(region, CENTER);
  const rebuilt = instantiateRegionTemplate(template, CENTER);
  assert.deepEqual(rebuilt.shapes, region.shapes);
});

test('recreates a region around a token dropped somewhere else', () => {
  // A region 200px right of the original token must be 200px right of the copy.
  const region = sampleRegion({ shapes: [{ type: 'circle', x: 700, y: 500, radius: 50 }] });
  const template = buildRegionTemplate(region, CENTER);
  const rebuilt = instantiateRegionTemplate(template, { x: 1200, y: 800 });

  assert.equal(rebuilt.shapes[0].x, 1400);
  assert.equal(rebuilt.shapes[0].y, 800);
});

test('preserves appearance and elevation through the round trip', () => {
  const template = buildRegionTemplate(sampleRegion(), CENTER);
  const rebuilt = instantiateRegionTemplate(template, { x: 0, y: 0 });

  assert.equal(rebuilt.name, 'Poison Cloud');
  assert.equal(rebuilt.color, '#33aa55');
  assert.equal(rebuilt.visibility, 1, 'GM-only visibility must survive duplication');
  assert.deepEqual(rebuilt.elevation, { bottom: 0, top: 20 });
});

test('carries region behaviours onto the duplicate', () => {
  const region = sampleRegion({
    behaviors: [
      { _id: 'behaviorId1', type: 'executeMacro', name: 'Fire', system: { uuid: 'Macro.abc' }, disabled: false }
    ]
  });
  const rebuilt = instantiateRegionTemplate(buildRegionTemplate(region, CENTER), CENTER);

  assert.equal(rebuilt.behaviors.length, 1);
  assert.equal(rebuilt.behaviors[0].type, 'executeMacro');
  assert.deepEqual(rebuilt.behaviors[0].system, { uuid: 'Macro.abc' });
});

test('strips ids so a duplicate never collides with its original', () => {
  const region = sampleRegion({
    behaviors: [{ _id: 'behaviorId1', type: 'executeMacro', system: {} }]
  });
  const template = buildRegionTemplate(region, CENTER);
  const rebuilt = instantiateRegionTemplate(template, CENTER);

  assert.equal(template._id, undefined);
  assert.equal(rebuilt._id, undefined);
  assert.equal(template.behaviors[0]._id, undefined);
  assert.equal(rebuilt.behaviors[0]._id, undefined);
});

test('handles a multi-shape region with holes', () => {
  const region = sampleRegion({
    shapes: [
      { type: 'circle', x: 500, y: 500, radius: 200 },
      { type: 'circle', x: 500, y: 500, radius: 80, hole: true },
      { type: 'polygon', points: [400, 400, 600, 400, 600, 600] }
    ]
  });
  const rebuilt = instantiateRegionTemplate(buildRegionTemplate(region, CENTER), { x: 100, y: 100 });

  assert.deepEqual(rebuilt.shapes[0], { type: 'circle', x: 100, y: 100, radius: 200 });
  assert.equal(rebuilt.shapes[1].hole, true);
  assert.deepEqual(rebuilt.shapes[2].points, [0, 0, 200, 0, 200, 200]);
});

test('tolerates a region with no behaviours or shapes', () => {
  const template = buildRegionTemplate({ name: 'Empty' }, CENTER);
  assert.deepEqual(template.shapes, []);
  assert.deepEqual(template.behaviors, []);
  assert.deepEqual(template.elevation, { bottom: null, top: null });
});

test('keeps an unbounded elevation band unbounded', () => {
  const region = sampleRegion({ elevation: { bottom: null, top: null } });
  const rebuilt = instantiateRegionTemplate(buildRegionTemplate(region, CENTER), CENTER);
  assert.deepEqual(rebuilt.elevation, { bottom: null, top: null });
});

test('survives repeated duplication without drifting', () => {
  // Copying a copy of a copy must still land in the same relative spot.
  const region = sampleRegion({ shapes: [{ type: 'circle', x: 650, y: 350, radius: 40 }] });
  let template = buildRegionTemplate(region, CENTER);

  for (const center of [{ x: 0, y: 0 }, { x: 2000, y: 1500 }, { x: 750, y: 250 }]) {
    const rebuilt = instantiateRegionTemplate(template, center);
    assert.equal(rebuilt.shapes[0].x, center.x + 150);
    assert.equal(rebuilt.shapes[0].y, center.y - 150);
    template = buildRegionTemplate(rebuilt, center);
  }
});

// Regression: the template used to list the fields it copied, which silently
// dropped every field not on the list. Region opacity was one of them — a
// duplicated region came out at the schema default instead of the original's
// value. Templates now copy the region wholesale and transform only what needs
// it, so fields this module has never heard of survive as well.

test('carries region opacity onto the duplicate', () => {
  const region = sampleRegion({ alpha: 0.15 });
  const rebuilt = instantiateRegionTemplate(buildRegionTemplate(region, CENTER), CENTER);
  assert.equal(rebuilt.alpha, 0.15);
});

test('carries fields this module does not know about', () => {
  const region = sampleRegion({ someFutureCoreField: 'keep me', locked: true });
  const rebuilt = instantiateRegionTemplate(buildRegionTemplate(region, CENTER), CENTER);

  assert.equal(rebuilt.someFutureCoreField, 'keep me');
  assert.equal(rebuilt.locked, true);
});

test('preserves flags belonging to other modules', () => {
  const region = sampleRegion({ flags: { 'some-other-module': { setting: 42 } } });
  const rebuilt = instantiateRegionTemplate(buildRegionTemplate(region, CENTER), CENTER);
  assert.deepEqual(rebuilt.flags['some-other-module'], { setting: 42 });
});

test('never carries its own anchor flag into a template', () => {
  // The captured region points at the token it was copied from. Letting that
  // travel would anchor the duplicate to the original token.
  const region = sampleRegion({
    flags: {
      'the-horses-region-anchor': { anchor: { tokenId: 'originalToken', origin: { x: 0, y: 0 } } },
      'some-other-module': { setting: 1 }
    }
  });
  const template = buildRegionTemplate(region, CENTER);

  assert.deepEqual(template.flags['the-horses-region-anchor'], { geometry: { version: 2, units: 'px' } });
  assert.deepEqual(template.flags['some-other-module'], { setting: 1 });
});
