import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, describeDish, findAffectedDishes, slugify } from '../src/allergens.js';
import { SAMPLE_ITEMS } from '../src/sample-data.js';

const toIssues = (items) => items.map((item, i) => ({ key: `ALG-${i + 1}`, ...item }));
const sample = buildCatalog(toIssues(SAMPLE_ITEMS));
const catalogOf = (...items) => buildCatalog(toIssues(items));
const item = (summary, ...labels) => ({ summary, labels });

test('slugify handles spaces, capitals and non-English names', () => {
  assert.equal(slugify('  Satay Sauce '), 'satay-sauce');
  assert.equal(slugify('पनीर टिक्का'), 'पनीर-टिक्का');
});

test('finds a dish that uses an ingredient directly', () => {
  const names = findAffectedDishes(sample, 'Wheat noodles').affectedDishes.map((d) => d.dish);
  assert.deepEqual(names, ['Satay noodle bowl']);
});

test('finds dishes through a sauce and shows the chain', () => {
  const result = findAffectedDishes(sample, 'coconut milk');
  assert.deepEqual(result.affectedDishes.map((d) => d.dish), ['Paneer satay', 'Satay noodle bowl']);
  assert.equal(result.affectedDishes[0].chain, 'Paneer satay > Satay sauce > Coconut milk');
});

test('reports dishes with gaps as not fully checked', () => {
  const result = findAffectedDishes(sample, 'Satay sauce');
  assert.deepEqual(result.dishesNotFullyChecked.map((d) => d.dish), ['Spicy paneer rice']);
});

test('collects allergens from every level', () => {
  const result = describeDish(sample, 'Paneer satay');
  assert.deepEqual(result.recordedAllergens.map((a) => a.allergen), ['gluten', 'milk', 'soya']);
  assert.equal(result.status, 'Records are complete');
});

test('missing allergen information gives UNKNOWN', () => {
  assert.match(describeDish(sample, 'Spicy paneer rice').status, /UNKNOWN/);
});

test('a component with no record gives UNKNOWN', () => {
  const catalog = catalogOf(item('Soup', 'dish', 'contains-stock'));
  assert.match(describeDish(catalog, 'Soup').status, /UNKNOWN/);
});

test('a mistyped label gives UNKNOWN', () => {
  const catalog = catalogOf(
    item('Bar', 'dish', 'contains-oats', 'contain-peanuts'),
    item('Oats', 'ingredient', 'allergen-gluten')
  );
  assert.match(describeDish(catalog, 'Bar').status, /UNKNOWN/);
});

test('two records with one name give UNKNOWN and keep all allergens', () => {
  const catalog = catalogOf(
    item('Pesto', 'dish', 'allergen-milk'),
    item('Pesto', 'dish', 'allergen-tree-nuts')
  );
  const result = describeDish(catalog, 'Pesto');
  assert.match(result.status, /UNKNOWN/);
  assert.equal(result.recordedAllergens.length, 2);
});

test('a loop finishes and gives UNKNOWN', () => {
  const catalog = catalogOf(
    item('A', 'dish', 'contains-b'),
    item('B', 'sauce', 'contains-a', 'allergen-fish')
  );
  const result = describeDish(catalog, 'A');
  assert.match(result.status, /UNKNOWN/);
  assert.equal(result.recordedAllergens[0].allergen, 'fish');
  assert.equal(findAffectedDishes(catalog, 'B').affectedDishes[0].dish, 'A');
});

test('an unknown name is not reported as "no dishes affected"', () => {
  const result = findAffectedDishes(sample, 'Truffle oil');
  assert.equal(result.found, false);
  assert.equal(result.affectedDishes, undefined);
  assert.equal(describeDish(sample, 'Truffle pasta').found, false);
});

test('ordinary work items without our labels are ignored', () => {
  assert.equal(catalogOf(item('Fix the printer', 'urgent')).size, 0);
});

// ----- Allergen names -----------------------------------------------------

import {
  applyChange,
  checkMenu,
  findDishesWithAllergen,
  hasChangeToday,
  normaliseAllergen,
  parseLabelTasks,
  pendingLabelTasks,
  planIngredientChange,
  planLabelTasks,
  selectTasksToComplete,
} from '../src/allergens.js';

test('common allergen words map to the 14 groups', () => {
  assert.equal(normaliseAllergen('Peanut').allergen, 'peanuts');
  assert.equal(normaliseAllergen('dairy').allergen, 'milk');
  assert.equal(normaliseAllergen('Tree nuts').allergen, 'tree-nuts');
  assert.equal(normaliseAllergen('allergen-soya').allergen, 'soya');
});

