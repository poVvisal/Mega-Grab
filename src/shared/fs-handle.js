/**
 * Mega Grab — Shared File System Access Handle Store
 *
 * Persists a single user-chosen FileSystemDirectoryHandle in extension-origin
 * IndexedDB so offscreen-blobs.js, popup.js, and folder-picker.js share it.
 * Enables silent direct-to-folder writes that bypass Chrome's global
 * "Ask where to save each file before downloading" setting.
 */

(() => {
  "use strict";

  const DB_NAME = "lgh_direct_folder_db";
  const STORE_NAME = "handles";
  const HANDLE_KEY = "saveDir";

  function isSupported() {
    return typeof globalThis.showDirectoryPicker === "function" || typeof globalThis.FileSystemDirectoryHandle === "function";
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
    });
  }

  async function getSavedDirHandle() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function setSavedDirHandle(handle) {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(handle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Failed to store folder handle"));
    });
  }

  async function clearSavedDirHandle() {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(HANDLE_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore clear errors
    }
  }

  async function getDirHandleStatus() {
    const supported = isSupported();
    if (!supported) {
      return { supported: false, hasHandle: false, name: "", granted: false };
    }
    const handle = await getSavedDirHandle();
    if (!handle) {
      return { supported: true, hasHandle: false, name: "", granted: false };
    }
    let granted = false;
    try {
      const state = await handle.queryPermission?.({ mode: "readwrite" });
      granted = state === "granted";
    } catch {
      granted = false;
    }
    return {
      supported: true,
      hasHandle: true,
      name: String(handle.name || "Folder"),
      granted,
    };
  }

  function sanitizeLeafName(rawName = "download") {
    const base = String(rawName || "download").split(/[\\/]/).pop() || "download";
    return base.replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_").replace(/^\.+/, "") || "download";
  }

  function splitStemExt(fileName) {
    const idx = fileName.lastIndexOf(".");
    if (idx <= 0 || idx === fileName.length - 1) {
      return { stem: fileName, ext: "" };
    }
    return { stem: fileName.slice(0, idx), ext: fileName.slice(idx) };
  }

  async function fileExists(dirHandle, name) {
    try {
      await dirHandle.getFileHandle(name, { create: false });
      return true;
    } catch {
      return false;
    }
  }

  async function resolveUniqueFileHandle(dirHandle, rawName) {
    const safeLeaf = sanitizeLeafName(rawName);
    if (!(await fileExists(dirHandle, safeLeaf))) {
      return await dirHandle.getFileHandle(safeLeaf, { create: true });
    }
    const { stem, ext } = splitStemExt(safeLeaf);
    for (let i = 1; i <= 999; i++) {
      const candidate = `${stem} (${i})${ext}`;
      if (!(await fileExists(dirHandle, candidate))) {
        return await dirHandle.getFileHandle(candidate, { create: true });
      }
    }
    return await dirHandle.getFileHandle(`${stem}_${Date.now()}${ext}`, { create: true });
  }

  globalThis.__LGH_FS__ = {
    isSupported,
    getSavedDirHandle,
    setSavedDirHandle,
    clearSavedDirHandle,
    getDirHandleStatus,
    sanitizeLeafName,
    resolveUniqueFileHandle,
  };
})();
