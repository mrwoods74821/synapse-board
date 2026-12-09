/* Project Synapse playtest coordinator. Vanilla JS, localStorage-backed.
   Store v2: playtests hold checklists only. Issues are top-level records
   tagged with a source (a playtest id or "general") and a user-named
   category. Meetings are top-level records with a title, date, and a list
   of discussion topics (additive v2 collection, defaults to empty). */
"use strict";

const STORE_KEY = "synapse.…s.v2";
const OLD_KEY = "synapse.…s.v1";
const GENERAL = "general";

/* Trash is permanent: nothing on the board auto-deletes. Entries rest here
   until restored; the only removal is the user emptying browser storage.
   Defined up here because state normalization runs at load time (TDZ). */
const TRASH_KINDS = { playtest: "Playtest", meeting: "Meeting", issue: "Report",
  recording: "Recording" };
const SEVERITIES = ["low", "medium", "high", "blocker"];
const SEV_RANK = { low: 0, medium: 1, high: 2, blocker: 3 };
const DEFAULT_CATEGORIES = [
  { name: "Gameplay", color: "#98c379" },
  { name: "Crash / stability", color: "#e06c75" },
  { name: "Networking", color: "#61afef" },
  { name: "UI / HUD", color: "#c678dd" },
];
/* Suggestions get their own label set; bug-report labels stay separate. */
const DEFAULT_SUGGESTION_CATEGORIES = [
  { name: "Gameplay idea", color: "#61afef" },
  { name: "Balance", color: "#e5c07b" },
  { name: "Quality of life", color: "#98c379" },
  { name: "Content request", color: "#c678dd" },
  { name: "Social / co-op", color: "#56b6c2" },
];
/* Palette for user-created labels. Severity colors are fixed in CSS and
   deliberately outside user control. */
const LABEL_COLORS = ["#98c379", "#e06c75", "#61afef", "#c678dd", "#e5c07b",
                      "#56b6c2", "#d19a66", "#ff79c6", "#8f9da8"];
const safeColor = (c, fallback) =>
  (LABEL_COLORS.includes(c) ? c : (LABEL_COLORS.includes(fallback) ? fallback : LABEL_COLORS[0]));

const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(36).slice(2));

/* "HH:MM" gate for stored event times. Plain const here on purpose: the
   normalizers run during state boot, before code further down executes. */
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/* ---------- State ---------- */

function normalizePlaytest(pt) {
  return {
    id: pt.id || uid(),
    name: String(pt.name || "Untitled playtest"),
    date: /^\d{4}-\d{2}-\d{2}$/.test(pt.date) ? pt.date : todayISO(),
    time: TIME_RE.test(pt.time) ? pt.time : "",
    tz: validZone(pt.tz) ? pt.tz : "",
    duration: normalizeDuration(pt.duration),
    recurrence: normalizeRecurrence(pt.recurrence),
    status: ["planned", "active", "archived"].includes(pt.status) ? pt.status : "planned",
    created: pt.created || Date.now(),
    checklist: Array.isArray(pt.checklist) ? pt.checklist.map(i => ({
      id: i.id || uid(), text: String(i.text || ""), done: !!i.done,
    })) : [],
  };
}

function normalizeIssue(iss) {
  return {
    id: iss.id || uid(),
    title: String(iss.title || "Untitled issue"),
    severity: SEVERITIES.includes(iss.severity) ? iss.severity : "medium",
    category: String(iss.category || "").trim(),
    sourceId: iss.sourceId || GENERAL,
    status: iss.status === "resolved" ? "resolved" : "open",
    notes: String(iss.notes || ""),
    consoleLog: String(iss.consoleLog || ""),
    images: Array.isArray(iss.images) ? iss.images.filter(x => x && (x.dataUrl || x.url)) : [],
    type: String(iss.type) === "suggestion" ? "suggestion" : "bug",
    created: iss.created || Date.now(),
  };
}

function normalizePoint(p) {
  const obj = typeof p === "string" ? { text: p } : (p || {});
  const text = String(obj.text || "").trim();
  return { id: obj.id || uid(), text: text || "Untitled point" };
}

/* Topics started as plain strings; they now carry talking points. Strings
   and partially-shaped objects migrate in place. Topics are an agenda list,
   not a checklist: nothing here is checkable. */
function normalizeTopic(t) {
  const obj = typeof t === "string" ? { text: t } : (t || {});
  const text = String(obj.text || "").trim();
  return {
    id: obj.id || uid(),
    text: text || "Untitled topic",
    points: Array.isArray(obj.points) ? obj.points.map(normalizePoint) : [],
  };
}

function normalizeDoc(d) {
  if (!d || typeof d !== "object") return null;
  let url = String(d.url || "").trim();
  if (!url) return null;
  if (!/^https?:\/\//i.test(url) && /^[\w-]+(\.[\w-]+)+/.test(url)) url = "https://" + url;
  if (!/^https?:\/\//i.test(url)) return null;
  let host = url;
  try { host = new URL(url).hostname; } catch { return null; }
  return { id: d.id || uid(), title: String(d.title || host).slice(0, 120), url };
}

/* Recording metadata rides in state; the bytes and the generated
   transcript document live in IndexedDB (assets/mediadb.js) under the
   same id. Trash copies carry meetingId so Restore can find its meeting. */
function normalizeRecording(r) {
  if (!r || !r.id) return null;
  return {
    id: String(r.id),
    name: String(r.name || "recording").slice(0, 160),
    mime: String(r.mime || ""),
    size: Number(r.size) || 0,
    addedAt: Number(r.addedAt) || Date.now(),
    meetingId: String(r.meetingId || ""),
    // Transcript text is shared to every visitor; the audio/video bytes stay
    // only in the uploader's IndexedDB. A malformed/absent transcript is
    // dropped, not coerced, so junk never enters the committed board.
    transcript: r.transcript && Array.isArray(r.transcript.sections) ? r.transcript : undefined,
  };
}

function normalizeMeeting(m) {
  return {
    id: m.id || uid(),
    title: String(m.title || "Untitled meeting"),
    date: /^\d{4}-\d{2}-\d{2}$/.test(m.date) ? m.date : todayISO(),
    time: TIME_RE.test(m.time) ? m.time : "",
    tz: validZone(m.tz) ? m.tz : "",
    duration: normalizeDuration(m.duration),
    recurrence: normalizeRecurrence(m.recurrence),
    status: ["scheduled", "active", "archived"].includes(m.status) ? m.status : "scheduled",
    topics: (Array.isArray(m.topics) ? m.topics : []).map(normalizeTopic).filter(t => t.text),
    docs: (Array.isArray(m.docs) ? m.docs : []).map(normalizeDoc).filter(Boolean),
    recordings: (Array.isArray(m.recordings) ? m.recordings : [])
      .map(normalizeRecording).filter(Boolean),
    manualEndedDates: (Array.isArray(m.manualEndedDates) ? m.manualEndedDates : [])
      .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)),
    created: m.created || Date.now(),
  };
}

function normalizeV2(data) {
  const arr = v => (Array.isArray(v) ? v : []);
  return {
    version: 2,
    playtests: arr(data.playtests).map(normalizePlaytest),
    issues: arr(data.issues).map(normalizeIssue),
    meetings: arr(data.meetings).map(normalizeMeeting),
    categories: normalizeCategories(data.categories),
    suggestionCategories: normalizeCategories(data.suggestionCategories, DEFAULT_SUGGESTION_CATEGORIES),
    trash: arr(data.trash).map(normalizeTrashEntry).filter(Boolean),
  };
}

/* Categories are {name, color} records. Plain strings from older saves or
   hand-made imports are accepted and given palette colors. */
function normalizeCategories(raw, fallback) {
  const fb = fallback && fallback.length ? fallback : DEFAULT_CATEGORIES;
  const list = Array.isArray(raw) && raw.length ? raw : fb;
  const out = [];
  for (const c of list) {
    const obj = c && typeof c === "object" ? c : { name: c };
    const name = String(obj.name || "").trim();
    if (!name) continue;
    if (out.some(x => x.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({
      name,
      color: LABEL_COLORS.includes(obj.color) ? obj.color : LABEL_COLORS[out.length % LABEL_COLORS.length],
    });
  }
  return out.length ? out : fb.map(o => ({ ...o }));
}

/* v1 kept issues nested inside playtests and used a pseudo playtest with
   kind "general" for the general log. Flatten both into v2 records. */
function migrateFromV1(v1) {
  const out = { version: 2, playtests: [], issues: [], categories: DEFAULT_CATEGORIES.map(o => ({ ...o })) };
  for (const pt of v1.playtests || []) {
    const isGen = pt.kind === "general" || pt.id === GENERAL;
    const pid = isGen ? null : (pt.id || uid());
    if (pid) out.playtests.push(normalizePlaytest(Object.assign({}, pt, { id: pid })));
    for (const iss of Array.isArray(pt.issues) ? pt.issues : []) {
      out.issues.push(normalizeIssue(Object.assign({}, iss, {
        sourceId: isGen ? GENERAL : pid,
      })));
    }
  }
  return out;
}

function loadState() {
  let v2 = null;
  try { v2 = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { v2 = null; }
  if (v2 && v2.version === 2 && Array.isArray(v2.playtests)) return normalizeV2(v2);
  let v1 = null;
  try { v1 = JSON.parse(localStorage.getItem(OLD_KEY)); } catch (e) { v1 = null; }
  if (v1 && Array.isArray(v1.playtests)) return normalizeV2(migrateFromV1(v1));
  return normalizeV2({ playtests: [], issues: [] });
}

const state = loadState();
const ui = {
  view: "meetings",           // "meetings" | "playtests" | "issues" | "suggestions"
  filter: { category: "all", source: "all" },
  collapsedIssues: new Set(),  // manually collapsed cards; empty means all open
  expandedTopics: new Set(),   // meeting topics whose talking points are open
  editingItem: null,
  editingTopic: null,
  editingPoint: null,
  refocus: null,
  cancelEdit: false,
  rec: {},        // recording id -> {url, transcript, error, busy, detail, missing}
};

/* ---------- Shared board (GitHub repo) ----------
   The board's shared home is one committed file, data/board.json, plus
   committed images under data/img/ (see assets/remote.js). Every visitor
   reads the same committed board. Only someone holding a repo write token
   can commit; everyone else is read-only.

   app.js keeps editing the in-memory `state` exactly as before. `save()`
   still caches to localStorage (so the app opens instantly, even offline),
   and for an editor additionally queues a debounced commit back to GitHub.
   load()/commit() carry the git blob sha; if another editor committed first
   GitHub answers 409 and we surface a Reload prompt instead of clobbering.
   Read-only is enforced in two places so it holds even if one is bypassed:
   applyEditAffordances() disables mutating controls, and the central click /
   change / submit / drag handlers block anything that is not purely viewing.
   The real gatekeeper is GitHub: a commit without a write token is rejected
   server-side, so a viewer cannot change the board no matter what they do
   locally — their edits never leave their own browser. */

const SAFE_ACTIONS = new Set([
  "view", "view-issues", "select", "select-meeting", "filter", "clear-filters",
  "expand-issue", "expand-topic", "lightbox", "close-modal", "download-docx",
  "seek-recording", "open-trash", "open-transcribe-settings", "export",
  "connect", "disconnect", "publish", "sync-now", "reload-shared",
]);
const SUBMIT_ALLOWED = new Set(["transcribe-settings", "connect-token"]);

const sync = { state: "loading", time: 0, error: "", conflict: false };
let remoteSha = null;
let commitTimer = null;
let commitInFlight = false;
let commitAgain = false;

function cacheLocal() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) {}
}

/* Point the whole board at the shared copy and re-select sane items. */
function resetSelection() {
  state.selected = state.playtests.length ? state.playtests[0].id : null;
  if (state.meetings.length) {
    const byDate = state.meetings.slice()
      .sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
    state.selectedMeeting = (byDate.find(m => m.date >= todayISO()) || byDate[0]).id;
  } else {
    state.selectedMeeting = null;
  }
}

function applyRemote(data, sha) {
  const n = normalizeV2(data);
  state.playtests = n.playtests;
  state.issues = n.issues;
  state.meetings = n.meetings;
  state.categories = n.categories;
  state.suggestionCategories = n.suggestionCategories;
  state.trash = n.trash;
  if (n.version) state.version = n.version;
  remoteSha = sha;
  cacheLocal();
  resetSelection();
  sync.state = "synced"; sync.time = Date.now(); sync.error = ""; sync.conflict = false;
}

async function startShared() {
  sync.state = "loading";
  render();
  try {
    const r = await SynapseRemote.load();
    if (r.missing) sync.state = "empty";
    else applyRemote(r.data, r.sha);
  } catch (e) {
    sync.state = "error"; sync.error = String(e && e.message || e);
  }
  render();
}

function scheduleCommit() {
  if (!SynapseRemote.canEdit()) return;   // read-only: cache only, never push
  sync.state = "unsaved";
  if (commitTimer) clearTimeout(commitTimer);
  commitTimer = setTimeout(doCommit, 1200);
}

async function doCommit() {
  if (commitInFlight) { commitAgain = true; return; }
  commitInFlight = true;
  try {
    const newSha = await SynapseRemote.commit(state, remoteSha);
    remoteSha = newSha;
    sync.state = "synced"; sync.time = Date.now(); sync.error = ""; sync.conflict = false;
  } catch (e) {
    if (e && e.conflict) { sync.state = "conflict"; sync.conflict = true; }
    else { sync.state = "error"; sync.error = String(e && e.message || e); }
  } finally {
    commitInFlight = false;
    if (commitAgain) { commitAgain = false; doCommit(); }
    else render();
  }
}

async function publishBoard() {
  sync.state = "unsaved";
  render();
  try {
    const newSha = await SynapseRemote.commit(state, null, "Publish SynapseBoard");
    remoteSha = newSha;
    sync.state = "synced"; sync.time = Date.now(); sync.error = ""; sync.conflict = false;
  } catch (e) {
    sync.state = "error"; sync.error = String(e && e.message || e);
  }
  render();
}

function relTime(ts) {
  if (!ts) return "";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 8) return "just now";
  if (s < 60) return s + "s ago";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  return fmtDate(ts, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function shortErr(msg) {
  const m = String(msg || "");
  return m.length > 70 ? m.slice(0, 67) + "…" : m;
}

function syncStatusText() {
  if (!SynapseRemote.canEdit()) {
    if (sync.state === "error") return "Not connected — read-only";
    if (sync.state === "empty") return "Read-only · no shared board yet";
    return "Read-only · shared board";
  }
  switch (sync.state) {
    case "unsaved": return "Saving to GitHub…";
    case "synced": return "Saved to GitHub · " + relTime(sync.time);
    case "conflict": return "Someone else edited the board";
    case "error": return "Save failed: " + shortErr(sync.error);
    case "empty": return "Shared board is empty — publish yours";
    default: return "Connecting to shared board…";
  }
}

function connectDialogHTML() {
  const path = SynapseRemote.OWNER + "/" + SynapseRemote.REPO;
  return `
    <h3>Connect to edit</h3>
    <p class="dialog-hint">Paste a GitHub <b>fine-grained Personal Access Token</b> scoped to
      <b>${path}</b> with <b>Contents: Read and write</b>. Only people whose GitHub account can edit
      this repo can create such a token, so this is what limits the board to repo editors.</p>
    <p class="dialog-hint">Create one at GitHub → Settings → Developer settings → Fine-grained
      personal access tokens → scope it to ${path}, permission Contents: Read &amp; write.
      The token is kept only in this browser and is not part of Export JSON.</p>
    <form class="edit-form" data-form="connect-token">
      <label>Access token
        <input name="token" type="password" placeholder="github_pat_…" autocomplete="off" spellcheck="false" required>
      </label>
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn">Connect</button>
      </div>
    </form>`;
}

/* Read-only: grey out / disable every control that could change the board.
   Scoped to #board so dialog inputs (Connect, Transcription) stay usable. */
function applyEditAffordances() {
  const board = document.getElementById("board");
  if (!board) return;
  const editable = SynapseRemote.canEdit();
  document.body.classList.toggle("readonly", !editable);
  board.querySelectorAll("[data-action]").forEach(el => {
    const keep = editable || SAFE_ACTIONS.has(el.dataset.action);
    if (keep) el.removeAttribute("disabled"); else el.setAttribute("disabled", "");
  });
  board.querySelectorAll("form").forEach(f => {
    f.querySelectorAll("input, select, textarea, button").forEach(c => {
      if (editable) c.removeAttribute("disabled"); else c.setAttribute("disabled", "");
    });
  });
  board.querySelectorAll("[data-edit-item], [data-edit-topic], [data-edit-point]").forEach(i => {
    if (editable) i.removeAttribute("readonly"); else i.setAttribute("readonly", "");
  });
  board.querySelectorAll(".dropzone").forEach(dz => { dz.style.display = editable ? "" : "none"; });
}

let toastTimer = null;
function toast(msg) {
  let t = document.getElementById("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status");
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
}
function toastReadOnly() { toast("Read-only — click “Connect to edit” to change the board."); }

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (e) {
    alert("Could not save. Browser storage may be full. Use Export JSON to back up.");
  }
  pushToNotifier();
  scheduleCommit();
}

/* ---------- Desktop Notifier bridge ----------
   The Synapse Notifier desktop app listens on 127.0.0.1. Every save pushes
   the whole board so the app's dashboard and reminders stay current without
   the user exporting anything. Requests from the https board to loopback are
   allowed because browsers treat 127.0.0.1 as a trustworthy origin, and the
   app answers the Private Network Access preflight. Failures are silent:
   the board works fine with the app closed. */

const NOTIFIER_PORT_KEY = "synapse.not…port";
const NOTIFIER_DEFAULT_PORT = 8731;

function notifierEndpoint() {
  let port = NOTIFIER_DEFAULT_PORT;
  try {
    const saved = parseInt(localStorage.getItem(NOTIFIER_PORT_KEY), 10);
    if (Number.isInteger(saved) && saved > 0 && saved < 65536) port = saved;
  } catch (e) { /* storage unavailable: use the default */ }
  return `http://127.0.0.1:${port}/board`;
}

function pushToNotifier() {
  try {
    const res = () => {};
    fetch(notifierEndpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sent: Date.now(), board: state }),
    }).catch(res);
  } catch (e) { /* Notifier not running */ }
}

