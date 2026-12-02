/**
 * Functions the Rovo agent (and MCP tools) can call.
 * Each one matches an action in manifest.yml.
 */
import { NeedsAuthenticationError } from '@forge/api';
import {
  applyChange,
  applyRecipeChange,
  buildCatalog,
  checkMenu,
  describeDish,
  describeLabelText,
  findAffectedDishes,
  findDishesWithAllergen,
  ownerLine,
  hasChangeToday,
  hasRecipeChangeToday,
  parseLabelTasks,
  pendingLabelTasks,
  planIngredientChange,
  planLabelTasks,
  planMenuItem,
  planRecipeChange,
  planRecipeTasks,
  planNoAllergens,
  selectTasksToComplete,
  slugify,
} from './allergens.js';
import { addComment, createItems, fetchItems, moveToDone, updateLabels } from './jira.js';
import { lookupOwners } from './owners.js';
import { loadSampleMenu } from './sample.js';

/**
 * The agent fills in inputs, so they are checked before use. If no project key
 * is given, the project the user is looking at is used.
 */
function readProjectKey(payload) {
  const key = String(payload.projectKey || payload.context?.jira?.projectKey || '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+$/.test(key)) {
    throw new Error('A valid Jira project key is needed, for example ALG.');
  }
  return key;
}

/** Runs an action and turns any failure into a clear, cautious answer. */
async function safely(task) {
  try {
    return await task();
  } catch (error) {
    // Forge must receive this error so it can ask the user to allow access.
    if (error instanceof NeedsAuthenticationError) throw error;
    console.error(error);
    return {
      error: error.message,
      note: 'The action did not finish. Do not assume any dish is unaffected.',
    };
  }
}

/** Reads the project once and returns both the menu and the label tasks. */
async function loadProject(payload) {
  const projectKey = readProjectKey(payload);
  const issues = await fetchItems(projectKey);
  return { projectKey, catalog: buildCatalog(issues), tasks: parseLabelTasks(issues) };
}

// ----- Read-only actions ---------------------------------------------------

export function affectedDishes(payload) {
  return safely(async () => {
    const { catalog } = await loadProject(payload);
    return findAffectedDishes(catalog, payload.ingredientName);
  });
}

export function dishAllergens(payload) {
  return safely(async () => {
    const { catalog } = await loadProject(payload);
    return describeDish(catalog, payload.dishName);
  });
}

export function dishesWithAllergen(payload) {
  return safely(async () => {
    const { catalog } = await loadProject(payload);
    return findDishesWithAllergen(catalog, payload.allergen);
  });
}

export function checkMenuRecords(payload) {
  return safely(async () => {
    const { catalog } = await loadProject(payload);
    return checkMenu(catalog);
  });
}

/** Answers "Who should be told about this change?" using Teamwork Graph teams. */
export function whoToNotify(payload) {
  return safely(async () => {
    const { catalog } = await loadProject(payload);

    let dishList;
    if (payload.ingredientName) {
      const result = findAffectedDishes(catalog, payload.ingredientName);
      if (!result.found) return { found: false, message: result.message };
      dishList = result.affectedDishes.map(({ dish, workItem }) => ({ dish, workItem }));
      // A changed dish is affected itself.
      const item = catalog.get(slugify(payload.ingredientName));
      if (item?.kinds.has('dish')) dishList.unshift({ dish: item.name, workItem: item.keys[0] });
    } else if (payload.dishName) {
      const item = catalog.get(slugify(payload.dishName));
      if (!item) return { found: false, message: `No record called "${payload.dishName}".` };
      dishList = [{ dish: item.name, workItem: item.keys[0] }];
    } else {
      return { found: false, message: 'Say which ingredient changed, or which dish.' };
    }
    if (dishList.length === 0) {
      return { found: true, dishes: [], message: 'No recorded dish uses it, so there is nobody to tell.' };
    }

    const result = await lookupOwners(dishList);
    return {
      found: true,
      ...result,
      note:
        'Owners come from Jira; teams come from Atlassian Teamwork Graph and include only teams you can see. ' +
        'If a dish has no team, tell its owner directly.',
    };
  });
}

export function listPendingLabelTasks(payload) {
  return safely(async () => {
    const { tasks } = await loadProject(payload);
    return pendingLabelTasks(tasks);
  });
}

// ----- Actions that change Jira --------------------------------------------

export function loadSampleData(payload) {
  return safely(async () => loadSampleMenu(readProjectKey(payload)));
}

/**
 * Adds each dish's owner and teams to its label task description. This is extra
 * help only: if Teamwork Graph or the owner lookup fails, the tasks are still created.
 * @returns the teams to tell (possibly empty)
 */
