"use strict";

/* SynapseBoard shared storage (assets/remote.js)
 *
 * The board is one committed file in the GitHub repo — data/board.json — plus
 * committed image files under data/img/. This module is the only bridge to
 * GitHub; app.js never talks to the API directly.
 *
 * Model (agreed with Elijah):
 *   - READ: everyone. The board file is fetched from the repo, so any visitor
 *     sees the same meetings, playtests, reports, suggestions, docs, images,
 *     and transcripts. No token needed to read a public repo.
 *   - WRITE: only someone with a repo token. A fine-grained Personal Access
 *     Token scoped to this repo with Contents:write, held in this browser's
 *     localStorage (its own key, never part of the board or Export JSON). No
 *     token means read-only: app.js hides the editing controls and blocks
 *     every mutation before it reaches here. GitHub is the real gatekeeper —
 *     a commit without a write-capable token is rejected by the API.
 *
 * Concurrency: the board file is updated through the Contents API, which
 * requires the current git blob sha. load() returns that sha; commit() sends
 * it back. If another editor committed first, GitHub answers 409 and commit()
 * throws { conflict: true } so the app can ask the user to reload rather than
 * silently clobbering their work (last write does not win by surprise).
 *
 * Images: audio/video bytes never leave the uploader's browser (IndexedDB) and
 * are not shared. Still-image files ARE committed here so every visitor sees
 * them; the board only stores the relative path.
 *
 * All network calls take an injectable fetch (fetchImpl) so the logic is
 * unit-testable in Node without a browser. Pure helpers (base64, headers) are
 * exported for the tests. */

const SynapseRemote = (() => {
  const OWNER = "mrwoods74821";
  const REPO = "synapse-board";
  const BRANCH = "main";
  const DATA_PATH = "data/board.json";
  const IMG_DIR = "data/img";
  const TOKEN_KEY = "synapse.…oken";
  const API = "https://api.github.com/repos/" + OWNER + "/" + REPO;

  /* ---- token / capability ---- */

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ""; } catch (_) { return ""; }
  }

  function setToken(token) {
    const t = String(token || "").trim();
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (_) {}
    return t;
  }

  function canEdit() { return getToken().length > 0; }

  /* ---- UTF-8-safe base64 (the board has em dashes, arrows, accents) ---- */

  function b64encodeUtf8(str) {
    const bytes = new TextEncoder().encode(String(str));
    let bin = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function b64decodeUtf8(b64) {
    const clean = String(b64 || "").replace(/\s+/g, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function apiHeaders(token, extra) {
    const h = Object.assign({
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    }, extra || {});
    const t = token != null ? token : getToken();
    if (t) h.Authorization = "Bearer " + t;
    return h;
  }

  async function errorText(res) {
    try { return (await res.text()).slice(0, 160); } catch (_) { return ""; }
  }

  /* ---- read ---- */

  /* Returns { missing: true } when data/board.json does not exist yet (fresh
   * repo), else { missing: false, sha, data }. The sha is required for a later
   * commit, so it is carried on success. */
  async function load(fetchImpl) {
    const f = fetchImpl || fetch;
    const res = await f(API + "/contents/" + DATA_PATH + "?ref=" + BRANCH,
      { headers: apiHeaders() });
    if (res.status === 404) return { missing: true };
    if (!res.ok) throw new Error("Could not load the shared board (HTTP " + res.status + "): " + await errorText(res));
    const j = await res.json();
    return { missing: false, sha: j.sha, data: JSON.parse(b64decodeUtf8(j.content)) };
  }

  /* ---- write ---- */

  /* PUT one file's content. base64 is already encoded; sha is the current blob
   * sha for an update (omit to create a new file). Resolves the new blob sha. */
  async function putContent(path, base64, message, sha, opts) {
    const o = opts || {};
    const f = o.fetchImpl || fetch;
    const body = { message: message || ("Update " + path), content: base64, branch: BRANCH };
    if (sha) body.sha = sha;
    const res = await f(API + "/contents/" + path, {
      method: "PUT",
      headers: apiHeaders(o.token, { "Content-Type": "application/vnd.github+json" }),
      body: JSON.stringify(body),
    });
    if (res.status === 409) { const e = new Error("The board changed since you loaded it."); e.conflict = true; throw e; }
    if (!res.ok) throw new Error("Commit failed (HTTP " + res.status + "): " + await errorText(res));
    const j = await res.json();
    return j && j.content ? j.content.sha : null;
  }

  /* Commit the whole board document. */
  async function commit(data, sha, message, fetchImpl) {
    const stamp = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
    return putContent(DATA_PATH, b64encodeUtf8(JSON.stringify(data)),
      message || ("Update SynapseBoard — " + stamp), sha, { fetchImpl });
  }

  /* Commit one still image under data/img/. `base64` is the file bytes without
   * the data: prefix; `name` must be unique (the app generates it), so this
   * creates rather than updates and needs no sha. Returns a site-relative URL
   * the board stores — the browser resolves it against the current origin, so
   * it works on Pages and on the local dev server alike. */
  async function uploadImage(name, base64, fetchImpl) {
    const path = IMG_DIR + "/" + name;
    await putContent(path, base64, "Add board image " + name, null, { fetchImpl });
    return { path: path, url: IMG_DIR + "/" + name };
  }

  /* A board that still has only the starter seed is not worth publishing over
   * a teammate's real content; the app uses this to decide whether to offer
   * "Publish my board". */
  function hasContent(data) {
    if (!data) return false;
    return ["playtests", "issues", "meetings", "trash"].some(k => Array.isArray(data[k]) && data[k].length > 0);
  }

  return {
    OWNER, REPO, BRANCH, DATA_PATH, IMG_DIR, API, TOKEN_KEY,
    getToken, setToken, canEdit,
    b64encodeUtf8, b64decodeUtf8, apiHeaders,
    load, putContent, commit, uploadImage, hasContent,
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = { SynapseRemote };
}
