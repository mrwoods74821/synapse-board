/* Project Synapse playtest coordinator. Vanilla JS, localStorage-backed. */
"use strict";

const STORE_KEY = "synapse.…s.v1";
const GENERAL_ID = "general";
const SEVERITIES = ["low", "medium", "high", "blocker"];
const SEV_RANK = { low: 0, medium: 1, high: 2, blocker: 3 };

const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(36).slice(2));

/* ---------- State ---------- */

const state = { playtests: load(), selected: null };
const ui = {
  tab: "checklist",
  issueFilter: "all",
  openIssue: null,
  editingItem: null,
  refocus: null,
};

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(STORE_KEY));
    if (data && Array.isArray(data.playtests)) {
      return ensureGeneral(data.playtests.map(normalizePlaytest));
    }
  } catch (e) { /* corrupted store starts fresh */ }
  return ensureGeneral([]);
}

/* The general bucket is always present so staff can log issues
   outside playtest sessions. */
function ensureGeneral(list) {
  if (!list.some(p => p.kind === "general")) {
    list.unshift(normalizePlaytest({
      id: GENERAL_ID, kind: "general", name: "General issues",
      status: "active", created: 0,
    }));
  }
  return list;
}

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ playtests: state.playtests }));
  } catch (e) {
    alert("Could not save. Browser storage may be full. Use Export JSON to back up.");
  }
}

function normalizePlaytest(pt) {
  return {
    id: pt.id || uid(),
    kind: pt.kind === "general" ? "general" : "playtest",
    name: String(pt.name || "Untitled playtest"),
    date: /^\d{4}-\d{2}-\d{2}$/.test(pt.date) ? pt.date : todayISO(),
    status: ["planned", "active", "archived"].includes(pt.status) ? pt.status : "planned",
    created: pt.created || Date.now(),
    checklist: Array.isArray(pt.checklist) ? pt.checklist.map(i => ({
      id: i.id || uid(), text: String(i.text || ""), done: !!i.done,
    })) : [],
    issues: Array.isArray(pt.issues) ? pt.issues.map(i => ({
      id: i.id || uid(),
      title: String(i.title || "Untitled issue"),
      severity: SEVERITIES.includes(i.severity) ? i.severity : "medium",
      status: i.status === "resolved" ? "resolved" : "open",
      notes: String(i.notes || ""),
      images: Array.isArray(i.images) ? i.images.filter(x => x && x.dataUrl) : [],
      created: i.created || Date.now(),
    })) : [],
  };
}

const byId = id => state.playtests.find(p => p.id === id);
const selected = () => (state.selected ? byId(state.selected) : null);
/* Function declaration (hoisted): called during state boot, before
   later const lines run. */
function todayISO() { return new Date().toISOString().slice(0, 10); }

/* ---------- Formatting ---------- */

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

function renderSidebar() {
  const card = (pt, meta) => `
        <button class="pl-card${pt.id === state.selected ? " selected" : ""}"
                type="button" data-action="select" data-id="${pt.id}">
          <span class="pl-name">${esc(pt.name)}</span>
          <span class="pl-meta">${meta}</span>
        </button>`;

  let html = "";

  const general = state.playtests.filter(p => p.kind === "general");
  if (general.length) {
    html += '<div class="pl-group">General</div>';
    for (const pt of general) {
      const openIssues = pt.issues.filter(i => i.status === "open").length;
      html += card(pt, `
        <span class="pl-hint">${pt.issues.length} issue${pt.issues.length === 1 ? "" : "s"}${openIssues ? ` (${openIssues} open)` : ""}</span>`);
    }
  }

  const groups = [
    ["Active", "active"],
    ["Planned", "planned"],
    ["Archived", "archived"],
  ];
  for (const [label, status] of groups) {
    const pts = state.playtests
      .filter(p => p.status === status && p.kind !== "general")
      .sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);
    if (!pts.length) continue;
    html += `<div class="pl-group">${label}</div>`;
    for (const pt of pts) {
      const done = pt.checklist.filter(i => i.done).length;
      const openIssues = pt.issues.filter(i => i.status === "open").length;
      html += card(pt, `
            ${fmtDate(pt.date, { month: "short", day: "numeric" })}
            ${dayHint(pt)}
            <span class="pl-hint">${done}/${pt.checklist.length} · ${pt.issues.length} issue${pt.issues.length === 1 ? "" : "s"}${openIssues && status !== "archived" ? ` (${openIssues} open)` : ""}</span>`);
    }
  }
  document.getElementById("playtest-list").innerHTML =
    html || '<div class="empty-state" style="padding:24px 12px">No playtests yet.</div>';
}

