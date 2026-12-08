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
const DEFAULT_CATEGORIES = [
  { name: "Gameplay", color: "#98c379" },
  { name: "Crash / stability", color: "#e06c75" },
  { name: "Networking", color: "#61afef" },
  { name: "UI / HUD", color: "#c678dd" },
];
/* Palette for user-created labels. Severity colors are fixed in CSS and
   deliberately outside user control. */
const LABEL_COLORS = ["#98c379", "#e06c75", "#61afef", "#c678dd", "#e5c07b",
                      "#56b6c2", "#d19a66", "#ff79c6", "#8f9da8"];
const safeColor = (c, fallback) =>
  (LABEL_COLORS.includes(c) ? c : (LABEL_COLORS.includes(fallback) ? fallback : LABEL_COLORS[0]));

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
    type: String(iss.type) === "suggestion" ? "suggestion" : "bug",
    created: iss.created || Date.now(),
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

/* Categories are {name, color} records. Plain strings from older saves or
   hand-made imports are accepted and given palette colors. */
function normalizeCategories(raw) {
  const list = Array.isArray(raw) && raw.length ? raw : DEFAULT_CATEGORIES;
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
  return out.length ? out : DEFAULT_CATEGORIES.map(o => ({ ...o }));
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
const catColor = name => {
  const hit = state.categories.find(c => c.name === name);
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
  return `
  <div class="side-foot">
    <button id="export-btn" class="btn btn-ghost" type="button" data-action="export">Export JSON</button>
    <button id="import-btn" class="btn btn-ghost" type="button" data-action="import">Import JSON</button>
    <input id="import-file" type="file" accept="application/json,.json" hidden>
  </div>`;
}

function viewNavHTML() {
  const bugs = state.issues.filter(i => i.type === "bug").length;
  const sugs = state.issues.filter(i => i.type === "suggestion").length;
  return `
  <div class="viewnav">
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
      : issuesSidebarHTML(ui.view === "suggestions" ? "suggestion" : "bug")) +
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
    ...state.categories.map(c => {
      const inUse = state.issues.some(i => i.category === c.name);
      const tools = `
        <span class="filt-tools">
          <span class="icon-btn" data-action="rename-category" data-name="${esc(c.name)}" title="Rename label or change its color">✎</span>
          <span class="icon-btn" data-action="delete-category" data-name="${esc(c.name)}" title="${inUse ? `${noun} move to Uncategorized` : "Delete label"}">${inUse ? "!" : "✕"}</span>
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

function filteredIssues(kind) {
  const f = ui.filter;
  return state.issues
    .filter(i =>
      i.type === kind &&
      (f.status === "all" || i.status === f.status) &&
      (f.category === "all" || i.category === f.category) &&
      (f.source === "all" || i.sourceId === f.source))
    .sort((a, b) =>
      (a.status === b.status ? 0 : a.status === "open" ? -1 : 1) ||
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
        <span>${issues.length} ${isSug ? "suggestion" : "issue"}${issues.length === 1 ? "" : "s"} shown,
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
        `<div class="empty-state">${isSug
          ? "No suggestions yet.<br>Log ideas here as they come up."
          : "No issues match this view.<br>Report anything staff or testers run into."}</div>`}
    </div>`;
}

function issueCardHTML(issue) {
  const open = ui.openIssue === issue.id;
  const thumbs = issue.images.map(img =>
    `<img class="thumb" src="${img.dataUrl}" alt="${esc(img.name || "issue image")}"
          data-action="lightbox" data-src="${img.dataUrl}">`).join("");
  const catOpts = ["", ...state.categories.map(c => c.name)].map(c =>
    `<option value="${esc(c)}" ${issue.category === c ? "selected" : ""}>${esc(catName(c))}</option>`).join("");
  const srcOpts = [GENERAL, ...state.playtests.map(p => p.id)].map(id =>
    `<option value="${id}" ${issue.sourceId === id ? "selected" : ""}>${esc(sourceName(id))}</option>`).join("");

  return `
    <div class="issue-card ${issue.status}${open ? " open" : ""}">
      <button class="issue-head" type="button" data-action="expand-issue" data-id="${issue.id}">
        <span class="chip category"${issue.category ? ` style="border-color:${catColor(issue.category)}; color:${catColor(issue.category)}"` : ""}>${esc(catName(issue.category))}</span>
        <span class="issue-title">${esc(issue.title)}</span>
        <span class="chip source">${esc(sourceName(issue.sourceId))}</span>
        <span class="issue-meta">${fmtDate(issue.created, { month: "short", day: "numeric" })}${issue.images.length ? ` · ${issue.images.length} img` : ""}${issue.consoleLog ? " · console" : ""}</span>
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

function renameCategoryModal(old) {
  const cat = state.categories.find(c => c.name === old);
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
      <p class="dialog-hint">Issues and suggestions filed under this label move to the new name.</p>
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">Save</button>
      </div>
    </form>`);
  modalRoot.__renameOld = old;
  const input = document.getElementById("cat-rename");
  input.focus();
  input.select();
}

function issueModal(defaultSource, editIssue) {
  const editing = !!editIssue;
  const curSource = editing ? editIssue.sourceId : defaultSource;
  const curCat = editing ? editIssue.category : "";
  const curType = editing ? editIssue.type
    : (ui.view === "suggestions" ? "suggestion" : "bug");
  const srcOpts = [GENERAL, ...state.playtests.map(p => p.id)].map(id =>
    `<option value="${id}" ${id === curSource ? "selected" : ""}>${esc(sourceName(id))}</option>`).join("");
  const catOpts = ["", ...state.categories.map(c => c.name)].map(c =>
    `<option value="${esc(c)}" ${c === curCat ? "selected" : ""}>${esc(catName(c))}</option>`).join("");

  openDialog(`
    <h3>${editing ? "Edit entry" : (curType === "suggestion" ? "New suggestion" : "Report issue")}</h3>
    <form data-form="issue">
      <div class="field">
        <label for="is-title">${curType === "suggestion" ? "Your idea" : "What happened"}</label>
        <input id="is-title" name="title" maxlength="160" required
               placeholder="${curType === "suggestion" ? "e.g. Add a map vote at round end" : "e.g. Falling through terrain near tower"}"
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
      <div class="field-row">
        <div class="field">
          <label for="is-source">Source</label>
          <select id="is-source" name="sourceId">${srcOpts}</select>
        </div>
        <div class="field">
          <label for="is-type">Type</label>
          <select id="is-type" name="type">
            <option value="bug" ${curType === "bug" ? "selected" : ""}>Issue</option>
            <option value="suggestion" ${curType === "suggestion" ? "selected" : ""}>Suggestion</option>
          </select>
        </div>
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
      type: String(fd.get("type")) === "suggestion" ? "suggestion" : "bug",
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
  } else if (action === "rename-category") {
    e.stopPropagation();
    renameCategoryModal(el.dataset.name);
  } else if (action === "pick-rename-color") {
    e.stopPropagation();
    document.getElementById("rename-color").value = el.dataset.color;
    el.closest(".swatch-row").querySelectorAll(".swatch")
      .forEach(s => s.classList.toggle("on", s === el));
  } else if (action === "pick-newcat-color") {
    e.stopPropagation();
    const pendingName = document.querySelector(".add-cat input");
    if (pendingName) ui.newCatName = pendingName.value;
    ui.newCatColor = el.dataset.color;
    render();
  } else if (action === "delete-category") {
    e.stopPropagation();
    const name = el.dataset.name;
    const inUse = state.issues.filter(i => i.category === name).length;
    if (inUse && !confirm(`"${name}" is used by ${inUse} entry(ies). They will become Uncategorized.`)) return;
    state.categories = state.categories.filter(c => c.name !== name);
    state.issues.forEach(i => { if (i.category === name) i.category = ""; });
    if (ui.filter.category === name) ui.filter.category = "all";
    save();
    render();
  } else if (action === "new-issue") {
    if (ui.view === "playtests") ui.view = "issues";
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

function doExport() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `synapse-board-${todayISO()}.json`;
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
  } else if (form.dataset.form === "add-category") {
    const name = new FormData(form).get("name").toString().trim();
    if (!name) return;
    if (state.categories.some(c => c.name.toLowerCase() === name.toLowerCase())) { alert("Label exists."); return; }
    state.categories.push({
      name,
      color: safeColor(ui.newCatColor, LABEL_COLORS[state.categories.length % LABEL_COLORS.length]),
    });
    ui.newCatName = "";
    ui.filter.category = name;
    save();
    render();
  } else if (form.dataset.form === "rename-category") {
    const old = modalRoot.__renameOld || "";
    const fd = new FormData(form);
    const next = String(fd.get("name")).trim();
    const color = safeColor(String(fd.get("color")), "");
    if (!next) return;
    const cat = state.categories.find(c => c.name === old);
    if (!cat) { closeModal(); return; }
    if (next !== old && state.categories.some(c => c.name.toLowerCase() === next.toLowerCase())) { alert("Label exists."); return; }
    cat.name = next;
    cat.color = color;
    state.issues.forEach(i => { if (i.category === old) i.category = next; });
    if (ui.filter.category === old) ui.filter.category = next;
    save();
    closeModal();
    render();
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
