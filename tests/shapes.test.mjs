import test from 'node:test';
import assert from 'node:assert/strict';

import {
  translateShape,
  translateShapes,
  tokenCenter,
  shiftElevation,
  isSignificantDelta
} from '../scripts/shapes.js';

test('translates a rectangle by moving its origin', () => {
  const shape = { type: 'rectangle', x: 100, y: 200, width: 50, height: 60, rotation: 0 };
  assert.deepEqual(translateShape(shape, 10, -20), {
    type: 'rectangle', x: 110, y: 180, width: 50, height: 60, rotation: 0
  });
});

test('translates a circle without touching its radius', () => {
  const shape = { type: 'circle', x: 0, y: 0, radius: 75 };
  const moved = translateShape(shape, -30, 40);
  assert.equal(moved.x, -30);
  assert.equal(moved.y, 40);
  assert.equal(moved.radius, 75, 'radius must survive translation');
});

test('translates an ellipse without touching either radius', () => {
  const shape = { type: 'ellipse', x: 10, y: 10, radiusX: 40, radiusY: 20, rotation: 45 };
  const moved = translateShape(shape, 5, 5);
  assert.deepEqual(moved, { type: 'ellipse', x: 15, y: 15, radiusX: 40, radiusY: 20, rotation: 45 });
});

test('translates polygon points, applying dx to even indices and dy to odd', () => {
  const shape = { type: 'polygon', points: [0, 0, 100, 0, 100, 100, 0, 100] };
  const moved = translateShape(shape, 7, -3);
  assert.deepEqual(moved.points, [7, -3, 107, -3, 107, 97, 7, 97]);
});

test('preserves the hole flag when translating', () => {
  const shape = { type: 'circle', x: 0, y: 0, radius: 10, hole: true };
  assert.equal(translateShape(shape, 1, 1).hole, true);
});

test('leaves unknown shape types alone rather than corrupting them', () => {
  const shape = { type: 'somethingNew', foo: 1, x: 5 };
  const moved = translateShape(shape, 100, 100);
  assert.deepEqual(moved, shape);
  assert.notEqual(moved, shape, 'still returns a copy');
});

test('does not mutate the shape it was given', () => {
  const shape = { type: 'polygon', points: [0, 0, 10, 10] };
  translateShape(shape, 5, 5);
  assert.deepEqual(shape.points, [0, 0, 10, 10]);
});

test('translates every shape in a region', () => {
  const shapes = [
    { type: 'circle', x: 0, y: 0, radius: 10 },
    { type: 'polygon', points: [0, 0, 10, 10] }
  ];
  const moved = translateShapes(shapes, 100, 200);
  assert.equal(moved[0].x, 100);
  assert.equal(moved[0].y, 200);
  assert.deepEqual(moved[1].points, [100, 200, 110, 210]);
});

test('translateShapes tolerates a missing shapes array', () => {
  assert.deepEqual(translateShapes(undefined, 5, 5), []);
});

test('computes the centre of a 1x1 token on a 100px grid', () => {
  assert.deepEqual(tokenCenter({ x: 0, y: 0, width: 1, height: 1 }, 100, 100), { x: 50, y: 50 });
});

test('computes the centre of a large token', () => {
  assert.deepEqual(tokenCenter({ x: 200, y: 300, width: 3, height: 2 }, 100, 100), { x: 350, y: 400 });
});

test('honours non-square grids when centring a token', () => {
  assert.deepEqual(tokenCenter({ x: 0, y: 0, width: 1, height: 1 }, 100, 86), { x: 50, y: 43 });
});

test('shifts a bounded elevation band', () => {
  assert.deepEqual(shiftElevation({ bottom: 0, top: 10 }, 5), { bottom: 5, top: 15 });
});

test('keeps unbounded elevation ends unbounded', () => {
  assert.deepEqual(shiftElevation({ bottom: null, top: 10 }, 5), { bottom: null, top: 15 });
  assert.deepEqual(shiftElevation({ bottom: 0, top: null }, 5), { bottom: 5, top: null });
});

test('treats a missing elevation band as fully unbounded', () => {
  assert.deepEqual(shiftElevation(undefined, 5), { bottom: null, top: null });
});

test('ignores deltas too small to matter', () => {
  assert.equal(isSignificantDelta(0, 0), false);
  assert.equal(isSignificantDelta(0.001, -0.001), false);
});

test('reports deltas worth a database write', () => {
  assert.equal(isSignificantDelta(1, 0), true);
  assert.equal(isSignificantDelta(0, -1), true);
  assert.equal(isSignificantDelta(0, 0, 5), true, 'an elevation-only change still counts');
});
