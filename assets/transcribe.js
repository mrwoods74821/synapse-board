/* Meeting transcript pipeline (browser side, no build step).
   ASR + LLM both run against a reachable OpenAI-compatible gateway
   (Bifrost on the LAN by default). Sections are decided by the LLM: it
   marks the first line of every stretch where the topic changes, and the
   transcript splits there with an auto title per stretch.
   Loaded as a plain script (window.SynapseTranscribe); CommonJS export
   exists so node tests can require the pure functions. */
(function (root) {
  "use strict";

  const LLM_CHUNK_LINES = 300;
  const DEFAULT_CFG = {
    baseUrl: "http://192.168.4.200:8083/v1",
    asrModel: "overmind/cohere-transcribe-03-2026",
    llmModel: "cliproxy/claude-haiku-4-5-20251001",
    language: "en",
  };

  function stamp(sec) {
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  /* Sentences inside one ASR segment get timestamps interpolated by their
     character share of the segment span. */
  function splitSegment(seg) {
    const text = String(seg.text || "").trim();
    if (!text) return [];
    const sentences = text.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) || [text];
    const total = sentences.reduce((n, s) => n + s.length, 0) || 1;
    const span = Math.max(0, (seg.end || 0) - (seg.start || 0));
    let acc = 0;
    return sentences.map(s => {
      const start = (seg.start || 0) + (acc / total) * span;
      acc += s.length;
      return { start, end: (seg.start || 0) + (acc / total) * span,
        speaker: String(seg.speaker || ""), text: s.trim() };
    }).filter(l => l.text);
  }

  function linesFromAsr(result) {
    const segs = Array.isArray(result.segments) ? result.segments : [];
    let lines = segs.flatMap(splitSegment);
    if (!lines.length && result.text) {
      lines = splitSegment({ start: 0, end: 0, text: String(result.text) });
    }
    return lines;
  }

  function linesForPrompt(lines, offset) {
    return lines.map((l, i) =>
      `${offset + i} [${stamp(l.start)}] ${l.speaker ? l.speaker + ": " : ""}${l.text}`).join("\n");
  }

  /* Tolerant parse: strips code fences / prose, keeps valid bounds only. */
  function parseSectionReply(raw) {
    const text = String(raw || "").replace(/```(?:json)?/gi, "").trim();
    const start = text.indexOf("[");
    const end = text.lastIndexOf("]");
    if (start === -1 || end <= start) return null;
    let arr;
    try { arr = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
    if (!Array.isArray(arr)) return null;
    return arr
      .filter(b => b && typeof b.title === "string" && Number.isFinite(b.firstLine))
      .map(b => ({ title: b.title.trim().replace(/\s+/g, " ").slice(0, 80),
        firstLine: Math.trunc(b.firstLine) }));
  }

  /* bounds: [{title, firstLine}] absolute line indices. Always opens at
     line 0; identical neighboring titles merge (topic across a chunk edge). */
  function assembleSections(lines, bounds) {
    const clean = (bounds || [])
      .filter(b => b.firstLine > 0 && b.firstLine < lines.length && b.title)
      .sort((a, b) => a.firstLine - b.firstLine);
    const marks = [{ title: "Opening", firstLine: 0 }];
    for (const b of clean) {
      const prev = marks[marks.length - 1];
      if (b.firstLine <= prev.firstLine) continue;
      if (b.title.toLowerCase() === prev.title.toLowerCase()) continue;
      marks.push(b);
    }
    const endOf = lines.length ? Math.max(...lines.map(l => l.end)) : 0;
    return marks.map((m, i) => {
      const stop = i + 1 < marks.length ? marks[i + 1].firstLine : lines.length;
      const slice = lines.slice(m.firstLine, stop);
      return {
        title: m.title,
        startMs: Math.round((slice[0] ? slice[0].start : 0) * 1000),
        endMs: Math.round((i + 1 < marks.length && lines[marks[i + 1].firstLine]
          ? lines[marks[i + 1].firstLine].start : endOf) * 1000),
        lines: slice.map(l => ({ speaker: l.speaker, startMs: Math.round(l.start * 1000),
          endMs: Math.round(l.end * 1000), text: l.text })),
      };
    });
  }

  async function callAsr(file, cfg, fetchImpl) {
    const form = new FormData();
    form.append("model", cfg.asrModel);
    form.append("language", cfg.language || "en");
    form.append("diarize", "true");
    form.append("response_format", "diarized_json");
    form.append("file", file, file.name || "meeting.bin");
    const res = await (fetchImpl || fetch)(
      String(cfg.baseUrl).replace(/\/$/, "") + "/audio/transcriptions", {
        method: "POST", headers: { Authorization: "Bearer " + cfg.apiKey }, body: form,
      });
    if (!res.ok) throw new Error("Transcription failed (HTTP " + res.status + "): " +
      (await res.text()).slice(0, 180));
    return res.json();
  }

  async function callChat(cfg, messages, fetchImpl) {
    const res = await (fetchImpl || fetch)(
      String(cfg.baseUrl).replace(/\/$/, "") + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.apiKey },
        body: JSON.stringify({ model: cfg.llmModel, messages, temperature: 0.2, max_tokens: 1200 }),
      });
    if (!res.ok) throw new Error("Structuring failed (HTTP " + res.status + "): " +
      (await res.text()).slice(0, 180));
    const data = await res.json();
    const c = data && data.choices && data.choices[0];
    return (c && c.message && c.message.content) || "";
  }

  const SECTION_SYSTEM =
    "You split a meeting transcript into sections where the topic changes. " +
    "Titles name the topic actually discussed in 2 to 6 words (example: \"Autosave checkpoints\"). " +
    "Only start a new section when the topic genuinely shifts. " +
    "Reply ONLY with a JSON array like [{\"title\":\"...\",\"firstLine\":N}] using the line numbers given.";

  /* Returns absolute bounds; on LLM parse failure the chunk just contributes
     no split (transcript stays valid, fewer sections). */
  async function sectionize(lines, cfg, fetchImpl, onProgress) {
    const bounds = [];
    for (let off = 0; off < lines.length; off += LLM_CHUNK_LINES) {
      const chunk = lines.slice(off, off + LLM_CHUNK_LINES);
      if (onProgress) onProgress(Math.min(1, (off + chunk.length) / lines.length));
      const raw = await callChat(cfg, [
        { role: "system", content: SECTION_SYSTEM },
        { role: "user", content: linesForPrompt(chunk, off) },
      ], fetchImpl);
      const parsed = parseSectionReply(raw) || [];
      for (const b of parsed) if (b.firstLine >= off) bounds.push(b);
    }
    return bounds;
  }

  /* Full run: media Blob/File -> {sections, text, generatedAt}.
     stage(msg) receives progress strings. */
  async function buildTranscript(file, cfg, fetchImpl, stage) {
    const say = stage || function () {};
    say("Transcribing audio…");
    const asr = await callAsr(file, cfg, fetchImpl);
    const lines = linesFromAsr(asr);
    if (!lines.length) throw new Error("No speech detected in this recording.");
    say("Structuring sections…");
    const bounds = await sectionize(lines, cfg, fetchImpl,
      p => say("Structuring sections… " + Math.round(p * 100) + "%"));
    const sections = assembleSections(lines, bounds);
    return {
      generatedAt: Date.now(), language: cfg.language || "en", sections,
      text: lines.map(l => (l.speaker ? l.speaker + ": " : "") + l.text).join(" "),
    };
  }

  /* ---- .docx export (no dependencies) ---------------------------------
     A .docx is a ZIP of XML parts. These build a minimal valid package
     using stored (uncompressed) entries, so no deflate is required. Word,
     LibreOffice, Google Docs and Pages all open store-mode zips. */

  let CRC_TABLE = null;
  function crc32(bytes) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c >>> 0;
      }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  const u16 = n => [n & 255, (n >> 8) & 255];
  const u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

  function concatBytes(parts) {
    let len = 0;
    for (const p of parts) len += p.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  /* entries: [{name, data:Uint8Array}] -> a store-mode ZIP as Uint8Array. */
  function zipStore(entries) {
    const enc = new TextEncoder();
    const local = [];
    const central = [];
    let offset = 0;
    for (const e of entries) {
      const nameB = enc.encode(e.name);
      const data = e.data;
      const crc = crc32(data);
      const head = Uint8Array.from([].concat(
        [0x50, 0x4b, 0x03, 0x04], u16(20), u16(0), u16(0),
        u16(0), u16(0),
        u32(crc), u32(data.length), u32(data.length),
        u16(nameB.length), u16(0)
      ));
      local.push(head, nameB, data);
      central.push(Uint8Array.from([].concat(
        [0x50, 0x4b, 0x01, 0x02], u16(20), u16(20), u16(0), u16(0),
        u16(0), u16(0),
        u32(crc), u32(data.length), u32(data.length),
        u16(nameB.length), u16(0), u16(0), u16(0), u16(0),
        u32(0), u32(offset)
      )), nameB);
      offset += head.length + nameB.length + data.length;
    }
    const localBlob = concatBytes(local);
    const centralBlob = concatBytes(central);
    const eocd = Uint8Array.from([].concat(
      [0x50, 0x4b, 0x05, 0x06], u16(0), u16(0),
      u16(entries.length), u16(entries.length),
      u32(centralBlob.length), u32(localBlob.length), u16(0)
    ));
    return concatBytes([localBlob, centralBlob, eocd]);
  }

  /* XML 1.0 has no encoding for most control chars; strip them so ASR text
     cannot corrupt the package. */
  function xmlEsc(s) {
    return String(s == null ? "" : s)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  }

  function docxRun(text, bold) {
    const rpr = bold ? "<w:rPr><w:b/></w:rPr>" : "";
    return `<w:r>${rpr}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
  }
  function docxPara(runs, style) {
    const ppr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : "";
    return `<w:p>${ppr}${runs}</w:p>`;
  }
  const msStamp = ms => stamp((ms || 0) / 1000);

  /* meta: {title, date, sections:[{title,startMs,endMs,lines:[{startMs,speaker,text}]}]}
     -> a .docx file as Uint8Array. */
  function buildTranscriptDocx(meta) {
    const enc = new TextEncoder();
    const sections = (meta && meta.sections) || [];
    let body = docxPara(docxRun(meta.title || "Meeting transcript", true), "Title");
    if (meta.date) body += docxPara(docxRun("Date: " + meta.date));
    body += docxPara(docxRun(sections.length +
      (sections.length === 1 ? " section" : " sections") +
      " — auto-titled; a new section starts where the topic changes."));
    sections.forEach((s, i) => {
      body += docxPara(docxRun(`${i + 1}. ${s.title || "Section"} (${msStamp(s.startMs)} – ${msStamp(s.endMs)})`), "Heading1");
      for (const l of s.lines || []) {
        body += docxPara(docxRun(`[${msStamp(l.startMs)}] `) +
          (l.speaker ? docxRun(l.speaker + ": ", true) : "") + docxRun(l.text));
      }
    });
    const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      body +
      '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>' +
      '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>' +
      '</w:sectPr></w:body></w:document>';
    const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>' +
      '</w:styles>';
    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '</Types>';
    const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>';
    const docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';
    return zipStore([
      { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
      { name: "_rels/.rels", data: enc.encode(rootRels) },
      { name: "word/_rels/document.xml.rels", data: enc.encode(docRels) },
      { name: "word/styles.xml", data: enc.encode(styles) },
      { name: "word/document.xml", data: enc.encode(document) },
    ]);
  }

  const api = { DEFAULT_CFG, stamp, splitSegment, linesFromAsr, linesForPrompt,
    parseSectionReply, assembleSections, callAsr, callChat, sectionize, buildTranscript,
    crc32, zipStore, xmlEsc, buildTranscriptDocx };

  root.SynapseTranscribe = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
