# synapse-board: Vision

> One personal board that replaces the scattered notes, chat logs, and forgotten screenshots Elijah keeps for Project Synapse playtesting.
> Status: active. Linked documents: `AGENTS.md` (how to work here), `PLAN.md` (what happens next), `README.md` (what it is)

## 1. Vision

Project Synapse is Elijah's game project, and its playtests, bug reports, and suggestions currently live in too many places. This board gives one local-first place to schedule playtests with pass/fail checklists, file issues and suggestions with notes, console errors, and screenshots, and review everything through colored labels. It exists to keep the coordinator's loop tight: play, record, triage, fix, retest.

## 2. Problem

- Playtest dates and checklist items live in prose notes Elijah has to re-read in full to find anything.
- Console errors and screenshots pasted into chats get lost before triage.
- Ideas filed mid-playtest vanish without a dedicated inbox.
- No shared vocabulary: severity and labels are ad hoc per note.
- Backup is manual copy of whatever files held the notes; JSON export/import makes it one click.

## 3. Users

Single user: Elijah. He coordinates Project Synapse playtesting and is the only person who runs, edits, or serves the board.

## 4. Scope

- In: playtest scheduling with dates, statuses, and pass/fail checklists; issues and suggestions as top-level records tagged with a source (playtest or general); user-named color labels; fixed severity colors (low, medium, high, blocker); screenshots and pasted console errors inside reports; JSON export and import; local-only storage in the browser; a tiny no-cache static server.
- Out: multi-user collaboration and accounts; server-side database or sync; mobile app; integration with GitHub or other trackers; notifications.

## 5. Success looks like

- A full playtest cycle (schedule, run, checklist, file issues, triage, retest) happens entirely on the board.
- Every console error and screenshot from a playtest session is attached to a report by the end of that session.
- A JSON export opened in a fresh browser profile restores the board exactly.

## 6. Anti-goals

- A Jira-shaped tracker with workflows, assignees, and sprints.
- A framework SPA with a build pipeline, node_modules, and a dev server.
- A hosted service with accounts, where the data leaves the machine.

## 7. To decide

- [ ] Whether cross-device access needs a sync story (decided when: Elijah runs the board on a second machine regularly)
