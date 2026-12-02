import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRecipeChange,
  buildCatalog,
  buildItemView,
  describeLabelText,
  hasRecipeChangeToday,
  parseLabelTasks,
  planRecipeChange,
  planRecipeTasks,
} from '../src/allergens.js';
import { SAMPLE_ITEMS } from '../src/sample-data.js';

const toIssues = (items) => items.map((item, i) => ({ key: `ALG-${i + 1}`, ...item }));
const sample = buildCatalog(toIssues(SAMPLE_ITEMS));
const DAY = '20261203';

// ----- Label text ---------------------------------------------------------

test('label text lists the recorded allergens', () => {
  const result = describeLabelText(sample, 'Paneer satay');
  assert.equal(result.available, true);
  assert.equal(result.labelText, 'Contains: gluten, milk, soya');
  assert.match(result.note, /cross-contact/);
});

test('label text uses label wording for tree nuts', () => {
  const catalog = buildCatalog(
    toIssues([
      { summary: 'Pesto', labels: ['dish', 'allergen-tree-nuts', 'allergen-milk'] },
    ])
  );
  assert.equal(describeLabelText(catalog, 'Pesto').labelText, 'Contains: milk, tree nuts');
});

test('a dish with no allergens recorded says so without claiming it is free from them', () => {
  const result = describeLabelText(sample, 'Plain rice');
  assert.equal(result.available, true);
  assert.equal(result.labelText, 'No allergens from the 10 groups are recorded');
});

test('label text is refused while records are incomplete', () => {
  const result = describeLabelText(sample, 'Spicy paneer rice');
  assert.equal(result.available, false);
  assert.equal(result.labelText, undefined);
  assert.ok(result.reasons.some((r) => r.includes('Chilli paste')));
});

test('label text is refused for unknown names and for items that are not dishes', () => {
  assert.equal(describeLabelText(sample, 'Truffle pasta').available, false);
  assert.equal(describeLabelText(sample, 'Satay sauce').available, false);
});

test('the side panel data carries the label text for dishes only', () => {
  const dish = buildItemView(sample, [], sample.get('paneer-satay').keys[0]);
  assert.equal(dish.labelText.labelText, 'Contains: gluten, milk, soya');
  const sauce = buildItemView(sample, [], sample.get('satay-sauce').keys[0]);
  assert.equal(sauce.labelText, null);
});

// ----- Recipe changes ------------------------------------------------------

test('adding a part plans one new contains label', () => {
  const plan = planRecipeChange(sample, 'Satay sauce', 'peanut paste', 'add');
  assert.equal(plan.ok, true);
  assert.equal(plan.noChange, false);
  assert.deepEqual(plan.addLabels, ['contains-peanut-paste']);
});

test('adding a part that is already there changes nothing', () => {
  assert.equal(planRecipeChange(sample, 'Satay sauce', 'Soy sauce', 'add').noChange, true);
});

test('removing a part uses the exact label in Jira', () => {
  const catalog = buildCatalog(
    toIssues([
      { summary: 'Sauce', labels: ['sauce', 'Contains-Soy-Sauce'] },
      { summary: 'Soy sauce', labels: ['ingredient', 'allergen-soya'] },
    ])
  );
  const plan = planRecipeChange(catalog, 'Sauce', 'Soy Sauce', 'remove');
  assert.deepEqual(plan.removeLabels, ['Contains-Soy-Sauce']);
  assert.equal(plan.noChange, false);
});

test('removing a part that is not there changes nothing', () => {
  assert.equal(planRecipeChange(sample, 'Satay sauce', 'Rice', 'remove').noChange, true);
});

test('bad recipe changes are refused', () => {
  const refused = (...args) => planRecipeChange(sample, ...args).ok === false;
  assert.ok(refused('Truffle', 'Rice', 'add')); // item does not exist
  assert.ok(refused('Satay sauce', 'Truffle oil', 'add')); // part has no record
  assert.ok(refused('Satay sauce', 'Satay sauce', 'add')); // part of itself
  assert.ok(refused('Satay sauce', 'Rice', 'maybe')); // unclear change
  assert.ok(refused('Satay sauce', '', 'add')); // no part named
});

