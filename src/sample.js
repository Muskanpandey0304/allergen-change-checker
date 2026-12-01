/**
 * Creates the made-up sample menu in a project. Used by the agent action and by
 * the button on the Allergen overview page, so the app can be tried without Rovo.
 */
import { slugify } from './allergens.js';
import { createItems, fetchItems } from './jira.js';
import { SAMPLE_ITEMS } from './sample-data.js';

export async function loadSampleMenu(projectKey) {
  // Skip anything already there, so running this twice creates no duplicates.
  const existing = new Set((await fetchItems(projectKey)).map((i) => slugify(i.summary)));
  const missing = SAMPLE_ITEMS.filter((item) => !existing.has(slugify(item.summary)));

  if (missing.length === 0) {
    return {
      created: 0,
      message: `The sample menu is already in ${projectKey}. Nothing was created.`,
    };
  }
  const { created, errors } = await createItems(projectKey, missing);
  return {
    created: created.length,
    message: `Created ${created.length} of ${missing.length} sample work items in ${projectKey}.`,
    alreadyThere: SAMPLE_ITEMS.length - missing.length,
    failed: errors.length,
    note: 'All sample data is made up. Wait a few seconds before searching, while Jira indexes the new work items.',
  };
}
