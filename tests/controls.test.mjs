import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { RegionControls } from '../scripts/controls.js';
import { MODULE_ID } from '../scripts/settings.js';

function region(id, order, extra = {}) {
  return {
    id, visible: true, renderable: true, zIndex: 0,
    document: {
      id, name: id, parent: { id: 'scene' },
      flags: order === undefined ? {} : { [MODULE_ID]: { stackOrder: order } },
      polygonTree: { testPoint: () => true },
    },
    ...extra,
  };
}

function install(objects, previews = [], configPreviews = []) {
  const layer = {
    active: true, placeables: objects,
    objects: { children: objects, sortDirty: false },
    preview: { children: previews, sortDirty: false },
    _configPreview: { children: configPreviews, sortDirty: false },
    _highlights: { children: [], sortDirty: false },
  };
  for (const [collection, parent] of [[objects, layer.objects], [previews, layer.preview],
    [configPreviews, layer._configPreview]]) {
    for (const object of collection) {
      object.layer = layer;
      object.parent = parent;
      layer._highlights.children.push({ region: object, zIndex: object.zIndex, parent: layer._highlights });
    }
  }
  globalThis.canvas = {
    ready: true, regions: layer, controls: { ruler: { active: false } },
    scene: { id: 'scene', regions: { contents: objects.map(object => object.document) } },
    app: { view: { focus() {} } },
  };
  return layer;
}

beforeEach(() => {
  globalThis.game = { user: { isGM: true } };
  globalThis.ui = { controls: { tool: { name: 'select' } }, notifications: { error() {}, warn() {} } };
  install([]);
});

test('unconfigured scenes retain native display ordering and highlights', () => {
  const native = region('native', undefined, { zIndex: 21 });
  const layer = install([native]);
  const controls = new RegionControls();
  controls.syncOrder();
  controls.applyOrder(native);
  assert.equal(native.zIndex, 21);
  assert.equal(layer._highlights.children[0].zIndex, 21);
  assert.equal(layer.objects.sortDirty, false);
});

test('saved order survives native state refreshes without accumulating offsets', () => {
  const bottom = region('bottom', 10, { controlled: true });
  const top = region('top', 50);
  install([top, bottom]);
  const controls = new RegionControls();
  controls.syncOrder();
  assert.ok(top.zIndex > bottom.zIndex);
  const initialTopIndex = top.zIndex;
  for (let i = 0; i < 3; i++) controls.applyOrder(top);
  assert.equal(top.zIndex, initialTopIndex);
  top.hover = true;
  top.zIndex = 1; // Foundry's native state refresh executes before the hook.
  controls.applyOrder(top);
  assert.ok(top.zIndex > bottom.zIndex);
  top.hover = false;
  controls.applyOrder(top);
  assert.equal(top.zIndex, initialTopIndex);
});

test('only the matching highlight mesh is reordered and both containers are invalidated', () => {
  const bottom = region('bottom', 0);
  const top = region('top', 1, { controlled: true });
  const layer = install([bottom, top]);
  const controls = new RegionControls();
  controls.syncOrder();
  const bottomMesh = layer._highlights.children.find(mesh => mesh.region === bottom);
  const topMesh = layer._highlights.children.find(mesh => mesh.region === top);
  bottomMesh.zIndex = 19;
  layer.objects.sortDirty = false;
  layer._highlights.sortDirty = false;
  controls.applyOrder(top);
  assert.equal(topMesh.zIndex, top.zIndex);
  assert.equal(bottomMesh.zIndex, 19);
  assert.equal(layer.objects.sortDirty, true);
  assert.equal(layer._highlights.sortDirty, true);
});

test('drag previews and configuration previews remain above every saved region fill', () => {
  const bottom = region('bottom', 0);
  const top = region('top', 1, { controlled: true });
  const preview = region('preview', undefined, { isPreview: true, zIndex: 3 });
  const configPreview = region('config-preview', undefined, { isPreview: true, zIndex: 3 });
  const layer = install([bottom, top], [preview], [configPreview]);
  const controls = new RegionControls();
  controls.syncOrder();
  for (const object of [preview, configPreview]) {
    assert.ok(object.zIndex > top.zIndex, `${object.id} is above regular regions`);
    assert.equal(layer._highlights.children.find(mesh => mesh.region === object).zIndex, object.zIndex);
  }
});

