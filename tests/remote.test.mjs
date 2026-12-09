import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { SynapseRemote: R } = require("../assets/remote.js");

function fakeFetch(handler) {
  const calls = [];
  const f = async (url, opts) => {
    calls.push({ url, opts: opts || {} });
    return handler(url, opts || {}, calls.length - 1);
  };
  f.calls = calls;
  return f;
}

function res(status, obj, text) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => obj,
    text: async () => (text != null ? text : JSON.stringify(obj)),
  };
}

/* ---------- base64 ---------- */

test("b64 round-trips UTF-8 (em dashes, accents, emoji)", () => {
  const s = "Design Sync — café \u{1F525} \u2192 next; “quoted”";
  assert.equal(R.b64decodeUtf8(R.b64encodeUtf8(s)), s);
});

test("b64encodeUtf8 matches Buffer base64 of the UTF-8 bytes", () => {
  const s = "héllo — wörld \u{1F600}";
  const expected = Buffer.from(s, "utf8").toString("base64");
  assert.equal(R.b64encodeUtf8(s), expected);
});

test("b64decodeUtf8 ignores newlines GitHub inserts into content", () => {
  const b64 = Buffer.from("Design — Sync", "utf8").toString("base64");
  const withNewlines = b64.match(/.{1,4}/g).join("\n");
  assert.equal(R.b64decodeUtf8(withNewlines), "Design — Sync");
});

/* ---------- headers ---------- */

test("apiHeaders: versioned + no Authorization without a token", () => {
  const h = R.apiHeaders("");
  assert.equal(h["X-GitHub-Api-Version"], "2022-11-28");
  assert.equal(h["Accept"], "application/vnd.github+json");
  assert.ok(!("Authorization" in h));
});

test("apiHeaders: Bearer token + merged extras", () => {
  const h = R.apiHeaders("tok123", { "Content-Type": "application/vnd.github+json" });
  assert.equal(h.Authorization, "Bearer tok123");
  assert.equal(h["Content-Type"], "application/vnd.github+json");
});

/* ---------- load ---------- */

test("load decodes the board and carries the blob sha", async () => {
  const board = { playtests: [], meetings: [{ name: "Retro — Q4" }], issues: [] };
  const content = Buffer.from(JSON.stringify(board), "utf8").toString("base64");
  const f = fakeFetch(() => res(200, { sha: "abc123", content }));
  const out = await R.load(f);
  assert.equal(out.missing, false);
  assert.equal(out.sha, "abc123");
  assert.equal(out.data.meetings[0].name, "Retro — Q4");
});

test("load reports a missing board file as { missing: true }", async () => {
  const f = fakeFetch(() => res(404, { message: "Not Found" }));
  const out = await R.load(f);
  assert.deepEqual(out, { missing: true });
});

test("load throws a readable error on a hard failure", async () => {
  const f = fakeFetch(() => res(500, {}, "server exploded"));
  await assert.rejects(() => R.load(f), /Could not load the shared board \(HTTP 500\)/);
});

/* ---------- write ---------- */

test("commit PUTs base64 + sha + branch and returns the new sha", async () => {
  const board = { playtests: [], issues: [], meetings: [{ name: "A — B" }] };
  const f = fakeFetch(() => res(201, { content: { sha: "new-sha" } }));
  const sha = await R.commit(board, "old-sha", "Update board", f);
  assert.equal(sha, "new-sha");
  const call = f.calls[0];
  assert.match(call.url, /\/contents\/data\/board\.json$/);
  assert.equal(call.opts.method, "PUT");
  const body = JSON.parse(call.opts.body);
  assert.equal(body.sha, "old-sha");
  assert.equal(body.branch, "main");
  assert.equal(body.message, "Update board");
  assert.deepEqual(JSON.parse(R.b64decodeUtf8(body.content)), board);
});

test("commit with no sha omits it (first publish)", async () => {
  const f = fakeFetch(() => res(201, { content: { sha: "first" } }));
  await R.commit({ playtests: [] }, null, "Publish", f);
  const body = JSON.parse(f.calls[0].opts.body);
  assert.ok(!("sha" in body));
  assert.equal(body.message, "Publish");
});

test("putContent surfaces a 409 as a conflict (do not clobber)", async () => {
  const f = fakeFetch(() => res(409, { message: "sha does not match" }));
  await assert.rejects(
    () => R.putContent("data/board.json", "eA==", "m", "stale", { fetchImpl: f }),
    err => err.conflict === true,
  );
});

test("putContent uses the provided token for the commit", async () => {
  const f = fakeFetch(() => res(201, { content: { sha: "s" } }));
  await R.putContent("data/board.json", "eA==", "m", "sha0", { fetchImpl: f, token: "editor-token" });
  assert.equal(f.calls[0].opts.headers.Authorization, "Bearer editor-token");
});

test("putContent reports a non-ok commit with the API text", async () => {
  const f = fakeFetch(() => res(422, { message: "Validation Failed" }, "Validation Failed: bad"));
  await assert.rejects(
    () => R.putContent("data/board.json", "eA==", "m", "sha0", { fetchImpl: f }),
    /Commit failed \(HTTP 422\)/,
  );
});

test("uploadImage commits under data/img/ and returns a site-relative url", async () => {
  const f = fakeFetch(() => res(201, { content: { sha: "img-sha" } }));
  const out = await R.uploadImage("abc123.png", "iVBORw0K", f);
  assert.match(f.calls[0].url, /\/contents\/data\/img\/abc123\.png$/);
  assert.equal(JSON.parse(f.calls[0].opts.body).content, "iVBORw0K");
  assert.deepEqual(out, { path: "data/img/abc123.png", url: "data/img/abc123.png" });
});

/* ---------- content detection ---------- */

test("hasContent ignores the starter seed, flags a real board", () => {
  assert.equal(R.hasContent({ playtests: [], issues: [], meetings: [], trash: [] }), false);
  assert.equal(R.hasContent(null), false);
  assert.equal(R.hasContent({ meetings: [{ id: "m1" }] }), true);
  assert.equal(R.hasContent({ trash: [{ kind: "issue" }] }), true);
});