/* ---------- Detail ---------- */

function renderDetail() {
  const el = document.getElementById("detail");
  const pt = selected();
  if (!pt) {
    el.innerHTML = `
      <div class="empty-state">
        Select a playtest or create one<br>
        to manage its checklist and issue reports.
      </div>`;
    return;
  }

  const isGeneral = pt.kind === "general";
  if (isGeneral) ui.tab = "issues";

  const done = pt.checklist.filter(i => i.done).length;
  const openIssues = pt.issues.filter(i => i.status === "open").length;
  const pct = pt.checklist.length ? Math.round(100 * done / pt.checklist.length) : 0;

  const seg = isGeneral ? "" : `
        <div class="seg" role="group" aria-label="Playtest status">
          ${["planned", "active", "archived"].map(s => `
            <button type="button" data-action="status" data-status="${s}"
                    class="${pt.status === s ? "on" : ""}">${s[0].toUpperCase() + s.slice(1)}</button>`).join("")}
        </div>`;
  const delBtn = isGeneral ? "" :
    '<button type="button" class="btn btn-danger" data-action="delete-playtest">Delete</button>';
  const subMeta = isGeneral
    ? `<span>Shared issue log for findings outside playtest sessions.</span>`
    : `<span>Playtest date: <strong style="color:var(--text)">${fmtDate(pt.date)}</strong></span>
        <span>Checklist: ${done}/${pt.checklist.length} passed (${pct}%)</span>`;
  const checklistTab = isGeneral ? "" : `
      <button type="button" data-action="tab" data-tab="checklist" class="${ui.tab === "checklist" ? "on" : ""}">Checklist<span class="tab-count">${done}/${pt.checklist.length}</span></button>`;

  el.innerHTML = `
    <div class="dt-head">
      <div class="dt-title-row">
        <h2>${esc(pt.name)}</h2>
        ${seg}
        <div class="dt-actions">
          <button type="button" class="btn btn-ghost" data-action="edit-playtest">Rename</button>
          ${delBtn}
        </div>
      </div>
      <div class="dt-sub">
        ${subMeta}
        <span>Issues: ${openIssues} open, ${pt.issues.length - openIssues} resolved</span>
      </div>
    </div>
    <div class="dt-tabs">${checklistTab}
      <button type="button" data-action="tab" data-tab="issues" class="on">Issues<span class="tab-count">${openIssues ? openIssues + " open" : pt.issues.length}</span></button>
    </div>
    <div class="tab-body">${!isGeneral && ui.tab === "checklist" ? checklistHTML(pt, pct) : issuesHTML(pt)}</div>`;

  if (ui.refocus) {
    const target = el.querySelector(ui.refocus);
    if (target) target.focus();
    ui.refocus = null;
  }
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

function issuesHTML(pt) {
  let issues = [...pt.issues];
  if (ui.issueFilter !== "all") {
    issues = issues.filter(i => i.status === ui.issueFilter);
  }
  issues.sort((a, b) =>
    (a.status === b.status ? 0 : a.status === "open" ? -1 : 1) ||
    SEV_RANK[b.severity] - SEV_RANK[a.severity] ||
    b.created - a.created);

  const cards = issues.map(issue => {
    const open = ui.openIssue === issue.id;
    const thumbs = issue.images.map(img =>
      `<img class="thumb" src="${img.dataUrl}" alt="${esc(img.name || "issue image")}"
            data-action="lightbox" data-src="${img.dataUrl}">`).join("");
    return `
      <div class="issue-card ${issue.status}${open ? " open" : ""}">
        <button class="issue-head" type="button" data-action="expand-issue" data-id="${issue.id}">
          <span class="chip ${issue.severity}">${issue.severity}</span>
          <span class="issue-title">${esc(issue.title)}</span>
          <span class="issue-meta">${fmtDate(issue.created, { month: "short", day: "numeric" })}${issue.images.length ? ` · ${issue.images.length} img` : ""}</span>
          <span class="chip ${issue.status === "resolved" ? "resolved" : "active"}">${issue.status}</span>
          <span>${open ? "▾" : "▸"}</span>
        </button>
        <div class="issue-body">
          <div class="issue-notes${issue.notes ? "" : " empty"}">${issue.notes ? esc(issue.notes) : "No notes recorded."}</div>
          ${thumbs ? `<div class="thumb-grid">${thumbs}</div>` : ""}
          <div class="issue-actions">
            <button type="button" class="btn" data-action="toggle-issue" data-id="${issue.id}">${issue.status === "open" ? "Mark resolved" : "Reopen"}</button>
            <button type="button" class="btn btn-danger" data-action="delete-issue" data-id="${issue.id}">Delete</button>
          </div>
        </div>
      </div>`;
  }).join("");

  return `
    <div class="issues-toolbar">
      ${["all", "open", "resolved"].map(f => `
        <button type="button" class="filter-chip${ui.issueFilter === f ? " on" : ""}"
                data-action="filter-issues" data-filter="${f}">${f[0].toUpperCase() + f.slice(1)}</button>`).join("")}
      <button type="button" class="btn btn-accent" data-action="new-issue">+ Report issue</button>
    </div>
    ${cards || `<div class="empty-state">No ${ui.issueFilter === "all" ? "" : ui.issueFilter + " "}issue reports${pt.issues.length ? " match this filter" : " yet"}.<br>Report anything a tester runs into during this playtest.</div>`}`;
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
  const isGeneral = editing && pt.kind === "general";
  const dateRow = isGeneral ? "" : `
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
      </div>`;
  openDialog(`
    <h3>${editing ? (isGeneral ? "Rename general log" : "Edit playtest") : "New playtest"}</h3>
    <form data-form="playtest">
      <div class="field">
        <label for="pt-name">Name</label>
        <input id="pt-name" name="name" maxlength="120" required
               placeholder="e.g. Build 0.4.2 outdoor pass" value="${editing ? esc(pt.name) : ""}">
      </div>
      ${dateRow}
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">${editing ? "Save" : "Create"}</button>
      </div>
    </form>`);
  document.getElementById("pt-name").focus();
}

function issueModal(pt) {
  openDialog(`
    <h3>Report issue</h3>
    <form data-form="issue">
      <div class="field">
        <label for="is-title">What happened</label>
        <input id="is-title" name="title" maxlength="160" required
               placeholder="e.g. Falling through terrain near tower" value="">
      </div>
      <div class="field-row">
        <div class="field">
          <label for="is-sev">Severity</label>
          <select id="is-sev" name="severity">
            ${SEVERITIES.map(s => `<option value="${s}" ${s === "medium" ? "selected" : ""}>${s[0].toUpperCase() + s.slice(1)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="field">
        <label for="is-notes">Notes</label>
        <textarea id="is-notes" name="notes" placeholder="Steps, location, frequency, suspected cause..."></textarea>
      </div>
      <div class="field">
        <label>Images</label>
        <div class="dropzone" id="dropzone">Click to choose screenshots or drop them here</div>
        <input id="issue-files" type="file" accept="image/*" multiple hidden>
        <div class="img-preview-grid" id="img-previews"></div>
      </div>
      <div class="dialog-actions">
        <button type="button" class="btn" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-accent">Add report</button>
      </div>
    </form>`);

  const pending = [];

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
    pt.issues.push({
      id: uid(),
      title,
      severity: String(fd.get("severity")),
      status: "open",
      notes: String(fd.get("notes")).trim(),
      images: pending.slice(),
      created: Date.now(),
    });
    ui.openIssue = null;
    ui.issueFilter = "all";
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

document.getElementById("new-playtest").addEventListener("click", () => playtestModal(null));

document.getElementById("export-btn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ playtests: state.playtests }, null, 2)],
    { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `synapse-playtests-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

document.getElementById("import-btn").addEventListener("click", () =>
  document.getElementById("import-file").click());

document.getElementById("import-file").addEventListener("change", async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.playtests)) throw new Error("bad shape");
    if (!confirm(`Import ${data.playtests.length} playtest(s)? This replaces current data.`)) return;
    state.playtests = ensureGeneral(data.playtests.map(normalizePlaytest));
    state.selected = state.playtests[0].id;
    save();
    render();
  } catch {
    alert("Import failed: not a valid playtest JSON export.");
  }
  e.target.value = "";
});

