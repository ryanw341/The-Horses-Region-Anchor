import { MODULE_ID } from './settings.js';

export const FLAG_ORDER = 'stackOrder';
const path = `flags.${MODULE_ID}.${FLAG_ORDER}`;
const savedOrder = region => region.flags?.[MODULE_ID]?.[FLAG_ORDER];

export function regionOrder(region) {
  const value = savedOrder(region);
  return Number.isFinite(value) ? value : 0;
}

export function hasRegionOrder(regions) {
  return Array.from(regions).some(region => Number.isFinite(savedOrder(region)));
}

/** Saved display order, with elevation and input order as stable tie breakers. */
export function orderedRegions(regions) {
  return Array.from(regions).sort((a, b) => (regionOrder(a) - regionOrder(b))
    || ((a.top ?? a.elevation?.top ?? Infinity) - (b.top ?? b.elevation?.top ?? Infinity))
    || ((a.bottom ?? a.elevation?.bottom ?? -Infinity) - (b.bottom ?? b.elevation?.bottom ?? -Infinity)));
}

/** Move across the next overlapping region, skipping unrelated regions elsewhere. */
export function buildOrderUpdates(regions, regionId, direction, overlapIds, { preserveInputOrder = false } = {}) {
  if (!['up', 'down'].includes(direction)) return [];
  const ordered = preserveInputOrder ? Array.from(regions) : orderedRegions(regions);
  const from = ordered.findIndex(region => region.id === regionId);
  const overlap = new Set(overlapIds);
  if (from < 0 || !overlap.has(regionId)) return [];
  const step = direction === 'up' ? 1 : -1;
  let to = from + step;
  while (to >= 0 && to < ordered.length && !overlap.has(ordered[to].id)) to += step;
  if (to < 0 || to >= ordered.length) return [];
  const [region] = ordered.splice(from, 1);
  ordered.splice(to, 0, region);
  return ordered.flatMap((document, rank) => savedOrder(document) === rank
    ? [] : [{ _id: document.id, [path]: rank }]);
}

/** Screen overlap deliberately ignores elevation, but respects holes and visibility. */
export function overlappingRegions(placeables, point) {
  return Array.from(placeables).filter(region => {
    if (!(region.visible ?? region.isVisible) || region.renderable === false || region.isAnimating
      || region.isPreview || region.destroyed || region._destroyed) return false;
    const tree = region.animationState?.polygonTree ?? region.document?.polygonTree;
    return !!tree?.testPoint(point);
  });
}
