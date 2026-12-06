import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { RegionAnchorManager } from '../scripts/anchors.js';
import { MODULE_ID, registerSettings } from '../scripts/settings.js';

let settings;
beforeEach(() => {
  settings = { materializeOnCreate: true, showNotifications: false,
    legacyTemplateGridSize: null, legacyTemplateGridDistance: 5 };
  globalThis.game = {
    user: { id: 'gm', isGM: true }, users: { activeGM: { id: 'gm' } },
    settings: { get: (_id, key) => settings[key] }
  };
});

function fixtures(size = 140, distance = 5) {
  const writes = [], creations = [], actorWrites = [];
  const scene = {
    id: 'source', grid: { size, distance }, regions: [], tokens: new Map(),
    async createEmbeddedDocuments(type, documents) {
      assert.equal(type, 'Region'); creations.push(...documents); return documents;
    }
  };
  const actor = { name: 'Synapse', prototypeToken: { flags: {} }, async update(data) {
    actorWrites.push(structuredClone(data));
    this.prototypeToken.flags[MODULE_ID] = { regions: data[`prototypeToken.flags.${MODULE_ID}.regions`] };
  } };
  const token = {
    id: 'token', name: 'Synapse', x: 280, y: 420, width: 1, height: 1, elevation: 10,
    parent: scene, baseActor: actor, flags: {},
    getFlag(module, key) { return this.flags[module]?.[key]; },
    async update(data) {
      writes.push(structuredClone(data));
      this.flags[MODULE_ID] = { regions: data[`flags.${MODULE_ID}.regions`] };
    }
  };
  scene.tokens.set(token.id, token);
  globalThis.canvas = { tokens: { controlled: [{ document: token }] } };
  const source = {
    _id: 'aura', name: '120 ft aura', opacity: 0.4,
    shapes: [{ type: 'circle', x: 350, y: 490, radius: 3360, hole: false }],
    elevation: { bottom: 10, top: 30, topInclusive: false }, behaviors: [],
    flags: { other: { preserve: 'yes' }, [MODULE_ID]: {
      anchor: { tokenId: token.id }, stackOrder: 5
    } }
  };
  const region = {
    id: source._id, parent: scene,
    getFlag(module, key) { return source.flags[module]?.[key]; },
    toObject: () => structuredClone(source)
  };
  scene.regions.push(region);
  return { scene, token, actor, source, writes, creations, actorWrites, manager: new RegionAnchorManager() };
}

test('save-to-actor captures source distance units and every drop uses its destination grid', async () => {
  const f = fixtures();
  const before = structuredClone(f.source);
  await f.manager.handleSaveToActorKey();
  const saved = f.actor.prototypeToken.flags[MODULE_ID].regions;
  assert.equal(saved[0].shapes[0].radius, 120);
  assert.equal(saved[0].shapes[0].x, 0);
  assert.deepEqual(saved[0].flags[MODULE_ID].geometry, { version: 2, units: 'distance' });
  assert.equal(f.actorWrites.length, 1);
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.source, before, 'saving never rewrites live region geometry');

  for (const [size, distance, expectedRadius] of [[140, 5, 3360], [60, 5, 1440], [31, 5, 744], [60, 10, 720]]) {
    const destination = fixtures(size, distance);
    destination.scene.regions = [];
    destination.token.flags[MODULE_ID] = { regions: structuredClone(saved) };
    await destination.manager.materializeTemplates(destination.token);
    const live = destination.creations[0];
    assert.equal(live.shapes[0].radius, expectedRadius);
    assert.equal(live.shapes[0].x, Math.round(destination.token.x + size / 2));
    assert.equal(live.shapes[0].y, Math.round(destination.token.y + size / 2));
    assert.deepEqual(live.elevation, before.elevation);
    assert.equal(live.opacity, 0.4);
    assert.deepEqual(live.flags.other, { preserve: 'yes' });
    assert.deepEqual(live.flags[MODULE_ID], { anchor: {
      tokenId: 'token', origin: { x: 280 + size / 2, y: 420 + size / 2 }, elevation: 10
    } });
    assert.deepEqual(destination.token.flags[MODULE_ID].regions, saved);
    assert.equal(destination.writes.length, 0);
  }
});