/* Delegated clicks across sidebar and detail. */
document.body.addEventListener("click", e => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const pt = selected();
  const action = el.dataset.action;

  if (action === "select") {
    state.selected = el.dataset.id;
    ui.openIssue = null;
    ui.editingItem = null;
    render();
  } else if (action === "tab") {
    ui.tab = el.dataset.tab;
    render();
  } else if (action === "status" && pt) {
    pt.status = el.dataset.status;
    save();
    render();
  } else if (action === "edit-playtest" && pt) {
    playtestModal(pt);
  } else if (action === "delete-playtest" && pt) {
    if (!confirm(`Delete "${pt.name}" with its checklist and issues?`)) return;
    state.playtests = state.playtests.filter(p => p.id !== pt.id);
    state.selected = state.playtests.length ? state.playtests[0].id : null;
    save();
    render();
  } else if (action === "edit-item" && pt) {
    ui.editingItem = el.dataset.id;
    render();
    const input = document.querySelector(`[data-edit-item="${el.dataset.id}"]`);
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  } else if (action === "delete-item" && pt) {
    pt.checklist = pt.checklist.filter(i => i.id !== el.dataset.id);
    save();
    render();
  } else if (action === "new-issue" && pt) {
    issueModal(pt);
  } else if (action === "expand-issue") {
    ui.openIssue = ui.openIssue === el.dataset.id ? null : el.dataset.id;
    render();
  } else if (action === "toggle-issue" && pt) {
    const issue = pt.issues.find(i => i.id === el.dataset.id);
    if (issue) { issue.status = issue.status === "open" ? "resolved" : "open"; save(); render(); }
  } else if (action === "delete-issue" && pt) {
    pt.issues = pt.issues.filter(i => i.id !== el.dataset.id);
    save();
    render();
  } else if (action === "filter-issues") {
    ui.issueFilter = el.dataset.filter;
    render();
  } else if (action === "lightbox") {
    document.getElementById("lightbox-img").src = el.dataset.src;
    document.getElementById("lightbox").hidden = false;
  } else if (action === "close-modal") {
    closeModal();
  }
});

