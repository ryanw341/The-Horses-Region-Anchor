import { MODULE_ID, FLAG_TEMPLATES } from './settings.js';
import { migrateLegacyTemplate } from './templates.js';

const LOG_PREFIX = 'The Horses Region Controls | Template migration';
let migrationQueue = Promise.resolve();

function positiveNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number. No templates were migrated.`);
  }
  return value;
}

function requireGM() {
  if (!game.user?.isGM) throw new Error('Only a GM can migrate region templates.');
}

function templateSummary(template) {
  return {
    name: template?.name ?? '',
    geometry: structuredClone(template?.flags?.[MODULE_ID]?.geometry ?? { version: 1, units: 'px' }),
    shapes: structuredClone(template?.shapes ?? []),
    elevation: structuredClone(template?.elevation ?? null)
  };
}

/**
 * Convert world actors' legacy prototype-token templates using an explicit
 * source grid assumption. Compendia and live scene documents are not touched.
 * Missing arguments use the corresponding legacy-template world settings.
 * V2 and future-version data, including v2 pixel templates, is never reinterpreted.
 *
 * @param {{assumeGridSize?: number, assumeGridDistance?: number}} [options]
 * @returns {Promise<Object>} Per-actor results, counts and any failed actors
 */
export async function migrateTemplates({ assumeGridSize, assumeGridDistance } = {}) {
  requireGM();
  const size = positiveNumber(assumeGridSize === undefined
    ? game.settings.get(MODULE_ID, 'legacyTemplateGridSize') : assumeGridSize, 'assumeGridSize');
  const distance = positiveNumber(assumeGridDistance === undefined
    ? (game.settings.get(MODULE_ID, 'legacyTemplateGridDistance') ?? 5) : assumeGridDistance, 'assumeGridDistance');

  const operation = migrationQueue.then(async () => {
    requireGM();
    const summary = {
      assumeGridSize: size, assumeGridDistance: distance,
      actorsScanned: 0, actorsUpdated: 0, templatesMigrated: 0, templatesSkipped: 0,
      actors: [], errors: []
    };
    for (const actor of game.actors.values()) {
      summary.actorsScanned++;
      const row = { actorId: actor.id, actorName: actor.name, status: 'unchanged', migrated: 0, skipped: 0,
        before: [], after: [] };
      try {
        const source = actor.prototypeToken?.getFlag?.(MODULE_ID, FLAG_TEMPLATES)
          ?? actor.prototypeToken?.flags?.[MODULE_ID]?.[FLAG_TEMPLATES] ?? [];
        if (!Array.isArray(source)) throw new Error('Stored region templates are not an array.');
        // Work on an independent copy: a failed conversion/update must not alter
        // the actor document or leak partially converted templates to callers.
        const templates = structuredClone(source);
        row.before = templates.map(templateSummary);
        let candidates = 0;
        const converted = templates.map(template => {
          if (!template || typeof template !== 'object' || Array.isArray(template)) {
            throw new Error('A stored region template is not an object.');
          }
          const version = template.flags?.[MODULE_ID]?.geometry?.version;
          if (version != null && version !== 1) {
            row.skipped++;
            return template;
          }
          candidates++;
          return migrateLegacyTemplate(template, { size, distance });
        });
        if (candidates) {
          await actor.update({ [`prototypeToken.flags.${MODULE_ID}.${FLAG_TEMPLATES}`]: converted });
          row.status = 'updated';
          row.migrated = candidates;
          summary.actorsUpdated++;
          summary.templatesMigrated += candidates;
        }
        row.after = converted.map(templateSummary);
        console.info(LOG_PREFIX, row);
      } catch (error) {
        row.status = 'failed';
        row.error = error.message ?? String(error);
        // A failed actor update has no claimed successful after-state.
        row.after = null;
        summary.errors.push({ actorId: actor.id, actorName: actor.name, error: row.error });
        console.error(LOG_PREFIX, row);
      }
      summary.templatesSkipped += row.skipped;
      summary.actors.push(row);
    }
    return summary;
  });
  // Serialize local console invocations, including a retry after a rejection.
  // Each run re-reads actor data after the previous run has finished writing.
  migrationQueue = operation.catch(() => undefined);
  return operation;
}
