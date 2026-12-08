# synapse-board

A personal Project Synapse board for coordinating all playtests, issues, and suggestions.

- Playtest schedule: create playtests with dates, statuses, and pass/fail checklists.
- Issues: file bug reports anywhere in the game, inside or outside a playtest, with notes, pasted console errors, and screenshots.
- Suggestions: a dedicated inbox for ideas, filed the same way.
- Colored labels: name your own labels and pick their colors; severity colors are fixed.
- Export/import JSON backups. Everything is stored locally in the browser.

Serving:

```
python3 serve.py 8080
```

`serve.py` is `http.server` plus `Cache-Control: no-cache`, so browsers always
revalidate and never show a stale board after a deploy. Verify the headers with:

```
python3 tests/check_headers.py
```

