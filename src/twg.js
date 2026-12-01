/**
 * Atlassian Teamwork Graph (Preview): finds the teams a person belongs to,
 * so the right kitchen team hears about an allergen change.
 *
 * Uses the curated query `atlassianUserInTeams`, which needs no query
 * registration. Needs the scopes read:graph:user:atlassian and
 * read:graph:team:atlassian, granted by an organization admin at install.
 *
 * If a scope is missing, Teamwork Graph returns fewer rows without an error,
 * so "no team found" never means "nobody needs to know".
 */
import api, { NeedsAuthenticationError } from '@forge/api';

const MAX_TEAMS = 25; // the API returns at most 25 rows per request

const USER_TEAMS_QUERY = `
  query allergenChecker_userTeams($userId: ID!, $first: Int) {
    atlassianUserInTeams(userId: $userId, first: $first) {
      edges {
        node {
          __typename
          ... on AtlassianTeam {
            id
            displayName
          }
        }
      }
    }
  }
`;

const TEAM_MEMBERS_QUERY = `
  query allergenChecker_teamMembers($teamAri: ID!, $first: Int) {
    atlassianTeamMembers(teamAri: $teamAri, first: $first) {
      edges {
        node {
          __typename
          ... on AtlassianUser {
            accountId
            name
          }
        }
      }
    }
  }
`;

/** Teamwork Graph identifies a person by an ARI built from the account ID. */
export function userAri(accountId) {
  return `ari:cloud:identity::user/${accountId}`;
}

/** Reads the team list out of a Teamwork Graph response. Exported for tests. */
export function parseUserTeams(json) {
  if (json?.errors?.length) {
    const codes = json.errors.map((e) => e.extensions?.code || e.message).join(', ');
    throw new Error(`Teamwork Graph returned an error: ${codes}`);
  }
  const edges = json?.data?.atlassianUserInTeams?.edges ?? [];
  return edges
    .map((edge) => edge?.node)
    .filter((node) => node?.id && node?.displayName)
    .map((node) => ({ id: node.id, name: node.displayName }));
}

/** Teams are identified by an ARI. Jira's Team field may give a plain ID or an ARI. */
export function teamAri(teamId) {
  const id = String(teamId);
  return id.startsWith('ari:') ? id : `ari:cloud:identity::team/${id}`;
}

/** Reads the member list out of a Teamwork Graph response. Exported for tests. */
export function parseTeamMembers(json) {
  if (json?.errors?.length) {
    const codes = json.errors.map((e) => e.extensions?.code || e.message).join(', ');
    throw new Error(`Teamwork Graph returned an error: ${codes}`);
  }
  const edges = json?.data?.atlassianTeamMembers?.edges ?? [];
  return edges
    .map((edge) => edge?.node)
    .filter((node) => node?.accountId)
    .map((node) => ({ accountId: node.accountId, name: node.name ?? 'Unknown name' }));
}

/** Returns the members of one team (at most 25). */
export async function getTeamMembers(teamId) {
  const response = await api
    .asUser()
    .requestTeamworkGraph(TEAM_MEMBERS_QUERY, { teamAri: teamAri(teamId), first: MAX_TEAMS });
  if (!response.ok) {
    console.error(`Teamwork Graph request failed: ${response.status} ${await response.text()}`);
    throw new Error(`Teamwork Graph could not be reached (status ${response.status}).`);
  }
  return parseTeamMembers(await response.json());
}

/**
 * Looks up members for several teams at once.
 * @returns {Promise<{membersByTeam: Map<string, object[]>, failures: string[]}>}
 */
export async function getMembersForTeams(teamIds) {
  const unique = [...new Set(teamIds.filter(Boolean))];
  const membersByTeam = new Map();
  const failures = [];

  const results = await Promise.allSettled(unique.map((id) => getTeamMembers(id)));
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      membersByTeam.set(unique[i], result.value);
    } else if (result.reason instanceof NeedsAuthenticationError) {
      throw result.reason;
    } else {
      failures.push(result.reason?.message ?? 'Unknown error');
    }
  });
  return { membersByTeam, failures: [...new Set(failures)] };
}

/** Returns the teams one person belongs to, as the current user is allowed to see them. */
export async function getUserTeams(accountId) {
  const response = await api
    .asUser()
    .requestTeamworkGraph(USER_TEAMS_QUERY, { userId: userAri(accountId), first: MAX_TEAMS });
  if (!response.ok) {
    console.error(`Teamwork Graph request failed: ${response.status} ${await response.text()}`);
    throw new Error(`Teamwork Graph could not be reached (status ${response.status}).`);
  }
  return parseUserTeams(await response.json());
}

/**
 * Looks up teams for several people at once.
 * @returns {Promise<{teamsByUser: Map<string, {id: string, name: string}[]>, failures: string[]}>}
 */
export async function getTeamsForUsers(accountIds) {
  const unique = [...new Set(accountIds.filter(Boolean))];
  const teamsByUser = new Map();
  const failures = [];

  const results = await Promise.allSettled(unique.map((id) => getUserTeams(id)));
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      teamsByUser.set(unique[i], result.value);
    } else if (result.reason instanceof NeedsAuthenticationError) {
      // Forge must receive this so it can ask the user to allow access.
      throw result.reason;
    } else {
      failures.push(result.reason?.message ?? 'Unknown error');
    }
  });
  return { teamsByUser, failures: [...new Set(failures)] };
}