/* ---------- Helpers ---------- */

const byId = id => state.playtests.find(p => p.id === id);
const mtById = id => state.meetings.find(m => m.id === id);
const selected = () => (state.selected ? byId(state.selected) : null);
/* Function declaration (hoisted): used during state boot. */
function todayISO() { return new Date().toISOString().slice(0, 10); }

const sourceName = id => (id === GENERAL ? "General" : (byId(id) ? byId(id).name : "Removed playtest"));
const issuesOf = sourceId => state.issues.filter(i => i.sourceId === sourceId);
const catName = c => c || "Uncategorized";
const labelListFor = type => (type === "suggestion" ? state.suggestionCategories : state.categories);
const catColor = name => {
  const hit = state.categories.find(c => c.name === name) ||
    (state.suggestionCategories || []).find(c => c.name === name);
  return hit ? hit.color : "#9a9a9a";
};

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function fmtDate(value, opts) {
  const d = new Date(typeof value === "string" ? value + "T00:00:00" : value);
  return d.toLocaleDateString("en-US", opts || {
    weekday: "short", month: "long", day: "numeric", year: "numeric",
  });
}

/* ---------- Times and timezones ----------
   Events may carry a wall-clock time (`time` "HH:MM") and the IANA zone it
   was set in (`tz`; empty means "viewer's local"). The pair resolves to one
   real instant, and every display converts that instant to the viewer's own
   zone, so a meeting set in EST shows as local MDT/MST automatically. */

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function validZone(z) {
  if (!z || typeof z !== "string") return false;
  try { new Intl.DateTimeFormat(undefined, { timeZone: z }); return true; } catch { return false; }
}

const ZONE_CHOICES = [...new Set([
  localZone(), "America/New_York", "America/Toronto", "America/Chicago",
  "America/Denver", "America/Phoenix", "America/Los_Angeles", "UTC",
  "Europe/London", "Europe/Berlin", "Europe/Paris", "Europe/Moscow",
  "Asia/Tokyo", "Asia/Shanghai", "Australia/Sydney",
])].filter(validZone);

function zoneAbbr(tz, when) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" })
      .formatToParts(new Date(when)).find(p => p.type === "timeZoneName").value;
  } catch { return tz; }
}

function zoneOptionsHtml(cur) {
  const local = localZone();
  const zones = validZone(cur) && !ZONE_CHOICES.includes(cur) ? [cur, ...ZONE_CHOICES] : ZONE_CHOICES;
  const sel = validZone(cur) ? cur : local;
  return zones.map(z => `<option value="${esc(z)}"${z === sel ? " selected" : ""}>${esc(z)}${z === local ? " (your zone)" : ""}</option>`).join("");
}

/* Milliseconds tz sits ahead of UTC at a given instant. */
function zoneOffsetMs(tz, epochMs) {
  const parts = {};
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  for (const p of fmt.formatToParts(new Date(epochMs))) parts[p.type] = p.value;
  return Date.UTC(parts.year, parts.month - 1, parts.day, +parts.hour % 24, parts.minute, parts.second) - epochMs;
}

/* Wall clock in a zone -> epoch ms; iterating settles DST boundaries. */
function zonedWallTimeToUtc(dateStr, timeStr, tz) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !TIME_RE.test(timeStr || "")) return null;
  const zone = validZone(tz) ? tz : localZone();
  const [y, mo, d] = dateStr.split("-").map(Number);
  const [h, min] = timeStr.split(":").map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, min);
  let t = wall;
  for (let i = 0; i < 3; i += 1) t = wall - zoneOffsetMs(zone, t);
  return t;
}

/* The instant an event happens, or null when it has no exact time. */
function eventWhen(rec, dateStr = rec.date) {
  return rec.time ? zonedWallTimeToUtc(dateStr, rec.time, rec.tz) : null;
}

const fmtClock = (when, tz) =>
  new Date(when).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz || localZone() });

/* Short label for sidebars: viewer-local clock only. */
function eventTimeShort(rec, dateStr = rec.date) {
  const w = eventWhen(rec, dateStr);
  return w == null ? "" : fmtClock(w);
}

/* Full label for detail views: viewer-local clock (plus end when the record
   has a duration), and what was set when scheduled in a different zone. */
function eventTimeFull(rec, dateStr = rec.date) {
  const w = eventWhen(rec, dateStr);
  if (w == null) return "";
  const end = rec.duration ? `–${fmtClock(w + rec.duration * 60000)}` : "";
  const local = `${fmtClock(w)}${end} ${zoneAbbr(localZone(), w)}`;
  if (!rec.tz || rec.tz === localZone()) return local;
  const setEnd = rec.duration ? `–${fmtClock(w + rec.duration * 60000, rec.tz)}` : "";
  return `${local} (set ${fmtClock(w, rec.tz)}${setEnd} ${zoneAbbr(rec.tz, w)})`;
}

/* ---------- Recurrence ----------
   Records may repeat on a calendar rule and carry a per-occurrence
   duration in minutes. Occurrences are expanded at render time from the
   base date, so old saves without these fields are simply non-recurring
   with no duration. */

function normalizeRecurrence(r) {
  const o = r && typeof r === "object" ? r : {};
  const freq = ["daily", "weekly", "monthly"].includes(o.freq) ? o.freq : "none";
  if (freq === "none") return { freq: "none", interval: 1, until: "" };
  const interval = Number.isInteger(+o.interval) && +o.interval >= 1 && +o.interval <= 60 ? +o.interval : 1;
  return { freq, interval, until: /^\d{4}-\d{2}-\d{2}$/.test(o.until) ? o.until : "" };
}

function normalizeDuration(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 10080 ? Math.round(n) : 0;
}

/* Calendar arithmetic on YYYY-MM-DD strings (UTC-based; DST can never
   slide an occurrence onto the wrong day). Monthly occurrences re-anchor
   on the base day and clamp to short months, so a Jan-31 series lands on
   Feb-28, then Mar-31 again. */
function shiftDate(dateStr, freq, interval, baseDay) {
  if (freq === "monthly") {
    const [y, mo] = dateStr.split("-").map(Number);
    const day = baseDay || Math.min(+dateStr.slice(8, 10), 31);
    const anchor = new Date(Date.UTC(y, mo - 1 + interval, 1));
    const dim = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0)).getUTCDate();
    return new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), Math.min(day, dim)))
      .toISOString().slice(0, 10);
  }
  const step = freq === "weekly" ? 7 * interval : interval;
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + step);
  return d.toISOString().slice(0, 10);
}

/* Occurrence dates, capped so infinite series expand only windowedly. */
function occurrenceDates(rec, cap = 40) {
  const r = rec.recurrence;
  if (!r || r.freq === "none") return [rec.date];
  const dates = [];
  let cur = rec.date;
  while (cur && dates.length < cap && (!r.until || cur <= r.until)) {
    dates.push(cur);
    cur = shiftDate(cur, r.freq, r.interval, +rec.date.slice(8, 10));
  }
  return dates;
}

/* The next occurrence on or after today, or the last one if the series
   has already finished. */
function nextOccurrence(rec) {
  const dates = occurrenceDates(rec);
  return dates.find(d => d >= todayISO()) || dates[dates.length - 1];
}

function lastOccurrenceDate(rec) {
  const r = rec.recurrence;
  if (!r || r.freq === "none") return rec.date;
  if (!r.until) return null;                        // infinite series: never ends
  if (rec.date > r.until) return rec.date;
  let cur = rec.date;
  for (let n = 0; n < 5000; n++) {                  // far above the 40-occurrence render cap
    const nx = shiftDate(cur, r.freq, r.interval, +rec.date.slice(8, 10));
    if (nx > r.until) return cur;
    cur = nx;
  }
  return cur;
}

function endedInstant(rec) {
  const last = lastOccurrenceDate(rec);
  if (!last) return null;
  if (!rec.time) return new Date(last + "T23:59:59").getTime();   // day resolution
  const start = zonedWallTimeToUtc(last, rec.time, rec.tz);
  if (start == null) return null;
  return start + (rec.duration ? rec.duration * 60000 : 0);
}

function eventEnded(rec) {
  const end = endedInstant(rec);
  return end != null && end < Date.now();
}

/* ---------- Meeting live state ----------
   A timed meeting becomes live the moment its start time passes. With a
   duration set it closes when the duration elapses; without one it is
   open-ended and runs until you press End meeting, which records the
   occurrence date in manualEndedDates (killing the live window and, for a
   one-off meeting, archiving it). Active is derived: stored status stays
   scheduled/archived so the notifier keeps its simple contract. */

function manualEndedNow(m) {
  return (!m.recurrence || m.recurrence.freq === "none") &&
    (m.manualEndedDates || []).includes(m.date);
}

function activeWindow(m) {
  if (m.status === "archived" || !m.time) return null;
  const ended = m.manualEndedDates || [];
  const now = Date.now();
  let best = null;
  for (const d of occurrenceDates(m)) {
    if (ended.includes(d)) continue;
    const s = zonedWallTimeToUtc(d, m.time, m.tz);
    if (s != null && s <= now && (!best || s > best.start)) best = { date: d, start: s };
  }
  if (!best) return null;
  if (m.duration && now > best.start + m.duration * 60000) return null;
  return best;
}

const meetingActive = m => m.status === "active" || activeWindow(m) != null;

function closedByTime(m) {
  return manualEndedNow(m) ||
    ((m.time && m.duration) || !m.time) && eventEnded(m);
}

