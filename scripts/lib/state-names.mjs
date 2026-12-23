/**
 * States renamed since our map files and addresses were made. The slug (in page addresses, seat ids and
 * file names) keeps the old name, so links do not break; the name shown is the current one. The sources
 * for a renaming are on the state's record in data/in/regions/states.json.
 */
export const RENAMED = { kerala: 'Keralam' };

/** Current name → the slug the state had before it was renamed. */
const OLD_SLUG = Object.fromEntries(Object.entries(RENAMED).map(([slug, name]) => [name.toLowerCase(), slug]));

/** A renamed state's slug from its current name, or undefined for every other state. */
export const renamedSlug = name => OLD_SLUG[name.trim().toLowerCase()];
