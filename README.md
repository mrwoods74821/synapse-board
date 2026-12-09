# synapse-board

A personal Project Synapse Planner for coordinating meetings, playtests, issues, and suggestions.

**Live site: <https://mrwoods74821.github.io/synapse-board/>** (GitHub Pages, deploys automatically on every push to `main`).

- Playtest schedule: create playtests with dates, optional exact start times and zones, durations, and repeating series (daily/weekly/monthly with an end date), plus pass/fail checklists.
- Meetings: schedule meetings with dates, exact times, and time zones, optionally repeating (daily/weekly/monthly, every N, until an end date) with per-session durations; link documents (Google Docs, PDFs, any URL) to each meeting; plan the agenda with topics and talking points (a plain list with drag-to-reorder, not a checklist). A timed meeting becomes **Active** the moment its start time arrives; with a duration it closes when the duration elapses, and with no duration it stays Active until you press End meeting.
- Meeting recordings + transcripts: attach an audio or video recording of a finished meeting to it and it is transcribed automatically into a structured transcript. The transcript is split into sections that get their own auto-generated title, and a new section starts each time the topic of conversation changes; every line carries a timestamp and speaker label, and clicking a timestamp jumps the player to that moment. Transcription uses your own AI gateway (any OpenAI-compatible endpoint, e.g. Bifrost on your LAN) configured under the **Transcription** button; nothing is uploaded to a third party and the key stays in this browser, out of Export JSON.
- Issues: file bug reports anywhere in the game, inside or outside a playtest, with notes, pasted console errors, and screenshots. Suggestions take notes and screenshots only.
- Suggestions: a dedicated inbox for ideas, filed the same way.
- Auto-archive: once a playtest's or meeting's last occurrence (plus duration) has passed, the playtest moves to Archived and the meeting moves to Past marked "Ended". A meeting follows the clock only while its status is the automatic Auto; pin it with the Auto / Active / Archived control in the meeting header (or the status field in its dialog), just like playtests. Rescheduling an archived meeting returns it to Auto; playtests reopen via their status control.
- Colored labels: name your own labels and pick their colors; issues and suggestions keep separate label sets (suggestions start with idea-friendly defaults), and the board ships fixed severity colors.
- Trash bin: deleting a playtest, meeting, report, suggestion, or recording moves it to the Trash (sidebar button) instead of losing it. Nothing is ever permanently deleted: Trash keeps items until you restore them, and the recording's audio/video stays on the device even while the item sits in Trash. Restoring a playtest brings back the reports deleted with it; restoring a recording needs its meeting to be present (restore the meeting first if both were deleted).
- Nothing is auto-deleted. Playtests, meetings, recordings, issues, and suggestions are all kept; Import JSON now **merges** a backup into the current board (new records added, same-id records updated, labels unioned) instead of replacing everything.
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

## Transcription setup

Meeting-recording transcription runs entirely from the browser against an
OpenAI-compatible gateway you control (no account, no third party). Open the
**Transcription** button at the bottom of the sidebar and set:

- **Gateway URL** — the base, e.g. `http://192.168.4.200:8083/v1` (Bifrost on the LAN).
- **API key** — sent only to that URL; stored in this browser and excluded from Export JSON.
- **Transcription model** — an ASR model the gateway serves (a diarizing one gives speaker labels).
- **Structuring model** — a chat model that titles each section and marks where the topic changes.

Recordings and their transcripts are stored in this browser's IndexedDB, so a
board moves between browsers through Export/Import for its text; the media
stays on the device that recorded it. The endpoint must allow CORS from the
site origin (Bifrost does by default).

Uploads accept audio or video up to **10 GB** per recording — enough for a
meeting over an hour. A recording over 500 MB is stored but **not** transcribed
automatically (so gigabytes are never POSTed to the gateway by surprise); press
**Create transcript** on it when you want the transcript.

## Tests

```bash
node --test                 # transcript pipeline (parsing, sectioning, .docx, fake gateway)
python3 tests/check_headers.py
```

## License

UNLICENSED. Internal project for Elijah's own use; all rights reserved.