test('unclear or unknown allergen words are rejected', () => {
  assert.equal(normaliseAllergen('nuts').allergen, null);
  assert.match(normaliseAllergen('shellfish').error, /crustaceans or molluscs/);
  assert.equal(normaliseAllergen('chocolate').allergen, null);
});

// ----- Search by allergen and menu check -----------------------------------

test('finds dishes with an allergen and lists dishes that cannot be ruled out', () => {
  const result = findDishesWithAllergen(sample, 'peanut');
  assert.deepEqual(result.dishesWithAllergenRecorded.map((d) => d.dish), ['Garden salad']);
  assert.deepEqual(result.dishesNotFullyChecked.map((d) => d.dish), ['Spicy paneer rice']);
});

test('menu check reports the missing chilli paste information', () => {
  const result = checkMenu(sample);
  assert.equal(result.dishesChecked, 6);
  assert.ok(result.problems.some((p) => p.includes('Chilli paste')));
  assert.deepEqual(result.dishesWithGaps, ['Spicy paneer rice']);
});

// ----- Recording a change ---------------------------------------------------

const DAY = '20261201';

test('adding peanut to satay sauce plans the label change', () => {
  const plan = planIngredientChange(sample, 'satay sauce', 'peanut', 'add');
  assert.equal(plan.ok, true);
  assert.equal(plan.noChange, false);
  assert.deepEqual(plan.addLabels, ['allergen-peanuts']);
});

test('adding an allergen removes "allergen-none"', () => {
  const plan = planIngredientChange(sample, 'Coconut milk', 'sesame', 'add');
  assert.deepEqual(plan.removeLabels, ['allergen-none']);
  const after = applyChange(sample, plan).get('coconut-milk');
  assert.equal(after.declaredNone, false);
  assert.ok(after.allergens.has('sesame'));
});

test('adding an allergen that is already recorded changes nothing', () => {
  assert.equal(planIngredientChange(sample, 'Paneer', 'milk', 'add').noChange, true);
});

test('removing an allergen uses the exact label in Jira', () => {
  const catalog = catalogOf(item('Pesto', 'sauce', 'Allergen-Tree-Nuts'));
  const plan = planIngredientChange(catalog, 'Pesto', 'tree nuts', 'remove');
  assert.deepEqual(plan.removeLabels, ['Allergen-Tree-Nuts']);
});

test('bad change requests are refused', () => {
  assert.equal(planIngredientChange(sample, 'Truffle', 'milk', 'add').ok, false);
  assert.equal(planIngredientChange(sample, 'Paneer', 'nuts', 'add').ok, false);
  assert.equal(planIngredientChange(sample, 'Paneer', 'milk', 'maybe').ok, false);
});

test('one label task is created for each affected dish', () => {
  const plan = planIngredientChange(sample, 'Satay sauce', 'peanuts', 'add');
  const { toCreate } = planLabelTasks(applyChange(sample, plan), plan, [], DAY);
  assert.deepEqual(toCreate.map((t) => t.dish), ['Paneer satay', 'Satay noodle bowl']);
  assert.ok(toCreate[0].labels.includes('change-satay-sauce-add-peanuts-20261201'));
  assert.ok(toCreate[0].description.some((line) => line.includes('peanuts')));
});

test('label tasks are not created twice for the same change on the same day', () => {
  const plan = planIngredientChange(sample, 'Satay sauce', 'peanuts', 'add');
  const after = applyChange(sample, plan);
  const first = planLabelTasks(after, plan, [], DAY).toCreate;
  const existing = parseLabelTasks(
    first.slice(0, 1).map((t, i) => ({ key: `ALG-${50 + i}`, summary: t.summary, labels: t.labels }))
  );
  const second = planLabelTasks(after, plan, existing, DAY);
  assert.deepEqual(second.toCreate.map((t) => t.dish), ['Satay noodle bowl']);
  assert.equal(second.alreadyExist[0].workItem, 'ALG-50');
  assert.equal(hasChangeToday(existing, plan, DAY), true);
  assert.equal(hasChangeToday(existing, plan, '20261202'), false);
});

test('a change to a dish creates a task for that dish', () => {
  const plan = planIngredientChange(sample, 'Curd rice', 'mustard', 'add');
  const { toCreate } = planLabelTasks(applyChange(sample, plan), plan, [], DAY);
  assert.deepEqual(toCreate.map((t) => t.dish), ['Curd rice']);
});