test('removing the final saved order restores native state and preview highlights', () => {
  const first = region('first', 0, { hover: true });
  const second = region('second', 1, { controlled: true });
  const preview = region('preview', undefined, { isPreview: true, zIndex: 3 });
  const layer = install([first, second], [preview]);
  const controls = new RegionControls();
  controls.syncOrder();
  first.document.flags = {};
  second.document.flags = {};
  controls.syncOrder();
  assert.equal(controls.ranks.size, 0);
  assert.equal(first.zIndex, 1);
  assert.equal(second.zIndex, 2);
  assert.equal(preview.zIndex, 3);
  assert.deepEqual(layer._highlights.children.map(mesh => mesh.zIndex), [1, 2, 3]);
});

test('refresh hook reapplies saved order after core resets zIndex', () => {
  const handlers = new Map();
  globalThis.Hooks = { on(name, callback) { handlers.set(name, callback); } };
  const first = region('first', 0);
  const second = region('second', 1);
  install([first, second]);
  const controls = new RegionControls();
  controls.registerHooks();
  controls.syncOrder();
  second.controlled = true;
  second.zIndex = 2;
  handlers.get('refreshRegion')(second, { refreshState: true });
  assert.ok(second.zIndex > first.zIndex);
  assert.equal(second.layer._highlights.children.find(mesh => mesh.region === second).zIndex, second.zIndex);
});

test('picker is GM-only and requires the Region selection tool with no active gesture', () => {
  const controls = new RegionControls();
  assert.equal(controls.canOpen(), true);
  const cases = [
    [game.user, 'isGM', false], [canvas, 'ready', false], [canvas.regions, 'active', false],
    [ui.controls.tool, 'name', 'rectangle'], [canvas.regions, '_placementContext', {}],
    [canvas.regions.preview, 'children', [{}]], [canvas.controls.ruler, 'active', true],
  ];
  for (const [object, key, value] of cases) {
    const old = object[key];
    object[key] = value;
    assert.equal(controls.canOpen(), false, `blocks ${key}`);
    object[key] = old;
  }
});

test('first reorder starts from the visible native stack, including controlled regions', async () => {
  const first = region('first');
  const selected = region('selected', undefined, { controlled: true });
  const last = region('last');
  install([first, selected, last]);
  const controls = new RegionControls();
  controls.point = { x: 1, y: 1 };
  controls.renderMenu = () => {};
  assert.deepEqual(controls.candidates().map(object => object.id), ['selected', 'last', 'first']);
  const writes = [];
  canvas.scene.updateEmbeddedDocuments = async (type, updates) => {
    assert.equal(type, 'Region');
    writes.push(...updates);
    for (const update of updates) {
      const document = canvas.scene.regions.contents.find(document => document.id === update._id);
      document.flags = { [MODULE_ID]: { stackOrder: update[`flags.${MODULE_ID}.stackOrder`] } };
    }
  };
  await controls.act('down', selected.id);
  assert.equal(writes.length, 3);
  assert.deepEqual(controls.candidates().map(object => object.id), ['last', 'selected', 'first']);
  assert.ok(last.zIndex > selected.zIndex);
});

test('saved picker order remains stable when the lower region is hovered or selected', () => {
  const bottom = region('bottom', 0, { controlled: true, hover: true });
  const top = region('top', 1);
  install([top, bottom]);
  const controls = new RegionControls();
  controls.point = { x: 1, y: 1 };
  assert.deepEqual(controls.candidates().map(object => object.id), ['top', 'bottom']);
});

test('failed selection keeps the picker open and does not claim focus on the canvas', async () => {
  let controlCalls = 0;
  let focusCalls = 0;
  const blocked = region('blocked', undefined, { control() { controlCalls++; return false; } });
  install([blocked]);
  canvas.app.view.focus = () => focusCalls++;
  const controls = new RegionControls();
  controls.point = { x: 1, y: 1 };
  const menu = { remove() {} };
  controls.menu = menu;
  controls.renderMenu = () => {};
  await controls.act('select', blocked.id);
  assert.equal(controlCalls, 1);
  assert.equal(controls.menu, menu);
  assert.equal(focusCalls, 0);
});

test('locked regions cannot be selected or reordered through action callbacks', async () => {
  let calls = 0;
  const locked = region('locked', 0, { control() { calls++; return true; } });
  locked.document.locked = true;
  install([locked, region('other', 1)]);
  canvas.scene.updateEmbeddedDocuments = () => { calls++; };
  const controls = new RegionControls();
  controls.point = { x: 1, y: 1 };
  controls.renderMenu = () => {};
  await controls.act('select', locked.id);
  await controls.act('up', locked.id);
  assert.equal(calls, 0);
});
