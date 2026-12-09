# synapse-board: Architecture

> A shared, local-first playtest coordinator: one vanilla JS single-page app every visitor reads from a board committed to this GitHub repo, with browser localStorage as an instant/offline cache; only repo editors (holding a token) can change it, and a 28-line Python server exists only to force revalidation headers for local dev.
> Linked: `VISION.md` (why it exists), `AGENTS.md` (how to work here),
> `PLAN.md` (what happens next).

## 1. Overview

The board coordinates Project Synapse playtesting for one user. There is no backend API and no build step: `index.html` loads `assets/app.js` and `assets/app.css` directly, and the app renders a sidebar-plus-detail board from a single in-memory `state` object.

All persistence happens in the browser. `loadState()` reads localStorage key `synapse.board.tests.v2`, normalizes every record on the way in, and falls back to migrating the older `synapse.board.tests.v1` shape. `save()` writes the same key. JSON export and import are file downloads and uploads handled entirely client-side.

On top of that local cache, the board is **shared** through this repo: the file `data/board.json` is the one source of truth every visitor sees. At boot `startShared()` fetches it (`SynapseRemote.load()`) and `applyRemote()` overwrites the in-memory `state`, so a visitor and an editor load the same meetings, playtests, reports, suggestions, docs, images and transcripts. For an editor, `save()` also calls `scheduleCommit()`, which debounces and PUTs the whole board back to GitHub (`doCommit` → `SynapseRemote.commit`); the Contents API needs the current blob sha, so if another editor committed first GitHub answers 409 and the app offers a Reload instead of clobbering. Editing is gated on a GitHub fine-grained token held in its own localStorage key (`synapse.…ken`, never in `state` or Export JSON); no token means read-only — `applyEditAffordances()` disables mutating controls and the central click/change/submit/drag handlers refuse anything not in `SAFE_ACTIONS`. GitHub itself is the real gatekeeper: a commit without a write-capable token is rejected server-side, so a viewer's edits never leave their own browser. Images are committed as files under `data/img/` (the board stores only the site-relative url); recording audio/video is never committed — its bytes stay in the uploader's IndexedDB, while the generated transcript text is stored on the recording record and shared to everyone.

`serve.py` wraps `http.server.SimpleHTTPRequestHandler` to add `Cache-Control: no-cache` on every response. That exists because plain `python -m http.server` sends no cache headers and browsers showed a stale board after deploys. `tests/check_headers.py` guards that behavior.

Data model v2: playtests hold checklists only. Issues and suggestions are top-level records tagged with a source (a playtest id or the literal `"general"`) and a user-named color category; issues and suggestions draw labels from separate lists (`categories` and `suggestionCategories`, each additive with its own defaults), and `labelListFor(type)` picks the right one while `catColor` resolves names across both. Severities are a fixed list (`SEVERITIES`). Meetings are top-level records with a title, a date (YYYY-MM-DD), a list of discussion topics, and a created timestamp; `normalizeV2` treats the `meetings` collection as additive and defaults it to empty for pre-Meetings saves. Each topic is an object (`text`, `done`, `points[]`) and each point an object (`text`, `done`); plain-string topics from earlier saves are upgraded on load by `normalizeTopic`. Playtests and meetings may also carry an exact start: `time` ("HH:MM", empty means date-only) plus `tz` (IANA zone the time was set in, empty means viewer-local). The pair resolves to one instant via `zonedWallTimeToUtc` (Intl offset iteration, DST-safe); all displays convert that instant to the viewer's own zone (`eventTimeShort`, `eventTimeFull`), so a meeting set in EST renders as local Mountain time. `duration` (minutes, 0 = unset) adds end times, and `recurrence` (`freq` daily/weekly/monthly or none, `interval`, `until` date) expands occurrences at render time via `occurrenceDates`/`nextOccurrence` (UTC calendar arithmetic, monthly re-anchors on the base day and clamps short months; capped expansion, nothing materialized in storage). `lastOccurrenceDate`/`endedInstant`/`eventEnded` derive when a record ends (last occurrence plus duration, day resolution when date-only, never for infinite series); `autoArchive` runs at boot and every 60 s: ended playtests flip to `archived` one-way (manual status stays the escape hatch) and meeting `status` (`scheduled`/`archived`, additive field defaulted by `normalizeMeeting`) is recomputed both ways, so moving a meeting to a future date reopens it.

## 2. Codemap

