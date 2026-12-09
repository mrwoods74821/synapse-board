# synapse-board: Plan

> Current milestone: run the quality gates green on the intake scaffold, then take direction for the next board feature.
> Updated 2026-12-09. Linked: `VISION.md` (scope), `AGENTS.md` (conventions).

## 1. Current milestone

The board's core feature set (playtests, issues, suggestions, labels, export/import) shipped through a run of UI polish commits. This session brought the repository to house standards: orientation docs, house .gitignore, Git hooks, MegaLinter config, Lizard in changed mode, and a graphify graph. Done means the intake commit passes the pre-push gates (Lizard, then MegaLinter) and this plan reflects Elijah's next work item.

## 2. Milestones

| # | Milestone | Content | Done when |
|---|---|---|---|
| 1 | Core board | Playtests with checklists, issues/suggestions inbox, labels, export/import, local storage | Feature list in README.md works in the browser at `http://localhost:8080` |
| 2 | Quality scaffold | Orientation docs, hooks, MegaLinter, Lizard (changed mode), graphify graph | Intake commit passes pre-push gates with zero findings |
| 3 | Next feature | To be set by Elijah after intake | TBD |

## 3. Next tasks

- [x] Run the pre-push gates (Lizard, MegaLinter v10.2.0) on the intake commit and fix any findings (milestone 2)
  - **Acceptance**: `git push origin main` exits 0 and the MegaLinter report in `megalinter-reports/` shows zero errors
- [ ] Get Elijah's next board feature and write it into this file as milestone 3 tasks (milestone 3)
  - **Acceptance**: milestone 3 rows carry observable Done-when criteria

## 4. Decisions

Decisions live as ADRs in `docs/architecture/adr/`, written through the `overmind-hermes:adr-drafting` skill. No ADRs yet.

## 5. To decide

- [ ] Storage backwards compatibility: may a store-version bump drop old localStorage data instead of migrating it (decided when: the first data-model change after this intake)?
