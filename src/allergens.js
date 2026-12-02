/**
 * Allergen logic. This file has NO Forge or Jira calls, so it can be tested
 * on any computer with `npm test`.
 *
 * How data is recorded on a Jira work item:
 *   Summary                 the item's name, for example "Satay sauce"
 *   label ingredient | sauce | dish      what kind of item it is
 *   label allergen-<name>   an allergen the item itself has
 *   label allergen-none     someone confirmed the item itself adds no allergen
 *   label contains-<slug>   the item is made with another item
 *                           (slug of "Satay sauce" is "satay-sauce")
 *
 * Label update tasks (created by the app) carry these labels:
 *   label-update            marks the work item as a label update task
 *   for-<dish slug>         the dish whose label must change
 *   change-<item>-<add|remove>-<allergen>-<YYYYMMDD>   the change that caused it
 *
 * Safety rule: when anything is missing or unclear, the answer is "unknown".
 * The code never states that a dish is free from an allergen.
 */

// The 10 allergen groups that can occur in vegetarian food, from the EU food labelling list.
export const ALLERGENS = [
  'celery', 'gluten', 'lupin', 'milk', 'mustard', 'peanuts', 'sesame', 'soya', 'sulphites', 'tree-nuts',
];

// Common words people use, mapped to the allergen group they mean.
const ALIASES = {
  peanut: 'peanuts', groundnut: 'peanuts', groundnuts: 'peanuts',
  dairy: 'milk', lactose: 'milk', cheese: 'milk', butter: 'milk', curd: 'milk', paneer: 'milk',
  wheat: 'gluten', barley: 'gluten', rye: 'gluten', oats: 'gluten',
  soy: 'soya', soybean: 'soya', soybeans: 'soya',
  'tree-nut': 'tree-nuts', treenuts: 'tree-nuts', almond: 'tree-nuts', almonds: 'tree-nuts',
  cashew: 'tree-nuts', cashews: 'tree-nuts', walnut: 'tree-nuts', walnuts: 'tree-nuts',
  pistachio: 'tree-nuts', pistachios: 'tree-nuts', hazelnut: 'tree-nuts', hazelnuts: 'tree-nuts',
  sulphite: 'sulphites', sulfite: 'sulphites', sulfites: 'sulphites',
  'sulphur-dioxide': 'sulphites', 'sulfur-dioxide': 'sulphites',
  'sesame-seeds': 'sesame', 'sesame-seed': 'sesame',
  'celery-root': 'celery', celeriac: 'celery',
  'mustard-seeds': 'mustard', 'mustard-seed': 'mustard',
};

// Words that could mean more than one group. The user must choose.
const AMBIGUOUS = {
  nut: 'peanuts or tree-nuts',
  nuts: 'peanuts or tree-nuts',
};

const KINDS = ['ingredient', 'sauce', 'dish'];
const LABEL_TASK = 'label-update';
const MAX_SLUG_IN_LABEL = 80; // Jira labels can be at most 255 characters

