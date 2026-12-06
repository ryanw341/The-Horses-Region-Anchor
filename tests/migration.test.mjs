import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { migrateTemplates } from '../scripts/migration.js';
import { MODULE_ID, FLAG_TEMPLATES } from '../scripts/settings.js';

const PATH = `prototypeToken.flags.${MODULE_ID}.${FLAG_TEMPLATES}`;
let state;
let originalInfo;
let originalError;

beforeEach(() => {
  state = { writes: [], logs: [], errors: [], settings: { legacyTemplateGridSize: null, legacyTemplateGridDistance: 5 } };
  globalThis.game = {
    user: { id: 'gm', isGM: true }, actors: new Map(),
    settings: { get(moduleId, name) { assert.equal(moduleId, MODULE_ID); return state.settings[name]; } }
  };
  originalInfo = console.info;
  originalError = console.error;
  console.info = (...args) => state.logs.push(args);
  console.error = (...args) => state.errors.push(args);
});

afterEach(() => { console.info = originalInfo; console.error = originalError; });

function legacy(overrides = {}) {
  return {
    name: 'Synapse', opacity: 0.3, elevation: { bottom: -5, top: null },
    shapes: [{ type: 'circle', x: 280, y: -140, radius: 3360, hole: false }],
    behaviors: [{ _id: 'behavior', type: 'executeMacro', system: { uuid: 'Macro.abc' } }],
    flags: { external: { intact: true }, [MODULE_ID]: { custom: 'preserved' } },
    ...overrides
  };
}

function actor(id, templates, { getFlag = true, fail = false } = {}) {
  const document = { id, name: `Actor ${id}`,
    prototypeToken: { flags: { [MODULE_ID]: { regions: templates, unrelated: true }, external: { keep: true } } },
    async update(changes) {
      state.writes.push({ id, changes: structuredClone(changes) });
      if (fail) throw new Error('Actor update failed');
      assert.deepEqual(Object.keys(changes), [PATH]);
      this.prototypeToken.flags[MODULE_ID].regions = structuredClone(changes[PATH]);
      return this;
    }
  };
  if (getFlag) document.prototypeToken.getFlag = function (moduleId, key) { return this.flags[moduleId]?.[key]; };
  game.actors.set(id, document);
  return document;
}

test('migrates every world actor with legacy templates and preserves complete non-geometry data', async () => {
  const source = legacy();
  const savedSource = structuredClone(source);
  const first = actor('one', [source]);
  actor('two', [legacy({ name: 'Second aura' })], { getFlag: false });
  const empty = actor('empty', []);
  const beforeEmpty = structuredClone(empty.prototypeToken.flags);
  const result = await migrateTemplates({ assumeGridSize: 140 });
  assert.equal(result.actorsScanned, 3);
  assert.equal(result.actorsUpdated, 2);
  assert.equal(result.templatesMigrated, 2);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(state.writes.map(write => write.id), ['one', 'two']);
  const migrated = first.prototypeToken.flags[MODULE_ID].regions[0];
  assert.deepEqual(migrated.shapes[0], { type: 'circle', x: 10, y: -5, radius: 120, hole: false });
  assert.deepEqual(migrated.flags[MODULE_ID], { custom: 'preserved', geometry: { version: 2, units: 'distance' } });
  assert.deepEqual(migrated.flags.external, source.flags.external);
  assert.deepEqual(migrated.elevation, source.elevation);
  assert.deepEqual(migrated.behaviors, source.behaviors);
  assert.equal(migrated.opacity, source.opacity);
  assert.deepEqual(source, savedSource, 'input template and nested data must not be mutated');
  assert.deepEqual(empty.prototypeToken.flags, beforeEmpty);
  assert.equal(first.prototypeToken.flags[MODULE_ID].unrelated, true);
  assert.equal(state.logs.length, 3, 'every actor receives a summary');
  assert.equal(result.actors[0].before[0].shapes[0].radius, 3360);
  assert.equal(result.actors[0].after[0].shapes[0].radius, 120);
});

test('repeating migration is idempotent and never writes already-v2 distance or pixel templates', async () => {
  const version2 = legacy({ shapes: [{ type: 'circle', x: 0, y: 0, radius: 120 }],
    flags: { [MODULE_ID]: { geometry: { version: 2, units: 'distance' } } } });
  const pixels = legacy({ flags: { [MODULE_ID]: { geometry: { version: 2, units: 'px' } } } });
  const future = legacy({ flags: { [MODULE_ID]: { geometry: { version: 3, units: 'other' } } } });
  const document = actor('mixed', [legacy(), version2, pixels, future]);
  const onlyVersioned = actor('versioned', [version2, pixels]);
  await migrateTemplates({ assumeGridSize: 140 });
  const afterOnce = structuredClone(document.prototypeToken.flags);
  const second = await migrateTemplates({ assumeGridSize: 31, assumeGridDistance: 10 });
  assert.deepEqual(document.prototypeToken.flags, afterOnce);
  assert.deepEqual(onlyVersioned.prototypeToken.flags[MODULE_ID].regions, [version2, pixels]);
  assert.equal(state.writes.length, 1);
  assert.equal(second.actorsUpdated, 0);
  assert.equal(second.templatesMigrated, 0);
  assert.equal(second.templatesSkipped, 6);
  assert.deepEqual(document.prototypeToken.flags[MODULE_ID].regions.slice(1), [version2, pixels, future]);
});