test('tasks for dishes with gaps carry a warning', () => {
  const plan = planIngredientChange(sample, 'Paneer', 'mustard', 'add');
  const { toCreate } = planLabelTasks(applyChange(sample, plan), plan, [], DAY);
  const spicy = toCreate.find((t) => t.dish === 'Spicy paneer rice');
  assert.ok(spicy.description.some((line) => line.startsWith('WARNING')));
});

// ----- Label tasks -----------------------------------------------------------

const taskIssues = [
  { key: 'ALG-30', summary: 'Update allergen label: Paneer satay', labels: ['label-update', 'for-paneer-satay'], statusCategory: 'new', statusName: 'To Do' },
  { key: 'ALG-31', summary: 'Update allergen label: Garden salad', labels: ['label-update', 'for-garden-salad'], statusCategory: 'done', statusName: 'Done' },
  { key: 'ALG-1', summary: 'Peanut paste', labels: ['ingredient', 'allergen-peanuts'], statusCategory: 'new' },
];

test('label tasks are separate from menu items', () => {
  const tasks = parseLabelTasks(taskIssues);
  assert.deepEqual(tasks.map((t) => t.key), ['ALG-30', 'ALG-31']);
  assert.equal(buildCatalog(taskIssues).size, 1);
});

test('pending tasks exclude done ones', () => {
  const result = pendingLabelTasks(parseLabelTasks(taskIssues));
  assert.equal(result.pendingCount, 1);
  assert.equal(result.pending[0].workItem, 'ALG-30');
});

test('choosing tasks to complete by dish or by key', () => {
  const tasks = parseLabelTasks(taskIssues);
  assert.deepEqual(selectTasksToComplete(tasks, { dishName: 'Paneer Satay' }).tasks.map((t) => t.key), ['ALG-30']);
  assert.equal(selectTasksToComplete(tasks, { taskKey: 'alg-31' }).ok, false); // already done
  assert.equal(selectTasksToComplete(tasks, { taskKey: 'ALG-1' }).ok, false); // not a task
  assert.equal(selectTasksToComplete(tasks, { dishName: 'Garden salad' }).ok, false);
});

// ----- Adding menu items -----------------------------------------------------

import { planMenuItem } from '../src/allergens.js';

test('a new dish gets the right labels', () => {
  const plan = planMenuItem(sample, { name: 'Veg biryani', kind: 'dish', contains: 'Rice, Curd, Mixed vegetables' });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.labels, ['dish', 'contains-rice', 'contains-curd', 'contains-mixed-vegetables']);
  assert.deepEqual(plan.warnings, []);
});

test('a new ingredient with allergens or confirmed none', () => {
  assert.deepEqual(planMenuItem(sample, { name: 'Tahini', kind: 'ingredient', allergens: 'sesame' }).labels, ['ingredient', 'allergen-sesame']);
  assert.deepEqual(planMenuItem(sample, { name: 'Potato', kind: 'ingredient', noAllergens: true }).labels, ['ingredient', 'allergen-none']);
});

test('adding an item warns about gaps', () => {
  assert.match(planMenuItem(sample, { name: 'Ginger', kind: 'ingredient' }).warnings[0], /UNKNOWN/);
  assert.match(planMenuItem(sample, { name: 'Dal', kind: 'dish', contains: 'Lentils' }).warnings[0], /lentils/);
});

test('bad new items are refused', () => {
  assert.equal(planMenuItem(sample, { name: 'Paneer', kind: 'ingredient' }).ok, false); // already exists
  assert.equal(planMenuItem(sample, { name: 'Tofu', kind: 'snack' }).ok, false);
  assert.equal(planMenuItem(sample, { name: 'Mix', kind: 'sauce', allergens: 'nuts' }).ok, false);
  assert.equal(planMenuItem(sample, { name: 'Mix', kind: 'sauce', allergens: 'milk', noAllergens: true }).ok, false);
  assert.equal(planMenuItem(sample, { name: 'Loop', kind: 'sauce', contains: 'loop' }).ok, false);
});

// ----- Screen data ------------------------------------------------------------

import { buildItemView, buildOverview } from '../src/allergens.js';

test('side panel data for a sauce shows the dishes that use it', () => {
  const sauceKey = sample.get('satay-sauce').keys[0];
  const view = buildItemView(sample, [], sauceKey);
  assert.equal(view.type, 'item');
  assert.equal(view.kind, 'sauce');
  assert.deepEqual(view.usedIn.map((d) => d.dish), ['Paneer satay', 'Satay noodle bowl']);
});