test('a recipe change that would create a loop is refused', () => {
  // Paneer satay contains Satay sauce, so Satay sauce cannot contain Paneer satay.
  const plan = planRecipeChange(sample, 'Satay sauce', 'Paneer satay', 'add');
  assert.equal(plan.ok, false);
  assert.match(plan.message, /loop/);
});

test('adding peanut paste to satay sauce makes a task for each dish, showing the new allergen', () => {
  const plan = planRecipeChange(sample, 'Satay sauce', 'Peanut paste', 'add');
  const after = applyRecipeChange(sample, plan);
  const { toCreate } = planRecipeTasks(sample, after, plan, [], DAY);

  assert.deepEqual(toCreate.map((t) => t.dish), ['Paneer satay', 'Satay noodle bowl']);
  assert.ok(toCreate[0].labels.includes('recipe-satay-sauce-add-peanut-paste-20261203'));
  assert.ok(toCreate[0].description.some((l) => l === 'Allergens added to this dish by the change: peanuts'));
  assert.ok(toCreate[0].description.some((l) => l.startsWith('Allergens now recorded') && l.includes('peanuts')));
  // The closing two lines stay last so owner details can be placed above them.
  assert.match(toCreate[0].description.at(-2), /update the dish label/);
});

test('removing a part shows the allergen that is no longer recorded', () => {
  const plan = planRecipeChange(sample, 'Satay sauce', 'Soy sauce', 'remove');
  const after = applyRecipeChange(sample, plan);
  const { toCreate } = planRecipeTasks(sample, after, plan, [], DAY);
  const text = toCreate[0].description.join('\n');
  assert.match(text, /no longer recorded for this dish: gluten, soya/);
  assert.match(text, /added to this dish by the change: none/);
});

test('a recipe change on a dish creates a task for that dish', () => {
  const plan = planRecipeChange(sample, 'Plain rice', 'Curd', 'add');
  const after = applyRecipeChange(sample, plan);
  const { toCreate } = planRecipeTasks(sample, after, plan, [], DAY);
  assert.deepEqual(toCreate.map((t) => t.dish), ['Plain rice']);
});

test('recipe tasks are not created twice on the same day, and a half-finished run can be repaired', () => {
  const plan = planRecipeChange(sample, 'Satay sauce', 'Peanut paste', 'add');
  const after = applyRecipeChange(sample, plan);
  const first = planRecipeTasks(sample, after, plan, [], DAY).toCreate;
  const existing = parseLabelTasks(
    first.slice(0, 1).map((t) => ({ key: 'ALG-60', summary: t.summary, labels: t.labels }))
  );

  const second = planRecipeTasks(sample, after, plan, existing, DAY);
  assert.deepEqual(second.toCreate.map((t) => t.dish), ['Satay noodle bowl']);
  assert.equal(second.alreadyExist[0].workItem, 'ALG-60');
  assert.equal(hasRecipeChangeToday(existing, plan, DAY), true);
  assert.equal(hasRecipeChangeToday(existing, plan, '20261204'), false);

  // On the repair run the change is already recorded, so no comparison can be shown.
  const repairPlan = planRecipeChange(after, 'Satay sauce', 'Peanut paste', 'add');
  assert.equal(repairPlan.noChange, true);
  const repair = planRecipeTasks(after, after, repairPlan, existing, DAY);
  assert.match(repair.toCreate[0].description.join('\n'), /already updated earlier today/);
});

test('a recipe change that leaves a dish incomplete warns about it', () => {
  const plan = planRecipeChange(sample, 'Paneer satay', 'Chilli paste', 'add');
  const after = applyRecipeChange(sample, plan);
  const { toCreate } = planRecipeTasks(sample, after, plan, [], DAY);
  assert.ok(toCreate[0].description.some((l) => l.startsWith('WARNING')));
});
