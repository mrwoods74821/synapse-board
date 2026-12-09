/* IndexedDB media store for meeting recordings.
   Blobs (audio/video) live here — too big for localStorage. Media is
   never deleted from this store: removing a recording from a meeting
   sends its metadata to Trash, and the bytes stay until the browser's
   own storage is cleared. Transcript documents are stored next to the
   blob so backups of behavior stay self-contained per recording. */
(function (root) {
  "use strict";

  const DB_NAME = "synapse-media";
  const DB_VERSION = 1;
  const STORE = "recordings";
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return openDb().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      let out;
      try { out = fn(store); } catch (e) { reject(e); return; }
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error || new Error("IndexedDB transaction failed"));
      t.onabort = () => reject(t.error || new Error("IndexedDB transaction aborted"));
    }));
  }

  /* Create-or-merge row helpers. putBlob never touches an existing
     transcript; setTranscript never touches an existing blob. */
  function get(id) { return tx("readonly", s => s.get(id)); }

  function putBlob(id, blob, mime) {
    return get(id).then(existing => tx("readwrite", s => s.put({
      id, mime: mime || blob.type || "application/octet-stream", blob,
      transcript: existing ? existing.transcript : null,
      error: "", savedAt: Date.now(),
    })));
  }

  function setTranscript(id, transcript) {
    return get(id).then(existing => tx("readwrite", s => s.put({
      id, mime: existing ? existing.mime : "", blob: existing ? existing.blob : null,
      transcript, error: "", savedAt: Date.now(),
    })));
  }

  function setError(id, error) {
    return get(id).then(existing => tx("readwrite", s => s.put({
      id, mime: existing ? existing.mime : "", blob: existing ? existing.blob : null,
      transcript: existing ? existing.transcript : null, error: String(error || ""),
      savedAt: Date.now(),
    })));
  }

  /* Ask the browser not to evict media storage (best effort). */
  function requestPersistence() {
    return (navigator.storage && navigator.storage.persist)
      ? navigator.storage.persist() : Promise.resolve(false);
  }

  root.SynapseMedia = { get, putBlob, setTranscript, setError, requestPersistence };
})(window);
