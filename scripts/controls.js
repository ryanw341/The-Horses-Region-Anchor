import { MODULE_ID } from './settings.js';
import { buildOrderUpdates, hasRegionOrder, orderedRegions, overlappingRegions } from './ordering.js';

/** GM overlap picker and persistent display order. No Region prototypes are replaced. */
export class RegionControls {
  ranks = new Map();
  menu = null;
  busy = false;

  registerHooks() {
    Hooks.on('canvasReady', () => this.attach());
    Hooks.on('canvasTearDown', () => this.detach());
    Hooks.on('drawRegion', region => {
      if (!region.isPreview) this.syncOrder();
    });
    Hooks.on('refreshRegion', region => this.applyOrder(region));
    for (const hook of ['hoverRegion', 'controlRegion']) {
      Hooks.on(hook, () => { if (this.menu) queueMicrotask(() => this.renderMenu()); });
    }
    for (const hook of ['createRegion', 'updateRegion', 'deleteRegion']) {
      Hooks.on(hook, region => {
        if (region.parent?.id !== canvas.scene?.id) return;
        // A batch of updates needs only one recomputation.
        if (this.queued) return;
        this.queued = true;
        queueMicrotask(() => {
          this.queued = false;
          this.syncOrder();
          this.renderMenu();
        });
      });
    }
    Hooks.on('deactivateRegionLayer', () => { this.press = null; this.close(); });
  }

  syncOrder() {
    const documents = canvas.scene?.regions?.contents ?? [];
    const previouslyOrdered = this.ranks.size > 0;
    this.ranks = hasRegionOrder(documents)
      ? new Map(orderedRegions(documents).map((region, rank) => [region.id, rank])) : new Map();
    for (const region of canvas.regions?.placeables ?? []) this.applyOrder(region, previouslyOrdered);
    for (const region of canvas.regions?.preview?.children ?? []) this.applyOrder(region, previouslyOrdered);
    for (const region of canvas.regions?._configPreview?.children ?? []) this.applyOrder(region, previouslyOrdered);
  }

  applyOrder(region, restore = false) {
    if (!region || region.destroyed || region._destroyed) return;
    if (!(region.isPreview ? this.ranks.size : this.ranks.has(region.id)) && !restore) return;
    // Derive state every time: refreshRegion also runs without a state refresh.
    const state = region.isPreview ? 3 : region.controlled ? 2 : region.hover ? 1 : 0;
    const rank = region.isPreview ? this.ranks.size : this.ranks.get(region.id) ?? 0;
    region.zIndex = rank * 4 + state;
    if (region.parent) region.parent.sortDirty = true;
    // Foundry draws region fills in a separate container. Keep their order in sync
    // with the placeables used for pointer hit testing (v13 and v14).
    for (const mesh of region.layer?._highlights?.children ?? []) {
      if (mesh.region !== region) continue;
      mesh.zIndex = region.zIndex;
      if (mesh.parent) mesh.parent.sortDirty = true;
    }
  }

  canOpen() {
    return !!(game.user?.isGM && canvas.ready && canvas.regions?.active
      && ui.controls?.tool?.name === 'select'
      && !canvas.regions._placementContext
      && !canvas.regions.preview?.children?.length
      && !canvas.controls?.ruler?.active);
  }

