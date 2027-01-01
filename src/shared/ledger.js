/**
 * Mega Grab — Download Ledger, Resume Checkpoints, TTL Cache & Event Bus
 *
 * Pure zero-dependency JS exposing `globalThis.__LGH_LEDGER__`.
 * Backed by IndexedDB (`mega-grab-ledger`) in browser/extension contexts with an
 * automatic in-memory Map fallback for Node.js tests and restricted frames.
 *
 * Stores:
 * - `receipts`: completed downloads keyed by `canonicalUrl::variant` (never filename)
 * - `checkpoints`: resumable HLS/DASH/batch job states across browser restarts
 * - `ttlCache`: expiring cache for signed manifests/keys (never returns expired items)
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_LEDGER__) return;

  const DB_NAME = "mega-grab-ledger";
  const DB_VERSION = 1;
  const EPHEMERAL_PARAMS = new Set([
    "token",
    "sig",
    "signature",
    "exp",
    "expires",
    "expiry",
    "oe",
    "oh",
    "policy",
    "key-pair-id",
    "x-amz-signature",
    "x-amz-credential",
    "x-amz-security-token",
    "x-amz-date",
    "x-amz-expires",
    "x-goog-signature",
    "hdnts",
    "hdnea",
    "__token__",
    "auth",
  ]);

  function canonicalizeUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return "";
    try {
      const u = new URL(rawUrl);
      const kept = [];
      for (const [k, v] of u.searchParams.entries()) {
        if (!EPHEMERAL_PARAMS.has(k.toLowerCase())) kept.push([k, v]);
      }
      kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
      u.search = "";
      for (const [k, v] of kept) u.searchParams.append(k, v);
      u.hash = "";
      return u.href;
    } catch {
      return rawUrl.split("#")[0];
    }
  }

  function makeReceiptKey(url, variant = "default") {
    return `${canonicalizeUrl(url)}::${String(variant || "default").toLowerCase()}`;
  }

  /**
   * Creates a typed in-process event bus (`MEDIA_FOUND`, `SEGMENT_DONE`,
   * `SAVE_COMPLETE`, `DRM_DETECTED`, `LIVE_TICK`).
   */
  function createEventBus() {
    const listeners = new Map();
    return {
      on(event, fn) {
        if (typeof fn !== "function") return () => {};
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
        return () => listeners.get(event)?.delete(fn);
      },
      emit(event, payload) {
        const set = listeners.get(event);
        if (!set) return;
        for (const fn of set) {
          try { fn(payload); } catch {}
        }
      },
      clear() {
        listeners.clear();
      },
    };
  }

  /**
   * Creates a ledger store instance. Uses IndexedDB when available unless
   * `{ memoryOnly: true }` is passed.
   */
  function createLedger(opts = {}) {
    const useIdb = !opts.memoryOnly && typeof indexedDB !== "undefined";
    const memReceipts = new Map();
    const memCheckpoints = new Map();
    const memCache = new Map();
    let dbPromise = null;

    function openDb() {
      if (!useIdb) return Promise.resolve(null);
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains("receipts")) {
              const s = db.createObjectStore("receipts", { keyPath: "key" });
              s.createIndex("by_sha256", "sha256", { unique: false });
            }
            if (!db.objectStoreNames.contains("checkpoints")) {
              db.createObjectStore("checkpoints", { keyPath: "jobId" });
            }
            if (!db.objectStoreNames.contains("ttlCache")) {
              db.createObjectStore("ttlCache", { keyPath: "key" });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
      return dbPromise;
    }

    async function idbOp(storeName, mode, fn) {
      const db = await openDb();
      if (!db) return { fallback: true };
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(storeName, mode);
          const store = tx.objectStore(storeName);
          const req = fn(store);
          req.onsuccess = () => resolve({ fallback: false, value: req.result });
          req.onerror = () => resolve({ fallback: true });
        } catch {
          resolve({ fallback: true });
        }
      });
    }

    async function recordReceipt(entry) {
      if (!entry || !entry.url || entry.completed === false || entry.cancelled === true) {
        return null;
      }
      const canonicalUrl = canonicalizeUrl(entry.url);
      const variant = String(entry.variant || "default");
      const key = makeReceiptKey(canonicalUrl, variant);
      const record = {
        key,
        canonicalUrl,
        variant,
        fileName: String(entry.fileName || ""),
        size: Number(entry.size || 0),
        sha256: String(entry.sha256 || ""),
        platform: String(entry.platform || ""),
        savedAt: Number(entry.savedAt || Date.now()),
      };
      memReceipts.set(key, record);
      await idbOp("receipts", "readwrite", (s) => s.put(record));
      return record;
    }

    async function getReceipt(url, variant = "default") {
      const key = makeReceiptKey(url, variant);
      if (memReceipts.has(key)) return memReceipts.get(key);
      const res = await idbOp("receipts", "readonly", (s) => s.get(key));
      if (!res.fallback && res.value) {
        memReceipts.set(key, res.value);
        return res.value;
      }
      return null;
    }

    async function hasReceipt(url, variant = "default") {
      return Boolean(await getReceipt(url, variant));
    }

    async function checkBatch(items) {
      const out = {};
      for (const item of items || []) {
        const url = typeof item === "string" ? item : item?.url;
        const variant = typeof item === "string" ? "default" : (item?.variant || "default");
        const key = makeReceiptKey(url, variant);
        out[key] = await hasReceipt(url, variant);
      }
      return out;
    }

    async function listReceipts() {
      const res = await idbOp("receipts", "readonly", (s) => s.getAll());
      if (!res.fallback && Array.isArray(res.value)) {
        for (const r of res.value) memReceipts.set(r.key, r);
      }
      return Array.from(memReceipts.values()).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    }

    async function findBySha256(sha256) {
      if (!sha256) return null;
      for (const r of memReceipts.values()) {
        if (r.sha256 && r.sha256 === sha256) return r;
      }
      const all = await listReceipts();
      return all.find((r) => r.sha256 === sha256) || null;
    }

    async function saveCheckpoint(jobId, state) {
      if (!jobId) return null;
      const record = { jobId: String(jobId), updatedAt: Date.now(), ...state };
      memCheckpoints.set(record.jobId, record);
      await idbOp("checkpoints", "readwrite", (s) => s.put(record));
      return record;
    }

    async function loadCheckpoint(jobId) {
      const id = String(jobId || "");
      if (memCheckpoints.has(id)) return memCheckpoints.get(id);
      const res = await idbOp("checkpoints", "readonly", (s) => s.get(id));
      if (!res.fallback && res.value) {
        memCheckpoints.set(id, res.value);
        return res.value;
      }
      return null;
    }

    async function deleteCheckpoint(jobId) {
      const id = String(jobId || "");
      memCheckpoints.delete(id);
      await idbOp("checkpoints", "readwrite", (s) => s.delete(id));
    }

    async function setCache(key, value, ttlMs = 5 * 60 * 1000) {
      const record = { key: String(key), value, expiresAt: Date.now() + Math.max(1, Number(ttlMs) || 1) };
      memCache.set(record.key, record);
      await idbOp("ttlCache", "readwrite", (s) => s.put(record));
      return record;
    }

    async function getCache(key, now = Date.now()) {
      const k = String(key);
      let rec = memCache.get(k) || null;
      if (!rec) {
        const res = await idbOp("ttlCache", "readonly", (s) => s.get(k));
        if (!res.fallback && res.value) rec = res.value;
      }
      if (!rec) return null;
      if (now >= rec.expiresAt) {
        memCache.delete(k);
        await idbOp("ttlCache", "readwrite", (s) => s.delete(k));
        return null;
      }
      return rec.value;
    }

    async function exportLedger() {
      const receipts = await listReceipts();
      return JSON.stringify({
        schema: "mega-grab-ledger-v1",
        exportedAt: new Date().toISOString(),
        receipts,
      }, null, 2);
    }

    async function importLedger(jsonStr) {
      const parsed = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
      if (!parsed || !Array.isArray(parsed.receipts)) {
        throw new Error("Invalid ledger JSON format");
      }
      let imported = 0;
      for (const r of parsed.receipts) {
        if (!r?.canonicalUrl && !r?.url) continue;
        await recordReceipt({
          url: r.canonicalUrl || r.url,
          variant: r.variant || "default",
          fileName: r.fileName || "",
          size: r.size || 0,
          sha256: r.sha256 || "",
          platform: r.platform || "",
          savedAt: r.savedAt || Date.now(),
        });
        imported++;
      }
      return { imported };
    }

    return {
      recordReceipt,
      getReceipt,
      hasReceipt,
      checkBatch,
      listReceipts,
      findBySha256,
      saveCheckpoint,
      loadCheckpoint,
      deleteCheckpoint,
      setCache,
      getCache,
      exportLedger,
      importLedger,
    };
  }

  const defaultLedger = createLedger();

  globalThis.__LGH_LEDGER__ = {
    canonicalizeUrl,
    makeReceiptKey,
    createEventBus,
    createLedger,
    defaultLedger,
  };
})();