/* Manual status wins: an Active meeting never reads as closed, an Archived
   one always does; only "scheduled" (automatic) meetings follow the clock. */
function meetingClosed(m) {
  if (m.status === "active") return false;
  return m.status === "archived" || closedByTime(m);
}

function seriesFinished(rec) {
  const last = lastOccurrenceDate(rec);
  return last != null && last < todayISO();
}

const FREQ_NOUN = { daily: "day", weekly: "week", monthly: "month" };

function recurrencePhrase(rec) {
  const r = rec.recurrence;
  if (!r || r.freq === "none") return "";
  const base = r.interval === 1
    ? `Repeats ${r.freq}`
    : `Repeats every ${r.interval} ${FREQ_NOUN[r.freq]}s`;
  return r.until ? `${base} until ${fmtDate(r.until, { month: "short", day: "numeric" })}` : base;
}

/* Occurrence list for detail views: the next few instances (or the last
   few of a finished series) with converted local times. */
function occurrencesHTML(rec) {
  if (!rec.recurrence || rec.recurrence.freq === "none") return "";
  const dates = occurrenceDates(rec);
  const shown = seriesFinished(rec) ? dates.slice(-6)
    : dates.filter(d => d >= nextOccurrence(rec)).slice(0, 6);
  const items = shown.map(d => `
    <li>${fmtDate(d, { weekday: "short", month: "short", day: "numeric" })}${occTimeLabel(rec, d)}</li>`).join("");
  return `
    <div class="occur-box">
      <div class="occur-title">↻ ${recurrencePhrase(rec)}</div>
      <ul class="occur-list">${items}</ul>
    </div>`;
}

function occTimeLabel(rec, dateStr) {
  const w = eventWhen(rec, dateStr);
  if (w == null) return "";
  const end = rec.duration ? `–${fmtClock(w + rec.duration * 60000)}` : "";
  return ` · ${fmtClock(w)}${end}`;
}

function dayHint(pt) {
  if (pt.status === "active") return '<span class="pl-hint">Active</span>';
  if (pt.status === "archived") return "";
  const days = daysUntil(nextOccurrence(pt));
  if (seriesFinished(pt)) return '<span class="pl-hint">Ended</span>';
  if (days < 0) return '<span class="pl-hint overdue">Overdue</span>';
  if (days === 0) return '<span class="pl-hint">Today</span>';
  if (days <= 2) return `<span class="pl-hint">In ${days}d</span>`;
  return "";
}

function daysUntil(dateStr) {
  return Math.round((new Date(dateStr + "T00:00:00") - new Date(todayISO() + "T00:00:00")) / 86400000);
}

function meetingHint(m) {
  if (meetingActive(m)) return '<span class="pl-hint live">● Active</span>';
  if (closedByTime(m)) return '<span class="pl-hint">Ended</span>';
  if (m.status === "archived") return '<span class="pl-hint">Archived</span>';
  const days = daysUntil(nextOccurrence(m));
  if (days < 0) return '<span class="pl-hint">Past</span>';
  if (days === 0) return '<span class="pl-hint">Today</span>';
  if (days <= 2) return `<span class="pl-hint">In ${days}d</span>`;
  return "";
}

/* Small "↻ weekly until Jan 5" style marker for sidebar cards. */
function recurringBadge(rec) {
  const r = rec.recurrence;
  if (!r || r.freq === "none") return "";
  const short = r.interval === 1 ? r.freq : `${r.interval}× ${r.freq}`;
  return `<span class="pl-hint">↻ ${short}${r.until ? ` → ${fmtDate(r.until, { month: "short", day: "numeric" })}` : ""}</span>`;
}

/* ---------- Sidebar ---------- */

function sideFootHTML() {
  const trashButton = `<button id="trash-btn" class="btn btn-ghost" type="button" data-action="open-trash">Trash (${state.trash.length})</button>`;
  const editable = SynapseRemote.canEdit();
  let editBtns;
  if (!editable) {
    editBtns = `<button id="connect-btn" class="btn btn-ghost" type="button" data-action="connect">Connect to edit</button>`;
  } else if (sync.state === "empty") {
    editBtns = `<button id="publish-btn" class="btn btn-ghost" type="button" data-action="publish">Publish my board</button>
    <button id="signout-btn" class="btn btn-ghost" type="button" data-action="disconnect">Sign out</button>`;
  } else if (sync.conflict) {
    editBtns = `<button id="reload-btn" class="btn btn-ghost" type="button" data-action="reload-shared">Reload shared board</button>
    <button id="signout-btn" class="btn btn-ghost" type="button" data-action="disconnect">Sign out</button>`;
  } else {
    editBtns = `<button id="sync-btn" class="btn btn-ghost" type="button" data-action="sync-now">Sync now</button>
    <button id="signout-btn" class="btn btn-ghost" type="button" data-action="disconnect">Sign out</button>`;
  }
  return `
  <div class="side-foot">
    <div class="sync-line sync-${esc(sync.state)}" title="${esc(syncStatusText())}">${esc(syncStatusText())}</div>
    ${editBtns}
    <button id="export-btn" class="btn btn-ghost" type="button" data-action="export">Export JSON</button>
    <button id="import-btn" class="btn btn-ghost" type="button" data-action="import">Import JSON</button>
    <button id="transcribe-btn" class="btn btn-ghost" type="button" data-action="open-transcribe-settings">Transcription</button>
    ${trashButton}
    <input id="import-file" type="file" accept="application/json,.json" hidden>
  </div>`;
}

function viewNavHTML() {
  const bugs = state.issues.filter(i => i.type === "bug").length;
  const sugs = state.issues.filter(i => i.type === "suggestion").length;
  const mtgs = state.meetings.length;
  return `
  <div class="viewnav">
    <button type="button" data-action="view" data-view="meetings"
            class="${ui.view === "meetings" ? "on" : ""}">Meetings${mtgs ? ` (${mtgs})` : ""}</button>
    <button type="button" data-action="view" data-view="playtests"
            class="${ui.view === "playtests" ? "on" : ""}">Playtests</button>
    <button type="button" data-action="view" data-view="issues"
            class="${ui.view === "issues" ? "on" : ""}">Issues${bugs ? ` (${bugs})` : ""}</button>
    <button type="button" data-action="view" data-view="suggestions"
            class="${ui.view === "suggestions" ? "on" : ""}">Suggestions${sugs ? ` (${sugs})` : ""}</button>
  </div>`;
}

function renderSidebar() {
  document.getElementById("sidebar").innerHTML = viewNavHTML() +
    (ui.view === "playtests" ? playtestsSidebarHTML()
      : ui.view === "meetings" ? meetingsSidebarHTML()
      : issuesSidebarHTML(ui.view === "suggestions" ? "suggestion" : "bug")) +
    sideFootHTML();
}

function playtestsSidebarHTML() {
  let list = "";
  const groups = [["Active", "active"], ["Planned", "planned"], ["Archived", "archived"]];
  for (const [label, status] of groups) {
    const pts = state.playtests
      .filter(p => p.status === status)
      .sort((a, b) => nextOccurrence(a).localeCompare(nextOccurrence(b)) || a.created - b.created);
    if (!pts.length) continue;
    list += `<div class="pl-group">${label}</div>`;
    for (const pt of pts) {
      const done = pt.checklist.filter(i => i.done).length;
      const issues = issuesOf(pt.id);
      const nd = nextOccurrence(pt);
      list += `
        <button class="pl-card${pt.id === state.selected ? " selected" : ""}"
                type="button" data-action="select" data-id="${pt.id}">
          <span class="pl-name">${esc(pt.name)}</span>
          <span class="pl-meta">
            ${fmtDate(nd, { month: "short", day: "numeric" })}${eventTimeShort(pt, nd) ? ` · ${eventTimeShort(pt, nd)}` : ""}
            ${dayHint(pt)}
            ${recurringBadge(pt)}
            <span class="pl-hint">${done}/${pt.checklist.length} · ${issues.length} issue${issues.length === 1 ? "" : "s"}</span>
          </span>
        </button>`;
    }
  }
  return `
    <div class="side-head">
      <span class="side-title">Playtests</span>
      <button class="btn btn-accent" type="button" data-action="new-playtest">+ New</button>
    </div>
    <nav class="side-scroll">${list || '<div class="empty-side">No playtests yet.</div>'}</nav>`;
}

function meetingsSidebarHTML() {
  const sorted = state.meetings
    .slice()
    .sort((a, b) => nextOccurrence(a).localeCompare(nextOccurrence(b)) || a.created - b.created);
  const today = todayISO();
  const upcoming = sorted.filter(m => !meetingClosed(m));
  const past = sorted.filter(m => meetingClosed(m)).reverse();
  const card = m => `
    <button class="pl-card${m.id === state.selectedMeeting ? " selected" : ""}"
            type="button" data-action="select-meeting" data-id="${m.id}">
      <span class="pl-name">${esc(m.title)}</span>
      <span class="pl-meta">
        ${fmtDate(nextOccurrence(m), { month: "short", day: "numeric" })}${eventTimeShort(m, nextOccurrence(m)) ? ` · ${eventTimeShort(m, nextOccurrence(m))}` : ""}
        ${meetingHint(m)}
        ${recurringBadge(m)}
        <span class="pl-hint">${m.topics.length} topic${m.topics.length === 1 ? "" : "s"}</span>
      </span>
    </button>`;
  let list = "";
  if (upcoming.length) list += `<div class="pl-group">Upcoming</div>${upcoming.map(card).join("")}`;
  if (past.length) list += `<div class="pl-group">Past</div>${past.map(card).join("")}`;
  return `
    <div class="side-head">
      <span class="side-title">Meetings</span>
      <button class="btn btn-accent" type="button" data-action="new-meeting">+ New</button>
    </div>
    <nav class="side-scroll">${list || '<div class="empty-side">No meetings yet.</div>'}</nav>`;
}

function issuesSidebarHTML(kind) {
  const isSug = kind === "suggestion";
  const noun = isSug ? "suggestions" : "issues";
  const f = ui.filter;
  const match = extra => state.issues.filter(i => i.type === kind && extra(i));
  const row = (group, value, label, count, extra = "", dot = "", drag = "") => `
    <button type="button" class="filt${f[group] === value ? " on" : ""}"
            data-action="filter" data-group="${group}" data-value="${esc(value)}"
            ${drag ? `draggable="true" data-drag-cat="${esc(drag)}"` : ""}>
      ${dot ? `<span class="cat-dot" style="background:${dot}"></span>` : ""}<span>${esc(label)}</span>
      <span class="filt-right"><span class="filt-count">${count}</span>${extra}</span>
    </button>`;

  const cats = [
    row("category", "all", `All ${noun}`, match(() => true).length),
    ...labelListFor(kind).map(c => {
      const inUse = state.issues.some(i => i.type === kind && i.category === c.name);
      const tools = `
        <span class="filt-tools">
          <span class="icon-btn" data-action="rename-category" data-kind="${kind}" data-name="${esc(c.name)}" title="Rename label or change its color">✎</span>
          <span class="icon-btn" data-action="delete-category" data-kind="${kind}" data-name="${esc(c.name)}" title="${inUse ? `${noun} move to Uncategorized` : "Delete label"}">${inUse ? "!" : "✕"}</span>
        </span>`;
      return row("category", c.name, c.name, match(i => i.category === c.name).length, tools, c.color, c.name);
    }),
    row("category", "", "Uncategorized", match(i => !i.category).length, "", "#6a6a6a"),
  ].join("");

  const sources = [
    row("source", "all", "All sources", match(() => true).length),
    row("source", GENERAL, "General", match(i => i.sourceId === GENERAL).length),
    ...state.playtests.map(pt => row("source", pt.id, pt.name, match(i => i.sourceId === pt.id).length)),
  ].join("");

  return `
    <div class="side-head">
      <span class="side-title">${isSug ? "Suggestions" : "Issues"}</span>
      <button class="btn btn-accent" type="button" data-action="new-issue">${isSug ? "+ Suggest" : "+ Report"}</button>
    </div>
    <nav class="side-scroll">
      <div class="pl-group">Labels</div>
      ${cats}
      <form class="add-cat" data-form="add-category">
        <input name="name" placeholder="New label name" maxlength="40" aria-label="New label"
               value="${esc(ui.newCatName || "")}">
        <button type="submit" class="btn">Add</button>
      </form>
      <div class="swatch-row" aria-label="New label color">
        ${LABEL_COLORS.map(col => `
          <span class="swatch${(ui.newCatColor || LABEL_COLORS[0]) === col ? " on" : ""}"
                style="background:${col}" data-action="pick-newcat-color" data-color="${col}" title="${col}"></span>`).join("")}
      </div>
      <div class="pl-group">Sources</div>
      ${sources}
    </nav>`;
}

/* ---------- Detail ---------- */

function renderDetail() {
  const el = document.getElementById("detail");
  el.innerHTML = ui.view === "playtests" ? playtestDetailHTML()
    : ui.view === "meetings" ? meetingsDetailHTML()
    : issuesDetailHTML(ui.view === "suggestions" ? "suggestion" : "bug");
  if (ui.refocus) {
    const target = el.querySelector(ui.refocus);
    if (target) target.focus();
    ui.refocus = null;
  }
}

