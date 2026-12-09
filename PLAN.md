# synapse-board: Plan

> Current milestone: Meetings planner shipped; awaiting Elijah's next board feature.
> Updated 2026-12-09. Linked: `VISION.md` (scope), `AGENTS.md` (conventions).

## 1. Current milestone

The board's core feature set (playtests, issues, suggestions, labels, export/import) shipped through a run of UI polish commits. This session brought the repository to house standards: orientation docs, house .gitignore, Git hooks, MegaLinter config, Lizard in changed mode, and a graphify graph. Done means the intake commit passes the pre-push gates (Lizard, then MegaLinter) and this plan reflects Elijah's next work item.

## 2. Milestones

| # | Milestone | Content | Done when |
|---|---|---|---|
| 1 | Core board | Playtests with checklists, issues/suggestions inbox, labels, export/import, local storage | Feature list in README.md works in the browser at `http://localhost:8080` |
| 2 | Quality scaffold | Orientation docs, hooks, MegaLinter, Lizard (changed mode), graphify graph | Intake commit passes pre-push gates with zero findings |
| 3 | Meetings planner | Meetings section (date, title) plus per-meeting planning: topics with talking points, discussed/done checkboxes, inline rename, drag-reorder, progress counts | `feat/meetings` commit passes gates and the planner flow works in the browser at `http://localhost:8080` |
| 4 | Next feature | To be set by Elijah | TBD |

## 3. Next tasks

- [x] Run the pre-push gates (Lizard, MegaLinter v10.2.0) on the intake commit and fix any findings (milestone 2)
  - **Acceptance**: `git push origin main` exits 0 and the MegaLinter report in `megalinter-reports/` shows zero errors
- [x] Build the Meetings section and meeting planner (milestone 3)
  - **Acceptance**: create/edit meetings, add topics and talking points, check discussed state, reorder topics, reload with everything persisted and old string-topic saves migrated; verified in the browser 2026-12-09
- [ ] Get Elijah's next board feature and write it into this file as milestone 4 tasks (milestone 4)
  - **Acceptance**: milestone 4 rows carry observable Done-when criteria

## 4. Decisions

Decisions live as ADRs in `docs/architecture/adr/`, written through the `overmind-hermes:adr-drafting` skill. No ADRs yet.

## 5. To decide

- [x] Storage backwards compatibility: may a store-version bump drop old localStorage data instead of migrating it (decided when: the first data-model change after this intake)? Decided 2026-12-09 with the Meetings planner: migrate, never drop; `normalizeTopic` upgrades string topics on load and editors preserve points for unchanged lines.
