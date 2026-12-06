/*
 * Region templates for The Horses Region Controls.
 *
 * A template is a snapshot of an anchored region stored on the *token*
 * document, with every shape recorded relative to the token's centre rather
 * than in absolute canvas coordinates.
 *
 * Storing it on the token is what makes duplication work: Foundry carries a
 * token's flags through copy/paste and through an actor's prototype token, so a
 * pasted token — or one dragged out of the sidebar — arrives already describing
 * the regions it should have, and the module recreates them around it.
 *
 * Storing shapes relative to the centre is what keeps templates cheap: a token
 * walking across the scene does not change its region's shape relative to
 * itself, so ordinary movement never invalidates a template. Only genuine edits
 * to the region do.
 *
 * Both functions copy the region wholesale and transform only the few fields
 * that need it. An earlier version listed the fields to copy instead, which
 * quietly dropped everything not on the list — region opacity among them — and
 * would have dropped any field a later core version added. Copying everything
 * and naming the exceptions is the safer direction.
 *
 * Like shapes.js, this file is free of Foundry API calls so it can be tested
 * directly. Pass it plain data from `regionDoc.toObject()`.
 */

import { MODULE_ID } from './settings.js';
import { translateShapes } from './shapes.js';
import { pixelsPerDistance, scaleShapes } from './template-geometry.js';

/**
 * Strip the _id from a document's data so it can be re-created cleanly rather
 * than colliding with the document it was copied from.
 * @param {Object} data Document data
 * @returns {Object} The same data without its _id
 */
function withoutId(data) {
  const { _id, ...rest } = data ?? {};
  return rest;
}

/**
 * Drop this module's own flags while preserving every other module's.
 *
 * A captured region carries an anchor flag pointing at the token it was copied
 * from, which must not travel to the duplicate. Other modules may have stored
 * their own configuration on the region, and that should survive.
 *
 * @param {Object} flags A document's flags
 * @returns {Object} The flags without this module's entry
 */
function withoutOwnFlags(flags) {
  const { [MODULE_ID]: _ours, ...rest } = flags ?? {};
  return rest;
}

/**
 * Normalise an elevation band, preserving the nulls that mean "unbounded".
 * @param {Object} [elevation] Region elevation band
 * @returns {{bottom: ?number, top: ?number}} Normalised band
 */
function normalizeElevation(elevation) {
  return {
    ...elevation,
    bottom: elevation?.bottom ?? null,
    top: elevation?.top ?? null
  };
}

/** Polygon rotation origins are scene coordinates too. This affects templates only. */
function translateTemplateShapes(shapes, dx, dy) {
  return translateShapes(shapes, dx, dy).map(shape => {
    if (shape?.type !== 'polygon' || shape.origin == null) return shape;
    return { ...shape, origin: { ...shape.origin, x: shape.origin.x + dx, y: shape.origin.y + dy } };
  });
}

/**
 * Capture an anchored region as a template positioned relative to its token.
 *
 * @param {Object} regionData Plain region data from regionDoc.toObject()
 * @param {{x: number, y: number}} center The anchored token's centre
 * @param {Object} [sourceGrid] Source scene grid with size in pixels and distance in scene units
 * @returns {Object} A template describing the region relative to the token
 */
export function buildRegionTemplate(regionData, center, sourceGrid) {
  const { _id, shapes, behaviors, flags, elevation, ...rest } = regionData ?? {};
  const pxPerUnit = pixelsPerDistance(sourceGrid);
  const relative = translateTemplateShapes(shapes, -center.x, -center.y);
  return {
    // Everything the region carries — colour, opacity, visibility, locked
    // state, and whatever else the core schema holds — comes along untouched.
    ...rest,
    elevation: normalizeElevation(elevation),
    shapes: scaleShapes(relative, pxPerUnit ? 1 / pxPerUnit : 1),
    // Behaviours are what make a region do anything, so they travel with it.
    behaviors: (behaviors ?? []).map(withoutId),
    flags: {
      ...withoutOwnFlags(flags),
      [MODULE_ID]: { geometry: { version: 2, units: pxPerUnit ? 'distance' : 'px' } }
    }
  };
}

/** Convert explicitly assumed legacy pixels without altering any other template data. */
export function migrateLegacyTemplate(template, sourceGrid) {
  const version = template?.flags?.[MODULE_ID]?.geometry?.version;
  if (version === 2) return template;
  if (version != null && version !== 1) throw new Error(`Unsupported region template geometry version: ${version}.`);
  if (template?.shapes?.some(shape => shape?.type === 'polygon' && shape.origin != null)) {
    throw new Error('This legacy polygon has an absolute rotation origin. Re-save it from its source scene; the original token center cannot be recovered.');
  }
  const pxPerUnit = pixelsPerDistance(sourceGrid);
  if (!pxPerUnit) throw new Error('Legacy template conversion requires a positive grid size and grid distance.');
  return {
    ...template,
    shapes: scaleShapes(template?.shapes, 1 / pxPerUnit),
    flags: {
      ...template?.flags,
      [MODULE_ID]: {
        ...template?.flags?.[MODULE_ID],
        geometry: { ...template?.flags?.[MODULE_ID]?.geometry, version: 2, units: 'distance' }
      }
    }
  };
}

/**
 * Turn a template back into region creation data around a given token centre.
 *
 * @param {Object} template A template from buildRegionTemplate()
 * @param {{x: number, y: number}} center The new token's centre
 * @param {Object} [destinationGrid] Destination scene grid
 * @param {Object} [options] Explicit assumptions for unversioned templates
 * @returns {Object} Region data ready for createEmbeddedDocuments
 */
export function instantiateRegionTemplate(template, center, destinationGrid, {
  legacyTemplateGridSize = null, legacyTemplateGridDistance = 5
} = {}) {
  const { _id, shapes, behaviors, flags, elevation, ...rest } = template ?? {};
  const geometry = flags?.[MODULE_ID]?.geometry;
  let converted = shapes;
  let round = false;
  if (geometry?.version === 2) {
    if (geometry.units === 'distance') {
      const pxPerUnit = pixelsPerDistance(destinationGrid);
      if (!pxPerUnit) throw new Error('Distance-based region templates require a positive destination grid size and distance.');
      converted = scaleShapes(shapes, pxPerUnit);
    } else if (geometry.units !== 'px') throw new Error(`Unsupported region template geometry units: ${geometry.units}.`);
    round = true;
  } else if (geometry?.version == null || geometry.version === 1) {
    if (legacyTemplateGridSize != null && legacyTemplateGridSize !== '') {
      const normalized = migrateLegacyTemplate(template, { size: legacyTemplateGridSize, distance: legacyTemplateGridDistance });
      return instantiateRegionTemplate(normalized, center, destinationGrid);
    }
    // Unversioned templates without an explicit assumption retain the old
    // pixel behavior, including fractional coordinates, without guessing.
  } else throw new Error(`Unsupported region template geometry version: ${geometry.version}.`);
  const translated = round
    ? translateTemplateShapes(converted, center.x, center.y)
    : translateShapes(converted, center.x, center.y);
  return {
    ...rest,
    elevation: round ? normalizeElevation(elevation) : { bottom: elevation?.bottom ?? null, top: elevation?.top ?? null },
    shapes: round ? scaleShapes(translated, 1, { round: true }) : translated,
    behaviors: (behaviors ?? []).map(withoutId),
    flags: withoutOwnFlags(flags)
  };
}
