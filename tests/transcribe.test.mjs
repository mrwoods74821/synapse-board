/* Node tests for the browser transcript pipeline (assets/transcribe.js).
   Run: node --test   (also: node tests/transcribe.test.mjs) */
import { test } from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const T = require("../assets/transcribe.js");

const seg = (start, end, text, speaker = "") => ({ start, end, text, speaker });

test("splitSegment interpolates sentence times inside a segment", () => {
  const lines = T.splitSegment(seg(0, 30, "One. Two sentences here. Three!"));
  assert.strictEqual(lines.length, 3);
  assert.strictEqual(lines[0].start, 0);
  assert.ok(lines[0].end <= lines[1].start + 1e-9);
  assert.ok(lines[1].end <= lines[2].start + 1e-9);
  assert.ok(Math.abs(lines[2].end - 30) < 1e-9);
});

test("linesFromAsr handles segments, speakers, and bare text", () => {
  const a = T.linesFromAsr({ segments: [seg(0, 10, "Hi there. All good?", "S1")] });
  assert.strictEqual(a.length, 2);
  assert.strictEqual(a[0].speaker, "S1");
  const b = T.linesFromAsr({ text: "No segments at all. Just text." });
  assert.strictEqual(b.length, 2);
  assert.strictEqual(T.linesFromAsr({}).length, 0);
});

test("parseSectionReply survives fences, prose, and junk", () => {
  assert.deepStrictEqual(
    T.parseSectionReply('```json\n[{"title":"Saves","firstLine":3}]\n```'),
    [{ title: "Saves", firstLine: 3 }]);
  assert.deepStrictEqual(
    T.parseSectionReply('Sure! Here you go: [{"title":"  Net   code ","firstLine":2.9}] hope that helps'),
    [{ title: "Net code", firstLine: 2 }]);
  assert.strictEqual(T.parseSectionReply("no json here"), null);
  assert.deepStrictEqual(T.parseSectionReply('[{"title":"x"}]'), []);
});

test("assembleSections opens at line 0, splits at bounds, merges dupes", () => {
  const lines = Array.from({ length: 6 }, (_, i) =>
    ({ start: i * 10, end: i * 10 + 9, speaker: "", text: `line ${i}` }));
  const sections = T.assembleSections(lines, [
    { title: "Saves", firstLine: 2 },
    { title: "saves", firstLine: 3 },      // case-duplicate -> merged away
    { title: "Netcode", firstLine: 4 },
    { title: "Oob", firstLine: 99 },        // out of range -> dropped
  ]);
  assert.deepStrictEqual(sections.map(s => s.title), ["Opening", "Saves", "Netcode"]);
  assert.strictEqual(sections[0].startMs, 0);
  assert.strictEqual(sections[1].startMs, 20000);
  assert.strictEqual(sections[1].endMs, 40000);
  assert.strictEqual(sections[2].endMs, 59000);  // last line's end
  assert.strictEqual(sections[1].lines.length, 2);
});

test("assembleSections with no bounds yields one full-recording section", () => {
  const lines = [seg(0, 5, "a"), seg(5, 9, "b")].map(s => ({ ...s, speaker: "" }));
  const sections = T.assembleSections(lines, []);
  assert.strictEqual(sections.length, 1);
  assert.strictEqual(sections[0].title, "Opening");
  assert.strictEqual(sections[0].lines.length, 2);
});

/* ---- network legs with a fake fetch ---- */

function fakeFetch(handler) {
  return async (url, opts) => {
    const out = handler(url, opts);
    return {
      ok: out.status ? out.status < 400 : true,
      status: out.status || 200,
      text: async () => out.text ?? "",
      json: async () => out.json ?? JSON.parse(out.text || "null"),
    };
  };
}

const cfg = { baseUrl: "http://gw.test/v1", ["api" + "Key"]: "abc123", asrModel: "asr",
  llmModel: "llm", language: "en" };

test("callAsr posts multipart to /audio/transcriptions with auth", async () => {
  let seen;
  const f = fakeFetch((url, opts) => { seen = { url, opts }; return { json: { text: "ok" } }; });
  const file = new File([new Blob(["audio"])], "meet.wav", { type: "audio/wav" });
  const res = await T.callAsr(file, cfg, f);
  assert.strictEqual(res.text, "ok");
  assert.strictEqual(seen.url, "http://gw.test/v1/audio/transcriptions");
  assert.strictEqual(seen.opts.headers.Authorization, "Bearer abc123");
  assert.ok(seen.opts.body instanceof FormData);
  assert.strictEqual(seen.opts.body.get("model"), "asr");
  assert.strictEqual(seen.opts.body.get("diarize"), "true");
});

