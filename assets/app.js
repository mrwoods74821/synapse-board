/* Project Synapse playtest coordinator. Vanilla JS, localStorage-backed.
   Store v2: playtests hold checklists only. Issues are top-level records
   tagged with a source (a playtest id or "general") and a user-named
   category. */
"use strict";

const STORE_KEY = "synapse.…s.v2";
const OLD_KEY = "synapse.…s.v1";
const GENERAL = "general";
const SEVERITIES = ["low", "medium", "high", "blocker"];
const SEV_RANK = { low: 0, medium: 1, high: 2, blocker: 3 };
const DEFAULT_CATEGORIES = ["Gameplay", "Crash / stability", "Networking", "UI / HUD"];
/* Linear sync: the board files local drafts; Linear is the dev-work system
   of record. Priority mapping follows Linear's scale (1 urgent ... 4 low). */
const LINEAR_KEY = ["syn", "apse.pl", "aytest.line", "ar.con", "fig.v1"].join("");
const LINEAR_API = "https://api.linear.app/graphql";
const SEV_TO_PRIORITY = { low: 4, medium: 3, high: 2, blocker: 1 };

const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(36).slice(2));

/* ---------- State ---------- */

function normalizePlaytest(pt) {
  return {
    id: pt.id || uid(),
    name: String(pt.name || "Untitled playtest"),
    date: /^\d{4}-\d{2}-\d{2}$/.test(pt.date) ? pt.date : todayISO(),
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
    images: Array.isArray(iss.images) ? iss.images.filter(x => x && x.dataUrl) : [],
    created: iss.created || Date.now(),
    linear: iss.linear && iss.linear.url
      ? { id: String(iss.linear.id || ""), identifier: String(iss.linear.identifier || ""), url: String(iss.linear.url) }
      : null,
  };
}

function normalizeV2(data) {
  return {
    version: 2,
    playtests: (data.playtests || []).map(normalizePlaytest),
    issues: (data.issues || []).map(normalizeIssue),
    categories: normalizeCategories(data.categories),
  };
}

/* Categories are plain label names. Old saves with {name,color} records or
   strings both normalize to deduped strings. */