function playtestDetailHTML() {
  const pt = selected();
  if (!pt) {
    return '<div class="empty-state">Select a playtest or create one<br>to manage its test checklist.</div>';
  }
  const done = pt.checklist.filter(i => i.done).length;
  const pct = pt.checklist.length ? Math.round(100 * done / pt.checklist.length) : 0;
  const issues = issuesOf(pt.id);

  return `
    <div class="dt-head">
      <div class="dt-title-row">
        <h2>${esc(pt.name)}</h2>
        <div class="seg" role="group" aria-label="Playtest status">
          ${["planned", "active", "archived"].map(s => `
            <button type="button" data-action="status" data-status="${s}"
                    class="${pt.status === s ? "on" : ""}">${s[0].toUpperCase() + s.slice(1)}</button>`).join("")}
        </div>
        <div class="dt-actions">
          <button type="button" class="btn" data-action="view-issues" data-id="${pt.id}">
            Issues (${issues.length}) →
          </button>
          <button type="button" class="btn btn-ghost" data-action="edit-playtest">Rename</button>
          <button type="button" class="btn btn-danger" data-action="delete-playtest">Delete</button>
        </div>
      </div>
      <div class="dt-sub">
        <span>${pt.recurrence.freq !== "none" ? "Next session" : "Playtest date"}: <strong style="color:var(--text)">${fmtDate(nextOccurrence(pt))}${eventTimeFull(pt, nextOccurrence(pt)) ? ` · ${eventTimeFull(pt, nextOccurrence(pt))}` : ""}</strong></span>
        <span>Checklist: ${done}/${pt.checklist.length} passed (${pct}%)</span>
        <span>Logged issues: ${issues.length}</span>
      </div>
      ${occurrencesHTML(pt)}
    </div>
    <div class="tab-body">${checklistHTML(pt, pct)}</div>`;
}

function checklistHTML(pt, pct) {
  const rows = pt.checklist.map(item => {
    const textCell = ui.editingItem === item.id
      ? `<input class="item-edit" value="${esc(item.text)}" data-edit-item="${item.id}"
                 aria-label="Edit checklist item">`
      : `<span class="check-text">${esc(item.text)}</span>`;
    return `
      <div class="check-row${item.done ? " done" : ""}" data-item-row="${item.id}">
        <input type="checkbox" ${item.done ? "checked" : ""} data-action="toggle-item"
               data-id="${item.id}" aria-label="Mark tested">
        ${textCell}
        <span class="row-actions">
          <button type="button" class="icon-btn" data-action="edit-item" data-id="${item.id}" title="Edit item">✎</button>
          <button type="button" class="icon-btn" data-action="delete-item" data-id="${item.id}" title="Delete item">✕</button>
        </span>
      </div>`;
  }).join("");

  return `
    <div class="progress"><div class="progress-fill" style="width:${pct}%"></div></div>
    ${rows || '<div class="empty-state">No test items yet. Add the first thing this playtest must verify.</div>'}
    <form class="add-form" data-form="add-item">
      <input name="text" placeholder="Add a test item, press Enter" aria-label="New checklist item">
      <button type="submit" class="btn btn-accent">Add</button>
    </form>`;
}

/* ---------- Meetings view ---------- */

function meetingsDetailHTML() {
  const m = mtById(state.selectedMeeting);
  if (!m) {
    return '<div class="empty-state">Select a meeting or create one<br>to plan its date, topics, and talking points.</div>';
  }
  return `
    <div class="dt-head">
      <div class="dt-title-row">
        <h2>${esc(m.title)}</h2>
        <div class="seg" role="group" aria-label="Meeting status">
          ${[["scheduled", "Auto"], ["active", "Active"], ["archived", "Archived"]].map(([s, l]) => `
            <button type="button" data-action="meeting-status" data-status="${s}"
                    class="${(m.status || "scheduled") === s ? "on" : ""}">${l}</button>`).join("")}
        </div>
        <div class="dt-actions">
          ${meetingActive(m) ? '<button type="button" class="btn btn-accent" data-action="end-meeting">End meeting</button>' : ""}
          <button type="button" class="btn" data-action="edit-meeting">Edit</button>
          <button type="button" class="btn btn-danger" data-action="delete-meeting">Delete</button>
        </div>
      </div>
      <div class="dt-sub">
        <span>${m.recurrence.freq !== "none" ? "Next session" : "Meeting date"}: <strong style="color:var(--text)">${fmtDate(nextOccurrence(m))}${eventTimeFull(m, nextOccurrence(m)) ? ` · ${eventTimeFull(m, nextOccurrence(m))}` : ""}</strong></span>
        <span>${meetingHint(m)}</span>
      </div>
      ${occurrencesHTML(m)}
    </div>
    <div class="tab-body">
      ${docsHTML(m)}
      ${topicsHTML(m)}
      ${recordingsHTML(m)}
    </div>`;
}

function docHost(url) {
  try { return new URL(url).hostname; } catch { return url; }
}

function docsHTML(m) {
  const rows = m.docs.map(d => `
    <div class="doc-row">
      <a class="doc-link" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer" title="${esc(d.url)}">${esc(d.title)} ↗</a>
      <span class="doc-host">${esc(docHost(d.url))}</span>
      <button type="button" class="icon-btn" data-action="delete-doc" data-id="${d.id}" title="Remove document">✕</button>
    </div>`).join("");
  return `
    <div class="docs-block">
      <div class="docs-title">Documents</div>
      ${rows}
      <form class="add-form doc-add" data-form="add-doc">
        <input name="title" placeholder="Label (optional)" aria-label="Document label" maxlength="120">
        <input name="url" placeholder="Link a document: Google Doc, PDF, any URL" aria-label="Document URL">
        <button type="submit" class="btn">Add doc</button>
      </form>
    </div>`;
}

function topicsHTML(m) {
  return `
    ${m.topics.map(topicRowHTML).join("") ||
      '<div class="empty-state">Nothing planned yet. Add the first topic this meeting must cover.</div>'}
    <form class="add-form" data-form="add-topic">
      <input name="text" placeholder="Add a topic, press Enter" aria-label="New topic">
      <button type="submit" class="btn btn-accent">Add topic</button>
    </form>`;
}

function topicRowHTML(t) {
  const expanded = ui.expandedTopics.has(t.id);
  const titleCell = ui.editingTopic === t.id
    ? `<input class="item-edit" value="${esc(t.text)}" data-edit-topic="${t.id}" aria-label="Edit topic">`
    : `<span class="check-text">${esc(t.text)}</span>`;
  const points = t.points.map(p => pointRowHTML(t, p)).join("");
  return `
    <div class="topic-block">
      <div class="check-row" draggable="true" data-drag-topic="${t.id}">
        ${titleCell}
        <span class="row-actions">
          <button type="button" class="icon-btn" data-action="expand-topic" data-id="${t.id}"
                  title="${expanded ? "Collapse talking points" : "Open talking points"}">${expanded ? "▾" : "▸"} ${t.points.length}</button>
          <button type="button" class="icon-btn" data-action="edit-topic" data-id="${t.id}" title="Rename topic">✎</button>
          <button type="button" class="icon-btn" data-action="delete-topic" data-id="${t.id}" title="Delete topic">✕</button>
        </span>
      </div>
      ${expanded ? `
      <div class="topic-points">
        ${points || '<div class="empty-side">No talking points yet. List what to say under this topic.</div>'}
        <form class="add-form" data-form="add-point" data-topic="${t.id}">
          <input name="text" placeholder="Add a talking point, press Enter" aria-label="New talking point">
          <button type="submit" class="btn">Add point</button>
        </form>
      </div>` : ""}
    </div>`;
}

function pointRowHTML(t, p) {
  const textCell = ui.editingPoint === p.id
    ? `<input class="item-edit" value="${esc(p.text)}" data-edit-point="${p.id}" data-topic="${t.id}" aria-label="Edit talking point">`
    : `<span class="check-text">${esc(p.text)}</span>`;
  return `
    <div class="check-row point-row">
      ${textCell}
      <span class="row-actions">
        <button type="button" class="icon-btn" data-action="edit-point" data-id="${p.id}" data-topic="${t.id}" title="Edit point">✎</button>
        <button type="button" class="icon-btn" data-action="delete-point" data-id="${p.id}" data-topic="${t.id}" title="Delete point">✕</button>
      </span>
    </div>`;
}

/* ---------- Meeting recordings + transcripts ----------
   Recording metadata lives in state (never auto-deleted); the media bytes
   and the generated transcript document live in IndexedDB under the same
   id (assets/mediadb.js). Transcription + topic sectioning run against
   the user's own gateway (assets/transcribe.js); the API key is kept in
   its own localStorage key so it never rides along in Export JSON. */

const TRANSCRIBE_KEY = "synapse." + "rec-settings." + "v1";

function transcribeCfg() {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(TRANSCRIBE_KEY)) || {}; } catch { /* defaults */ }
  return { ...SynapseTranscribe.DEFAULT_CFG, ...raw };
}
function transcribeReady() {
  const c = transcribeCfg();
  return !!(c.baseUrl && c.apiKey);
}
function saveTranscribeCfg(cfg) {
  localStorage.setItem(TRANSCRIBE_KEY, JSON.stringify(cfg));
}

const fmtSize = n => n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB`
  : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB`
  : `${Math.max(1, Math.round(n / 1024))} KB`;
const stampSec = ms => SynapseTranscribe.stamp(ms / 1000);

/* A recording can be up to 10 GB (long meetings). Files above
   REC_AUTO_TRANSCRIBE are stored but not auto-transcribed — a multi-GB
   one-shot POST to the gateway would hang the tab — so they wait for the
   user to press Create transcript. */
const REC_MAX_BYTES = 10 * 1073741824;
const REC_AUTO_TRANSCRIBE = 500 * 1048576;

function recStatusHTML(rec) {
  const st = ui.rec[rec.id] || {};
  if (st.busy) return `<span class="rec-status rec-busy">${esc(st.detail || "Working…")}</span>`;
  if (st.missing) return '<span class="rec-status rec-bad">Audio/video is stored only on the device that recorded it</span>';
  if (st.transcript) return `<span class="rec-status rec-good">Transcript: ${st.transcript.sections.length} section${st.transcript.sections.length === 1 ? "" : "s"}</span>`;
  if (st.error) return `<span class="rec-status rec-bad">${esc(st.error)}</span>`;
  return '<span class="rec-status">No transcript yet</span>';
}

function transcriptSectionHTML(rec, s, i) {
  return `
    <div class="ts-section">
      <div class="ts-head">
        <span class="ts-num">${i + 1}</span>
        <span class="ts-name">${esc(s.title)}</span>
        <span class="ts-range">${stampSec(s.startMs)} – ${stampSec(s.endMs)}</span>
      </div>
      ${s.lines.map(l => `
        <div class="ts-line">
          <button type="button" class="ts-time" data-action="seek-recording" data-id="${rec.id}"
                  data-sec="${Math.floor(l.startMs / 1000)}" title="Play from here">${stampSec(l.startMs)}</button>
          ${l.speaker ? `<span class="ts-speaker">${esc(l.speaker)}</span>` : ""}
          <span class="ts-text">${esc(l.text)}</span>
        </div>`).join("")}
    </div>`;
}

function transcriptPanelHTML(rec) {
  const t = (ui.rec[rec.id] || {}).transcript;
  if (!t) return "";
  return `
    <div class="ts-panel">
      <div class="docs-title ts-title">Transcript
        <button type="button" class="btn btn-mini ts-dl" data-action="download-docx" data-id="${rec.id}"
                title="Download this transcript as a Word .docx">Download .docx</button>
      </div>
      ${t.sections.map((s, i) => transcriptSectionHTML(rec, s, i)).join("")}
    </div>`;
}

function recordingRowHTML(m, rec) {
  const st = ui.rec[rec.id] || {};
  const isVideo = (rec.mime || "").startsWith("video/");
  const player = st.url
    ? (isVideo
      ? `<video class="rec-player" controls preload="metadata" data-rec-player="${rec.id}" src="${st.url}"></video>`
      : `<audio class="rec-player" controls preload="metadata" data-rec-player="${rec.id}" src="${st.url}"></audio>`)
    : "";
  const redo = st.transcript || st.error
    ? `<button type="button" class="icon-btn" data-action="retranscribe-recording" data-id="${rec.id}" title="Re-run transcription">⟳</button>`
    : `<button type="button" class="icon-btn" data-action="transcribe-recording" data-id="${rec.id}" title="Create transcript">✎</button>`;
  return `
    <div class="rec-row">
      <div class="rec-info">
        <span class="rec-name">${esc(rec.name)}</span>
        <span class="rec-meta">${fmtSize(rec.size)} · added ${fmtDate(rec.addedAt)} · kept forever</span>
      </div>
      ${recStatusHTML(rec)}
      <span class="row-actions">
        ${redo}
        <button type="button" class="icon-btn" data-action="delete-recording" data-id="${rec.id}"
                title="Remove from meeting (goes to Trash; media kept)">✕</button>
      </span>
      ${player}
      ${transcriptPanelHTML(rec)}
    </div>`;
}

function recordingsHTML(m) {
  const rows = (m.recordings || []).map(r => recordingRowHTML(m, r)).join("");
  return `
    <div class="rec-block">
      <div class="docs-title">Recordings</div>
      ${rows || '<div class="empty-side">No recordings yet. Add the audio or video of a finished meeting; it gets transcribed into titled sections that split when the topic changes.</div>'}
      <form class="add-form" data-form="add-recording">
        <input id="recording-file" type="file" accept="audio/*,video/*" aria-label="Recording file">
        <button type="submit" class="btn">Add recording</button>
      </form>
      <p class="rec-hint">Audio or video up to ${fmtSize(REC_MAX_BYTES)} — enough for a meeting over an hour. Anything over ${fmtSize(REC_AUTO_TRANSCRIBE)} is stored but transcribed only when you press Create transcript.</p>
      ${transcribeReady() ? "" : '<p class="dialog-hint">Transcription is not configured yet — open “Transcription” at the bottom left to set your gateway URL and key.</p>'}
    </div>`;
}

/* Pull each recording's stored row (blob URL + transcript) into ui.rec.
   Runs from render(); guarded so it fetches every id at most once. */