test('explicit version-one geometry migrates once and preserves its other metadata', async () => {
  const template = legacy({ flags: { [MODULE_ID]: {
    geometry: { version: 1, units: 'px', note: 'legacy capture' }, custom: 'preserved'
  } } });
  const document = actor('explicit-v1', [template]);
  const first = await migrateTemplates({ assumeGridSize: 140 });
  const afterOnce = structuredClone(document.prototypeToken.flags);
  const second = await migrateTemplates({ assumeGridSize: 140 });
  assert.equal(first.templatesMigrated, 1);
  assert.equal(second.templatesMigrated, 0);
  assert.equal(second.templatesSkipped, 1);
  assert.equal(state.writes.length, 1);
  assert.deepEqual(document.prototypeToken.flags, afterOnce);
  assert.equal(afterOnce[MODULE_ID].regions[0].shapes[0].radius, 120);
  assert.deepEqual(afterOnce[MODULE_ID].regions[0].flags[MODULE_ID], {
    geometry: { version: 2, units: 'distance', note: 'legacy capture' }, custom: 'preserved'
  });
});

test('rejects players before reading settings or writing any actor', async () => {
  actor('one', [legacy()]);
  game.user.isGM = false;
  game.settings.get = () => { throw new Error('Settings should not be read'); };
  await assert.rejects(migrateTemplates({ assumeGridSize: 140 }), /Only a GM/);
  assert.deepEqual(state.writes, []);
});

test('requires a valid explicit or configured source grid before any writes', async () => {
  actor('one', [legacy()]);
  for (const value of [undefined, null, 0, -1, Infinity, NaN, '140', true]) {
    await assert.rejects(migrateTemplates({ assumeGridSize: value }), /assumeGridSize/);
  }
  for (const value of [null, 0, -5, Infinity, NaN, '5', true]) {
    await assert.rejects(migrateTemplates({ assumeGridSize: 140, assumeGridDistance: value }), /assumeGridDistance/);
  }
  assert.deepEqual(state.writes, []);
});

test('uses world assumptions when omitted and allows an explicit distance override', async () => {
  const document = actor('one', [legacy()]);
  state.settings.legacyTemplateGridSize = 140;
  state.settings.legacyTemplateGridDistance = 10;
  const result = await migrateTemplates();
  assert.equal(result.assumeGridSize, 140);
  assert.equal(result.assumeGridDistance, 10);
  assert.equal(document.prototypeToken.flags[MODULE_ID].regions[0].shapes[0].radius, 240);
  const second = actor('two', [legacy()]);
  await migrateTemplates({ assumeGridSize: 140, assumeGridDistance: 5 });
  assert.equal(second.prototypeToken.flags[MODULE_ID].regions[0].shapes[0].radius, 120);
});

test('one failed actor update is reported without mutating source or preventing other actors', async () => {
  const source = legacy();
  const before = structuredClone(source);
  const broken = actor('broken', [source], { fail: true });
  const good = actor('good', [legacy()]);
  const result = await migrateTemplates({ assumeGridSize: 140 });
  assert.equal(result.actorsUpdated, 1);
  assert.equal(result.templatesMigrated, 1);
  assert.deepEqual(result.errors, [{ actorId: 'broken', actorName: 'Actor broken', error: 'Actor update failed' }]);
  assert.equal(result.actors[0].status, 'failed');
  assert.equal(result.actors[0].after, null);
  assert.deepEqual(broken.prototypeToken.flags[MODULE_ID].regions, [before]);
  assert.deepEqual(source, before);
  assert.equal(good.prototypeToken.flags[MODULE_ID].regions[0].shapes[0].radius, 120);
  assert.equal(state.errors.length, 1);
});

test('invalid templates fail an actor atomically rather than partially rewriting its list', async () => {
  const source = [legacy(), null];
  const document = actor('invalid', source);
  actor('not-an-array', { unexpected: true });
  const result = await migrateTemplates({ assumeGridSize: 140 });
  assert.equal(result.errors.length, 2);
  assert.equal(result.actorsUpdated, 0);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(document.prototypeToken.flags[MODULE_ID].regions, source);
});

test('concurrent console invocations re-read migrated data and only write once', async () => {
  const document = actor('one', [legacy()]);
  const [first, second] = await Promise.all([
    migrateTemplates({ assumeGridSize: 140 }),
    migrateTemplates({ assumeGridSize: 140 })
  ]);
  assert.equal(first.templatesMigrated, 1);
  assert.equal(second.templatesMigrated, 0);
  assert.equal(state.writes.length, 1);
  assert.equal(document.prototypeToken.flags[MODULE_ID].regions[0].shapes[0].radius, 120);
});