async function attachOwners(toCreate, warnings) {
  if (!toCreate.length) return [];
  try {
    const owners = await lookupOwners(toCreate.map(({ dish, workItem }) => ({ dish, workItem })));
    const byDish = new Map(owners.dishes.map((row) => [row.dish, row]));
    for (const task of toCreate) {
      // Keep the two closing lines of the description last.
      task.description.splice(task.description.length - 2, 0, ownerLine(byDish.get(task.dish)));
    }
    if (owners.teamLookupFailures.length) {
      warnings.push('Some team information from Teamwork Graph could not be loaded.');
    }
    return owners.teamsToNotify;
  } catch (error) {
    console.error(error);
    warnings.push('Dish owners and teams could not be loaded, so the tasks do not name them.');
    return [];
  }
}

/**
 * Records that an ingredient or sauce gained or lost an allergen, then creates
 * one label update task for every dish that uses it.
 */
export function recordIngredientChange(payload) {
  return safely(async () => {
    const { projectKey, catalog, tasks } = await loadProject(payload);
    const plan = planIngredientChange(
      catalog,
      payload.ingredientName,
      payload.allergen,
      payload.change
    );
    if (!plan.ok) return { changed: false, message: plan.message, knownItems: plan.knownItems };

    const { item } = plan;
    const workItem = item.keys[0];
    const warnings = [];

    if (plan.noChange) {
      // If the same change was recorded earlier today but stopped halfway,
      // create any label tasks that are still missing. Otherwise do nothing.
      if (!hasChangeToday(tasks, plan)) {
        return {
          changed: false,
          message:
            plan.change === 'add'
              ? `${plan.allergen} is already recorded for ${item.name} (${workItem}). Nothing was changed.`
              : `${plan.allergen} is not recorded for ${item.name} (${workItem}). Nothing was changed.`,
        };
      }
      warnings.push('The record was already updated earlier today. Only missing label tasks were created.');
    } else {
      await updateLabels(workItem, plan.addLabels, plan.removeLabels);
      try {
        const verb = plan.change === 'add' ? 'added' : 'removed';
        await addComment(workItem, [
          `Allergen change recorded by Allergen Change Checker: ${plan.allergen} ${verb}.`,
          'Label update tasks were created for the affected dishes.',
        ]);
      } catch (error) {
        warnings.push('The change was recorded, but the history comment could not be added.');
      }
      const after = applyChange(catalog, plan).get(item.slug);
      if (after.allergens.size === 0 && !after.declaredNone && after.contains.size === 0) {
        warnings.push(
          `${item.name} now has no allergen information, so its dishes show UNKNOWN. ` +
            'If a person confirms it adds no allergens, add the label allergen-none.'
        );
      }
    }

    // Use the changed data in memory: Jira search can take a few seconds to update.
    const catalogAfter = applyChange(catalog, plan);
    const { toCreate, alreadyExist } = planLabelTasks(catalogAfter, plan, tasks);

    const teamsToNotify = await attachOwners(toCreate, warnings);
    const { created, errors } = toCreate.length
      ? await createItems(projectKey, toCreate)
      : { created: [], errors: [] };

    if (errors.length) {
      warnings.push(
        `${errors.length} label task(s) could not be created. Run the same change again today to create only the missing ones.`
      );
    }

    return {
      changed: !plan.noChange,
      record: `${item.name} (${workItem})`,
      change: `${plan.change} ${plan.allergen}`,
      labelTasksCreated: created.map((task) => ({ dish: task.dish, workItem: task.key })),
      labelTasksAlreadyExisting: alreadyExist,
      teamsToNotify,
      affectedDishCount: created.length + alreadyExist.length + errors.length,
      warnings,
      note: 'A person must check each dish and update its label. The app does not confirm that food is safe.',
    };
  });
}

/** Marks label update tasks as done after a person has updated the label. */
export function completeLabelTask(payload) {
  return safely(async () => {
    const { tasks } = await loadProject(payload);
    const selection = selectTasksToComplete(tasks, {
      dishName: payload.dishName,
      taskKey: payload.taskKey,
    });
    if (!selection.ok) return { completed: [], message: selection.message };

    const completed = [];
    const failed = [];
    for (const task of selection.tasks) {
      try {
        const status = await moveToDone(task.key);
        completed.push({ workItem: task.key, summary: task.summary, status });
      } catch (error) {
        failed.push({ workItem: task.key, reason: error.message });
      }
    }
    return { completed, failed };
  });
}

