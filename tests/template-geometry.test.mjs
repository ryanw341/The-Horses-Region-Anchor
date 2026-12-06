import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleShape, scaleShapes, pixelsPerDistance } from '../scripts/template-geometry.js';
import { buildRegionTemplate, instantiateRegionTemplate, migrateLegacyTemplate } from '../scripts/templates.js';
import { MODULE_ID } from '../scripts/settings.js';

const grid = size => ({ size, distance: 5 });
const center = { x: 500, y: 500 };
const marker = template => template.flags[MODULE_ID].geometry;

for (const [source, destination, expected] of [[140, 140, 3360], [140, 60, 1440], [140, 31, 744], [31, 140, 3360]]) {
  test(`120 scene units captured at ${source}px materialize at ${destination}px as ${expected}px`, () => {
    const region = { shapes: [{ type: 'circle', x: 500, y: 500, radius: 120 * source / 5 }] };
    const template = buildRegionTemplate(region, center, grid(source));
    assert.deepEqual(marker(template), { version: 2, units: 'distance' });
    assert.equal(template.shapes[0].radius, 120, 'Distance units are feet, not a count of 5-foot grid cells');
    assert.equal(template.shapes[0].x, 0);
    const materialized = instantiateRegionTemplate(template, { x: 1000, y: 700 }, grid(destination));
    assert.deepEqual(materialized.shapes[0], { type: 'circle', x: 1000, y: 700, radius: expected });
  });
}

test('scene distance changes preserve actual distance rather than a count of grid cells', () => {
  const template = buildRegionTemplate({ shapes: [{ type: 'circle', x: 500, y: 500, radius: 3360 }] }, center, grid(140));
  assert.equal(instantiateRegionTemplate(template, center, { size: 60, distance: 10 }).shapes[0].radius, 720);
});

test('scaling covers every requested shape and retains non-geometry fields', () => {
  const shapes = [
    { type: 'circle', x: 28, y: -56, radius: 84, hole: true },
    { type: 'ellipse', x: -28, y: 56, radiusX: 84, radiusY: 112, rotation: 31.75 },
    { type: 'rectangle', x: 28, y: 56, width: 84, height: 112, rotation: 77.25, anchorX: 0.5, anchorY: 1 },
    { type: 'polygon', points: [28, -56, 84, 112, -28, 56, -84, -112], origin: { x: 28, y: 56 }, rotation: 17, hole: false }
  ];
  const before = structuredClone(shapes);
  const scaled = scaleShapes(shapes, 1 / 28);
  assert.deepEqual(scaled, [
    { type: 'circle', x: 1, y: -2, radius: 3, hole: true },
    { type: 'ellipse', x: -1, y: 2, radiusX: 3, radiusY: 4, rotation: 31.75 },
    { type: 'rectangle', x: 1, y: 2, width: 3, height: 4, rotation: 77.25, anchorX: 0.5, anchorY: 1 },
    { type: 'polygon', points: [1, -2, 3, 4, -1, 2, -3, -4], origin: { x: 1, y: 2 }, rotation: 17, hole: false }
  ]);
  assert.deepEqual(shapes, before);
  assert.notEqual(scaled, shapes);
  assert.notEqual(scaled[3].points, shapes[3].points);
  assert.notEqual(scaled[3].origin, shapes[3].origin);
});

test('an eight-vertex polygon survives 140 to 60 to 140 within one pixel per coordinate', () => {
  const polygon = { type: 'polygon', points: [137, 216, 320, 111, 501, 139, 713, 322, 681, 613, 480, 702, 219, 645, 108, 430] };
  const initial = buildRegionTemplate({ shapes: [polygon] }, center, grid(140));
  const smaller = instantiateRegionTemplate(initial, center, grid(60));
  const recaptured = buildRegionTemplate(smaller, center, grid(60));
  const restored = instantiateRegionTemplate(recaptured, center, grid(140));
  polygon.points.forEach((value, i) => assert.ok(Math.abs(restored.shapes[0].points[i] - value) <= 1));
});

test('template polygon origins are translated and scaled with their vertices', () => {
  const original = { type: 'polygon', points: [500, 500, 780, 500, 780, 780], origin: { x: 640, y: 640 }, rotation: 90 };
  const template = buildRegionTemplate({ shapes: [original] }, center, grid(140));
  assert.deepEqual(template.shapes[0].origin, { x: 5, y: 5 });
  const rebuilt = instantiateRegionTemplate(template, { x: 200, y: 300 }, grid(60));
  assert.deepEqual(rebuilt.shapes[0].points, [200, 300, 320, 300, 320, 420]);
  assert.deepEqual(rebuilt.shapes[0].origin, { x: 260, y: 360 });
  assert.equal(rebuilt.shapes[0].rotation, 90);
});