test('side panel data for a dish lists its open label tasks', () => {
  const tasks = parseLabelTasks(taskIssues);
  const view = buildItemView(sample, tasks, sample.get('paneer-satay').keys[0]);
  assert.deepEqual(view.pendingTasks, ['ALG-30']);
  assert.equal(buildItemView(sample, tasks, 'ALG-30').type, 'task');
  assert.equal(buildItemView(sample, tasks, 'ALG-999').type, 'other');
});

test('overview lists every dish and counts the unknown ones', () => {
  const overview = buildOverview(sample, parseLabelTasks(taskIssues));
  assert.equal(overview.dishes.length, 6);
  assert.equal(overview.unknownCount, 1);
  assert.equal(overview.pending.length, 1);
});

// ----- Owners and teams (Teamwork Graph) --------------------------------------

import { ownerLine, summariseOwners } from '../src/allergens.js';
import { parseUserTeams, userAri } from '../src/twg.js';

const anu = { accountId: 'u-anu', name: 'Anu' };
const ravi = { accountId: 'u-ravi', name: 'Ravi' };
const kitchen = { id: 'ari:cloud:identity::team/1', name: 'Kitchen team' };
const labels = { id: 'ari:cloud:identity::team/2', name: 'Labelling team' };

test('owner is the assignee, or the reporter when nobody is assigned', () => {
  const people = new Map([
    ['ALG-13', { assignee: anu, reporter: ravi }],
    ['ALG-14', { assignee: null, reporter: ravi }],
  ]);
  const teams = new Map([['u-anu', [kitchen]], ['u-ravi', [kitchen, labels]]]);
  const result = summariseOwners(
    [{ dish: 'Paneer satay', workItem: 'ALG-13' }, { dish: 'Satay noodle bowl', workItem: 'ALG-14' }],
    people,
    teams
  );
  assert.deepEqual(result.dishes.map((d) => [d.owner, d.ownerRole]), [['Anu', 'assignee'], ['Ravi', 'reporter']]);
  assert.deepEqual(result.teamsToNotify, [
    { team: 'Kitchen team', dishes: ['Paneer satay', 'Satay noodle bowl'] },
    { team: 'Labelling team', dishes: ['Satay noodle bowl'] },
  ]);
  assert.deepEqual(result.dishesWithoutTeam, []);
});

test('a failed or empty team lookup is reported, not hidden', () => {
  const people = new Map([['ALG-13', { assignee: anu }], ['ALG-15', {}]]);
  const result = summariseOwners(
    [{ dish: 'Paneer satay', workItem: 'ALG-13' }, { dish: 'Garden salad', workItem: 'ALG-15' }],
    people,
    new Map()
  );
  assert.equal(result.dishes[0].teams, null);
  assert.deepEqual(result.dishesWithoutTeam, ['Paneer satay', 'Garden salad']);
  assert.match(ownerLine(result.dishes[0]), /did not work/);
  assert.match(ownerLine(result.dishes[1]), /none recorded/);
  assert.match(ownerLine({ owner: 'Anu', ownerRole: 'assignee', teams: ['Kitchen team'] }), /Kitchen team/);
});

test('Teamwork Graph responses are read safely', () => {
  assert.equal(userAri('abc'), 'ari:cloud:identity::user/abc');
  const json = {
    data: {
      atlassianUserInTeams: {
        edges: [
          { node: { __typename: 'AtlassianTeam', id: 't1', displayName: 'Kitchen team' } },
          { node: null },
        ],
      },
    },
  };
  assert.deepEqual(parseUserTeams(json), [{ id: 't1', name: 'Kitchen team' }]);
  assert.deepEqual(parseUserTeams({ data: {} }), []);
  assert.throws(() => parseUserTeams({ errors: [{ extensions: { code: 'FEATURE_UNAVAILABLE' } }] }), /FEATURE_UNAVAILABLE/);
});

test('long team lists are shortened', async () => {
  const { shortList } = await import('../src/allergens.js');
  assert.equal(shortList(['A', 'B']), 'A, B');
  assert.equal(shortList(['A', 'B', 'C', 'D', 'E', 'F', 'G']), 'A, B, C, D, E and 2 more');
});

// ----- Responsible team (Jira Team field + Teamwork Graph members) -----------

