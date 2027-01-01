/**
 * Mega Grab — MAIN World HLS In-Memory Prefetcher, Cache & Universal Downloader
 *
 * Upgraded from v4.0 Violentmonkey userscript for cross-browser Manifest V3:
 * - Intercepts fetch & XMLHttpRequest at document_start + PerformanceObserver + <video> scanner
 * - Adaptive whole-segment -> 206 Range chunked fallback prefetcher & LRU/window RAM cache
 * - Preserves googima/googlesyndication script guard, JW iframe error auto-reload, & volume memory
 * - Multi-variant HLS Master/Media + separate #EXT-X-MEDIA:TYPE=AUDIO + AES-128 + fMP4 + direct MP4/WebM
 * - Automatic TS->MP4 & dual-track fMP4 muxing (via muxer.js) + background CORS/Referer proxy fallback
 */

(function () {
  "use strict";

  const INIT_GUARD = Symbol.for("lgh:engine-initialized");
  if (window[INIT_GUARD]) return;
  window[INIT_GUARD] = true;

  const win = window;
  const CH_TO_ISOLATED = "lgh:main->iso";
  const CH_TO_MAIN = "lgh:iso->main";

  // =========================================================================
  // CONFIGURATION & RUNTIME SETTINGS
  // =========================================================================

  const CONFIG = {
    IMMEDIATE_PREFETCH_COUNT: 12,
    FORWARD_CACHE_TARGET: 50,
    MAX_CACHE_SIZE: 100,
    MAX_CACHE_BYTES: 150 * 1024 * 1024,
    MAX_CONCURRENT_PREFETCHES: 4,
    PREVIOUS_SEGMENTS_TO_KEEP: 2,
    PREFETCH_ONLY_AFTER_PLAYBACK_STARTS: true,

    SEGMENT_TIMEOUT_MS: 10000,
    SEGMENT_TIMEOUT_STEP_MS: 2000,
    SEGMENT_TIMEOUT_MAX_MS: 30000,

    ALWAYS_CHUNK: false,
    CHUNK_SIZE_BYTES: 512 * 1024,
    MAX_CONCURRENT_CHUNKS: 4,
    CHUNK_TIMEOUT_MS: 6000,
    CHUNK_TIMEOUT_STEP_MS: 2000,
    CHUNK_TIMEOUT_MAX_MS: 12000,
    CHUNK_RETRIES: 2,
    CHUNK_REQUIRE_CONFIRMED_END: true,

    DOWNLOAD_CONCURRENCY: 5,
    DEBUG: false,
  };

  let frameAllowed = true;
  let runtimeSettings = {
    prefetchEnabled: true,
    remuxMp4: true,
    autoSave: true,
    embedMetadata: true,
    stripSdh: false,
  };

  let vidSettings;

  function log(...args) {
    if (CONFIG.DEBUG) console.log("[LGH]", ...args);
  }
  function warn(...args) {
    console.warn("[LGH]", ...args);
  }
  function error(...args) {
    console.error("[LGH]", ...args);
  }

  function postToBridge(type, detail = {}) {
    window.postMessage({ __lghChannel: CH_TO_ISOLATED, type, detail }, "*");
  }

  // =========================================================================
  // PLAYBACK, STREAM REGISTRY & PREFETCH CACHE STATE
  // =========================================================================

  let currentPlaybackSegment = null;
  let currentPlaybackIndex = -1;
  let playbackStarted = false;
  let activeVideo = null;

  // Active playback playlist state (drives RAM prefetcher)
  let segments = [];
  let segmentStartTimes = [];
  let playlistDuration = 0;

  const UTILS = win.__LGH_UTILS__ || null;
  const EMBEDS = win.__LGH_EMBEDS__ || null;
  const COURSES = win.__LGH_COURSES__ || null;
  const META = win.__LGH_META__ || null;
  const SOCIAL_FB = win.__LGH_SOCIAL_FB__ || null;
  const SOCIAL = win.__LGH_SOCIAL__ || null;
  const DASH = win.__LGH_DASH__ || null;
  const MP4_MERGE = win.__LGH_MP4_MERGE__ || null;
  const TRACKS = win.__LGH_TRACKS__ || null;
  const SUBS = win.__LGH_SUBS__ || null;
  const LEDGER = win.__LGH_LEDGER__ || null;
  const TEMPLATES = win.__LGH_TEMPLATES__ || null;
  const engineBus = LEDGER?.createEventBus ? LEDGER.createEventBus() : null;
  const compiledCaptureRules = UTILS ? UTILS.compileRegexRules(UTILS.DEFAULT_CAPTURE_RULES) : [];

  // Multi-stream & multi-quality registry for downloader UI / popup
  const streamsById = new Map();          // streamId -> internal stream descriptor
  const cleanUrlToStreamId = new Map();   // cleanUrl -> streamId
  const variantCleanToMaster = new Map(); // variant cleanUrl -> { masterId, variantId }
  const hlsGroupKeyToStreamId = new Map();// hlsGroupKey -> streamId
  const seenPlaylists = new Set();
  const seenManifestHashes = new Map();   // raw text hash -> boolean (had real HTTP URL)
  const syntheticUrlsByHash = new Map();  // absolutized text hash -> synthetic URL
  const recentDirectTracks = [];          // rolling candidates for 200ms video+audio pairing
  const estimatedVariantKeys = new Set(); // `${streamId}:${variantId}` already HEAD-sampled
  const seenEmbedKeys = new Set();        // dedupe resolved iframe embeds
  const capturedHeadersByOrigin = new Map(); // origin -> allowlisted auth/token headers
  const customRefererByOrigin = new Map();   // origin -> preferred Referer (e.g. embed URL)
  const mediaTitleByCleanUrl = new Map();    // cleanUrl -> embed/course media title
  const pageSubtitles = [];                  // page/frame-level .vtt/.srt tracks attached to video streams
  const seenSubtitleUrls = new Set();

  const segmentIndex = new Map();
  const segmentCache = new Map();
  let cachedBytes = 0;
  const inFlight = new Map();
  const prefetchQueue = [];
  const queuedSegments = new Set();
  const chunkQueue = [];

  let activeRequests = 0;
  let activeChunks = 0;
  let chunkCountHint = 0;
  let segmentTimeoutMs = CONFIG.SEGMENT_TIMEOUT_MS;
  const abortStats = {};

  // Active download controllers (taskId -> AbortController)
  const activeDownloadControllers = new Map();

  // Pending proxy requests (requestId -> handler state)
  let proxyReqSeq = 0;
  const pendingProxyRequests = new Map();

  // =========================================================================
  // NATIVE PAGE REFERENCES
  // =========================================================================

  const originalAppendChild = win.Node.prototype.appendChild;
  const originalFetch = win.fetch.bind(win);
  const originalOpen = win.XMLHttpRequest.prototype.open;
  const originalSend = win.XMLHttpRequest.prototype.send;
  const originalSetRequestHeader = win.XMLHttpRequest.prototype.setRequestHeader;
  const originalJsonParse = JSON.parse;
  const originalTextDecode = typeof TextDecoder === "function" ? TextDecoder.prototype.decode : null;
  const OriginalWorker = typeof win.Worker === "function" ? win.Worker : null;
  const PageResponse = win.Response || Response;
  const PageEvent = win.Event || Event;
  const PageProgressEvent = win.ProgressEvent || ProgressEvent;

  // =========================================================================
  // PRESERVED QUIRK 1: IMA / GOOGLESYNDICATION SCRIPT GUARD
  // =========================================================================

  const SKIP_HOST_PATCHES = /(?:^|\.)(?:telegram\.org|google\.com)$/i.test(location.hostname || "");

  if (!SKIP_HOST_PATCHES) {
    win.Node.prototype.appendChild = function (node) {
      if (
        frameAllowed &&
        node &&
        node.tagName === "SCRIPT" &&
        typeof node.src === "string" &&
        (node.src.includes("pagead2.googlesyndication.com") || node.src.includes("googima.js"))
      ) {
        node.onerror = null;
        log("Script intercepted:", node.src);
      }
      return originalAppendChild.call(this, node);
    };
  }

  // =========================================================================
  // PRESERVED QUIRK 2: IFRAME DETECT & JW PLAYER ERROR AUTO-RELOAD
  // =========================================================================

  const inIframe = window.self !== window.top;

  if (inIframe) {
    const observeJwErrors = () => {
      if (!frameAllowed) return;
      const targetNode = document.body || document.documentElement;
      if (!targetNode) return;

      const observer = new MutationObserver(() => {
        if (!frameAllowed) {
          observer.disconnect();
          return;
        }
        const errorElement = document.querySelector(".jw-error-text");
        if (errorElement && errorElement.innerText.trim().length > 0) {
          warn("JW Player error detected inside iframe! Reloading frame...", errorElement.innerText);
          observer.disconnect();
          window.location.reload();
        }
      });

      observer.observe(targetNode, { childList: true, subtree: true });
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", observeJwErrors);
    } else {
      observeJwErrors();
    }
  }

  // =========================================================================
  // URL & BACKGROUND CORS/REFERER PROXY HELPERS
  // =========================================================================

  function toAbsoluteUrl(url, base = window.location.href) {
    try {
      return new URL(url, base).href;
    } catch {
      return String(url);
    }
  }

  function getCleanUrl(url) {
    try {
      const u = new URL(url, window.location.href);
      return u.origin + u.pathname;
    } catch {
      return String(url);
    }
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function isPlaylistUrl(url) {
    return /\.m3u8(?:[?#]|$)/i.test(url);
  }

  function isPlaylistContentType(ct) {
    return /mpegurl|vnd\.apple\.mpegurl/i.test(ct || "");
  }

  function isSyntheticUrl(url) {
    return Boolean(UTILS && typeof url === "string" && url.startsWith(UTILS.SYNTHETIC_ORIGIN));
  }

  function hasTemplatePlaceholder(url) {
    return /\$\{[^}]+\}|\$%7B[^%]+%7D/i.test(url);
  }

  function filterAndNormalizeUrl(url) {
    if (!url || typeof url !== "string") return null;
    if (hasTemplatePlaceholder(url)) return null;
    if (isSyntheticUrl(url)) return { action: "pass", url };
    if (!UTILS) return { action: "pass", url };
    const result = UTILS.applyCaptureRules(url, compiledCaptureRules);
    if (result.action === "block") {
      log("Blocked by capture rule:", url);
      return null;
    }
    return result;
  }

  function handleCapturedManifestText(text, sourceUrl) {
    if (!frameAllowed || !UTILS || typeof text !== "string" || !text) return;
    const format = UTILS.classifyManifest(text);
    if (format === "dash" && DASH) {
      loadDashManifest(UTILS.toHttpUrl(sourceUrl) || window.location.href, text);
      return;
    }
    if (format !== "hls") return;
    if (UTILS.isSubtitleOnlyPlaylist(text)) return;

    const httpUrl = UTILS.toHttpUrl(sourceUrl);
    if (httpUrl) {
      const filtered = filterAndNormalizeUrl(httpUrl);
      if (!filtered) return;
    }

    const rawKey = UTILS.hashText(text);
    const prevHadHttp = seenManifestHashes.get(rawKey);
    if (prevHadHttp === true || (prevHadHttp === false && !httpUrl)) return;
    seenManifestHashes.set(rawKey, Boolean(httpUrl));
    if (seenManifestHashes.size > 256) {
      const oldest = seenManifestHashes.keys().next().value;
      seenManifestHashes.delete(oldest);
    }

    const base = httpUrl || window.location.href;
    let absolutized = text;
    try {
      absolutized = UTILS.absolutizeManifest(text, base);
    } catch {}

    let targetUrl = httpUrl;
    if (!targetUrl) {
      const absKey = UTILS.hashText(absolutized);
      targetUrl = syntheticUrlsByHash.get(absKey) || null;
      if (!targetUrl) {
        targetUrl = UTILS.syntheticManifestUrl(window.location.href);
        if (!targetUrl) return;
        syntheticUrlsByHash.set(absKey, targetUrl);
      }
    }

    seenPlaylists.add(targetUrl);
    initVolumeControl();
    loadPlaylist(targetUrl, absolutized);
  }

  function scanJsonValueForMedia(rootValue) {
    if (!frameAllowed || !UTILS) return;
    if (rootValue && typeof rootValue === "object") {
      if (SOCIAL_FB && SOCIAL_FB.isFacebookHost(window.location.hostname)) {
        try {
          const fbItems = SOCIAL_FB.extractFromPayload(rootValue, "graphql", { pageUrl: window.location.href });
          if (fbItems.length) registerFacebookCandidates(fbItems);
        } catch {}
      }
      if (SOCIAL && SOCIAL.detectPlatform(window.location.hostname)) {
        try {
          const socialItems = SOCIAL.extractFromJson(window.location.hostname, rootValue, window.location.href);
          if (socialItems.length) registerSocialCandidates(socialItems);
        } catch {}
      }
    }
    const budget = { nodes: 4000 };
    const walk = (value, depth) => {
      if (budget.nodes <= 0) return;
      budget.nodes--;
      if (typeof value === "string") {
        if (value.length > UTILS.MAX_BODY_BYTES) return;
        if (UTILS.classifyManifest(value) === "hls") {
          handleCapturedManifestText(value, null);
          return;
        }
        if (UTILS.MEDIA_URL_PATH.test(value)) {
          const httpUrl = UTILS.toHttpUrl(value);
          if (httpUrl) maybeTriggerPlaylist(httpUrl);
        }
        return;
      }
      if (!value || typeof value !== "object" || depth >= 8) return;
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          if (budget.nodes <= 0) return;
          walk(value[i], depth + 1);
        }
        return;
      }
      for (const key in value) {
        if (budget.nodes <= 0) return;
        try {
          walk(value[key], depth + 1);
        } catch {}
      }
    };
    walk(rootValue, 0);
  }

  function inspectTextPayloadForMedia(text, sourceUrl, contentType = "") {
    if (!frameAllowed || !UTILS || typeof text !== "string" || !text) return;
    if (text.length > UTILS.MAX_BODY_BYTES) return;
    if (UTILS.classifyManifest(text) === "hls") {
      handleCapturedManifestText(text, sourceUrl);
      return;
    }
    if (!UTILS.MANIFEST_HINT.test(text)) return;
    const firstIdx = text.search(/\S/);
    if (firstIdx === -1) return;
    const first = text.charAt(firstIdx);
    if (first !== "{" && first !== "[") return;
    if (contentType && !/json|text\/plain|octet-stream/i.test(contentType)) return;
    try {
      const parsed = originalJsonParse(text);
      scanJsonValueForMedia(parsed);
    } catch {}
  }

  function estimateHlsStreamSize(stream, variant, media) {
    if (!UTILS || !stream || !variant || !media || !media.segments?.length) return;
    const key = `${stream.streamId}:${variant.id}`;
    if (estimatedVariantKeys.has(key)) return;
    estimatedVariantKeys.add(key);

    const sampleUrls = media.segments.slice(0, UTILS.DEFAULT_SAMPLE_COUNT);
    if (!sampleUrls.length) return;

    Promise.all(
      sampleUrls.map(async (segUrl) => {
        try {
          const res = await originalFetch(segUrl, { method: "HEAD" });
          if (!res.ok) return null;
          const cl = parseInt(res.headers.get("Content-Length") || "", 10);
          return Number.isFinite(cl) && cl > 0 ? cl : null;
        } catch {
          return null;
        }
      })
    )
      .then((samples) => {
        const est = UTILS.estimateTotalBytes(samples, media.segments.length);
        if (!est || est <= 0) return;
        variant.estimatedBytes = est;
        if (stream.variants[0]?.id === variant.id || !stream.estimatedBytes) {
          stream.estimatedBytes = est;
        }
        broadcastStream(stream);
      })
      .catch(() => {});
  }

  function recordDirectTrackCandidate(rawUrl, contentType = "", contentLength = 0) {
    if (!frameAllowed || !UTILS || !rawUrl) return;
    if (isPlaylistUrl(rawUrl) || isKnownSegment(rawUrl)) return;

    const filtered = filterAndNormalizeUrl(rawUrl);
    if (!filtered) return;
    const normalizedUrl = filtered.url;
    const wasRewritten = filtered.action === "rewrite";

    const track = UTILS.classifyDirectMediaTrack(normalizedUrl, contentType);
    if (!track) return;

    // Require >= 50 KB unless URL was explicitly rewritten from a byte-range fragment
    // or Content-Length was unknown (0).
    if (!wasRewritten && contentLength > 0 && contentLength < 50 * 1024) return;

    const clean = getCleanUrl(normalizedUrl);
    const now = Date.now();

    // Prune stale pairing candidates older than 5 seconds
    while (recentDirectTracks.length > 0 && now - recentDirectTracks[0].detectedAt > 5000) {
      recentDirectTracks.shift();
    }

    if (!recentDirectTracks.some((t) => t.cleanUrl === clean)) {
      recentDirectTracks.push({
        url: normalizedUrl,
        cleanUrl: clean,
        mediaType: track.mediaType,
        ext: track.ext,
        contentLength,
        detectedAt: now,
      });
    }

    const { pairs } = UTILS.pairTracks(recentDirectTracks, UTILS.DEFAULT_PAIR_WINDOW_MS);
    for (const pair of pairs) {
      const vClean = pair.video.cleanUrl;
      const aClean = pair.audio.cleanUrl;
      let streamId = cleanUrlToStreamId.get(vClean);
      if (!streamId) {
        streamId = `dir_${hashString(vClean)}`;
        cleanUrlToStreamId.set(vClean, streamId);
      }
      // Remove any standalone audio entry if one existed
      const oldAudioId = cleanUrlToStreamId.get(aClean);
      if (oldAudioId && oldAudioId !== streamId) {
        streamsById.delete(oldAudioId);
      }
      cleanUrlToStreamId.set(aClean, streamId);

      const existing = streamsById.get(streamId);
      const stream = {
        streamId,
        kind: "direct",
        ext: pair.video.ext || "mp4",
        directUrl: pair.video.url,
        audioUrl: pair.audio.url,
        audioExt: pair.audio.ext || "m4a",
        hasSeparateAudio: true,
        estimatedBytes: (pair.video.contentLength || 0) + (pair.audio.contentLength || 0) || existing?.estimatedBytes || 0,
        durationText: existing?.durationText || "",
      };
      streamsById.set(streamId, stream);
      broadcastStream(stream);
      return;
    }

    // Standalone direct video track (don't clutter UI with lone audio fragments unless paired)
    if (track.mediaType === "video") {
      registerDirectVideoUrl(normalizedUrl, null, contentLength);
    }
  }

  function formatDurationShort(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return "";
    const total = Math.round(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function getOriginSafe(url) {
    try { return new URL(url, window.location.href).origin; } catch { return ""; }
  }

  function rememberAllowedHeaders(url, headersObj) {
    if (!UTILS || !url || !headersObj) return;
    const filtered = UTILS.filterAllowedHeaders(headersObj);
    const keys = Object.keys(filtered);
    if (!keys.length) return;
    const origin = getOriginSafe(url);
    if (!origin) return;
    const prev = capturedHeadersByOrigin.get(origin) || {};
    capturedHeadersByOrigin.set(origin, { ...prev, ...filtered });
    if (capturedHeadersByOrigin.size > 64) {
      const oldest = capturedHeadersByOrigin.keys().next().value;
      capturedHeadersByOrigin.delete(oldest);
    }
  }

  function getForwardedHeadersForUrl(url, extraHeaders = {}) {
    const origin = getOriginSafe(url);
    const saved = origin ? capturedHeadersByOrigin.get(origin) : null;
    if (!saved) return extraHeaders || {};
    return { ...saved, ...(extraHeaders || {}) };
  }

  function getPreferredRefererForUrl(url) {
    const origin = getOriginSafe(url);
    return (origin && customRefererByOrigin.get(origin)) || window.location.href;
  }

  function proxyRequest(url, responseType, signal, onProgress, headers = {}, customReferer = null) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        return reject(new DOMException("Aborted", "AbortError"));
      }

      const requestId = `prx_${Date.now()}_${++proxyReqSeq}`;
      const chunks = [];
      let totalBytes = 0;
      let declaredTotal = 0;
      let respStatus = 200;
      let respContentRange = "";
      let settled = false;

      const onAbort = () => {
        if (settled) return;
        settled = true;
        pendingProxyRequests.delete(requestId);
        postToBridge("proxy-abort", { requestId });
        reject(new DOMException("Aborted", "AbortError"));
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const cleanup = () => {
        settled = true;
        pendingProxyRequests.delete(requestId);
        if (signal) signal.removeEventListener("abort", onAbort);
      };

      pendingProxyRequests.set(requestId, {
        handle(detail) {
          if (settled) return;
          if (detail.kind === "text") {
            cleanup();
            resolve(detail.text || "");
          } else if (detail.kind === "meta") {
            declaredTotal = detail.total || 0;
            respStatus = detail.status || 200;
            respContentRange = detail.contentRange || "";
          } else if (detail.kind === "chunk") {
            const u8 = new Uint8Array(detail.buffer);
            chunks.push(u8);
            totalBytes += u8.byteLength;
            if (onProgress) {
              onProgress(totalBytes, detail.total || declaredTotal || 0);
            }
          } else if (detail.kind === "end") {
            cleanup();
            const out = new Uint8Array(totalBytes);
            let off = 0;
            for (const c of chunks) {
              out.set(c, off);
              off += c.byteLength;
            }
            if (responseType === "arraybuffer" && respStatus === 206 && respContentRange && !Object.keys(headers || {}).some((k) => k.toLowerCase() === "range")) {
              const cr = parseContentRangeHeader(respContentRange);
              if (cr && cr.total && cr.end + 1 < cr.total) {
                (async () => {
                  try {
                    const parts = [out];
                    let cursor = cr.start + out.byteLength;
                    const CHUNK_SIZE = 4 * 1024 * 1024;
                    if (onProgress) onProgress(cursor, cr.total);
                    while (cursor < cr.total) {
                      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
                      const end = Math.min(cursor + CHUNK_SIZE - 1, cr.total - 1);
                      const partBuf = new Uint8Array(
                        await proxyRequest(url, "arraybuffer", signal, null, { ...headers, Range: `bytes=${cursor}-${end}` })
                      );
                      if (partBuf.byteLength === 0) break;
                      parts.push(partBuf);
                      cursor += partBuf.byteLength;
                      if (onProgress) onProgress(cursor, cr.total);
                    }
                    const merged = new Uint8Array(parts.reduce((s, p) => s + p.byteLength, 0));
                    let offset = 0;
                    for (const p of parts) {
                      merged.set(p, offset);
                      offset += p.byteLength;
                    }
                    resolve(merged.buffer);
                  } catch (err) {
                    reject(err);
                  }
                })();
                return;
              }
            }
            resolve(out.buffer);
          } else if (detail.kind === "error") {
            cleanup();
            if (detail.aborted || (signal && signal.aborted)) {
              reject(new DOMException("Aborted", "AbortError"));
            } else {
              reject(new Error(detail.message || "Proxy network error"));
            }
          }
        },
      });

      postToBridge("proxy-fetch", {
        requestId,
        url,
        referer: customReferer || getPreferredRefererForUrl(url),
        responseType,
        headers: getForwardedHeadersForUrl(url, headers),
      });
    });
  }

  async function fetchTextSmart(url, customReferer = null) {
    try {
      const res = await originalFetch(url, { cache: "no-cache" });
      if (res.ok) return await res.text();
    } catch {}
    try {
      const res = await originalFetch(url, { cache: "no-cache", mode: "cors", credentials: "omit" });
      if (res.ok) return await res.text();
    } catch {}
    return await proxyRequest(url, "text", null, null, {}, customReferer);
  }

  function parseContentRangeHeader(header) {
    if (!header) return null;
    const m = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(header);
    if (!m) return null;
    return {
      start: parseInt(m[1], 10),
      end: parseInt(m[2], 10),
      total: m[3] === "*" ? null : parseInt(m[3], 10),
    };
  }

  async function fetchBufferSmart(url, signal, retries = 3, onProgress = null, headers = {}) {
    const hasCustomRange = Object.keys(headers || {}).some((k) => k.toLowerCase() === "range");
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
        try {
          const fetchOpts = { signal };
          if (hasCustomRange) fetchOpts.headers = headers;
          const res = await originalFetch(url, fetchOpts);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const ct = res.headers.get("Content-Type") || "";
          if (/text\/html/i.test(ct)) throw new Error("Unexpected HTML response for media segment");

          let firstBuf;
          if (res.body && res.body.getReader) {
            const total = parseInt(res.headers.get("Content-Length") || "0", 10) || 0;
            const reader = res.body.getReader();
            const chunks = [];
            let loaded = 0;
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              chunks.push(value);
              loaded += value.byteLength;
              if (onProgress && res.status !== 206) onProgress(loaded, total);
            }
            const out = new Uint8Array(loaded);
            let off = 0;
            for (const c of chunks) {
              out.set(c, off);
              off += c.byteLength;
            }
            firstBuf = out;
          } else {
            firstBuf = new Uint8Array(await res.arrayBuffer());
          }

          // Authoritative Range-verdict check for ranged requests
          if (hasCustomRange && UTILS?.evaluateRangeResponse) {
            const rangeVal = Object.entries(headers || {}).find(([k]) => k.toLowerCase() === "range")?.[1] || "";
            const rm = /bytes=(\d+)-(\d*)/i.exec(String(rangeVal));
            const expectedStart = rm ? parseInt(rm[1], 10) : 0;
            const expectedEnd = rm && rm[2] ? parseInt(rm[2], 10) : null;
            const clHeader = res.headers.get("Content-Length");
            const cl = clHeader !== null ? parseInt(clHeader, 10) : null;
            const verdict = UTILS.evaluateRangeResponse({
              mode: "part",
              status: res.status,
              contentRange: res.headers.get("Content-Range"),
              contentLength: Number.isFinite(cl) ? cl : null,
              expectedStart,
              expectedEnd,
            });
            if (verdict.verdict === "RESTART") {
              // Server ignored Range header and sent full body; slice requested range safely if in bounds
              if (expectedEnd !== null && firstBuf.byteLength > expectedEnd) {
                const sliced = firstBuf.slice(expectedStart, expectedEnd + 1);
                if (onProgress) onProgress(sliced.byteLength, sliced.byteLength);
                return sliced.buffer;
              }
              throw new Error(`Range RESTART: ${verdict.reason}`);
            }
            if (verdict.verdict === "REJECT") {
              throw new Error(`Range REJECT: ${verdict.reason}`);
            }
          }

          // If a direct download returned 206 Partial Content without a Range request,
          // fetch the remaining chunks up to Content-Range total.
          if (!hasCustomRange && res.status === 206) {
            const cr = parseContentRangeHeader(res.headers.get("Content-Range"));
            if (cr && cr.total && cr.end + 1 < cr.total) {
              const parts = [firstBuf];
              let cursor = cr.start + firstBuf.byteLength;
              const CHUNK_SIZE = 4 * 1024 * 1024;
              if (onProgress) onProgress(cursor, cr.total);
              while (cursor < cr.total) {
                if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
                const end = Math.min(cursor + CHUNK_SIZE - 1, cr.total - 1);
                const partBuf = new Uint8Array(
                  await fetchBufferSmart(url, signal, retries, null, { Range: `bytes=${cursor}-${end}` })
                );
                if (partBuf.byteLength === 0) break;
                parts.push(partBuf);
                cursor += partBuf.byteLength;
                if (onProgress) onProgress(cursor, cr.total);
              }
              const merged = new Uint8Array(parts.reduce((s, p) => s + p.byteLength, 0));
              let offset = 0;
              for (const p of parts) {
                merged.set(p, offset);
                offset += p.byteLength;
              }
              return merged.buffer;
            }
          }

          if (onProgress) onProgress(firstBuf.byteLength, firstBuf.byteLength);
          return firstBuf.buffer;
        } catch (fetchErr) {
          if (signal && signal.aborted) throw fetchErr;
          return await proxyRequest(url, "arraybuffer", signal, onProgress, headers);
        }
      } catch (err) {
        if ((signal && signal.aborted) || err?.name === "AbortError" || attempt === retries) throw err;
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
      }
    }
  }

  // =========================================================================
  // HLS ATTRIBUTE & CRYPTO HELPERS (AES-128 + fMP4)
  // =========================================================================

  function parseAttrList(str) {
    const attrs = {};
    const re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/gi;
    let m;
    while ((m = re.exec(str)) !== null) {
      attrs[m[1].toUpperCase()] = m[3] !== undefined ? m[3] : m[2].trim();
    }
    return attrs;
  }

  function hexToBytes(hex) {
    const clean = hex.replace(/^0x/i, "").padStart(32, "0").slice(-32);
    const out = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function seqToIv(seq) {
    const iv = new Uint8Array(16);
    const view = new DataView(iv.buffer);
    view.setUint32(8, Math.floor(seq / 0x100000000));
    view.setUint32(12, seq >>> 0);
    return iv;
  }

  // =========================================================================
  // SEGMENT & RAM CACHE HELPERS
  // =========================================================================

  function getSegmentIndex(url) {
    const index = segmentIndex.get(getCleanUrl(url));
    return index === undefined ? -1 : index;
  }

  function isKnownSegment(url) {
    return getSegmentIndex(url) !== -1;
  }

  function isCached(url) {
    return segmentCache.has(url) || segmentCache.has(getCleanUrl(url));
  }

  function getCachedSegment(url) {
    return segmentCache.get(url) || segmentCache.get(getCleanUrl(url));
  }

  function cacheSegment(url, buffer) {
    if (segmentCache.has(url)) {
      cachedBytes -= segmentCache.get(url).byteLength;
    }
    segmentCache.set(url, buffer);
    cachedBytes += buffer.byteLength;
    cleanMemoryCache();
  }

  function removeCachedSegment(url) {
    const buffer = segmentCache.get(url);
    if (!buffer) return false;
    cachedBytes -= buffer.byteLength;
    segmentCache.delete(url);
    return true;
  }

  function isQueued(url) {
    return queuedSegments.has(url);
  }

  function isDownloading(url) {
    return inFlight.has(url);
  }

  function canPrefetch(url) {
    return !isCached(url) && !isDownloading(url) && !isQueued(url);
  }

  function queuePrefetch(url) {
    if (!canPrefetch(url)) return false;
    prefetchQueue.push(url);
    queuedSegments.add(url);
    return true;
  }

  function clearPrefetchQueue() {
    prefetchQueue.length = 0;
    queuedSegments.clear();
  }

  // =========================================================================
  // HLS MEDIA & MASTER PLAYLIST PARSER + STREAM REGISTRY
  // =========================================================================

  function parseMediaPlaylistText(text, baseUrl) {
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const parsedSegments = [];
    const parsedMeta = [];
    const parsedIndex = new Map();
    const parsedStartTimes = [];

    let runningTime = 0;
    let pendingDuration = 0;
    let mediaSequence = 0;
    let currentKey = null;
    let parsedInitMap = null;
    let parsedInitMapRange = null;
    let pendingByteRange = null;
    const lastByteEndByUri = new Map();
    let foundAes128 = false;
    let foundUnsupportedDrm = false;
    let isLive = !text.includes("#EXT-X-ENDLIST") && !text.includes("VOD");

    for (const line of lines) {
      if (line.startsWith("#")) {
        if (line.startsWith("#EXTINF:")) {
          const parsed = parseFloat(line.slice(8));
          pendingDuration = Number.isFinite(parsed) ? parsed : 0;
        } else if (line.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
          const parsed = parseInt(line.slice(22), 10);
          if (Number.isFinite(parsed)) mediaSequence = parsed;
        } else if (line.startsWith("#EXT-X-PLAYLIST-TYPE:")) {
          if (/VOD|EVENT/i.test(line)) isLive = false;
        } else if (line.startsWith("#EXT-X-ENDLIST")) {
          isLive = false;
        } else if (line.startsWith("#EXT-X-MAP:")) {
          const attrs = parseAttrList(line.slice(11));
          if (attrs.URI) {
            parsedInitMap = toAbsoluteUrl(attrs.URI, baseUrl);
            if (attrs.BYTERANGE) {
              const m = /^(\d+)(?:@(\d+))?$/.exec(attrs.BYTERANGE.trim());
              if (m) {
                const len = parseInt(m[1], 10);
                const off = m[2] !== undefined ? parseInt(m[2], 10) : 0;
                if (len > 0) parsedInitMapRange = { start: off, end: off + len - 1 };
              }
            }
          }
        } else if (line.startsWith("#EXT-X-BYTERANGE:")) {
          const m = /^(\d+)(?:@(\d+))?$/.exec(line.slice(17).trim());
          if (m) {
            pendingByteRange = {
              length: parseInt(m[1], 10),
              offset: m[2] !== undefined ? parseInt(m[2], 10) : null,
            };
          }
        } else if (line.startsWith("#EXT-X-KEY:")) {
          const attrs = parseAttrList(line.slice(11));
          const method = (attrs.METHOD || "").toUpperCase();
          if (method === "NONE") {
            currentKey = null;
          } else if (method === "AES-128" && attrs.URI) {
            foundAes128 = true;
            currentKey = {
              method: "AES-128",
              uri: toAbsoluteUrl(attrs.URI, baseUrl),
              iv: attrs.IV ? hexToBytes(attrs.IV) : null,
            };
          } else if (method) {
            foundUnsupportedDrm = true;
            currentKey = { method };
          }
        }
        continue;
      }

      const absoluteUrl = toAbsoluteUrl(line, baseUrl);
      const cleanUrl = getCleanUrl(absoluteUrl);
      const index = parsedSegments.length;

      let byteRange = null;
      if (pendingByteRange && pendingByteRange.length > 0) {
        const start = pendingByteRange.offset !== null
          ? pendingByteRange.offset
          : (lastByteEndByUri.get(cleanUrl) ?? 0);
        const end = start + pendingByteRange.length - 1;
        lastByteEndByUri.set(cleanUrl, end + 1);
        byteRange = { start, end };
        pendingByteRange = null;
      }

      parsedSegments.push(absoluteUrl);
      parsedMeta.push({
        url: absoluteUrl,
        key: currentKey,
        seq: mediaSequence + index,
        byteRange,
      });
      parsedStartTimes.push(runningTime);
      runningTime += pendingDuration;
      pendingDuration = 0;

      if (!parsedIndex.has(cleanUrl)) {
        parsedIndex.set(cleanUrl, index);
      }
    }

    return {
      segments: parsedSegments,
      segmentMeta: parsedMeta,
      segmentIndex: parsedIndex,
      segmentStartTimes: parsedStartTimes,
      duration: runningTime,
      initMapUrl: parsedInitMap,
      initMapRange: parsedInitMapRange,
      hasAes128: foundAes128,
      hasUnsupportedDrm: foundUnsupportedDrm,
      isLive,
    };
  }

  function parseMasterPlaylistText(text, masterUrl) {
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const audioGroups = new Map(); // groupId -> array of audio tracks
    const subtitles = [];          // #EXT-X-MEDIA:TYPE=SUBTITLES
    const variants = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (line.startsWith("#EXT-X-MEDIA:")) {
        const attrs = parseAttrList(line.slice(13));
        const mediaType = (attrs.TYPE || "").toUpperCase();
        if (mediaType === "AUDIO" && attrs["GROUP-ID"]) {
          const groupId = attrs["GROUP-ID"];
          if (!audioGroups.has(groupId)) audioGroups.set(groupId, []);
          audioGroups.get(groupId).push({
            groupId,
            name: attrs.NAME || attrs.LANGUAGE || "Audio",
            language: attrs.LANGUAGE || "",
            isDefault: (attrs.DEFAULT || "").toUpperCase() === "YES",
            autoselect: (attrs.AUTOSELECT || "").toUpperCase() === "YES",
            uri: attrs.URI ? toAbsoluteUrl(attrs.URI, masterUrl) : null,
          });
        } else if (mediaType === "SUBTITLES" && attrs.URI) {
          subtitles.push({
            url: toAbsoluteUrl(attrs.URI, masterUrl),
            label: attrs.NAME || attrs.LANGUAGE || "Subtitles",
            lang: attrs.LANGUAGE || "",
            ext: "vtt",
          });
        }
        continue;
      }

      if (line.startsWith("#EXT-X-STREAM-INF:")) {
        const attrs = parseAttrList(line.slice(18));
        const nextLine = lines[i + 1];
        if (!nextLine || nextLine.startsWith("#")) continue;

        const variantUrl = toAbsoluteUrl(nextLine, masterUrl);
        const bandwidth = parseInt(attrs.BANDWIDTH || attrs["AVERAGE-BANDWIDTH"] || "0", 10) || 0;
        let width = 0;
        let height = 0;
        if (attrs.RESOLUTION) {
          const rm = attrs.RESOLUTION.match(/(\d+)\s*x\s*(\d+)/i);
          if (rm) {
            width = parseInt(rm[1], 10) || 0;
            height = parseInt(rm[2], 10) || 0;
          }
        }
        const frameRate = attrs["FRAME-RATE"] ? Math.round(parseFloat(attrs["FRAME-RATE"])) : 0;
        const audioGroupId = attrs.AUDIO || null;

        variants.push({
          id: `v_${hashString(getCleanUrl(variantUrl))}_${variants.length}`,
          url: variantUrl,
          cleanUrl: getCleanUrl(variantUrl),
          bandwidth,
          width,
          height,
          frameRate,
          name: attrs.NAME || "",
          codecs: attrs.CODECS || "",
          audioGroupId,
        });
      }
    }

    // Sort highest quality first (resolution height -> bandwidth)
    variants.sort((a, b) => {
      if (b.height !== a.height) return b.height - a.height;
      return b.bandwidth - a.bandwidth;
    });

    // Attach matched separate audio rendition URL if present
    let hasSeparateAudio = false;
    for (const v of variants) {
      let pickedAudio = null;
      if (v.audioGroupId && audioGroups.has(v.audioGroupId)) {
        const list = audioGroups.get(v.audioGroupId).filter((a) => Boolean(a.uri));
        pickedAudio = list.find((a) => a.isDefault) || list.find((a) => a.autoselect) || list[0] || null;
      }
      if (!pickedAudio) {
        for (const list of audioGroups.values()) {
          const withUri = list.filter((a) => Boolean(a.uri));
          if (withUri.length > 0) {
            pickedAudio = withUri.find((a) => a.isDefault) || withUri[0];
            break;
          }
        }
      }
      if (pickedAudio && pickedAudio.uri) {
        hasSeparateAudio = true;
        v.audioUrl = pickedAudio.uri;
        v.audioName = pickedAudio.name;
      } else {
        v.audioUrl = null;
        v.audioName = "";
      }

      const resPart = v.height ? `${v.height}p${v.frameRate >= 50 ? v.frameRate : ""}` : (v.name || "HLS");
      const bwPart = v.bandwidth > 0 ? `${(v.bandwidth / 1000000).toFixed(1)} Mbps` : "";
      v.label = [resPart, bwPart].filter(Boolean).join(" \u00b7 ");
    }

    return { variants, hasSeparateAudio, subtitles };
  }

  function activatePlaybackMedia(media) {
    if (!media || !media.segments.length) return;
    segments = media.segments;
    segmentStartTimes = media.segmentStartTimes;
    playlistDuration = media.duration;

    segmentIndex.clear();
    for (const [cleanUrl, idx] of media.segmentIndex) {
      segmentIndex.set(cleanUrl, idx);
    }
  }

  function inferSubtitleLabel(url, fallback = "") {
    if (fallback && fallback.trim()) return fallback.trim();
    try {
      const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
      const cleaned = name.replace(/\.(?:vtt|srt|webvtt|m3u8)(?:$)/i, "").replace(/[_-]+/g, " ").trim();
      if (cleaned) return cleaned.slice(0, 32);
    } catch {}
    return "Subtitles";
  }

  function inferSubtitleLang(url, label = "") {
    const combined = `${label} ${url}`.toLowerCase();
    if (/\b(?:en|eng|en[-_]us|en[-_]gb|english)\b/.test(combined)) return "en";
    if (/\b(?:es|spa|es[-_][a-z]{2}|spanish|espanol)\b/.test(combined)) return "es";
    if (/\b(?:pt|por|pt[-_]br|portuguese|portugues)\b/.test(combined)) return "pt";
    if (/\b(?:fr|fra|fr[-_][a-z]{2}|french|francais)\b/.test(combined)) return "fr";
    if (/\b(?:de|deu|ger|german|deutsch)\b/.test(combined)) return "de";
    if (/\b(?:ja|jpn|japanese)\b/.test(combined)) return "ja";
    if (/\b(?:ko|kor|korean)\b/.test(combined)) return "ko";
    if (/\b(?:zh|zho|chi|chinese)\b/.test(combined)) return "zh";
    if (/\b(?:vi|vie|vietnamese)\b/.test(combined)) return "vi";
    if (/\b(?:it|ita|italian)\b/.test(combined)) return "it";
    if (/\b(?:ru|rus|russian)\b/.test(combined)) return "ru";
    if (/\b(?:ar|ara|arabic)\b/.test(combined)) return "ar";
    if (/\b(?:hi|hin|hindi)\b/.test(combined)) return "hi";
    return "";
  }

  function mergeSubtitleList(baseSubs, extraSubs) {
    const out = [];
    const seen = new Set();
    for (const s of [...(baseSubs || []), ...(extraSubs || [])]) {
      if (!s || !s.url) continue;
      const key = getCleanUrl(s.url);
      if (seen.has(key)) continue;
      seen.add(key);
      const label = inferSubtitleLabel(s.url, s.label || s.name || "");
      const lang = (s.lang || s.language || inferSubtitleLang(s.url, label) || "").toLowerCase();
      const ext = /\.srt(?:[?#]|$)/i.test(s.url) ? "srt" : (s.ext || "vtt");
      out.push({ url: s.url, label, lang, ext });
    }
    if (UTILS?.rankSubtitleTracks && out.length > 1) {
      const pref = (typeof navigator !== "undefined" && navigator.language) ? navigator.language : "en";
      return UTILS.rankSubtitleTracks(out, pref, { preferSdh: false });
    }
    return out;
  }

  function registerSubtitleTrack(url, label = "", lang = "") {
    if (!frameAllowed || !url || !/^https?:\/\//i.test(url)) return;
    const clean = getCleanUrl(url);
    if (seenSubtitleUrls.has(clean)) return;
    seenSubtitleUrls.add(clean);

    const resolvedLabel = inferSubtitleLabel(url, label);
    const resolvedLang = (lang || inferSubtitleLang(url, resolvedLabel)).toLowerCase();
    const ext = /\.srt(?:[?#]|$)/i.test(url) ? "srt" : "vtt";
    const entry = { url, label: resolvedLabel, lang: resolvedLang, ext };
    pageSubtitles.push(entry);

    // Re-broadcast existing video streams so their subtitle dropdown updates immediately
    for (const s of streamsById.values()) {
      if (s.kind === "hls" || s.kind === "direct") {
        broadcastStream(s);
      }
    }
  }

  function cleanMediaTitleCandidate(raw) {
    if (typeof raw !== "string") return "";
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length < 2) return "";
    if (/^(?:player|vimeo|video|embed|iframe|untitled|loading\.{0,3})$/i.test(cleaned)) return "";
    return cleaned.slice(0, 110);
  }

  function detectFrameMediaTitle() {
    if (inIframe) {
      // Inside embed iframes (Vimeo/Panda/Wistia), document.title often carries the video title
      const raw = (document.title || "").replace(/\s*(?:on Vimeo|— Vimeo|\| Vimeo|-\s*Panda Video)\s*$/i, "");
      return cleanMediaTitleCandidate(raw);
    }
    try {
      const selectors = [
        '[aria-current="page"]',
        '[aria-selected="true"]',
        '[data-active="true"]',
        'h1',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const txt = cleanMediaTitleCandidate(el.textContent || "");
        if (txt && txt.length <= 90) return txt;
      }
    } catch {}
    const docTitle = (document.title || "").split(/\s+[|\-—–]\s+/)[0] || "";
    return cleanMediaTitleCandidate(docTitle);
  }

  function buildPublicStreamSummary(stream) {
    if (stream.kind === "dash") {
      const variants = (stream.variants || []).map((v) => ({
        id: v.id,
        label: v.label || (v.height ? `${v.height}p` : "DASH"),
        bandwidth: v.bandwidth || 0,
        width: v.width || 0,
        height: v.height || 0,
        codecs: v.codecs || "",
      }));
      const resolvedTitle = cleanMediaTitleCandidate(stream.customTitle || "") || detectFrameMediaTitle();
      return {
        streamId: stream.streamId,
        kind: "dash",
        mediaCategory: "video",
        format: "DASH",
        ext: "mp4",
        label: resolvedTitle || "DASH Video",
        mediaTitle: resolvedTitle || "",
        directUrl: stream.manifestUrl || "",
        segmentCount: stream.variants?.[0]?.segments?.length || 0,
        durationSec: stream.durationSec || 0,
        durationText: stream.durationSec ? formatDuration(stream.durationSec) : "",
        estimatedBytes: 0,
        isLive: Boolean(stream.isLive),
        hasAes128: false,
        hasUnsupportedDrm: Boolean(stream.hasUnsupportedDrm),
        drmReason: stream.drmReason || "",
        hasSeparateAudio: Boolean(stream.audioTracks?.length),
        subtitles: mergeSubtitleList(stream.subtitles || [], pageSubtitles),
        variants,
        defaultVariantId: variants[0]?.id || null,
        frameUrl: window.location.href,
        pageTitle: stream.customTitle || document.title || "",
      };
    }

    if (stream.kind === "attachment") {
      const cat = stream.mediaCategory || "file";
      return {
        streamId: stream.streamId,
        kind: "attachment",
        mediaCategory: cat,
        isSocial: Boolean(stream.isSocial),
        isActivePost: Boolean(stream.isActivePost),
        format: (stream.ext || (cat === "image" ? "IMG" : "FILE")).toUpperCase(),
        ext: stream.ext || "pdf",
        label: stream.customTitle || `${(stream.ext || "FILE").toUpperCase()} File`,
        mediaTitle: stream.customTitle || "",
        directUrl: stream.directUrl,
        segmentCount: 0,
        durationSec: 0,
        durationText: "",
        estimatedBytes: stream.estimatedBytes || 0,
        hasAes128: false,
        hasUnsupportedDrm: false,
        hasSeparateAudio: false,
        subtitles: [],
        variants: [],
        defaultVariantId: null,
        frameUrl: window.location.href,
        pageTitle: stream.customTitle || document.title || "",
      };
    }

    if (stream.kind === "direct") {
      const hasAudio = Boolean(stream.audioUrl);
      const isAudioOnly = stream.mediaCategory === "audio";
      const baseLabel = isAudioOnly
        ? `${stream.ext.toUpperCase()} Audio`
        : hasAudio
          ? `${stream.ext.toUpperCase()} Video + Audio`
          : `${stream.ext.toUpperCase()} Video`;
      const resolvedTitle = cleanMediaTitleCandidate(stream.customTitle || "") || detectFrameMediaTitle();
      return {
        streamId: stream.streamId,
        kind: "direct",
        mediaCategory: isAudioOnly ? "audio" : (stream.mediaCategory === "image" ? "image" : "video"),
        isSocial: Boolean(stream.isSocial),
        isActivePost: Boolean(stream.isActivePost),
        format: stream.ext.toUpperCase(),
        ext: stream.ext,
        label: resolvedTitle || baseLabel,
        mediaTitle: resolvedTitle || "",
        directUrl: stream.directUrl,
        segmentCount: 0,
        durationSec: Math.round(stream.durationSec || 0),
        durationText: stream.durationText || formatDurationShort(stream.durationSec || 0),
        estimatedBytes: stream.estimatedBytes || 0,
        hasAes128: false,
        hasUnsupportedDrm: Boolean(stream.hasUnsupportedDrm),
        drmSystems: stream.drmSystems || [],
        drmReason: stream.drmReason || "",
        hasSeparateAudio: hasAudio,
        subtitles: isAudioOnly ? [] : mergeSubtitleList(stream.subtitles, pageSubtitles),
        variants: [],
        defaultVariantId: null,
        frameUrl: window.location.href,
        pageTitle: resolvedTitle || document.title || "",
      };
    }

    const defaultVariant = stream.variants[0] || null;
    const media = stream.activeMedia;
    const isFmp4 = Boolean(media?.initMapUrl);
    const outFormat = isFmp4 || runtimeSettings.remuxMp4 ? "MP4" : "TS";
    const segCount = media?.segments?.length || 0;
    const durationSec = Math.round(media?.duration || stream.durationSec || 0);
    const durationText = formatDurationShort(durationSec);
    const topRes = defaultVariant?.height ? `${defaultVariant.height}p` : "";
    const autoLabel = [topRes || "HLS", durationText || (segCount ? `${segCount} segs` : "")].filter(Boolean).join(" \u00b7 ");
    const resolvedTitle = cleanMediaTitleCandidate(stream.customTitle || "") || detectFrameMediaTitle();

    return {
      streamId: stream.streamId,
      kind: "hls",
      mediaCategory: "video",
      format: outFormat,
      rawContainer: isFmp4 ? "fmp4" : "ts",
      ext: outFormat.toLowerCase(),
      label: resolvedTitle || autoLabel,
      mediaTitle: resolvedTitle || "",
      segmentCount: segCount,
      durationSec,
      durationText,
      estimatedBytes: defaultVariant?.estimatedBytes || stream.estimatedBytes || 0,
      hasAes128: Boolean(media?.hasAes128),
      hasUnsupportedDrm: Boolean(media?.hasUnsupportedDrm),
      hasSeparateAudio: Boolean(stream.hasSeparateAudio),
      isLive: Boolean(media?.isLive),
      subtitles: mergeSubtitleList(stream.subtitles, pageSubtitles),
      defaultVariantId: defaultVariant?.id || null,
      variants: stream.variants.map((v) => ({
        id: v.id,
        label: v.label,
        height: v.height || 0,
        bandwidth: v.bandwidth || 0,
        estimatedBytes: v.estimatedBytes || 0,
        hasAudioTrack: Boolean(v.audioUrl),
        audioName: v.audioName || "",
      })),
      frameUrl: window.location.href,
      pageTitle: resolvedTitle || document.title || "",
    };
  }

  function broadcastStream(stream) {
    if (!frameAllowed || !stream) return;
    postToBridge("stream-upsert", {
      stream: buildPublicStreamSummary(stream),
    });
  }

  async function loadPlaylist(url, preloadedText = null) {
    if (!frameAllowed) return;
    try {
      const filtered = filterAndNormalizeUrl(toAbsoluteUrl(url));
      if (!filtered) return;
      const absUrl = filtered.url;
      const cleanUrl = getCleanUrl(absUrl);
      const groupKey = UTILS ? UTILS.getHlsGroupKey(absUrl) : cleanUrl;
      log("Processing playlist:", absUrl);

      const text = typeof preloadedText === "string" ? preloadedText : await fetchTextSmart(absUrl);
      if (!text || !text.includes("#EXTM3U")) return;
      if (UTILS && UTILS.isSubtitleOnlyPlaylist(text)) {
        log("Ignoring subtitle-only playlist:", absUrl);
        return;
      }

      // 1. MASTER PLAYLIST
      if (text.includes("#EXT-X-STREAM-INF")) {
        const parsedMaster = parseMasterPlaylistText(text, absUrl);
        if (!parsedMaster.variants.length) return;

        let streamId = cleanUrlToStreamId.get(cleanUrl) || hlsGroupKeyToStreamId.get(groupKey);
        if (!streamId) {
          streamId = `hls_${hashString(cleanUrl)}`;
        }
        cleanUrlToStreamId.set(cleanUrl, streamId);
        hlsGroupKeyToStreamId.set(groupKey, streamId);

        const stream = {
          streamId,
          kind: "hls",
          masterUrl: absUrl,
          customTitle: mediaTitleByCleanUrl.get(cleanUrl) || "",
          variants: parsedMaster.variants,
          variantMediaById: new Map(),
          activeMedia: null,
          estimatedBytes: 0,
          hasSeparateAudio: parsedMaster.hasSeparateAudio,
          subtitles: parsedMaster.subtitles || [],
        };

        for (const v of parsedMaster.variants) {
          variantCleanToMaster.set(v.cleanUrl, { masterId: streamId, variantId: v.id });
        }

        streamsById.set(streamId, stream);

        // Fetch highest-quality variant immediately to index segments & metadata
        const bestVariant = parsedMaster.variants[0];
        const variantText = await fetchTextSmart(bestVariant.url);
        if (variantText && variantText.includes("#EXTM3U")) {
          const media = parseMediaPlaylistText(variantText, bestVariant.url);
          if (media.segments.length > 0) {
            stream.variantMediaById.set(bestVariant.id, media);
            stream.activeMedia = media;
            activatePlaybackMedia(media);
            estimateHlsStreamSize(stream, bestVariant, media);
          }
        }

        broadcastStream(stream);
        return;
      }

      // 2. MEDIA PLAYLIST
      const media = parseMediaPlaylistText(text, absUrl);
      if (!media.segments.length) return;

      // Always keep playback segment index synced to whichever variant the player is currently streaming
      activatePlaybackMedia(media);

      // Check if this media playlist belongs to an already-known Master playlist
      const parentRef = variantCleanToMaster.get(cleanUrl);
      if (parentRef && streamsById.has(parentRef.masterId)) {
        const masterStream = streamsById.get(parentRef.masterId);
        masterStream.variantMediaById.set(parentRef.variantId, media);
        if (!masterStream.activeMedia) {
          masterStream.activeMedia = media;
        }
        const matchedVariant = masterStream.variants.find((v) => v.id === parentRef.variantId);
        if (matchedVariant) estimateHlsStreamSize(masterStream, matchedVariant, media);
        broadcastStream(masterStream);
        return;
      }

      // Check if another standalone variant in the same HLS group already exists
      const groupedStreamId = hlsGroupKeyToStreamId.get(groupKey);
      if (groupedStreamId && streamsById.has(groupedStreamId)) {
        const existingStream = streamsById.get(groupedStreamId);
        if (!existingStream.masterUrl) {
          let existingVariant = existingStream.variants.find((v) => v.cleanUrl === cleanUrl);
          if (!existingVariant) {
            const resMatch = absUrl.match(/(\d{3,4})p/i);
            const guessedHeight = resMatch ? parseInt(resMatch[1], 10) : 0;
            const variantId = `v_${hashString(cleanUrl)}_${existingStream.variants.length}`;
            existingVariant = {
              id: variantId,
              url: absUrl,
              cleanUrl,
              bandwidth: 0,
              width: 0,
              height: guessedHeight,
              frameRate: 0,
              label: [guessedHeight ? `${guessedHeight}p` : (media.initMapUrl ? "fMP4" : "HLS"), `${media.segments.length} segs`].join(" \u00b7 "),
              audioUrl: null,
              audioName: "",
            };
            existingStream.variants.push(existingVariant);
            existingStream.variants.sort((a, b) => (b.height || 0) - (a.height || 0));
          }
          existingStream.variantMediaById.set(existingVariant.id, media);
          existingStream.activeMedia = media;
          cleanUrlToStreamId.set(cleanUrl, groupedStreamId);
          estimateHlsStreamSize(existingStream, existingVariant, media);
          broadcastStream(existingStream);
          return;
        }
      }

      // Standalone media playlist (no master playlist)
      let streamId = cleanUrlToStreamId.get(cleanUrl);
      if (!streamId) {
        streamId = `hls_${hashString(cleanUrl)}`;
        cleanUrlToStreamId.set(cleanUrl, streamId);
      }
      hlsGroupKeyToStreamId.set(groupKey, streamId);

      const resMatch = absUrl.match(/(\d{3,4})p/i);
      const guessedHeight = resMatch ? parseInt(resMatch[1], 10) : 0;
      const singleVariantId = `v_${hashString(cleanUrl)}_0`;
      const singleVariant = {
        id: singleVariantId,
        url: absUrl,
        cleanUrl,
        bandwidth: 0,
        width: 0,
        height: guessedHeight,
        frameRate: 0,
        label: [guessedHeight ? `${guessedHeight}p` : (media.initMapUrl ? "fMP4" : "HLS"), `${media.segments.length} segs`].join(" \u00b7 "),
        audioUrl: null,
        audioName: "",
      };
      const stream = {
        streamId,
        kind: "hls",
        masterUrl: null,
        customTitle: mediaTitleByCleanUrl.get(cleanUrl) || "",
        variants: [singleVariant],
        variantMediaById: new Map([[singleVariantId, media]]),
        activeMedia: media,
        estimatedBytes: 0,
        hasSeparateAudio: false,
      };

      streamsById.set(streamId, stream);
      estimateHlsStreamSize(stream, singleVariant, media);
      broadcastStream(stream);
    } catch (err) {
      log("Skipped playlist:", url, err?.message || err);
    }
  }

  // =========================================================================
  // SEGMENT PREFETCH JOBS (WHOLE ATTEMPT -> 206 CHUNKED FALLBACK)
  // =========================================================================

  function createJob(url) {
    const job = {
      url,
      demanded: false,
      mode: "whole",
      settled: false,
      controllers: new Set(),
      parts: [],
      total: null,
      expectedChunks: null,
      expectedFromEnd: false,
      nextChunk: 0,
      generation: 0,
      planned: new Set(),
      live: new Map(),
      replans: [],
      partMeta: [],
      end416Starts: new Set(),
      endConfirmed: false,
      confirmedSize: null,
      confirming: false,
      running: 0,
      verified: null,
      promise: null,
      resolve: null,
      reject: null,
    };

    job.promise = new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
    });
    job.promise.catch(() => {});
    return job;
  }

  function markDemanded(job) {
    if (job.demanded) return;
    job.demanded = true;
    sortChunkQueue();
    processQueue();
  }

  function noteAbort(reason, label, url) {
    abortStats[reason] = (abortStats[reason] || 0) + 1;
    log(`Aborted ${label || "request"} (${reason})`, url);
  }

  function abortJobRequests(job, reason) {
    for (const controller of Array.from(job.controllers)) {
      noteAbort(reason, controller.label, job.url);
      controller.abort();
    }
    job.controllers.clear();
  }

  function removeJobTasks(job) {
    for (let i = chunkQueue.length - 1; i >= 0; i--) {
      if (chunkQueue[i].job === job) chunkQueue.splice(i, 1);
    }
  }

  function sortChunkQueue() {
    chunkQueue.sort((a, b) => {
      if (a.job.demanded !== b.job.demanded) return a.job.demanded ? -1 : 1;
      if (a.job !== b.job) return getSegmentIndex(a.job.url) - getSegmentIndex(b.job.url);
      return a.index - b.index;
    });
  }

  function planChunks(job, from, to) {
    if (job.expectedChunks !== null) to = Math.min(to, job.expectedChunks);

    for (let i = from; i < to; i++) {
      if (job.planned.has(i)) continue;
      job.planned.add(i);

      const start = i * CONFIG.CHUNK_SIZE_BYTES;
      let end = start + CONFIG.CHUNK_SIZE_BYTES - 1;
      if (job.total !== null) end = Math.min(end, job.total - 1);

      const task = {
        job,
        index: i,
        start,
        end,
        generation: job.generation,
        state: "queued",
        attemptSeq: 0,
      };

      chunkQueue.push(task);
      job.live.set(i, task);
    }

    job.nextChunk = Math.max(job.nextChunk, to);
    sortChunkQueue();
  }

  function enterChunkMode(job) {
    if (job.settled) return;

    job.mode = "chunked";
    job.generation++;
    job.parts = [];
    job.partMeta = [];
    job.planned = new Set();
    job.live = new Map();
    job.replans = [];
    job.end416Starts = new Set();
    job.total = null;
    job.expectedChunks = null;
    job.expectedFromEnd = false;
    job.endConfirmed = false;
    job.confirmedSize = null;
    job.verified = null;
    job.nextChunk = 0;

    const firstWindow =
      chunkCountHint > 0
        ? Math.min(CONFIG.MAX_CONCURRENT_CHUNKS, chunkCountHint + 1)
        : CONFIG.MAX_CONCURRENT_CHUNKS;

    planChunks(job, 0, firstWindow);
  }

  function finishJob(job, buffer, source, expectedSize) {
    if (job.settled) return;

    const reject = (reason) => {
      warn(`Segment rejected before caching: ${reason}`, job.url);
      failJob(job, new Error(`Integrity check failed: ${reason}`));
    };

    if (!buffer || typeof buffer.byteLength !== "number" || typeof buffer.slice !== "function") {
      reject("result is not a buffer");
      return;
    }
    if (buffer.byteLength === 0) {
      reject("segment is empty");
      return;
    }
    if (UTILS && UTILS.looksLikeHtml(buffer)) {
      reject("segment looks like HTML/XML error page");
      return;
    }

    if (source === "chunks") {
      const proof = job.verified;
      const again = validateAssembly(job);

      if (job.mode !== "chunked" || !proof) {
        reject("chunked segment has no integrity proof");
        return;
      }
      if (!again.ok) {
        reject(again.error || (again.wait ? "chunks are missing" : "end of segment is unconfirmed"));
        return;
      }
      if (proof.size !== buffer.byteLength || again.size !== buffer.byteLength || proof.chunks !== job.expectedChunks) {
        reject(`assembled ${buffer.byteLength} bytes, verified ${again.size}`);
        return;
      }
      if (job.total !== null && buffer.byteLength !== job.total) {
        reject(`assembled ${buffer.byteLength} bytes, expected ${job.total}`);
        return;
      }
    } else if (typeof expectedSize === "number" && buffer.byteLength !== expectedSize) {
      reject(`received ${buffer.byteLength} bytes, expected ${expectedSize}`);
      return;
    }

    job.settled = true;

    if (source === "whole" && job.mode === "chunked") {
      abortJobRequests(job, "server ignores Range, whole segment already received");
    }

    removeJobTasks(job);
    job.parts = [];

    if (source === "chunks") chunkCountHint = job.expectedChunks;

    cacheSegment(job.url, buffer);
    if (inFlight.get(job.url) === job) inFlight.delete(job.url);

    log(`Segment cached (${job.mode}, ${(buffer.byteLength / 1024 / 1024).toFixed(2)} MB):`, job.url);
    job.resolve(buffer);
  }

  function failJob(job, err) {
    if (job.settled) return;
    job.settled = true;
    abortJobRequests(job, "segment failed");
    removeJobTasks(job);
    job.parts = [];
    if (inFlight.get(job.url) === job) inFlight.delete(job.url);
    job.reject(err);
  }

  function cancelJob(job, reason) {
    if (job.settled) return;
    job.settled = true;
    abortJobRequests(job, `cancelled: ${reason}`);
    removeJobTasks(job);
    job.parts = [];
    if (inFlight.get(job.url) === job) inFlight.delete(job.url);
    const err = new Error(`Segment download cancelled (${reason})`);
    err.name = "SegmentCancelled";
    job.reject(err);
  }

  function cancelStaleJobs(anchorIndex) {
    const minKeep = Math.max(0, anchorIndex - CONFIG.PREVIOUS_SEGMENTS_TO_KEEP);
    const maxKeep = anchorIndex + CONFIG.FORWARD_CACHE_TARGET;

    for (const job of Array.from(inFlight.values())) {
      if (job.demanded) continue;
      const index = getSegmentIndex(job.url);
      if (index === -1 || index < minKeep || index > maxKeep) {
        cancelJob(job, "stale");
      }
    }
  }

  function createWatchdog(controller, ms) {
    let timer = null;
    let rejectFired = null;

    const watchdog = {
      timedOut: false,
      fired: new Promise((_, reject) => {
        rejectFired = reject;
      }),
      reset() {
        clearTimeout(timer);
        timer = setTimeout(() => {
          watchdog.timedOut = true;
          noteAbort("no data / timed out", controller.label, controller.url);
          controller.abort();
          rejectFired(new Error("timeout"));
        }, ms);
      },
      clear() {
        clearTimeout(timer);
      },
      race(promise) {
        promise.catch(() => {});
        return Promise.race([promise, watchdog.fired]);
      },
    };

    watchdog.fired.catch(() => {});
    watchdog.reset();
    return watchdog;
  }

  async function readBody(response, onProgress) {
    if (!response.body || !response.body.getReader) {
      return response.arrayBuffer();
    }

    const reader = response.body.getReader();
    const pieces = [];
    let size = 0;

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      size += value.byteLength;
      onProgress();
    }

    const out = new Uint8Array(size);
    let offset = 0;
    for (const piece of pieces) {
      out.set(piece, offset);
      offset += piece.byteLength;
    }
    return out.buffer;
  }

  function raiseSegmentTimeout(usedMs) {
    if (usedMs < segmentTimeoutMs) return;
    const max = Math.max(CONFIG.SEGMENT_TIMEOUT_MS, CONFIG.SEGMENT_TIMEOUT_MAX_MS);
    const next = Math.min(max, segmentTimeoutMs + CONFIG.SEGMENT_TIMEOUT_STEP_MS);
    if (next !== segmentTimeoutMs) segmentTimeoutMs = next;
  }

  function relaxSegmentTimeout(elapsedMs) {
    const lower = Math.max(CONFIG.SEGMENT_TIMEOUT_MS, segmentTimeoutMs - CONFIG.SEGMENT_TIMEOUT_STEP_MS);
    if (lower < segmentTimeoutMs && elapsedMs < lower) segmentTimeoutMs = lower;
  }

  function chunkTimeoutFor(attempt) {
    const max = Math.max(CONFIG.CHUNK_TIMEOUT_MS, CONFIG.CHUNK_TIMEOUT_MAX_MS);
    return Math.min(max, CONFIG.CHUNK_TIMEOUT_MS + attempt * CONFIG.CHUNK_TIMEOUT_STEP_MS);
  }

  async function runWholeAttempt(job) {
    const controller = new AbortController();
    controller.label = "whole segment";
    controller.url = job.url;
    job.controllers.add(controller);

    const timeoutUsed = segmentTimeoutMs;
    const startedAt = Date.now();
    const watchdog = createWatchdog(controller, timeoutUsed);

    try {
      const response = await watchdog.race(originalFetch(job.url, { signal: controller.signal }));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const declared = readDeclaredLength(response);
      const buffer = await watchdog.race(response.arrayBuffer());

      relaxSegmentTimeout(Date.now() - startedAt);
      watchdog.clear();
      job.controllers.delete(controller);

      finishJob(job, buffer, "whole", declared);
    } catch (err) {
      if (job.settled) return;
      if (watchdog.timedOut) {
        raiseSegmentTimeout(timeoutUsed);
        enterChunkMode(job);
        return;
      }
      failJob(job, err);
    } finally {
      watchdog.clear();
      job.controllers.delete(controller);
    }
  }

  function isSameOrigin(url) {
    try {
      return new URL(url, window.location.href).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function parseContentRange(header) {
    if (header === null || header === undefined) return { present: false };
    const match = /^\s*bytes\s+(?:(\d+)-(\d+)|\*)\/(\d+|\*)\s*$/i.exec(header);
    if (!match) return { present: true, valid: false, raw: header };

    const start = match[1] === undefined ? null : parseInt(match[1], 10);
    const end = match[2] === undefined ? null : parseInt(match[2], 10);
    const total = match[3] === "*" ? null : parseInt(match[3], 10);
    const numbers = [start, end, total].filter((n) => n !== null);
    if (!numbers.every(Number.isSafeInteger)) return { present: true, valid: false, raw: header };

    return { present: true, valid: true, raw: header, start, end, total };
  }

  function readDeclaredLength(response) {
    if (response.headers.get("Content-Encoding")) return null;
    const value = response.headers.get("Content-Length");
    if (value === null) return null;
    const length = parseInt(value, 10);
    return Number.isSafeInteger(length) && length >= 0 ? length : null;
  }

  function validateRangeResponse(job, task, response, buffer) {
    const asked = task.end - task.start + 1;
    const length = buffer.byteLength;

    if (length === 0) throw new Error("Empty 206 response");
    if (length > asked) throw new Error(`Returned ${length} bytes but only ${asked} requested`);

    const declared = readDeclaredLength(response);
    if (declared !== null && declared !== length) {
      throw new Error(`Body is ${length} bytes but Content-Length says ${declared}`);
    }

    const range = { start: task.start, end: task.start + length - 1, total: null, verified: false };
    const contentRange = parseContentRange(response.headers.get("Content-Range"));

    if (contentRange.present) {
      if (!contentRange.valid || contentRange.start === null) throw new Error(`Unusable Content-Range "${contentRange.raw}"`);
      if (contentRange.start !== task.start) throw new Error(`Content-Range starts at ${contentRange.start}, requested ${task.start}`);
      if (contentRange.end < contentRange.start) throw new Error("Content-Range backwards");
      if (contentRange.end > task.end) throw new Error(`Content-Range ends beyond requested ${task.end}`);
      if (contentRange.end - contentRange.start + 1 !== length) throw new Error("Content-Range length mismatch");

      if (contentRange.total !== null) {
        if (contentRange.total <= 0 || contentRange.end >= contentRange.total) throw new Error("Content-Range beyond total");
        if (job.total !== null && contentRange.total !== job.total) throw new Error("Segment size changed");
        const mustEndAt = Math.min(task.end, contentRange.total - 1);
        if (contentRange.end !== mustEndAt) throw new Error("Content-Range end mismatch");
      }

      range.start = contentRange.start;
      range.end = contentRange.end;
      range.total = contentRange.total;
      range.verified = true;
    } else if (isSameOrigin(job.url)) {
      throw new Error("206 response without Content-Range");
    }

    const total = range.total !== null ? range.total : job.total;
    if (total !== null) {
      const expected = Math.min(asked, total - task.start);
      if (length !== expected) throw new Error(`Chunk ${task.index} length mismatch`);
    }

    return range;
  }

  function learnTotal(job, total) {
    if (!Number.isSafeInteger(total) || total <= 0) {
      failJob(job, new Error(`Invalid segment size ${total}`));
      return false;
    }
    if (job.total !== null) {
      if (job.total !== total) {
        failJob(job, new Error("Inconsistent segment size"));
        return false;
      }
      return true;
    }

    job.total = total;
    const count = Math.max(1, Math.ceil(total / CONFIG.CHUNK_SIZE_BYTES));

    for (const start of Array.from(job.end416Starts)) {
      if (start < total) job.end416Starts.delete(start);
    }

    setExpected(job, count, false);
    reconcileParts(job);
    ensureChunks(job);
    return !job.settled;
  }

  function reconcileParts(job) {
    if (job.total === null || job.expectedChunks === null) return;
    const chunkSize = CONFIG.CHUNK_SIZE_BYTES;

    for (let i = 0; i < job.parts.length; i++) {
      const part = job.parts[i];
      if (!part) continue;
      const meta = job.partMeta[i];
      const expected = i < job.expectedChunks ? Math.min(chunkSize, job.total - i * chunkSize) : 0;

      if (part.byteLength !== expected || !meta || meta.start !== i * chunkSize) {
        job.parts[i] = undefined;
        job.partMeta[i] = undefined;
      }
    }
  }

  function requeueChunk(job, index, why) {
    if (job.settled) return false;
    if (job.parts[index] || job.live.has(index)) return true;

    job.replans[index] = (job.replans[index] || 0) + 1;
    if (job.replans[index] > CONFIG.CHUNK_RETRIES + 1) {
      failJob(job, new Error(`Chunk ${index} failed (${why})`));
      return false;
    }

    job.planned.delete(index);
    planChunks(job, index, index + 1);
    return true;
  }

  function ensureChunks(job) {
    if (job.settled || job.mode !== "chunked" || job.expectedChunks === null) return;
    for (let i = 0; i < job.expectedChunks; i++) {
      if (job.parts[i] || job.live.has(i)) continue;
      if (!requeueChunk(job, i, "missing")) return;
    }
  }

  function retractEnd(job) {
    const guessed = job.expectedChunks;
    if (guessed === null || job.settled) return;

    job.expectedChunks = null;
    job.expectedFromEnd = false;
    job.end416Starts.clear();
    job.endConfirmed = false;
    job.confirmedSize = null;

    let redo = guessed;
    const last = guessed - 1;
    if (last >= 0 && job.parts[last] && job.parts[last].byteLength < CONFIG.CHUNK_SIZE_BYTES) {
      job.parts[last] = undefined;
      job.partMeta[last] = undefined;
      redo = last;
    }
    requeueChunk(job, redo, "retracted end");
  }

  function setExpected(job, count, fromEnd) {
    if (job.settled) return;

    if (!fromEnd) {
      job.expectedChunks = count;
      job.expectedFromEnd = false;
      for (let i = chunkQueue.length - 1; i >= 0; i--) {
        if (chunkQueue[i].job === job && chunkQueue[i].index >= count) {
          job.live.delete(chunkQueue[i].index);
          chunkQueue.splice(i, 1);
        }
      }
      job.parts.length = Math.min(job.parts.length, count);
      job.partMeta.length = Math.min(job.partMeta.length, count);
      if (job.nextChunk < count) planChunks(job, job.nextChunk, count);
      return;
    }

    if (job.expectedChunks !== null && !job.expectedFromEnd) return;
    if (job.expectedChunks !== null && job.expectedChunks <= count) return;
    job.expectedChunks = count;
    job.expectedFromEnd = true;
  }

  function taskFinished(task) {
    if (task.job.live.get(task.index) === task) task.job.live.delete(task.index);
  }

  function hasDataAfter(job, index) {
    for (let i = index + 1; i < job.parts.length; i++) {
      if (job.parts[i] && job.parts[i].byteLength > 0) return true;
    }
    return false;
  }

  function hasDataAtOrAfter(job, index) {
    return !!(job.parts[index] && job.parts[index].byteLength > 0) || hasDataAfter(job, index);
  }

  async function runChunkTask(task) {
    const job = task.job;
    job.running++;
    try {
      await runChunkAttempts(task);
    } finally {
      job.running--;
      taskFinished(task);
      ensureChunks(job);
      auditJob(job);
    }
  }

  async function runChunkAttempts(task) {
    const job = task.job;

    for (let attempt = 0; attempt <= CONFIG.CHUNK_RETRIES; attempt++) {
      if (job.settled || task.generation !== job.generation || task.state === "done") return;

      const seq = ++task.attemptSeq;
      task.state = "running";
      const isCurrent = () =>
        !job.settled && task.generation === job.generation && task.attemptSeq === seq && task.state === "running";

      const controller = new AbortController();
      controller.label = `chunk ${task.index}`;
      controller.url = job.url;
      job.controllers.add(controller);

      const stallMs = chunkTimeoutFor(attempt);
      const watchdog = createWatchdog(controller, stallMs);
      const release = () => {
        watchdog.clear();
        job.controllers.delete(controller);
      };

      try {
        const response = await watchdog.race(
          originalFetch(job.url, {
            headers: { Range: `bytes=${task.start}-${task.end}` },
            signal: controller.signal,
          })
        );

        if (!isCurrent()) return;

        if (response.status === 200) {
          const declared = readDeclaredLength(response);
          const whole = await watchdog.race(readBody(response, watchdog.reset));
          if (!isCurrent()) return;
          release();
          task.state = "done";
          finishJob(job, whole, "whole", declared !== null ? declared : job.total);
          return;
        }

        if (response.status === 416) {
          const contentRange = parseContentRange(response.headers.get("Content-Range"));
          release();
          if (task.index === 0) throw new Error("HTTP 416 for first chunk");

          const reportedTotal = contentRange.valid && contentRange.total !== null ? contentRange.total : null;
          if (reportedTotal !== null && task.start < reportedTotal) throw new Error("Invalid 416");
          if (job.total !== null && task.start < job.total) throw new Error("Invalid 416");

          task.state = "done";
          taskFinished(task);

          if (reportedTotal !== null && !learnTotal(job, reportedTotal)) return;

          if (job.total === null) {
            if (hasDataAtOrAfter(job, task.index)) {
              requeueChunk(job, task.index, "416 before data");
            } else {
              job.end416Starts.add(task.start);
              setExpected(job, task.index, true);
            }
          }

          if (!job.settled) {
            tryAssemble(job);
            processQueue();
          }
          return;
        }

        if (response.status !== 206) throw new Error(`HTTP ${response.status}`);

        const buffer = await watchdog.race(readBody(response, watchdog.reset));
        if (!isCurrent()) return;

        const range = validateRangeResponse(job, task, response, buffer);
        release();
        onChunkDone(job, task, buffer, range);
        return;
      } catch (err) {
        if (!isCurrent()) return;
        const reason = watchdog.timedOut ? `no data for ${stallMs} ms` : err?.message || String(err);
        if (attempt < CONFIG.CHUNK_RETRIES) continue;
        task.state = "failed";
        failJob(job, new Error(`Chunk ${task.index} failed: ${reason}`));
        return;
      } finally {
        watchdog.clear();
        job.controllers.delete(controller);
      }
    }
  }

  function onChunkDone(job, task, buffer, range) {
    if (job.settled || task.generation !== job.generation) return;
    if (job.parts[task.index] || task.state === "done") return;
    if (range.total !== null && !learnTotal(job, range.total)) return;

    const asked = task.end - task.start + 1;
    const pastEnd = job.expectedChunks !== null && task.index >= job.expectedChunks;
    if (pastEnd && !job.expectedFromEnd) {
      task.state = "done";
      taskFinished(task);
      return;
    }

    job.parts[task.index] = buffer;
    job.partMeta[task.index] = { start: range.start, end: range.end, verified: range.verified };
    task.state = "done";
    taskFinished(task);

    if (pastEnd) {
      retractEnd(job);
      if (job.settled) return;
    }

    if (job.expectedChunks === null) {
      if (buffer.byteLength < asked) {
        if (hasDataAfter(job, task.index)) {
          job.parts[task.index] = undefined;
          job.partMeta[task.index] = undefined;
          if (!requeueChunk(job, task.index, "short chunk before data")) return;
        } else {
          setExpected(job, task.index + 1, true);
        }
      } else {
        planChunks(job, job.nextChunk, job.nextChunk + 1);
      }
    }

    if (!job.settled) {
      tryAssemble(job);
      processQueue();
    }
  }

  function validateAssembly(job) {
    const count = job.expectedChunks;
    if (count === null) return { wait: true, missing: null };

    const chunkSize = CONFIG.CHUNK_SIZE_BYTES;
    const missing = [];
    for (let i = 0; i < count; i++) {
      if (!job.parts[i]) missing.push(i);
    }
    if (missing.length > 0) return { wait: true, missing };
    if (job.parts.length !== count) return { error: "Chunk count mismatch" };

    const bad = [];
    const problems = [];
    let size = 0;

    for (let i = 0; i < count; i++) {
      const length = job.parts[i].byteLength;
      const meta = job.partMeta[i];
      const isLast = i === count - 1;
      const expected = job.total !== null ? Math.min(chunkSize, job.total - i * chunkSize) : isLast ? null : chunkSize;

      let problem = null;
      if (length <= 0) problem = `Chunk ${i} empty`;
      else if (!meta || meta.start !== i * chunkSize || meta.end !== i * chunkSize + length - 1) problem = `Chunk ${i} range mismatch`;
      else if (expected !== null && length !== expected) problem = `Chunk ${i} length mismatch`;
      else if (length > chunkSize) problem = `Chunk ${i} too large`;

      if (problem) {
        bad.push(i);
        problems.push(problem);
        continue;
      }
      size += length;
    }

    if (bad.length > 0) return { error: problems.join("; "), bad };

    if (job.total !== null) {
      if (size !== job.total) return { error: "Assembled size mismatch" };
      return { ok: true, size, count, confirmedBy: "Content-Range" };
    }

    if (job.endConfirmed && job.confirmedSize === size) {
      return { ok: true, size, count, confirmedBy: "end probe" };
    }
    if (!CONFIG.CHUNK_REQUIRE_CONFIRMED_END) {
      return { ok: true, size, count, confirmedBy: "unconfirmed" };
    }
    return { needConfirm: true, size };
  }

  function tryAssemble(job) {
    if (job.settled) return;
    const result = validateAssembly(job);
    if (result.wait) return;

    if (result.bad) {
      for (const i of result.bad) {
        job.parts[i] = undefined;
        job.partMeta[i] = undefined;
      }
      for (const i of result.bad) {
        if (!requeueChunk(job, i, "bad chunk")) return;
      }
      processQueue();
      return;
    }

    if (result.error) {
      failJob(job, new Error(result.error));
      return;
    }

    if (result.needConfirm) {
      confirmEnd(job, result.size);
      return;
    }

    const assembled = new Uint8Array(result.size);
    let offset = 0;
    for (let i = 0; i < result.count; i++) {
      assembled.set(new Uint8Array(job.parts[i]), offset);
      offset += job.parts[i].byteLength;
    }

    if (offset !== result.size) {
      failJob(job, new Error("Joined size mismatch"));
      return;
    }

    job.verified = { size: result.size, chunks: result.count };
    finishJob(job, assembled.buffer, "chunks");
  }

  async function confirmEnd(job, size) {
    if (job.confirming || job.settled) return;
    job.confirming = true;
    const generation = job.generation;
    let confirmed = false;
    let lastReason = "";

    try {
      for (let attempt = 0; attempt <= CONFIG.CHUNK_RETRIES; attempt++) {
        if (job.settled || generation !== job.generation) return;
        const controller = new AbortController();
        controller.label = "end probe";
        controller.url = job.url;
        job.controllers.add(controller);

        const stallMs = chunkTimeoutFor(attempt);
        const watchdog = createWatchdog(controller, stallMs);

        try {
          const response = await watchdog.race(
            originalFetch(job.url, {
              headers: { Range: `bytes=${size}-${size}` },
              signal: controller.signal,
            })
          );

          if (job.settled || generation !== job.generation) return;

          if (response.status === 416) {
            confirmed = true;
            break;
          }
          if (response.status === 206) {
            await watchdog.race(response.arrayBuffer());
            retractEnd(job);
            processQueue();
            return;
          }
          if (response.status === 200) {
            const declared = readDeclaredLength(response);
            try {
              if (response.body) response.body.cancel();
            } catch {}
            if (declared === size) {
              confirmed = true;
              break;
            }
            failJob(job, new Error("End cannot be confirmed"));
            return;
          }
          throw new Error(`HTTP ${response.status}`);
        } catch (err) {
          if (job.settled || generation !== job.generation) return;
          lastReason = watchdog.timedOut ? "timeout" : err?.message || String(err);
        } finally {
          watchdog.clear();
          job.controllers.delete(controller);
        }
      }
    } finally {
      job.confirming = false;
    }

    if (job.settled || generation !== job.generation) return;
    if (!confirmed) {
      failJob(job, new Error(`End confirmation failed (${lastReason})`));
      return;
    }

    job.endConfirmed = true;
    job.confirmedSize = size;
    tryAssemble(job);
    processQueue();
  }

  function auditJob(job) {
    if (job.settled || job.mode !== "chunked" || job.running > 0 || job.confirming || job.live.size > 0) return;
    const result = validateAssembly(job);
    if (result.wait) {
      failJob(job, new Error("Missing chunks"));
      return;
    }
    tryAssemble(job);
  }

  async function runSegmentJob(job) {
    if (CONFIG.ALWAYS_CHUNK) {
      enterChunkMode(job);
      return;
    }
    await runWholeAttempt(job);
  }

  // =========================================================================
  // PROCESS QUEUES & PREFETCH SCHEDULING
  // =========================================================================

  function processQueue() {
    if (!frameAllowed || !runtimeSettings.prefetchEnabled) return;

    while (activeChunks < CONFIG.MAX_CONCURRENT_CHUNKS && chunkQueue.length > 0) {
      const task = chunkQueue.shift();
      if (task.job.settled) continue;
      activeChunks++;
      runChunkTask(task)
        .catch((err) => error("Chunk task crashed:", err))
        .finally(() => {
          activeChunks--;
          processQueue();
        });
    }

    while (
      activeRequests + activeChunks < CONFIG.MAX_CONCURRENT_PREFETCHES &&
      chunkQueue.length === 0 &&
      prefetchQueue.length > 0
    ) {
      const url = prefetchQueue.shift();
      queuedSegments.delete(url);
      if (!canPrefetch(url)) continue;

      activeRequests++;
      const job = createJob(url);
      inFlight.set(url, job);

      runSegmentJob(job)
        .catch((err) => failJob(job, err))
        .finally(() => {
          activeRequests--;
          processQueue();
        });
    }
  }

  function isPrefetchAllowed() {
    if (!frameAllowed || !runtimeSettings.prefetchEnabled) return false;
    return !CONFIG.PREFETCH_ONLY_AFTER_PLAYBACK_STARTS || playbackStarted;
  }

  function fillForwardCache(currentUrl) {
    if (!segments.length || !isPrefetchAllowed()) return;
    const currentIndex = getSegmentIndex(currentUrl);
    if (currentIndex === -1) return;

    let coveredAhead = 0;
    for (let i = currentIndex + 1; i < segments.length; i++) {
      const url = segments[i];
      if (isCached(url) || isDownloading(url) || isQueued(url)) coveredAhead++;
      if (coveredAhead >= CONFIG.FORWARD_CACHE_TARGET) break;
    }

    for (let i = currentIndex + 1; i < segments.length && coveredAhead < CONFIG.FORWARD_CACHE_TARGET; i++) {
      const url = segments[i];
      if (!canPrefetch(url)) continue;
      if (queuePrefetch(url)) coveredAhead++;
    }
    processQueue();
  }

  function prefetchNext(currentUrl) {
    if (!isPrefetchAllowed()) return;
    const currentIndex = getSegmentIndex(currentUrl);
    if (currentIndex === -1) return;

    purgeOldSegments(currentIndex);
    for (let offset = 1; offset <= CONFIG.IMMEDIATE_PREFETCH_COUNT; offset++) {
      const nextIndex = currentIndex + offset;
      if (nextIndex >= segments.length) break;
      queuePrefetch(segments[nextIndex]);
    }
    fillForwardCache(currentUrl);
  }

  function getTimeIndex(video) {
    if (!video || !segmentStartTimes.length) return -1;
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return -1;
    if (Math.abs(playlistDuration - duration) > Math.max(10, duration * 0.1)) return -1;

    const time = video.currentTime;
    let low = 0;
    let high = segmentStartTimes.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (segmentStartTimes[mid] <= time) low = mid;
      else high = mid - 1;
    }
    return low;
  }

  function purgeFutureOutsideWindow(anchorIndex) {
    const maxKeep = anchorIndex + CONFIG.FORWARD_CACHE_TARGET;
    for (const url of Array.from(segmentCache.keys())) {
      const index = getSegmentIndex(url);
      if (index === -1 || index > maxKeep) removeCachedSegment(url);
    }
  }

  function discardStaleWork(anchorIndex) {
    clearPrefetchQueue();
    cancelStaleJobs(anchorIndex);
    purgeFutureOutsideWindow(anchorIndex);
  }

  function removeFromQueue(url) {
    if (!queuedSegments.delete(url)) return;
    const position = prefetchQueue.indexOf(url);
    if (position !== -1) prefetchQueue.splice(position, 1);
  }

  function handlePlaybackSegment(url) {
    const newIndex = getSegmentIndex(url);
    if (newIndex === -1) return;

    const isSequential = currentPlaybackIndex !== -1 && newIndex - currentPlaybackIndex === 1;
    const jumpedFromStart = currentPlaybackIndex <= 1 && newIndex > 2;
    const jumped = (currentPlaybackIndex !== -1 && !isSequential) || jumpedFromStart;

    currentPlaybackSegment = url;
    currentPlaybackIndex = newIndex;

    if (jumped) discardStaleWork(newIndex);
    removeFromQueue(url);
    purgeOldSegments(newIndex);

    if (!isPrefetchAllowed()) return;
    prefetchNext(url);
    processQueue();
  }

  function verifyPlaybackPosition() {
    const video = activeVideo;
    if (!video || video.seeking || !segments.length) return;
    const timeIndex = getTimeIndex(video);
    if (timeIndex === -1) return;
    if (currentPlaybackIndex !== -1 && currentPlaybackIndex >= timeIndex - 1) return;

    currentPlaybackIndex = timeIndex;
    currentPlaybackSegment = segments[timeIndex];
    discardStaleWork(timeIndex);
    purgeOldSegments(timeIndex);
  }

  function syncAndPrefetch() {
    verifyPlaybackPosition();
    if (currentPlaybackSegment) {
      prefetchNext(currentPlaybackSegment);
      processQueue();
    }
  }

  function onVideoPlaying(video) {
    activeVideo = video;
    if (!playbackStarted) playbackStarted = true;
    syncAndPrefetch();
  }

  function onVideoEmptied(video) {
    if (video !== activeVideo) return;
    playbackStarted = false;
    clearPrefetchQueue();
    for (const job of Array.from(inFlight.values())) {
      if (!job.demanded) cancelJob(job, "source reset");
    }
  }

  function purgeOldSegments(currentIndex) {
    const preserveFrom = Math.max(0, currentIndex - CONFIG.PREVIOUS_SEGMENTS_TO_KEEP);
    for (let i = 0; i < preserveFrom; i++) {
      const url = segments[i];
      if (isCached(url)) removeCachedSegment(url);
    }
  }

  function findBestEvictionCandidate() {
    let candidate = null;
    let bestScore = -Infinity;

    for (const [url, buffer] of segmentCache) {
      const index = getSegmentIndex(url);
      if (index === -1) return url;

      let score;
      if (currentPlaybackIndex === -1) score = index;
      else if (index < currentPlaybackIndex) score = 100000 + (currentPlaybackIndex - index);
      else score = index - currentPlaybackIndex;

      score += buffer.byteLength / (1024 * 1024 * 1000);
      if (score > bestScore) {
        bestScore = score;
        candidate = url;
      }
    }
    return candidate;
  }

  function cleanMemoryCache() {
    while (segmentCache.size > CONFIG.MAX_CACHE_SIZE || cachedBytes > CONFIG.MAX_CACHE_BYTES) {
      const candidate = findBestEvictionCandidate();
      if (!candidate) break;
      removeCachedSegment(candidate);
    }
  }

  // =========================================================================
  // NETWORK INTERCEPTION: FETCH & XHR (ON PAGE'S MAIN WINDOW)
  // =========================================================================

  function createCachedResponse(buffer, contentType) {
    const copy = new Uint8Array(buffer).slice().buffer;
    return new PageResponse(copy, {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": contentType || "application/octet-stream",
        "Content-Length": copy.byteLength.toString(),
      },
    });
  }

  function maybeTriggerPlaylist(url) {
    if (!frameAllowed) return;
    const filtered = filterAndNormalizeUrl(url);
    if (!filtered) return;
    const targetUrl = filtered.url;
    if (!seenPlaylists.has(targetUrl)) {
      seenPlaylists.add(targetUrl);
      initVolumeControl();
      loadPlaylist(targetUrl);
    }
  }

  win.fetch = async function (input, init) {
    if (!frameAllowed) {
      return originalFetch(input, init);
    }

    const rawUrl = input instanceof win.Request || input instanceof Request ? input.url : String(input);
    const absoluteUrl = toAbsoluteUrl(rawUrl);

    if (init && init.headers) {
      rememberAllowedHeaders(absoluteUrl, init.headers);
    } else if (input instanceof win.Request || input instanceof Request) {
      rememberAllowedHeaders(absoluteUrl, input.headers);
    }

    if (isPlaylistUrl(absoluteUrl)) {
      maybeTriggerPlaylist(absoluteUrl);
    }

    if (isKnownSegment(absoluteUrl)) {
      handlePlaybackSegment(absoluteUrl);
    }

    if (runtimeSettings.prefetchEnabled && isCached(absoluteUrl)) {
      const buffer = getCachedSegment(absoluteUrl);
      setTimeout(() => prefetchNext(absoluteUrl), 0);
      return createCachedResponse(buffer, "application/octet-stream");
    }

    if (runtimeSettings.prefetchEnabled && isDownloading(absoluteUrl)) {
      const job = inFlight.get(absoluteUrl);
      markDemanded(job);
      try {
        const buffer = await job.promise;
        setTimeout(() => prefetchNext(absoluteUrl), 0);
        return createCachedResponse(buffer, "application/octet-stream");
      } catch {}
    }

    const response = await originalFetch(input, init);

    // Sniff disguised playlists, JSON API manifests, and direct video/audio tracks
    if (frameAllowed && !isKnownSegment(absoluteUrl) && response.ok) {
      const ct = response.headers.get("Content-Type") || "";
      const cl = parseInt(response.headers.get("Content-Length") || "0", 10) || 0;
      const respUrl = response.url || absoluteUrl;

      if (/text\/vtt|application\/x-subrip/i.test(ct) || /\.(?:vtt|srt)(?:[?#]|$)/i.test(respUrl)) {
        registerSubtitleTrack(respUrl);
      } else if (!isPlaylistUrl(respUrl) && (isPlaylistContentType(ct) || (/(json|text\/plain|octet-stream)/i.test(ct) && (!cl || cl <= (UTILS?.MAX_BODY_BYTES || 4 * 1024 * 1024))))) {
        response
          .clone()
          .text()
          .then((txt) => {
            if (isPlaylistContentType(ct) && txt.includes("#EXTM3U")) {
              handleCapturedManifestText(txt, respUrl);
            } else {
              inspectTextPayloadForMedia(txt, respUrl, ct);
            }
          })
          .catch(() => {});
      } else if (!isPlaylistUrl(respUrl) && (/(?:video|audio)\//i.test(ct) || /\.(?:mp4|webm|m4v|mov|m4a|aac|mp3)(?:[?#]|$)/i.test(respUrl) || /&bytestart=/i.test(respUrl))) {
        recordDirectTrackCandidate(respUrl, ct, cl);
      }
    }

    return response;
  };

  function serveXhrFromBuffer(xhr, buffer) {
    const copy = new Uint8Array(buffer).slice().buffer;
    Object.defineProperties(xhr, {
      readyState: { value: 4, writable: false },
      status: { value: 200, writable: false },
      statusText: { value: "OK", writable: false },
      response: { value: copy, writable: false },
      responseText: { value: "", writable: false },
    });

    setTimeout(() => {
      if (typeof xhr.onreadystatechange === "function") xhr.onreadystatechange();
      xhr.dispatchEvent(new PageEvent("readystatechange"));
      if (typeof xhr.onload === "function") xhr.onload();
      xhr.dispatchEvent(new PageProgressEvent("load", { total: copy.byteLength, loaded: copy.byteLength }));
    }, 0);
  }

  win.XMLHttpRequest.prototype.open = function (method, url, ...args) {
    if (frameAllowed) {
      this._hlsUrl = toAbsoluteUrl(url);
      if (isPlaylistUrl(this._hlsUrl)) {
        maybeTriggerPlaylist(this._hlsUrl);
      }
      if (isKnownSegment(this._hlsUrl)) {
        handlePlaybackSegment(this._hlsUrl);
      }
    }
    return originalOpen.call(this, method, url, ...args);
  };

  if (originalSetRequestHeader) {
    win.XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
      try {
        if (frameAllowed && this._hlsUrl && UTILS && UTILS.isAllowedHeader(name)) {
          rememberAllowedHeaders(this._hlsUrl, { [name]: value });
        }
      } catch {}
      return originalSetRequestHeader.call(this, name, value);
    };
  }

  win.XMLHttpRequest.prototype.send = function (body) {
    const url = this._hlsUrl;
    if (!frameAllowed || !url) return originalSend.call(this, body);

    if (runtimeSettings.prefetchEnabled && isCached(url)) {
      serveXhrFromBuffer(this, getCachedSegment(url));
      setTimeout(() => prefetchNext(url), 0);
      return;
    }

    if (runtimeSettings.prefetchEnabled && isDownloading(url)) {
      const job = inFlight.get(url);
      markDemanded(job);
      job.promise
        .then((buffer) => {
          serveXhrFromBuffer(this, buffer);
          setTimeout(() => prefetchNext(url), 0);
        })
        .catch(() => originalSend.call(this, body));
      return;
    }

    if (isKnownSegment(url)) {
      setTimeout(() => prefetchNext(url), 0);
    } else if (!isPlaylistUrl(url)) {
      this.addEventListener("load", function () {
        if (!frameAllowed) return;
        try {
          const ct = this.getResponseHeader("Content-Type") || "";
          const cl = parseInt(this.getResponseHeader("Content-Length") || "0", 10) || 0;
          const respUrl = this.responseURL || url;
          if (/text\/vtt|application\/x-subrip/i.test(ct) || /\.(?:vtt|srt)(?:[?#]|$)/i.test(respUrl)) {
            registerSubtitleTrack(respUrl);
          } else if (
            (this.responseType === "" || this.responseType === "text") &&
            typeof this.responseText === "string" &&
            this.responseText.length > 0
          ) {
            if ((isPlaylistContentType(ct) || /text\/plain/i.test(ct)) && this.responseText.trimStart().startsWith("#EXTM3U")) {
              handleCapturedManifestText(this.responseText, respUrl);
            } else if (/json|text\/plain|octet-stream/i.test(ct)) {
              inspectTextPayloadForMedia(this.responseText, respUrl, ct);
            }
          } else if (/(?:video|audio)\//i.test(ct) || /\.(?:mp4|webm|m4v|mov|m4a|aac|mp3)(?:[?#]|$)/i.test(respUrl) || /&bytestart=/i.test(respUrl)) {
            recordDirectTrackCandidate(respUrl, ct, cl);
          }
        } catch {}
      });
    }

    return originalSend.call(this, body);
  };

  // =========================================================================
  // PERFORMANCE OBSERVER (CATCHES WEB WORKER & EARLY HLS PLAYLISTS)
  // =========================================================================

  if (typeof PerformanceObserver !== "undefined") {
    try {
      const perfObs = new PerformanceObserver((list) => {
        if (!frameAllowed) return;
        for (const entry of list.getEntries()) {
          if (entry.name) {
            if (isPlaylistUrl(entry.name)) {
              maybeTriggerPlaylist(entry.name);
            }
          }
        }
      });
      perfObs.observe({ type: "resource", buffered: true });
    } catch {}
  }

  // =========================================================================
  // TIER 1 DEEP SEARCH HOOKS: JSON.parse, TextDecoder & Web Worker
  // =========================================================================

  // 1. JSON.parse — catches .m3u8 URLs and inline #EXTM3U manifests in API payloads
  try {
    JSON.parse = function (text) {
      const result = originalJsonParse.apply(this, arguments);
      try {
        if (
          frameAllowed &&
          UTILS &&
          typeof text === "string" &&
          text.length <= UTILS.MAX_BODY_BYTES &&
          UTILS.MANIFEST_HINT.test(text)
        ) {
          scanJsonValueForMedia(result);
        }
      } catch {}
      return result;
    };
    JSON.parse.toString = function () {
      return originalJsonParse.toString();
    };
  } catch {}

  // 2. TextDecoder.prototype.decode — catches in-memory / MSE / blob: HLS playlists
  if (originalTextDecode) {
    try {
      TextDecoder.prototype.decode = function () {
        const result = originalTextDecode.apply(this, arguments);
        try {
          if (
            frameAllowed &&
            UTILS &&
            typeof result === "string" &&
            result.length >= 7 &&
            result.length <= UTILS.MAX_BODY_BYTES &&
            UTILS.classifyManifest(result) === "hls"
          ) {
            handleCapturedManifestText(result, null);
          }
        } catch {}
        return result;
      };
      TextDecoder.prototype.decode.toString = function () {
        return originalTextDecode.toString();
      };
    } catch {}
  }

  // 3. Worker wrapper — injects lightweight deep-search hooks into hls.js / shaka workers
  const WORKER_DEEP_SEARCH_SOURCE = `
(function lghWorkerDeepSearch() {
  "use strict";
  if (self.__lghWorkerHooked) return;
  self.__lghWorkerHooked = true;
  var HINT = /#EXTM3U|\\.m3u8|\\.m3u(?![a-z0-9])/i;
  var URL_RE = /\\.(m3u8|m3u)(?:$|[?#])/i;
  var MAX = 4 * 1024 * 1024;
  var nPost = typeof self.postMessage === "function" ? self.postMessage.bind(self) : null;
  var nParse = JSON.parse;
  var nDecode = typeof TextDecoder === "function" ? TextDecoder.prototype.decode : null;
  var nFetch = typeof self.fetch === "function" ? self.fetch : null;
  var nXhrOpen = typeof XMLHttpRequest === "function" ? XMLHttpRequest.prototype.open : null;
  var seen = new Set();
  function emit(url, text) {
    try {
      var k = (url || "") + "|" + (text ? text.length : 0);
      if (seen.has(k)) return;
      seen.add(k);
      if (seen.size > 128) seen.clear();
      if (nPost) nPost({ __lghWorkerDeepSearch: true, url: url || null, text: text || null });
    } catch (e) {}
  }
  function isHls(s) {
    if (typeof s !== "string" || s.length < 7) return false;
    var h = s.slice(0, 256).replace(/^\\uFEFF/, "").trimStart();
    return h.slice(0, 7).toUpperCase() === "#EXTM3U";
  }
  function scan(v, d, b) {
    if (b.n <= 0) return;
    b.n--;
    if (typeof v === "string") {
      if (v.length > MAX) return;
      if (isHls(v)) { emit(null, v); return; }
      if (URL_RE.test(v) && /^https?:\\/\\//i.test(v)) emit(v, null);
      return;
    }
    if (!v || typeof v !== "object" || d >= 8) return;
    if (Array.isArray(v)) { for (var i = 0; i < v.length && b.n > 0; i++) scan(v[i], d + 1, b); return; }
    for (var k in v) { if (b.n <= 0) return; try { scan(v[k], d + 1, b); } catch (e) {} }
  }
  try {
    JSON.parse = function (t) {
      var r = nParse.apply(this, arguments);
      try { if (typeof t === "string" && t.length <= MAX && HINT.test(t)) scan(r, 0, { n: 4000 }); } catch (e) {}
      return r;
    };
  } catch (e) {}
  if (nDecode) {
    try {
      TextDecoder.prototype.decode = function () {
        var r = nDecode.apply(this, arguments);
        try { if (typeof r === "string" && r.length >= 7 && r.length <= MAX && isHls(r)) emit(null, r); } catch (e) {}
        return r;
      };
    } catch (e) {}
  }
  if (nFetch) {
    try {
      self.fetch = function (input) {
        var p = nFetch.apply(this, arguments);
        try {
          var reqUrl = typeof input === "string" ? input : (input && input.url) || "";
          if (URL_RE.test(reqUrl)) emit(reqUrl, null);
          return p.then(function (res) {
            try {
              if (res && res.ok) {
                var ct = (res.headers && res.headers.get("content-type")) || "";
                if (/(mpegurl|json|text\\/plain|octet-stream)/i.test(ct)) {
                  res.clone().text().then(function (txt) {
                    if (isHls(txt)) emit(res.url || reqUrl, txt);
                    else if (txt.length <= MAX && HINT.test(txt)) {
                      try { scan(nParse(txt), 0, { n: 4000 }); } catch (e) {}
                    }
                  }).catch(function () {});
                }
              }
            } catch (e) {}
            return res;
          });
        } catch (e) { return p; }
      };
    } catch (e) {}
  }
  if (nXhrOpen) {
    try {
      XMLHttpRequest.prototype.open = function () {
        try {
          this.addEventListener("load", function () {
            try {
              if (this.status !== 200) return;
              if (this.responseType !== "" && this.responseType !== "text") return;
              var t = this.responseText;
              if (isHls(t)) emit(this.responseURL, t);
              else if (typeof t === "string" && t.length <= MAX && HINT.test(t)) {
                try { scan(nParse(t), 0, { n: 4000 }); } catch (e) {}
              }
            } catch (e) {}
          });
        } catch (e) {}
        return nXhrOpen.apply(this, arguments);
      };
    } catch (e) {}
  }
})();
`;

  function buildPatchedWorkerUrl(scriptUrl) {
    if (!frameAllowed || typeof Blob !== "function" || typeof URL.createObjectURL !== "function") return null;
    if (typeof scriptUrl !== "string" && !(scriptUrl instanceof URL)) return null;
    const href = String(scriptUrl);
    if (!href) return null;
    let absolute;
    try {
      absolute = href.startsWith("blob:") || href.startsWith("data:") ? href : new URL(href, window.location.href).href;
    } catch {
      return null;
    }
    const xhr = new XMLHttpRequest();
    originalOpen.call(xhr, "GET", absolute, false);
    originalSend.call(xhr);
    if (xhr.status !== 200 && xhr.status !== 0) return null;
    const source = xhr.responseText;
    if (typeof source !== "string" || !source) return null;
    const prelude =
      `self.__lghWorkerBase=${JSON.stringify(absolute)};` +
      `(function(){var i=self.importScripts;if(typeof i!=="function")return;` +
      `self.importScripts=function(){var a=[];for(var k=0;k<arguments.length;k++){` +
      `try{a.push(new URL(arguments[k],self.__lghWorkerBase).href);}catch(e){a.push(arguments[k]);}}` +
      `return i.apply(self,a);};})();\n` +
      WORKER_DEEP_SEARCH_SOURCE + "\n";
    const blob = new Blob([prelude, source], { type: "text/javascript" });
    return URL.createObjectURL(blob);
  }

  function onWorkerDeepSearchMessage(event) {
    try {
      const data = event && event.data;
      if (!data || typeof data !== "object" || !data.__lghWorkerDeepSearch) return;
      if (typeof data.text === "string" && data.text.length > 0) {
        handleCapturedManifestText(data.text, data.url);
      } else if (typeof data.url === "string" && data.url.length > 0) {
        maybeTriggerPlaylist(data.url);
      }
    } catch {}
  }

  if (OriginalWorker && !SKIP_HOST_PATCHES) {
    try {
      const WrappedWorker = function (scriptUrl, options) {
        if (frameAllowed && (!options || options.type !== "module")) {
          try {
            const patched = buildPatchedWorkerUrl(scriptUrl);
            if (patched) {
              const worker = new OriginalWorker(patched, options);
              try {
                worker.addEventListener("message", onWorkerDeepSearchMessage);
              } catch {}
              return worker;
            }
          } catch {}
        }
        return new OriginalWorker(scriptUrl, options);
      };
      WrappedWorker.prototype = OriginalWorker.prototype;
      WrappedWorker.toString = function () {
        return OriginalWorker.toString();
      };
      win.Worker = WrappedWorker;
    } catch {}
  }

  // =========================================================================
  // PRESERVED QUIRK 3: VOLUME MEMORY + DIRECT MP4/WEBM VIDEO SCANNER
  // =========================================================================

  function initVolumeControl() {
    if (!frameAllowed) return false;
    const video = document.querySelector("video");
    if (!video) return false;

    try {
      const stored = localStorage.getItem("videoplayer");
      vidSettings = stored ? JSON.parse(stored) : { volume: 0.3 };
    } catch {
      vidSettings = { volume: 0.3 };
    }

    video.volume = vidSettings.volume ?? 0.3;
    const slider = document.querySelector("#volSlider") || document.querySelector('[aria-label="Volume"][role="slider"]');
    if (slider && !slider.dataset.hlsVolBound) {
      slider.dataset.hlsVolBound = "true";
      slider.addEventListener("mouseout", () => {
        vidSettings.volume = video.volume;
        try {
          localStorage.setItem("videoplayer", JSON.stringify(vidSettings));
        } catch {}
      });
    }
    return true;
  }

  function isMseByteRangeChunkUrl(url) {
    return typeof url === "string" && /[?&](?:bytestart|byteend)=/i.test(url);
  }

  function registerDirectVideoUrl(absUrl, video, estimatedBytes = 0, extra = null) {
    if (!frameAllowed) return null;
    if (isMseByteRangeChunkUrl(absUrl)) return null;
    const filtered = filterAndNormalizeUrl(absUrl);
    if (!filtered) return null;
    const targetUrl = filtered.url;
    const clean = getCleanUrl(targetUrl);
    if (cleanUrlToStreamId.has(clean)) {
      const existing = streamsById.get(cleanUrlToStreamId.get(clean));
      let changed = false;
      if (existing && !existing.estimatedBytes && estimatedBytes > 0) {
        existing.estimatedBytes = estimatedBytes;
        changed = true;
      }
      if (existing && extra?.isActivePost && !existing.isActivePost) {
        existing.isActivePost = true;
        changed = true;
      }
      if (existing && extra?.isSocial && !existing.isSocial) {
        existing.isSocial = true;
        changed = true;
      }
      if (changed) broadcastStream(existing);
      return existing || null;
    }

    const m = targetUrl.match(/\.(mp4|webm|m4v|mov|mp3|m4a)(?:[?#]|$)/i);
    const ext = extra?.ext || (m ? m[1].toLowerCase() : "mp4");
    const streamId = `dir_${hashString(clean)}`;
    cleanUrlToStreamId.set(clean, streamId);

    const stream = {
      streamId,
      kind: "direct",
      mediaCategory: extra?.mediaCategory || (/^(?:mp3|m4a)$/i.test(ext) ? "audio" : "video"),
      isSocial: Boolean(extra?.isSocial),
      isActivePost: Boolean(extra?.isActivePost),
      ext,
      directUrl: targetUrl,
      audioUrl: null,
      audioExt: null,
      hasSeparateAudio: false,
      customTitle: extra?.title || mediaTitleByCleanUrl.get(clean) || "",
      estimatedBytes: estimatedBytes || 0,
      durationSec: video && Number.isFinite(video.duration) ? Math.round(video.duration) : 0,
      durationText: video && Number.isFinite(video.duration) ? formatDurationShort(video.duration) : "",
    };

    streamsById.set(streamId, stream);
    initVolumeControl();
    broadcastStream(stream);
    return stream;
  }

  function registerDirectMediaUrl(url, mime = "video/mp4", title = "", extra = null) {
    const isAudio = /^audio\//i.test(mime || "");
    const ext = isAudio ? (/mp4|m4a/i.test(mime) ? "m4a" : "mp3") : "mp4";
    return registerDirectVideoUrl(url, null, 0, {
      mediaCategory: isAudio ? "audio" : "video",
      ext,
      title,
      isSocial: true,
      ...(extra || {}),
    });
  }

  function checkDirectVideoSource(video) {
    if (!frameAllowed || !video) return;
    const candidates = [video.currentSrc, video.src];
    video.querySelectorAll("source").forEach((s) => candidates.push(s.src));

    for (const src of candidates) {
      if (!src || src.startsWith("blob:") || src.startsWith("mediasource:") || src.startsWith("data:")) continue;
      const abs = toAbsoluteUrl(src);
      if (isPlaylistUrl(abs)) {
        maybeTriggerPlaylist(abs);
        return;
      }
      if (/\.(mp4|webm|m4v|mov)(?:[?#]|$)/i.test(abs)) {
        registerDirectVideoUrl(abs, video);
        return;
      }
    }
  }

  function attachVideoListeners(video) {
    if (!video || video.dataset.lghTracked) return;
    video.dataset.lghTracked = "true";

    checkDirectVideoSource(video);
    video.addEventListener("loadedmetadata", () => checkDirectVideoSource(video));
    video.addEventListener("playing", () => {
      checkDirectVideoSource(video);
      onVideoPlaying(video);
    });
    video.addEventListener("seeked", () => {
      if (video === activeVideo && playbackStarted) syncAndPrefetch();
    });
    video.addEventListener("emptied", () => onVideoEmptied(video));
    video.addEventListener("timeupdate", () => {
      if (!frameAllowed) return;
      if (!playbackStarted) {
        if (segments.length > 0 && !video.paused && !video.seeking && video.currentTime > 0) {
          onVideoPlaying(video);
        }
        return;
      }
      if (video !== activeVideo || !segments.length || !currentPlaybackSegment) return;
      fillForwardCache(currentPlaybackSegment);
    });

    if (!video.paused && !video.ended && video.readyState >= 3) {
      onVideoPlaying(video);
    }
  }

  document.addEventListener(
    "play",
    (e) => {
      if (e.target instanceof HTMLVideoElement) attachVideoListeners(e.target);
    },
    true
  );

  function loadDashManifest(manifestUrl, mpdText) {
    if (!frameAllowed || !DASH || typeof mpdText !== "string") return;
    const parsed = DASH.parseMpd(mpdText, manifestUrl);
    if (!parsed || (!parsed.videoTracks.length && !parsed.audioTracks.length)) return;
    const clean = getCleanUrl(manifestUrl || `dash:${UTILS?.hashText(mpdText) || Date.now()}`);
    if (cleanUrlToStreamId.has(clean)) return;
    const streamId = `dash_${hashString(clean)}`;
    cleanUrlToStreamId.set(clean, streamId);

    const subs = (parsed.subtitleTracks || []).map((st) => ({
      url: st.mediaUrl || st.segments?.[0]?.url || "",
      label: st.label || st.lang || "Subtitles",
      lang: st.lang || "",
      ext: /vtt/i.test(st.mimeType || "") ? "vtt" : "ttml",
    })).filter((s) => s.url);

    const stream = {
      streamId,
      kind: "dash",
      manifestUrl,
      durationSec: parsed.duration || 0,
      isLive: Boolean(parsed.isLive),
      hasUnsupportedDrm: Boolean(parsed.drm?.hasUnsupportedDrm),
      drmReason: parsed.drm?.reason || "",
      variants: parsed.videoTracks,
      audioTracks: parsed.audioTracks,
      subtitles: subs,
      customTitle: detectFrameMediaTitle() || "",
    };
    streamsById.set(streamId, stream);
    initVolumeControl();
    broadcastStream(stream);
  }

  function registerImageUrl(url, title = "", meta = null) {
    if (!frameAllowed || !url || !/^https?:\/\//i.test(url)) return;
    const clean = getCleanUrl(url);
    if (cleanUrlToStreamId.has(clean)) return;
    const streamId = `img_${hashString(clean)}`;
    cleanUrlToStreamId.set(clean, streamId);
    const ext = /\.png(?:$|\?)/i.test(url)
      ? "png"
      : /\.webp(?:$|\?)/i.test(url)
        ? "webp"
        : /\.gif(?:$|\?)/i.test(url)
          ? "gif"
          : "jpg";
    const stream = {
      streamId,
      kind: "attachment",
      mediaCategory: "image",
      isSocial: true,
      isActivePost: Boolean(meta?.isActivePost),
      ext,
      directUrl: url,
      customTitle: title || `Image.${ext}`,
      imageMeta: meta || null,
      estimatedBytes: 0,
    };
    streamsById.set(streamId, stream);
    initVolumeControl();
    broadcastStream(stream);
  }

  function registerFacebookCandidates(cands) {
    if (!Array.isArray(cands)) return;
    for (const cand of cands.slice(0, 24)) {
      if (cand.kind === "video" && cand.url) {
        registerDirectMediaUrl(cand.url, cand.mime || "video/mp4", cand.title || "Facebook Video", {
          isActivePost: Boolean(cand.isActivePost),
        });
      } else if (cand.kind === "image" && cand.url) {
        registerImageUrl(cand.url, cand.title || "Facebook Photo", {
          sourceUrl: cand.url,
          author: cand.author || "",
          caption: cand.title || "",
          isActivePost: Boolean(cand.isActivePost),
        });
      } else if (cand.kind === "dash" && cand.dashManifestText) {
        handleCapturedManifestText(cand.dashManifestText, cand.url || window.location.href);
      }
    }
  }

  function registerSocialCandidates(items) {
    if (!Array.isArray(items)) return;
    for (const item of items.slice(0, 32)) {
      if (item.kind === "dash" && item.dashManifestText) {
        handleCapturedManifestText(item.dashManifestText, item.url || window.location.href);
        continue;
      }
      if (!item?.url) continue;
      if (item.kind === "hls" || item.kind === "dash") {
        maybeTriggerPlaylist(item.url);
      } else if (item.kind === "image") {
        registerImageUrl(item.url, item.title || `${item.platform || "Social"} Photo`, {
          sourceUrl: item.url,
          author: item.author || "",
          caption: item.title || "",
        });
      } else if (item.kind === "video") {
        const st = registerDirectMediaUrl(item.url, item.mime || "video/mp4", item.title || "");
        if (st && Array.isArray(item.audioCandidates) && item.audioCandidates.length && !st.audioUrl) {
          st.audioCandidates = item.audioCandidates;
          st.audioUrl = item.audioCandidates[0];
          st.hasSeparateAudio = true;
          broadcastStream(st);
        }
      } else if (item.kind === "audio") {
        registerDirectMediaUrl(item.url, item.mime || "audio/mpeg", item.title || "");
      }
    }
  }

  function registerAttachmentUrl(url, title, ext) {
    if (!frameAllowed || !url) return;
    if (/^(?:vtt|srt|webvtt)$/i.test(ext || "") || /\.(?:vtt|srt)(?:[?#]|$)/i.test(url)) {
      registerSubtitleTrack(url, title || "");
      return;
    }
    const clean = getCleanUrl(url);
    if (cleanUrlToStreamId.has(clean)) return;
    const streamId = `att_${hashString(clean)}`;
    cleanUrlToStreamId.set(clean, streamId);
    const stream = {
      streamId,
      kind: "attachment",
      mediaCategory: "file",
      ext: ext || "pdf",
      directUrl: url,
      customTitle: title || `Attachment.${ext || "pdf"}`,
      estimatedBytes: 0,
    };
    streamsById.set(streamId, stream);
    broadcastStream(stream);
  }

  function registerLazyCourseLesson(lesson) {
    if (!frameAllowed || !lesson) return;
    if (lesson.hlsUrl) {
      const clean = getCleanUrl(lesson.hlsUrl);
      if (cleanUrlToStreamId.has(clean)) return;
      const streamId = `crs_${hashString(clean)}`;
      cleanUrlToStreamId.set(clean, streamId);
      const variantId = `v_${hashString(clean)}_0`;
      const stream = {
        streamId,
        kind: "hls",
        masterUrl: lesson.hlsUrl,
        lazyMaster: true,
        customTitle: lesson.title || "Course Lesson",
        durationSec: lesson.durationSec || 0,
        variants: [
          {
            id: variantId,
            url: lesson.hlsUrl,
            cleanUrl: clean,
            bandwidth: 0,
            width: 0,
            height: 0,
            frameRate: 0,
            label: "Best Quality (HLS)",
            audioUrl: null,
            audioName: "",
          },
        ],
        variantMediaById: new Map(),
        activeMedia: null,
        estimatedBytes: 0,
        hasSeparateAudio: false,
        subtitles: lesson.subtitles || [],
      };
      streamsById.set(streamId, stream);
      broadcastStream(stream);
      return;
    }
    if (lesson.mp4Url) {
      const clean = getCleanUrl(lesson.mp4Url);
      if (cleanUrlToStreamId.has(clean)) return;
      const streamId = `crs_${hashString(clean)}`;
      cleanUrlToStreamId.set(clean, streamId);
      const stream = {
        streamId,
        kind: "direct",
        ext: "mp4",
        directUrl: lesson.mp4Url,
        audioUrl: null,
        audioExt: null,
        hasSeparateAudio: false,
        customTitle: lesson.title || "Course Lesson",
        estimatedBytes: 0,
        durationText: formatDurationShort(lesson.durationSec || 0),
        subtitles: lesson.subtitles || [],
      };
      streamsById.set(streamId, stream);
      broadcastStream(stream);
    }
  }

  function registerEmbedMediaResult(media, embedReferer = null) {
    if (!frameAllowed || !media) return;
    const embedTitle = cleanMediaTitleCandidate(media.title || "");
    if (embedReferer && media.hlsUrls?.length) {
      for (const u of media.hlsUrls) {
        const origin = getOriginSafe(u);
        if (origin) customRefererByOrigin.set(origin, embedReferer);
      }
    }
    if (media.hlsUrls?.length > 0) {
      if (embedTitle) mediaTitleByCleanUrl.set(getCleanUrl(media.hlsUrls[0]), embedTitle);
      maybeTriggerPlaylist(media.hlsUrls[0]);
    } else if (media.progressive?.length > 0) {
      if (embedTitle) mediaTitleByCleanUrl.set(getCleanUrl(media.progressive[0].url), embedTitle);
      registerDirectVideoUrl(media.progressive[0].url, null, 0);
    }
    if (Array.isArray(media.subtitles)) {
      for (const sub of media.subtitles) {
        registerSubtitleTrack(sub.url, sub.label || "", sub.lang || "");
      }
    }
  }

  async function resolveDetectedEmbed(embed) {
    if (!frameAllowed || !EMBEDS || !embed) return;
    const key = `${embed.provider}:${embed.hlsUrl || embed.configUrl || embed.embedUrl || ""}`;
    if (!key || seenEmbedKeys.has(key)) return;
    seenEmbedKeys.add(key);

    try {
      if (embed.directMedia) {
        registerEmbedMediaResult(embed.directMedia, embed.embedUrl || window.location.href);
        return;
      }

      // PandaVideo, Mux, Cloudflare Stream — direct HLS master URL
      if (embed.hlsUrl) {
        const origin = getOriginSafe(embed.hlsUrl);
        if (origin && embed.embedUrl) customRefererByOrigin.set(origin, embed.embedUrl);
        maybeTriggerPlaylist(embed.hlsUrl);
        return;
      }

      // Vimeo config JSON
      if (embed.provider === "vimeo" && embed.configUrl) {
        const txt = await fetchTextSmart(embed.configUrl, embed.embedUrl || window.location.href);
        if (!txt) return;
        const json = originalJsonParse(txt);
        const media = EMBEDS.extractVimeoConfigMedia(json);
        if (media) registerEmbedMediaResult(media, embed.embedUrl || "https://player.vimeo.com/");
        return;
      }

      // Wistia media JSON
      if (embed.provider === "wistia" && embed.configUrl) {
        const txt = await fetchTextSmart(embed.configUrl, window.location.href);
        if (!txt) return;
        const json = originalJsonParse(txt);
        const media = EMBEDS.extractWistiaMediaJson(json);
        if (media) registerEmbedMediaResult(media, window.location.href);
        return;
      }

      // BunnyCDN embed HTML -> extract .m3u8
      if (embed.provider === "bunny" && embed.embedUrl) {
        const html = await fetchTextSmart(embed.embedUrl, window.location.href);
        const urls = EMBEDS.extractM3u8FromHtml(html);
        for (const u of urls) {
          const origin = getOriginSafe(u);
          if (origin) customRefererByOrigin.set(origin, embed.embedUrl);
          maybeTriggerPlaylist(u);
        }
      }
    } catch {}
  }

  let embedScanTimer = null;
  function scheduleEmbedScan() {
    if (!frameAllowed || !EMBEDS) return;
    if (embedScanTimer) return;
    embedScanTimer = setTimeout(() => {
      embedScanTimer = null;
      if (!frameAllowed) return;
      const found = EMBEDS.scanDocumentForEmbeds(document);
      for (const embed of found) {
        resolveDetectedEmbed(embed);
      }
    }, 350);
  }

  let courseScanDone = false;
  async function runCourseAdapterScan() {
    if (!frameAllowed || inIframe || !COURSES || courseScanDone) return;
    courseScanDone = true;
    try {
      const result = await COURSES.scanCoursePage(document, originalFetch);
      if (!result) return;
      for (const lesson of result.lessons || []) {
        registerLazyCourseLesson(lesson);
      }
      for (const att of result.attachments || []) {
        registerAttachmentUrl(att.url, att.title, att.ext);
      }
    } catch {}
  }

  let lastSocialScanHref = "";
  let socialSpaWatcherStarted = false;
  function runSocialAndFacebookScan(force = false) {
    if (!frameAllowed || inIframe) return;
    const href = window.location.href;
    if (!force && href === lastSocialScanHref) return;
    lastSocialScanHref = href;

    if (SOCIAL_FB && SOCIAL_FB.isFacebookHost(window.location.hostname)) {
      try {
        registerFacebookCandidates(SOCIAL_FB.minePageStatePayloads(document, win));
      } catch {}
    }
    if (SOCIAL && SOCIAL.detectPlatform(window.location.hostname)) {
      try {
        registerSocialCandidates(SOCIAL.mineSocialPage(document, win));
      } catch {}
    }
  }

  function startSocialSpaWatcher() {
    if (socialSpaWatcherStarted || inIframe) return;
    const isSocialHost =
      (SOCIAL_FB && SOCIAL_FB.isFacebookHost(window.location.hostname)) ||
      (SOCIAL && Boolean(SOCIAL.detectPlatform(window.location.hostname)));
    if (!isSocialHost) return;
    socialSpaWatcherStarted = true;

    const triggerRescan = () => {
      setTimeout(() => runSocialAndFacebookScan(false), 600);
    };
    window.addEventListener("popstate", triggerRescan);
    setInterval(() => {
      if (window.location.href !== lastSocialScanHref) {
        runSocialAndFacebookScan(false);
      }
    }, 1500);
  }

  function scanVideoTrackElements() {
    if (!frameAllowed) return;
    try {
      for (const tr of document.querySelectorAll("video track[src]")) {
        const kind = (tr.getAttribute("kind") || "subtitles").toLowerCase();
        if (kind !== "subtitles" && kind !== "captions") continue;
        const src = tr.getAttribute("src");
        if (!src) continue;
        registerSubtitleTrack(
          toAbsoluteUrl(src),
          tr.getAttribute("label") || tr.getAttribute("srclang") || "",
          tr.getAttribute("srclang") || ""
        );
      }
    } catch {}
  }

  let passiveObserverStarted = false;
  const passiveSeenUrls = new Set();
  function startPassivePerformanceObserver() {
    if (passiveObserverStarted || typeof PerformanceObserver !== "function") return;
    passiveObserverStarted = true;
    const inspectEntry = (entry) => {
      if (!frameAllowed || !entry?.name) return;
      const url = entry.name;
      if (passiveSeenUrls.size > 1500) passiveSeenUrls.clear();
      if (passiveSeenUrls.has(url)) return;
      if (/\.(?:m3u8|mpd)(?:[?#]|$)/i.test(url)) {
        passiveSeenUrls.add(url);
        maybeTriggerPlaylist(url);
      } else if (/\.(?:vtt|srt|ttml|dfxp)(?:[?#]|$)/i.test(url)) {
        passiveSeenUrls.add(url);
        registerSubtitleTrack(url);
      }
    };
    try {
      const po = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) inspectEntry(entry);
      });
      po.observe({ type: "resource", buffered: true });
    } catch {}
  }

  function scanExistingVideos() {
    if (!frameAllowed) return;
    startPassivePerformanceObserver();
    document.querySelectorAll("video").forEach(attachVideoListeners);
    scanVideoTrackElements();
    scheduleEmbedScan();
    if (!inIframe) {
      setTimeout(runCourseAdapterScan, 900);
      setTimeout(() => runSocialAndFacebookScan(true), 400);
      setTimeout(() => runSocialAndFacebookScan(true), 2200);
      startSocialSpaWatcher();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scanExistingVideos);
  } else {
    scanExistingVideos();
  }

  // Watch dynamically inserted <video> and embed <iframe> elements
  const observeVideoInserts = () => {
    const root = document.documentElement;
    if (!root) return;
    const mo = new MutationObserver((records) => {
      if (!frameAllowed) return;
      let sawEmbedNode = false;
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (node instanceof HTMLVideoElement) {
            attachVideoListeners(node);
          } else if (node instanceof HTMLIFrameElement || node?.tagName === "MUX-PLAYER") {
            sawEmbedNode = true;
          } else if (node && node.querySelectorAll) {
            node.querySelectorAll("video").forEach(attachVideoListeners);
            if (node.querySelector("iframe, mux-player")) sawEmbedNode = true;
          }
        }
      }
      if (sawEmbedNode) scheduleEmbedScan();
    });
    mo.observe(root, { childList: true, subtree: true });
  };
  observeVideoInserts();

  // =========================================================================
  // STAGGERED FILE SAVING & UNIVERSAL DOWNLOAD EXECUTOR
  // =========================================================================

  const SAVE_CLICK_INTERVAL_MS = 250;
  const saveBlobQueue = [];
  let saveBlobTimer = null;
  let lastSaveClickAt = 0;

  function sanitizeBaseTitle(rawTitle) {
    const cleaned = String(rawTitle || document.title || "video")
      .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned.slice(0, 90) || "video";
  }

  const pendingRouteAcks = new Map();
  const pendingBlobSaves = new Map();
  const SAVE_CHUNK_BYTES = 2 * 1024 * 1024;

  function inferEngineFolder(folderHint, fileName = "", mime = "") {
    if (folderHint === "video" || folderHint === "audio" || folderHint === "images" || folderHint === "docs") {
      return folderHint;
    }
    if (folderHint === "image" || folderHint === "photo") {
      return "images";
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

  function registerDownloadRoute(url, fileName, folder) {
    return new Promise((resolve) => {
      const routeId = `eng_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      const done = () => {
        const entry = pendingRouteAcks.get(routeId);
        if (!entry) return;
        clearTimeout(entry.timer);
        pendingRouteAcks.delete(routeId);
        resolve();
      };
      const timer = setTimeout(done, 120);
      pendingRouteAcks.set(routeId, { done, timer });
      postToBridge("register-download-route", { routeId, url, fileName, folder });
    });
  }

  /**
   * Opens a streaming disk sink over the extension's offscreen direct-fs Port.
   * Streams chunks as they arrive with Transferable ArrayBuffers + backpressure acks
   * so multi-GB downloads stay flat-RAM. Falls back to bounded Blob when unavailable.
   */
  async function createStreamingSink(fileName, folder = "", mime = "application/octet-stream") {
    const resolvedFolder = inferEngineFolder(folder, fileName, mime);
    if (runtimeSettings.autoSave === false) {
      const parts = [];
      return {
        mode: "blob-fallback",
        async write(chunk) {
          parts.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
        },
        async close() {
          const blob = new Blob(parts, { type: mime });
          parts.length = 0;
          await saveMediaBlob(blob, fileName, resolvedFolder);
          return true;
        },
        abort() {
          parts.length = 0;
        },
      };
    }
    const saveId = `sink_${Date.now()}_${++blobSaveSeq}`;
    let resolveReady;
    let resolveDone;
    let ackResolver = null;
    let doneResolved = false;
    let seq = 0;

    const readyPromise = new Promise((r) => { resolveReady = r; });
    const donePromise = new Promise((r) => { resolveDone = r; });

    const finishDone = (ok) => {
      if (doneResolved) return;
      doneResolved = true;
      if (ackResolver) {
        const fn = ackResolver;
        ackResolver = null;
        fn(false);
      }
      resolveDone(Boolean(ok));
    };

    pendingBlobSaves.set(saveId, {
      onReady: (ok) => resolveReady(Boolean(ok)),
      onAck: () => {
        if (ackResolver) {
          const fn = ackResolver;
          ackResolver = null;
          fn(true);
        }
      },
      onDone: (ok) => finishDone(ok),
    });

    postToBridge("save-blob-start", { saveId, fileName, folder: resolvedFolder, mime });
    const readyTimer = setTimeout(() => resolveReady(false), 3000);
    const isReady = await readyPromise;
    clearTimeout(readyTimer);

    if (!isReady || doneResolved) {
      pendingBlobSaves.delete(saveId);
      // Bounded Blob fallback (Firefox / no offscreen port)
      const parts = [];
      return {
        mode: "blob-fallback",
        async write(chunk) {
          parts.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
        },
        async close() {
          const blob = new Blob(parts, { type: mime });
          parts.length = 0;
          await saveMediaBlob(blob, fileName, resolvedFolder);
          return true;
        },
        abort() {
          parts.length = 0;
        },
      };
    }

    // Encode binary chunks to base64 in MAIN world so window.postMessage carries
    // a plain primitive string across Firefox's MAIN->ISOLATED Xray boundary.
    const bytesToBase64 = (bytes) => {
      const CHUNK = 0x8000;
      const parts = [];
      for (let i = 0; i < bytes.length; i += CHUNK) {
        parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
      }
      return btoa(parts.join(""));
    };

    let totalWritten = 0;
    return {
      mode: "streaming-port",
      async write(chunk) {
        if (doneResolved) throw new Error("Streaming sink closed");
        const u8 = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        for (let offset = 0; offset < u8.byteLength; offset += SAVE_CHUNK_BYTES) {
          const slice = u8.subarray(offset, Math.min(u8.byteLength, offset + SAVE_CHUNK_BYTES));
          const byteLength = slice.byteLength;
          const b64 = byteLength ? bytesToBase64(slice) : "";
          totalWritten += byteLength;
          const ackPromise = new Promise((r) => { ackResolver = r; });
          const ackTimer = setTimeout(() => {
            if (ackResolver) {
              const fn = ackResolver;
              ackResolver = null;
              fn(false);
            }
          }, 15000);
          window.postMessage(
            {
              __lghChannel: CH_TO_ISOLATED,
              type: "save-blob-chunk",
              detail: { saveId, seq: seq++, b64, byteLength },
            },
            "*"
          );
          const acked = await ackPromise;
          clearTimeout(ackTimer);
          if (!acked || doneResolved) throw new Error("Streaming sink write failed");
        }
      },
      async close() {
        postToBridge("save-blob-end", { saveId, expectedSize: totalWritten });
        const doneTimer = setTimeout(() => finishDone(false), 30000);
        const ok = await donePromise;
        clearTimeout(doneTimer);
        pendingBlobSaves.delete(saveId);
        return Boolean(ok);
      },
      abort() {
        finishDone(false);
        pendingBlobSaves.delete(saveId);
      },
    };
  }

  async function saveBlobViaExtension(blob, fileName, folder) {
    const saveId = `esv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    let resolveReady;
    let resolveDone;
    let ackResolver = null;
    let doneResolved = false;

    const readyPromise = new Promise((r) => { resolveReady = r; });
    const donePromise = new Promise((r) => { resolveDone = r; });

    const finishDone = (ok) => {
      if (doneResolved) return;
      doneResolved = true;
      resolveReady(false);
      if (ackResolver) {
        const fn = ackResolver;
        ackResolver = null;
        fn(false);
      }
      resolveDone(Boolean(ok));
    };

    pendingBlobSaves.set(saveId, {
      onReady: (ok) => resolveReady(Boolean(ok)),
      onAck: () => {
        if (ackResolver) {
          const fn = ackResolver;
          ackResolver = null;
          fn(true);
        }
      },
      onDone: (ok) => finishDone(ok),
    });

    try {
      const totalSize = blob?.size || 0;
      postToBridge("save-blob-start", {
        saveId,
        fileName,
        folder,
        mime: blob?.type || "application/octet-stream",
        expectedSize: totalSize,
      });

      const readyTimer = setTimeout(() => resolveReady(false), 3000);
      const isReady = await readyPromise;
      clearTimeout(readyTimer);
      if (!isReady || doneResolved) return false;

      const bytesToBase64 = (bytes) => {
        const CHUNK = 0x8000;
        const parts = [];
        for (let i = 0; i < bytes.length; i += CHUNK) {
          parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
        }
        return btoa(parts.join(""));
      };

      for (let offset = 0, seq = 0; offset < totalSize; offset += SAVE_CHUNK_BYTES, seq++) {
        if (doneResolved) return false;
        const buf = await blob.slice(offset, Math.min(totalSize, offset + SAVE_CHUNK_BYTES)).arrayBuffer();
        const byteLength = buf.byteLength;
        const b64 = byteLength ? bytesToBase64(new Uint8Array(buf)) : "";
        const ackPromise = new Promise((r) => { ackResolver = r; });
        const ackTimer = setTimeout(() => {
          if (ackResolver) {
            const fn = ackResolver;
            ackResolver = null;
            fn(false);
          }
        }, 15000);
        window.postMessage(
          {
            __lghChannel: CH_TO_ISOLATED,
            type: "save-blob-chunk",
            detail: { saveId, seq, b64, byteLength },
          },
          "*"
        );
        const acked = await ackPromise;
        clearTimeout(ackTimer);
        if (!acked || doneResolved) return false;
      }

      postToBridge("save-blob-end", { saveId, expectedSize: totalSize });
      const doneTimer = setTimeout(() => finishDone(false), 15000);
      const ok = await donePromise;
      clearTimeout(doneTimer);
      return Boolean(ok);
    } catch {
      return false;
    } finally {
      pendingBlobSaves.delete(saveId);
    }
  }

  function flushSaveBlobQueue() {
    if (!saveBlobQueue.length) {
      saveBlobTimer = null;
      return;
    }
    const now = Date.now();
    const wait = Math.max(0, SAVE_CLICK_INTERVAL_MS - (now - lastSaveClickAt));
    if (wait > 0) {
      saveBlobTimer = setTimeout(flushSaveBlobQueue, wait);
      return;
    }
    saveBlobTimer = null;
    const { blob, fileName, folder, resolve, reject } = saveBlobQueue.shift();
    lastSaveClickAt = Date.now();
    (async () => {
      try {
        const resolvedFolder = inferEngineFolder(folder, fileName, blob?.type);
        const savedSilently =
          runtimeSettings.autoSave !== false
            ? await saveBlobViaExtension(blob, fileName, resolvedFolder)
            : false;

        if (!savedSilently) {
          const blobUrl = URL.createObjectURL(blob);
          await registerDownloadRoute(blobUrl, fileName, resolvedFolder);
          const a = document.createElement("a");
          a.href = blobUrl;
          a.download = fileName;
          (document.body || document.documentElement).appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        }
        resolve();
      } catch (err) {
        reject(err);
      }
      if (saveBlobQueue.length) {
        saveBlobTimer = setTimeout(flushSaveBlobQueue, SAVE_CLICK_INTERVAL_MS);
      }
    })();
  }

  function saveMediaBlob(blob, fileName, folder = "", meta = null) {
    return new Promise((resolve, reject) => {
      (async () => {
        let outBlob = blob;
        try {
          if (
            runtimeSettings.embedMetadata !== false &&
            META &&
            blob instanceof Blob &&
            (/^image\/(?:jpeg|jpg|png)/i.test(blob.type || "") || /\.(?:jpe?g|png)$/i.test(fileName || ""))
          ) {
            const raw = new Uint8Array(await blob.arrayBuffer());
            const enriched = META.embedImageMetadata(raw, blob.type || "", {
              pageUrl: window.location.href,
              title: document.title || fileName,
              ...(meta || {}),
            });
            if (enriched && enriched.byteLength >= raw.byteLength) {
              outBlob = new Blob([enriched], { type: blob.type || "image/jpeg" });
            }
          }
        } catch {}
        saveBlobQueue.push({ blob: outBlob, fileName, folder, resolve, reject });
        if (saveBlobTimer === null) flushSaveBlobQueue();
      })();
    });
  }

  async function downloadPlaylistSegments(media, signal, cryptoKeyCache, onSegmentDone, taskId = null) {
    const list = media.segmentMeta;
    const total = list.length;
    const buffers = new Array(total);
    let nextIdx = 0;

    async function getCryptoKey(keyUri) {
      if (cryptoKeyCache.has(keyUri)) return cryptoKeyCache.get(keyUri);
      const keyPromise = (async () => {
        const rawKey = await fetchBufferSmart(keyUri, signal, 3);
        return await crypto.subtle.importKey("raw", rawKey, { name: "AES-CBC" }, false, ["decrypt"]);
      })();
      cryptoKeyCache.set(keyUri, keyPromise);
      return keyPromise;
    }

    let initBuf = null;
    if (media.initMapUrl) {
      const initHeaders = media.initMapRange
        ? { Range: `bytes=${media.initMapRange.start}-${media.initMapRange.end}` }
        : {};
      initBuf = await fetchBufferSmart(media.initMapUrl, signal, 3, null, initHeaders);
    }

    async function worker() {
      while (nextIdx < total && !signal.aborted) {
        if (taskId) await waitIfPaused(taskId, signal);
        if (signal.aborted) break;
        const i = nextIdx++;
        const meta = list[i];

        let rawBuf;
        if (!meta.byteRange && isCached(meta.url)) {
          rawBuf = new Uint8Array(getCachedSegment(meta.url)).slice().buffer;
        } else {
          const segHeaders = meta.byteRange
            ? { Range: `bytes=${meta.byteRange.start}-${meta.byteRange.end}` }
            : {};
          rawBuf = await fetchBufferSmart(meta.url, signal, 3, null, segHeaders);
        }

        if (meta.key && meta.key.method === "AES-128" && meta.key.uri) {
          const cryptoKey = await getCryptoKey(meta.key.uri);
          const iv = meta.key.iv || seqToIv(meta.seq);
          rawBuf = await crypto.subtle.decrypt({ name: "AES-CBC", iv }, cryptoKey, rawBuf);
        }

        if (UTILS) {
          if (UTILS.looksLikeHtml(rawBuf)) {
            throw new Error(`Segment ${i + 1} returned an HTML/XML error page instead of media`);
          }
          const stripped = UTILS.stripImageWrapper(rawBuf);
          buffers[i] = stripped instanceof Uint8Array ? stripped : new Uint8Array(stripped);
        } else {
          buffers[i] = new Uint8Array(rawBuf);
        }
        onSegmentDone(buffers[i].byteLength);
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(CONFIG.DOWNLOAD_CONCURRENCY, Math.max(1, total)) }, worker)
    );

    if (signal.aborted) {
      throw new DOMException("Download cancelled", "AbortError");
    }

    return {
      initBuf: initBuf ? new Uint8Array(initBuf) : null,
      buffers,
    };
  }

  const taskPauseControls = new Map(); // taskId -> { paused, waiters, setPausedState }
  const queuedDownloads = []; // Array<{ resolve, signal }>
  let runningDownloads = 0;

  function waitIfPaused(taskId, signal) {
    const ctrl = taskPauseControls.get(taskId);
    if (!ctrl || !ctrl.paused) return Promise.resolve();
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException("Download cancelled", "AbortError"));
      const onDone = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = () => {
        ctrl.waiters = ctrl.waiters.filter((w) => w !== onDone);
        reject(new DOMException("Download cancelled", "AbortError"));
      };
      ctrl.waiters.push(onDone);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  function waitForQueueTurn(signal) {
    if (runningDownloads === 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException("Download cancelled", "AbortError"));
      const entry = { resolve: null, signal };
      const onAbort = () => {
        const idx = queuedDownloads.indexOf(entry);
        if (idx !== -1) queuedDownloads.splice(idx, 1);
        reject(new DOMException("Download cancelled", "AbortError"));
      };
      entry.resolve = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      queuedDownloads.push(entry);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  function pumpDownloadQueue() {
    while (runningDownloads === 0 && queuedDownloads.length > 0) {
      const next = queuedDownloads.shift();
      if (next && !next.signal?.aborted) {
        next.resolve();
        break;
      }
    }
  }

  async function downloadAndSaveSubtitle(subtitleUrl, videoBaseTitle, lang = "", ext = "vtt") {
    if (!subtitleUrl) return;
    try {
      let text = await fetchTextSmart(subtitleUrl);
      if (!text) return;

      // If subtitleUrl points to an HLS subtitle playlist (.m3u8), fetch and merge VTT chunks
      if (text.includes("#EXTM3U")) {
        const media = parseMediaPlaylistText(text, subtitleUrl);
        if (media.segments.length > 0) {
          const parts = [];
          for (let i = 0; i < media.segments.length; i++) {
            const chunkText = await fetchTextSmart(media.segments[i]).catch(() => "");
            if (!chunkText) continue;
            if (i === 0) {
              parts.push(chunkText.trim());
            } else {
              parts.push(chunkText.replace(/^\uFEFF?WEBVTT[^\r\n]*\r?\n(?:X-TIMESTAMP-MAP=[^\r\n]*\r?\n)?\s*/i, "").trim());
            }
          }
          text = parts.filter(Boolean).join("\n\n") + "\n";
        }
      }

      // Convert TTML/DFXP XML subtitles to VTT/SRT automatically
      if (SUBS?.isTtmlText && SUBS.isTtmlText(text)) {
        const targetFmt = ext === "srt" ? "srt" : "vtt";
        text = SUBS.convertTtml(text, targetFmt, { stripSdh: Boolean(runtimeSettings.stripSdh) });
        ext = targetFmt;
      } else if (runtimeSettings.stripSdh && SUBS?.stripSdhFromSubtitleFile) {
        text = SUBS.stripSdhFromSubtitleFile(text);
      }

      const safeExt = /\.srt(?:[?#]|$)/i.test(subtitleUrl) || ext === "srt" ? "srt" : "vtt";
      const safeLang = String(lang || "").replace(/[^a-z0-9_-]+/gi, "").slice(0, 12);
      const fileName = safeLang
        ? `${videoBaseTitle}.${safeLang}.${safeExt}`
        : `${videoBaseTitle}.${safeExt}`;
      const mime = safeExt === "srt" ? "application/x-subrip;charset=utf-8" : "text/vtt;charset=utf-8";
      await saveMediaBlob(new Blob([text], { type: mime }), fileName, "video");
    } catch (err) {
      warn("Subtitle download failed:", err);
    }
  }

  async function executeStreamDownload(cmd) {
    const {
      taskId,
      streamKey = null,
      streamId,
      variantId,
      includeAudio = true,
      downloadSubtitle = false,
      subtitleUrl = null,
      subtitleLang = "",
      subtitleExt = "vtt",
      queued = false,
      pageTitle,
    } = cmd;
    const stream = streamsById.get(streamId);
    if (!stream) return;

    const controller = new AbortController();
    activeDownloadControllers.set(taskId, controller);

    const baseTitle = sanitizeBaseTitle(pageTitle);
    const startedAt = Date.now();
    let lastEmitAt = 0;

    const taskState = {
      taskId,
      streamKey,
      streamId,
      variantId: variantId || null,
      includeAudio,
      pageTitle: baseTitle,
      fileName: `${baseTitle}.${stream.kind === "direct" ? stream.ext : "mp4"}`,
      state: queued && runningDownloads > 0 ? "queued" : "preparing",
      received: 0,
      total: null,
      doneSegs: 0,
      totalSegs: 0,
      startedAt,
      finished: false,
      error: "",
    };

    const emitTask = (force = false) => {
      const now = Date.now();
      if (!force && now - lastEmitAt < 85) return;
      lastEmitAt = now;
      postToBridge("task-upsert", { task: { ...taskState } });
    };

    taskPauseControls.set(taskId, {
      paused: false,
      waiters: [],
      setPausedState(nextPaused) {
        this.paused = nextPaused;
        if (!taskState.finished) {
          taskState.state = nextPaused ? "paused" : "downloading";
          emitTask(true);
        }
        if (!nextPaused) {
          const list = this.waiters.splice(0, this.waiters.length);
          for (const w of list) w();
        }
      },
    });

    let countedAsRunning = false;
    try {
      if (queued && runningDownloads > 0) {
        emitTask(true);
        await waitForQueueTurn(controller.signal);
      }
      runningDownloads++;
      countedAsRunning = true;
      // ---------------------------------------------------------------------
      // A0. ATTACHMENT / SUBTITLE DOWNLOAD (.pdf / .zip / .vtt / .srt / etc.)
      // ---------------------------------------------------------------------
      if (stream.kind === "hls" && stream.isLive && !cmd.forceVod) {
        // LIVE HLS recording loop: poll playlist at targetDuration/2, append new segments, remux on stop
        const variant = (stream.variants || []).find((v) => v.id === variantId) || stream.variants?.[0];
        const playlistUrl = variant?.url || stream.masterUrl;
        if (!playlistUrl) throw new Error("No live playlist URL");
        const recBase = sanitizeBaseTitle(stream.customTitle || baseTitle);
        taskState.fileName = `${recBase}_live.mp4`;
        taskState.state = "downloading";
        emitTask(true);

        const recordedSegs = [];
        const seenSegUrls = new Set();
        const startedAt = Date.now();

        while (!controller.signal.aborted) {
          let plText = "";
          try {
            plText = await fetchTextSmart(playlistUrl);
          } catch {}
          if (plText && plText.includes("#EXTM3U")) {
            const media = parseMediaPlaylistText(plText, playlistUrl);
            for (const segUrl of media.segments || []) {
              if (controller.signal.aborted) break;
              const cleanSeg = getCleanUrl(segUrl);
              if (seenSegUrls.has(cleanSeg)) continue;
              seenSegUrls.add(cleanSeg);
              try {
                const segBuf = await fetchBufferSmart(segUrl, controller.signal, 2);
                recordedSegs.push(segBuf);
                taskState.received += segBuf.byteLength;
                engineBus?.emit("LIVE_TICK", { taskId, bytes: taskState.received, elapsedMs: Date.now() - startedAt, segments: recordedSegs.length });
                emitTask(false);
              } catch {}
            }
            if (plText.includes("#EXT-X-ENDLIST")) break;
            const pollMs = Math.max(1500, Math.round(((media.targetDuration || 4) * 1000) / 2));
            await new Promise((r) => {
              const t = setTimeout(r, pollMs);
              controller.signal.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true });
            });
          } else {
            await new Promise((r) => setTimeout(r, 2000));
          }
        }

        if (recordedSegs.length > 0) {
          taskState.state = "remuxing";
          emitTask(true);
          let outBlob = null;
          const muxer = win.__LGH_MUXER__;
          if (runtimeSettings.remuxMp4 !== false && muxer?.remuxTsToMp4) {
            try {
              const remuxed = muxer.remuxTsToMp4(recordedSegs);
              if (remuxed?.ok) outBlob = new Blob(remuxed.parts, { type: "video/mp4" });
            } catch {}
          }
          if (!outBlob) outBlob = new Blob(recordedSegs, { type: "video/mp2t" });
          taskState.state = "saving";
          taskState.received = outBlob.size;
          taskState.total = outBlob.size;
          emitTask(true);
          await saveMediaBlob(outBlob, taskState.fileName, "video");
        }
        taskState.state = "completed";
        taskState.finished = true;
        emitTask(true);
        return;
      }

      if (stream.kind === "attachment") {
        const attName = sanitizeBaseTitle(stream.customTitle || baseTitle);
        const ext = stream.ext || "pdf";
        taskState.fileName = attName.toLowerCase().endsWith(`.${ext}`) ? attName : `${attName}.${ext}`;
        taskState.state = "downloading";
        emitTask(true);

        const buf = await fetchBufferSmart(stream.directUrl, controller.signal, 2, (loaded, total) => {
          taskState.received = loaded;
          taskState.total = total > 0 ? total : null;
          emitTask(false);
        });

        taskState.received = buf.byteLength;
        taskState.total = buf.byteLength;
        taskState.state = "saving";
        emitTask(true);

        const mimeMap = {
          pdf: "application/pdf",
          zip: "application/zip",
          vtt: "text/vtt",
          srt: "application/x-subrip",
          jpg: "image/jpeg",
          jpeg: "image/jpeg",
          png: "image/png",
          webp: "image/webp",
          gif: "image/gif",
        };
        const outFolder =
          stream.mediaCategory === "image"
            ? "images"
            : stream.mediaCategory === "audio"
              ? "audio"
              : "docs";
        await saveMediaBlob(
          new Blob([buf], { type: mimeMap[ext] || "application/octet-stream" }),
          taskState.fileName,
          outFolder,
          stream.imageMeta || null
        );

        taskState.state = "completed";
        taskState.finished = true;
        emitTask(true);
        return;
      }

      // ---------------------------------------------------------------------
      // A1. MPEG-DASH DOWNLOAD (MPD SegmentTemplate / Timeline / List / SegmentBase)
      // ---------------------------------------------------------------------
      if (stream.kind === "dash") {
        const dashBaseTitle = stream.customTitle ? sanitizeBaseTitle(stream.customTitle) : baseTitle;
        const audioOnly = Boolean(cmd.audioOnly);
        const vTrack = audioOnly
          ? null
          : ((stream.variants || []).find((v) => v.id === variantId) || stream.variants?.[0] || null);
        const aTrack = (includeAudio || audioOnly) ? (stream.audioTracks?.[0] || null) : null;
        if (!vTrack && !aTrack) throw new Error("No downloadable tracks in DASH manifest");

        taskState.fileName = audioOnly ? `${dashBaseTitle}.m4a` : `${dashBaseTitle}.mp4`;
        taskState.state = "downloading";
        emitTask(true);

        async function fetchDashTrack(track) {
          if (!track) return { initBuf: null, segments: [] };
          let initBuf = null;
          if (track.initUrl) {
            const hdrs = track.initRange ? { Range: `bytes=${track.initRange.start}-${track.initRange.end}` } : {};
            initBuf = await fetchBufferSmart(track.initUrl, controller.signal, 3, null, hdrs);
          }

          let segList = Array.isArray(track.segments) ? [...track.segments] : [];
          // Expand SegmentBase via sidx box if indexRange is present
          if (track.addressing === "SegmentBase" && track.indexRange && DASH?.parseSidxBox) {
            const sidxBuf = await fetchBufferSmart(
              track.mediaUrl || track.initUrl,
              controller.signal,
              3,
              null,
              { Range: `bytes=${track.indexRange.start}-${track.indexRange.end}` }
            );
            const sidxSegs = DASH.parseSidxBox(sidxBuf, track.indexRange.start);
            if (sidxSegs.length) {
              segList = sidxSegs.map((s) => ({
                url: track.mediaUrl || track.initUrl,
                range: s.range,
                duration: s.duration,
              }));
            }
          }

          const bufs = new Array(segList.length);
          let idx = 0;
          const worker = async () => {
            while (idx < segList.length) {
              const cur = idx++;
              const seg = segList[cur];
              const hdrs = seg.range ? { Range: `bytes=${seg.range.start}-${seg.range.end}` } : {};
              const data = await fetchBufferSmart(seg.url, controller.signal, 3, null, hdrs);
              bufs[cur] = data;
              taskState.received += data.byteLength;
              emitTask(false);
            }
          };
          await Promise.all(Array.from({ length: Math.min(4, Math.max(1, segList.length)) }, worker));
          return { initBuf, segments: bufs.filter(Boolean) };
        }

        const [vRes, aRes] = await Promise.all([
          fetchDashTrack(vTrack),
          fetchDashTrack(aTrack),
        ]);

        const muxer = win.__LGH_MUXER__;
        let outBlob = null;
        if (vRes.initBuf && aRes.initBuf && muxer?.muxFmp4Tracks) {
          taskState.state = "remuxing";
          emitTask(true);
          const merged = muxer.muxFmp4Tracks(vRes.initBuf, vRes.segments, aRes.initBuf, aRes.segments);
          if (merged.ok) outBlob = new Blob(merged.parts, { type: "video/mp4" });
        }
        if (!outBlob && vRes.segments.length === 1 && aRes.segments.length === 1 && !vRes.initBuf && MP4_MERGE?.mergeMp4Buffers) {
          try {
            taskState.state = "remuxing";
            emitTask(true);
            const mergedBytes = MP4_MERGE.mergeMp4Buffers(vRes.segments[0], aRes.segments[0]);
            outBlob = new Blob([mergedBytes], { type: "video/mp4" });
          } catch {}
        }
        if (!outBlob) {
          const parts = [];
          if (vRes.initBuf) parts.push(vRes.initBuf);
          parts.push(...vRes.segments);
          if (!parts.length && aRes.initBuf) parts.push(aRes.initBuf);
          if (!parts.length) parts.push(...aRes.segments);
          outBlob = new Blob(parts, { type: "video/mp4" });
        }

        taskState.received = outBlob.size;
        taskState.total = outBlob.size;
        taskState.state = "saving";
        emitTask(true);
        await saveMediaBlob(outBlob, taskState.fileName, "video");
        if (downloadSubtitle && subtitleUrl) {
          await downloadAndSaveSubtitle(subtitleUrl, dashBaseTitle, subtitleLang, subtitleExt);
        }
        taskState.state = "completed";
        taskState.finished = true;
        emitTask(true);
        return;
      }

      // ---------------------------------------------------------------------
      // A. DIRECT VIDEO DOWNLOAD (.mp4 / .webm / .m4v / .mov, + optional paired audio)
      // ---------------------------------------------------------------------
      if (stream.kind === "direct") {
        const directBaseTitle = stream.customTitle ? sanitizeBaseTitle(stream.customTitle) : baseTitle;
        taskState.fileName = `${directBaseTitle}.${stream.ext}`;
        taskState.state = "downloading";
        emitTask(true);

        const buf = await fetchBufferSmart(stream.directUrl, controller.signal, 2, (loaded, total) => {
          taskState.received = loaded;
          taskState.total = total > 0 ? total : null;
          emitTask(false);
        });

        if (UTILS && UTILS.looksLikeHtml(buf)) {
          throw new Error("Server returned an HTML/XML error page instead of media");
        }

        let audioBuf = null;
        if (includeAudio && (stream.audioUrl || stream.audioCandidates?.length)) {
          const candidates = stream.audioCandidates?.length ? stream.audioCandidates : [stream.audioUrl];
          for (const aUrl of candidates) {
            if (!aUrl) continue;
            try {
              const fetchedAudio = await fetchBufferSmart(aUrl, controller.signal, 1, (loaded) => {
                taskState.received = buf.byteLength + loaded;
                emitTask(false);
              });
              if (fetchedAudio && fetchedAudio.byteLength > 256 && (!UTILS || !UTILS.looksLikeHtml(fetchedAudio))) {
                audioBuf = fetchedAudio;
                break;
              }
            } catch {}
          }
          if (!audioBuf) {
            warn("Failed to download paired audio track, saving video track");
          }
        }

        const muxer = win.__LGH_MUXER__;
        if (audioBuf && (muxer?.muxFmp4Tracks || MP4_MERGE?.mergeMp4Buffers)) {
          taskState.state = "remuxing";
          emitTask(true);
          let outBlob = null;
          if (muxer?.muxFmp4Tracks) {
            try {
              const merged = muxer.muxFmp4Tracks(buf, [], audioBuf, []);
              if (merged.ok) outBlob = new Blob(merged.parts, { type: "video/mp4" });
            } catch {}
          }
          if (!outBlob && MP4_MERGE?.mergeMp4Buffers) {
            try {
              const mergedBytes = MP4_MERGE.mergeMp4Buffers(buf, audioBuf);
              outBlob = new Blob([mergedBytes], { type: "video/mp4" });
            } catch {}
          }
          if (outBlob) {
            taskState.fileName = `${directBaseTitle}.mp4`;
            taskState.received = outBlob.size;
            taskState.total = outBlob.size;
            taskState.state = "saving";
            emitTask(true);
            await saveMediaBlob(outBlob, taskState.fileName);
            if (downloadSubtitle && subtitleUrl) {
              await downloadAndSaveSubtitle(subtitleUrl, directBaseTitle, subtitleLang, subtitleExt);
            }
            taskState.state = "completed";
            taskState.finished = true;
            emitTask(true);
            return;
          }
        }

        taskState.received = buf.byteLength;
        taskState.total = buf.byteLength;
        taskState.state = "saving";
        emitTask(true);

        const mime = stream.ext === "webm" ? "video/webm" : stream.ext === "mov" ? "video/quicktime" : "video/mp4";
        await saveMediaBlob(new Blob([buf], { type: mime }), taskState.fileName);

        if (audioBuf) {
          const aExt = stream.audioExt || "m4a";
          const aMime = aExt === "webm" ? "audio/webm" : aExt === "mp3" ? "audio/mpeg" : "audio/mp4";
          await saveMediaBlob(new Blob([audioBuf], { type: aMime }), `${directBaseTitle}.audio.${aExt}`);
        }
        if (downloadSubtitle && subtitleUrl) {
          await downloadAndSaveSubtitle(subtitleUrl, directBaseTitle, subtitleLang, subtitleExt);
        }

        taskState.state = "completed";
        taskState.finished = true;
        emitTask(true);
        return;
      }

      // ---------------------------------------------------------------------
      // B. HLS STREAM DOWNLOAD (TS / fMP4 / AES-128 / SEPARATE AUDIO / REMUX)
      // ---------------------------------------------------------------------
      let pickedVariant =
        (variantId && stream.variants.find((v) => v.id === variantId)) ||
        stream.variants[0];
      if (!pickedVariant) throw new Error("No playable HLS variant found");

      const hlsBaseTitle = stream.customTitle ? sanitizeBaseTitle(stream.customTitle) : baseTitle;
      let media = stream.variantMediaById.get(pickedVariant.id);
      if (!media) {
        const fetchedText = await fetchTextSmart(pickedVariant.url);
        if (!fetchedText || !fetchedText.includes("#EXTM3U")) {
          throw new Error("Failed to load variant media playlist");
        }
        // Lazy course lessons point at a master playlist; resolve highest variant on demand
        if (fetchedText.includes("#EXT-X-STREAM-INF")) {
          const parsedMaster = parseMasterPlaylistText(fetchedText, pickedVariant.url);
          if (!parsedMaster.variants.length) throw new Error("Master playlist contained 0 variants");
          pickedVariant = parsedMaster.variants[0];
          const varText = await fetchTextSmart(pickedVariant.url);
          if (!varText || !varText.includes("#EXTM3U")) {
            throw new Error("Failed to load resolved variant playlist");
          }
          media = parseMediaPlaylistText(varText, pickedVariant.url);
        } else {
          media = parseMediaPlaylistText(fetchedText, pickedVariant.url);
        }
        if (!media.segments.length) throw new Error("Media playlist contained 0 segments");
        stream.variantMediaById.set(pickedVariant.id, media);
      }
      const qualitySuffix = pickedVariant.height ? ` (${pickedVariant.height}p)` : "";

      if (media.hasUnsupportedDrm) {
        const proceed = win.confirm(
          "This HLS stream uses unsupported DRM (e.g. SAMPLE-AES / Widevine). The saved file will likely be unplayable. Continue anyway?"
        );
        if (!proceed) {
          throw new DOMException("Download cancelled", "AbortError");
        }
      }

      // Check optional separate audio rendition playlist
      let audioMedia = null;
      if (includeAudio && pickedVariant.audioUrl) {
        try {
          const audioText = await fetchTextSmart(pickedVariant.audioUrl);
          if (audioText && audioText.includes("#EXTM3U")) {
            const parsedAudio = parseMediaPlaylistText(audioText, pickedVariant.audioUrl);
            if (parsedAudio.segments.length > 0) {
              audioMedia = parsedAudio;
            }
          }
        } catch (audioErr) {
          warn("Failed to load separate audio playlist, continuing with video:", audioErr);
        }
      }

      const isVideoFmp4 = Boolean(media.initMapUrl);
      const wantMp4 = isVideoFmp4 || runtimeSettings.remuxMp4;
      taskState.fileName = `${hlsBaseTitle}${qualitySuffix}.${wantMp4 ? "mp4" : "ts"}`;
      taskState.totalSegs = media.segmentMeta.length + (audioMedia ? audioMedia.segmentMeta.length : 0);
      taskState.doneSegs = 0;
      taskState.state = "downloading";
      emitTask(true);

      const cryptoKeyCache = new Map();
      const onSegProgress = (segBytes) => {
        taskState.doneSegs++;
        taskState.received += segBytes;
        if (taskState.doneSegs > 0 && taskState.totalSegs > 0) {
          const avg = taskState.received / taskState.doneSegs;
          taskState.total = Math.round(avg * taskState.totalSegs);
        }
        emitTask(false);
      };

      const videoDl = await downloadPlaylistSegments(media, controller.signal, cryptoKeyCache, onSegProgress, taskId);

      let audioDl = null;
      if (audioMedia) {
        audioDl = await downloadPlaylistSegments(audioMedia, controller.signal, cryptoKeyCache, onSegProgress, taskId);
      }

      if (controller.signal.aborted) {
        throw new DOMException("Download cancelled", "AbortError");
      }

      const muxer = win.__LGH_MUXER__;

      // 1. fMP4 Video (+ optional separate Audio)
      if (videoDl.initBuf) {
        if (audioDl && audioDl.initBuf && muxer?.muxFmp4Tracks) {
          taskState.state = "remuxing";
          emitTask(true);
          const merged = muxer.muxFmp4Tracks(
            videoDl.initBuf,
            videoDl.buffers,
            audioDl.initBuf,
            audioDl.buffers
          );
          if (merged.ok) {
            const outBlob = new Blob(merged.parts, { type: "video/mp4" });
            taskState.fileName = `${hlsBaseTitle}${qualitySuffix}.mp4`;
            taskState.received = outBlob.size;
            taskState.total = outBlob.size;
            taskState.state = "saving";
            emitTask(true);
            await saveMediaBlob(outBlob, taskState.fileName);
            if (downloadSubtitle && subtitleUrl) {
              await downloadAndSaveSubtitle(subtitleUrl, `${hlsBaseTitle}${qualitySuffix}`, subtitleLang, subtitleExt);
            }
            taskState.state = "completed";
            taskState.finished = true;
            emitTask(true);
            return;
          }
        }

        // Standard fMP4 video save (+ companion audio file if split & unmerged)
        const vBlob = new Blob([videoDl.initBuf, ...videoDl.buffers], { type: "video/mp4" });
        taskState.fileName = `${hlsBaseTitle}${qualitySuffix}.mp4`;
        taskState.received = vBlob.size;
        taskState.total = vBlob.size;
        taskState.state = "saving";
        emitTask(true);
        await saveMediaBlob(vBlob, taskState.fileName);

        if (audioDl && audioDl.buffers.length) {
          const aParts = audioDl.initBuf ? [audioDl.initBuf, ...audioDl.buffers] : audioDl.buffers;
          const aExt = audioDl.initBuf ? "m4a" : "aac";
          await saveMediaBlob(
            new Blob(aParts, { type: audioDl.initBuf ? "audio/mp4" : "audio/aac" }),
            `${hlsBaseTitle}${qualitySuffix}.audio.${aExt}`
          );
        }
        if (downloadSubtitle && subtitleUrl) {
          await downloadAndSaveSubtitle(subtitleUrl, `${hlsBaseTitle}${qualitySuffix}`, subtitleLang, subtitleExt);
        }

        taskState.state = "completed";
        taskState.finished = true;
        emitTask(true);
        return;
      }

      const rawDownloadedBytes = taskState.received;

      // 2. MPEG-TS Video -> Automatic MP4 Remux (with separate audio muxing & .ts fallback)
      if (runtimeSettings.remuxMp4 && muxer?.remuxTsToMp4) {
        taskState.state = "remuxing";
        emitTask(true);

        // Yield one macrotask so UI paints "Remuxing" state cleanly
        await new Promise((r) => setTimeout(r, 15));

        const remuxed = muxer.remuxTsToMp4(
          videoDl.buffers,
          audioDl ? audioDl.buffers : null
        );

        if (remuxed.ok) {
          const mp4Blob = new Blob(remuxed.parts, { type: "video/mp4" });
          if (rawDownloadedBytes > 1024 * 1024 && mp4Blob.size < rawDownloadedBytes * 0.45) {
            warn(
              `MP4 remux output (${mp4Blob.size} B) is much smaller than raw TS (${rawDownloadedBytes} B); falling back to .ts`
            );
          } else {
            taskState.fileName = `${hlsBaseTitle}${qualitySuffix}.mp4`;
            taskState.received = mp4Blob.size;
            taskState.total = mp4Blob.size;
            taskState.state = "saving";
            emitTask(true);
            await saveMediaBlob(mp4Blob, taskState.fileName);
            if (downloadSubtitle && subtitleUrl) {
              await downloadAndSaveSubtitle(subtitleUrl, `${hlsBaseTitle}${qualitySuffix}`, subtitleLang, subtitleExt);
            }
            taskState.state = "completed";
            taskState.finished = true;
            emitTask(true);
            return;
          }
        } else {
          warn("MP4 remux unsupported for stream, falling back to .ts:", remuxed.reason);
        }
      }

      // 3. Raw MPEG-TS Fallback (or when Auto-MP4 Remux is toggled off)
      const tsBlob = new Blob(videoDl.buffers, { type: "video/mp2t" });
      taskState.fileName = `${hlsBaseTitle}${qualitySuffix}.ts`;
      taskState.received = tsBlob.size;
      taskState.total = tsBlob.size;
      taskState.state = "saving";
      emitTask(true);
      await saveMediaBlob(tsBlob, taskState.fileName);

      if (audioDl && audioDl.buffers.length) {
        const aParts = audioDl.initBuf ? [audioDl.initBuf, ...audioDl.buffers] : audioDl.buffers;
        const aExt = audioDl.initBuf ? "m4a" : "aac";
        await saveMediaBlob(
          new Blob(aParts, { type: audioDl.initBuf ? "audio/mp4" : "audio/aac" }),
          `${hlsBaseTitle}${qualitySuffix}.audio.${aExt}`
        );
      }
      if (downloadSubtitle && subtitleUrl) {
        await downloadAndSaveSubtitle(subtitleUrl, `${hlsBaseTitle}${qualitySuffix}`, subtitleLang, subtitleExt);
      }

      taskState.state = "completed";
      taskState.finished = true;
      emitTask(true);
    } catch (err) {
      const isCancel =
        controller.signal.aborted ||
        err?.name === "AbortError" ||
        /cancel|abort/i.test(err?.message || "");
      taskState.state = isCancel ? "cancelled" : "failed";
      taskState.finished = true;
      taskState.error = isCancel ? "" : (err?.message || "Download failed");
      emitTask(true);
      if (!isCancel) warn("Download error:", err);
    } finally {
      if (countedAsRunning) {
        runningDownloads = Math.max(0, runningDownloads - 1);
      }
      taskPauseControls.delete(taskId);
      activeDownloadControllers.delete(taskId);
      pumpDownloadQueue();
    }
  }

  // =========================================================================
  // BRIDGE MESSAGE LISTENER (SETTINGS, ALLOWLIST GATE, DOWNLOAD COMMANDS)
  // =========================================================================

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__lghChannel !== CH_TO_MAIN) return;

    const { type, detail = {} } = data;

    if (type === "init-state") {
      frameAllowed = Boolean(detail.allowed);
      if (detail.settings) {
        runtimeSettings = {
          prefetchEnabled: detail.settings.prefetchEnabled !== false,
          remuxMp4: detail.settings.remuxMp4 !== false,
          autoSave: detail.settings.autoSave !== false,
        };
      }
      if (!frameAllowed) {
        clearPrefetchQueue();
        for (const job of Array.from(inFlight.values())) {
          cancelJob(job, "tab not allowlisted");
        }
        segmentCache.clear();
        cachedBytes = 0;
      } else {
        // Re-broadcast any streams detected before handshake completed
        for (const s of streamsById.values()) {
          broadcastStream(s);
        }
      }
      return;
    }

    if (type === "settings-changed") {
      const prevRemux = runtimeSettings.remuxMp4;
      runtimeSettings = {
        prefetchEnabled: detail.settings?.prefetchEnabled !== false,
        remuxMp4: detail.settings?.remuxMp4 !== false,
        autoSave: detail.settings?.autoSave !== false,
      };
      if (!runtimeSettings.prefetchEnabled) {
        clearPrefetchQueue();
        for (const job of Array.from(inFlight.values())) {
          if (!job.demanded) cancelJob(job, "prefetch disabled");
        }
      } else if (playbackStarted) {
        syncAndPrefetch();
      }
      if (prevRemux !== runtimeSettings.remuxMp4) {
        for (const s of streamsById.values()) broadcastStream(s);
      }
      return;
    }

    if (type === "download-route-ack") {
      pendingRouteAcks.get(detail.routeId)?.done();
      return;
    }

    if (type === "save-blob-ready") {
      pendingBlobSaves.get(detail.saveId)?.onReady(detail.ok);
      return;
    }

    if (type === "save-blob-chunk-ack") {
      pendingBlobSaves.get(detail.saveId)?.onAck(detail.seq);
      return;
    }

    if (type === "save-blob-done") {
      pendingBlobSaves.get(detail.saveId)?.onDone(detail.ok);
      return;
    }

    if (type === "proxy-response") {
      const handler = pendingProxyRequests.get(detail.requestId);
      if (handler) handler.handle(detail);
      return;
    }

    if (type === "lgh:exec-download") {
      if (frameAllowed) executeStreamDownload(detail);
      return;
    }

    if (type === "lgh:exec-cancel") {
      const ctrl = activeDownloadControllers.get(detail.taskId);
      if (ctrl) {
        ctrl.abort(new DOMException("Download cancelled", "AbortError"));
      }
      return;
    }

    if (type === "lgh:exec-pause") {
      taskPauseControls.get(detail.taskId)?.setPausedState(true);
      return;
    }

    if (type === "lgh:exec-resume") {
      taskPauseControls.get(detail.taskId)?.setPausedState(false);
      return;
    }

    if (type === "lgh:exec-player-cmd") {
      handlePlayerCommand(detail);
    }
  });

  // =========================================================================
  // UNIVERSAL PLAYER COMMANDS (PIP, SCREENSHOT, A-B LOOPER)
  // =========================================================================

  let loopState = { active: false, from: 0, to: 0, video: null, handler: null };

  function pickFrameVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        best = v;
      }
    }
    return best || videos[0] || null;
  }

  function clearFrameLoop() {
    if (loopState.video && loopState.handler) {
      loopState.video.removeEventListener("timeupdate", loopState.handler);
    }
    loopState = { active: false, from: 0, to: 0, video: null, handler: null };
  }

  function handlePlayerCommand(cmd) {
    const video = pickFrameVideo();
    if (!video) return;

    if (cmd.action === "pip") {
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture?.().catch?.(() => {});
      } else {
        video.requestPictureInPicture?.().catch?.(() => {});
      }
      return;
    }

    if (cmd.action === "screenshot") {
      try {
        const w = video.videoWidth || video.clientWidth || 1280;
        const h = video.videoHeight || video.clientHeight || 720;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d")?.drawImage(video, 0, 0, w, h);
        canvas.toBlob((blob) => {
          if (!blob) return;
          const shotName = `${(document.title || "screenshot").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80)}.png`;
          saveMediaBlob(blob, shotName, "images").catch(() => {});
        }, "image/png");
      } catch {}
      return;
    }

    if (cmd.action === "loop-set") {
      clearFrameLoop();
      const from = Number(cmd.loopFrom) || 0;
      const to = Number(cmd.loopTo) || 0;
      if (cmd.active && to > from) {
        const handler = () => {
          if (video.currentTime >= to || video.currentTime < from) {
            video.currentTime = from;
          }
        };
        video.addEventListener("timeupdate", handler);
        video.currentTime = from;
        loopState = { active: true, from, to, video, handler };
      }
      return;
    }

    if (cmd.action === "loop-clear") {
      clearFrameLoop();
    }
  }
})();