test('distance precision is retained until final absolute pixel coordinates are rounded', () => {
  const original = { type: 'rectangle', x: 502, y: 497, width: 83, height: 111, rotation: 23.456 };
  const template = buildRegionTemplate({ shapes: [original] }, center, grid(140));
  assert.ok(Math.abs(template.shapes[0].width - 83 / 28) < 1e-12);
  assert.equal(template.shapes[0].x, 2 / 28);
  const rebuilt = instantiateRegionTemplate(template, { x: 100.6, y: 200.6 }, grid(60));
  assert.deepEqual(rebuilt.shapes[0], { type: 'rectangle', x: 101, y: 199, width: 36, height: 48, rotation: 23.456 });
});

test('all elevation fields and unbounded ends survive v2 unchanged', () => {
  for (const elevation of [{ bottom: 10, top: 120, topInclusive: true }, { bottom: null, top: null, topInclusive: false }]) {
    const region = { elevation, shapes: [{ type: 'circle', x: 500, y: 500, radius: 3360 }] };
    const template = buildRegionTemplate(region, center, grid(140));
    const rebuilt = instantiateRegionTemplate(template, center, grid(31));
    assert.deepEqual(template.elevation, elevation);
    assert.deepEqual(rebuilt.elevation, elevation);
    assert.deepEqual(region.elevation, elevation);
  }
});

test('a grid without distance stores explicit v2 pixels instead of dividing by zero', () => {
  for (const sourceGrid of [undefined, { size: 140, distance: 0 }, { size: 140, distance: NaN }]) {
    const template = buildRegionTemplate({ shapes: [{ type: 'circle', x: 500, y: 500, radius: 3360 }] }, center, sourceGrid);
    assert.deepEqual(marker(template), { version: 2, units: 'px' });
    assert.equal(instantiateRegionTemplate(template, center, grid(60)).shapes[0].radius, 3360);
  }
});

test('legacy materialization without assumptions is byte-identical to the prior transformation', () => {
  const legacy = {
    _id: 'discard', name: 'Legacy', alpha: 0.2, color: '#334455', custom: { field: true },
    elevation: { bottom: 3, top: null, topInclusive: true },
    shapes: [{ type: 'circle', x: 10.25, y: -20.75, radius: 3360.5 },
      { type: 'polygon', points: [0.1, 0.2, 100.3, 100.4, 200.5, 200.6], origin: { x: 12, y: 13 }, rotation: 90 }],
    behaviors: [{ _id: 'discard-behavior', name: 'Macro', system: { uuid: 'Macro.a' } }],
    flags: { [MODULE_ID]: { anchor: { tokenId: 'old' } }, thirdParty: { keep: true } }
  };
  const result = instantiateRegionTemplate(legacy, { x: 100.5, y: 200.5 }, grid(31), { legacyTemplateGridSize: null });
  const priorResult = {
    name: 'Legacy', alpha: 0.2, color: '#334455', custom: { field: true },
    elevation: { bottom: 3, top: null },
    shapes: [{ type: 'circle', x: 110.75, y: 179.75, radius: 3360.5 },
      { type: 'polygon', points: [100.6, 200.7, 200.8, 300.9, 301, 401.1], origin: { x: 12, y: 13 }, rotation: 90 }],
    behaviors: [{ name: 'Macro', system: { uuid: 'Macro.a' } }], flags: { thirdParty: { keep: true } }
  };
  assert.equal(JSON.stringify(result), JSON.stringify(priorResult));
});

test('legacy size assumptions scale pixels without modifying the stored template', () => {
  const legacy = { shapes: [{ type: 'circle', x: 140, y: -280, radius: 3360 }], elevation: { bottom: -5, top: 10 } };
  const before = structuredClone(legacy);
  const result = instantiateRegionTemplate(legacy, { x: 100, y: 200 }, grid(60), { legacyTemplateGridSize: 140 });
  assert.deepEqual(result.shapes[0], { type: 'circle', x: 160, y: 80, radius: 1440 });
  assert.deepEqual(result.elevation, legacy.elevation);
  assert.deepEqual(legacy, before);
});