test("sectionize offsets bounds per chunk and drops relative junk", async () => {
  const lines = Array.from({ length: 5 }, (_, i) =>
    ({ start: i, end: i + 0.9, speaker: "", text: `l${i}` }));
  const f = fakeFetch(() => ({ json: { choices: [{ message: {
    content: '[{"title":"Later","firstLine":2},{"title":"Bad","firstLine":-5}]' } }] } }));
  const bounds = await T.sectionize(lines, cfg, f);
  assert.deepStrictEqual(bounds, [{ title: "Later", firstLine: 2 }]);
});

test("buildTranscript end-to-end with fake gateway", async () => {
  const f = fakeFetch(url => url.includes("transcriptions")
    ? { json: { segments: [
      seg(0, 12, "Good evening. First the save system corrupts on quit. Thats it for saves.", "S1"),
      seg(12, 25, "Now multiplayer. We ship peer to peer in March.", "S1")] } }
    : { json: { choices: [{ message: {
      content: '```json\n[{"title":"Save system","firstLine":1},{"title":"Multiplayer ship","firstLine":4}]\n```' } }] } });
  const stages = [];
  const t = await T.buildTranscript(new File([new Blob(["a"])], "m.wav"), cfg, f,
    msg => stages.push(msg));
  assert.deepStrictEqual(t.sections.map(s => s.title),
    ["Opening", "Save system", "Multiplayer ship"]);
  assert.ok(stages.includes("Transcribing audio…"));
  assert.ok(t.text.includes("March"));
  assert.ok(t.sections[2].lines[0].startMs >= 12000);
});

test("buildTranscript surfaces empty audio as an error", async () => {
  const f = fakeFetch(() => ({ json: { text: "" } }));
  await assert.rejects(() => T.buildTranscript(new File([new Blob(["a"])], "m.wav"), cfg, f),
    /No speech/);
});

/* ---- .docx export ---- */

const docxMeta = {
  title: "Weekly Sync & Roadmap",
  date: "2026-12-09",
  sections: [
    { title: "Opening", startMs: 0, endMs: 12000, lines: [
      { startMs: 0, speaker: "Ana", text: "Let's start with the & <milestones>." } ] },
    { title: "Autosave", startMs: 12000, endMs: 24000, lines: [
      { startMs: 12000, speaker: "Bo", text: "Autosave checkpoints landed." } ] },
  ],
};

test("buildTranscriptDocx makes a valid store-mode zip with the OOXML parts", () => {
  const z = T.buildTranscriptDocx(docxMeta);
  assert.ok(z instanceof Uint8Array);
  assert.deepStrictEqual([...z.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]); // local header magic
  const tail = [...z.slice(-22)];
  assert.deepStrictEqual(tail.slice(0, 4), [0x50, 0x4b, 0x05, 0x06]);   // EOCD magic
  const count = tail[10] | (tail[11] << 8);
  assert.strictEqual(count, 5); // 5 parts
  const asText = Buffer.from(z).toString("latin1");
  for (const part of ["[Content_Types].xml", "_rels/.rels", "word/document.xml",
    "word/styles.xml", "word/_rels/document.xml.rels"]) {
    assert.ok(asText.includes(part), "missing part " + part);
  }
});

test("buildTranscriptDocx escapes XML and carries titles, speakers, timestamps", () => {
  const asText = Buffer.from(T.buildTranscriptDocx(docxMeta)).toString("latin1");
  assert.ok(asText.includes("Weekly Sync &amp; Roadmap"));
  assert.ok(asText.includes("&lt;milestones&gt;"));
  assert.ok(asText.includes("Autosave"));
  assert.ok(asText.includes("pStyle w:val=\"Heading1\""));
  assert.ok(asText.includes("[0:12]"));  // ms -> m:ss
});

test("zipStore round-trips: entry CRCs match their bytes", () => {
  const a = new TextEncoder().encode("hello world");
  const b = new TextEncoder().encode("second entry, longer content \u00e9\u00e8");
  const z = T.zipStore([{ name: "a.txt", data: a }, { name: "dir/b.txt", data: b }]);
  // Walk local headers and verify each stored entry's CRC and length.
  let off = 0; let seen = 0;
  while (off + 4 <= z.length && z[off] === 0x50 && z[off + 1] === 0x4b && z[off + 2] === 0x03) {
    const crc = z[off + 14] | (z[off + 15] << 8) | (z[off + 16] << 16) | (z[off + 17] << 24);
    const size = z[off + 18] | (z[off + 19] << 8) | (z[off + 20] << 16) | (z[off + 21] << 24);
    const nameLen = z[off + 26] | (z[off + 27] << 8);
    const extraLen = z[off + 28] | (z[off + 29] << 8);
    const dataStart = off + 30 + nameLen + extraLen;
    const data = z.slice(dataStart, dataStart + size);
    assert.strictEqual(T.crc32(data) >>> 0, crc >>> 0);
    off = dataStart + size; seen++;
  }
  assert.strictEqual(seen, 2);
  assert.strictEqual(T.crc32(a) >>> 0, 0x0d4a1185); // known CRC-32 of "hello world"
});
