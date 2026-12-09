# synapse-board: Plan

> Current milestone: milestone 14 (shared repo-backed board with editor-only
> writes) shipped; awaiting Elijah's next board feature.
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
| 9 | Meeting docs and live state | Link documents (any http/https URL) to meetings; a timed meeting becomes Active at its start time; with a duration it closes when the duration elapses, with no duration it stays Active until End meeting records the occurrence date (`manualEndedDates`) | Browser checks pass: doc add/delete round-trip with scheme auto-fill, Active chip at start time, duration window respected, End meeting deactivates and moves to Past, state survives reload |
| 10 | Manual meeting status | Auto / Active / Archived segmented control in the meeting header plus a Status field in the meeting dialog, mirroring playtests; manual choices persist through the sweep, End meeting releases an Active meeting back to automatic handling, rescheduling an archived meeting returns it to Auto | Browser checks pass: pin Active survives reload on an expired meeting, pin Archived survives reload on a future meeting, End clears Active, dialog preselects and changes status, zero console errors |
| 11 | Plain agenda topics | Meeting topics and talking points are a plain list, not a checklist: no topic/point checkboxes, no discussed counts or progress bar; add, rename, delete, talking-point nesting, and drag-reorder stay | Browser checks pass: zero checkboxes inside the meeting agenda, card shows "N topics", legacy discussed flags dropped on load without breaking rows, drag-reorder still works |
| 12 | Never-delete data model | Trash is permanent (no purge, no Delete now / Empty trash, no 3-hour sweep); recordings added as a trashable kind; Import JSON merges into current state (union by id, labels unioned, trash deduped) instead of replacing | Browser checks pass: no purge/empty controls in the trash dialog, delete round-trips across all five kinds, merge import keeps existing records and adds new ones |
| 13 | Meeting recordings + transcripts | Attach audio/video to a meeting (stored in IndexedDB); a Transcription dialog holds the gateway URL/key/models; ASR + an LLM produce a transcript split into auto-titled sections that break when the topic changes, each line timestamped, click-to-seek, and downloadable as a Word .docx | Browser E2E passes: a real WAV uploads, transcribes against the LAN gateway into titled sections (e.g. "Autosave checkpoints", "Multiplayer roadmap"), persists across reload via IndexedDB, seek and delete/restore work; Download .docx exports the transcript (output identifies as "Microsoft Word 2007+", all ZIP CRCs pass, every XML part well-formed); `node --test` 12/12 |
| 14 | Shared board + editor-only writes | The board is one committed file `data/board.json` (plus image files under `data/img/`) that every visitor reads; only someone holding a repo-scoped GitHub token can add/edit/delete, with changes auto-committed via the Contents API (sha-based; 409 → Reload prompt, never silent clobber). Transcript text is shared to all; recording audio/video stays in the uploader's browser | Browser checks pass: no token → read-only (controls disabled and GitHub rejects writes); token → edit commits to `main`, an unauthenticated fetch reads back the same board, and an uploaded image is served from `data/img/`; `node --test` 27/27 incl. `remote.test.mjs` |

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
- [x] Link documents to meetings; auto-activate meetings at start time; open-ended meetings require manual end (milestone 9)
  - **Acceptance**: doc links (with optional label) add/delete from the meeting detail and open in a new tab; a meeting with a start time shows ● Active in lists and detail once the time passes, with a duration only inside the window; without a duration it stays Active until End meeting, which moves it to Past marked Ended and persists across reload; verified in the browser 2026-12-09
- [x] Give meetings playtest-style manual status control (milestone 10)
  - **Acceptance**: Auto / Active / Archived segment in the meeting header and a Status field in the dialog; Active pins ● Active (even past its window), Archived pins Past with an Archived hint, both survive boot and 60-second sweeps; End meeting releases a pinned Active meeting to automatic handling and marks the occurrence ended; rescheduling an archived meeting flips it back to Auto; verified in the browser and by ad-hoc checks (27 assertions) 2026-12-09