/** Adds one ingredient, sauce or dish to the menu. */
export function addMenuItem(payload) {
  return safely(async () => {
    const { projectKey, catalog } = await loadProject(payload);
    const plan = planMenuItem(catalog, {
      name: payload.name,
      kind: payload.kind,
      allergens: payload.allergens,
      noAllergens: payload.noAllergens,
      contains: payload.contains,
    });
    if (!plan.ok) return { created: false, message: plan.message };

    const { created } = await createItems(projectKey, [{ summary: plan.summary, labels: plan.labels }]);
    if (!created.length) {
      return { created: false, message: `Jira could not create "${plan.summary}".` };
    }
    return {
      created: true,
      record: `${plan.summary} (${created[0].key})`,
      labels: plan.labels,
      warnings: plan.warnings,
      note: 'Wait a few seconds before asking about this item, while Jira indexes it.',
    };
  });
}

/**
 * Records that a person confirmed an item itself adds no allergens,
 * which fixes an UNKNOWN result caused by missing information.
 */
export function confirmNoAllergens(payload) {
  return safely(async () => {
    const { catalog } = await loadProject(payload);
    const plan = planNoAllergens(catalog, payload.ingredientName);
    if (!plan.ok) return { changed: false, message: plan.message, knownItems: plan.knownItems };

    const workItem = plan.item.keys[0];
    if (plan.noChange) {
      return {
        changed: false,
        message: `${plan.item.name} (${workItem}) is already confirmed to add no allergens.`,
      };
    }

    await updateLabels(workItem, plan.addLabels, []);
    const warnings = [];
    try {
      await addComment(workItem, [
        'Confirmed by a person, through Allergen Change Checker, that this item itself adds none of the 10 allergen groups.',
      ]);
    } catch (error) {
      warnings.push('The change was recorded, but the history comment could not be added.');
    }
    return {
      changed: true,
      record: `${plan.item.name} (${workItem})`,
      dishesNowComplete: plan.dishesNowComplete,
      dishesStillIncomplete: plan.dishesStillIncomplete,
      warnings,
      note: 'This records what a person confirmed. The app did not check the food itself.',
    };
  });
}

/** Answers "What wording goes on the label for this dish?" */
export function dishLabelText(payload) {
  return safely(async () => {
    const { catalog } = await loadProject(payload);
    return describeLabelText(catalog, payload.dishName);
  });
}

/**
 * Records that an ingredient, sauce or dish gained or lost a part (a recipe change),
 * then creates one label update task for every dish that uses it.
 */
export function recordRecipeChange(payload) {
  return safely(async () => {
    const { projectKey, catalog, tasks } = await loadProject(payload);
    const plan = planRecipeChange(catalog, payload.itemName, payload.partName, payload.change);
    if (!plan.ok) return { changed: false, message: plan.message, knownItems: plan.knownItems };

    const { item } = plan;
    const workItem = item.keys[0];
    const partName = plan.part?.name ?? payload.partName;
    const warnings = [];

    if (plan.noChange) {
      // If the same change was recorded earlier today but stopped halfway,
      // create any label tasks that are still missing. Otherwise do nothing.
      if (!hasRecipeChangeToday(tasks, plan)) {
        return {
          changed: false,
          message:
            plan.change === 'add'
              ? `${partName} is already part of ${item.name} (${workItem}). Nothing was changed.`
              : `${partName} is not part of ${item.name} (${workItem}). Nothing was changed.`,
        };
      }
      warnings.push('The recipe was already updated earlier today. Only missing label tasks were created.');
    } else {
      await updateLabels(workItem, plan.addLabels, plan.removeLabels);
      try {
        const verb = plan.change === 'add' ? 'added to' : 'removed from';
        await addComment(workItem, [
          `Recipe change recorded by Allergen Change Checker: ${partName} ${verb} ${item.name}.`,
          'Label update tasks were created for the affected dishes.',
        ]);
      } catch (error) {
        warnings.push('The change was recorded, but the history comment could not be added.');
      }
    }

    // Use the changed data in memory: Jira search can take a few seconds to update.
    const catalogAfter = applyRecipeChange(catalog, plan);
    const { toCreate, alreadyExist } = planRecipeTasks(catalog, catalogAfter, plan, tasks);
    const teamsToNotify = await attachOwners(toCreate, warnings);
    const { created, errors } = toCreate.length
      ? await createItems(projectKey, toCreate)
      : { created: [], errors: [] };

    if (errors.length) {
      warnings.push(
        `${errors.length} label task(s) could not be created. Run the same change again today to create only the missing ones.`
      );
    }

    return {
      changed: !plan.noChange,
      record: `${item.name} (${workItem})`,
      change: `${plan.change} ${partName}`,
      labelTasksCreated: created.map((task) => ({ dish: task.dish, workItem: task.key })),
      labelTasksAlreadyExisting: alreadyExist,
      teamsToNotify,
      affectedDishCount: created.length + alreadyExist.length + errors.length,
      warnings,
      note: 'A person must check each dish and update its label. The app does not confirm that food is safe.',
    };
  });
}
