/**
 * Backend for the two Jira screens (UI Kit). The screens call these with
 * invoke() from @forge/bridge. The issue and project come from Jira's own
 * context, not from anything the browser sends.
 */
import ResolverModule from '@forge/resolver';
import { NeedsAuthenticationError } from '@forge/api';
import { buildCatalog, buildItemView, buildOverview, parseLabelTasks } from './allergens.js';
import { fetchItems } from './jira.js';
import { lookupOwners } from './owners.js';
import { loadSampleMenu } from './sample.js';

// @forge/resolver is an older (CommonJS) package. Depending on how the code is
// bundled, the class arrives either directly or under `.default`.
const Resolver = ResolverModule.default ?? ResolverModule;
const resolver = new Resolver();

async function loadProject(context) {
  const projectKey = context.extension?.project?.key;
  if (!projectKey) throw new Error('Could not tell which Jira project this is.');
  const issues = await fetchItems(projectKey);
  return { catalog: buildCatalog(issues), tasks: parseLabelTasks(issues) };
}

/** Returns data, or { error } so the screen can show a clear message. */
async function safely(task) {
  try {
    return await task();
  } catch (error) {
    if (error instanceof NeedsAuthenticationError) throw error;
    console.error(error);
    return { error: error.message };
  }
}

resolver.define('getItemView', ({ context }) =>
  safely(async () => {
    const { catalog, tasks } = await loadProject(context);
    return buildItemView(catalog, tasks, context.extension?.issue?.key);
  })
);

resolver.define('getOverview', ({ context }) =>
  safely(async () => {
    const { catalog, tasks } = await loadProject(context);
    return buildOverview(catalog, tasks);
  })
);

// Separate from getItemView, so a Teamwork Graph problem never hides the allergen check.
resolver.define('getDishOwners', ({ context }) =>
  safely(async () => {
    const { catalog } = await loadProject(context);
    const issueKey = context.extension?.issue?.key;
    const item = [...catalog.values()].find((i) => i.keys.includes(issueKey));
    if (!item?.kinds.has('dish')) return { dishes: [] };
    return lookupOwners([{ dish: item.name, workItem: issueKey }]);
  })
);

// Lets people try the app from the overview page, even on sites without Rovo.
resolver.define('loadSampleMenu', ({ context }) =>
  safely(async () => {
    const projectKey = context.extension?.project?.key;
    if (!projectKey) throw new Error('Could not tell which Jira project this is.');
    return loadSampleMenu(projectKey);
  })
);

export const handler = resolver.getDefinitions();
