/**
 * Mega Grab — Background Service Worker / Event Page
 *
 * Responsibilities:
 * 1. Strictly opt-in domain allowlist (*.domain.com matching) & user settings.
 * 2. Dynamic document_start content script registration for allowlisted domains.
 * 3. Immediate injection into cross-origin embedded player iframes inside allowlisted tabs.
 * 4. Per-tab stream & download task registry relayed between child iframes, top-page UI, and popup.
 * 5. Streaming CORS & Referer bypass proxy (replaces GM_xmlhttpRequest via declarativeNetRequest).
 */

(() => {
  "use strict";

  const api = globalThis.browser ?? globalThis.chrome;
  const rawActionApi = api?.action ?? api?.browserAction ?? null;
  const lghSetBadgeText = rawActionApi?.setBadgeText?.bind(rawActionApi) ?? null;
  const lghSetBadgeBg = rawActionApi?.setBadgeBackgroundColor?.bind(rawActionApi) ?? null;

  // Guard toolbar icon, title, popup, and global badge before loading bundled
  // YouTube Downloader / CrossPilot runtimes so they cannot overwrite our unified UI.
  for (const ns of [globalThis.chrome?.action, globalThis.chrome?.browserAction, globalThis.browser?.browserAction]) {
    if (typeof ns === "object" && ns) {
      const noop = () => Promise.resolve();
      try {
        ns.setIcon = noop;
        ns.setTitle = noop;
        ns.setPopup = noop;
        const origBadge = ns.setBadgeText?.bind(ns);
        if (origBadge) {
          ns.setBadgeText = (details) => {
            if (!details || details.tabId === undefined) return Promise.resolve();
            return origBadge(details);
          };
        }
      } catch {}
    }
  }

  // Block bundled CrossPilot / Addoncrop runtimes from registering uninstall survey URLs
  // or opening unsolicited welcome/installed/recommendations tabs.
  for (const rt of [globalThis.chrome?.runtime, globalThis.browser?.runtime]) {
    if (typeof rt === "object" && rt && typeof rt.setUninstallURL === "function") {
      try {
        rt.setUninstallURL("")?.catch?.(() => {});
        rt.setUninstallURL = (_url, cb) => {
          if (typeof cb === "function") cb();
          return Promise.resolve();
        };
      } catch {}
    }
  }
  const BLOCKED_VENDOR_TAB_RE = /^https?:\/\/([^/]*\.)?(crosspilot\.io|addoncrop\.com|crxemulator\.com)\//i;
  for (const tabsNs of [globalThis.chrome?.tabs, globalThis.browser?.tabs]) {
    if (typeof tabsNs === "object" && tabsNs && typeof tabsNs.create === "function") {
      try {
        const origCreate = tabsNs.create.bind(tabsNs);
        tabsNs.create = (createProps, cb) => {
          const url = String(createProps?.url || "");
          if (BLOCKED_VENDOR_TAB_RE.test(url)) {
            if (typeof cb === "function") cb(undefined);
            return Promise.resolve(undefined);
          }
          return cb ? origCreate(createProps, cb) : origCreate(createProps);
        };
      } catch {}
    }
  }

  let crosspilotLoaded = false;
  if (typeof globalThis.importScripts === "function") {
    try {
      globalThis.importScripts("shared/ledger.js", "shared/bridge-protocol.js", "bridge-client.js");
    } catch {}
    try {
      globalThis.importScripts("js/crosspilot-bg.js");
      crosspilotLoaded = true;
    } catch (err) {
      console.warn("[LGH] Failed to load embedded CrossPilot runtime:", err);
    }
  }

  const BUNDLE_REV_KEY = "lgh_yt_bundle_rev";
  const BUNDLE_REV = "1.0.7-firefox-compat";

  async function ensureBundledYouTubeInstalled() {
    if (!crosspilotLoaded) return;
    try {
      const existing = await api.storage.local.get(["__APP_FILES__", BUNDLE_REV_KEY]);
      if (existing?.__APP_FILES__ && existing?.[BUNDLE_REV_KEY] === BUNDLE_REV) return;
      const res = await fetch(api.runtime.getURL("bundled/youtube-downloader-files.json"));
      if (!res.ok) return;
      const files = await res.json();
      await api.storage.local.remove(["__APP_COMPILED_PAGES__", "__APP_COMPILED_DATA__"]);
      await api.storage.local.set({ __APP_FILES__: files, [BUNDLE_REV_KEY]: BUNDLE_REV });
      await api.storage.sync.set({
        __APP_DATA__: {
          name: "YouTube Downloader",
          appId: "file",
          source: "file",
          updateUrl: null,
          uninstallUrl: null,
          installedAt: Date.now(),
          updatedAt: Date.now(),
        },
      });
      api.runtime.reload?.();
    } catch (err) {
      console.warn("[LGH] Failed to seed bundled YouTube Downloader:", err);
    }
  }

  if (crosspilotLoaded) {
    api.runtime?.onInstalled?.addListener?.(() => {
      ensureBundledYouTubeInstalled();
    });
    ensureBundledYouTubeInstalled();
  }

  const STORAGE_KEYS = {
    ALLOWED_DOMAINS: "lgh_allowed_domains",
    THEME: "lgh_theme",
    SETTINGS: "lgh_settings",
    RECENT_DOWNLOADS: "lgh_recent_downloads",
  };

  const MAX_RECENT_DOWNLOADS = 20;

  const DEFAULT_SETTINGS = {
    prefetchEnabled: true,
    remuxMp4: true,
    downloadSubtitles: true,
    organizeFolders: true,
    autoSave: true,
    embedMetadata: true,
    stripSdh: false,
    filenameTemplate: "{title}.{ext}",
    bridgeSaveDir: "",
  };

  const SCRIPT_IDS = ["lgh-isolated", "lgh-main"];

  // Common 2-level public suffixes so enabling www.site.co.uk covers *.site.co.uk (not *.co.uk)
  const TWO_PART_SLDS = new Set([
    "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk",
    "com.au", "net.au", "org.au", "edu.au",
    "co.jp", "ne.jp", "or.jp", "ac.jp",
    "com.br", "net.br", "org.br",
    "com.mx", "co.kr", "or.kr",
    "com.tw", "org.tw", "com.hk", "com.sg",
    "co.nz", "net.nz", "org.nz",
    "co.in", "net.in", "org.in",
    "com.tr", "com.vn", "co.id", "com.my", "com.ph",
    "co.za", "com.ar", "com.co", "com.pe", "com.ua",
  ]);

  let cachedAllowedDomains = [];
  let cachedSettings = { ...DEFAULT_SETTINGS };
  let cachedTheme = null;
  let cachedRecentDownloads = [];
  let stateLoadedPromise = null;
  let syncScriptsChain = Promise.resolve();

  // Per-tab ephemeral state: tabId -> { topUrl, allowed, streams: Map, tasks: Map }
  const tabRegistry = new Map();

  // Short-lived download route registry for zero-copy mega-grab/{video,audio,docs}/ sorting
  const pendingDownloadRoutes = [];
  const ROUTE_TTL_MS = 45000;

  function inferMediaFolder(folderHint, fileName = "", mime = "") {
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

  function registerDownloadRoute({ url = "", fileName = "", folder = "" } = {}) {
    const now = Date.now();
    for (let i = pendingDownloadRoutes.length - 1; i >= 0; i--) {
      if (now - pendingDownloadRoutes[i].createdAt > ROUTE_TTL_MS) {
        pendingDownloadRoutes.splice(i, 1);
      }
    }
    const resolvedFolder = inferMediaFolder(folder, fileName);
    pendingDownloadRoutes.push({
      url: String(url || ""),
      fileName: String(fileName || ""),
      folder: resolvedFolder,
      createdAt: now,
    });
    if (pendingDownloadRoutes.length > 80) {
      pendingDownloadRoutes.splice(0, pendingDownloadRoutes.length - 80);
    }
  }

  function consumeDownloadRoute(item) {
    const now = Date.now();
    const itemUrl = String(item?.url || "");
    const itemBase = String(item?.filename || "").split(/[\\/]/).pop() || "";

    // Match by exact blob/resource URL first (collision-free for concurrent batch downloads)
    if (itemUrl) {
      const idx = pendingDownloadRoutes.findIndex(
        (r) => r.url && r.url === itemUrl && now - r.createdAt <= ROUTE_TTL_MS
      );
      if (idx >= 0) return pendingDownloadRoutes.splice(idx, 1)[0];
    }

    // Secondary match by exact basename
    if (itemBase) {
      const idx = pendingDownloadRoutes.findIndex(
        (r) => r.fileName && r.fileName === itemBase && now - r.createdAt <= ROUTE_TTL_MS
      );
      if (idx >= 0) return pendingDownloadRoutes.splice(idx, 1)[0];
    }

    return null;
  }

  function sanitizeDownloadLeaf(rawName = "download") {
    const rawBase = String(rawName || "download").split(/[\\/]/).pop() || "download";
    return rawBase.replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_").replace(/^\.+/, "") || "download";
  }

  function buildDownloadFilename(fileName = "download", folderHint = "", mime = "") {
    const safeLeaf = sanitizeDownloadLeaf(fileName);
    if (cachedSettings.organizeFolders === false) {
      return safeLeaf;
    }
    const folder = inferMediaFolder(folderHint, safeLeaf, mime);
    return `mega-grab/${folder}/${safeLeaf}`;
  }

  const activeBlobDownloads = new Map();
  let offscreenCreatingPromise = null;
  const BLOB_REVOKE_FALLBACK_MS = 10 * 60 * 1000;

  function revokeTrackedBlob(downloadId) {
    const entry = activeBlobDownloads.get(downloadId);
    if (!entry) return;
    activeBlobDownloads.delete(downloadId);
    clearTimeout(entry.timer);
    if (entry.inOffscreen) {
      try {
        api.runtime.sendMessage({
          type: "lgh:revoke-offscreen-blob",
          blobUrl: entry.blobUrl,
        })?.catch?.(() => {});
      } catch {}
    } else {
      try {
        URL.revokeObjectURL(entry.blobUrl);
      } catch {}
    }
  }

  if (api.downloads?.onChanged?.addListener) {
    api.downloads.onChanged.addListener((delta) => {
      if (!delta || typeof delta.id !== "number") return;
      const state = delta.state?.current;
      if (state === "complete" || state === "interrupted") {
        revokeTrackedBlob(delta.id);
      }
    });
  }

  async function ensureOffscreenDocument() {
    if (!api.offscreen?.createDocument) return false;
    const offscreenUrl = api.runtime.getURL("html/offscreen.html");

    const hasExisting = async () => {
      if (typeof api.runtime.getContexts === "function") {
        try {
          const contexts = await api.runtime.getContexts({
            contextTypes: ["OFFSCREEN_DOCUMENT"],
          });
          if (Array.isArray(contexts) && contexts.length > 0) return true;
        } catch {}
      }
      if (typeof api.offscreen.hasDocument === "function") {
        try {
          if (await api.offscreen.hasDocument()) return true;
        } catch {}
      }
      return false;
    };

    if (await hasExisting()) return true;
    if (offscreenCreatingPromise) return offscreenCreatingPromise;

    offscreenCreatingPromise = (async () => {
      try {
        const reasons = [
          api.offscreen.Reason?.BLOBS || "BLOBS",
          api.offscreen.Reason?.IFRAME_SCRIPTING || "IFRAME_SCRIPTING",
        ];
        await api.offscreen.createDocument({
          url: offscreenUrl,
          reasons,
          justification: "Create extension-origin blob URLs for silent folder downloads and sandboxed iframe support.",
        });
        return true;
      } catch {
        // CrossPilot or another concurrent caller may have created it simultaneously
        return await hasExisting();
      } finally {
        offscreenCreatingPromise = null;
      }
    })();

    return offscreenCreatingPromise;
  }

  async function recordRecentDownload(entry = {}) {
    await ensureStateLoaded();
    const proto = globalThis.__LGH_BRIDGE_PROTO__;
    const cleanEntry = proto?.stripSecretsFromRecord ? proto.stripSecretsFromRecord(entry) : entry;
    const safeLeaf = sanitizeDownloadLeaf(cleanEntry.fileName || "download");
    const folder = inferMediaFolder(cleanEntry.folder || "", safeLeaf, cleanEntry.mime || "");
    const rawPath = String(cleanEntry.path || "").trim();
    const displayPath = rawPath || (cachedSettings.organizeFolders !== false ? `mega-grab/${folder}/${safeLeaf}` : safeLeaf);
    const mode = cleanEntry.mode === "direct-fs" ? "direct-fs" : cleanEntry.mode === "bridge" ? "bridge" : "downloads";
    const item = {
      id: `rd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      fileName: safeLeaf,
      path: displayPath,
      folder,
      size: typeof cleanEntry.size === "number" && Number.isFinite(cleanEntry.size) && cleanEntry.size > 0 ? cleanEntry.size : 0,
      mode,
      downloadId: typeof cleanEntry.downloadId === "number" ? cleanEntry.downloadId : null,
      savedAt: typeof cleanEntry.savedAt === "number" ? cleanEntry.savedAt : Date.now(),
    };
    cachedRecentDownloads = [item, ...cachedRecentDownloads].slice(0, MAX_RECENT_DOWNLOADS);
    try {
      await api.storage.local.set({ [STORAGE_KEYS.RECENT_DOWNLOADS]: cachedRecentDownloads });
    } catch {
      // Ignore storage write failures
    }
    return item;
  }

  async function startSilentBlobDownload({ blobUrl, fileName = "download", folder = "", mime = "", size = 0, inOffscreen = false }) {
    await ensureStateLoaded();
    if (!blobUrl || !api.downloads?.download) {
      throw new Error("downloads.download API unavailable");
    }
    const targetFilename = buildDownloadFilename(fileName, folder, mime);
    const downloadId = await api.downloads.download({
      url: blobUrl,
      filename: targetFilename,
      saveAs: false,
      conflictAction: "uniquify",
    });
    if (typeof downloadId === "number") {
      const timer = setTimeout(() => revokeTrackedBlob(downloadId), BLOB_REVOKE_FALLBACK_MS);
      activeBlobDownloads.set(downloadId, { blobUrl, inOffscreen, timer });
    }
    recordRecentDownload({
      fileName,
      path: targetFilename,
      folder,
      mime,
      size,
      mode: "downloads",
      downloadId: typeof downloadId === "number" ? downloadId : null,
    }).catch(() => {});
    return { downloadId, path: targetFilename };
  }

  if (api.downloads?.onDeterminingFilename?.addListener) {
    api.downloads.onDeterminingFilename.addListener((item, suggest) => {
      const route = consumeDownloadRoute(item);
      if (!route || !cachedSettings.organizeFolders) return;

      const safeLeaf = sanitizeDownloadLeaf(item.filename || route.fileName || "download");
      const folder = inferMediaFolder(route.folder, safeLeaf, item.mime);
      const targetPath = `mega-grab/${folder}/${safeLeaf}`;
      suggest({
        filename: targetPath,
        conflictAction: "uniquify",
      });
      recordRecentDownload({
        fileName: safeLeaf,
        path: targetPath,
        folder,
        mime: item.mime || "",
        size: typeof item.fileSize === "number" && item.fileSize > 0 ? item.fileSize : 0,
        mode: "downloads",
        downloadId: typeof item.id === "number" ? item.id : null,
      }).catch(() => {});
    });
  }

  // Dynamic DNR session rule ID allocator (10000..899999)
  let nextDnrRuleId = 10000;

  // =========================================================================
  // DOMAIN NORMALIZATION & ALLOWLIST MATCHING
  // =========================================================================

  function isHttpUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return false;
    return rawUrl.startsWith("https://") || rawUrl.startsWith("http://");
  }

  function extractBaseDomain(rawHostname) {
    if (!rawHostname || typeof rawHostname !== "string") return "";
    let host = rawHostname.trim().toLowerCase().replace(/\.+$/, "");
    if (!host) return "";

    // IPv6 literal, IPv4 literal, or localhost / single-label intranet host
    if (host.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || !host.includes(".")) {
      return host;
    }

    if (host.startsWith("www.") && host.indexOf(".", 4) !== -1) {
      host = host.slice(4);
    }

    const parts = host.split(".");
    if (parts.length <= 2) return host;

    const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (TWO_PART_SLDS.has(lastTwo) && parts.length >= 3) {
      return `${parts[parts.length - 3]}.${lastTwo}`;
    }
    return lastTwo;
  }

  function extractDomainFromUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== "https:" && u.protocol !== "http:") return "";
      return extractBaseDomain(u.hostname);
    } catch {
      return "";
    }
  }

  function isHostnameAllowed(rawHostname, allowedList = cachedAllowedDomains) {
    if (!rawHostname || !Array.isArray(allowedList) || allowedList.length === 0) return false;
    const host = rawHostname.trim().toLowerCase().replace(/\.+$/, "");
    if (!host) return false;

    for (const entry of allowedList) {
      if (!entry) continue;
      if (host === entry || host.endsWith(`.${entry}`)) {
        return true;
      }
    }
    return false;
  }

  function isUrlAllowed(rawUrl, allowedList = cachedAllowedDomains) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== "https:" && u.protocol !== "http:") return false;
      return isHostnameAllowed(u.hostname, allowedList);
    } catch {
      return false;
    }
  }

  function buildMatchPatterns(domains) {
    const patterns = new Set();
    for (const raw of domains) {
      const domain = String(raw || "").trim().toLowerCase();
      if (!domain) continue;
      patterns.add(`*://${domain}/*`);
      // Subdomain wildcard is valid for standard DNS domains (not IPv4/IPv6/single-label)
      if (domain.includes(".") && !domain.startsWith("[") && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(domain)) {
        patterns.add(`*://*.${domain}/*`);
      }
    }
    return Array.from(patterns);
  }

  // =========================================================================
  // PERSISTENT STATE & CONTENT SCRIPT REGISTRATION
  // =========================================================================

  function ensureStateLoaded() {
    if (!stateLoadedPromise) {
      stateLoadedPromise = (async () => {
        try {
          const stored = await api.storage.local.get([
            STORAGE_KEYS.ALLOWED_DOMAINS,
            STORAGE_KEYS.SETTINGS,
            STORAGE_KEYS.THEME,
            STORAGE_KEYS.RECENT_DOWNLOADS,
          ]);
          if (Array.isArray(stored?.[STORAGE_KEYS.ALLOWED_DOMAINS])) {
            cachedAllowedDomains = Array.from(
              new Set(
                stored[STORAGE_KEYS.ALLOWED_DOMAINS]
                  .map((d) => extractBaseDomain(String(d || "")))
                  .filter(Boolean)
              )
            ).sort();
          }
          if (stored?.[STORAGE_KEYS.SETTINGS] && typeof stored[STORAGE_KEYS.SETTINGS] === "object") {
            const s = stored[STORAGE_KEYS.SETTINGS];
            cachedSettings = {
              ...DEFAULT_SETTINGS,
              prefetchEnabled: s.prefetchEnabled !== false,
              remuxMp4: s.remuxMp4 !== false,
              downloadSubtitles: s.downloadSubtitles !== false,
              organizeFolders: s.organizeFolders !== false,
              autoSave: s.autoSave !== false,
              embedMetadata: s.embedMetadata !== false,
              stripSdh: Boolean(s.stripSdh),
              filenameTemplate: typeof s.filenameTemplate === "string" && s.filenameTemplate.trim() ? s.filenameTemplate : DEFAULT_SETTINGS.filenameTemplate,
              bridgeSaveDir: typeof s.bridgeSaveDir === "string" ? s.bridgeSaveDir.trim() : "",
            };
          }
          if (stored?.[STORAGE_KEYS.THEME] === "light" || stored?.[STORAGE_KEYS.THEME] === "dark") {
            cachedTheme = stored[STORAGE_KEYS.THEME];
          }
          if (Array.isArray(stored?.[STORAGE_KEYS.RECENT_DOWNLOADS])) {
            cachedRecentDownloads = stored[STORAGE_KEYS.RECENT_DOWNLOADS].slice(0, MAX_RECENT_DOWNLOADS);
          }
        } catch {
          // Use defaults if storage read fails.
        }
      })();
    }
    return stateLoadedPromise;
  }

  function syncDynamicContentScripts() {
    syncScriptsChain = syncScriptsChain.then(async () => {
      await ensureStateLoaded();
      if (!api.scripting?.registerContentScripts) return;

      try {
        const existing = await api.scripting.getRegisteredContentScripts();
        const toRemove = existing
          .map((s) => s.id)
          .filter((id) => SCRIPT_IDS.includes(id));
        if (toRemove.length > 0) {
          await api.scripting.unregisterContentScripts({ ids: toRemove });
        }
      } catch {
        // Ignore if none were registered yet.
      }

      const matches = buildMatchPatterns(cachedAllowedDomains);
      if (matches.length === 0) return;

      try {
        await api.scripting.registerContentScripts([
          {
            id: "lgh-isolated",
            matches,
            js: ["bridge.js"],
            world: "ISOLATED",
            runAt: "document_start",
            allFrames: true,
            persistAcrossSessions: true,
          },
          {
            id: "lgh-main",
            matches,
            js: ["stream-utils.js", "shared/metadata.js", "shared/ledger.js", "shared/track-selector.js", "shared/subtitles.js", "shared/filename-template.js", "shared/bridge-protocol.js", "social/facebook.js", "social/adapters.js", "dash.js", "mp4-merge.js", "embed-extractors.js", "courses/adapters.js", "muxer.js", "engine.js", "shared/ui-core.js", "ui.js"],
            world: "MAIN",
            runAt: "document_start",
            allFrames: true,
            persistAcrossSessions: true,
          },
        ]);
      } catch (err) {
        console.warn("[LGH] registerContentScripts error:", err);
      }
    });
    return syncScriptsChain;
  }

  async function cleanupStaleSessionRules() {
    if (!api.declarativeNetRequest?.getSessionRules) return;
    try {
      const rules = await api.declarativeNetRequest.getSessionRules();
      const staleIds = rules
        .map((r) => r.id)
        .filter((id) => id >= 10000 && id < 900000);
      if (staleIds.length > 0) {
        await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: staleIds });
      }
    } catch {}
  }

  // Kick off initialization immediately on worker startup
  ensureStateLoaded().then(() => {
    syncDynamicContentScripts();
    cleanupStaleSessionRules();
  });

  api.runtime.onInstalled?.addListener(() => {
    syncDynamicContentScripts();
    cleanupStaleSessionRules();
  });

  api.runtime.onStartup?.addListener(() => {
    syncDynamicContentScripts();
    cleanupStaleSessionRules();
  });

  api.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[STORAGE_KEYS.ALLOWED_DOMAINS]) {
      const next = changes[STORAGE_KEYS.ALLOWED_DOMAINS].newValue;
      cachedAllowedDomains = Array.isArray(next)
        ? Array.from(new Set(next.map((d) => extractBaseDomain(String(d || ""))).filter(Boolean))).sort()
        : [];
      syncDynamicContentScripts();
    }
    if (changes[STORAGE_KEYS.SETTINGS]) {
      const next = changes[STORAGE_KEYS.SETTINGS].newValue;
      cachedSettings = {
        ...DEFAULT_SETTINGS,
        prefetchEnabled: next?.prefetchEnabled !== false,
        remuxMp4: next?.remuxMp4 !== false,
        downloadSubtitles: next?.downloadSubtitles !== false,
        organizeFolders: next?.organizeFolders !== false,
        autoSave: next?.autoSave !== false,
        embedMetadata: next?.embedMetadata !== false,
        stripSdh: Boolean(next?.stripSdh),
        filenameTemplate: typeof next?.filenameTemplate === "string" && next.filenameTemplate.trim() ? next.filenameTemplate : DEFAULT_SETTINGS.filenameTemplate,
        bridgeSaveDir: typeof next?.bridgeSaveDir === "string" ? next.bridgeSaveDir.trim() : "",
      };
    }
    if (changes[STORAGE_KEYS.THEME]) {
      const next = changes[STORAGE_KEYS.THEME].newValue;
      cachedTheme = next === "light" || next === "dark" ? next : null;
    }
    if (changes[STORAGE_KEYS.RECENT_DOWNLOADS]) {
      const next = changes[STORAGE_KEYS.RECENT_DOWNLOADS].newValue;
      cachedRecentDownloads = Array.isArray(next) ? next.slice(0, MAX_RECENT_DOWNLOADS) : [];
    }
  });

  // =========================================================================
  // TAB REGISTRY & CROSS-ORIGIN IFRAME INJECTION
  // =========================================================================

  function getOrCreateTabEntry(tabId) {
    let entry = tabRegistry.get(tabId);
    if (!entry) {
      entry = {
        topUrl: "",
        allowed: false,
        streams: new Map(),
        tasks: new Map(),
      };
      tabRegistry.set(tabId, entry);
    }
    return entry;
  }

  async function resolveTabAllowed(tabId, topUrlHint = "") {
    await ensureStateLoaded();
    const entry = getOrCreateTabEntry(tabId);

    if (topUrlHint) {
      entry.topUrl = topUrlHint;
      entry.allowed = isUrlAllowed(topUrlHint);
      return entry.allowed;
    }

    if (entry.topUrl) {
      entry.allowed = isUrlAllowed(entry.topUrl);
      return entry.allowed;
    }

    try {
      const tab = await api.tabs.get(tabId);
      if (tab?.url) {
        entry.topUrl = tab.url;
        entry.allowed = isUrlAllowed(tab.url);
        return entry.allowed;
      }
    } catch {}
    return false;
  }

  async function injectFrameScripts(tabId, frameId) {
    if (!api.scripting?.executeScript) return;
    const isTop = frameId === 0;
    try {
      await api.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        files: ["bridge.js"],
        world: "ISOLATED",
        injectImmediately: true,
      });
    } catch {}

    try {
      await api.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        files: isTop
          ? ["stream-utils.js", "shared/metadata.js", "shared/ledger.js", "shared/track-selector.js", "shared/subtitles.js", "shared/filename-template.js", "shared/bridge-protocol.js", "social/facebook.js", "social/adapters.js", "dash.js", "mp4-merge.js", "embed-extractors.js", "courses/adapters.js", "muxer.js", "engine.js", "shared/ui-core.js", "ui.js"]
          : ["stream-utils.js", "shared/metadata.js", "shared/track-selector.js", "shared/subtitles.js", "shared/filename-template.js", "dash.js", "mp4-merge.js", "embed-extractors.js", "muxer.js", "engine.js"],
        world: "MAIN",
        injectImmediately: true,
      });
    } catch {}
  }

  api.webNavigation?.onBeforeNavigate?.addListener(async (details) => {
    if (details.tabId < 0) return;
    if (details.frameId === 0) {
      await ensureStateLoaded();
      const entry = getOrCreateTabEntry(details.tabId);
      entry.topUrl = details.url || "";
      entry.allowed = isUrlAllowed(entry.topUrl);
      entry.streams.clear();
      entry.tasks.clear();
      updateBadge(details.tabId, 0, entry.topUrl);
    }
  });

  function isYouTubeVideoUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return false;
    try {
      const u = new URL(rawUrl);
      const h = u.hostname.toLowerCase();
      if (h !== "youtube.com" && !h.endsWith(".youtube.com")) return false;
      return (u.pathname === "/watch" && u.searchParams.has("v")) || u.pathname.startsWith("/shorts/");
    } catch {
      return false;
    }
  }

  api.tabs?.onUpdated?.addListener?.((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === "complete") {
      const entry = getOrCreateTabEntry(tabId);
      if (changeInfo.url) entry.topUrl = changeInfo.url;
      else if (tab?.url) entry.topUrl = tab.url;
      updateBadge(tabId, entry.streams.size, entry.topUrl);
    }
  });

  api.tabs?.onActivated?.addListener?.(async ({ tabId }) => {
    try {
      const tab = await api.tabs.get(tabId);
      const entry = tabRegistry.get(tabId);
      updateBadge(tabId, entry ? entry.streams.size : 0, tab?.url || "");
    } catch {}
  });

  api.webNavigation?.onCommitted?.addListener(async (details) => {
    if (details.tabId < 0) return;
    if (!isHttpUrl(details.url)) return;

    const allowed = await resolveTabAllowed(
      details.tabId,
      details.frameId === 0 ? details.url : ""
    );
    if (!allowed) return;

    // Ensures immediate injection for cross-origin embedded player iframes
    // (and acts as a safe idempotent fallback for top-level frames).
    injectFrameScripts(details.tabId, details.frameId);
  });

  api.tabs?.onRemoved?.addListener((tabId) => {
    tabRegistry.delete(tabId);
  });

  // =========================================================================
  // STREAM & TASK BROADCAST HELPERS
  // =========================================================================

  function serializeStreams(entry) {
    return Array.from(entry.streams.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function serializeTasks(entry) {
    return Array.from(entry.tasks.values());
  }

  function notifyTopFrame(tabId, payload) {
    try {
      api.tabs.sendMessage(tabId, payload, { frameId: 0 })?.catch?.(() => {});
    } catch {}
  }

  function notifyPopup(payload) {
    try {
      api.runtime.sendMessage(payload)?.catch?.(() => {});
    } catch {}
  }

  function updateBadge(tabId, streamCount, urlHint = "") {
    if (!lghSetBadgeText) return;
    try {
      const entry = tabRegistry.get(tabId);
      const url = urlHint || entry?.topUrl || "";
      const total = streamCount > 0 ? streamCount : (isYouTubeVideoUrl(url) ? 1 : 0);
      const text = total > 0 ? String(total) : "";
      lghSetBadgeText({ tabId, text })?.catch?.(() => {});
      if (total > 0 && lghSetBadgeBg) {
        lghSetBadgeBg({ tabId, color: "#2563eb" })?.catch?.(() => {});
      }
    } catch {}
  }

  // =========================================================================
  // STREAMING CORS & REFERER PROXY (PORT-BASED)
  // =========================================================================

  function bytesToBase64(bytes) {
    const CHUNK = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
    }
    return btoa(parts.join(""));
  }

  async function installTemporaryRefererRule(targetUrl, refererUrl, userAgent = "") {
    if (!api.declarativeNetRequest?.updateSessionRules) return null;
    if (!refererUrl && !userAgent) return null;
    let targetOriginPrefix = "";
    let refererOrigin = "";
    try {
      const tUrl = new URL(targetUrl);
      if (tUrl.protocol !== "https:" && tUrl.protocol !== "http:") return null;
      targetOriginPrefix = `${tUrl.origin}/`;
      if (refererUrl) {
        refererOrigin = new URL(refererUrl).origin;
      }
    } catch {
      return null;
    }

    const ruleId = nextDnrRuleId++;
    if (nextDnrRuleId >= 900000) nextDnrRuleId = 10000;

    const requestHeaders = [];
    if (refererUrl) {
      requestHeaders.push({ header: "Referer", operation: "set", value: refererUrl });
    } else if (userAgent) {
      requestHeaders.push({ header: "Referer", operation: "remove" });
    }
    if (refererOrigin && refererOrigin !== "null") {
      requestHeaders.push({ header: "Origin", operation: "set", value: refererOrigin });
    } else if (userAgent) {
      requestHeaders.push({ header: "Origin", operation: "remove" });
    }
    if (userAgent) {
      requestHeaders.push({ header: "User-Agent", operation: "set", value: userAgent });
    }

    const baseRule = {
      id: ruleId,
      priority: 100,
      action: {
        type: "modifyHeaders",
        requestHeaders,
      },
      condition: {
        urlFilter: targetOriginPrefix,
        tabIds: [-1],
        resourceTypes: ["xmlhttprequest", "other"],
      },
    };

    try {
      await api.declarativeNetRequest.updateSessionRules({ addRules: [baseRule] });
      return ruleId;
    } catch {
      // Fallback without tabIds if the browser rejects tabIds in session rules
      try {
        const fallbackRule = {
          ...baseRule,
          condition: {
            urlFilter: targetOriginPrefix,
            resourceTypes: ["xmlhttprequest", "other"],
          },
        };
        await api.declarativeNetRequest.updateSessionRules({ addRules: [fallbackRule] });
        return ruleId;
      } catch {
        return null;
      }
    }
  }

  async function removeTemporaryRefererRule(ruleId) {
    if (!ruleId || !api.declarativeNetRequest?.updateSessionRules) return;
    try {
      await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
    } catch {}
  }

  function base64ToUint8Array(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  // Silent blob-save Port handler:
  // - Firefox MV2: handles chunks directly in background page (DOM URL.createObjectURL is native)
  // - Chrome MV3: relays content-script Port ("lgh-save-blob") to offscreen.html ("lgh-save-blob-offscreen"),
  //   because Chrome MV3 content scripts cannot connect directly to offscreen documents.
  api.runtime.onConnect?.addListener((port) => {
    if (port.name !== "lgh-save-blob") return;

    // Chrome MV3 service worker relay -> offscreen.html
    if (typeof URL?.createObjectURL !== "function") {
      let offPort = null;
      let closed = false;
      let pendingToOffscreen = [];

      const safePostClient = (payload) => {
        if (closed) return;
        try {
          port.postMessage(payload);
        } catch {
          closed = true;
        }
      };

      const cleanup = () => {
        closed = true;
        pendingToOffscreen = [];
        if (offPort) {
          const p = offPort;
          offPort = null;
          try { p.disconnect(); } catch {}
        }
      };

      port.onDisconnect.addListener(cleanup);

      port.onMessage.addListener((msg) => {
        if (closed) return;
        if (offPort) {
          try {
            offPort.postMessage(msg);
          } catch (err) {
            safePostClient({ type: "done", saveId: msg?.saveId || "", ok: false, error: err?.message || "Offscreen post failed" });
            cleanup();
          }
        } else {
          pendingToOffscreen.push(msg);
        }
      });

      (async () => {
        try {
          const ready = await ensureOffscreenDocument();
          if (closed) return;
          if (!ready) {
            const first = pendingToOffscreen[0];
            safePostClient({ type: "done", saveId: first?.saveId || "", ok: false, error: "Offscreen document unavailable" });
            cleanup();
            return;
          }

          offPort = api.runtime.connect({ name: "lgh-save-blob-offscreen" });
          offPort.onMessage.addListener((msg) => {
            safePostClient(msg);
          });
          offPort.onDisconnect.addListener(() => {
            if (!closed) {
              safePostClient({ type: "done", saveId: "", ok: false, error: "Offscreen port disconnected" });
              cleanup();
            }
          });

          const queued = pendingToOffscreen;
          pendingToOffscreen = [];
          for (const msg of queued) {
            if (closed || !offPort) break;
            offPort.postMessage(msg);
          }
        } catch (err) {
          if (!closed) {
            const first = pendingToOffscreen[0];
            safePostClient({ type: "done", saveId: first?.saveId || "", ok: false, error: err?.message || "Offscreen relay failed" });
            cleanup();
          }
        }
      })();
      return;
    }

    // Firefox MV2 native background page receiver
    let saveId = "";
    let fileName = "download";
    let folder = "";
    let mime = "application/octet-stream";
    let expectedSize = 0;
    let totalBytes = 0;
    let chunks = [];
    let closed = false;

    const safePost = (payload) => {
      if (closed) return;
      try {
        port.postMessage(payload);
      } catch {
        closed = true;
      }
    };

    port.onDisconnect.addListener(() => {
      closed = true;
      chunks = [];
    });

    port.onMessage.addListener(async (msg) => {
      if (!msg || typeof msg.type !== "string" || closed) return;

      if (msg.type === "start") {
        saveId = String(msg.saveId || "");
        fileName = String(msg.fileName || "download");
        folder = String(msg.folder || "");
        mime = String(msg.mime || "application/octet-stream");
        expectedSize = typeof msg.expectedSize === "number" && msg.expectedSize > 0 ? msg.expectedSize : 0;
        totalBytes = 0;
        chunks = [];
        safePost({ type: "started", saveId });
        return;
      }

      if (msg.type === "chunk") {
        try {
          if (typeof msg.b64 === "string" && msg.b64.length > 0) {
            const bytes = base64ToUint8Array(msg.b64);
            totalBytes += bytes.byteLength;
            chunks.push(bytes);
          }
          safePost({ type: "ack", saveId, seq: msg.seq });
        } catch (err) {
          chunks = [];
          safePost({ type: "done", saveId, ok: false, error: err?.message || "Chunk decode failed" });
        }
        return;
      }

      if (msg.type === "end") {
        let blobUrl = "";
        try {
          const finalExpected =
            typeof msg.expectedSize === "number" && msg.expectedSize > 0
              ? msg.expectedSize
              : expectedSize;
          if (finalExpected > 0 && totalBytes !== finalExpected) {
            chunks = [];
            safePost({
              type: "done",
              saveId,
              ok: false,
              error: `Incomplete blob transfer (${totalBytes}/${finalExpected} bytes)`,
            });
            return;
          }
          const blob = new Blob(chunks, { type: mime || "application/octet-stream" });
          chunks = [];
          blobUrl = URL.createObjectURL(blob);
          const result = await startSilentBlobDownload({
            blobUrl,
            fileName,
            folder,
            mime,
            size: blob.size,
            inOffscreen: false,
          });
          safePost({ type: "done", saveId, ok: true, downloadId: result.downloadId, path: result.path });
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

  api.runtime.onConnect?.addListener((port) => {
    if (port.name !== "lgh-proxy-stream") return;

    const controller = new AbortController();
    let disconnected = false;

    port.onDisconnect.addListener(() => {
      disconnected = true;
      controller.abort();
    });

    const safePost = (msg) => {
      if (disconnected) return;
      try {
        port.postMessage(msg);
      } catch {
        disconnected = true;
        controller.abort();
      }
    };

    port.onMessage.addListener(async (msg) => {
      if (msg?.type === "abort") {
        controller.abort();
        return;
      }
      if (msg?.type !== "fetch") return;

      const { url, referer, responseType = "arraybuffer", headers = {} } = msg;
      const ruleId = await installTemporaryRefererRule(url, referer);

      try {
        const fetchHeaders = new Headers();
        for (const [k, v] of Object.entries(headers || {})) {
          if (v !== undefined && v !== null) fetchHeaders.set(k, String(v));
        }

        let res;
        try {
          res = await fetch(url, {
            method: "GET",
            headers: fetchHeaders,
            credentials: "include",
            cache: "no-store",
            signal: controller.signal,
          });
        } catch (firstErr) {
          if (controller.signal.aborted) throw firstErr;
          res = await fetch(url, {
            method: "GET",
            headers: fetchHeaders,
            credentials: "omit",
            cache: "no-store",
            signal: controller.signal,
          });
        }

        if (!res.ok) {
          safePost({
            type: "error",
            status: res.status,
            message: `HTTP ${res.status}`,
          });
          return;
        }

        const contentType = res.headers.get("Content-Type") || "";
        const contentRange = res.headers.get("Content-Range") || "";
        const declaredLength = parseInt(res.headers.get("Content-Length") || "0", 10) || 0;

        if (responseType === "text") {
          const text = await res.text();
          safePost({
            type: "text",
            status: res.status,
            contentType,
            text,
          });
          return;
        }

        safePost({
          type: "meta",
          status: res.status,
          contentType,
          contentRange,
          total: declaredLength,
        });

        const STREAM_SLICE = 1536 * 1024; // 1.5 MB binary slices (~2 MB base64)
        if (res.body && res.body.getReader) {
          const reader = res.body.getReader();
          let loaded = 0;
          let carry = new Uint8Array(0);

          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (disconnected || controller.signal.aborted) {
              try { await reader.cancel(); } catch {}
              return;
            }
            loaded += value.byteLength;

            let combined;
            if (carry.byteLength > 0) {
              combined = new Uint8Array(carry.byteLength + value.byteLength);
              combined.set(carry, 0);
              combined.set(value, carry.byteLength);
            } else {
              combined = value;
            }

            let offset = 0;
            while (combined.byteLength - offset >= STREAM_SLICE) {
              const slice = combined.subarray(offset, offset + STREAM_SLICE);
              safePost({
                type: "chunk",
                b64: bytesToBase64(slice),
                byteLength: slice.byteLength,
                loaded,
                total: declaredLength,
              });
              offset += STREAM_SLICE;
            }
            carry = combined.slice(offset);
          }

          if (carry.byteLength > 0) {
            safePost({
              type: "chunk",
              b64: bytesToBase64(carry),
              byteLength: carry.byteLength,
              loaded,
              total: declaredLength,
            });
          }
          safePost({ type: "end", loaded, total: declaredLength || loaded });
        } else {
          const ab = await res.arrayBuffer();
          const u8 = new Uint8Array(ab);
          for (let offset = 0; offset < u8.byteLength; offset += STREAM_SLICE) {
            const slice = u8.subarray(offset, Math.min(u8.byteLength, offset + STREAM_SLICE));
            safePost({
              type: "chunk",
              b64: bytesToBase64(slice),
              byteLength: slice.byteLength,
              loaded: Math.min(u8.byteLength, offset + STREAM_SLICE),
              total: u8.byteLength,
            });
          }
          safePost({ type: "end", loaded: u8.byteLength, total: u8.byteLength });
        }
      } catch (err) {
        if (!disconnected) {
          safePost({
            type: "error",
            aborted: controller.signal.aborted,
            message: err?.message || String(err),
          });
        }
      } finally {
        await removeTemporaryRefererRule(ruleId);
      }
    });
  });

  // =========================================================================
  // RUNTIME MESSAGE ROUTER (BRIDGE <-> TOP UI <-> POPUP)
  // =========================================================================

  api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === "LGH_LICENSE_RESPONSE") {
      const tabId = sender.tab?.id ?? -1;
      const latestStream = tabId >= 0 ? serializeStreams(getOrCreateTabEntry(tabId))[0] : null;
      const payload = {
        type: "DOWNLOAD_REQUEST",
        url: msg.url || latestStream?.url || "",
        title: msg.title || latestStream?.pageTitle || sender.tab?.title || "video",
        licenseResponseB64: msg.payload,
        keyMaterial: [],
      };

      try {
        api.runtime.sendNativeMessage("com.megagrab.cdm", payload, (resp) => {
          if (api.runtime.lastError) {
            console.error("[NM]", api.runtime.lastError.message);
          } else {
            console.log("[NM] host response:", resp);
          }
        });
      } catch (e) {
        console.error("[NM] sendNativeMessage failed:", e);
      }
      return false;
    }

    if (!msg || typeof msg.type !== "string" || !msg.type.startsWith("lgh:")) return false;

    (async () => {
      await ensureStateLoaded();

      // 1. Content script frame initialization handshake
      if (msg.type === "lgh:frame-init") {
        const tabId = sender.tab?.id ?? -1;
        const frameId = sender.frameId ?? 0;
        if (tabId < 0) {
          sendResponse({ allowed: false });
          return;
        }
        const topUrl = frameId === 0 ? (sender.tab?.url || msg.frameUrl || "") : (sender.tab?.url || "");
        const allowed = await resolveTabAllowed(tabId, topUrl);
        const entry = getOrCreateTabEntry(tabId);
        sendResponse({
          allowed,
          tabId,
          frameId,
          isTop: frameId === 0,
          theme: cachedTheme,
          settings: cachedSettings,
          bridgeStatus: frameId === 0 ? (globalThis.__LGH_BRIDGE_CLIENT__?.getStatus?.() || null) : null,
          streams: frameId === 0 ? serializeStreams(entry) : [],
          tasks: frameId === 0 ? serializeTasks(entry) : [],
        });
        return;
      }

      // 2. Stream detected or updated by engine.js in any frame
      if (msg.type === "lgh:stream-upsert") {
        const tabId = sender.tab?.id ?? -1;
        const frameId = sender.frameId ?? 0;
        if (tabId < 0 || !msg.stream?.streamId) {
          sendResponse({ ok: false });
          return;
        }
        const allowed = await resolveTabAllowed(tabId, sender.tab?.url || "");
        if (!allowed) {
          sendResponse({ ok: false });
          return;
        }

        const entry = getOrCreateTabEntry(tabId);
        const globalStreamKey = `${frameId}:${msg.stream.streamId}`;
        const existing = entry.streams.get(globalStreamKey);

        const record = {
          ...msg.stream,
          streamKey: globalStreamKey,
          frameId,
          frameHost: (() => {
            try { return new URL(msg.stream.frameUrl || sender.url || "").hostname; } catch { return ""; }
          })(),
          pageTitle: sender.tab?.title || msg.stream.pageTitle || "video",
          updatedAt: existing?.updatedAt || Date.now(),
        };

        entry.streams.set(globalStreamKey, record);
        const streams = serializeStreams(entry);
        const badgeCount = streams.filter((s) => {
          const cat = s.mediaCategory || (s.kind === "attachment" ? "file" : "video");
          if (cat === "file") return true;
          if (Number(s.durationSec) > 30) return true;
          const est = Number(s.estimatedBytes) || 0;
          if (est <= 0) return true;
          return cat === "audio" ? est >= 4 * 1024 * 1024 : est >= 10 * 1024 * 1024;
        }).length;
        updateBadge(tabId, badgeCount);

        notifyTopFrame(tabId, { type: "lgh:streams-changed", streams });
        notifyPopup({ type: "lgh:popup-streams-changed", tabId, streams });
        sendResponse({ ok: true });
        return;
      }

      // 3. Download task progress / state update from owning frame -> top UI & popup
      if (msg.type === "lgh:task-upsert") {
        const tabId = sender.tab?.id ?? -1;
        const frameId = sender.frameId ?? 0;
        if (tabId < 0 || !msg.task?.taskId) {
          sendResponse({ ok: false });
          return;
        }
        const entry = getOrCreateTabEntry(tabId);
        const taskRecord = {
          ...msg.task,
          ownerFrameId: frameId,
        };
        entry.tasks.set(taskRecord.taskId, taskRecord);

        // Keep task map bounded
        if (entry.tasks.size > 25) {
          for (const [k, v] of entry.tasks) {
            if (v.finished) {
              entry.tasks.delete(k);
              if (entry.tasks.size <= 20) break;
            }
          }
        }

        notifyTopFrame(tabId, { type: "lgh:task-updated", task: taskRecord });
        notifyPopup({ type: "lgh:popup-task-updated", tabId, task: taskRecord });
        sendResponse({ ok: true });
        return;
      }

      // 4. Dismiss / clear finished task(s) from top UI or popup
      if (msg.type === "lgh:task-dismiss") {
        const tabId = sender.tab?.id ?? msg.tabId ?? -1;
        if (tabId >= 0) {
          const entry = getOrCreateTabEntry(tabId);
          if (msg.clearFinished) {
            for (const [k, v] of Array.from(entry.tasks.entries())) {
              if (v.finished) entry.tasks.delete(k);
            }
          } else if (msg.taskId) {
            entry.tasks.delete(msg.taskId);
          }
          const tasks = serializeTasks(entry);
          notifyTopFrame(tabId, { type: "lgh:tasks-changed", tasks });
          notifyPopup({ type: "lgh:popup-tasks-changed", tabId, tasks });
        }
        sendResponse({ ok: true });
        return;
      }

      // 5. Start download command (from top-page UI or toolbar popup) -> routed to owning frameId
      if (msg.type === "lgh:trigger-download") {
        const tabId = msg.tabId ?? sender.tab?.id ?? -1;
        if (tabId < 0) {
          sendResponse({ ok: false, error: "No active tab" });
          return;
        }
        const entry = getOrCreateTabEntry(tabId);
        let targetStream = msg.streamKey ? entry.streams.get(msg.streamKey) : null;
        if (!targetStream) {
          const all = serializeStreams(entry);
          targetStream = all[0] || null;
        }
        if (!targetStream) {
          sendResponse({ ok: false, error: "No stream detected yet" });
          return;
        }

        const taskId = `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        try {
          await api.tabs.sendMessage(
            tabId,
            {
              type: "lgh:exec-download",
              taskId,
              streamKey: targetStream.streamKey,
              streamId: targetStream.streamId,
              variantId: msg.variantId || null,
              includeAudio: msg.includeAudio !== false,
              downloadSubtitle: Boolean(msg.downloadSubtitle),
              subtitleUrl: msg.subtitleUrl || null,
              subtitleLang: msg.subtitleLang || "",
              subtitleExt: msg.subtitleExt || "vtt",
              queued: Boolean(msg.queued),
              pageTitle: msg.customTitle || targetStream.mediaTitle || sender.tab?.title || targetStream.pageTitle || "video",
            },
            { frameId: targetStream.frameId }
          );
          sendResponse({ ok: true, taskId });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || "Target video frame closed" });
        }
        return;
      }

      // 6b. Player command (PiP, screenshot, A-B loop) -> routed to owning frameId
      if (msg.type === "lgh:player-cmd") {
        const tabId = sender.tab?.id ?? -1;
        if (tabId < 0 || !msg.action) {
          sendResponse({ ok: false });
          return;
        }
        const entry = getOrCreateTabEntry(tabId);
        let targetFrameId = typeof msg.frameId === "number" ? msg.frameId : -1;
        if (targetFrameId < 0) {
          const firstStream = entry.streams.values().next().value;
          targetFrameId = typeof firstStream?.frameId === "number" ? firstStream.frameId : 0;
        }
        try {
          const res = await api.tabs.sendMessage(
            tabId,
            {
              type: "lgh:exec-player-cmd",
              action: msg.action,
              loopFrom: msg.loopFrom,
              loopTo: msg.loopTo,
              active: msg.active,
            },
            { frameId: targetFrameId }
          );
          sendResponse(res || { ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || "Player frame unavailable" });
        }
        return;
      }

      // 6c. Pause / Resume running download(s) -> routed to owning frameId
      if (msg.type === "lgh:pause-download" || msg.type === "lgh:resume-download") {
        const tabId = msg.tabId ?? sender.tab?.id ?? -1;
        if (tabId >= 0 && msg.taskId) {
          const entry = getOrCreateTabEntry(tabId);
          const task = entry.tasks.get(msg.taskId);
          const targetFrameId = typeof task?.ownerFrameId === "number" ? task.ownerFrameId : 0;
          try {
            await api.tabs.sendMessage(
              tabId,
              {
                type: msg.type === "lgh:pause-download" ? "lgh:exec-pause" : "lgh:exec-resume",
                taskId: msg.taskId,
              },
              { frameId: targetFrameId }
            );
          } catch {}
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "lgh:pause-all" || msg.type === "lgh:resume-all") {
        const tabId = msg.tabId ?? sender.tab?.id ?? -1;
        if (tabId >= 0) {
          const entry = getOrCreateTabEntry(tabId);
          const wantPause = msg.type === "lgh:pause-all";
          for (const task of entry.tasks.values()) {
            if (task.finished) continue;
            if (wantPause && (task.state === "downloading" || task.state === "preparing" || task.state === "queued")) {
              const targetFrameId = typeof task.ownerFrameId === "number" ? task.ownerFrameId : 0;
              api.tabs.sendMessage(tabId, { type: "lgh:exec-pause", taskId: task.taskId }, { frameId: targetFrameId })?.catch?.(() => {});
            } else if (!wantPause && task.state === "paused") {
              const targetFrameId = typeof task.ownerFrameId === "number" ? task.ownerFrameId : 0;
              api.tabs.sendMessage(tabId, { type: "lgh:exec-resume", taskId: task.taskId }, { frameId: targetFrameId })?.catch?.(() => {});
            }
          }
        }
        sendResponse({ ok: true });
        return;
      }

      // 6. Cancel running download -> routed to owning frameId or Local Bridge
      if (msg.type === "lgh:cancel-download") {
        const tabId = msg.tabId ?? sender.tab?.id ?? -1;
        if (tabId >= 0 && msg.taskId) {
          const entry = getOrCreateTabEntry(tabId);
          const task = entry.tasks.get(msg.taskId);
          if (task?.engine === "re" || String(msg.taskId).startsWith("re_")) {
            globalThis.__LGH_BRIDGE_CLIENT__?.cancelTask?.(msg.taskId);
            if (task && !task.finished) {
              const updated = { ...task, state: "cancelled", finished: true, error: "" };
              entry.tasks.set(msg.taskId, updated);
              notifyTopFrame(tabId, { type: "lgh:task-updated", task: updated });
              notifyPopup({ type: "lgh:popup-task-updated", tabId, task: updated });
            }
          } else {
            const targetFrameId = typeof task?.ownerFrameId === "number" ? task.ownerFrameId : 0;
            try {
              await api.tabs.sendMessage(
                tabId,
                { type: "lgh:exec-cancel", taskId: msg.taskId },
                { frameId: targetFrameId }
              );
            } catch {}
          }
        }
        sendResponse({ ok: true });
        return;
      }

      // 6d. Local Bridge (N_m3u8DL-RE) health check
      if (msg.type === "lgh:bridge-ping") {
        const client = globalThis.__LGH_BRIDGE_CLIENT__;
        if (!client) {
          sendResponse({ ok: false, connected: false, code: "BRIDGE_CLIENT_MISSING", error: "Bridge client not loaded." });
          return;
        }
        const status = await client.ping();
        const tabId = msg.tabId ?? sender.tab?.id ?? -1;
        if (tabId >= 0) {
          notifyTopFrame(tabId, { type: "lgh:bridge-status", status });
        }
        notifyPopup({ type: "lgh:popup-bridge-status", status });
        sendResponse(status);
        return;
      }

      // 6e. Local Bridge (N_m3u8DL-RE) download dispatch (keys kept in memory only, never persisted)
      if (msg.type === "lgh:bridge-download") {
        const client = globalThis.__LGH_BRIDGE_CLIENT__;
        const proto = globalThis.__LGH_BRIDGE_PROTO__;
        if (!client || !proto) {
          sendResponse({ ok: false, code: "BRIDGE_CLIENT_MISSING", error: "Bridge client unavailable." });
          return;
        }
        const tabId = msg.tabId ?? sender.tab?.id ?? -1;
        const entry = tabId >= 0 ? getOrCreateTabEntry(tabId) : null;
        const targetStream = (entry && msg.streamKey) ? entry.streams.get(msg.streamKey) : null;

        let targetUrl = String(msg.url || "").trim();
        if (!targetUrl && targetStream) {
          if (msg.variantId && Array.isArray(targetStream.variants)) {
            const matched = targetStream.variants.find((v) => v.id === msg.variantId);
            if (matched?.url) targetUrl = matched.url;
          }
          if (!targetUrl) targetUrl = targetStream.url || targetStream.masterUrl || "";
        }
        if (!targetUrl) {
          sendResponse({ ok: false, code: "MISSING_URL", error: "Stream URL unavailable." });
          return;
        }

        const rawTitle = msg.customTitle || targetStream?.mediaTitle || sender.tab?.title || targetStream?.pageTitle || "mega-grab-video";
        const safeSaveName = proto.toSafeSaveName(rawTitle, "mega-grab-video");
        const headers = {
          ...(targetStream?.requestHeaders || {}),
          ...(msg.headers && typeof msg.headers === "object" ? msg.headers : {}),
        };
        if (!headers.Referer && !headers.referer && (targetStream?.pageUrl || entry?.topUrl)) {
          headers.Referer = targetStream?.pageUrl || entry.topUrl;
        }

        let validated;
        try {
          validated = proto.validateDownloadRequest({
            url: targetUrl,
            headers,
            keyMaterial: msg.keyMaterial || "",
            saveName: safeSaveName,
            options: {
              saveDir: cachedSettings.bridgeSaveDir || "",
              remuxMp4: cachedSettings.remuxMp4 !== false,
              downloadSubtitles: typeof msg.downloadSubtitle === "boolean"
                ? msg.downloadSubtitle
                : cachedSettings.downloadSubtitles !== false,
            },
          });
        } catch (err) {
          sendResponse({ ok: false, code: "INVALID_REQUEST", error: err?.message || "Invalid bridge download request." });
          return;
        }

        const taskId = `re_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const startedAt = Date.now();
        const pushTask = (patch) => {
          if (!entry) return;
          const prev = entry.tasks.get(taskId) || {
            taskId,
            engine: "re",
            streamKey: targetStream?.streamKey || msg.streamKey || "",
            streamId: targetStream?.streamId || "",
            fileName: safeSaveName,
            pageTitle: rawTitle,
            state: "queued",
            progress: 0,
            downloadedBytes: 0,
            totalBytes: 0,
            doneSegments: 0,
            totalSegments: 0,
            speedText: "",
            etaText: "",
            finished: false,
            error: "",
            errorCode: "",
            startedAt,
            ownerFrameId: 0,
          };
          const next = { ...prev, ...patch };
          entry.tasks.set(taskId, next);
          notifyTopFrame(tabId, { type: "lgh:task-updated", task: next });
          notifyPopup({ type: "lgh:popup-task-updated", tabId, task: next });
        };

        pushTask({ state: "queued", progress: 0 });

        const dispatchRes = client.dispatchDownload(
          { ...validated, taskId },
          (ev) => {
            if (!ev || typeof ev !== "object") return;
            if (ev.type === proto.MSG_TYPES.ACK) {
              pushTask({ state: ev.queued ? "queued" : "preparing" });
              return;
            }
            if (ev.type === proto.MSG_TYPES.PROGRESS) {
              const pct = typeof ev.percent === "number" && Number.isFinite(ev.percent)
                ? Math.max(0, Math.min(100, Math.round(ev.percent)))
                : undefined;
              const nextState = ev.phase === "remuxing" ? "remuxing" : "downloading";
              pushTask({
                state: nextState,
                ...(pct !== undefined ? { progress: pct, percent: pct } : {}),
                ...(ev.speedText ? { speedText: ev.speedText } : {}),
                ...(ev.etaText ? { etaText: ev.etaText } : {}),
                ...(typeof ev.doneSegments === "number" ? { doneSegments: ev.doneSegments } : {}),
                ...(typeof ev.totalSegments === "number" ? { totalSegments: ev.totalSegments } : {}),
              });
              return;
            }
            if (ev.type === proto.MSG_TYPES.BINARY_NOT_FOUND) {
              const errMsg = ev.message || "N_m3u8DL-RE binary not found. See bridge/bin/README.md.";
              pushTask({
                state: "failed",
                finished: true,
                errorCode: proto.MSG_TYPES.BINARY_NOT_FOUND,
                error: errMsg,
              });
              const status = client.getStatus();
              if (tabId >= 0) notifyTopFrame(tabId, { type: "lgh:bridge-status", status });
              notifyPopup({ type: "lgh:popup-bridge-status", status });
              return;
            }
            if (ev.type === proto.MSG_TYPES.DONE) {
              const ok = ev.exitCode === 0 || ev.ok === true;
              if (ok) {
                pushTask({ state: "completed", progress: 100, percent: 100, finished: true, error: "", errorCode: "" });
                const safeMeta = proto.stripSecretsFromRecord({
                  fileName: ev.fileName || safeSaveName,
                  path: ev.outputPath || (cachedSettings.bridgeSaveDir ? `${cachedSettings.bridgeSaveDir}/${safeSaveName}` : `mega-grab/video/${safeSaveName}`),
                  folder: "video",
                  size: typeof ev.size === "number" ? ev.size : 0,
                  mode: "bridge",
                });
                recordRecentDownload(safeMeta);
                globalThis.__LGH_LEDGER__?.defaultLedger?.recordReceipt?.(proto.stripSecretsFromRecord({
                  url: validated.url,
                  variant: msg.variantId || "re",
                  fileName: safeMeta.fileName,
                  size: safeMeta.size,
                  platform: "bridge",
                  status: "completed",
                }))?.catch?.(() => {});
              } else {
                const errMsg = proto.redactString(ev.message || `N_m3u8DL-RE exited with code ${ev.exitCode ?? "unknown"}`);
                pushTask({ state: "failed", finished: true, errorCode: ev.code || "PROCESS_FAILED", error: errMsg });
              }
              return;
            }
            if (ev.type === proto.MSG_TYPES.ERROR) {
              const isCancelled = ev.code === "CANCELLED";
              const errMsg = isCancelled ? "" : proto.redactString(ev.message || "Bridge download error");
              pushTask({
                state: isCancelled ? "cancelled" : "failed",
                finished: true,
                errorCode: ev.code || "BRIDGE_ERROR",
                error: errMsg,
              });
            }
          }
        );

        if (!dispatchRes.ok) {
          pushTask({
            state: "failed",
            finished: true,
            errorCode: dispatchRes.code || "BRIDGE_NOT_INSTALLED",
            error: dispatchRes.error || "Local Bridge host is not installed.",
          });
          const status = client.getStatus();
          if (tabId >= 0) notifyTopFrame(tabId, { type: "lgh:bridge-status", status });
          notifyPopup({ type: "lgh:popup-bridge-status", status });
          sendResponse({ ok: false, taskId, code: dispatchRes.code, error: dispatchRes.error });
          return;
        }

        sendResponse({ ok: true, taskId });
        return;
      }

      // 6f. Local Bridge cancel
      if (msg.type === "lgh:bridge-cancel") {
        const res = globalThis.__LGH_BRIDGE_CLIENT__?.cancelTask?.(msg.taskId) || { ok: false };
        sendResponse(res);
        return;
      }

      // 7. Popup state query
      if (msg.type === "lgh:popup-get-state") {
        const tab = (await api.tabs.query({ active: true, currentWindow: true }).catch(() => []))?.[0];
        const tabId = tab?.id ?? -1;
        const tabUrl = tab?.url || "";
        const supported = isHttpUrl(tabUrl);
        const baseDomain = supported ? extractDomainFromUrl(tabUrl) : "";
        const enabled = supported ? isUrlAllowed(tabUrl) : false;
        const entry = tabId >= 0 ? getOrCreateTabEntry(tabId) : null;

        sendResponse({
          tabId,
          tabUrl,
          tabTitle: tab?.title || "",
          supported,
          baseDomain,
          enabled,
          allowedDomains: cachedAllowedDomains,
          settings: cachedSettings,
          theme: cachedTheme,
          bridgeStatus: globalThis.__LGH_BRIDGE_CLIENT__?.getStatus?.() || null,
          recentDownloads: cachedRecentDownloads,
          streams: entry ? serializeStreams(entry) : [],
          tasks: entry ? serializeTasks(entry) : [],
        });
        return;
      }

      // 8. Popup toggle domain allowlist (with optional auto-reload)
      if (msg.type === "lgh:popup-set-domain") {
        const domain = extractBaseDomain(msg.domain || "");
        if (!domain) {
          sendResponse({ ok: false, error: "Invalid domain" });
          return;
        }
        const set = new Set(cachedAllowedDomains);
        if (msg.enabled) set.add(domain);
        else set.delete(domain);

        cachedAllowedDomains = Array.from(set).sort();
        await api.storage.local.set({ [STORAGE_KEYS.ALLOWED_DOMAINS]: cachedAllowedDomains });
        await syncDynamicContentScripts();

        if (typeof msg.reloadTabId === "number" && msg.reloadTabId >= 0) {
          const entry = getOrCreateTabEntry(msg.reloadTabId);
          entry.streams.clear();
          entry.tasks.clear();
          updateBadge(msg.reloadTabId, 0);
          try {
            await api.tabs.reload(msg.reloadTabId);
          } catch {}
        }

        sendResponse({ ok: true, allowedDomains: cachedAllowedDomains });
        return;
      }

      // 9. Settings update (RAM Prefetch / Auto-MP4 Remux / Download Subtitles / Folder Sorting / Auto-save / Bridge Save Dir)
      if (msg.type === "lgh:popup-set-settings") {
        const patch = msg.settings || {};
        cachedSettings = {
          ...cachedSettings,
          prefetchEnabled: Object.hasOwn(patch, "prefetchEnabled")
            ? patch.prefetchEnabled !== false
            : cachedSettings.prefetchEnabled,
          remuxMp4: Object.hasOwn(patch, "remuxMp4")
            ? patch.remuxMp4 !== false
            : cachedSettings.remuxMp4,
          downloadSubtitles: Object.hasOwn(patch, "downloadSubtitles")
            ? patch.downloadSubtitles !== false
            : cachedSettings.downloadSubtitles,
          organizeFolders: Object.hasOwn(patch, "organizeFolders")
            ? patch.organizeFolders !== false
            : cachedSettings.organizeFolders,
          autoSave: Object.hasOwn(patch, "autoSave")
            ? patch.autoSave !== false
            : cachedSettings.autoSave,
          bridgeSaveDir: Object.hasOwn(patch, "bridgeSaveDir")
            ? String(patch.bridgeSaveDir || "").trim()
            : (cachedSettings.bridgeSaveDir || ""),
        };
        await api.storage.local.set({ [STORAGE_KEYS.SETTINGS]: cachedSettings });
        sendResponse({ ok: true, settings: cachedSettings });
        return;
      }

      // 10. Register upcoming blob/file download route for mega-grab/{video,audio,docs}/ sorting
      if (msg.type === "lgh:register-download-route") {
        registerDownloadRoute({
          url: msg.url || "",
          fileName: msg.fileName || "",
          folder: msg.folder || "",
        });
        sendResponse({ ok: true, organizeFolders: cachedSettings.organizeFolders });
        return;
      }

      // 11. Prepare silent save receiver (Chrome MV3 offscreen; Firefox uses native manual save)
      if (msg.type === "lgh:prepare-silent-download") {
        if (!api.downloads?.download) {
          sendResponse({ ok: false, error: "downloads API unavailable" });
          return;
        }
        if (!api.offscreen?.createDocument) {
          sendResponse({ ok: false, error: "Manual browser save used on Firefox" });
          return;
        }
        const ready = await ensureOffscreenDocument();
        sendResponse(
          ready
            ? {
                ok: true,
                portName: "lgh-save-blob",
                organizeFolders: cachedSettings.organizeFolders !== false,
              }
            : { ok: false, error: "Offscreen document unavailable" }
        );
        return;
      }

      // 12. Start silent chrome.downloads.download from extension-origin offscreen blob URL
      if (msg.type === "lgh:download-blob-url") {
        try {
          const result = await startSilentBlobDownload({
            blobUrl: msg.blobUrl || "",
            fileName: msg.fileName || "download",
            folder: msg.folder || "",
            mime: msg.mime || "",
            size: typeof msg.size === "number" ? msg.size : 0,
            inOffscreen: true,
          });
          sendResponse({ ok: true, downloadId: result.downloadId, path: result.path });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || "downloads.download failed" });
        }
        return;
      }

      // 13. Record / clear / reveal recent downloads & Download Ledger
      if (msg.type === "lgh:ledger-check") {
        const ledger = globalThis.__LGH_LEDGER__?.defaultLedger;
        if (!ledger) {
          sendResponse({ ok: true, results: {} });
          return;
        }
        const results = await ledger.checkBatch(msg.items || []);
        sendResponse({ ok: true, results });
        return;
      }

      if (msg.type === "lgh:ledger-record") {
        const ledger = globalThis.__LGH_LEDGER__?.defaultLedger;
        const receipt = ledger ? await ledger.recordReceipt(msg.entry || {}) : null;
        sendResponse({ ok: Boolean(receipt), receipt });
        return;
      }

      if (msg.type === "lgh:ledger-export") {
        const ledger = globalThis.__LGH_LEDGER__?.defaultLedger;
        const json = ledger ? await ledger.exportLedger() : "{}";
        sendResponse({ ok: true, json });
        return;
      }

      if (msg.type === "lgh:ledger-import") {
        const ledger = globalThis.__LGH_LEDGER__?.defaultLedger;
        try {
          const res = ledger ? await ledger.importLedger(msg.json) : { imported: 0 };
          sendResponse({ ok: true, ...res });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || "Import failed" });
        }
        return;
      }

      if (msg.type === "lgh:record-recent-download") {
        const item = await recordRecentDownload(msg.entry || {});
        sendResponse({ ok: true, item });
        return;
      }

      if (msg.type === "lgh:clear-recent-downloads") {
        cachedRecentDownloads = [];
        try {
          await api.storage.local.set({ [STORAGE_KEYS.RECENT_DOWNLOADS]: [] });
        } catch {}
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "lgh:show-download") {
        if (typeof msg.downloadId === "number" && api.downloads?.show) {
          try {
            api.downloads.show(msg.downloadId);
            sendResponse({ ok: true });
            return;
          } catch {}
        }
        sendResponse({ ok: false });
        return;
      }

      sendResponse({ ok: false });
    })();

    return true; // Keep sendResponse channel open for async handler
  });
})();
