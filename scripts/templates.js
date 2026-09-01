/*
 * Region templates for The Horse's Region Anchor.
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
 * Like shapes.js, this file is free of Foundry API calls so it can be tested
 * directly. Pass it plain data from `regionDoc.toObject()`.
 */

import { translateShapes } from './shapes.js';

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
 * Capture an anchored region as a template positioned relative to its token.
 *
 * @param {Object} regionData Plain region data from regionDoc.toObject()
 * @param {{x: number, y: number}} center The anchored token's centre
 * @returns {Object} A template describing the region relative to the token
 */
export function buildRegionTemplate(regionData, center) {
  return {
    name: regionData.name,
    color: regionData.color,
    visibility: regionData.visibility,
    elevation: {
      bottom: regionData.elevation?.bottom ?? null,
      top: regionData.elevation?.top ?? null
    },
    shapes: translateShapes(regionData.shapes, -center.x, -center.y),
    // Behaviours are what make a region do anything, so they travel with it.
    behaviors: (regionData.behaviors ?? []).map(withoutId)
  };
}

/**
 * Turn a template back into region creation data around a given token centre.
 *
 * @param {Object} template A template from buildRegionTemplate()
 * @param {{x: number, y: number}} center The new token's centre
 * @returns {Object} Region data ready for createEmbeddedDocuments
 */
export function instantiateRegionTemplate(template, center) {
  return {
    name: template.name,
    color: template.color,
    visibility: template.visibility,
    elevation: {
      bottom: template.elevation?.bottom ?? null,
      top: template.elevation?.top ?? null
    },
    shapes: translateShapes(template.shapes, center.x, center.y),
    behaviors: (template.behaviors ?? []).map(withoutId)
  };
}