test('legacy migration preserves all metadata and is idempotent', () => {
  const legacy = { name: 'Aura', shapes: [{ type: 'circle', x: 140, y: -280, radius: 3360 }],
    elevation: { bottom: null, top: 15, topInclusive: true }, behaviors: [{ _id: 'retain', system: { keep: 1 } }],
    flags: { other: { keep: true }, [MODULE_ID]: { custom: 'keep', geometry: { custom: 'keep too' } } } };
  const before = structuredClone(legacy);
  const result = migrateLegacyTemplate(legacy, grid(140));
  assert.deepEqual(result.shapes[0], { type: 'circle', x: 5, y: -10, radius: 120 });
  assert.deepEqual(marker(result), { custom: 'keep too', version: 2, units: 'distance' });
  assert.deepEqual(result.elevation, legacy.elevation);
  assert.deepEqual(result.behaviors, legacy.behaviors);
  assert.deepEqual(migrateLegacyTemplate(result, grid(31)), result);
  assert.deepEqual(legacy, before);
});

test('legacy polygons with unrecoverable absolute pivots require re-saving from their source scene', () => {
  const legacy = { shapes: [{ type: 'polygon', points: [0, 0, 280, 0, 280, 280], origin: { x: 640, y: 640 }, rotation: 90 }] };
  assert.throws(() => migrateLegacyTemplate(legacy, grid(140)), /Re-save.*source scene/);
  assert.throws(() => instantiateRegionTemplate(legacy, center, grid(60), { legacyTemplateGridSize: 140 }), /Re-save.*source scene/);
  assert.doesNotThrow(() => instantiateRegionTemplate(legacy, center, grid(60)));
});

test('invalid geometry and unsupported formats fail explicitly', () => {
  for (const factor of [0, -1, NaN, Infinity]) assert.throws(() => scaleShapes([], factor));
  assert.throws(() => scaleShape({ type: 'circle', x: 1, y: 2, radius: NaN }, 2));
  assert.throws(() => scaleShape({ type: 'polygon', points: [1, 2, 3] }, 2));
  assert.throws(() => scaleShape({ type: 'future', x: 1 }, 2), /Unsupported/);
  assert.throws(() => buildRegionTemplate({ shapes: [{ type: 'future', x: 1 }] }, center, grid(140)), /Unsupported/);
  assert.throws(() => buildRegionTemplate({ shapes: [{ type: 'future', x: 1 }] }, center, { size: 140, distance: 0 }), /Unsupported/);
  const template = { shapes: [], flags: { [MODULE_ID]: { geometry: { version: 3, units: 'distance' } } } };
  assert.throws(() => instantiateRegionTemplate(template, center, grid(60)), /version/);
  assert.throws(() => migrateLegacyTemplate(template, grid(140)), /version/);
  template.flags[MODULE_ID].geometry = { version: 2, units: 'distance' };
  assert.throws(() => instantiateRegionTemplate(template, center, { size: 60, distance: 0 }), /destination/);
  template.flags[MODULE_ID].geometry.units = 'cells';
  assert.throws(() => instantiateRegionTemplate(template, center, grid(60)), /units/);
});

test('Foundry shape type enumeration is honored when supplied', () => {
  const prior = globalThis.CONST;
  try {
    globalThis.CONST = { REGION_SHAPE_TYPES: { CIRCLE: 'circle', ELLIPSE: 'ellipse', RECTANGLE: 'rectangle', POLYGON: 'polygon' } };
    for (const type of Object.values(CONST.REGION_SHAPE_TYPES)) {
      const shape = { type, x: 0, y: 0, radius: 1, radiusX: 1, radiusY: 1, width: 1, height: 1, points: [0, 0, 1, 1] };
      assert.equal(scaleShape(shape, 2).type, type);
    }
    globalThis.CONST.REGION_SHAPE_TYPES = { FUTURE: 'future' };
    assert.throws(() => scaleShape({ type: 'future' }, 2), /Unsupported/);
  } finally { globalThis.CONST = prior; }
});

test('pixel ratios require finite positive size and distance', () => {
  assert.equal(pixelsPerDistance(grid(140)), 28);
  for (const value of [undefined, { size: 0, distance: 5 }, { size: Infinity, distance: 5 }, { size: 100, distance: -5 }]) {
    assert.equal(pixelsPerDistance(value), null);
  }
});
