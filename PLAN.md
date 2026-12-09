# synapse-board: Plan

> Current milestone: auto-archive shipped; awaiting Elijah's next board feature.
> Updated 2026-12-09. Linked: `VISION.md` (scope), `AGENTS.md` (conventions).

## 1. Current milestone

The board's core feature set (playtests, issues, suggestions, labels, export/import) shipped through a run of UI polish commits. This session brought the repository to house standards: orientation docs, house .gitignore, Git hooks, MegaLinter config, Lizard in changed mode, and a graphify graph. Done means the intake commit passes the pre-push gates (Lizard, then MegaLinter) and this plan reflects Elijah's next work item.

## 2. Milestones

| # | Milestone | Content | Done when |
|---|---|---|---|
| 1 | Core board | Playtests with checklists, issues/suggestions inbox, labels, export/import, local storage | Feature list in README.md works in the browser at `http://localhost:8080` |
| 2 | Quality scaffold | Orientation docs, hooks, MegaLinter, Lizard (changed mode), graphify graph | Intake commit passes pre-push gates with zero findings |
| 3 | Meetings planner | Meetings section (date, title) plus per-meeting planning: topics with talking points, discussed/done checkboxes, inline rename, drag-reorder, progress counts | `feat/meetings` commit passes gates and the planner flow works in the browser at `http://localhost:8080` |
| 4 | Event times and zones | Exact optional start times on playtests and meetings with a chosen IANA zone; display always converts to the viewer's own zone | Browser shows a meeting set 5:00 PM EST as local time with a `(set …)` note; date-only records unaffected |
| 5 | Recurring events | Optional repeat rules (daily/weekly/monthly, every N, until date) and per-session durations on playtests and meetings; occurrences shown in detail views, next occurrence drives sidebars/hints | A biweekly meeting set in EST lists converted local occurrences until its end date; finished series read "Ended"; old records unaffected |
| 6 | Auto-archive | Ended playtests move to Archived and ended meetings move to Past marked "Ended" (last occurrence plus duration; infinite series never end); meetings reopened by moving to a future date | Boot and 60-second sweep verified in the browser: yesterday and past-time records archive, today no-time records stay open, reopening works, statuses persist |
| 7 | Suggestion labels | Separate label sets for issues and suggestions (`suggestionCategories` with idea defaults); add/rename/delete and both pick lists are type-scoped; legacy label names survive | Browser checks pass for defaults, per-view adds, rename reassigning only its own type, same-name labels in both sets, and legacy names kept in selects |
| 8 | Trash bin | Deleting playtests, meetings, reports, and suggestions files them in `state.trash` (Trash dialog with Restore / Delete now / Empty trash); entries permanently delete 3 hours after removal, swept at boot and every 60 s; restoring a playtest restores its linked reports | Browser checks pass: 4-kind delete round-trip, restore cascade, purge-now, expired entry removed at boot, deletion persists across reload, sidebar count and dialog render verified |
| 9 | Next feature | To be set by Elijah | TBD |

## 3. Next tasks

- [x] Run the pre-push gates (Lizard, MegaLinter v10.2.0) on the intake commit and fix any findings (milestone 2)
  - **Acceptance**: `git push origin main` exits 0 and the MegaLinter report in `megalinter-reports/` shows zero errors
- [x] Build the Meetings section and meeting planner (milestone 3)
  - **Acceptance**: create/edit meetings, add topics and talking points, check discussed state, reorder topics, reload with everything persisted and old string-topic saves migrated; verified in the browser 2026-12-09
- [x] Add exact times + time zones to meetings and playtests (milestone 4)
  - **Acceptance**: EST-set meeting renders converted local time with original-zone note; DST case correct; edit modal round-trips; persisted; verified in the browser 2026-12-09
- [x] Add recurrence and durations to meetings and playtests (milestone 5)
  - **Acceptance**: repeat rules expand converted local occurrences (monthly re-anchors on the base day), durations show end times, finished series read "Ended", edit modals round-trip, persisted; verified in the browser 2026-12-09
- [x] Auto-archive ended playtests and meetings (milestone 6)
  - **Acceptance**: boot and 60-second sweep archive records whose last occurrence plus duration passed (day resolution when date-only, infinite series never), meetings gain a recomputed `status` so future-dated edits reopen them; statuses persist across reload; verified in the browser 2026-12-09
- [x] Give suggestions their own label set (milestone 7)
  - **Acceptance**: per-view adds, renames, deletes, and pick lists touch only their own list; same-name labels in both sets behave independently; legacy suggestion label names remain selectable; verified in the browser 2026-12-09
- [x] Hold deleted records in a 3-hour trash bin (milestone 8)
  - **Acceptance**: deletes of all four record kinds land in trash; restore returns records intact (playtest restore includes linked reports); expired entries purge at boot and on the minute sweep; verified in the browser 2026-12-09
- [ ] Get Elijah's next board feature and write it into this file as milestone 9 tasks (milestone 9)
  - **Acceptance**: milestone 9 rows carry observable Done-when criteria

## 4. Decisions

Decisions live as ADRs in `docs/architecture/adr/`, written through the `overmind-hermes:adr-drafting` skill. No ADRs yet.

## 5. To decide

- [x] Storage backwards compatibility: may a store-version bump drop old localStorage data instead of migrating it (decided when: the first data-model change after this intake)? Decided 2026-12-09 with the Meetings planner: migrate, never drop; `normalizeTopic` upgrades string topics on load and editors preserve points for unchanged lines.
