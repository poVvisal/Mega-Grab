/**
 * Mega Grab — Social Platform Media Adapters Hub
 *
 * Pure zero-dependency JS exposing `globalThis.__LGH_SOCIAL__`.
 * Tier-2 adapters (same pattern as `src/courses/adapters.js` and `src/social/facebook.js`):
 * - Reddit (v.redd.it video + DASH_AUDIO sibling probe URLs, galleries, .json posts)
 * - X / Twitter (video_info.variants ranked by bitrate + photos upgraded to name=orig)
 * - TikTok (itemStruct downloadAddr vs playAddr + photo-mode imagePost + music)
 * - Instagram / Threads (video_versions, image_versions2, carousel_media)
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_SOCIAL__) return;

  function detectPlatform(hostname) {
    const h = String(hostname || "").toLowerCase();
    if (/(?:^|\.)reddit\.com$|(?:^|\.)redd\.it$/i.test(h)) return "reddit";
    if (/(?:^|\.)(?:x\.com|twitter\.com|twimg\.com)$/i.test(h)) return "twitter";
    if (/(?:^|\.)tiktok\.com$/i.test(h)) return "tiktok";
    if (/(?:^|\.)(?:instagram\.com|threads\.net|threads\.com)$/i.test(h)) return "instagram";
    return null;
  }

  function decodeHtmlAmp(url) {
    return typeof url === "string" ? url.replace(/&amp;/g, "&") : "";
  }

  function buildRedditAudioCandidates(videoUrl) {
    if (typeof videoUrl !== "string" || !/v\.redd\.it\//i.test(videoUrl)) return [];
    try {
      const u = new URL(videoUrl);
      const basePath = u.pathname.replace(/\/[^/]+$/, "/");
      const base = `${u.origin}${basePath}`;
      return [
        `${base}DASH_AUDIO_128.mp4`,
        `${base}DASH_AUDIO_64.mp4`,
        `${base}DASH_audio.mp4`,
        `${base}audio`,
      ];
    } catch {
      return [];
    }
  }

  function extractReddit(root, pageUrl = "") {
    const items = [];
    const seen = new Set();
    let nodes = 0;

    function push(item) {
      if (!item?.url || !/^https?:\/\//i.test(item.url)) return;
      if (seen.has(item.url)) return;
      seen.add(item.url);
      items.push({ platform: "reddit", pageUrl, ...item });
    }

    function walk(val, depth) {
      if (!val || typeof val !== "object" || depth > 12 || nodes >= 5000) return;
      nodes++;
      if (Array.isArray(val)) {
        for (const el of val) walk(el, depth + 1);
        return;
      }

      const title = String(val.title || "").slice(0, 140);
      const author = String(val.author || "").slice(0, 80);

      // Reddit hosted video
      const rv = val.secure_media?.reddit_video || val.media?.reddit_video || val.reddit_video;
      if (rv && typeof rv === "object") {
        if (rv.hls_url) {
          push({ kind: "hls", url: decodeHtmlAmp(rv.hls_url), title, author, width: rv.width || 0, height: rv.height || 0 });
        }
        if (rv.dash_url) {
          push({ kind: "dash", url: decodeHtmlAmp(rv.dash_url), title, author, width: rv.width || 0, height: rv.height || 0 });
        }
        if (rv.fallback_url) {
          const vUrl = decodeHtmlAmp(rv.fallback_url);
          push({
            kind: "video",
            url: vUrl,
            audioCandidates: buildRedditAudioCandidates(vUrl),
            title,
            author,
            width: rv.width || 0,
            height: rv.height || 0,
            mime: "video/mp4",
          });
        }
      }

      // Reddit gallery (gallery_data + media_metadata)
      if (val.gallery_data?.items && val.media_metadata) {
        for (const gItem of val.gallery_data.items) {
          const meta = val.media_metadata[gItem.media_id];
          const src = meta?.s?.u || meta?.s?.gif || meta?.s?.mp4;
          if (src) {
            const clean = decodeHtmlAmp(src);
            const isVideo = /\.mp4(?:$|\?)/i.test(clean);
            push({
              kind: isVideo ? "video" : "image",
              url: clean,
              title: title || `Reddit Gallery ${gItem.media_id}`,
              author,
              width: Number(meta?.s?.x || 0),
              height: Number(meta?.s?.y || 0),
              mime: isVideo ? "video/mp4" : "image/jpeg",
            });
          }
        }
      }

      for (const k of Object.keys(val)) {
        if (nodes >= 5000) break;
        if (val[k] && typeof val[k] === "object") walk(val[k], depth + 1);
      }
    }

    walk(root, 0);
    return items;
  }

  function upgradeTwitterPhotoUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !/pbs\.twimg\.com\/media\//i.test(rawUrl)) return rawUrl;
    try {
      const u = new URL(rawUrl);
      u.searchParams.set("name", "orig");
      return u.href;
    } catch {
      return rawUrl;
    }
  }

  function extractTwitter(root, pageUrl = "") {
    const items = [];
    const seen = new Set();
    let nodes = 0;

    function push(item) {
      if (!item?.url || !/^https?:\/\//i.test(item.url)) return;
      if (seen.has(item.url)) return;
      seen.add(item.url);
      items.push({ platform: "twitter", pageUrl, ...item });
    }

    function walk(val, depth) {
      if (!val || typeof val !== "object" || depth > 14 || nodes >= 6000) return;
      nodes++;
      if (Array.isArray(val)) {
        for (const el of val) walk(el, depth + 1);
        return;
      }

      if (val.video_info && Array.isArray(val.video_info.variants)) {
        const mp4s = val.video_info.variants
          .filter((v) => v && v.content_type === "video/mp4" && v.url)
          .sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0));
        if (mp4s.length) {
          push({
            kind: "video",
            url: mp4s[0].url,
            bitrate: Number(mp4s[0].bitrate || 0),
            mime: "video/mp4",
            title: String(val.ext_alt_text || "X Video").slice(0, 140),
          });
        }
        const hls = val.video_info.variants.find((v) => v && /mpegurl/i.test(v.content_type || "") && v.url);
        if (hls) {
          push({ kind: "hls", url: hls.url, title: "X Video (HLS)" });
        }
      }

      if (typeof val.media_url_https === "string" && /pbs\.twimg\.com\/media\//i.test(val.media_url_https)) {
        if (!val.video_info) {
          push({
            kind: "image",
            url: upgradeTwitterPhotoUrl(val.media_url_https),
            mime: /\.png(?:$|\?)/i.test(val.media_url_https) ? "image/png" : "image/jpeg",
            width: Number(val.original_info?.width || 0),
            height: Number(val.original_info?.height || 0),
            title: String(val.ext_alt_text || "X Photo").slice(0, 140),
          });
        }
      }

      for (const k of Object.keys(val)) {
        if (nodes >= 6000) break;
        if (val[k] && typeof val[k] === "object") walk(val[k], depth + 1);
      }
    }

    walk(root, 0);
    return items;
  }

  function extractTikTok(root, pageUrl = "") {
    const items = [];
    const seen = new Set();
    let nodes = 0;

    function push(item) {
      if (!item?.url || !/^https?:\/\//i.test(item.url)) return;
      if (seen.has(item.url)) return;
      seen.add(item.url);
      items.push({ platform: "tiktok", pageUrl, ...item });
    }

    function walk(val, depth) {
      if (!val || typeof val !== "object" || depth > 14 || nodes >= 6000) return;
      nodes++;
      if (Array.isArray(val)) {
        for (const el of val) walk(el, depth + 1);
        return;
      }

      // TikTok itemStruct shape
      if (val.video && typeof val.video === "object" && (val.video.downloadAddr || val.video.playAddr)) {
        const title = String(val.desc || "TikTok Video").slice(0, 140);
        const author = String(val.author?.uniqueId || val.author?.nickname || "").slice(0, 80);
        const width = Number(val.video.width || 0);
        const height = Number(val.video.height || 0);
        if (typeof val.video.downloadAddr === "string" && val.video.downloadAddr) {
          push({ kind: "video", role: "download", url: val.video.downloadAddr, title: `${title} (Original)`, author, width, height, mime: "video/mp4" });
        }
        if (typeof val.video.playAddr === "string" && val.video.playAddr) {
          push({ kind: "video", role: "playback", url: val.video.playAddr, title: `${title} (Playback)`, author, width, height, mime: "video/mp4" });
        }
      }

      // TikTok Photo Mode
      if (val.imagePost && Array.isArray(val.imagePost.images)) {
        const title = String(val.desc || "TikTok Photo").slice(0, 140);
        const author = String(val.author?.uniqueId || "").slice(0, 80);
        for (const img of val.imagePost.images) {
          const url = img?.imageURL?.urlList?.[0];
          if (url) {
            push({
              kind: "image",
              url,
              title,
              author,
              width: Number(img.imageWidth || 0),
              height: Number(img.imageHeight || 0),
              mime: "image/jpeg",
            });
          }
        }
      }

      if (val.music && typeof val.music.playUrl === "string" && val.music.playUrl) {
        push({
          kind: "audio",
          url: val.music.playUrl,
          title: String(val.music.title || "TikTok Audio").slice(0, 140),
          author: String(val.music.authorName || "").slice(0, 80),
          mime: "audio/mpeg",
        });
      }

      for (const k of Object.keys(val)) {
        if (nodes >= 6000) break;
        if (val[k] && typeof val[k] === "object") walk(val[k], depth + 1);
      }
    }

    walk(root, 0);
    return items;
  }

  function extractInstagram(root, pageUrl = "") {
    const items = [];
    const seen = new Set();
    let nodes = 0;

    function push(item) {
      if (!item?.url || !/^https?:\/\//i.test(item.url)) return;
      if (seen.has(item.url)) return;
      seen.add(item.url);
      items.push({ platform: "instagram", pageUrl, ...item });
    }

    function pickBest(list) {
      if (!Array.isArray(list) || !list.length) return null;
      return [...list]
        .filter((x) => x && typeof x.url === "string")
        .sort((a, b) => (Number(b.width || 0) * Number(b.height || 0)) - (Number(a.width || 0) * Number(a.height || 0)))[0] || null;
    }

    function walk(val, depth) {
      if (!val || typeof val !== "object" || depth > 14 || nodes >= 6000) return;
      nodes++;
      if (Array.isArray(val)) {
        for (const el of val) walk(el, depth + 1);
        return;
      }

      const title = String(val.caption?.text || val.accessibility_caption || "").slice(0, 140);
      const author = String(val.user?.username || val.owner?.username || "").slice(0, 80);

      if (typeof val.video_dash_manifest === "string" && /<MPD[\s>]/i.test(val.video_dash_manifest)) {
        items.push({
          platform: "instagram",
          pageUrl,
          kind: "dash",
          url: val.video_versions?.[0]?.url || val.video_url || pageUrl,
          dashManifestText: val.video_dash_manifest,
          title: title || "Instagram Video (DASH)",
          author,
        });
      }

      if (Array.isArray(val.video_versions) && val.video_versions.length) {
        const best = pickBest(val.video_versions);
        if (best && !/[?&](?:bytestart|byteend)=/i.test(best.url)) {
          push({
            kind: "video",
            url: best.url,
            width: Number(best.width || 0),
            height: Number(best.height || 0),
            title: title || "Instagram Video",
            author,
            mime: "video/mp4",
          });
        }
      } else if (typeof val.video_url === "string" && /^https?:\/\//i.test(val.video_url) && !/[?&](?:bytestart|byteend)=/i.test(val.video_url)) {
        push({
          kind: "video",
          url: val.video_url,
          title: title || "Instagram Video",
          author,
          mime: "video/mp4",
        });
      } else if (val.image_versions2 && Array.isArray(val.image_versions2.candidates)) {
        const best = pickBest(val.image_versions2.candidates);
        if (best) {
          push({
            kind: "image",
            url: best.url,
            width: Number(best.width || 0),
            height: Number(best.height || 0),
            title: title || "Instagram Photo",
            author,
            mime: "image/jpeg",
          });
        }
      }

      if (Array.isArray(val.carousel_media)) {
        for (const c of val.carousel_media) walk(c, depth + 1);
      }

      for (const k of Object.keys(val)) {
        if (nodes >= 6000 || k === "carousel_media") continue;
        if (val[k] && typeof val[k] === "object") walk(val[k], depth + 1);
      }
    }

    walk(root, 0);
    return items;
  }

  function extractFromJson(hostname, payload, pageUrl = "") {
    const platform = detectPlatform(hostname);
    if (!platform || !payload) return [];
    if (platform === "reddit") return extractReddit(payload, pageUrl);
    if (platform === "twitter") return extractTwitter(payload, pageUrl);
    if (platform === "tiktok") return extractTikTok(payload, pageUrl);
    if (platform === "instagram") return extractInstagram(payload, pageUrl);
    return [];
  }

  function mineSocialPage(doc, win) {
    const hostname = win?.location?.hostname || "";
    const pageUrl = win?.location?.href || "";
    const platform = detectPlatform(hostname);
    if (!platform) return [];

    const out = [];
    const MAX_BYTES = 2 * 1024 * 1024;
    if (doc && typeof doc.querySelectorAll === "function") {
      const scripts = doc.querySelectorAll(
        'script[type="application/json"], script#__UNIVERSAL_DATA_FOR_REHYDRATION__, script#SIGI_STATE, script#__NEXT_DATA__'
      );
      for (const el of scripts) {
        const text = el.textContent;
        if (!text || text.length < 30 || text.length > MAX_BYTES) continue;
        try {
          out.push(...extractFromJson(hostname, JSON.parse(text), pageUrl));
        } catch {}
      }
    }
    return out;
  }

  globalThis.__LGH_SOCIAL__ = {
    detectPlatform,
    buildRedditAudioCandidates,
    upgradeTwitterPhotoUrl,
    extractReddit,
    extractTwitter,
    extractTikTok,
    extractInstagram,
    extractFromJson,
    mineSocialPage,
  };
})();
