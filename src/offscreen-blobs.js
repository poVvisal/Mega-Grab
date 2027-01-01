/**
 * Mega Grab — Offscreen Blob & Direct-Folder Save Helper (Chrome MV3)
 *
 * Loaded alongside CrossPilot inside html/offscreen.html.
 * Receives streamed binary chunks over runtime.Port ("lgh-save-blob-offscreen"):
 * 1. If the user connected a Direct Save Folder (File System Access API handle
 *    in IndexedDB with granted readwrite permission), streams chunks directly
 *    into <pickedFolder>/{video,audio,docs}/<file> (or <pickedFolder>/<file>),
 *    completely bypassing Chrome's "Ask where to save" dialog.
 * 2. Otherwise, assembles an extension-origin Blob URL via URL.createObjectURL
 *    and delegates silent chrome.downloads.download({ saveAs: false }) to background.js.
 */

(() => {
  "use strict";

  const INIT_GUARD = Symbol.for("lgh:offscreen-blobs-initialized");
  if (globalThis[INIT_GUARD]) return;
  globalThis[INIT_GUARD] = true;

  const api = globalThis.browser ?? globalThis.chrome;
  if (!api?.runtime) return;

  function base64ToUint8Array(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function inferFolder(folderHint, fileName = "", mime = "") {
    if (folderHint === "video" || folderHint === "audio" || folderHint === "images" || folderHint === "docs") {
      return folderHint;
    }
    if (folderHint === "image" || folderHint === "photo") {
      return "images";
    }
    if (folderHint === "document" || folderHint === "file") {
      return "docs";
    }
    const lowerName = String(fileName || "").toLowerCase();
    const lowerMime = String(mime || "").toLowerCase();
    if (/\.(?:mp4|m4v|webm|mov|mkv|ts|avi|3gp|vtt|srt)$/.test(lowerName) || lowerMime.startsWith("video/")) {
      return "video";
    }
    if (/\.(?:mp3|m4a|ogg|oga|opus|aac|wav|flac)$/.test(lowerName) || lowerMime.startsWith("audio/")) {
      return "audio";
    }
    if (/\.(?:jpe?g|png|webp|gif|avif|heic|heif|bmp|svg|ico|tiff?)$/.test(lowerName) || lowerMime.startsWith("image/")) {
      return "images";
    }
    return "docs";
  }

  async function tryOpenDirectWritable(fileName, folderHint, mime, organizeFolders) {
    const fsHelper = globalThis.__LGH_FS__;
    if (!fsHelper) return null;
    try {
      const rootHandle = await fsHelper.getSavedDirHandle();
      if (!rootHandle) return null;
      const perm = await rootHandle.queryPermission?.({ mode: "readwrite" });
      if (perm !== "granted") return null;

      let targetDir = rootHandle;
      let subFolder = "";
      if (organizeFolders !== false) {
        subFolder = inferFolder(folderHint, fileName, mime);
        targetDir = await rootHandle.getDirectoryHandle(subFolder, { create: true });
      }
      const fileHandle = await fsHelper.resolveUniqueFileHandle(targetDir, fileName);
      const writable = await fileHandle.createWritable();
      const rootName = String(rootHandle.name || "mega-grab");
      const finalName = String(fileHandle.name || fsHelper.sanitizeLeafName(fileName));
      const savedPath = subFolder ? `${rootName}/${subFolder}/${finalName}` : `${rootName}/${finalName}`;
      return {
        writable,
        finalName,
        folder: subFolder || inferFolder(folderHint, finalName, mime),
        savedPath,
      };
    } catch {
      return null;
    }
  }

  api.runtime.onConnect.addListener((port) => {
    if (port.name !== "lgh-save-blob-offscreen") return;

    let saveId = "";
    let fileName = "download";
    let folder = "";
    let mime = "application/octet-stream";
    let organizeFolders = true;
    let expectedSize = 0;
    let chunks = [];
    let totalBytes = 0;
    let directSession = null;
    let closed = false;

    const safePost = (payload) => {
      if (closed) return;
      try {
        port.postMessage(payload);
      } catch {
        closed = true;
      }
    };

    const abortDirectWritable = () => {
      if (!directSession?.writable) return;
      const w = directSession.writable;
      directSession = null;
      try { w.abort()?.catch?.(() => {}); } catch {}
    };

    port.onDisconnect.addListener(() => {
      closed = true;
      chunks = [];
      abortDirectWritable();
    });

    port.onMessage.addListener(async (msg) => {
      if (!msg || typeof msg.type !== "string" || closed) return;

      if (msg.type === "start") {
        saveId = String(msg.saveId || "");
        fileName = String(msg.fileName || "download");
        folder = String(msg.folder || "");
        mime = String(msg.mime || "application/octet-stream");
        organizeFolders = msg.organizeFolders !== false;
        expectedSize = typeof msg.expectedSize === "number" && msg.expectedSize > 0 ? msg.expectedSize : 0;
        chunks = [];
        totalBytes = 0;
        abortDirectWritable();
        directSession = await tryOpenDirectWritable(fileName, folder, mime, organizeFolders);
        safePost({ type: "started", saveId, mode: directSession ? "direct-fs" : "downloads" });
        return;
      }

      if (msg.type === "chunk") {
        try {
          if (typeof msg.b64 === "string" && msg.b64.length > 0) {
            const bytes = base64ToUint8Array(msg.b64);
            totalBytes += bytes.byteLength;
            if (directSession?.writable) {
              await directSession.writable.write(bytes);
            } else {
              chunks.push(bytes);
            }
          }
          safePost({ type: "ack", saveId, seq: msg.seq });
        } catch (err) {
          chunks = [];
          abortDirectWritable();
          safePost({ type: "done", saveId, ok: false, error: err?.message || "Chunk write failed" });
        }
        return;
      }

      if (msg.type === "end") {
        const finalExpected =
          typeof msg.expectedSize === "number" && msg.expectedSize > 0
            ? msg.expectedSize
            : expectedSize;
        if (finalExpected > 0 && totalBytes !== finalExpected) {
          chunks = [];
          abortDirectWritable();
          safePost({
            type: "done",
            saveId,
            ok: false,
            error: `Incomplete blob transfer (${totalBytes}/${finalExpected} bytes)`,
          });
          return;
        }
        if (directSession?.writable) {
          const session = directSession;
          directSession = null;
          try {
            await session.writable.close();
            api.runtime.sendMessage({
              type: "lgh:record-recent-download",
              entry: {
                fileName: session.finalName,
                path: session.savedPath,
                folder: session.folder,
                mime,
                size: totalBytes,
                mode: "direct-fs",
              },
            })?.catch?.(() => {});
            safePost({ type: "done", saveId, ok: true, mode: "direct-fs", path: session.savedPath });
          } catch (err) {
            try { await session.writable.abort(); } catch {}
            safePost({ type: "done", saveId, ok: false, error: err?.message || "Direct folder close failed" });
          }
          return;
        }

        let blobUrl = "";
        try {
          const blob = new Blob(chunks, { type: mime || "application/octet-stream" });
          chunks = [];
          blobUrl = URL.createObjectURL(blob);

          const res = await api.runtime.sendMessage({
            type: "lgh:download-blob-url",
            blobUrl,
            fileName,
            folder,
            mime,
            size: totalBytes,
          });

          if (!res?.ok) {
            URL.revokeObjectURL(blobUrl);
            safePost({ type: "done", saveId, ok: false, error: res?.error || "Download rejected" });
            return;
          }

          safePost({ type: "done", saveId, ok: true, downloadId: res.downloadId, path: res.path || "", mode: "downloads" });
        } catch (err) {
          chunks = [];
          if (blobUrl) {
            try { URL.revokeObjectURL(blobUrl); } catch {}
          }
          safePost({ type: "done", saveId, ok: false, error: err?.message || "Blob download failed" });
        }
      }
    });
  });

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "lgh:revoke-offscreen-blob" && typeof msg.blobUrl === "string") {
      try {
        URL.revokeObjectURL(msg.blobUrl);
      } catch {
        // Ignore revoke errors
      }
      sendResponse?.({ ok: true });
      return false;
    }
    return false;
  });
})();
