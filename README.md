# Allergen Change Checker

A Rovo agent for Jira that helps kitchen teams keep allergen labels correct when an ingredient changes.

> "The satay sauce supplier now includes peanut."

The agent finds every dish that uses the satay sauce, including through other sauces, records the change and creates one label update task per affected dish. Staff then ask **"Which labels are still not updated?"** until every task is done.

Built on Atlassian Forge for Codegeist 2026 (Apps for Specialized Industries).

## What it does

| Ask the agent | What happens |
|---|---|
| Which dishes use Satay sauce? | Lists affected dishes with the chain, for example `Paneer satay > Satay sauce` |
| What allergens are recorded for Paneer satay? | Lists recorded allergens and where each comes from |
| Which dishes have milk recorded? | Lists dishes with milk, plus dishes whose records are incomplete |
| Are any allergen records missing? | Checks the whole menu for gaps, typing mistakes, duplicates and loops |
| The Satay sauce supplier now includes peanut | Records the change and creates label update tasks |
| Satay sauce now also contains Peanut paste | Records the recipe change (a part added or removed) and creates label update tasks showing which allergens changed |
| What is the label wording for Paneer satay? | Gives wording such as `Contains: gluten, milk, soya`, and refuses while the dish's records are incomplete |
| Which dish labels are still not updated? | Lists open label update tasks |
| Who should be told about the Satay sauce change? | Lists each dish's responsible team and its members (Teamwork Graph) |
| Chilli paste contains none of the 10 allergen groups | Records the confirmation, turning UNKNOWN dishes into complete ones |
| I've updated the Paneer satay label | Moves that dish's task to Done |
| Add a dish called Veg biryani made with Rice, Curd | Creates the dish with the right labels |
| Load the sample menu | Creates a made-up vegetarian menu to try it with |

## Screens in Jira

- **Allergen check side panel** on every work item: recorded allergens with their source, the label wording for a dish, which dishes use an ingredient, who to tell about changes, open label tasks, and a warning when records are incomplete.
- **Allergen overview** project page: every dish with its recorded allergens, records to fix and label updates pending.

## Safety rules

- The code, not the AI, decides which dishes and allergens are affected. The agent only explains the result.
- Missing or unclear information gives **UNKNOWN**, never "free from".
- The app never says that food is safe. A person confirms every label.
- It checks recorded data only. It does not claim to meet any food law.

## How the menu is recorded

Each ingredient, sauce or dish is a Jira work item. Its summary is its name, and labels describe it:

| Label | Meaning |
|---|---|
| `ingredient`, `sauce` or `dish` | What kind of item it is |
| `allergen-<group>` | An allergen the item has, for example `allergen-peanuts` |
| `allergen-none` | A person confirmed the item itself adds no allergen |
| `contains-<name>` | The item is made with another item, for example `contains-satay-sauce` |

This app is for vegetarian kitchens. It uses the 10 allergen groups that can occur in vegetarian food, taken from the EU food labelling list: celery, gluten, lupin, milk, mustard, peanuts, sesame, soya, sulphites, tree-nuts.

Label update tasks created by the app have the labels `label-update`, `for-<dish>` and `change-<item>-<add|remove>-<allergen>-<date>`. The change label stops the same change creating duplicate tasks on the same day.

## Try it (judges)

1. Install the app with the installation link from the submission.
2. Open a Jira space (any key), then open **Ask Rovo** and choose **Allergen Change Checker**.
3. Send `Load the sample menu`, confirm, and wait a few seconds. Without Rovo, open the space's **Allergen overview** tab and click **Load sample menu** instead.
4. Try the questions in the table above, in that order.

The sample menu includes **Chilli paste** with no allergen information on purpose, to show the UNKNOWN result for **Spicy paneer rice**.

### Teamwork Graph

When a change is recorded, the app works out who needs to hear about each affected dish:

1. If the dish's Jira **Team** field is set, that is the **responsible team**, and **Atlassian Teamwork Graph** supplies its members.
2. Otherwise the app uses the dish's owner (its assignee, or its reporter if nobody is assigned) and asks Teamwork Graph which teams that person belongs to, saying clearly that no responsible team is set.

The result is added to each label update task, listed in the agent's reply, and shown in the side panel of each dish under **Who to tell about changes**.

- Uses the curated queries `atlassianTeamMembers` and `atlassianUserInTeams` (Teamwork Graph API, Preview).
- Needs the scopes `read:graph:user:atlassian` and `read:graph:team:atlassian`. An organization admin grants them when installing.
- If team information is missing or cannot be loaded, the app says so and still creates every task. "No team found" never means nobody needs to be told.
- To try it, create a team (Atlassian Home > Teams), then set it in the **Team** field of a dish.

### MCP tools (optional)

The read-only actions are also exposed as MCP tools (Rovo MCP, Preview): find affected dishes, get dish allergens, find dishes with an allergen, check menu records, list pending label updates, find who to tell and get label wording. The MCP connection has not been tested. External MCP access is off by default; a site admin must enable it under Atlassian Administration > Apps > Sites > your site > Connected apps.

## Develop

Requirements: Node.js 22 or 24 and the Forge CLI (`npm install -g @forge/cli`).

```
npm install
npm test            # logic tests, no Jira needed
forge lint
forge deploy
forge install       # or: forge install --upgrade
```

| File | Purpose |
|---|---|
| `manifest.yml` | Agent instructions, actions, MCP tools and permissions |
| `src/allergens.js` | All allergen logic (no Jira calls, fully tested) |
| `src/jira.js` | Jira requests, made as the current user |
| `src/twg.js` | Teamwork Graph requests (team members, teams of a person) |
| `src/owners.js` | Combines dish owners and Team fields (Jira) with team data (Teamwork Graph) |
| `src/index.js` | Functions the agent calls |
| `src/resolvers.js` | Backend for the two Jira screens |
| `src/frontend/` | The side panel and overview page (UI Kit) |
| `src/sample-data.js` | Made-up vegetarian sample menu |
| `test/` | Tests for the allergen logic, recipe changes and label wording |

Permissions: `read:jira-work`, `write:jira-work`, `read:graph:user:atlassian` and `read:graph:team:atlassian`. All requests run as the user, so the app sees and changes only what that user can. No data leaves Atlassian.

## Support and privacy

- **Support:** open an issue in this repository's **Issues** tab. Please do not include real customer or personal data.
- **Privacy policy:** [PRIVACY.md](PRIVACY.md)

## Licence

MIT. See [LICENSE](LICENSE).