  attach() {
    this.detach();
    this.syncOrder();
    if (!game.user?.isGM) return;
    const view = canvas.app?.view;
    if (!view) return;
    this.listeners = new AbortController();
    const options = { signal: this.listeners.signal };
    view.addEventListener('pointerdown', event => {
      this.close();
      this.press = event.button === 2 && this.canOpen()
        ? { x: event.clientX, y: event.clientY, id: event.pointerId, scene: canvas.scene.id, moved: false } : null;
    }, options);
    window.addEventListener('pointermove', event => {
      if (this.press?.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > 5) this.press.moved = true;
    }, options);
    window.addEventListener('pointerup', event => {
      const press = this.press;
      this.press = null;
      if (!press || press.id !== event.pointerId || event.button !== 2 || press.moved || event.target !== view
        || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) return;
      queueMicrotask(() => {
        if (!this.canOpen() || press.scene !== canvas.scene.id) return;
        const point = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
        this.open(point, event.clientX, event.clientY);
      });
    }, options);
    // Never stop propagation: Foundry also uses contextmenu to cancel drawing.
    view.addEventListener('contextmenu', event => {
      if (this.canOpen()) event.preventDefault();
    }, options);
    window.addEventListener('pointercancel', () => { this.press = null; }, options);
    window.addEventListener('blur', () => { this.press = null; this.close(); }, options);
    window.addEventListener('resize', () => this.close(), options);
    document.addEventListener('pointerdown', event => {
      if (this.menu && !this.menu.contains(event.target)) this.close();
    }, options);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !this.menu) return;
      event.preventDefault();
      event.stopPropagation();
      this.close();
      view.focus();
    }, { ...options, capture: true });
  }

  detach() {
    this.listeners?.abort();
    this.listeners = null;
    this.press = null;
    this.close();
    this.ranks.clear();
  }

  candidates() {
    if (!this.point || !this.canOpen()) return [];
    const objects = overlappingRegions(canvas.regions.placeables, this.point);
    const byId = new Map(objects.map(region => [region.id, region]));
    return this.sceneOrder().reverse().filter(region => byId.has(region.id)).map(region => byId.get(region.id));
  }

  sceneOrder() {
    const documents = canvas.scene?.regions?.contents ?? [];
    if (hasRegionOrder(documents)) return orderedRegions(documents);
    // Before the first reorder, honor the actual native stack, including control
    // and hover. Region documents don't expose the same elevation getters across
    // all Foundry versions, so mirror the layer's comparator rather than guessing.
    const objects = Array.from(canvas.regions?.objects?.children ?? canvas.regions?.placeables ?? [])
      .filter(region => !region.isPreview && !region.destroyed && !region._destroyed);
    const state = region => region.controlled ? 2 : region.hover ? 1 : 0;
    objects.sort((a, b) => (state(a) - state(b)) || (a.document.top - b.document.top)
      || (a.document.bottom - b.document.bottom));
    const included = new Set(objects.map(region => region.id));
    return [...objects.map(region => region.document), ...documents.filter(region => !included.has(region.id))];
  }

  open(point, x, y) {
    this.close();
    this.point = point;
    if (!this.candidates().length) return;
    this.position = { x, y };
    this.menu = document.createElement('section');
    this.menu.className = 'horses-region-controls';
    this.menu.setAttribute('role', 'dialog');
    this.menu.setAttribute('aria-label', 'Region stacking controls');
    document.body.append(this.menu);
    this.menu.addEventListener('click', event => {
      const button = event.target.closest('button[data-action]');
      if (button && !button.disabled) void this.act(button.dataset.action, button.dataset.regionId);
    });
    this.renderMenu();
    this.menu?.querySelector('button')?.focus();
  }

  renderMenu() {
    if (!this.menu) return;
    const candidates = this.candidates();
    if (!candidates.length) return this.close();
    const active = this.menu.contains(document.activeElement) ? document.activeElement?.dataset : null;
    const focus = active ? { action: active.action, id: active.regionId } : null;
    this.menu.replaceChildren();
    const header = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = `Regions here (${candidates.length})`;
    header.append(title, this.button('close', null, '×', 'Close'));
    this.menu.append(header);
    const hint = document.createElement('p');
    hint.textContent = 'Front to back. Select a name, or use arrows to change stacking.';
    this.menu.append(hint);
    const list = document.createElement('div');
    list.className = 'region-stack-list';
    candidates.forEach((region, index) => {
      const row = document.createElement('div');
      row.className = 'region-stack-row';
      const locked = !!region.document.locked;
      const select = this.button('select', region.id, region.document.name || 'Unnamed region',
        locked ? 'Region is locked. Unlock it in its configuration first.' : 'Select this region');
      select.className = 'region-stack-name';
      select.setAttribute('aria-pressed', String(!!region.controlled));
      select.disabled ||= locked;
      row.append(select,
        this.button('up', region.id, '↑', 'Move above the next overlapping region', index === 0 || locked),
        this.button('down', region.id, '↓', 'Move below the next overlapping region', index === candidates.length - 1 || locked),
        this.button('configure', region.id, '⚙', 'Configure this region'));
      list.append(row);
    });
    this.menu.append(list);
    const note = document.createElement('p');
    note.textContent = 'Stacking is saved for the scene. Elevation and behaviors stay the same.';
    this.menu.append(note);
    this.menu.style.left = `${Math.max(8, Math.min(this.position.x, window.innerWidth - this.menu.offsetWidth - 8))}px`;
    this.menu.style.top = `${Math.max(8, Math.min(this.position.y, window.innerHeight - this.menu.offsetHeight - 8))}px`;
    if (focus) Array.from(this.menu.querySelectorAll('button')).find(button =>
      button.dataset.action === focus.action && button.dataset.regionId === focus.id && !button.disabled)?.focus();
  }

  button(action, id, label, title, disabled = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action;
    if (id) button.dataset.regionId = id;
    button.textContent = label;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.disabled = disabled || this.busy;
    return button;
  }

  async act(action, id) {
    if (action === 'close') return this.close();
    if (this.busy || !this.canOpen()) return;
    const region = this.candidates().find(region => region.id === id);
    if (!region) return this.renderMenu();
    try {
      if (action === 'configure') {
        this.close();
        return await region.document.sheet.render(true);
      }
      if (region.document.locked) return;
      if (action === 'select') {
        if (!region.control({ releaseOthers: true })) {
          ui.notifications.warn('That region cannot be selected right now. Try again after its animation or edit finishes.');
          return;
        }
        this.close();
        canvas.app.view.focus();
        return;
      }
      const updates = buildOrderUpdates(this.sceneOrder(), id, action,
        this.candidates().map(region => region.id), { preserveInputOrder: true });
      if (!updates.length) return;
      this.busy = true;
      this.renderMenu();
      // Scene-local order is intentionally absent from portable anchor templates.
      await canvas.scene.updateEmbeddedDocuments('Region', updates, { [MODULE_ID]: { sync: true } });
      this.syncOrder();
    } catch (error) {
      console.error('The Horses Region Controls | Region control failed', error);
      ui.notifications.error(`Region controls: ${error.message ?? error}`);
    } finally {
      this.busy = false;
      this.renderMenu();
    }
  }

  close() {
    this.menu?.remove();
    this.menu = null;
    this.point = null;
  }
}