/** Turns a name into the form used inside labels: "Satay Sauce" -> "satay-sauce". */
export function slugify(name) {
  return String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    // Keep letters (including their accent marks) and numbers in any language.
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Turns what a person typed ("Peanut", "dairy") into one of the 10 groups.
 * @returns {{allergen: string|null, error?: string}}
 */
export function normaliseAllergen(text) {
  const slug = slugify(text).replace(/^allergen-/, '');
  if (ALLERGENS.includes(slug)) return { allergen: slug };
  if (ALIASES[slug]) return { allergen: ALIASES[slug] };
  if (AMBIGUOUS[slug]) {
    return { allergen: null, error: `"${text}" could mean ${AMBIGUOUS[slug]}. Please say which.` };
  }
  return {
    allergen: null,
    error: `"${text}" is not one of the allergen groups this app uses: ${ALLERGENS.join(', ')}.`,
  };
}

/**
 * Builds a lookup of items from Jira work items.
 * @param {{key: string, summary: string, labels: string[]}[]} issues
 * @returns {Map<string, object>} items by slug
 */
export function buildCatalog(issues) {
  const catalog = new Map();

  for (const issue of issues) {
    const rawLabels = issue.labels ?? [];
    const labels = rawLabels.map((label) => label.toLowerCase());

    // Work items without any of our labels (for example normal tasks) are ignored.
    const isRelevant = labels.some(
      (label) => KINDS.includes(label) || /^(allerg|contain)/.test(label)
    );
    const slug = slugify(issue.summary);
    if (!isRelevant || !slug) continue;

    const item = catalog.get(slug) ?? {
      slug,
      name: String(issue.summary).trim(),
      keys: [],
      rawLabels: [],
      kinds: new Set(),
      allergens: new Set(),
      declaredNone: false,
      contains: new Set(),
      badLabels: new Set(),
    };
    // Two work items with the same name are merged and reported as a problem.
    item.keys.push(issue.key);
    item.rawLabels.push(...rawLabels);

    for (const label of labels) {
      if (KINDS.includes(label)) {
        item.kinds.add(label);
      } else if (label === 'allergen-none') {
        item.declaredNone = true;
      } else if (label.startsWith('allergen-') && ALLERGENS.includes(label.slice(9))) {
        item.allergens.add(label.slice(9));
      } else if (label.startsWith('contains-') && slugify(label.slice(9))) {
        item.contains.add(slugify(label.slice(9)));
      } else if (/^(allerg|contain)/.test(label)) {
        // A typing mistake such as "allergen-peanut" must never be ignored.
        item.badLabels.add(label);
      }
    }
    catalog.set(slug, item);
  }
  return catalog;
}

/** Lists what is wrong with one item's own record. */
function ownProblems(item) {
  const problems = [];
  if (item.keys.length > 1) {
    problems.push(`"${item.name}" has more than one record (${item.keys.join(', ')}).`);
  }
  if (item.kinds.size === 0) {
    problems.push(`"${item.name}" has no ingredient, sauce or dish label.`);
  }
  for (const label of item.badLabels) {
    problems.push(`"${item.name}" has a label that is not recognised: ${label}.`);
  }
  if (item.declaredNone && item.allergens.size > 0) {
    problems.push(`"${item.name}" says both "allergen-none" and lists an allergen.`);
  }
  if (!item.declaredNone && item.allergens.size === 0 && item.contains.size === 0) {
    problems.push(`"${item.name}" has no allergen information.`);
  }
  return problems;
}

/** Finds items that contain themselves, directly or through other items. */
function findLoops(catalog, startSlug) {
  const loops = [];
  const finished = new Set();
  const path = [];

  function visit(slug) {
    if (path.includes(slug)) {
      const names = [...path.slice(path.indexOf(slug)), slug]
        .map((s) => catalog.get(s).name);
      loops.push(`These items contain each other in a loop: ${names.join(' > ')}.`);
      return;
    }
    if (finished.has(slug) || !catalog.has(slug)) return;
    path.push(slug);
    catalog.get(slug).contains.forEach(visit);
    path.pop();
    finished.add(slug);
  }

  visit(startSlug);
  return loops;
}

/**
 * Walks down from one item through everything it contains.
 * @returns {{allergens: {allergen: string, chain: string}[], problems: string[]}}
 */
export function evaluateItem(catalog, startSlug) {
  const found = new Map(); // allergen -> shortest chain of names
  const problems = [];
  const queue = [{ slug: startSlug, chain: [] }];
  const seen = new Set([startSlug]); // stops loops from running forever

  for (let i = 0; i < queue.length; i += 1) {
    const { slug, chain } = queue[i];
    const item = catalog.get(slug);

    if (!item) {
      problems.push(`"${slug}" is used (${chain.join(' > ')}) but has no record.`);
      continue;
    }
    const names = [...chain, item.name];
    problems.push(...ownProblems(item));

    for (const allergen of item.allergens) {
      if (!found.has(allergen)) found.set(allergen, names.join(' > '));
    }
    for (const child of item.contains) {
      if (!seen.has(child)) {
        seen.add(child);
        queue.push({ slug: child, chain: names });
      }
    }
  }
  problems.push(...findLoops(catalog, startSlug));

  const allergens = [...found]
    .map(([allergen, chain]) => ({ allergen, chain }))
    .sort((a, b) => a.allergen.localeCompare(b.allergen));
  return { allergens, problems: [...new Set(problems)] };
}

function dishes(catalog) {
  return [...catalog.values()]
    .filter((item) => item.kinds.has('dish'))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Answers "What allergens does this dish have?" */
export function describeDish(catalog, dishName) {
  const item = catalog.get(slugify(dishName));
  if (!item) {
    return {
      found: false,
      message: `No record called "${dishName}". Its allergens are UNKNOWN.`,
      knownDishes: dishes(catalog).map((d) => d.name),
    };
  }
  const { allergens, problems } = evaluateItem(catalog, item.slug);
  return {
    found: true,
    name: item.name,
    workItem: item.keys.join(', '),
    status: problems.length ? 'UNKNOWN - information is incomplete' : 'Records are complete',
    recordedAllergens: allergens,
    problems,
    note: 'Based only on recorded data. A person must confirm the label.',
  };
}

/** Answers "Which dishes use this ingredient or sauce?" */
export function findAffectedDishes(catalog, ingredientName) {
  const target = slugify(ingredientName);

  // Turn the "contains" links around: for each item, who uses it?
  const usedBy = new Map();
  for (const item of catalog.values()) {
    for (const child of item.contains) {
      if (!usedBy.has(child)) usedBy.set(child, []);
      usedBy.get(child).push(item.slug);
    }
  }

  if (!target || (!catalog.has(target) && !usedBy.has(target))) {
    return {
      found: false,
      message: `No ingredient called "${ingredientName}" is recorded. This does NOT show that no dish uses it.`,
      knownItems: [...catalog.values()].map((item) => item.name).sort(),
    };
  }

  const targetName = catalog.get(target)?.name ?? target;
  const queue = [{ slug: target, chain: [targetName] }];
  const seen = new Set([target]);
  const affectedDishes = [];
  const warnings = [];

  for (let i = 0; i < queue.length; i += 1) {
    for (const parentSlug of usedBy.get(queue[i].slug) ?? []) {
      if (seen.has(parentSlug)) continue;
      seen.add(parentSlug);

      const parent = catalog.get(parentSlug);
      const chain = [parent.name, ...queue[i].chain];
      queue.push({ slug: parentSlug, chain });

      if (parent.kinds.has('dish')) {
        affectedDishes.push({
          dish: parent.name,
          workItem: parent.keys.join(', '),
          chain: chain.join(' > '),
        });
      } else if (parent.kinds.size === 0) {
        warnings.push(`"${parent.name}" uses it but has no ingredient, sauce or dish label.`);
      }
    }
  }

  // A dish with gaps in its records might use the ingredient without showing it.
  const affected = new Set(affectedDishes.map((d) => d.dish));
  const dishesNotFullyChecked = [...catalog.values()]
    // Items with no kind label are included: they could be mislabelled dishes.
    .filter((item) => (item.kinds.has('dish') || item.kinds.size === 0) && !affected.has(item.name))
    .map((item) => ({ dish: item.name, problems: evaluateItem(catalog, item.slug).problems }))
    .filter((result) => result.problems.length > 0);

  return {
    found: true,
    ingredient: targetName,
    affectedDishes: affectedDishes.sort((a, b) => a.dish.localeCompare(b.dish)),
    dishesNotFullyChecked,
    warnings,
    note: 'Based only on recorded data. A person must confirm the result.',
  };
}

/** Answers "Which dishes have peanuts recorded?" */
export function findDishesWithAllergen(catalog, allergenText) {
  const { allergen, error } = normaliseAllergen(allergenText);
  if (!allergen) return { found: false, message: error };

  const withAllergen = [];
  const notFullyChecked = [];
  for (const dish of dishes(catalog)) {
    const { allergens, problems } = evaluateItem(catalog, dish.slug);
    const match = allergens.find((a) => a.allergen === allergen);
    if (match) {
      withAllergen.push({ dish: dish.name, workItem: dish.keys.join(', '), chain: match.chain });
    } else if (problems.length > 0) {
      // Not recorded, but the records have gaps, so it cannot be ruled out.
      notFullyChecked.push({ dish: dish.name, problems });
    }
  }
  return {
    found: true,
    allergen,
    dishesWithAllergenRecorded: withAllergen,
    dishesNotFullyChecked: notFullyChecked,
    note:
      'Only dishes where the allergen is recorded are listed. Dishes not listed are NOT confirmed free from it. A person must confirm the result.',
  };
}

/** Answers "Are any allergen records missing or wrong?" for the whole menu. */
export function checkMenu(catalog) {
  const problems = new Set();
  for (const item of catalog.values()) {
    evaluateItem(catalog, item.slug).problems.forEach((p) => problems.add(p));
  }
  const dishesWithGaps = dishes(catalog)
    .filter((dish) => evaluateItem(catalog, dish.slug).problems.length > 0)
    .map((dish) => dish.name);

  return {
    itemsChecked: catalog.size,
    dishesChecked: dishes(catalog).length,
    problems: [...problems].sort(),
    dishesWithGaps,
    status: problems.size ? 'Some records need fixing' : 'No problems found in the records',
    note: 'This checks only that the records are complete and consistent, not that the food is safe.',
  };
}

// ---------------------------------------------------------------------------
// Ingredient changes and label update tasks
// ---------------------------------------------------------------------------

/** Today's date as YYYYMMDD (UTC), used to tell changes on different days apart. */
export function today() {
  return new Date().toISOString().slice(0, 10).replace(/-/g, '');
}

function changeLabel(itemSlug, change, allergen, day) {
  return `change-${itemSlug.slice(0, MAX_SLUG_IN_LABEL)}-${change}-${allergen}-${day}`;
}

function forLabel(dishName) {
  return `for-${slugify(dishName).slice(0, MAX_SLUG_IN_LABEL)}`;
}

/**
 * Works out what must change on an item's record. Nothing is written here.
 * @param {'add'|'remove'} change
 */
export function planIngredientChange(catalog, itemName, allergenText, change) {
  const action = String(change ?? '').trim().toLowerCase();
  if (action !== 'add' && action !== 'remove') {
    return { ok: false, message: 'The change must be "add" or "remove".' };
  }
  const { allergen, error } = normaliseAllergen(allergenText);
  if (!allergen) return { ok: false, message: error };

  const item = catalog.get(slugify(itemName));
  if (!item) {
    return {
      ok: false,
      message: `No record called "${itemName}". Nothing was changed.`,
      knownItems: [...catalog.values()].map((i) => i.name).sort(),
    };
  }
  if (item.keys.length > 1) {
    return {
      ok: false,
      message: `"${item.name}" has more than one record (${item.keys.join(', ')}). Fix this first.`,
    };
  }

  const label = `allergen-${allergen}`;
  // Jira keeps the label's original capital letters, so find the exact one.
  const existing = item.rawLabels.filter((raw) => raw.toLowerCase() === label);
  const noneLabels = item.rawLabels.filter((raw) => raw.toLowerCase() === 'allergen-none');

  if (action === 'add') {
    return {
      ok: true,
      item,
      allergen,
      change: action,
      noChange: existing.length > 0,
      addLabels: existing.length ? [] : [label],
      removeLabels: existing.length ? [] : noneLabels, // it is no longer allergen-free
    };
  }
  return {
    ok: true,
    item,
    allergen,
    change: action,
    noChange: existing.length === 0,
    addLabels: [],
    removeLabels: existing,
  };
}

/** Returns a copy of the catalog with a planned change applied, without touching Jira. */
export function applyChange(catalog, plan) {
  const copy = new Map(catalog);
  const item = plan.item;
  const updated = {
    ...item,
    allergens: new Set(item.allergens),
    rawLabels: item.rawLabels.filter((raw) => !plan.removeLabels.includes(raw)),
  };
  if (plan.change === 'add') {
    updated.allergens.add(plan.allergen);
    updated.declaredNone = false;
  } else {
    updated.allergens.delete(plan.allergen);
  }
  updated.rawLabels.push(...plan.addLabels);
  copy.set(item.slug, updated);
  return copy;
}

/**
 * Reads label update tasks from Jira work items.
 * @param {{key: string, summary: string, labels: string[], statusCategory?: string, statusName?: string}[]} issues
 */
export function parseLabelTasks(issues) {
  return issues
    .map((issue) => ({ ...issue, lower: (issue.labels ?? []).map((l) => l.toLowerCase()) }))
    .filter((issue) => issue.lower.includes(LABEL_TASK))
    .map((issue) => ({
      key: issue.key,
      summary: issue.summary,
      labels: issue.lower,
      done: issue.statusCategory === 'done',
      status: issue.statusName ?? 'unknown',
      dishSlug: (issue.lower.find((l) => l.startsWith('for-')) ?? '').slice(4),
    }));
}

/** Lists label update tasks that are not done yet. */
export function pendingLabelTasks(tasks) {
  const pending = tasks
    .filter((task) => !task.done)
    .map((task) => ({ workItem: task.key, summary: task.summary, status: task.status }));
  return {
    pendingCount: pending.length,
    pending,
    note: pending.length
      ? 'These dish labels still need to be checked and updated by a person.'
      : 'No open label update tasks were found.',
  };
}

/** Did a change already create label tasks today? Used to repair a run that stopped halfway. */
export function hasChangeToday(tasks, plan, day = today()) {
  const label = changeLabel(plan.item.slug, plan.change, plan.allergen, day);
  return tasks.some((task) => task.labels.includes(label));
}

/**
 * Works out which label update tasks to create after a change.
 * A task is skipped if one already exists for the same dish and the same change today.
 * @param catalogAfter catalog with the change already applied
 */
export function planLabelTasks(catalogAfter, plan, existingTasks, day = today()) {
  const item = catalogAfter.get(plan.item.slug);
  const label = changeLabel(item.slug, plan.change, plan.allergen, day);

  const affected = findAffectedDishes(catalogAfter, item.name).affectedDishes ?? [];
  if (item.kinds.has('dish')) {
    affected.unshift({ dish: item.name, workItem: item.keys.join(', '), chain: item.name });
  }

  const toCreate = [];
  const alreadyExist = [];
  const verb = plan.change === 'add' ? 'now contains' : 'no longer contains';

  for (const { dish, workItem, chain } of affected) {
    const dishLabel = forLabel(dish);
    const duplicate = existingTasks.find(
      (task) => task.labels.includes(label) && task.labels.includes(dishLabel)
    );
    if (duplicate) {
      alreadyExist.push({ dish, workItem: duplicate.key });
      continue;
    }

    const { allergens, problems } = evaluateItem(catalogAfter, slugify(dish));
    const recorded = allergens.map((a) => a.allergen).join(', ') || 'none recorded';
    const lines = [
      `Change: ${item.name} ${verb} ${plan.allergen}.`,
      `Dish record: ${workItem}`,
      `How the dish uses it: ${chain}`,
      `Allergens now recorded for this dish: ${recorded}`,
    ];
    if (problems.length) {
      lines.push(`WARNING: the records are incomplete, so the full allergen list is UNKNOWN: ${problems.join(' ')}`);
    }
    lines.push(
      'Check the recorded data, update the dish label, then move this task to Done.',
      'This task was created from recorded data only. It does not confirm that the food is safe.'
    );

    toCreate.push({
      dish,
      workItem,
      summary: `Update allergen label: ${dish}`,
      labels: [LABEL_TASK, dishLabel, label],
      description: lines,
    });
  }
  return { toCreate, alreadyExist };
}

/**
 * Picks the open label tasks a person says are finished.
 * @param {string} [dishName] all open tasks for this dish
 * @param {string} [taskKey]  one specific task, for example ALG-25
 */
export function selectTasksToComplete(tasks, { dishName, taskKey } = {}) {
  if (taskKey) {
    const key = String(taskKey).trim().toUpperCase();
    const task = tasks.find((t) => t.key === key);
    if (!task) return { ok: false, message: `${key} is not a label update task in this project.` };
    if (task.done) return { ok: false, message: `${key} is already done.` };
    return { ok: true, tasks: [task] };
  }
  const slug = slugify(dishName);
  if (!slug) return { ok: false, message: 'Say which dish or which task is finished.' };
  const open = tasks.filter((t) => !t.done && t.dishSlug === slug.slice(0, MAX_SLUG_IN_LABEL));
  if (open.length === 0) {
    return { ok: false, message: `No open label update task was found for "${dishName}".` };
  }
  return { ok: true, tasks: open };
}

// ---------------------------------------------------------------------------
// Adding menu items
// ---------------------------------------------------------------------------

/** Splits "rice, curd, peanut" into ["rice", "curd", "peanut"]. */
function splitList(text) {
  if (Array.isArray(text)) return text.map(String).map((s) => s.trim()).filter(Boolean);
  return String(text ?? '')
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Works out the labels for a new ingredient, sauce or dish. Nothing is written here.
 * @param {{name: string, kind: string, allergens?: string, noAllergens?: boolean, contains?: string}} input
 */
export function planMenuItem(catalog, input) {
  const name = String(input.name ?? '').trim();
  const slug = slugify(name);
  if (!slug) return { ok: false, message: 'The item needs a name.' };
  if (name.length > 200) return { ok: false, message: 'The name is too long (200 characters at most).' };
  if (catalog.has(slug)) {
    const existing = catalog.get(slug);
    return { ok: false, message: `"${existing.name}" is already recorded (${existing.keys.join(', ')}). Nothing was created.` };
  }

  const kind = String(input.kind ?? '').trim().toLowerCase();
  if (!KINDS.includes(kind)) {
    return { ok: false, message: 'The kind must be ingredient, sauce or dish.' };
  }

  const allergens = [];
  for (const word of splitList(input.allergens)) {
    const { allergen, error } = normaliseAllergen(word);
    if (!allergen) return { ok: false, message: `${error} Nothing was created.` };
    if (!allergens.includes(allergen)) allergens.push(allergen);
  }
  const noAllergens = input.noAllergens === true || String(input.noAllergens).toLowerCase() === 'true';
  if (noAllergens && allergens.length) {
    return { ok: false, message: 'An item cannot both have allergens and be marked as adding none.' };
  }

  const contains = [];
  for (const part of splitList(input.contains)) {
    const partSlug = slugify(part);
    if (partSlug === slug) return { ok: false, message: 'An item cannot contain itself.' };
    if (partSlug && !contains.includes(partSlug)) contains.push(partSlug);
  }

  const labels = [
    kind,
    ...allergens.map((a) => `allergen-${a}`),
    ...(noAllergens ? ['allergen-none'] : []),
    ...contains.map((c) => `contains-${c}`),
  ];

  const warnings = [];
  const missing = contains.filter((c) => !catalog.has(c));
  if (missing.length) {
    warnings.push(
      `These parts are not recorded yet, so the result is UNKNOWN until they are added: ${missing.join(', ')}.`
    );
  }
  if (!allergens.length && !noAllergens && !contains.length) {
    warnings.push(`"${name}" has no allergen information yet, so it will show as UNKNOWN.`);
  }
  if (kind === 'dish' && !contains.length) {
    warnings.push('The dish has no parts recorded. Add what it contains to trace ingredient changes.');
  }
  return { ok: true, summary: name, labels, warnings };
}

// ---------------------------------------------------------------------------
// Data for the Jira screens (issue side panel and project overview page)
// ---------------------------------------------------------------------------

/** What the side panel shows for one work item. */
export function buildItemView(catalog, tasks, issueKey) {
  const item = [...catalog.values()].find((i) => i.keys.includes(issueKey));
  if (!item) {
    const task = tasks.find((t) => t.key === issueKey);
    if (task) {
      return { type: 'task', done: task.done, status: task.status, summary: task.summary };
    }
    return { type: 'other' };
  }

  const { allergens, problems } = evaluateItem(catalog, item.slug);
  const kind = [...item.kinds][0] ?? 'unlabelled';
  const usedIn = kind === 'dish' ? [] : findAffectedDishes(catalog, item.name).affectedDishes ?? [];
  const pendingTasks = tasks
    .filter((t) => !t.done && t.dishSlug === item.slug.slice(0, MAX_SLUG_IN_LABEL))
    .map((t) => t.key);

  return {
    type: 'item',
    name: item.name,
    kind,
    complete: problems.length === 0,
    allergens,
    problems,
    usedIn,
    pendingTasks,
    labelText: kind === 'dish' ? describeLabelText(catalog, item.name) : null,
  };
}

/** What the project overview page shows for the whole menu. */
export function buildOverview(catalog, tasks) {
  const rows = dishes(catalog).map((dish) => {
    const { allergens, problems } = evaluateItem(catalog, dish.slug);
    return {
      dish: dish.name,
      workItem: dish.keys.join(', '),
      allergens: allergens.map((a) => a.allergen),
      complete: problems.length === 0,
    };
  });
  const menu = checkMenu(catalog);
  return {
    dishes: rows,
    itemCount: catalog.size,
    unknownCount: rows.filter((r) => !r.complete).length,
    problems: menu.problems,
    pending: pendingLabelTasks(tasks).pending,
  };
}

// ---------------------------------------------------------------------------
// Who to tell: dish owners and their teams (teams come from Teamwork Graph)
// ---------------------------------------------------------------------------

/**
 * Reads Jira's Team field value, which may be an object, a plain ID or a list.
 * @returns {{id: string, name: string|null}|null}
 */
export function parseTeamValue(value) {
  const first = Array.isArray(value) ? value[0] : value;
  if (!first) return null;
  if (typeof first === 'string') return { id: first, name: null };
  const id = first.id ?? first.teamId;
  if (!id) return null;
  return { id: String(id), name: first.name ?? first.title ?? first.displayName ?? null };
}

/**
 * Combines who should hear about a dish change.
 *
 * If the dish's Jira "Team" field is set, that is the responsible team, and its
 * members come from Teamwork Graph. Otherwise the dish owner (assignee, or
 * reporter when nobody is assigned) is used, with the owner's teams from
 * Teamwork Graph.
 *
 * @param {{dish: string, workItem: string}[]} dishList
 * @param {Map<string, {assignee: object|null, reporter: object|null, teamValue?: any}>} people by work item key
 * @param {Map<string, {id: string, name: string}[]>} teamsByUser owner's teams by account ID; missing = lookup failed
 * @param {Map<string, {accountId: string, name: string}[]>} membersByTeam members by team ID; missing = lookup failed
 */
export function summariseOwners(dishList, people, teamsByUser, membersByTeam = new Map()) {
  const teamMap = new Map();
  const addTeam = (name, dish) => {
    const key = name.toLowerCase();
    if (!teamMap.has(key)) teamMap.set(key, { team: name, dishes: [] });
    if (!teamMap.get(key).dishes.includes(dish)) teamMap.get(key).dishes.push(dish);
  };

  const dishRows = dishList.map(({ dish, workItem }) => {
    const record = people.get(workItem) ?? {};
    const owner = record.assignee ?? record.reporter ?? null;
    const ownerRole = record.assignee ? 'assignee' : record.reporter ? 'reporter' : null;
    const responsible = parseTeamValue(record.teamValue);

    if (responsible) {
      const members = membersByTeam.get(responsible.id);
      const name = responsible.name ?? 'Team set on the dish';
      addTeam(name, dish);
      return {
        dish,
        workItem,
        owner: owner?.name ?? null,
        ownerRole,
        responsibleTeam: name,
        // null means the member lookup did not work.
        teamMembers: members ? members.map((m) => m.name) : null,
        teams: [name],
      };
    }

    const teams = owner ? teamsByUser.get(owner.accountId) : undefined;
    for (const team of teams ?? []) addTeam(team.name, dish);
    return {
      dish,
      workItem,
      owner: owner?.name ?? null,
      ownerRole,
      responsibleTeam: null,
      teamMembers: null,
      // null means the team lookup did not work; [] means the owner has no visible team.
      teams: teams ? teams.map((t) => t.name) : null,
    };
  });

  return {
    dishes: dishRows,
    // Teams covering the most affected dishes come first.
    teamsToNotify: [...teamMap.values()].sort(
      (a, b) => b.dishes.length - a.dishes.length || a.team.localeCompare(b.team)
    ),
    dishesWithoutTeam: dishRows.filter((d) => !d.teams?.length).map((d) => d.dish),
    dishesWithoutResponsibleTeam: dishRows.filter((d) => !d.responsibleTeam).map((d) => d.dish),
  };
}

/** "A, B, C, D, E and 19 more" keeps long team lists readable. */
export function shortList(names, max = 5) {
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/** One line for a label task description, saying who should hear about the change. */
export function ownerLine(row) {
  if (row?.responsibleTeam) {
    const members =
      row.teamMembers === null
        ? 'member lookup did not work'
        : row.teamMembers.length
          ? `members: ${shortList(row.teamMembers)}`
          : 'no members found';
    return `Responsible team: ${row.responsibleTeam} (${members}).`;
  }
  if (!row?.owner) return 'Dish owner: none recorded. No responsible team is set on the dish.';
  const role = row.ownerRole === 'assignee' ? 'assignee' : 'reporter, no assignee';
  const prefix = `No responsible team is set on the dish. Dish owner: ${row.owner} (${role}).`;
  if (row.teams === null) return `${prefix} Team lookup did not work.`;
  if (row.teams.length === 0) return `${prefix} No team found in Teamwork Graph.`;
  return `${prefix} Owner's teams: ${shortList(row.teams)}.`;
}

// ---------------------------------------------------------------------------
// Confirming that an item adds no allergens
// ---------------------------------------------------------------------------

/**
 * Plans adding "allergen-none" to an item whose own allergen information is missing.
 * This is how an UNKNOWN result is fixed once a person has checked the item.
 */
export function planNoAllergens(catalog, itemName) {
  const item = catalog.get(slugify(itemName));
  if (!item) {
    return {
      ok: false,
      message: `No record called "${itemName}". Nothing was changed.`,
      knownItems: [...catalog.values()].map((i) => i.name).sort(),
    };
  }
  if (item.keys.length > 1) {
    return {
      ok: false,
      message: `"${item.name}" has more than one record (${item.keys.join(', ')}). Fix this first.`,
    };
  }
  if (item.allergens.size > 0) {
    return {
      ok: false,
      message: `"${item.name}" has allergens recorded (${[...item.allergens].join(', ')}). ` +
        'Remove them first if they are wrong. Nothing was changed.',
    };
  }
  if (item.declaredNone) {
    return { ok: true, item, noChange: true };
  }

  // Which dishes depend on this item and would become complete?
  const before = new Set(
    (findAffectedDishes(catalog, item.name).affectedDishes ?? []).map((d) => d.dish)
  );
  if (item.kinds.has('dish')) before.add(item.name);

  const after = new Map(catalog);
  after.set(item.slug, { ...item, declaredNone: true });
  const nowComplete = [];
  const stillIncomplete = [];
  for (const dish of [...before].sort()) {
    const { problems } = evaluateItem(after, slugify(dish));
    if (problems.length) stillIncomplete.push({ dish, problems });
    else nowComplete.push(dish);
  }

  return {
    ok: true,
    item,
    noChange: false,
    addLabels: ['allergen-none'],
    dishesNowComplete: nowComplete,
    dishesStillIncomplete: stillIncomplete,
  };
}

// ---------------------------------------------------------------------------
// Label text for a dish
// ---------------------------------------------------------------------------

/** Allergen group names as they would be written on a label. */
export function allergenDisplayName(allergen) {
  return allergen === 'tree-nuts' ? 'tree nuts' : allergen;
}

/**
 * Builds the allergen wording for a dish's label. It refuses when any record is
 * incomplete, so an UNKNOWN dish can never get label text that looks complete.
 */
export function describeLabelText(catalog, dishName) {
  const item = catalog.get(slugify(dishName));
  if (!item) {
    return {
      found: false,
      available: false,
      message: `No record called "${dishName}". No label text can be given.`,
      knownDishes: dishes(catalog).map((d) => d.name),
    };
  }
  if (!item.kinds.has('dish')) {
    return {
      found: true,
      available: false,
      name: item.name,
      message: `"${item.name}" is not recorded as a dish, so no label text is given.`,
    };
  }

  const { allergens, problems } = evaluateItem(catalog, item.slug);
  if (problems.length) {
    return {
      found: true,
      available: false,
      name: item.name,
      status: 'UNKNOWN - information is incomplete',
      reasons: problems,
      message: 'No label text is given while the records are incomplete. Fix the reasons below first.',
    };
  }

  const names = allergens.map((a) => allergenDisplayName(a.allergen));
  return {
    found: true,
    available: true,
    name: item.name,
    workItem: item.keys.join(', '),
    allergens: names,
    labelText: names.length
      ? `Contains: ${names.join(', ')}`
      : 'No allergens from the 10 groups are recorded',
    note:
      'Based on recorded ingredients only. Possible cross-contact ("may contain") is not known to the app ' +
      'and must be added by a person. A person must check this wording before it is printed.',
  };
}

// ---------------------------------------------------------------------------
// Recipe changes: an ingredient or sauce gains or loses a part
// ---------------------------------------------------------------------------

/** Every item that an item contains, directly or through other items. */
function everythingInside(catalog, startSlug) {
  const seen = new Set();
  const queue = [startSlug];
  for (let i = 0; i < queue.length; i += 1) {
    for (const child of catalog.get(queue[i])?.contains ?? []) {
      if (!seen.has(child)) {
        seen.add(child);
        queue.push(child);
      }
    }
  }
  return seen;
}

/**
 * Works out what must change when a part is added to, or removed from, an
 * ingredient, sauce or dish. Nothing is written here.
 * @param {'add'|'remove'} change
 */
export function planRecipeChange(catalog, itemName, partName, change) {
  const action = String(change ?? '').trim().toLowerCase();
  if (action !== 'add' && action !== 'remove') {
    return { ok: false, message: 'The change must be "add" or "remove".' };
  }
  const item = catalog.get(slugify(itemName));
  if (!item) {
    return {
      ok: false,
      message: `No record called "${itemName}". Nothing was changed.`,
      knownItems: [...catalog.values()].map((i) => i.name).sort(),
    };
  }
  if (item.keys.length > 1) {
    return {
      ok: false,
      message: `"${item.name}" has more than one record (${item.keys.join(', ')}). Fix this first.`,
    };
  }

  const partSlug = slugify(partName);
  if (!partSlug) return { ok: false, message: 'Say which part was added or removed.' };
  if (partSlug === item.slug) {
    return { ok: false, message: 'An item cannot be part of itself. Nothing was changed.' };
  }
  const part = catalog.get(partSlug);

  // The exact labels in Jira that name this part (their capital letters may differ).
  const existing = item.rawLabels.filter(
    (raw) => raw.toLowerCase().startsWith('contains-') && slugify(raw.slice(9)) === partSlug
  );

  if (action === 'add') {
    if (!part) {
      return {
        ok: false,
        message:
          `"${partName}" has no record yet. Add it first, with its allergens, so the result is not UNKNOWN. ` +
          'Nothing was changed.',
        knownItems: [...catalog.values()].map((i) => i.name).sort(),
      };
    }
    if (everythingInside(catalog, partSlug).has(item.slug)) {
      return {
        ok: false,
        message: `"${part.name}" already contains "${item.name}", so adding it would create a loop. Nothing was changed.`,
      };
    }
    const noChange = item.contains.has(partSlug);
    return {
      ok: true, item, part, partSlug, change: action, noChange,
      addLabels: noChange ? [] : [`contains-${partSlug}`],
      removeLabels: [],
    };
  }

  return {
    ok: true, item, part, partSlug, change: action,
    noChange: !item.contains.has(partSlug),
    addLabels: [],
    removeLabels: existing,
  };
}

/** Returns a copy of the catalog with a planned recipe change applied, without touching Jira. */
export function applyRecipeChange(catalog, plan) {
  const copy = new Map(catalog);
  const item = plan.item;
  const updated = {
    ...item,
    contains: new Set(item.contains),
    rawLabels: item.rawLabels.filter((raw) => !plan.removeLabels.includes(raw)),
  };
  if (plan.change === 'add') updated.contains.add(plan.partSlug);
  else updated.contains.delete(plan.partSlug);
  updated.rawLabels.push(...plan.addLabels);
  copy.set(item.slug, updated);
  return copy;
}

function recipeLabel(itemSlug, change, partSlug, day) {
  return `recipe-${itemSlug.slice(0, 40)}-${change}-${partSlug.slice(0, 40)}-${day}`;
}

/** Did this recipe change already create label tasks today? Used to repair a run that stopped halfway. */
export function hasRecipeChangeToday(tasks, plan, day = today()) {
  const label = recipeLabel(plan.item.slug, plan.change, plan.partSlug, day);
  return tasks.some((task) => task.labels.includes(label));
}

/**
 * Works out which label update tasks to create after a recipe change: one for every
 * dish that uses the item (or the item itself, if it is a dish), unless one already exists.
 * @param catalogBefore the catalog before the change (to show what allergens changed)
 * @param catalogAfter  the catalog with the change applied
 */
export function planRecipeTasks(catalogBefore, catalogAfter, plan, existingTasks, day = today()) {
  const item = catalogAfter.get(plan.item.slug);
  const label = recipeLabel(item.slug, plan.change, plan.partSlug, day);
  const partName = plan.part?.name ?? plan.partSlug;

  const affected = findAffectedDishes(catalogAfter, item.name).affectedDishes ?? [];
  if (item.kinds.has('dish')) {
    affected.unshift({ dish: item.name, workItem: item.keys.join(', '), chain: item.name });
  }

  const toCreate = [];
  const alreadyExist = [];
  const verb = plan.change === 'add' ? `${partName} was added to` : `${partName} was removed from`;

  for (const { dish, workItem, chain } of affected) {
    const dishLabel = forLabel(dish);
    const duplicate = existingTasks.find(
      (task) => task.labels.includes(label) && task.labels.includes(dishLabel)
    );
    if (duplicate) {
      alreadyExist.push({ dish, workItem: duplicate.key });
      continue;
    }

    const dishSlug = slugify(dish);
    const before = evaluateItem(catalogBefore, dishSlug);
    const after = evaluateItem(catalogAfter, dishSlug);
    const names = (list) => list.map((a) => a.allergen);
    const beforeSet = new Set(names(before.allergens));
    const afterSet = new Set(names(after.allergens));
    const gained = [...afterSet].filter((a) => !beforeSet.has(a));
    const lost = [...beforeSet].filter((a) => !afterSet.has(a));

    const lines = [
      `Recipe change: ${verb} ${item.name}.`,
      `Dish record: ${workItem}`,
      `How the dish uses it: ${chain}`,
    ];
    if (plan.noChange) {
      lines.push('The recipe was already updated earlier today, so no before and after comparison is available.');
    } else {
      lines.push(
        `Allergens added to this dish by the change: ${gained.join(', ') || 'none'}`,
        `Allergens no longer recorded for this dish: ${lost.join(', ') || 'none'}`
      );
    }
    lines.push(`Allergens now recorded for this dish: ${[...afterSet].join(', ') || 'none recorded'}`);
    if (after.problems.length) {
      lines.push(`WARNING: the records are incomplete, so the full allergen list is UNKNOWN: ${after.problems.join(' ')}`);
    }
    lines.push(
      'Check the recorded data, update the dish label, then move this task to Done.',
      'This task was created from recorded data only. It does not confirm that the food is safe.'
    );

    toCreate.push({
      dish,
      workItem,
      summary: `Update allergen label: ${dish}`,
      labels: [LABEL_TASK, dishLabel, label],
      description: lines,
    });
  }
  return { toCreate, alreadyExist };
}