import { parseTeamValue } from '../src/allergens.js';
import { parseTeamMembers, teamAri } from '../src/twg.js';

test('the Jira Team field is read in any of its shapes', () => {
  assert.deepEqual(parseTeamValue({ id: 't-9', name: 'Kitchen team' }), { id: 't-9', name: 'Kitchen team' });
  assert.deepEqual(parseTeamValue({ id: 't-9', title: 'Kitchen team' }), { id: 't-9', name: 'Kitchen team' });
  assert.deepEqual(parseTeamValue('t-9'), { id: 't-9', name: null });
  assert.deepEqual(parseTeamValue([{ id: 't-9', name: 'Kitchen team' }]).name, 'Kitchen team');
  assert.equal(parseTeamValue(null), null);
  assert.equal(teamAri('t-9'), 'ari:cloud:identity::team/t-9');
  assert.equal(teamAri('ari:cloud:identity::team/t-9'), 'ari:cloud:identity::team/t-9');
});

test('a dish with a responsible team uses that team and its members, not the owner teams', () => {
  const people = new Map([
    ['ALG-13', { assignee: null, reporter: ravi, teamValue: { id: 't-9', name: 'Kitchen team' } }],
    ['ALG-14', { assignee: null, reporter: ravi, teamValue: null }],
  ]);
  const result = summariseOwners(
    [{ dish: 'Paneer satay', workItem: 'ALG-13' }, { dish: 'Satay noodle bowl', workItem: 'ALG-14' }],
    people,
    new Map([['u-ravi', [labels]]]),
    new Map([['t-9', [{ accountId: 'u-anu', name: 'Anu' }, { accountId: 'u-sam', name: 'Sam' }]]])
  );
  const [satay, bowl] = result.dishes;
  assert.equal(satay.responsibleTeam, 'Kitchen team');
  assert.deepEqual(satay.teamMembers, ['Anu', 'Sam']);
  assert.match(ownerLine(satay), /Responsible team: Kitchen team \(members: Anu, Sam\)/);
  assert.equal(bowl.responsibleTeam, null);
  assert.match(ownerLine(bowl), /No responsible team is set.*Owner's teams: Labelling team/);
  assert.deepEqual(result.dishesWithoutResponsibleTeam, ['Satay noodle bowl']);
  assert.deepEqual(result.teamsToNotify.map((t) => t.team), ['Kitchen team', 'Labelling team']);
});

test('a failed member lookup is reported', () => {
  const people = new Map([['ALG-13', { teamValue: { id: 't-9', name: 'Kitchen team' } }]]);
  const row = summariseOwners([{ dish: 'Paneer satay', workItem: 'ALG-13' }], people, new Map()).dishes[0];
  assert.equal(row.teamMembers, null);
  assert.match(ownerLine(row), /member lookup did not work/);
});

test('team member responses are read safely', () => {
  const json = {
    data: {
      atlassianTeamMembers: {
        edges: [{ node: { __typename: 'AtlassianUser', accountId: 'u-anu', name: 'Anu' } }, { node: {} }],
      },
    },
  };
  assert.deepEqual(parseTeamMembers(json), [{ accountId: 'u-anu', name: 'Anu' }]);
  assert.throws(() => parseTeamMembers({ errors: [{ message: 'bad' }] }), /bad/);
});

// ----- Confirming no allergens -------------------------------------------------

import { planNoAllergens } from '../src/allergens.js';

test('confirming chilli paste has no allergens completes Spicy paneer rice', () => {
  const plan = planNoAllergens(sample, 'chilli paste');
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.addLabels, ['allergen-none']);
  assert.deepEqual(plan.dishesNowComplete, ['Spicy paneer rice']);
  assert.deepEqual(plan.dishesStillIncomplete, []);
});

test('confirming no allergens is refused when allergens are recorded', () => {
  assert.equal(planNoAllergens(sample, 'Paneer').ok, false);
  assert.equal(planNoAllergens(sample, 'Truffle').ok, false);
  assert.equal(planNoAllergens(sample, 'Rice').noChange, true);
});

test('a dish that is still missing other data stays incomplete', () => {
  const catalog = catalogOf(
    item('Stew', 'dish', 'contains-stock', 'contains-herbs'),
    item('Stock', 'ingredient'),
    item('Herbs', 'ingredient')
  );
  const plan = planNoAllergens(catalog, 'Stock');
  assert.deepEqual(plan.dishesNowComplete, []);
  assert.equal(plan.dishesStillIncomplete[0].dish, 'Stew');
});
