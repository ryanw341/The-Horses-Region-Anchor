/* Geometry conversion for stored templates only. Live anchor movement stays in pixels. */

const GEOMETRY_FIELDS = {
  circle: ['x', 'y', 'radius'],
  ellipse: ['x', 'y', 'radiusX', 'radiusY'],
  rectangle: ['x', 'y', 'width', 'height'],
  polygon: ['points', 'origin']
};

/** Pixels per scene distance unit, or null when the grid has no usable scale. */
export function pixelsPerDistance(grid) {
  const size = grid?.size;
  const distance = grid?.distance;
  if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(distance) || distance <= 0) return null;
  const ratio = size / distance;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

/**
 * Scale pixel-valued fields, leaving type, rotation, hole and other data intact.
 * Stored distance values retain their precision; rounding is only for scene data.
 */
export function scaleShape(shape, factor, { round = false } = {}) {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error('Region geometry scale must be a positive finite number.');
  // Older cores expose a constant; v14 registers types on BaseShapeData.
  // Unsupported geometry is rejected, never scaled using guessed field names.
  const types = globalThis.CONST?.REGION_SHAPE_TYPES
    ? Object.values(CONST.REGION_SHAPE_TYPES)
    : Object.keys(globalThis.foundry?.data?.BaseShapeData?.TYPES ?? GEOMETRY_FIELDS);
  const fieldsByType = new Map(types.map(type => [type, GEOMETRY_FIELDS[type]]));
  const fields = fieldsByType.get(shape?.type);
  if (!fields) throw new Error(`Unsupported region shape type: ${shape?.type ?? '(missing)'}.`);
  const convert = value => {
    if (!Number.isFinite(value)) throw new Error(`Invalid ${shape.type} region geometry value.`);
    const result = value * factor;
    if (!Number.isFinite(result)) throw new Error('Scaled region geometry exceeds the supported numeric range.');
    return round ? Math.round(result) : result;
  };
  const result = { ...shape };
  for (const field of fields) {
    if (field === 'points') {
      if (!Array.isArray(shape.points) || shape.points.length % 2) throw new Error('Region polygon points must contain coordinate pairs.');
      result.points = shape.points.map(convert);
    } else if (field === 'origin') {
      if (shape.origin != null) result.origin = { ...shape.origin, x: convert(shape.origin.x), y: convert(shape.origin.y) };
    } else result[field] = convert(shape[field]);
  }
  return result;
}

/** Return new shapes with the same conversion used for saving and materializing. */
export function scaleShapes(shapes, factor, options) {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error('Region geometry scale must be a positive finite number.');
  if (shapes != null && !Array.isArray(shapes)) throw new Error('Region shapes must be an array.');
  return (shapes ?? []).map(shape => scaleShape(shape, factor, options));
}
