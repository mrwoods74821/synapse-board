# synapse-board

A personal Project Synapse Planner for coordinating meetings, playtests, issues, and suggestions.

**Live site: <https://mrwoods74821.github.io/synapse-board/>** (GitHub Pages, deploys automatically on every push to `main`).

- Playtest schedule: create playtests with dates, optional exact start times and zones, durations, and repeating series (daily/weekly/monthly with an end date), plus pass/fail checklists.
- Meetings: schedule meetings with dates, exact times, and time zones, optionally repeating (daily/weekly/monthly, every N, until an end date) with per-session durations; link documents (Google Docs, PDFs, any URL) to each meeting; plan discussion topics, talking points, discussed/done checkboxes, drag-to-reorder topics, and covered-progress counts. A timed meeting becomes **Active** the moment its start time arrives; with a duration it closes when the duration elapses, and with no duration it stays Active until you press End meeting.
- Issues: file bug reports anywhere in the game, inside or outside a playtest, with notes, pasted console errors, and screenshots. Suggestions take notes and screenshots only.
- Suggestions: a dedicated inbox for ideas, filed the same way.
- Auto-archive: once a playtest's or meeting's last occurrence (plus duration) has passed, the playtest moves to Archived and the meeting moves to Past marked "Ended". A meeting follows the clock only while its status is the automatic Auto; pin it with the Auto / Active / Archived control in the meeting header (or the status field in its dialog), just like playtests. Rescheduling an archived meeting returns it to Auto; playtests reopen via their status control.
- Colored labels: name your own labels and pick their colors; issues and suggestions keep separate label sets (suggestions start with idea-friendly defaults), and the board ships fixed severity colors.
- Trash bin: deleting a playtest, meeting, report, or suggestion moves it to the Trash (sidebar button) instead of losing it. Restore or purge any time; items are permanently deleted 3 hours after removal. Restoring a playtest brings back the reports deleted with it.
- Export/import JSON backups. The browser keeps all data locally.

Status: active, single-user. The site is hosted on GitHub Pages, but every
board stays in the browser that created it (localStorage); publishing the
site shares the code, not the data. Use Export/Import JSON to move a board
between browsers.

## Installation

No packages to install. Python 3 is the only requirement.

```bash
git clone https://github.com/mrwoods74821/synapse-board.git
```

## Usage

Open the live site and start planning; there is nothing to log into.

For local development, serve the checkout and open `http://localhost:8080`:

```bash
python3 serve.py 8080
```

`serve.py` is `http.server` plus `Cache-Control: no-cache`, so browsers always
revalidate and never show a stale board after a deploy. Verify the headers with:

```bash
python3 tests/check_headers.py
```

## License

UNLICENSED. Internal project for Elijah's own use; all rights reserved.
