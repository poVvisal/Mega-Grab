/**
 * Mega Grab — Facebook Media Extractor & SSR Payload Miner
 *
 * Adapted from orphic (MIT License, https://github.com/martesi/orphic).
 * Pure zero-dependency JS exposing `globalThis.__LGH_SOCIAL_FB__`.
 *
 * Features:
 * - Candidate ranking model (provenance -> role -> resolution)
 * - Facebook CDN `ctp -> cstp` original-resolution image upscaling
 * - SSR page-state payload mining (__RELAY_STORE__, __INITIAL_STATE__,
 *   __APOLLO_STATE__, __bbox, <script type="application/json">)
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_SOCIAL_FB__) return;

  const FB_HOST_RE = /(?:^|\.)(?:facebook\.com|fb\.watch|fbcdn\.net)$/i;

  const PROVENANCE_WEIGHT = Object.freeze({
    relay: 400,
    graphql: 350,
    script_json: 300,
    state: 250,
    dom: 150,
  });

  const ROLE_WEIGHT = Object.freeze({
    video_hd: 500,
    video_dash: 450,
    video_sd: 350,
    image_original: 300,
    image_large: 200,
    audio: 150,
    image_preview: 100,
  });

  function isFacebookHost(hostname) {
    return typeof hostname === "string" && FB_HOST_RE.test(hostname.toLowerCase());
  }

  /**
   * Rewrites Facebook CDN `ctp=sWxH` preview constraints to the `cstp=sMaxWxMaxH`
   * maximum dimensions carried in the same URL to obtain original-quality images.
   */
  function expandFacebookCdnUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return rawUrl;
    try {
      const u = new URL(rawUrl);
      if (!/fbcdn\.net$/i.test(u.hostname)) return rawUrl;
      const cstp = u.searchParams.get("cstp");
      const ctp = u.searchParams.get("ctp");
      if (cstp && ctp && cstp !== ctp) {
        u.searchParams.set("ctp", cstp);
        return u.href;
      }
      return rawUrl;
    } catch {
      return rawUrl;
    }
  }

  function extractActiveVideoId(pageUrl) {
    if (typeof pageUrl !== "string" || !pageUrl) return "";
    try {
      const u = new URL(pageUrl);
      const vParam = u.searchParams.get("v");
      if (vParam && /^\d{6,}$/.test(vParam)) return vParam;
      const m = /\/(?:reel|reels|videos|watch)\/(\d{6,})/i.exec(u.pathname);
      if (m) return m[1];
    } catch {}
    return "";
  }

  function isMseByteRangeUrl(url) {
    return typeof url === "string" && /[?&](?:bytestart|byteend)=/i.test(url);
  }

  function scoreCandidate(cand) {
    const activeBonus = cand.isActivePost ? 2000 : 0;
    const prov = PROVENANCE_WEIGHT[cand.provenance] || 10;
    const role = ROLE_WEIGHT[cand.role] || 10;
    const pixels = (Number(cand.width) || 0) * (Number(cand.height) || 0);
    const resBonus = pixels > 0 ? Math.min(30, Math.round(Math.log2(pixels))) : 0;
    return activeBonus + prov + role + resBonus;
  }

  function rankCandidates(candidates) {
    if (!Array.isArray(candidates)) return [];
    const byUrl = new Map();
    for (const c of candidates) {
      if (!c || (c.kind !== "dash" && (typeof c.url !== "string" || !/^https?:\/\//i.test(c.url)))) continue;
      if (c.url && isMseByteRangeUrl(c.url)) continue;
      const normalizedUrl = c.kind === "image" ? expandFacebookCdnUrl(c.url) : (c.url || `dash:${(c.dashManifestText || "").slice(0, 80)}`);
      const item = {
        ...c,
        url: c.kind === "image" ? normalizedUrl : (c.url || ""),
        platform: "facebook",
        score: scoreCandidate(c),
      };
      const prev = byUrl.get(normalizedUrl);
      if (!prev || item.score > prev.score) {
        byUrl.set(normalizedUrl, item);
      }
    }
    return Array.from(byUrl.values()).sort((a, b) => b.score - a.score);
  }

  /**
   * Walks a parsed JSON payload (GraphQL / Relay / SSR island) with node budgets
   * and extracts ranked Facebook video & image candidates.
   */
  function extractFromPayload(root, provenance = "script_json", opts = {}) {
    const maxNodes = Number(opts.maxNodes) || 8000;
    const activeVideoId = String(opts.activeVideoId || extractActiveVideoId(opts.pageUrl || ""));
    const out = [];
    let nodes = 0;

    function pushVideo(url, role, obj, isActive) {
      if (typeof url !== "string" || !/^https?:\/\//i.test(url) || isMseByteRangeUrl(url)) return;
      out.push({
        url,
        kind: "video",
        role,
        provenance,
        isActivePost: Boolean(isActive),
        width: Number(obj?.width || obj?.original_width || 0),
        height: Number(obj?.height || obj?.original_height || 0),
        mime: "video/mp4",
        title: String(obj?.title?.text || obj?.title || obj?.name || obj?.message?.text || "").slice(0, 140),
        author: String(obj?.owner?.name || obj?.actors?.[0]?.name || "").slice(0, 80),
      });
    }

    function pushImage(url, role, obj, isActive) {
      if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
      const expanded = expandFacebookCdnUrl(url);
      out.push({
        url: expanded,
        kind: "image",
        role: expanded !== url ? "image_original" : role,
        provenance,
        isActivePost: Boolean(isActive),
        width: Number(obj?.width || 0),
        height: Number(obj?.height || 0),
        mime: /\.png(?:$|\?)/i.test(expanded) ? "image/png" : "image/jpeg",
        title: String(obj?.accessibility_caption || obj?.caption || "").slice(0, 140),
      });
    }

    function pushDash(xmlText, obj, isActive) {
      if (typeof xmlText !== "string" || !/<MPD[\s>]/i.test(xmlText)) return;
      out.push({
        url: obj?.playable_url_quality_hd || obj?.playable_url || "",
        dashManifestText: xmlText,
        kind: "dash",
        role: "video_dash",
        provenance,
        isActivePost: Boolean(isActive),
        width: Number(obj?.width || 0),
        height: Number(obj?.height || 0),
        mime: "application/dash+xml",
        title: String(obj?.title?.text || obj?.title || obj?.name || "").slice(0, 140),
      });
    }

    function walk(val, depth, inheritedActive) {
      if (!val || typeof val !== "object" || depth > 16 || nodes >= maxNodes) return;
      nodes++;

      if (Array.isArray(val)) {
        for (let i = 0; i < val.length && nodes < maxNodes; i++) {
          walk(val[i], depth + 1, inheritedActive);
        }
        return;
      }

      const nodeId = String(val.id || val.video_id || val.videoId || "");
      const isActive = inheritedActive || (Boolean(activeVideoId) && nodeId === activeVideoId);

      // Classic Facebook Relay / GraphQL video renditions
      if (typeof val.browser_native_hd_url === "string") pushVideo(val.browser_native_hd_url, "video_hd", val, isActive);
      if (typeof val.playable_url_quality_hd === "string") pushVideo(val.playable_url_quality_hd, "video_hd", val, isActive);
      if (typeof val.hd_src === "string") pushVideo(val.hd_src, "video_hd", val, isActive);
      if (typeof val.browser_native_sd_url === "string") pushVideo(val.browser_native_sd_url, "video_sd", val, isActive);
      if (typeof val.playable_url === "string") pushVideo(val.playable_url, "video_sd", val, isActive);
      if (typeof val.sd_src === "string") pushVideo(val.sd_src, "video_sd", val, isActive);

      // Modern Facebook Watch / Reels Relay shape: progressive_urls[] & dash_manifests[]
      if (Array.isArray(val.progressive_urls)) {
        for (const p of val.progressive_urls) {
          if (typeof p?.progressive_url === "string") {
            const q = String(p?.metadata?.quality || "").toUpperCase();
            pushVideo(p.progressive_url, q === "HD" ? "video_hd" : "video_sd", val, isActive);
          }
        }
      }
      if (Array.isArray(val.dash_manifests)) {
        for (const dm of val.dash_manifests) {
          if (typeof dm?.manifest_xml === "string") pushDash(dm.manifest_xml, val, isActive);
        }
      }
      if (typeof val.dash_manifest === "string") pushDash(val.dash_manifest, val, isActive);
      if (typeof val.video_dash_manifest === "string") pushDash(val.video_dash_manifest, val, isActive);
      if (typeof val.manifest_xml === "string") pushDash(val.manifest_xml, val, isActive);

      // Image candidates (photo viewer / viewer_image / image_versions)
      if (val.viewer_image?.uri) pushImage(val.viewer_image.uri, "image_original", val.viewer_image, isActive);
      if (val.photo_image?.uri) pushImage(val.photo_image.uri, "image_large", val.photo_image, isActive);
      if (val.image?.uri && /fbcdn\.net/i.test(val.image.uri)) {
        const w = Number(val.image.width || 0);
        if (w >= 400) {
          pushImage(val.image.uri, w >= 1000 ? "image_large" : "image_preview", val.image, isActive);
        }
      }

      for (const k of Object.keys(val)) {
        if (nodes >= maxNodes) break;
        const child = val[k];
        if (child && typeof child === "object") walk(child, depth + 1, isActive);
      }
    }

    walk(root, 0, false);
    return rankCandidates(out);
  }

  /**
   * Mines SSR JSON islands and well-known hydration globals from a document/window.
   */
  function minePageStatePayloads(doc, win) {
    const candidates = [];
    const seenTexts = new Set();
    const MAX_SCRIPT_BYTES = 4 * 1024 * 1024;
    const pageUrl = win?.location?.href || "";
    const activeVideoId = extractActiveVideoId(pageUrl);

    if (doc && typeof doc.querySelectorAll === "function") {
      const scripts = doc.querySelectorAll('script[type="application/json"], script[data-sjs]');
      for (const el of scripts) {
        const text = el.textContent;
        if (!text || text.length < 40 || text.length > MAX_SCRIPT_BYTES) continue;
        const sig = `${text.length}:${text.slice(0, 64)}`;
        if (seenTexts.has(sig)) continue;
        seenTexts.add(sig);
        try {
          const parsed = JSON.parse(text);
          candidates.push(...extractFromPayload(parsed, "script_json", { pageUrl, activeVideoId }));
        } catch {}
      }
    }

    if (win && typeof win === "object") {
      const globals = ["__RELAY_STORE__", "__INITIAL_STATE__", "__APOLLO_STATE__", "__bbox"];
      for (const name of globals) {
        try {
          if (win[name] && typeof win[name] === "object") {
            candidates.push(...extractFromPayload(win[name], name === "__RELAY_STORE__" ? "relay" : "state", { pageUrl, activeVideoId }));
          }
        } catch {}
      }
    }

    return rankCandidates(candidates);
  }

  globalThis.__LGH_SOCIAL_FB__ = {
    isFacebookHost,
    extractActiveVideoId,
    expandFacebookCdnUrl,
    scoreCandidate,
    rankCandidates,
    extractFromPayload,
    minePageStatePayloads,
  };
})();