| Module | Lives in | What it does |
|---|---|---|
| Store and schema | `assets/app.js` top section: `STORE_KEY`, `OLD_KEY`, `normalizeV2`, `normalizePlaytest`, `normalizeIssue`, `normalizeMeeting`, `normalizeTopic`, `normalizePoint`, `normalizeCategories`, `normalizeTrashEntry`, `migrateFromV1`, `loadState`, `save` | Load, migrate, normalize, and persist the whole board state |
| Shared storage | `assets/remote.js` (`window.SynapseRemote`) + `assets/app.js`: `startShared`, `applyRemote`, `resetSelection`, `scheduleCommit`, `doCommit`, `publishBoard`, `commitImages`, `applyEditAffordances`, `connectDialogHTML` | Everyone reads committed `data/board.json`; token holders write it back via GitHub Contents API (sha-based, 409 → Reload prompt, never silent clobber) and commit images under `data/img/`; read-only enforced client-side and by GitHub itself |
| Trash bin | `assets/app.js`: `moveToTrash`, `restoreTrash`, `trashDialogHTML`, `openTrash` (constant `TRASH_KINDS` sits with the top constants because normalization runs at load time) | Deleted records (playtest, meeting, report, suggestion, recording) rest permanently in `state.trash` until restored; nothing auto-purges |
| Meeting recordings | `assets/app.js`: `normalizeRecording`, `recordingsHTML`, `recordingRowHTML`, `transcriptPanelHTML`, `transcribeById`, `deleteRecording`, `ensureRecordingStates` + `assets/mediadb.js` (`window.SynapseMedia`) | Attach audio/video to a meeting (bytes + transcript stored in IndexedDB `synapse-media`), play it back, keep metadata in state so it round-trips through Trash; `add-recording` enforces `REC_MAX_BYTES` (10 GB) and stores files over `REC_AUTO_TRANSCRIBE` (500 MB) without auto-running ASR |
| Transcript pipeline | `assets/transcribe.js` (`window.SynapseTranscribe`) + `assets/app.js` Transcription dialog (`transcribeCfg`, `transcribeSettingsHTML`) | `buildTranscript` calls the user's OpenAI-compatible gateway for ASR (`callAsr`) then a chat model (`sectionize`) to title each stretch and split where the topic changes; pure helpers (`linesFromAsr`, `assembleSections`, `parseSectionReply`) are unit-tested in `tests/transcribe.test.mjs`; `buildTranscriptDocx` packages a transcript into a dependency-free Word `.docx` (store-mode ZIP of OOXML parts via `zipStore`/`crc32`), triggered by the Transcript panel's Download button (`downloadTranscriptDocx`) |
| Rendering | `assets/app.js`: `render`, `renderSidebar`, `renderDetail`, the `*HTML` builders (`playtestsSidebarHTML`, `issuesSidebarHTML`, `playtestDetailHTML`, `issueCardHTML`, `checklistHTML`) | Rebuild sidebar and detail panes from state as HTML strings |
| Modals | `assets/app.js`: `openDialog`, `closeModal`, `playtestModal`, `issueModal`, `renameCategoryModal`, `meetingModal` | Create/edit dialogs including file attachments via `fileToImage` |
| Meetings view | `assets/app.js`: `normalizeMeeting`, `normalizeTopic`, `normalizePoint`, `meetingHint`, `meetingsSidebarHTML`, `meetingsDetailHTML`, `topicsHTML` | Meeting planner: topics with talking points, discussed/done checkboxes, inline rename, drag-reorder, progress bar |
| Interactions | `assets/app.js`: `clickActions`, `formHandlers`, `toggleDone`, `commitItemEdit`, drag-reorder handlers (`clearDragMarks`), export/import (`doExport`, `import-file` input), auto-archive sweep (`autoArchive`, `lastOccurrenceDate`, `endedInstant`, `eventEnded`, `seriesFinished`) | Dispatch-map event handlers (one entry per `data-action`/`data-form`), inline edits, label reordering, JSON backup, 60-second archive sweep |
| Server | `serve.py` | Static file serving with `Cache-Control: no-cache` |
| Header regression test | `tests/check_headers.py` | Proves 200-with-header then conditional-GET 304 |
| Style and shell | `index.html`, `assets/app.css` | Static shell (`#sidebar`, `#detail`, `#modal-root`, `#lightbox`) and all styling |
| Quality tooling | `.quality/lizard/`, `.mega-linter.yml`, `.githooks/` | Complexity gate, lint scan config, Git hooks |

State flows one way: events mutate `state`, then call `save()` and `render()`. There is no router; view switching is `state.view` plus the nav in `viewNavHTML`. The server has zero application logic.

## 3. Invariants and boundaries

- Network egress is exactly two places: `assets/remote.js` (`fetch` to `api.github.com` — read/commit `data/board.json` and image files) and `assets/transcribe.js` (`fetch` to the user-configured transcription gateway). There is still no first-party backend and no `WebSocket`. Board data crosses persistence boundaries through localStorage (instant cache), the committed `data/board.json` (shared truth), `data/img/` files (shared images), IndexedDB `synapse-media` (local-only audio/video bytes), and export/import; a recording's audio never leaves its uploader's browser, and shared transcripts are text only.
- Secrets live in their own localStorage keys, never in `state`, so they are excluded from `save()`, the committed board, and Export/Import JSON: the gateway API key in `TRANSCRIBE_KEY`, and the GitHub editor token in `TOKEN_KEY`.
- Every persisted record passes through a `normalize*` function on load before any code reads it. Unknown or hand-edited fields must not reach the renderers.
- The store version gates schema changes: `loadState` accepts `version === 2` and migrates v1; new schemas bump the key and add a migration, never silently reinterpret v2.
- `serve.py` stays logic-free beyond headers. Anything with behavior belongs in app.js.
- Severity values are the fixed `SEVERITIES` list. Only categories (labels) are user-defined.

## 4. Cross-cutting concerns

- HTML escaping: `esc()` in `assets/app.js` guards every interpolated value; screenshot ids and dates are generated helpers (`uid`, `todayISO`).
- Color safety: `safeColor` validates user-picked label colors against a palette fallback.
- Storage failure handling: `save()` swallows quota errors in try/catch; export is the user's backup path.
- Cache policy: every response carries `Cache-Control: no-cache`; `tests/check_headers.py` is the canonical check.

## 5. Technology and data

- Language: vanilla ES2020 JavaScript (no framework, no build step); Python 3 standard library for serving
- Frameworks: none
- Storage: committed GitHub files `data/board.json` + `data/img/*` (shared board); browser localStorage under `synapse.board.tests.v2` (v1 auto-migrated) as an instant/offline cache; IndexedDB `synapse-media` for local audio/video; JSON export/import files for backups
- Testing: `python3 tests/check_headers.py` (stdlib only, no pytest) and `node --test` (`tests/*.test.mjs` incl. `remote.test.mjs`, `transcribe.test.mjs`)
- External services: GitHub Contents API (shared board + images); user-configured OpenAI-compatible transcription gateway

## 6. Drift review

Last confirmed accurate: 2026-12-09.
