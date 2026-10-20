/*
 * Pure geometry helpers for The Horses Region Controls.
 *
 * Nothing in this file touches the Foundry API, so it can be exercised
 * directly by the node test suite in tests/. Everything here works on plain
 * objects — call `regionDoc.toObject().shapes` to get plain shape data out of
 * a RegionDocument before handing it to these functions.
 */

/**
 * Translate a single region shape by a pixel offset.
 *
 * Region shapes store absolute canvas coordinates, so "moving" a region means
 * rewriting every shape's coordinates. Rectangles, circles and ellipses carry
 * an origin point; polygons carry a flat [x0, y0, x1, y1, ...] point list.
 *
 * @param {Object} shape Plain region shape data
 * @param {number} dx Horizontal offset in pixels
 * @param {number} dy Vertical offset in pixels
 * @returns {Object} A new shape object, translated
 */
export function translateShape(shape, dx, dy) {
  if (!shape || typeof shape !== 'object') return shape;
  switch (shape.type) {
    case 'rectangle':
    case 'circle':
    case 'ellipse':
      return { ...shape, x: shape.x + dx, y: shape.y + dy };
    case 'polygon':
      return {
        ...shape,
        points: (shape.points ?? []).map((value, i) => (i % 2 === 0 ? value + dx : value + dy))
      };
    default:
      // Unknown shape type from a newer core or another module: leave it be
      // rather than corrupting coordinates we do not understand.
      return { ...shape };
  }
}

/**
 * Translate every shape in a region by a pixel offset.
 * @param {Object[]} shapes Plain region shape data
 * @param {number} dx Horizontal offset in pixels
 * @param {number} dy Vertical offset in pixels
 * @returns {Object[]} New array of translated shapes
 */
export function translateShapes(shapes, dx, dy) {
  return (shapes ?? []).map(shape => translateShape(shape, dx, dy));
}

/**
 * Compute the centre point of a token in scene pixel coordinates.
 *
 * A TokenDocument stores its top-left corner in pixels and its size in grid
 * squares, so the centre depends on the scene's grid dimensions.
 *
 * @param {{x: number, y: number, width: number, height: number}} token Token document data
 * @param {number} gridSizeX Grid width in pixels
 * @param {number} gridSizeY Grid height in pixels
 * @returns {{x: number, y: number}} Centre point
 */
export function tokenCenter(token, gridSizeX, gridSizeY) {
  return {
    x: token.x + (token.width * gridSizeX) / 2,
    y: token.y + (token.height * gridSizeY) / 2
  };
}

/**
 * Shift a region's elevation band by a vertical offset, preserving the `null`
 * sentinels that mean "unbounded" in either direction.
 * @param {{bottom: ?number, top: ?number}} elevation Region elevation band
 * @param {number} delta Elevation units to shift by
 * @returns {{bottom: ?number, top: ?number}} New elevation band
 */
export function shiftElevation(elevation, delta) {
  const bottom = elevation?.bottom ?? null;
  const top = elevation?.top ?? null;
  return {
    bottom: bottom === null ? null : bottom + delta,
    top: top === null ? null : top + delta
  };
}

/**
 * Decide whether a movement is large enough to be worth a database write.
 * Guards against no-op token updates that touch x/y without changing them.
 * @param {number} dx Horizontal offset in pixels
 * @param {number} dy Vertical offset in pixels
 * @param {number} dz Elevation offset
 * @returns {boolean} True if the anchored region needs updating
 */
export function isSignificantDelta(dx, dy, dz = 0) {
  return Math.abs(dx) >= 0.01 || Math.abs(dy) >= 0.01 || Math.abs(dz) >= 0.01;
}