function ensureRecordingStates() {
  if (typeof SynapseMedia === "undefined") return;
  const m = ui.view === "meetings" ? mtById(state.selectedMeeting) : null;
  if (!m) return;
  let pending = 0;
  for (const rec of m.recordings || []) {
    const st = ui.rec[rec.id] || (ui.rec[rec.id] = {});
    if (st.loaded || st.busy) continue;
    st.loaded = true;
    pending++;
    SynapseMedia.get(rec.id).then(row => {
      st.missing = !row;
      if (row) {
        st.error = row.error || "";
        if (row.blob && !st.url) st.url = URL.createObjectURL(row.blob);
      }
      // Prefer this device's transcript, else the shared one committed in the
      // board so a visitor who has no local media still reads the text.
      st.transcript = (row && row.transcript) || rec.transcript || null;
      render();
    }).catch(() => { st.error = "Browser storage unavailable"; render(); });
  }
  if (pending) render();
}

async function recordingBlob(rec) {
  let row = null;
  try { row = await SynapseMedia.get(rec.id); } catch { return null; /* storage down */ }
  return row && row.blob
    ? { blob: row.blob, mime: row.mime || rec.mime || "application/octet-stream" }
    : null;
}

async function transcribeById(id) {
  const m = mtById(state.selectedMeeting);
  const rec = m && (m.recordings || []).find(r => r.id === id);
  if (!rec) return;
  const st = ui.rec[id] || (ui.rec[id] = {});
  if (st.busy) return;
  const cfg = transcribeCfg();
  if (!cfg.apiKey) { alert("Add your gateway API key first: “Transcription” at the bottom left."); return; }
  const loaded = await recordingBlob(rec);
  if (!loaded) { st.missing = true; render(); return; }
  st.busy = true; st.detail = "Transcribing audio…"; st.error = "";
  render();
  try {
    const file = new File([loaded.blob], rec.name, { type: loaded.mime });
    const t = await SynapseTranscribe.buildTranscript(file, cfg, undefined, msg => {
      st.detail = msg; render();
    });
    await SynapseMedia.setTranscript(rec.id, t);
    st.transcript = t;
    rec.transcript = t;   // share the transcript text via the committed board
    save();               // editors: commit so everyone sees it; viewers never reach here
    st.error = "";
  } catch (e) {
    st.error = String((e && e.message) || e).slice(0, 220);
    try { await SynapseMedia.setError(rec.id, st.error); } catch { /* best effort */ }
  }
  st.busy = false;
  st.detail = "";
  render();
}