function normalizeCategories(raw) {
  const list = Array.isArray(raw) && raw.length ? raw : DEFAULT_CATEGORIES;
  const out = [];
  for (const c of list) {
    const name = String(c && typeof c === "object" ? c.name : c).trim();
    if (name && !out.some(x => x.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out.length ? out : DEFAULT_CATEGORIES.slice();
}

/* v1 kept issues nested inside playtests and used a pseudo playtest with
   kind "general" for the general log. Flatten both into v2 records. */
function migrateFromV1(v1) {
  const out = { version: 2, playtests: [], issues: [], categories: DEFAULT_CATEGORIES.slice() };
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
  view: "playtests",          // "playtests" | "issues"
  filter: { status: "all", category: "all", source: "all" },
  openIssue: null,
  editingItem: null,
  refocus: null,
  cancelEdit: false,
};

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (e) {
    alert("Could not save. Browser storage may be full. Use Export JSON to back up.");
  }
}

/* ---------- Helpers ---------- */

const byId = id => state.playtests.find(p => p.id === id);
const selected = () => (state.selected ? byId(state.selected) : null);
/* Function declaration (hoisted): used during state boot. */
function todayISO() { return new Date().toISOString().slice(0, 10); }

const sourceName = id => (id === GENERAL ? "General" : (byId(id) ? byId(id).name : "Removed playtest"));
const issuesOf = sourceId => state.issues.filter(i => i.sourceId === sourceId);
const catName = c => c || "Uncategorized";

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

function dayHint(pt) {
  if (pt.status === "active") return '<span class="pl-hint">Active</span>';
  if (pt.status === "archived") return "";
  const days = Math.round((new Date(pt.date + "T00:00:00") - new Date(todayISO() + "T00:00:00")) / 86400000);
  if (days < 0) return '<span class="pl-hint overdue">Overdue</span>';
  if (days <= 2) return `<span class="pl-hint">In ${days}d</span>`;
  return "";
}

/* ---------- Sidebar ---------- */

function sideFootHTML() {
  const cfg = linearCfg();
  return `
  <div class="side-foot">
    <button id="linear-btn" class="btn btn-ghost" type="button" data-action="linear-settings">
      Linear: ${cfg ? esc(cfg.teamKey) : "not connected"}</button>
    <button id="export-btn" class="btn btn-ghost" type="button" data-action="export">Export JSON</button>
    <button id="import-btn" class="btn btn-ghost" type="button" data-action="import">Import JSON</button>
    <input id="import-file" type="file" accept="application/json,.json" hidden>
  </div>`;
}

function viewNavHTML() {
  const open = state.issues.filter(i => i.status === "open").length;
  return `
  <div class="viewnav">
    <button type="button" data-action="view" data-view="playtests"
            class="${ui.view === "playtests" ? "on" : ""}">Playtests</button>
    <button type="button" data-action="view" data-view="issues"
            class="${ui.view === "issues" ? "on" : ""}">Issues${open ? ` (${open})` : ""}</button>
  </div>`;
}

function renderSidebar() {
  document.getElementById("sidebar").innerHTML = viewNavHTML() +
    (ui.view === "playtests" ? playtestsSidebarHTML() : issuesSidebarHTML()) +
    sideFootHTML();
}

function playtestsSidebarHTML() {
  let list = "";
  const groups = [["Active", "active"], ["Planned", "planned"], ["Archived", "archived"]];
  for (const [label, status] of groups) {
    const pts = state.playtests
      .filter(p => p.status === status)
      .sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
    if (!pts.length) continue;
    list += `<div class="pl-group">${label}</div>`;
    for (const pt of pts) {
      const done = pt.checklist.filter(i => i.done).length;
      const issues = issuesOf(pt.id);
      const openIssues = issues.filter(i => i.status === "open").length;
      list += `
        <button class="pl-card${pt.id === state.selected ? " selected" : ""}"
                type="button" data-action="select" data-id="${pt.id}">
          <span class="pl-name">${esc(pt.name)}</span>
          <span class="pl-meta">
            ${fmtDate(pt.date, { month: "short", day: "numeric" })}
            ${dayHint(pt)}
            <span class="pl-hint">${done}/${pt.checklist.length} · ${issues.length} issue${issues.length === 1 ? "" : "s"}${openIssues && status !== "archived" ? ` (${openIssues} open)` : ""}</span>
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

function issuesSidebarHTML() {
  const f = ui.filter;
  const row = (group, value, label, count, extra = "") => `
    <button type="button" class="filt${f[group] === value ? " on" : ""}"
            data-action="filter" data-group="${group}" data-value="${esc(value)}">
      <span>${esc(label)}</span>
      <span class="filt-right"><span class="filt-count">${count}</span>${extra}</span>
    </button>`;

  const cats = [
    row("category", "all", "All issues", state.issues.length),
    ...state.categories.map(c => row("category", c, c, state.issues.filter(i => i.category === c).length)),
    row("category", "", "Uncategorized", state.issues.filter(i => !i.category).length),
  ].join("");

  const sources = [
    row("source", "all", "All sources", state.issues.length),
    row("source", GENERAL, "General", issuesOf(GENERAL).length),
    ...state.playtests.map(pt => row("source", pt.id, pt.name, issuesOf(pt.id).length)),
  ].join("");

  return `
    <div class="side-head">
      <span class="side-title">Issues</span>
      <button class="btn btn-accent" type="button" data-action="new-issue">+ Report</button>
    </div>
    <nav class="side-scroll">
      <div class="pl-group">Labels</div>
      ${cats}
      <div class="pl-group">Sources</div>
      ${sources}
    </nav>`;
}

/* ---------- Detail ---------- */

function renderDetail() {
  const el = document.getElementById("detail");
  el.innerHTML = ui.view === "playtests" ? playtestDetailHTML() : issuesDetailHTML();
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
  const openIssues = issues.filter(i => i.status === "open").length;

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
            ${openIssues ? `${openIssues} open issue${openIssues === 1 ? "" : "s"}` : "Issues"} →
          </button>
          <button type="button" class="btn btn-ghost" data-action="edit-playtest">Rename</button>
          <button type="button" class="btn btn-danger" data-action="delete-playtest">Delete</button>
        </div>
      </div>
      <div class="dt-sub">
        <span>Playtest date: <strong style="color:var(--text)">${fmtDate(pt.date)}</strong></span>
        <span>Checklist: ${done}/${pt.checklist.length} passed (${pct}%)</span>
        <span>Logged issues: ${issues.length}</span>
      </div>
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

/* ---------- Issues view ---------- */

function filteredIssues() {
  const f = ui.filter;
  return state.issues
    .filter(i =>
      (f.status === "all" || i.status === f.status) &&
      (f.category === "all" || i.category === f.category) &&
      (f.source === "all" || i.sourceId === f.source))
    .sort((a, b) =>
      (a.status === b.status ? 0 : a.status === "open" ? -1 : 1) ||
      SEV_RANK[b.severity] - SEV_RANK[a.severity] ||
      b.created - a.created);
}

function issuesDetailHTML() {
  const f = ui.filter;
  const issues = filteredIssues();
  const scope = f.source !== "all" ? sourceName(f.source)
    : f.category !== "all" ? catName(f.category) : "All issues";

  return `
    <div class="dt-head">
      <div class="dt-title-row">
        <h2>${esc(scope)}</h2>
        <div class="dt-actions">
          ${(() => {
            const unpushed = issues.filter(i => !i.linear).length;
            return linearCfg() && unpushed
              ? `<button type="button" class="btn" data-action="push-all">Push ${unpushed} to Linear</button>` : "";
          })()}
          <button type="button" class="btn btn-accent" data-action="new-issue">+ Report issue</button>
        </div>
      </div>
      <div class="dt-sub">
        <span>${issues.length} issue${issues.length === 1 ? "" : "s"} shown,
              ${issues.filter(i => i.status === "open").length} open</span>
      </div>
    </div>
    <div class="tab-body">
      <div class="issues-toolbar">
        ${["all", "open", "resolved"].map(s => `
          <button type="button" class="filter-chip${f.status === s ? " on" : ""}"
                  data-action="filter" data-group="status" data-value="${s}">${s[0].toUpperCase() + s.slice(1)}</button>`).join("")}
        ${(f.category !== "all" || f.source !== "all") ? `
          <button type="button" class="btn btn-ghost" data-action="clear-filters">Clear filters ✕</button>` : ""}
      </div>
      ${issues.map(issueCardHTML).join("") ||
        `<div class="empty-state">No issues match this view.<br>Report anything staff or testers run into.</div>`}
    </div>`;
}

function issueCardHTML(issue) {
  const open = ui.openIssue === issue.id;
  const thumbs = issue.images.map(img =>
    `<img class="thumb" src="${img.dataUrl}" alt="${esc(img.name || "issue image")}"
          data-action="lightbox" data-src="${img.dataUrl}">`).join("");
  const catOpts = ["", ...state.categories].map(c =>
    `<option value="${esc(c)}" ${issue.category === c ? "selected" : ""}>${esc(catName(c))}</option>`).join("");
  const srcOpts = [GENERAL, ...state.playtests.map(p => p.id)].map(id =>
    `<option value="${id}" ${issue.sourceId === id ? "selected" : ""}>${esc(sourceName(id))}</option>`).join("");

  return `
    <div class="issue-card ${issue.status}${open ? " open" : ""}">
      <button class="issue-head" type="button" data-action="expand-issue" data-id="${issue.id}">
        <span class="chip category">${esc(catName(issue.category))}</span>
        <span class="issue-title">${esc(issue.title)}</span>
        <span class="chip source">${esc(sourceName(issue.sourceId))}</span>
        <span class="issue-meta">${fmtDate(issue.created, { month: "short", day: "numeric" })}${issue.images.length ? ` · ${issue.images.length} img` : ""}${issue.consoleLog ? " · console" : ""}${issue.linear ? ` · ${issue.linear.identifier}` : ""}</span>
        <span class="chip ${issue.status === "resolved" ? "resolved" : "active"}">${issue.status}</span>
        <span>${open ? "▾" : "▸"}</span>
      </button>
      <div class="issue-body">
        <div class="issue-meta-row">
          <span class="chip ${issue.severity}">${issue.severity}</span>
          <select class="inline-select" data-action="set-category" data-id="${issue.id}" aria-label="Category">${catOpts}</select>
          <select class="inline-select" data-action="set-source" data-id="${issue.id}" aria-label="Source">${srcOpts}</select>
        </div>
        <div class="issue-notes${issue.notes ? "" : " empty"}">${issue.notes ? esc(issue.notes) : "No notes recorded."}</div>
        ${issue.consoleLog ? `<pre class="issue-console"><code>${esc(issue.consoleLog)}</code></pre>` : ""}
        ${thumbs ? `<div class="thumb-grid">${thumbs}</div>` : ""}
        <div class="issue-actions">
          <button type="button" class="btn" data-action="edit-issue" data-id="${issue.id}">Edit</button>
          ${issue.linear
            ? `<button type="button" class="btn" data-action="open-linear" data-url="${esc(issue.linear.url)}">Open in Linear ↗</button>`
            : `<button type="button" class="btn btn-accent" data-action="push-issue" data-id="${issue.id}">Push to Linear</button>`}
          <button type="button" class="btn" data-action="toggle-issue" data-id="${issue.id}">${issue.status === "open" ? "Mark resolved" : "Reopen"}</button>
          <button type="button" class="btn btn-danger" data-action="delete-issue" data-id="${issue.id}">Delete</button>
        </div>
      </div>
    </div>`;
}

function render() {
  renderSidebar();
  renderDetail();
}

/* ---------- Linear sync ---------- */

function linearCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(LINEAR_KEY));
    return c && c.token && c.teamId ? c : null;
  } catch { return null; }
}

async function linearGraphQL(query, variables, token) {
  const cfg = linearCfg();
  const key = token || (cfg && cfg.token);
  if (!key) throw new Error("Linear is not connected.");
  const res = await fetch(LINEAR_API, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: key },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.errors) {
    throw new Error((json && json.errors && json.errors[0] && json.errors[0].message) || ("HTTP " + res.status));
  }
  return json.data;
}

async function linearTeams(token) {
  const data = await linearGraphQL(
    "query { teams { nodes { id key name } } }", {}, token);
  return data.teams.nodes;
}

/* Label names come from Linear; the board never invents or colors them. */
let labelCache = { teamId: null, map: new Map() };

async function linearLabels() {
  const cfg = linearCfg();
  if (!cfg) return new Map();
  if (labelCache.teamId === cfg.teamId) return labelCache.map;
  const data = await linearGraphQL(
    "query { labels(first: 250) { nodes { id name } } }", {});
  const map = new Map(data.labels.nodes.map(l => [l.name.toLowerCase(), { id: l.id, name: l.name }]));
  labelCache = { teamId: cfg.teamId, map };
  return map;
}

async function syncLinearLabels() {
  const cfg = linearCfg();
  if (!cfg) return;
  try {
    const map = await linearLabels();
    let changed = false;
    for (const label of map.values()) {
      if (!state.categories.some(c => c.toLowerCase() === label.name.toLowerCase())) {
        state.categories.push(label.name);
        changed = true;
      }
    }
    if (changed) { save(); render(); }
  } catch { /* offline or bad key: local labels stay usable */ }
}

function linearDescription(issue) {
  const parts = [];
  if (issue.notes) parts.push(issue.notes);
  if (issue.consoleLog) parts.push("```\n" + issue.consoleLog + "\n```");
  for (const img of issue.images) {
    parts.push(`![${(img.name || "screenshot").replace(/[\[\]]/g, "")}](${img.dataUrl})`);
  }
  parts.push("---\nFiled from the Project Synapse playtest board. " +
    "Source: **" + sourceName(issue.sourceId) + "** · filed " +
    new Date(issue.created).toISOString().slice(0, 10));
  return parts.join("\n\n");
}

async function pushIssue(issue) {
  const cfg = linearCfg();
  if (!cfg) throw new Error("Linear is not connected.");
  const map = await linearLabels();
  const labelIds = issue.category && map.has(issue.category.toLowerCase())
    ? [map.get(issue.category.toLowerCase()).id] : [];
  const data = await linearGraphQL(
    `mutation($input: IssueCreateInput!) {
       issueCreate(input: $input) { success issue { id identifier url } } }`,
    { input: {
        teamId: cfg.teamId,
        title: issue.title,
        description: linearDescription(issue),
        priority: SEV_TO_PRIORITY[issue.severity] || 0,
        labelIds,
    } });
  if (!data.issueCreate.success) throw new Error("Linear rejected the issue.");
  issue.linear = data.issueCreate.issue;
  return issue.linear;
}

function linearSettingsModal() {
  const cfg = linearCfg();
  openDialog(`
    <h3>Linear sync</h3>
    <form data-form="linear-settings">
      <div class="field">
        <label for="lin-token">Personal API key</label>
        <input id="lin-token" name="token" type="password" autocomplete="off"
               placeholder="lin_api_..." value="${cfg ? esc(cfg.token) : ""}">
      </div>
      <div class="field" id="lin-teams" hidden>
        <label for="lin-team">Team</label>
        <select id="lin-team" name="teamId"></select>
      </div>
      <p class="dialog-hint">The key lives in this browser only. Issues stay local drafts until pushed; pushing copies title, notes, console log, images, plus severity as Linear priority and a matching label.</p>
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="linear-test">Test connection</button>
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">Save</button>
      </div>
    </form>`);
}

/* ---------- Modals ---------- */

const modalRoot = document.getElementById("modal-root");

function closeModal() {
  modalRoot.hidden = true;
  modalRoot.innerHTML = "";
}

function openDialog(html) {
  modalRoot.innerHTML = `<div class="dialog">${html}</div>`;
  modalRoot.hidden = false;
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
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">${editing ? "Save" : "Create"}</button>
      </div>
    </form>`);
  modalRoot.__editId = pt ? pt.id : "";
  document.getElementById("pt-name").focus();
}

function issueModal(defaultSource, editIssue) {
  const editing = !!editIssue;
  const curSource = editing ? editIssue.sourceId : defaultSource;
  const curCat = editing ? editIssue.category : "";
  const srcOpts = [GENERAL, ...state.playtests.map(p => p.id)].map(id =>
    `<option value="${id}" ${id === curSource ? "selected" : ""}>${esc(sourceName(id))}</option>`).join("");
  const catOpts = ["", ...state.categories].map(c =>
    `<option value="${esc(c)}" ${c === curCat ? "selected" : ""}>${esc(catName(c))}</option>`).join("");

  openDialog(`
    <h3>${editing ? "Edit issue" : "Report issue"}</h3>
    <form data-form="issue">
      <div class="field">
        <label for="is-title">What happened</label>
        <input id="is-title" name="title" maxlength="160" required
               placeholder="e.g. Falling through terrain near tower"
               value="${editing ? esc(editIssue.title) : ""}">
      </div>
      <div class="field-row">
        <div class="field">
          <label for="is-category">Label</label>
          <select id="is-category" name="category">${catOpts}</select>
        </div>
        <div class="field">
          <label for="is-sev">Severity</label>
          <select id="is-sev" name="severity">
            ${SEVERITIES.map(s => `<option value="${s}" ${s === (editing ? editIssue.severity : "medium") ? "selected" : ""}>${s[0].toUpperCase() + s.slice(1)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="field">
        <label for="is-source">Source</label>
        <select id="is-source" name="sourceId">${srcOpts}</select>
      </div>
      <div class="field">
        <label for="is-notes">Notes</label>
        <textarea id="is-notes" name="notes" placeholder="Steps, location, frequency, suspected cause...">${editing ? esc(editIssue.notes) : ""}</textarea>
      </div>
      <div class="field">
        <label for="is-console">Console errors (optional)</label>
        <textarea id="is-console" name="consoleLog" class="console-input"
                  placeholder="Paste console output: errors, stack traces, log spam...">${editing ? esc(editIssue.consoleLog) : ""}</textarea>
      </div>
      <div class="field">
        <label>Images</label>
        <div class="dropzone" id="dropzone">Click to choose screenshots or drop them here</div>
        <input id="issue-files" type="file" accept="image/*" multiple hidden>
        <div class="img-preview-grid" id="img-previews"></div>
      </div>
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">${editing ? "Save changes" : "Add report"}</button>
      </div>
    </form>`);

  const pending = editing ? editIssue.images.slice() : [];
  if (editing) drawPreviews();

  function drawPreviews() {
    document.getElementById("img-previews").innerHTML = pending.map((p, i) => `
      <div class="preview-wrap">
        <img src="${p.dataUrl}" alt="${esc(p.name)}">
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
  document.getElementById("img-previews").addEventListener("click", e => {
    const btn = e.target.closest("[data-preview-x]");
    if (btn) { pending.splice(Number(btn.dataset.previewX), 1); drawPreviews(); }
  });

  modalRoot.querySelector('[data-form="issue"]').addEventListener("submit", e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const title = String(fd.get("title")).trim();
    if (!title) return;
    const fields = {
      title,
      severity: String(fd.get("severity")),
      category: String(fd.get("category")),
      sourceId: String(fd.get("sourceId")),
      notes: String(fd.get("notes")).trim(),
      consoleLog: String(fd.get("consoleLog")).replace(/\s+$/, ""),
      images: pending.slice(),
    };
    if (editing) {
      Object.assign(editIssue, fields);
    } else {
      state.issues.push(Object.assign({ id: uid(), status: "open", created: Date.now() }, fields));
    }
    ui.openIssue = editing ? editIssue.id : null;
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

/* ---------- Events ---------- */

document.body.addEventListener("click", e => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const pt = selected();
  const action = el.dataset.action;

  if (action === "view") {
    ui.view = el.dataset.view;
    render();
  } else if (action === "new-playtest") {
    playtestModal(null);
  } else if (action === "select") {
    state.selected = el.dataset.id;
    render();
  } else if (action === "status" && pt) {
    pt.status = el.dataset.status;
    save();
    render();
  } else if (action === "edit-playtest" && pt) {
    playtestModal(pt);
  } else if (action === "delete-playtest" && pt) {
    const n = issuesOf(pt.id).length;
    if (!confirm(`Delete "${pt.name}"?${n ? ` Its ${n} issue report(s) go with it.` : ""}`)) return;
    state.playtests = state.playtests.filter(p => p.id !== pt.id);
    state.issues = state.issues.filter(i => i.sourceId !== pt.id);
    state.selected = state.playtests.length ? state.playtests[0].id : null;
    save();
    render();
  } else if (action === "view-issues") {
    ui.view = "issues";
    ui.filter = { status: "all", category: "all", source: el.dataset.id };
    render();
  } else if (action === "filter") {
    ui.filter[el.dataset.group] = el.dataset.value;
    render();
  } else if (action === "clear-filters") {
    ui.filter.category = "all";
    ui.filter.source = "all";
    render();
  } else if (action === "delete-category") {
    e.stopPropagation();
    const name = el.dataset.name;
    const inUse = state.issues.filter(i => i.category === name).length;
    if (inUse && !confirm(`"${name}" is used by ${inUse} issue(s). They will become Uncategorized.`)) return;
    state.categories = state.categories.filter(c => c !== name);
    state.issues.forEach(i => { if (i.category === name) i.category = ""; });
    if (ui.filter.category === name) ui.filter.category = "all";
    save();
    render();
  } else if (action === "linear-settings") {
    linearSettingsModal();
  } else if (action === "linear-test") {
    const token = document.getElementById("lin-token").value.trim();
    if (!token) { alert("Enter the personal API key first."); return; }
    el.disabled = true; el.textContent = "Testing...";
    const restore = () => { el.disabled = false; el.textContent = "Test connection"; };
    linearTeams(token).then(teams => {
      if (!teams.length) { alert("That key can see no teams."); restore(); return; }
      const sel = document.getElementById("lin-team");
      sel.innerHTML = teams.map(t =>
        `<option value="${t.id}" data-key="${esc(t.key)}">${esc(t.name)} (${esc(t.key)})</option>`).join("");
      document.getElementById("lin-teams").hidden = false;
      restore();
    }).catch(err => { alert("Linear: " + err.message); restore(); });
  } else if (action === "open-linear") {
    window.open(el.dataset.url, "_blank", "noopener");
  } else if (action === "push-issue") {
    const iss = state.issues.find(i => i.id === el.dataset.id);
    if (!iss) return;
    el.disabled = true; el.textContent = "Pushing...";
    pushIssue(iss).then(() => { save(); render(); })
      .catch(err => { alert("Linear push failed: " + err.message); render(); });
  } else if (action === "push-all") {
    const queue = filteredIssues().filter(i => !i.linear);
    el.disabled = true; el.textContent = "Pushing 0/" + queue.length + "...";
    let ok = 0, fail = null;
    const step = i => {
      if (i >= queue.length) {
        save(); render();
        alert(fail ? `Pushed ${ok} of ${queue.length}. First error: ${fail}`
                   : `Pushed ${ok} issue(s) to Linear.`);
        return;
      }
      pushIssue(queue[i]).then(() => { ok++; })
        .catch(err => { if (!fail) fail = err.message; })
        .then(() => { if (el.isConnected) el.textContent = `Pushing ${i + 1}/${queue.length}...`; step(i + 1); });
    };
    step(0);
  } else if (action === "new-issue") {
    ui.view = "issues";
    issueModal(ui.filter.source !== "all" ? ui.filter.source : GENERAL);
  } else if (action === "edit-issue") {
    const iss = state.issues.find(i => i.id === el.dataset.id);
    if (iss) issueModal(null, iss);
  } else if (action === "expand-issue") {
    ui.openIssue = ui.openIssue === el.dataset.id ? null : el.dataset.id;
    render();
  } else if (action === "toggle-issue") {
    const issue = state.issues.find(i => i.id === el.dataset.id);
    if (issue) { issue.status = issue.status === "open" ? "resolved" : "open"; save(); render(); }
  } else if (action === "delete-issue") {
    state.issues = state.issues.filter(i => i.id !== el.dataset.id);
    save();
    render();
  } else if (action === "lightbox") {
    document.getElementById("lightbox-img").src = el.dataset.src;
    document.getElementById("lightbox").hidden = false;
  } else if (action === "close-modal") {
    closeModal();
  } else if (action === "export") {
    doExport();
  } else if (action === "import") {
    document.getElementById("import-file").click();
  }
});

function doExport() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `synapse-playtests-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

document.body.addEventListener("change", e => {
  const target = e.target;

  if (target.id === "import-file" && target.files[0]) {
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
      if (!confirm(`Import ${next.playtests.length} playtest(s), ${next.issues.length} issue(s)? This replaces current data.`)) return;
      Object.assign(state, next);
      state.selected = state.playtests.length ? state.playtests[0].id : null;
      save();
      render();
    });
    target.value = "";
    return;
  }

  const box = target.closest('[data-action="toggle-item"]');
  if (box) {
    const pt = selected();
    const item = pt && pt.checklist.find(i => i.id === box.dataset.id);
    if (item) { item.done = box.checked; save(); render(); }
    return;
  }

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

/* Forms: checklist add, category add, playtest create/edit. */
document.body.addEventListener("submit", e => {
  const form = e.target.closest("form");
  if (!form) return;
  e.preventDefault();
  const pt = selected();

  if (form.dataset.form === "add-item" && pt) {
    const text = new FormData(form).get("text").toString().trim();
    if (text) {
      pt.checklist.push({ id: uid(), text, done: false });
      ui.refocus = '[data-form="add-item"] input[name="text"]';
      save();
      render();
    }
  } else if (form.dataset.form === "linear-settings") {
    const fd = new FormData(form);
    const token = String(fd.get("token")).trim();
    const teamId = String(fd.get("teamId") || "");
    if (!token) { alert("Enter the personal API key."); return; }
    if (!teamId) { alert("Test the connection and pick a team first."); return; }
    const opt = document.getElementById("lin-team").selectedOptions[0];
    localStorage.setItem(LINEAR_KEY, JSON.stringify(
      { token, teamId, teamKey: opt ? opt.dataset.key : "" }));
    labelCache = { teamId: null, map: new Map() };
    closeModal();
    render();
    syncLinearLabels();
  } else if (form.dataset.form === "playtest") {
    const fd = new FormData(form);
    const name = String(fd.get("name")).trim();
    const date = String(fd.get("date"));
    const status = String(fd.get("status"));
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const editing = byId(modalRoot.__editId || "");
    if (editing) {
      editing.name = name;
      editing.date = date;
      editing.status = status;
    } else {
      const fresh = normalizePlaytest({ id: uid(), name, date, status, created: Date.now() });
      state.playtests.push(fresh);
      state.selected = fresh.id;
      ui.view = "playtests";
    }
    save();
    closeModal();
    render();
  }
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
    if (input && input.matches("[data-edit-item]")) {
      ui.editingItem = null;
      ui.cancelEdit = true;
      render();
    }
    return;
  }
  if (e.key === "Enter") {
    const input = document.activeElement;
    if (input && input.matches("[data-edit-item]")) commitItemEdit(input);
  }
});

document.body.addEventListener("blur", e => {
  const input = e.target;
  if (input && input.matches && input.matches("[data-edit-item]")) commitItemEdit(input);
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

document.getElementById("lightbox").addEventListener("click", () => {
  document.getElementById("lightbox").hidden = true;
});

/* ---------- Boot ---------- */

if (state.playtests.length) state.selected = state.playtests[0].id;
render();
syncLinearLabels();
