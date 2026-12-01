/**
 * Finds who should hear about a dish change. Shared by the agent and the side panel.
 *
 * 1. Jira: each dish's assignee, reporter and "Team" field.
 * 2. Teamwork Graph: members of each responsible team, or, for dishes without
 *    a team, the teams of the dish owner.
 */
import { parseTeamValue, summariseOwners } from './allergens.js';
import { fetchPeople } from './jira.js';
import { getMembersForTeams, getTeamsForUsers } from './twg.js';

/** @param {{dish: string, workItem: string}[]} dishList */
export async function lookupOwners(dishList) {
  const people = await fetchPeople(dishList.map((d) => d.workItem));
  const records = [...people.values()];

  const teamIds = records.map((p) => parseTeamValue(p.teamValue)?.id);
  const ownersWithoutTeam = records
    .filter((p) => !parseTeamValue(p.teamValue))
    .map((p) => (p.assignee ?? p.reporter)?.accountId);

  const [members, owners] = await Promise.all([
    getMembersForTeams(teamIds),
    getTeamsForUsers(ownersWithoutTeam),
  ]);
  return {
    ...summariseOwners(dishList, people, owners.teamsByUser, members.membersByTeam),
    teamLookupFailures: [...new Set([...members.failures, ...owners.failures])],
  };
}