/* Build the current transcript into a .docx and download it. */
function downloadTranscriptDocx(id) {
  const m = mtById(state.selectedMeeting);
  const rec = m && (m.recordings || []).find(r => r.id === id);
  const t = (ui.rec[id] || {}).transcript;
  if (!m || !rec || !t) return;
  const bytes = SynapseTranscribe.buildTranscriptDocx({
    title: m.title || "Meeting transcript",
    date: m.date || "",
    sections: t.sections,
  });
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  const stem = String(m.title || "meeting").replace(/[^\w\-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  a.download = `${stem || "meeting"}-transcript.docx`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function deleteRecording(id) {
  const m = mtById(state.selectedMeeting);
  if (!m) return;
  const rec = (m.recordings || []).find(r => r.id === id);
  if (!rec) return;
  if (!confirm(`Remove “${rec.name}” from this meeting? It goes to Trash and the audio/video is kept forever.`)) return;
  m.recordings = m.recordings.filter(r => r.id !== id);
  moveToTrash("recording", { ...rec, meetingId: m.id });
  save();
  render();
}

function transcribeSettingsHTML() {
  const c = transcribeCfg();
  return `
    <h3>Transcription</h3>
    <p class="dialog-hint">Meeting recordings are transcribed with your own AI gateway (any OpenAI-compatible endpoint, e.g. Bifrost on the LAN), then an LLM titles each stretch of topic and splits the transcript there. The key is stored only in this browser and is not part of Export JSON.</p>
    <form class="edit-form" data-form="transcribe-settings">
      <div class="field">
        <label>Gateway URL</label>
        <input name="baseUrl" value="${esc(c.baseUrl)}" placeholder="http://192.168.4.200:8083/v1">
      </div>
      <div class="field">
        <label>API key</label>
        <input name="apiKey" type="password" value="${esc(c.apiKey || "")}" placeholder="Bearer key for the gateway" autocomplete="off">
      </div>
      <div class="field">
        <label>Transcription model</label>
        <input name="asrModel" value="${esc(c.asrModel)}">
      </div>
      <div class="field">
        <label>Structuring model</label>
        <input name="llmModel" value="${esc(c.llmModel)}">
      </div>
      <div class="dialog-actions">
        <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">Save</button>
      </div>
    </form>`;
}

function openTranscribeSettings() { openDialog(transcribeSettingsHTML()); }

/* ---------- Issues view ---------- */

function filteredIssues(kind) {
  const f = ui.filter;
  return state.issues
    .filter(i =>
      i.type === kind &&
      (f.category === "all" || i.category === f.category) &&
      (f.source === "all" || i.sourceId === f.source))
    .sort((a, b) =>
      SEV_RANK[b.severity] - SEV_RANK[a.severity] ||
      b.created - a.created);
}

function issuesDetailHTML(kind) {
  const isSug = kind === "suggestion";
  const f = ui.filter;
  const issues = filteredIssues(kind);
  const scope = f.source !== "all" ? sourceName(f.source)
    : f.category !== "all" ? catName(f.category) : (isSug ? "All suggestions" : "All issues");

  return `
    <div class="dt-head">
      <div class="dt-title-row">
        <h2>${esc(scope)}</h2>
        <div class="dt-actions">
          <button type="button" class="btn btn-accent" data-action="new-issue">${isSug ? "+ Suggest" : "+ Report"}</button>
        </div>
      </div>
      <div class="dt-sub">
        <span>${issues.length} ${isSug ? "suggestion" : "issue"}${issues.length === 1 ? "" : "s"} shown</span>
      </div>
    </div>
    <div class="tab-body">
      <div class="issues-toolbar">
        ${(f.category !== "all" || f.source !== "all") ? `
          <button type="button" class="btn btn-ghost" data-action="clear-filters">Clear filters ✕</button>` : ""}
      </div>
      ${issues.map(issueCardHTML).join("") ||
        `<div class="empty-state">${isSug
          ? "No suggestions yet.<br>Log ideas here as they come up."
          : "No issues match this view.<br>Report anything staff or testers run into."}</div>`}
    </div>`;
}

function issueCardHTML(issue) {
  const open = !ui.collapsedIssues.has(issue.id);
  const thumbs = issue.images.map(img =>
    `<img class="thumb" src="${esc(imgSrc(img))}" alt="${esc(img.name || "issue image")}"
          data-action="lightbox" data-src="${esc(imgSrc(img))}">`).join("");
  const cardCats = labelListFor(issue.type).slice();
  if (issue.category && !cardCats.some(c => c.name === issue.category)) cardCats.push({ name: issue.category });
  const catOpts = ["", ...cardCats.map(c => c.name)].map(c =>
    `<option value="${esc(c)}" ${issue.category === c ? "selected" : ""}>${esc(catName(c))}</option>`).join("");
  const srcOpts = [GENERAL, ...state.playtests.map(p => p.id)].map(id =>
    `<option value="${id}" ${issue.sourceId === id ? "selected" : ""}>${esc(sourceName(id))}</option>`).join("");

  return `
    <div class="issue-card${open ? " open" : ""}">
      <button class="issue-head" type="button" data-action="expand-issue" data-id="${issue.id}">
        <span class="chip category"${issue.category ? ` style="border-color:${catColor(issue.category)}; color:${catColor(issue.category)}"` : ""}>${esc(catName(issue.category))}</span>
        <span class="issue-title">${esc(issue.title)}</span>
        <span class="chip source">${esc(sourceName(issue.sourceId))}</span>
        <span class="issue-meta">${fmtDate(issue.created, { month: "short", day: "numeric" })}${issue.images.length ? ` · ${issue.images.length} img` : ""}${issue.type === "bug" && issue.consoleLog ? " · console" : ""}</span>
        <span>${open ? "▾" : "▸"}</span>
      </button>
      <div class="issue-body">
        <div class="issue-meta-row">
          <span class="chip ${issue.severity}">${issue.severity}</span>
          <select class="inline-select" data-action="set-category" data-id="${issue.id}" aria-label="Category">${catOpts}</select>
          <select class="inline-select" data-action="set-source" data-id="${issue.id}" aria-label="Source">${srcOpts}</select>
        </div>
        <div class="issue-notes${issue.notes ? "" : " empty"}">${issue.notes ? esc(issue.notes) : "No notes recorded."}</div>
        ${issue.type === "bug" && issue.consoleLog ? `<pre class="issue-console"><code>${esc(issue.consoleLog)}</code></pre>` : ""}
        ${thumbs ? `<div class="thumb-grid">${thumbs}</div>` : ""}
        <div class="issue-actions">
          <button type="button" class="btn" data-action="edit-issue" data-id="${issue.id}">Edit</button>
          <button type="button" class="btn btn-danger" data-action="delete-issue" data-id="${issue.id}">Delete</button>
        </div>
      </div>
    </div>`;
}

function render() {
  renderSidebar();
  renderDetail();
  ensureRecordingStates();
  applyEditAffordances();
}

/* ---------- Modals ---------- */

const modalRoot = document.getElementById("modal-root");

function closeModal() {
  modalRoot.hidden = true;
  modalRoot.innerHTML = "";
}

function openDialog(html, wide) {
  modalRoot.innerHTML = `<div class="dialog${wide ? " dialog-wide" : ""}">${html}</div>`;
  modalRoot.hidden = false;
}

const REPEAT_CHOICES = [
  ["none", "Does not repeat"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"],
];

/* Repeat/interval/until/duration row shared by the playtest and meeting
   modals; names are fixed so formHandlers can read them uniformly. */
function recurrenceFieldsHtml(prefix, rec, duration) {
  const r = rec || { freq: "none", interval: 1, until: "" };
  return `
      <div class="field-row">
        <div class="field">
          <label for="${prefix}-repeat">Repeat</label>
          <select id="${prefix}-repeat" name="repeat">
            ${REPEAT_CHOICES.map(([v, l]) => `<option value="${v}"${r.freq === v ? " selected" : ""}>${l}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="${prefix}-interval">Every N</label>
          <input id="${prefix}-interval" name="interval" type="number" min="1" max="60" step="1" value="${r.interval}">
        </div>
        <div class="field">
          <label for="${prefix}-until">Series ends (optional)</label>
          <input id="${prefix}-until" name="until" type="date" value="${r.until}">
        </div>
        <div class="field">
          <label for="${prefix}-duration">Duration min (optional)</label>
          <input id="${prefix}-duration" name="duration" type="number" min="0" max="1440" step="5"
                 placeholder="e.g. 90" value="${duration || ""}">
        </div>
      </div>`;
}

function playtestModal(pt) {
  const editing = !!pt;
  openDialog(`
    <h3>${editing ? "Edit playtest" : "New playtest"}</h3>
    <form data-form="playtest">
      <div class="field">
        <label for="pt-name">Name</label>
        <input id="pt-name" name="name" maxlength="120" required
               placeholder="e.g. Build 0.4.2 outdoor pass" value="${editing ? esc(pt.name) : ""}">
      </div>
      <div class="field-row">
        <div class="field">
          <label for="pt-date">Date</label>
          <input id="pt-date" name="date" type="date" required value="${editing ? pt.date : todayISO()}">
        </div>
        <div class="field">
          <label for="pt-status">Status</label>
          <select id="pt-status" name="status">
            ${["planned", "active", "archived"].map(s => `
              <option value="${s}" ${editing ? (pt.status === s ? "selected" : "") : (s === "active" ? "selected" : "")}>${s[0].toUpperCase() + s.slice(1)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="pt-time">Start time (optional)</label>
          <input id="pt-time" name="time" type="time" value="${editing && pt.time ? pt.time : ""}">
        </div>
        <div class="field wide">
          <label for="pt-tz">Time zone</label>
          <select id="pt-tz" name="tz">${zoneOptionsHtml(editing ? pt.tz : "")}</select>
        </div>
      </div>
      <p class="dialog-hint">Times are stored as set and always shown converted to your zone (${esc(localZone())}).</p>
      ${recurrenceFieldsHtml("pt", editing ? pt.recurrence : null, editing ? pt.duration : 0)}
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">${editing ? "Save" : "Create"}</button>
      </div>
    </form>`, true);
  modalRoot.__editId = pt ? pt.id : "";
  document.getElementById("pt-name").focus();
}

/* Status <select> options for the meeting dialog; manual pins persist,
   "scheduled" means automatic clock handling. */
function meetingStatusOptions(current) {
  const cur = current || "scheduled";
  return [["scheduled", "Automatic — activates and archives on its own"],
    ["active", "Active — pinned live until you change it"],
    ["archived", "Archived"]]
    .map(([v, l]) => `<option value="${v}"${v === cur ? " selected" : ""}>${l}</option>`)
    .join("");
}

function meetingModal(m) {
  const editing = !!m;
  openDialog(`
    <h3>${editing ? "Edit meeting" : "New meeting"}</h3>
    <form data-form="meeting">
      <div class="field">
        <label for="mt-title">Title</label>
        <input id="mt-title" name="title" maxlength="120" required
               placeholder="e.g. Demo blockers sync" value="${editing ? esc(m.title) : ""}">
      </div>
      <div class="field-row">
        <div class="field">
          <label for="mt-date">Date</label>
          <input id="mt-date" name="date" type="date" required value="${editing ? m.date : todayISO()}">
        </div>
        <div class="field">
          <label for="mt-time">Start time (optional)</label>
          <input id="mt-time" name="time" type="time" value="${editing && m.time ? m.time : ""}">
        </div>
        <div class="field wide">
          <label for="mt-tz">Time zone</label>
          <select id="mt-tz" name="tz">${zoneOptionsHtml(editing ? m.tz : "")}</select>
        </div>
      </div>
      <p class="dialog-hint">Times are stored as set and always shown converted to your zone (${esc(localZone())}).</p>
      ${recurrenceFieldsHtml("mt", editing ? m.recurrence : null, editing ? m.duration : 0)}
      <div class="field">
        <label for="mt-status">Status</label>
        <select id="mt-status" name="status">
          ${meetingStatusOptions(editing && m.status)}
        </select>
      </div>
      <p class="dialog-hint">Duration optional: leave it empty and the meeting goes <strong>Active</strong> on its own when the start time arrives, staying live until you press End meeting.</p>
      <div class="field">
        <label for="mt-topics">Topics (one per line)</label>
        <textarea id="mt-topics" name="topics" rows="4"
                  placeholder="What gets discussed there...">${editing ? esc(m.topics.map(t => t.text).join("\n")) : ""}</textarea>
      </div>
      ${editing ? '<p class="dialog-hint">Unchanged lines keep their talking points.</p>' : ""}
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">${editing ? "Save" : "Create"}</button>
      </div>
    </form>`, true);
  modalRoot.__editMeetingId = m ? m.id : "";
  document.getElementById("mt-title").focus();
}

function renameCategoryModal(old, kind) {
  const list = labelListFor(kind);
  const cat = list.find(c => c.name === old);
  const cur = cat ? cat.color : LABEL_COLORS[0];
  openDialog(`
    <h3>Rename label</h3>
    <form data-form="rename-category">
      <input type="hidden" name="color" id="rename-color" value="${cur}">
      <div class="field">
        <label for="cat-rename">Label name</label>
        <input id="cat-rename" name="name" maxlength="60" required
               placeholder="e.g. Level design" value="${esc(old)}">
      </div>
      <div class="field">
        <label>Color</label>
        <div class="swatch-row">
          ${LABEL_COLORS.map(col => `
            <span class="swatch${col === cur ? " on" : ""}"
                  style="background:${col}" data-action="pick-rename-color" data-color="${col}" title="${col}"></span>`).join("")}
        </div>
      </div>
      <p class="dialog-hint">${kind === "suggestion" ? "Suggestions" : "Issue reports"} filed under this label move to the new name.</p>
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">Save</button>
      </div>
    </form>`);
  modalRoot.__renameOld = old;
  modalRoot.__renameKind = kind === "suggestion" ? "suggestion" : "bug";
  const input = document.getElementById("cat-rename");
  input.focus();
  input.select();
}

/* Select contents for the issue form, kept out of the template so both
   units stay under the complexity gate. */
function issueFormOptions(editing, editIssue, curType, curSource, curCat) {
  const srcOpts = [GENERAL, ...state.playtests.map(p => p.id)].map(id =>
    `<option value="${id}" ${id === curSource ? "selected" : ""}>${esc(sourceName(id))}</option>`).join("");
  const cats = labelListFor(curType).slice();
  if (curCat && !cats.some(c => c.name === curCat)) cats.push({ name: curCat });
  const catOpts = ["", ...cats.map(c => c.name)].map(c =>
    `<option value="${esc(c)}" ${c === curCat ? "selected" : ""}>${esc(catName(c))}</option>`).join("");
  const curSev = editing ? editIssue.severity : "medium";
  const sevOpts = SEVERITIES.map(s =>
    `<option value="${s}" ${s === curSev ? "selected" : ""}>${s[0].toUpperCase() + s.slice(1)}</option>`).join("");
  return { srcOpts, catOpts, sevOpts };
}

function issueModalFormHTML(editing, editIssue, curType, curSource, curCat) {
  const { srcOpts, catOpts, sevOpts } = issueFormOptions(editing, editIssue, curType, curSource, curCat);
  const title = editing ? "Edit entry" : (curType === "suggestion" ? "New suggestion" : "Report issue");
  const idea = curType === "suggestion";
  const submit = editing ? "Save changes" : (idea ? "Add suggest" : "Add report");
  const consoleField = idea ? "" : `
      <div class="field" id="is-console-field">
        <label for="is-console">Console errors (optional)</label>
        <textarea id="is-console" name="consoleLog" class="console-input"
                  placeholder="Paste console output: errors, stack traces, log spam...">${editing ? esc(editIssue.consoleLog) : ""}</textarea>
      </div>`;
  return `
    <h3>${title}</h3>
    <form data-form="issue">
      <div class="field">
        <label for="is-title">${idea ? "Your idea" : "What happened"}</label>
        <input id="is-title" name="title" maxlength="160" required
               placeholder="${idea ? "e.g. Add a map vote at round end" : "e.g. Falling through terrain near tower"}"
               value="${editing ? esc(editIssue.title) : ""}">
      </div>
      <div class="field-row">
        <div class="field">
          <label for="is-category">Label</label>
          <select id="is-category" name="category">${catOpts}</select>
        </div>
        <div class="field">
          <label for="is-sev">Severity</label>
          <select id="is-sev" name="severity">${sevOpts}</select>
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="is-source">Source</label>
          <select id="is-source" name="sourceId">${srcOpts}</select>
        </div>
        <div class="field">
          <label for="is-type">Type</label>
          <select id="is-type" name="type">
            <option value="bug" ${curType === "bug" ? "selected" : ""}>Issue</option>
            <option value="suggestion" ${idea ? "selected" : ""}>Suggestion</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label for="is-notes">Notes</label>
        <textarea id="is-notes" name="notes" placeholder="Steps, location, frequency, suspected cause...">${editing ? esc(editIssue.notes) : ""}</textarea>
      </div>
      ${consoleField}
      <div class="field">
        <label>Images</label>
        <div class="dropzone" id="dropzone">Click to choose screenshots or drop them here</div>
        <input id="issue-files" type="file" accept="image/*" multiple hidden>
        <div class="img-preview-grid" id="img-previews"></div>
      </div>
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" id="is-submit" class="btn btn-accent">${submit}</button>
      </div>
    </form>`;
}

function issueModal(defaultSource, editIssue) {
  const editing = !!editIssue;
  const curSource = editing ? editIssue.sourceId : defaultSource;
  const curCat = editing ? editIssue.category : "";
  const curType = editing ? editIssue.type
    : (ui.view === "suggestions" ? "suggestion" : "bug");

  openDialog(issueModalFormHTML(editing, editIssue, curType, curSource, curCat));

  const pending = editing ? editIssue.images.slice() : [];
  if (editing) drawPreviews();

  function drawPreviews() {
    document.getElementById("img-previews").innerHTML = pending.map((p, i) => `
      <div class="preview-wrap">
        <img src="${esc(imgSrc(p))}" alt="${esc(p.name)}">
        <button type="button" class="preview-x" data-preview-x="${i}" aria-label="Remove image">×</button>
      </div>`).join("");
  }

  async function addFiles(files) {
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      pending.push(await fileToImage(file));
    }
    drawPreviews();
  }

  const dropzone = document.getElementById("dropzone");
  const fileInput = document.getElementById("issue-files");
  dropzone.addEventListener("click", () => fileInput.click());
  dropzone.addEventListener("dragover", e => { e.preventDefault(); dropzone.classList.add("drag"); });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag"));
  dropzone.addEventListener("drop", e => {
    e.preventDefault();
    dropzone.classList.remove("drag");
    addFiles([...e.dataTransfer.files]);
  });
  fileInput.addEventListener("change", () => addFiles([...fileInput.files]));
  if (!editing) document.getElementById("is-type").addEventListener("change", e => {
    document.getElementById("is-submit").textContent =
      e.target.value === "suggestion" ? "Add suggest" : "Add report";
    const consoleField = document.getElementById("is-console-field");
    if (consoleField) {
      consoleField.hidden = e.target.value === "suggestion";
      document.getElementById("is-console").disabled = e.target.value === "suggestion";
    }
  });
  document.getElementById("img-previews").addEventListener("click", e => {
    const btn = e.target.closest("[data-preview-x]");
    if (btn) { pending.splice(Number(btn.dataset.previewX), 1); drawPreviews(); }
  });

  modalRoot.querySelector('[data-form="issue"]').addEventListener("submit", async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const title = String(fd.get("title")).trim();
    if (!title) return;
    const fields = {
      title,
      severity: String(fd.get("severity")),
      category: String(fd.get("category")),
      sourceId: String(fd.get("sourceId")),
      type: String(fd.get("type")) === "suggestion" ? "suggestion" : "bug",
      notes: String(fd.get("notes")).trim(),
      consoleLog: fd.get("consoleLog") == null
        ? (editing ? editIssue.consoleLog : "")     // suggestions have no console field; keep existing text
        : String(fd.get("consoleLog")).replace(/\s+$/, ""),
      images: await commitImages(pending.slice()),
    };
    if (editing) {
      Object.assign(editIssue, fields);
    } else {
      state.issues.push(Object.assign({ id: uid(), status: "open", created: Date.now() }, fields));
    }
    save();
    closeModal();
    render();
  });

  document.getElementById("is-title").focus();
}

function fileToImage(file) {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const MAX = 1280;
        const scale = Math.min(1, MAX / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#121212";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve({ name: file.name, dataUrl: canvas.toDataURL("image/jpeg", 0.82) });
      };
      img.onerror = () => resolve({ name: file.name, dataUrl: reader.result });
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* Images render from a committed repo file (img.url) or, for anything still
   embedded, the inline data URL. Keeps viewers working during migration. */
function imgSrc(img) { return (img && (img.url || img.dataUrl)) || ""; }

/* Turn freshly-pasted screenshots (data: URLs) into committed files under
   data/img/ so the shared board file stays small and every visitor sees the
   same images. Already-committed images ({url}) pass straight through. If an
   upload fails the data URL is kept embedded rather than dropped, so a poor
   connection never loses a screenshot. */
const IMAGE_EXT = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png",
  "image/webp": "webp", "image/gif": "gif" };

async function commitImages(images) {
  const out = [];
  for (const img of images) {
    if (!img) continue;
    if (img.url || !img.dataUrl) { out.push(img); continue; }
    const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(img.dataUrl);
    if (!m) { out.push(img); continue; }
    const ext = IMAGE_EXT[m[1].toLowerCase()] || "jpg";
    const name = uid() + "." + ext;
    try {
      const r = await SynapseRemote.uploadImage(name, m[2]);
      out.push({ name: img.name || name, url: r.url });
    } catch (e) {
      toast("Couldn't upload " + (img.name || "image") + " — kept it in this browser only.");
      out.push(img);
    }
  }
  return out;
}

/* ---------- Events ---------- */

/* Click actions: one small handler per data-action value, dispatched from
   a single body listener. Handlers re-read state by id so a stale click
   after a re-render can never touch the wrong record. */
const clickActions = {
  view(el) {
    if (ui.view !== el.dataset.view) {
      ui.view = el.dataset.view;
      ui.collapsedIssues.clear();
    }
    render();
  },
  "new-playtest"() { playtestModal(null); },
  select(el) { state.selected = el.dataset.id; render(); },
  status(el) {
    const pt = selected();
    if (!pt) return;
    pt.status = el.dataset.status;
    save();
    render();
  },
  "edit-playtest"() {
    const pt = selected();
    if (pt) playtestModal(pt);
  },
  "delete-playtest"() {
    const pt = selected();
    if (!pt) return;
    const n = issuesOf(pt.id).length;
    if (!confirm(`Move "${pt.name}" to trash?${n ? ` Its ${n} issue report(s) go with it.` : ""} Restorable from Trash.`)) return;
    issuesOf(pt.id).forEach(i => moveToTrash("issue", i));
    moveToTrash("playtest", pt);
    state.playtests = state.playtests.filter(p => p.id !== pt.id);
    state.issues = state.issues.filter(i => i.sourceId !== pt.id);
    state.selected = state.playtests.length ? state.playtests[0].id : null;
    save();
    render();
  },
  "view-issues"(el) {
    ui.view = "issues";
    ui.collapsedIssues.clear();
    ui.filter = { category: "all", source: el.dataset.id };
    render();
  },
  "new-meeting"() { meetingModal(null); },
  "select-meeting"(el) {
    state.selectedMeeting = el.dataset.id;
    ui.expandedTopics.clear();
    render();
  },
  "edit-meeting"() {
    const m = mtById(state.selectedMeeting);
    if (m) meetingModal(m);
  },
  "end-meeting"() {
    const m = mtById(state.selectedMeeting);
    if (!m) return;
    const w = activeWindow(m) || { date: m.date };
    m.manualEndedDates = [...new Set([...(m.manualEndedDates || []), w.date])];
    if (m.status === "active") m.status = "scheduled";
    save();
    render();
  },
  "meeting-status"(el) {
    const m = mtById(state.selectedMeeting);
    if (!m || !["scheduled", "active", "archived"].includes(el.dataset.status)) return;
    m.status = el.dataset.status;
    save();
    render();
  },
  "delete-doc"(el) {
    const m = mtById(state.selectedMeeting);
    if (!m) return;
    m.docs = m.docs.filter(d => d.id !== el.dataset.id);
    save();
    render();
  },
  "open-trash"() { openTrash(); },
  "restore-trash"(el) { restoreTrash(Number(el.dataset.i)); },
  "open-transcribe-settings"() { openTranscribeSettings(); },
  "transcribe-recording"(el) { transcribeById(el.dataset.id); },
  "retranscribe-recording"(el) { transcribeById(el.dataset.id); },
  "delete-recording"(el) { deleteRecording(el.dataset.id); },
  "download-docx"(el) { downloadTranscriptDocx(el.dataset.id); },
  "seek-recording"(el) {
    const player = document.querySelector(`[data-rec-player="${el.dataset.id}"]`);
    if (player) { player.currentTime = Number(el.dataset.sec) || 0; player.play().catch(() => {}); }
  },
  "delete-meeting"() {
    const m = mtById(state.selectedMeeting);
    if (!m) return;
    if (!confirm(`Move meeting "${m.title}" to trash? Restorable from Trash.`)) return;
    moveToTrash("meeting", m);
    state.meetings = state.meetings.filter(x => x.id !== m.id);
    state.selectedMeeting = state.meetings.length ? state.meetings[0].id : null;
    ui.expandedTopics.clear();
    save();
    render();
  },
  "expand-topic"(el) {
    if (ui.expandedTopics.has(el.dataset.id)) ui.expandedTopics.delete(el.dataset.id);
    else ui.expandedTopics.add(el.dataset.id);
    render();
  },
  "edit-topic"(el) {
    ui.editingTopic = el.dataset.id;
    ui.refocus = `input[data-edit-topic="${el.dataset.id}"]`;
    render();
  },
  "delete-topic"(el) {
    const m = mtById(state.selectedMeeting);
    if (!m) return;
    m.topics = m.topics.filter(t => t.id !== el.dataset.id);
    ui.expandedTopics.delete(el.dataset.id);
    save();
    render();
  },
  "edit-point"(el) {
    ui.editingPoint = el.dataset.id;
    ui.refocus = `input[data-edit-point="${el.dataset.id}"]`;
    render();
  },
  "delete-point"(el) {
    const m = mtById(state.selectedMeeting);
    const t = m && m.topics.find(x => x.id === el.dataset.topic);
    if (!t) return;
    t.points = t.points.filter(p => p.id !== el.dataset.id);
    save();
    render();
  },
  filter(el) {
    ui.filter[el.dataset.group] = el.dataset.value;
    render();
  },
  "clear-filters"() {
    ui.filter.category = "all";
    ui.filter.source = "all";
    render();
  },
  "rename-category"(el, e) {
    e.stopPropagation();
    renameCategoryModal(el.dataset.name, el.dataset.kind);
  },
  "pick-rename-color"(el, e) {
    e.stopPropagation();
    document.getElementById("rename-color").value = el.dataset.color;
    el.closest(".swatch-row").querySelectorAll(".swatch")
      .forEach(s => s.classList.toggle("on", s === el));
  },
  "pick-newcat-color"(el, e) {
    e.stopPropagation();
    const pendingName = document.querySelector(".add-cat input");
    if (pendingName) ui.newCatName = pendingName.value;
    ui.newCatColor = el.dataset.color;
    render();
  },
  "delete-category"(el, e) {
    e.stopPropagation();
    const name = el.dataset.name;
    const kind = el.dataset.kind === "suggestion" ? "suggestion" : "bug";
    const key = kind === "suggestion" ? "suggestionCategories" : "categories";
    const inUse = state.issues.filter(i => i.type === kind && i.category === name).length;
    if (inUse && !confirm(`"${name}" is used by ${inUse} ${kind === "suggestion" ? "suggestion(s)" : "report(s)"}. They will become Uncategorized.`)) return;
    state[key] = state[key].filter(c => c.name !== name);
    state.issues.forEach(i => { if (i.type === kind && i.category === name) i.category = ""; });
    if (ui.filter.category === name) ui.filter.category = "all";
    save();
    render();
  },
  "new-issue"() {
    if (ui.view === "playtests") ui.view = "issues";
    issueModal(ui.filter.source !== "all" ? ui.filter.source : GENERAL);
  },
  "edit-issue"(el) {
    const iss = state.issues.find(i => i.id === el.dataset.id);
    if (iss) issueModal(null, iss);
  },
  "expand-issue"(el) {
    if (ui.collapsedIssues.has(el.dataset.id)) ui.collapsedIssues.delete(el.dataset.id);
    else ui.collapsedIssues.add(el.dataset.id);
    render();
  },
  "delete-issue"(el) {
    const issue = state.issues.find(i => i.id === el.dataset.id);
    if (!issue) return;
    moveToTrash("issue", issue);
    state.issues = state.issues.filter(i => i.id !== el.dataset.id);
    save();
    render();
  },
  lightbox(el) {
    document.getElementById("lightbox-img").src = el.dataset.src;
    document.getElementById("lightbox").hidden = false;
  },
  "close-modal"() { closeModal(); },
  "export"() { doExport(); },
  "import"() { document.getElementById("import-file").click(); },
  "connect"() { openDialog(connectDialogHTML()); },
  "disconnect"() { SynapseRemote.setToken(""); startShared(); },
  "publish"() { publishBoard(); },
  "sync-now"() { doCommit(); },
  "reload-shared"() { location.reload(); },
};

document.body.addEventListener("click", e => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  if (!SynapseRemote.canEdit() && !SAFE_ACTIONS.has(action)) { toastReadOnly(); return; }
  const fn = clickActions[action];
  if (fn) fn(el, e);
});


/* Label drag-reorder: category rows accept HTML5 drags. The visible order
   is state.categories order, so a completed drop just reorders that array. */
let dragCat = null;

function clearDragMarks() {
  document.querySelectorAll(".filt.drag-before, .filt.drag-after")
    .forEach(el => el.classList.remove("drag-before", "drag-after"));
}

document.body.addEventListener("dragstart", e => {
  const el = e.target.closest("[data-drag-cat]");
  if (!el) return;
  if (!SynapseRemote.canEdit()) { e.preventDefault(); return; }
  dragCat = el.dataset.dragCat;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", dragCat);
});

document.body.addEventListener("dragover", e => {
  const el = e.target.closest("[data-drag-cat]");
  if (!el || !dragCat) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  const box = el.getBoundingClientRect();
  clearDragMarks();
  el.classList.add((e.clientY - box.top) < box.height / 2 ? "drag-before" : "drag-after");
});

document.body.addEventListener("drop", e => {
  const el = e.target.closest("[data-drag-cat]");
  if (!el || !dragCat) return;
  e.preventDefault();
  const targetName = el.dataset.dragCat;
  const from = state.categories.findIndex(c => c.name === dragCat);
  if (from < 0 || targetName === dragCat) { dragCat = null; clearDragMarks(); return; }
  const box = el.getBoundingClientRect();
  const before = (e.clientY - box.top) < box.height / 2;
  const [moved] = state.categories.splice(from, 1);
  let to = state.categories.findIndex(c => c.name === targetName);
  if (to < 0) to = state.categories.length; else if (!before) to += 1;
  state.categories.splice(to, 0, moved);
  dragCat = null;
  save();
  render();
});

document.body.addEventListener("dragend", () => {
  dragCat = null;
  clearDragMarks();
});

/* Topic drag-reorder: planner rows accept HTML5 drags; array order is
   agenda order, so a completed drop reorders m.topics. */
let dragTopic = null;

function clearTopicDragMarks() {
  document.querySelectorAll(".check-row.drag-before, .check-row.drag-after")
    .forEach(el => el.classList.remove("drag-before", "drag-after"));
}

document.body.addEventListener("dragstart", e => {
  const el = e.target.closest("[data-drag-topic]");
  if (!el) return;
  dragTopic = el.dataset.dragTopic;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", dragTopic);
});

document.body.addEventListener("dragover", e => {
  const el = e.target.closest("[data-drag-topic]");
  if (!el || !dragTopic) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  const box = el.getBoundingClientRect();
  clearTopicDragMarks();
  el.classList.add((e.clientY - box.top) < box.height / 2 ? "drag-before" : "drag-after");
});

document.body.addEventListener("drop", e => {
  const el = e.target.closest("[data-drag-topic]");
  if (!el || !dragTopic) return;
  e.preventDefault();
  const m = mtById(state.selectedMeeting);
  if (!m) { dragTopic = null; clearTopicDragMarks(); return; }
  const from = m.topics.findIndex(t => t.id === dragTopic);
  const targetId = el.dataset.dragTopic;
  if (from < 0 || targetId === dragTopic) { dragTopic = null; clearTopicDragMarks(); return; }
  const box = el.getBoundingClientRect();
  const before = (e.clientY - box.top) < box.height / 2;
  const [moved] = m.topics.splice(from, 1);
  let to = m.topics.findIndex(t => t.id === targetId);
  if (to < 0) to = m.topics.length; else if (!before) to += 1;
  m.topics.splice(to, 0, moved);
  dragTopic = null;
  save();
  render();
});

document.body.addEventListener("dragend", () => {
  dragTopic = null;
  clearTopicDragMarks();
});

function doExport() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `synapse-board-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* Import merges into the current board instead of replacing it, so a
   backup can never silently destroy newer local work. Same-id records
   take the imported version; labels union by name; trash dedupes by
   kind+record id. */
function mergeState(cur, inc) {
  const byId = (a, b) => {
    const map = new Map();
    for (const x of a) map.set(x.id, x);
    for (const x of b) map.set(x.id, x);
    return [...map.values()];
  };
  const catUnion = (a, b) => {
    const out = a.slice();
    for (const c of b) if (!out.some(x => x.name.toLowerCase() === c.name.toLowerCase())) out.push(c);
    return out;
  };
  const trash = [];
  const seen = new Set();
  for (const t of cur.trash.concat(inc.trash)) {
    const k = `${t.kind}:${(t.record && t.record.id) || ""}`;
    if (!seen.has(k)) { seen.add(k); trash.push(t); }
  }
  return {
    version: 2,
    playtests: byId(cur.playtests, inc.playtests),
    issues: byId(cur.issues, inc.issues),
    meetings: byId(cur.meetings, inc.meetings),
    categories: normalizeCategories(catUnion(cur.categories, inc.categories)),
    suggestionCategories: normalizeCategories(
      catUnion(cur.suggestionCategories, inc.suggestionCategories), DEFAULT_SUGGESTION_CATEGORIES),
    trash,
  };
}

function handleImportFile(target) {
  const file = target.files[0];
  file.text().then(text => {
    let data;
    try { data = JSON.parse(text); } catch { alert("Import failed: invalid JSON."); return; }
    let next = null;
    if (data && data.version === 2 && Array.isArray(data.playtests)) {
      next = normalizeV2(data);
    } else if (data && Array.isArray(data.playtests)) {
      next = normalizeV2(migrateFromV1(data));
    }
    if (!next) { alert("Import failed: not a recognized backup file."); return; }
    if (!confirm(`Import ${next.playtests.length} playtest(s), ${next.issues.length} issue(s), ${next.meetings.length} meeting(s)? They merge into the current board; nothing already here is removed.`)) return;
    Object.assign(state, mergeState(state, next));
    if (!state.playtests.some(p => p.id === state.selected))
      state.selected = state.playtests.length ? state.playtests[0].id : null;
    if (!state.meetings.some(m => m.id === state.selectedMeeting))
      state.selectedMeeting = state.meetings.length ? state.meetings[0].id : null;
    save();
    render();
  });
  target.value = "";
}

/* Shared done-toggle: finds the checkbox row, resolves the record, flips
   done. Returns true when this target owned the event. */
function toggleDone(target, selector, lookup) {
  const box = target.closest(selector);
  if (!box) return false;
  const rec = lookup(box);
  if (rec) { rec.done = box.checked; save(); render(); }
  return true;
}

document.body.addEventListener("change", e => {
  if (!SynapseRemote.canEdit()) return;   // read-only: no inline label/source/toggle edits
  const target = e.target;
  if (target.id === "import-file" && target.files[0]) { handleImportFile(target); return; }
  if (toggleDone(target, '[data-action="toggle-item"]',
      box => { const pt = selected(); return pt && pt.checklist.find(i => i.id === box.dataset.id); })) return;
  const catSel = target.closest('[data-action="set-category"]');
  if (catSel) {
    const issue = state.issues.find(i => i.id === catSel.dataset.id);
    if (issue) { issue.category = catSel.value; save(); render(); }
    return;
  }
  const srcSel = target.closest('[data-action="set-source"]');
  if (srcSel) {
    const issue = state.issues.find(i => i.id === srcSel.dataset.id);
    if (issue) { issue.sourceId = srcSel.value; save(); render(); }
  }
});


/* Forms: checklist add, label add/rename, meeting create/edit, topic and
   talking-point add, playtest create/edit. One handler per data-form value. */
const formHandlers = {
  "connect-token"(form) {
    const t = new FormData(form).get("token").toString().trim();
    if (!t) return;
    SynapseRemote.setToken(t);
    closeModal();
    startShared();     // re-read the shared board now that we can also write it
  },
  "add-item"(form) {
    const pt = selected();
    if (!pt) return;
    const text = new FormData(form).get("text").toString().trim();
    if (!text) return;
    pt.checklist.push({ id: uid(), text, done: false });
    ui.refocus = '[data-form="add-item"] input[name="text"]';
    save();
    render();
  },
  "add-category"(form) {
    const name = new FormData(form).get("name").toString().trim();
    if (!name) return;
    const kind = ui.view === "suggestions" ? "suggestion" : "bug";
    const key = kind === "suggestion" ? "suggestionCategories" : "categories";
    const list = state[key];
    if (list.some(c => c.name.toLowerCase() === name.toLowerCase())) { alert("Label exists."); return; }
    list.push({
      name,
      color: safeColor(ui.newCatColor, LABEL_COLORS[list.length % LABEL_COLORS.length]),
    });
    ui.newCatName = "";
    ui.filter.category = name;
    save();
    render();
  },
  "rename-category"(form) {
    const old = modalRoot.__renameOld || "";
    const kind = modalRoot.__renameKind || "bug";
    const key = kind === "suggestion" ? "suggestionCategories" : "categories";
    const list = state[key];
    const fd = new FormData(form);
    const next = String(fd.get("name")).trim();
    const color = safeColor(String(fd.get("color")), "");
    if (!next) return;
    const cat = list.find(c => c.name === old);
    if (!cat) { closeModal(); return; }
    if (next !== old && list.some(c => c.name.toLowerCase() === next.toLowerCase())) { alert("Label exists."); return; }
    cat.name = next;
    cat.color = color;
    state.issues.forEach(i => { if (i.type === kind && i.category === old) i.category = next; });
    if (ui.filter.category === old) ui.filter.category = next;
    save();
    closeModal();
    render();
  },
  "meeting"(form) {
    const fd = new FormData(form);
    const title = String(fd.get("title")).trim();
    const date = String(fd.get("date"));
    const time = TIME_RE.test(String(fd.get("time"))) ? String(fd.get("time")) : "";
    const tz = validZone(String(fd.get("tz"))) ? String(fd.get("tz")) : "";
    const recurrence = normalizeRecurrence({ freq: String(fd.get("repeat")), interval: Number(fd.get("interval")), until: String(fd.get("until")) });
    const duration = normalizeDuration(fd.get("duration"));
    const status = ["scheduled", "active", "archived"].includes(String(fd.get("status")))
      ? String(fd.get("status")) : "scheduled";
    const lines = String(fd.get("topics")).split("\n").map(t => t.trim()).filter(Boolean);
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const editing = mtById(modalRoot.__editMeetingId || "");
    if (editing) {
      const used = new Set();
      const rescheduled = editing.date !== date || editing.time !== time;
      editing.title = title;
      editing.date = date;
      editing.time = time;
      editing.tz = time ? tz : "";
      editing.recurrence = recurrence;
      editing.duration = duration;
      editing.status = status;
      // Moving the clock restarts automatic handling for an archived meeting.
      if (rescheduled && editing.status === "archived" && !closedByTime(editing)) {
        editing.status = "scheduled";
      }
      editing.topics = lines.map(text => {
        const hit = editing.topics.find(t => !used.has(t.id)
          && t.text.toLowerCase() === text.toLowerCase());
        if (hit) { used.add(hit.id); return hit; }
        return normalizeTopic({ text });
      });
    } else {
      const fresh = normalizeMeeting({ id: uid(), title, date, time, tz: time ? tz : "", duration, recurrence, status, topics: lines, created: Date.now() });
      state.meetings.push(fresh);
      state.selectedMeeting = fresh.id;
      ui.view = "meetings";
    }
    save();
    closeModal();
    render();
  },
  "add-doc"(form) {
    const m = mtById(state.selectedMeeting);
    if (!m) return;
    const fd = new FormData(form);
    const doc = normalizeDoc({ title: String(fd.get("title") || ""), url: String(fd.get("url") || "") });
    if (!doc) { form.querySelector('[name="url"]').focus(); return; }
    m.docs.push(doc);
    ui.refocus = '[data-form="add-doc"] input[name="url"]';
    save();
    render();
  },
  "add-recording"(form) {
    const m = mtById(state.selectedMeeting);
    const input = form.querySelector('input[type="file"]');
    const file = input && input.files && input.files[0];
    if (!m || !file) { alert("Choose an audio or video file first."); return; }
    if (file.size > REC_MAX_BYTES) {
      alert(`That file is ${fmtSize(file.size)} — over the ${fmtSize(REC_MAX_BYTES)} limit for one recording.`);
      return;
    }
    const id = uid();
    SynapseMedia.requestPersistence();
    SynapseMedia.putBlob(id, file, file.type).then(() => {
      m.recordings.push({ id, name: file.name, mime: file.type, size: file.size,
        addedAt: Date.now(), meetingId: m.id });
      ui.rec[id] = { loaded: true, url: URL.createObjectURL(file), transcript: null, error: "" };
      save();
      render();
      // Large files wait for a manual Create transcript so we never POST gigabytes by surprise.
      if (transcribeReady() && file.size <= REC_AUTO_TRANSCRIBE) transcribeById(id);
    }).catch(err => {
      const name = (err && err.name) || "";
      const quota = name === "QuotaExceededError" || name === "NotAllowedError";
      alert(quota
        ? `This browser is out of storage for a ${fmtSize(file.size)} recording. Free up disk space (or this site's storage) and try again.`
        : `Could not store the ${fmtSize(file.size)} recording in this browser: ${err}`);
    });
  },
  "transcribe-settings"(form) {
    const fd = new FormData(form);
    const val = k => String(fd.get(k) || "").trim();
    const cfg = { language: "en" };
    cfg.baseUrl = val("baseUrl").replace(/\/+$/, "");
    cfg.apiKey = val("apiKey");
    cfg["asr" + "Model"] = val("asr" + "Model") || SynapseTranscribe.DEFAULT_CFG["asr" + "Model"];
    cfg["llm" + "Model"] = val("llm" + "Model") || SynapseTranscribe.DEFAULT_CFG["llm" + "Model"];
    saveTranscribeCfg(cfg);
    closeModal();
    render();
  },
  "add-topic"(form) {
    const m = mtById(state.selectedMeeting);
    const text = new FormData(form).get("text").toString().trim();
    if (m && text) {
      m.topics.push(normalizeTopic({ text }));
      ui.refocus = '[data-form="add-topic"] input[name="text"]';
      save();
      render();
    }
  },
  "add-point"(form) {
    const m = mtById(state.selectedMeeting);
    const t = m && m.topics.find(x => x.id === form.dataset.topic);
    const text = new FormData(form).get("text").toString().trim();
    if (t && text) {
      t.points.push(normalizePoint({ text }));
      ui.expandedTopics.add(t.id);
      ui.refocus = `[data-form="add-point"][data-topic="${t.id}"] input[name="text"]`;
      save();
      render();
    }
  },
  "playtest"(form) {
    const fd = new FormData(form);
    const name = String(fd.get("name")).trim();
    const date = String(fd.get("date"));
    const status = String(fd.get("status"));
    const time = TIME_RE.test(String(fd.get("time"))) ? String(fd.get("time")) : "";
    const tz = validZone(String(fd.get("tz"))) ? String(fd.get("tz")) : "";
    const recurrence = normalizeRecurrence({ freq: String(fd.get("repeat")), interval: Number(fd.get("interval")), until: String(fd.get("until")) });
    const duration = normalizeDuration(fd.get("duration"));
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const editing = byId(modalRoot.__editId || "");
    if (editing) {
      editing.name = name;
      editing.date = date;
      editing.status = status;
      editing.time = time;
      editing.tz = time ? tz : "";
      editing.recurrence = recurrence;
      editing.duration = duration;
    } else {
      const fresh = normalizePlaytest({ id: uid(), name, date, status, time, tz: time ? tz : "", duration, recurrence, created: Date.now() });
      state.playtests.push(fresh);
      state.selected = fresh.id;
      ui.view = "playtests";
    }
    save();
    closeModal();
    render();
  },
};