/* Checkbox toggles. */
document.body.addEventListener("change", e => {
  const box = e.target.closest('[data-action="toggle-item"]');
  if (!box) return;
  const pt = selected();
  const item = pt && pt.checklist.find(i => i.id === box.dataset.id);
  if (item) { item.done = box.checked; save(); render(); }
});

/* Add checklist item and inline edit commits. */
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
  } else if (form.dataset.form === "playtest") {
    const fd = new FormData(form);
    const name = String(fd.get("name")).trim();
    const editing = byId(modalRoot.__editId || "");
    const date = fd.get("date") !== null
      ? String(fd.get("date"))
      : (editing ? editing.date : todayISO());
    const status = fd.get("status") !== null
      ? String(fd.get("status"))
      : (editing ? editing.status : "active");
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    if (editing) {
      editing.name = name;
      editing.date = date;
      editing.status = status;
    } else {
      const fresh = normalizePlaytest({ id: uid(), name, date, status, created: Date.now() });
      state.playtests.push(fresh);
      state.selected = fresh.id;
      ui.tab = "checklist";
    }
    save();
    closeModal();
    render();
  }
});

/* Mark which playtest the dialog is editing when the form opens. */
const origPlaytestModal = playtestModal;
playtestModal = function (pt) {
  origPlaytestModal(pt);
  modalRoot.__editId = pt ? pt.id : "";
};

/* Inline edit: Enter commits, Escape cancels, blur commits. */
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
    if (input && input.matches("[data-edit-item]")) {
      commitItemEdit(input);
    }
  }
});

document.body.addEventListener("blur", e => {
  const input = e.target;
  if (input && input.matches && input.matches("[data-edit-item]")) {
    commitItemEdit(input);
  }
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
