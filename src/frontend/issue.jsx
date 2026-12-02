/**
 * Side panel on a Jira work item: shows recorded allergens for a menu item.
 * UI Kit: only components from @forge/react can be used here.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Heading,
  Inline,
  List,
  ListItem,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const KIND_NAMES = { ingredient: 'Ingredient', sauce: 'Sauce', dish: 'Dish' };
const TEAMS_SHOWN = 6; // the panel is narrow, so long team lists are shortened
const MEMBERS_SHOWN = 8;

/** Dish owner and their teams. Teams come from Atlassian Teamwork Graph. */
function WhoToTell() {
  const [owners, setOwners] = useState(null);

  useEffect(() => {
    invoke('getDishOwners')
      .then(setOwners)
      .catch((error) => setOwners({ error: error.message }));
  }, []);

  if (!owners) return <Spinner label="Finding the dish owner" size="small" />;
  if (owners.error) return <Text>Owner and teams could not be loaded.</Text>;
  const row = owners.dishes?.[0];
  if (!row) return null;

  if (row.responsibleTeam) {
    return (
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Strong>Responsible team:</Strong>
          <Lozenge appearance="success" isBold>
            {row.responsibleTeam}
          </Lozenge>
        </Inline>
        {row.teamMembers === null && <Text>Team members could not be loaded.</Text>}
        {row.teamMembers?.length === 0 && <Text>No members found for this team.</Text>}
        {row.teamMembers?.length > 0 && (
          <Text>
            <Strong>Members:</Strong> {row.teamMembers.slice(0, MEMBERS_SHOWN).join(', ')}
            {row.teamMembers.length > MEMBERS_SHOWN
              ? ` and ${row.teamMembers.length - MEMBERS_SHOWN} more`
              : ''}
          </Text>
        )}
        <Text>Members from Atlassian Teamwork Graph.</Text>
      </Stack>
    );
  }

  return (
    <Stack space="space.100">
      <Text>No responsible team is set. Set the Team field on this dish to choose one.</Text>
      <Text>
        <Strong>Owner:</Strong> {row.owner ?? 'none recorded'}
        {row.ownerRole === 'reporter' ? ' (reporter, no assignee)' : ''}
      </Text>
      {row.teams === null && <Text>Team lookup did not work.</Text>}
      {row.teams?.length === 0 && <Text>No team found for the owner.</Text>}
      {row.teams?.length > 0 && (
        <Inline space="space.100" shouldWrap>
          {row.teams.slice(0, TEAMS_SHOWN).map((team) => (
            <Lozenge key={team} appearance="new">
              {team}
            </Lozenge>
          ))}
          {row.teams.length > TEAMS_SHOWN && (
            <Text>and {row.teams.length - TEAMS_SHOWN} more</Text>
          )}
        </Inline>
      )}
      <Text>Owner's teams, from Atlassian Teamwork Graph.</Text>
    </Stack>
  );
}

function ItemView({ view }) {
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Lozenge>{KIND_NAMES[view.kind] ?? 'No kind label'}</Lozenge>
        {view.complete ? (
          <Lozenge appearance="success">Records complete</Lozenge>
        ) : (
          <Lozenge appearance="removed" isBold>
            Unknown: records incomplete
          </Lozenge>
        )}
      </Inline>

      {!view.complete && (
        <SectionMessage appearance="warning" title="Allergens cannot be fully confirmed">
          <List type="unordered">
            {view.problems.map((problem) => (
              <ListItem key={problem}>{problem}</ListItem>
            ))}
          </List>
        </SectionMessage>
      )}

      <Heading size="xsmall">Recorded allergens</Heading>
      {view.allergens.length ? (
        <List type="unordered">
          {view.allergens.map(({ allergen, chain }) => (
            <ListItem key={allergen}>
              <Strong>{allergen}</Strong> from {chain}
            </ListItem>
          ))}
        </List>
      ) : (
        <Text>None recorded. This does not mean the item is free from allergens.</Text>
      )}

      {view.kind !== 'dish' && (
        <>
          <Heading size="xsmall">Used in dishes</Heading>
          {view.usedIn.length ? (
            <List type="unordered">
              {view.usedIn.map(({ dish, chain }) => (
                <ListItem key={dish}>{chain}</ListItem>
              ))}
            </List>
          ) : (
            <Text>No recorded dish uses this item.</Text>
          )}
        </>
      )}

      {view.kind === 'dish' && view.labelText && (
        <>
          <Heading size="xsmall">Label wording</Heading>
          {view.labelText.available ? (
            <Text>
              <Strong>{view.labelText.labelText}</Strong>
            </Text>
          ) : (
            <Text>Not available until the records are complete.</Text>
          )}
        </>
      )}

      {view.kind === 'dish' && (
        <>
          <Heading size="xsmall">Who to tell about changes</Heading>
          <WhoToTell />
        </>
      )}

      {view.pendingTasks.length > 0 && (
        <SectionMessage appearance="information" title="Label update pending">
          <Text>Open label tasks: {view.pendingTasks.join(', ')}</Text>
        </SectionMessage>
      )}

      <Text>Based on recorded data only. A person must confirm every label.</Text>
    </Stack>
  );
}

function App() {
  const [view, setView] = useState(null);

  useEffect(() => {
    invoke('getItemView')
      .then(setView)
      .catch((error) => setView({ error: error.message }));
  }, []);

  if (!view) return <Spinner label="Checking allergens" />;
  if (view.error) {
    return (
      <SectionMessage appearance="error" title="The check did not finish">
        <Text>{view.error}</Text>
      </SectionMessage>
    );
  }
  if (view.type === 'task') {
    return (
      <Text>
        This is a label update task ({view.status}). Check the dish record, update the label, then
        move this task to Done.
      </Text>
    );
  }
  if (view.type === 'other') {
    return (
      <Text>
        This work item is not a menu item. Add the label ingredient, sauce or dish to include it.
      </Text>
    );
  }
  return <ItemView view={view} />;
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