- [x] Make meeting topics a plain agenda list instead of a checklist (milestone 11)
  - **Acceptance**: no checkboxes on topics or talking points, no discussed count or progress bar; sidebar card shows "N topics"; legacy `done` flags are dropped on load; add/rename/delete/nesting/drag-reorder unaffected; verified in the browser and by ad-hoc checks 2026-12-09
- [x] Make the data model never-delete: permanent Trash + merge import (milestone 2026-12-09 request)
  - **Acceptance**: no purge / Delete now / Empty trash anywhere in the Trash dialog and no time-based sweep; all five record kinds (playtest, meeting, report, suggestion, recording) round-trip through Trash; Import JSON adds new records and updates same-id records without discarding current data; verified in the browser 2026-12-09
- [x] Add meeting recordings with automatic structured transcripts (milestone 13)
  - **Acceptance**: attach audio/video to a meeting; it transcribes via a user-configured OpenAI-compatible gateway into sections that carry auto-generated titles and split when the conversation's topic changes; each line is timestamped with a click-to-seek control and speaker label; media + transcript persist in IndexedDB across reload; gateway key is kept out of Export JSON; verified end-to-end in the browser against the LAN gateway (a 25 s clip split into Opening / Autosave checkpoints / Multiplayer roadmap) with `node --test` 12/12 2026-12-09
- [x] Download a transcript as a Word .docx (milestone 13 follow-up)
  - **Acceptance**: the Transcript panel shows a "Download .docx" button that exports the titled sections (heading per section, timestamped speaker lines) with no third-party library; the produced file identifies as "Microsoft Word 2007+", every ZIP CRC verifies, and all XML parts parse; clicking it in the browser downloads `<meeting>-transcript.docx`; `node --test` covers the builder 12/12 2026-12-09
- [x] Raise the recording upload cap to 10 GB (milestone 13 follow-up)
  - **Acceptance**: the "Add recording" upload accepts audio/video up to 10 GB per file (was 500 MB); over-limit files are rejected with the actual size in the message and not stored; files over 500 MB are stored but not auto-transcribed (press Create transcript) so multi-GB POSTs are opt-in; storage/quota failures report the size; browser checks pass for 11 GB reject, 600 MB store-without-auto, 100 MB auto-transcribe, and a real 1.2 MB upload producing a titled transcript 2026-12-09
- [x] Make the board shared: everyone sees one committed board; only repo editors can change it (milestone 14)
  - **Acceptance**: at load, every visitor reads committed `data/board.json` so they see the same meetings, playtests, reports, suggestions, docs, images and transcripts; without a token the app is read-only (mutating controls disabled and a toast explains, and any committed write without a write-capable token is rejected by GitHub); with a repo-scoped fine-grained token, edits commit back to `main` automatically (debounced) with sha-based conflict handling (409 → Reload, no clobber), the first board publishes from an editor's browser, screenshots commit as `data/img/*` files referenced by url, and recording audio/video stays local while transcript text is shared; verified in the browser (viewer read-only, editor publish + edit round-trip, unauthenticated read-back, image served via raw.githubusercontent) and `node --test` 27/27 2026-12-09
- [ ] Get Elijah's next board feature and write it into this file as milestone 15 tasks (milestone 15)
  - **Acceptance**: milestone 15 rows carry observable Done-when criteria

## 4. Decisions

Decisions live as ADRs in `docs/architecture/adr/`, written through the `overmind-hermes:adr-drafting` skill. No ADRs yet.

## 5. To decide

- [x] Storage backwards compatibility: may a store-version bump drop old localStorage data instead of migrating it (decided when: the first data-model change after this intake)? Decided 2026-12-09 with the Meetings planner: migrate, never drop; `normalizeTopic` upgrades string topics on load and editors preserve points for unchanged lines.
