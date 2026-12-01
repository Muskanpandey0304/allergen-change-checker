/**
 * All calls to Jira. Requests run as the current user (asUser), so people only
 * see and change what their own Jira permissions allow.
 */
import api, { route } from '@forge/api';

const PAGE_SIZE = 100;
const MAX_PAGES = 20; // up to 2,000 work items; also guards against endless loops
const BULK_LIMIT = 50; // Jira creates at most 50 work items per request

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** Throws a clear error when Jira answers with a failure. */
async function check(response, what) {
  if (response.ok) return response;
  const details = await response.text();
  console.error(`${what} failed: ${response.status} ${details}`);
  throw new Error(`Jira could not ${what} (status ${response.status}).`);
}

/** Turns lines of text into Atlassian Document Format, which Jira needs for rich text. */
function toDocument(lines) {
  return {
    type: 'doc',
    version: 1,
    content: lines
      .filter((line) => line && String(line).trim())
      .map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: String(line) }] })),
  };
}

/** Reads every labelled work item in a project, with its status. */
export async function fetchItems(projectKey) {
  const items = [];
  let nextPageToken;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      jql: `project = "${projectKey}" AND labels is not EMPTY ORDER BY key ASC`,
      fields: 'summary,labels,status',
      maxResults: String(PAGE_SIZE),
    });
    if (nextPageToken) query.set('nextPageToken', nextPageToken);

    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql?${query}`, {
      headers: { Accept: 'application/json' },
    });
    await check(response, 'search the project');
    const data = await response.json();

    for (const issue of data.issues ?? []) {
      items.push({
        key: issue.key,
        summary: issue.fields.summary,
        labels: issue.fields.labels ?? [],
        statusCategory: issue.fields.status?.statusCategory?.key,
        statusName: issue.fields.status?.name,
      });
    }
    nextPageToken = data.nextPageToken;
    if (!nextPageToken) return items;
  }
  // Never answer from partial data.
  throw new Error('The project has too many work items to check completely.');
}

/**
 * Creates work items (type "Task"), 50 at a time.
 * @param {{summary: string, labels: string[], description?: string[]}[]} items
 */
export async function createItems(projectKey, items) {
  const created = [];
  const errors = [];

  for (let start = 0; start < items.length; start += BULK_LIMIT) {
    const batch = items.slice(start, start + BULK_LIMIT);
    const body = {
      issueUpdates: batch.map((item) => ({
        fields: {
          project: { key: projectKey },
          issuetype: { name: 'Task' },
          summary: item.summary,
          labels: item.labels,
          ...(item.description ? { description: toDocument(item.description) } : {}),
        },
      })),
    };
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/bulk`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
    await check(response, 'create the work items');
    const data = await response.json();

    // Jira returns the created items in the same order as the request,
    // and lists failures with the position of the failed item.
    const failedPositions = new Set((data.errors ?? []).map((e) => e.failedElementNumber));
    let next = 0;
    batch.forEach((item, position) => {
      if (failedPositions.has(position)) {
        errors.push({ summary: item.summary });
      } else if (data.issues?.[next]) {
        created.push({ ...item, key: data.issues[next].key });
        next += 1;
      }
    });
  }
  return { created, errors };
}

/** Adds and removes labels on one work item, without touching its other labels. */
export async function updateLabels(issueKey, addLabels, removeLabels) {
  const changes = [
    ...addLabels.map((label) => ({ add: label })),
    ...removeLabels.map((label) => ({ remove: label })),
  ];
  if (changes.length === 0) return;
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ update: { labels: changes } }),
  });
  await check(response, `update the labels of ${issueKey}`);
}

/** Adds a comment, used as a simple history of recorded changes. */
export async function addComment(issueKey, lines) {
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ body: toDocument(lines) }),
  });
  await check(response, `comment on ${issueKey}`);
}

/** Moves a work item to a "done" status, using whichever transition the workflow offers. */
export async function moveToDone(issueKey) {
  const listResponse = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
      headers: { Accept: 'application/json' },
    });
  await check(listResponse, `read the workflow of ${issueKey}`);
  const { transitions = [] } = await listResponse.json();

  const toDone = transitions.find((t) => t.to?.statusCategory?.key === 'done');
  if (!toDone) {
    throw new Error(`${issueKey} has no transition to a done status. Move it on the board instead.`);
  }
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ transition: { id: toDone.id } }),
    });
  await check(response, `move ${issueKey} to ${toDone.to.name}`);
  return toDone.to.name;
}

const TEAM_FIELD_TYPE = 'com.atlassian.jira.plugin.system.customfieldtypes:atlassian-team';

/** Finds the ID of Jira's "Team" field (it differs between sites). Returns null if there is none. */
export async function findTeamFieldId() {
  const response = await api.asUser().requestJira(route`/rest/api/3/field`, {
    headers: { Accept: 'application/json' },
  });
  await check(response, 'read the field list');
  const fields = await response.json();
  const team =
    fields.find((f) => f.schema?.custom === TEAM_FIELD_TYPE) ??
    fields.find((f) => f.custom && String(f.name).toLowerCase() === 'team');
  return team?.id ?? null;
}

/**
 * Reads the assignee, reporter and Team field of some work items.
 * @returns {Promise<Map<string, {assignee: object|null, reporter: object|null}>>} by work item key
 */
export async function fetchPeople(issueKeys) {
  const people = new Map();
  let teamFieldId = null;
  try {
    teamFieldId = await findTeamFieldId();
  } catch (error) {
    console.error(error); // without the Team field, owners' teams are used instead
  }
  const keys = [...new Set(issueKeys)].filter((key) => /^[A-Z][A-Z0-9_]+-\d+$/.test(key));

  for (let start = 0; start < keys.length; start += PAGE_SIZE) {
    const batch = keys.slice(start, start + PAGE_SIZE);
    const query = new URLSearchParams({
      jql: `key in (${batch.join(',')})`,
      fields: ['assignee', 'reporter', teamFieldId].filter(Boolean).join(','),
      maxResults: String(PAGE_SIZE),
    });
    const response = await api.asUser().requestJira(route`/rest/api/3/search/jql?${query}`, {
      headers: { Accept: 'application/json' },
    });
    await check(response, 'read the work item owners');
    const data = await response.json();

    const person = (user) =>
      user?.accountId ? { accountId: user.accountId, name: user.displayName ?? 'Unknown name' } : null;
    for (const issue of data.issues ?? []) {
      people.set(issue.key, {
        assignee: person(issue.fields.assignee),
        reporter: person(issue.fields.reporter),
        teamValue: teamFieldId ? issue.fields[teamFieldId] ?? null : null,
      });
    }
  }
  return people;
}
