# synapse-board: Agent instructions

> A personal Project Synapse Planner for coordinating meetings, playtests, issues, and suggestions.
> Single-page app in vanilla JavaScript with localStorage persistence, served by a 28-line Python stdlib server. No build step, no framework, no network calls from the client.

## Reference documents

- `VISION.md`: why the board exists, scope in and out
- `PLAN.md`: current milestone, open tasks, open questions
- `ARCHITECTURE.md`: codemap, data model v2, storage invariants
- `README.md`: what the board is, for humans

Data-model or storage changes require `ARCHITECTURE.md` section 3 and `VISION.md` section 4 first. UI polish and copy fixes require neither.

## Commands

| Task | Command |
|---|---|
| Run | `python3 serve.py 8080` (then open `http://localhost:8080`) |
| Test | `python3 tests/check_headers.py` |
| Lint (full scan) | `git push` triggers the pre-push gate: Lizard, then MegaLinter v10.2.0 in Docker (offline) |
| Lizard check | `.quality/lizard/.venv/bin/python .quality/lizard/lizard_check.py --head HEAD` |
| Refresh code graph | `graphify update .` |
| Query the graph | `graphify query "<question>"` |

## Project layout

- App logic: `assets/app.js` (store, normalize/migrate, render, modals, export/import).
- Shell and style: `index.html` and `assets/app.css`.
- Server: `serve.py`. Regression test: `tests/check_headers.py`.
- Quality tooling: `.quality/lizard/`, `.mega-linter.yml`, `.markdownlint.json`, `.githooks/`.

## Conventions

1. Keep the client dependency-free: no frameworks, no bundlers, no CDN scripts.
2. Persist only through `save()` writing `STORE_KEY`; never write other localStorage keys.
3. Every new persisted record type gets a `normalize*` function applied in `loadState` before use.
4. Schema changes bump the store version and add a migration branch in `loadState`; never reinterpret v2 silently.
5. Interpolate into HTML only through `esc()`; user colors only through `safeColor`.
6. Severity values stay the fixed `SEVERITIES` list; only categories are user-editable.
7. UI updates follow the loop: mutate `state`, then `save()`, then `render()`.
8. New dialogs go through `openDialog`/`closeModal` on `#modal-root`, not bespoke overlays.
9. `serve.py` stays logic-free; behavior changes belong in `assets/app.js`.
10. Run `python3 tests/check_headers.py` before committing.

## Known pitfalls

- Plain `python -m http.server` sends no Cache-Control and browsers keep showing a stale board: always serve through `serve.py` (`tests/check_headers.py` guards this).
- Opening `index.html` over `file://` gives a different localStorage origin than `http://localhost:8080`, so the board looks empty: use `python3 serve.py 8080`.
- Repo directory was renamed from `synapse-testing` to `synapse-board` on 2026-12-09; old shell sessions pointing at the former path are dead, not missing.

## Workflow

- New task: read `PLAN.md` first. Update its Next tasks before starting code.
- Session start: intake summary to the user before any change.
- Session end: update `PLAN.md` (tasks, open questions) so the next session starts oriented. Record new decisions as ADRs through the `overmind-hermes:adr-drafting` skill, never in the plan file.
- Work on topic branches (`feat/<slug>`, `fix/<slug>`); `main` carries only scaffold commits and integrations.
- Backwards compatibility is opt-in: it is required only when the user explicitly says so. Until then, changes and their tests target the new behavior. Do not write old-behavior tests or compatibility shims. When a change's blast radius is unclear, ask before assuming either way. Board data lives in Elijah's browser localStorage, so ask before any change that would drop or corrupt stored data.

## Definition of Done

- At intake, verify the docs/ADR and Graphify Git hooks. Repair missing hooks through the project-intake hook procedure.
- Before committing, check all project documentation affected by the change. Update stale documentation in the same commit. Leave accurate documents unchanged.
- `python3 tests/check_headers.py` passes and the board renders and behaves correctly at `http://localhost:8080` for the changed flow.
- The pre-push gates (Lizard changed-mode, MegaLinter) report zero findings.
- Completed PLAN.md tasks are ticked.
