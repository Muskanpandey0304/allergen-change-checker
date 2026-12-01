# Privacy policy: Allergen Change Checker

Last updated: 1 December 2026

Allergen Change Checker is an Atlassian Forge app for Jira, made by an independent developer for Atlassian Codegeist 2026. This policy explains what data the app uses and what happens to it.

## Summary

- The app runs entirely on Atlassian's Forge platform. It has no servers of its own and sends no data outside Atlassian.
- The app does not keep its own copy of any data. Everything it creates is saved in your own Jira site.
- The developer cannot see your data.

## What the app reads

When a person in your Jira site uses the app, it reads, with that person's own Jira permissions:

- **Work items in the Jira space being used:** summaries, labels, status and the Team field. This is how the menu, its ingredients and allergens are recorded.
- **People on those work items:** the assignee and reporter (account ID and display name).
- **Teams, from Atlassian Teamwork Graph:** the names of teams and their members, used to show who should be told about a change.

## What the app writes

Only into your Jira site, and only when a person asks for it (usually after confirming):

- labels on menu work items, when an allergen change is recorded
- comments on menu work items, as a history of recorded changes
- new work items, such as label update tasks (which may name a dish owner, a team and its members) and sample menu items
- status changes, when a label update task is marked as done

## What the app stores

The app has no database or file storage of its own and keeps no data after a request finishes.

The Forge platform keeps technical logs for the app, as described in Atlassian's policies. The app's logs record errors, which may include a work item key or an error message from Jira.

## AI

The app's chat agent runs on **Atlassian Rovo**. Messages to the agent and the app's answers are processed by Atlassian under Atlassian's own terms and privacy policy. Which dishes and allergens are affected is decided by the app's code, not by AI.

## Sharing

The app does not sell, share or send data to anyone. Atlassian processes data as the platform provider: see the [Atlassian Privacy Policy](https://www.atlassian.com/legal/privacy-policy).

## Your choices

Removing the app from your site stops all access. The labels, comments and work items it created stay in your Jira site, where you can edit or delete them like any other Jira data.

## Important

The app checks recorded data only. It does not confirm that food is safe and does not meet any food labelling law on its own. A person must confirm every allergen label.

## Contact

Questions or requests: open an issue in this repository's **Issues** tab.
