/**
 * Lemme Grab HLS — Tier 2 Iframe & Embed Player Extractors
 *
 * Exposes `window.__LGH_EMBEDS__` (and `globalThis.__LGH_EMBEDS__` in Node.js for unit tests).
 * Supports:
 * - Vimeo (`player.vimeo.com`, `vimeo.com`) — config JSON, progressive MP4, HLS CDNs, VTT captions
 * - PandaVideo (`*.pandavideo.com.br`, `*.pandavideo.com`, `player-vz-*`) — embed URL -> HLS playlist
 * - Wistia (`fast.wistia.net`, `wistia_async_*`) — media JSON -> HLS/MP4 + captions
 * - BunnyCDN Stream (`iframe.mediadelivery.net`)
 * - Mux (`stream.mux.com`, `<mux-player>`)
 * - Cloudflare Stream (`iframe.videodelivery.net`, `*.cloudflarestream.com`)
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_EMBEDS__) return;

  // =========================================================================
  // PURE PARSERS (NODE-TESTABLE)
  // =========================================================================

  /**
   * Convert a PandaVideo embed URL into its HLS master playlist URL.
   * Example:
   *   https://player-vz-abc123.tv.pandavideo.com.br/embed/?v=1111-2222
   *   -> https://b-vz-abc123.tv.pandavideo.com.br/1111-2222/playlist.m3u8
   */
  function buildPandaVideoM3u8(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return null;
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host.includes("pandavideo")) return null;

    // Direct playlist URL already
    if (/\.m3u8(?:$|[?#])/i.test(parsed.pathname)) {
      return parsed.href;
    }

    const videoId =
      parsed.searchParams.get("v") ||
      parsed.searchParams.get("videoId") ||
      parsed.searchParams.get("id") ||
      (() => {
        const m = parsed.pathname.match(/\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
        return m ? m[1] : null;
      })();

    if (!videoId) return null;
    const cdnHost = host.replace(/^player-vz-/i, "b-vz-");
    return `${parsed.protocol}//${cdnHost}/${encodeURIComponent(videoId)}/playlist.m3u8`;
  }

  /**
   * Parse a Vimeo embed or watch URL into { videoId, hash, configUrl }.
   */
  function parseVimeoEmbedUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return null;
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== "vimeo.com" && !host.endsWith(".vimeo.com")) return null;

    const m = parsed.pathname.match(/\/(?:video\/|manage\/videos\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d{5,12})(?:\/([a-f0-9]+))?/i);
    if (!m) return null;

    const videoId = m[1];
    const hash = parsed.searchParams.get("h") || m[2] || "";
    const configUrl = hash
      ? `https://player.vimeo.com/video/${videoId}/config?h=${encodeURIComponent(hash)}`
      : `https://player.vimeo.com/video/${videoId}/config`;

    return { videoId, hash, configUrl, embedUrl: parsed.href };
  }

  /**
   * Extract HLS playlists, progressive MP4s, title, and VTT subtitles from a
   * Vimeo player config object (`window.playerConfig` or `/config` JSON).
   */
  function extractVimeoConfigMedia(config) {
    if (!config || typeof config !== "object") return null;
    const request = config.request || config;
    const files = request.files || {};
    const hlsUrls = [];
    const progressive = [];
    const subtitles = [];

    // 1. HLS CDNs (prefer default_cdn first)
    const hls = files.hls;
    if (hls && typeof hls === "object") {
      const cdns = hls.cdns && typeof hls.cdns === "object" ? hls.cdns : {};
      const defaultCdn = hls.default_cdn;
      if (defaultCdn && cdns[defaultCdn]?.url) {
        hlsUrls.push(cdns[defaultCdn].url);
      }
      for (const [name, cdn] of Object.entries(cdns)) {
        if (name === defaultCdn) continue;
        if (cdn && typeof cdn.url === "string" && cdn.url && !hlsUrls.includes(cdn.url)) {
          hlsUrls.push(cdn.url);
        }
      }
      if (typeof hls.url === "string" && hls.url && !hlsUrls.includes(hls.url)) {
        hlsUrls.push(hls.url);
      }
    }

    // 2. Progressive MP4 streams
    if (Array.isArray(files.progressive)) {
      const sorted = files.progressive
        .filter((p) => p && typeof p.url === "string" && p.url)
        .slice()
        .sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));
      for (const p of sorted) {
        progressive.push({
          url: p.url,
          quality: p.quality || (p.height ? `${p.height}p` : ""),
          height: Number(p.height) || 0,
          mime: p.mime || "video/mp4",
        });
      }
    }

    // 3. Text tracks / subtitles (.vtt)
    const textTracks = request.text_tracks || config.text_tracks;
    if (Array.isArray(textTracks)) {
      for (const t of textTracks) {
        if (!t || typeof t.url !== "string" || !t.url) continue;
        const abs = t.url.startsWith("http") ? t.url : `https://player.vimeo.com${t.url.startsWith("/") ? "" : "/"}${t.url}`;
        subtitles.push({
          url: abs,
          label: t.label || t.lang || "Subtitles",
          lang: t.lang || "",
          ext: /\.srt(?:[?#]|$)/i.test(abs) ? "srt" : "vtt",
        });
      }
    }

    const title = config.video?.title || config.clip?.title || "";
    const duration = Number(config.video?.duration || config.clip?.duration || 0) || 0;

    if (hlsUrls.length === 0 && progressive.length === 0) return null;
    return { provider: "vimeo", title, duration, hlsUrls, progressive, subtitles };
  }

  /**
   * Extract a Wistia hashed media ID from iframe src or class names.
   */
  function parseWistiaId(rawUrlOrClass) {
    if (typeof rawUrlOrClass !== "string" || !rawUrlOrClass) return null;
    const asyncMatch = rawUrlOrClass.match(/wistia_async_([a-z0-9]{8,16})/i);
    if (asyncMatch) return asyncMatch[1];
    const iframeMatch = rawUrlOrClass.match(/wistia\.(?:net|com)\/(?:embed\/(?:iframe|medias)|medias)\/([a-z0-9]{8,16})/i);
    if (iframeMatch) return iframeMatch[1];
    return null;
  }

  /**
   * Extract HLS/MP4 URLs from Wistia `/embed/medias/<id>.json` response.
   */
  function extractWistiaMediaJson(data) {
    const media = data?.media || data;
    if (!media || typeof media !== "object") return null;
    const assets = Array.isArray(media.assets) ? media.assets : [];
    const hlsUrls = [];
    const progressive = [];

    for (const a of assets) {
      if (!a || typeof a.url !== "string" || !a.url) continue;
      if (a.type === "m3u8" || /\.m3u8(?:[?#]|$)/i.test(a.url) || a.ext === "m3u8") {
        hlsUrls.push(a.url);
      } else if (a.type === "original" || a.type === "hd_mp4_video" || a.type === "md_mp4_video" || a.ext === "mp4") {
        progressive.push({
          url: a.url.replace(/\.bin(?=[?#]|$)/i, ".mp4"),
          quality: a.display_name || (a.height ? `${a.height}p` : ""),
          height: Number(a.height) || 0,
          mime: "video/mp4",
        });
      }
    }
    progressive.sort((a, b) => b.height - a.height);

    const subtitles = [];
    if (Array.isArray(media.captions)) {
      for (const c of media.captions) {
        if (c?.url) {
          subtitles.push({
            url: c.url,
            label: c.language || "Subtitles",
            lang: c.language || "",
            ext: "vtt",
          });
        }
      }
    }

    if (!hlsUrls.length && !progressive.length) return null;
    return {
      provider: "wistia",
      title: media.name || "",
      duration: Number(media.duration) || 0,
      hlsUrls,
      progressive,
      subtitles,
    };
  }

  /**
   * Identify embed player metadata from an iframe URL or media URL.
   */
  function detectEmbedFromUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return null;

    // 1. PandaVideo
    const pandaM3u8 = buildPandaVideoM3u8(rawUrl);
    if (pandaM3u8) {
      return { provider: "pandavideo", embedUrl: rawUrl, hlsUrl: pandaM3u8 };
    }

    // 2. Vimeo
    const vimeo = parseVimeoEmbedUrl(rawUrl);
    if (vimeo) {
      return { provider: "vimeo", ...vimeo };
    }

    // 3. Wistia
    const wistiaId = parseWistiaId(rawUrl);
    if (wistiaId) {
      return {
        provider: "wistia",
        embedUrl: rawUrl,
        mediaId: wistiaId,
        configUrl: `https://fast.wistia.com/embed/medias/${wistiaId}.json`,
      };
    }

    // 4. Mux
    const muxMatch = rawUrl.match(/stream\.mux\.com\/([a-zA-Z0-9_-]{10,})(?:\.m3u8)?/i);
    if (muxMatch) {
      return {
        provider: "mux",
        embedUrl: rawUrl,
        hlsUrl: `https://stream.mux.com/${muxMatch[1]}.m3u8`,
      };
    }

    // 5. Cloudflare Stream
    const cfMatch = rawUrl.match(/(?:iframe\.videodelivery\.net|customer-[a-z0-9-]+\.cloudflarestream\.com)\/([a-f0-9]{16,64})/i);
    if (cfMatch) {
      const hostMatch = rawUrl.match(/^https?:\/\/([^/]+)/i);
      const host = hostMatch ? hostMatch[1] : "videodelivery.net";
      const hlsHost = host === "iframe.videodelivery.net" ? "videodelivery.net" : host;
      return {
        provider: "cloudflare-stream",
        embedUrl: rawUrl,
        hlsUrl: `https://${hlsHost}/${cfMatch[1]}/manifest/video.m3u8`,
      };
    }

    // 6. BunnyCDN Stream
    if (/iframe\.mediadelivery\.net\/(?:embed|play)\/\d+\/[a-f0-9-]+/i.test(rawUrl)) {
      return {
        provider: "bunny",
        embedUrl: rawUrl,
      };
    }

    return null;
  }

  /**
   * Extract an HLS `.m3u8` URL from inline player HTML (BunnyCDN, PandaVideo, etc.).
   */
  function extractM3u8FromHtml(html) {
    if (typeof html !== "string" || !html) return [];
    const found = new Set();
    const re = /https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      found.add(m[0].replace(/\\u0026/g, "&").replace(/\\\//g, "/"));
    }
    return Array.from(found);
  }

  // =========================================================================
  // DOM & RUNTIME FRAME SCANNER (BROWSER ONLY)
  // =========================================================================

  function scanDocumentForEmbeds(doc) {
    const results = [];
    if (!doc || typeof doc.querySelectorAll !== "function") return results;

    // 1. Check current frame URL itself (e.g., we are injected directly inside a PandaVideo or Vimeo iframe!)
    try {
      const selfEmbed = detectEmbedFromUrl(doc.location?.href || "");
      if (selfEmbed) results.push(selfEmbed);
    } catch {}

    // 2. Check window.playerConfig (Vimeo iframe MAIN world)
    try {
      const win = doc.defaultView;
      if (win) {
        const vimeoCfg =
          win.playerConfig ||
          win.vimeo?.clip_page_config?.player?.config_url ||
          null;
        if (vimeoCfg && typeof vimeoCfg === "object") {
          const media = extractVimeoConfigMedia(vimeoCfg);
          if (media) results.push({ provider: "vimeo", directMedia: media });
        } else if (typeof vimeoCfg === "string" && vimeoCfg.startsWith("http")) {
          results.push({ provider: "vimeo", configUrl: vimeoCfg });
        }
      }
    } catch {}

    // 3. Scan <iframe> elements on the page
    try {
      const iframes = doc.querySelectorAll("iframe[src], iframe[data-src]");
      for (const iframe of iframes) {
        const src = iframe.getAttribute("src") || iframe.getAttribute("data-src") || "";
        if (!src || src.startsWith("about:") || src.startsWith("javascript:")) continue;
        let abs = src;
        try { abs = new URL(src, doc.location?.href).href; } catch {}
        const detected = detectEmbedFromUrl(abs);
        if (detected) results.push(detected);
      }
    } catch {}

    // 4. Scan <mux-player> and Wistia embed containers
    try {
      for (const el of doc.querySelectorAll("mux-player[playback-id]")) {
        const id = el.getAttribute("playback-id");
        if (id) {
          results.push({
            provider: "mux",
            hlsUrl: `https://stream.mux.com/${id}.m3u8`,
          });
        }
      }
      for (const el of doc.querySelectorAll('[class*="wistia_async_"]')) {
        const id = parseWistiaId(el.className || "");
        if (id) {
          results.push({
            provider: "wistia",
            mediaId: id,
            configUrl: `https://fast.wistia.com/embed/medias/${id}.json`,
          });
        }
      }
    } catch {}

    return results;
  }

  globalThis.__LGH_EMBEDS__ = {
    buildPandaVideoM3u8,
    parseVimeoEmbedUrl,
    extractVimeoConfigMedia,
    parseWistiaId,
    extractWistiaMediaJson,
    detectEmbedFromUrl,
    extractM3u8FromHtml,
    scanDocumentForEmbeds,
  };
})();