test('a secondary GM saves fresh live geometry instead of copying an old token flag', async () => {
  const f = fixtures();
  game.users.activeGM = { id: 'other-gm' };
  f.token.flags[MODULE_ID] = { regions: [{ name: 'stale', shapes: [] }] };
  await f.manager.handleSaveToActorKey();
  assert.equal(f.writes.length, 0, 'secondary GM does not rewrite token flags');
  const saved = f.actor.prototypeToken.flags[MODULE_ID].regions;
  assert.equal(saved[0].name, '120 ft aura');
  assert.equal(saved[0].shapes[0].radius, 120);
});

test('legacy materialization without an assumption retains the prior exact creation data', async () => {
  const f = fixtures(31);
  f.scene.regions = [];
  const template = { _id: 'old', name: 'old aura', elevation: { bottom: null, top: 20 },
    shapes: [{ type: 'circle', x: 12.25, y: -3.75, radius: 3360 }],
    behaviors: [{ _id: 'oldBehavior', type: 'executeMacro', system: { uuid: 'Macro.old' } }],
    flags: { other: { data: 5 }, [MODULE_ID]: { anchor: { tokenId: 'old' }, stackOrder: 7 } }
  };
  f.token.flags[MODULE_ID] = { regions: [structuredClone(template)] };
  await f.manager.materializeTemplates(f.token);
  const expected = { name: 'old aura', elevation: { bottom: null, top: 20 },
    shapes: [{ type: 'circle', x: 307.75, y: 431.75, radius: 3360 }],
    behaviors: [{ type: 'executeMacro', system: { uuid: 'Macro.old' } }],
    flags: { other: { data: 5 }, [MODULE_ID]: { anchor: {
      tokenId: 'token', origin: { x: 295.5, y: 435.5 }, elevation: 10
    } } }
  };
  assert.equal(JSON.stringify(f.creations[0]), JSON.stringify(expected));
  assert.deepEqual(f.token.flags[MODULE_ID].regions, [template]);
});

test('the world legacy source grid assumption rescales old templates without rewriting them', async () => {
  settings.legacyTemplateGridSize = 140;
  const f = fixtures(60, 10);
  f.scene.regions = [];
  const template = { name: 'old aura', shapes: [{ type: 'circle', x: 28, y: -56, radius: 3360 }] };
  f.token.flags[MODULE_ID] = { regions: [structuredClone(template)] };
  await f.manager.materializeTemplates(f.token);
  assert.deepEqual(f.creations[0].shapes, [{ type: 'circle', x: 316, y: 438, radius: 720 }]);
  assert.deepEqual(f.token.flags[MODULE_ID].regions, [template]);
});

test('legacy source grid settings are nullable and explicitly describe distance assumptions', () => {
  const registered = new Map();
  class NumberField { constructor(options) { this.options = options; } }
  globalThis.foundry = { data: { fields: { NumberField } } };
  game.settings.register = (module, key, config) => {
    assert.equal(module, MODULE_ID); registered.set(key, config);
  };
  registerSettings();
  const size = registered.get('legacyTemplateGridSize');
  assert.equal(size.default, null);
  assert.equal(size.scope, 'world');
  assert.equal(size.type.options.nullable, true);
  assert.equal(size.type.options.positive, true);
  assert.equal(registered.get('legacyTemplateGridDistance').default, 5);
});

test('ready exposes migration and scaling while preserving an existing API and socket wiring', async () => {
  const once = new Map(), listeners = [];
  globalThis.Hooks = { once(name, callback) { once.set(name, callback); } };
  const module = { api: { existing: true } };
  game.modules = new Map([[MODULE_ID, module]]);
  const received = [];
  game.regionAnchor = { onSocket: data => received.push(data) };
  game.socket = { on(channel, callback) { listeners.push({ channel, callback }); } };
  await import('../scripts/main.js');
  once.get('ready')();
  assert.equal(module.api.existing, true);
  assert.equal(typeof module.api.migrateTemplates, 'function');
  assert.equal(typeof module.api.scaleShapes, 'function');
  assert.deepEqual(module.api.scaleShapes([{ type: 'circle', x: 0, y: 0, radius: 140 }], 1 / 28),
    [{ type: 'circle', x: 0, y: 0, radius: 5 }]);
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].channel, `module.${MODULE_ID}`);
  listeners[0].callback({ type: 'sync' });
  assert.deepEqual(received, [{ type: 'sync' }]);
});