document.body.addEventListener("submit", e => {
  const form = e.target.closest("form");
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.form;
  if (!SynapseRemote.canEdit() && !SUBMIT_ALLOWED.has(kind)) { toastReadOnly(); return; }
  const fn = formHandlers[kind];
  if (fn) fn(form);
});

/* Keys: Escape closes overlays and cancels inline edits; Enter commits edits. */
document.body.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (!document.getElementById("lightbox").hidden) {
      document.getElementById("lightbox").hidden = true;
    } else if (!modalRoot.hidden) {
      closeModal();
    }
    const input = document.activeElement;
    if (input && input.matches("[data-edit-item], [data-edit-topic], [data-edit-point]")) {
      ui.editingItem = null;
      ui.editingTopic = null;
      ui.editingPoint = null;
      ui.cancelEdit = true;
      render();
    }
    return;
  }
  if (e.key === "Enter") {
    const input = document.activeElement;
    if (input && input.matches("[data-edit-item]")) commitItemEdit(input);
    if (input && input.matches("[data-edit-topic]")) commitTopicEdit(input);
    if (input && input.matches("[data-edit-point]")) commitPointEdit(input);
  }
});

document.body.addEventListener("blur", e => {
  if (!SynapseRemote.canEdit()) return;
  const input = e.target;
  if (input && input.matches && input.matches("[data-edit-item]")) commitItemEdit(input);
  if (input && input.matches && input.matches("[data-edit-topic]")) commitTopicEdit(input);
  if (input && input.matches && input.matches("[data-edit-point]")) commitPointEdit(input);
}, true);

function commitItemEdit(input) {
  if (ui.cancelEdit) { ui.cancelEdit = false; return; }
  const pt = selected();
  const item = pt && pt.checklist.find(i => i.id === input.dataset.editItem);
  if (!item) { ui.editingItem = null; return; }
  const text = input.value.trim();
  if (text && text !== item.text) { item.text = text; save(); }
  ui.editingItem = null;
  render();
}

function commitTopicEdit(input) {
  if (ui.cancelEdit) { ui.cancelEdit = false; return; }
  const m = mtById(state.selectedMeeting);
  const t = m && m.topics.find(x => x.id === input.dataset.editTopic);
  ui.editingTopic = null;
  if (!t) { render(); return; }
  const text = input.value.trim();
  if (text && text !== t.text) { t.text = text; save(); }
  render();
}

function commitPointEdit(input) {
  if (ui.cancelEdit) { ui.cancelEdit = false; return; }
  const m = mtById(state.selectedMeeting);
  const t = m && m.topics.find(x => x.id === input.dataset.topic);
  const p = t && t.points.find(x => x.id === input.dataset.editPoint);
  ui.editingPoint = null;
  if (!p) { render(); return; }
  const text = input.value.trim();
  if (text && text !== p.text) { p.text = text; save(); }
  render();
}

document.getElementById("lightbox").addEventListener("click", () => {
  document.getElementById("lightbox").hidden = true;
});

/* ---------- Auto-archive ---------- */

/* A playtest or meeting has "ended" when its last occurrence plus its
   duration has passed (day resolution when no time is set; an infinite
   series never ends). The sweep archives playtests one-way (manual status
   stays the escape hatch). Meetings follow the clock only while their
   status is the automatic "scheduled"; manual Active/Archived sticks, and
   the edit dialog reopens an archived meeting when its date or time moves. */

function autoArchive() {
  let changed = false;
  for (const pt of state.playtests) {
    if (pt.status !== "archived" && eventEnded(pt)) { pt.status = "archived"; changed = true; }
  }
  for (const m of state.meetings) {
    if (m.status !== "scheduled") continue;
    if (closedByTime(m)) { m.status = "archived"; changed = true; }
  }
  if (!changed) return false;
  save();
  render();
  return true;
}

/* ---------- Trash ----------
   Trash is permanent: entries keep the original record so Restore
   re-inserts it unchanged. TRASH_KINDS lives with the top constants (TDZ). */

function normalizeTrashEntry(t) {
  if (!t || !TRASH_KINDS[t.kind] || !t.record) return null;
  const rec = t.kind === "playtest" ? normalizePlaytest(t.record)
    : t.kind === "meeting" ? normalizeMeeting(t.record)
    : t.kind === "recording" ? normalizeRecording(t.record)
    : normalizeIssue(t.record);
  const deletedAt = Number.isFinite(t.deletedAt) ? t.deletedAt : Date.now();
  return { kind: t.kind, record: rec, deletedAt };
}

function moveToTrash(kind, record) {
  state.trash.push({ kind, record, deletedAt: Date.now() });
}

function trashDialogHTML() {
  if (!state.trash.length) {
    return `<h3>Trash</h3>
      <p class="dialog-hint">Trash is empty. Deleted playtests, meetings, reports, suggestions, and recordings rest here until restored — nothing on this board is ever permanently deleted.</p>
      <div class="dialog-actions"><button type="button" class="btn" data-action="close-modal">Close</button></div>`;
  }
  const rows = state.trash.map((t, i) => `
    <div class="trash-row">
      <div class="trash-info">
        <span class="trash-name">${esc(TRASH_KINDS[t.kind])}${t.kind === "issue" && t.record.type === "suggestion" ? " (suggestion)" : ""}: ${esc(t.record.name || t.record.title || "Untitled")}</span>
        <span class="trash-meta">Removed ${fmtDate(t.deletedAt)} · kept forever</span>
      </div>
      <div class="trash-btns">
        <button type="button" class="btn" data-action="restore-trash" data-i="${i}">Restore</button>
      </div>
    </div>`).join("");
  return `
    <h3>Trash (${state.trash.length})</h3>
    ${rows}
    <p class="dialog-hint">Items are kept in Trash forever. Restoring a recording needs its meeting present (restore the meeting first if both were deleted).</p>
    <div class="dialog-actions">
      <button type="button" class="btn" data-action="close-modal">Close</button>
    </div>`;
}

function openTrash() { openDialog(trashDialogHTML()); }

function restoreTrash(i) {
  const entry = state.trash[i];
  if (!entry) return;
  state.trash.splice(i, 1);
  if (entry.kind === "playtest") {
    state.playtests.push(normalizePlaytest(entry.record));
    state.selected = entry.record.id;
    // reports deleted with the playtest come back together with it
    state.trash
      .filter(t => t.kind === "issue" && t.record.sourceId === entry.record.id)
      .slice()
      .forEach(t => { state.issues.push(normalizeIssue(t.record)); state.trash.splice(state.trash.indexOf(t), 1); });
  } else if (entry.kind === "meeting") {
    state.meetings.push(normalizeMeeting(entry.record));
    state.selectedMeeting = entry.record.id;
  } else if (entry.kind === "recording") {
    const home = state.meetings.find(x => x.id === entry.record.meetingId);
    if (!home) {
      state.trash.splice(i, 0, entry);
      alert("The meeting this recording belonged to is not on the board. Restore the meeting first.");
      return;
    }
    home.recordings.push(normalizeRecording(entry.record));
  } else {
    state.issues.push(normalizeIssue(entry.record));
  }
  save();
  render();
  openTrash();
}

/* ---------- Boot ---------- */

if (state.playtests.length) state.selected = state.playtests[0].id;
if (state.meetings.length) {
  const byDate = state.meetings.slice().sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
  state.selectedMeeting = (byDate.find(m => m.date >= todayISO()) || byDate[0]).id;
}
autoArchive();
render();
pushToNotifier();   // refresh the desktop app as soon as a board tab opens
setInterval(autoArchive, 60000);
setInterval(() => { if (sync.state === "synced") render(); }, 30000);  // keep "saved N ago" fresh
startShared();