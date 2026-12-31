/**
 * Lemme Grab HLS — Tier 2 In-Browser Course Adapters & Attachment Scanner
 *
 * Exposes `window.__LGH_COURSES__` (and `globalThis.__LGH_COURSES__` in Node.js for unit tests).
 * Runs strictly inside allowlisted top-level tabs where the user is already signed in.
 * Never bypasses DRM or authentication — reads only the current tab's accessible DOM,
 * inline state (`__NEXT_DATA__`), and same-origin authenticated curriculum APIs.
 *
 * Supported platforms:
 * - Udemy (`*.udemy.com/course/...`) — same-origin curriculum API (lessons, HLS/MP4, captions, attachments)
 * - Hotmart (`*.hotmart.com`, `*.club.hotmart.com`) — `__NEXT_DATA__` mediaAssets + embed/attachment scan
 * - Teachable, Thinkific, Kajabi, Kiwify, Skool — platform DOM/embed/attachment scan
 * - Generic attachment scanner — `.pdf`, `.zip`, `.pptx`, `.docx`, `.xlsx`, `.vtt`, `.srt`
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_COURSES__) return;

  const ATTACHMENT_EXT_RE = /\.(pdf|zip|rar|7z|pptx?|docx?|xlsx?|csv|epub|vtt|srt)(?:[?#]|$)/i;

  function pad2(n) {
    const num = Math.max(0, parseInt(n, 10) || 0);
    return String(num).padStart(2, "0");
  }

  function cleanSegmentName(str, maxLen = 60) {
    return String(str || "")
      .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  function formatLessonTitle(sectionIdx, sectionTitle, lessonIdx, lessonTitle) {
    const secPart = sectionTitle ? `${pad2(sectionIdx)} - ${cleanSegmentName(sectionTitle, 40)}` : "";
    const lesPart = `${pad2(lessonIdx)} - ${cleanSegmentName(lessonTitle || "Lesson", 55)}`;
    return [secPart, lesPart].filter(Boolean).join(" - ");
  }

  function detectCoursePlatform(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return null;
    let host = "";
    let pathname = "";
    try {
      const u = new URL(rawUrl);
      host = u.hostname.toLowerCase();
      pathname = u.pathname.toLowerCase();
    } catch {
      return null;
    }

    if (host === "udemy.com" || host.endsWith(".udemy.com")) {
      return pathname.includes("/course/") ? "udemy" : null;
    }
    if (host.includes("hotmart.com")) return "hotmart";
    if (host.includes("teachable.com")) return "teachable";
    if (host.includes("thinkific.com")) return "thinkific";
    if (host.includes("kajabi.com") || host.includes("mykajabi.com")) return "kajabi";
    if (host.includes("kiwify.com.br")) return "kiwify";
    if (host === "skool.com" || host.endsWith(".skool.com")) return "skool";
    return null;
  }

  /**
   * Parse Udemy's `/api-2.0/courses/<id>/subscriber-curriculum-items/` JSON results
   * into structured non-DRM lessons, captions, and supplementary attachments.
   */
  function parseUdemyCurriculumItems(items) {
    if (!Array.isArray(items)) return { lessons: [], attachments: [] };

    const lessons = [];
    const attachments = [];
    let sectionIdx = 0;
    let sectionTitle = "";
    let lessonIdx = 0;

    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const cls = item._class || "";

      if (cls === "chapter") {
        sectionIdx++;
        sectionTitle = item.title || `Section ${sectionIdx}`;
        lessonIdx = 0;
        continue;
      }

      if (cls !== "lecture") continue;
      lessonIdx++;
      const asset = item.asset;
      if (!asset || typeof asset !== "object") continue;

      const label = formatLessonTitle(sectionIdx || 1, sectionTitle, lessonIdx, item.title || asset.title);

      // Supplementary files (PDFs, ZIPs, slides)
      if (Array.isArray(item.supplementary_assets)) {
        for (const sup of item.supplementary_assets) {
          const dlUrls = sup?.download_urls?.File || sup?.download_urls?.ExternalLink || [];
          const fileUrl = dlUrls[0]?.file || sup?.external_url || "";
          if (fileUrl && /^https?:\/\//i.test(fileUrl)) {
            const extMatch = fileUrl.match(ATTACHMENT_EXT_RE);
            attachments.push({
              url: fileUrl,
              title: cleanSegmentName(sup.title || sup.filename || "Attachment", 70),
              ext: extMatch ? extMatch[1].toLowerCase() : "pdf",
              lessonLabel: label,
            });
          }
        }
      }

      if (asset.asset_type !== "Video" && asset.asset_type !== "VideoMashup") continue;

      // Pick HLS or MP4 source from media_sources / stream_urls
      let hlsUrl = null;
      let mp4Url = null;
      const sources = [
        ...(Array.isArray(asset.media_sources) ? asset.media_sources : []),
        ...(Array.isArray(asset.stream_urls?.Video) ? asset.stream_urls.Video : []),
      ];

      for (const src of sources) {
        const u = src?.src || src?.file || "";
        const type = String(src?.type || "").toLowerCase();
        if (!u || !/^https?:\/\//i.test(u)) continue;
        if (type.includes("mpegurl") || /\.m3u8(?:[?#]|$)/i.test(u)) {
          if (!hlsUrl) hlsUrl = u;
        } else if (type.includes("mp4") || /\.mp4(?:[?#]|$)/i.test(u)) {
          if (!mp4Url) mp4Url = u;
        }
      }

      const subtitles = [];
      if (Array.isArray(asset.captions)) {
        for (const c of asset.captions) {
          if (c?.url && /^https?:\/\//i.test(c.url)) {
            subtitles.push({
              url: c.url,
              label: c.title || c.locale_id || "Subtitles",
              lang: c.locale_id || "",
              ext: /\.srt(?:[?#]|$)/i.test(c.url) ? "srt" : "vtt",
            });
          }
        }
      }

      if (hlsUrl || mp4Url) {
        lessons.push({
          id: String(item.id || `${sectionIdx}_${lessonIdx}`),
          title: label,
          hlsUrl,
          mp4Url,
          durationSec: Number(asset.time_estimation) || 0,
          subtitles,
        });
      }
    }

    return { lessons, attachments };
  }

  /**
   * Parse Hotmart's `script#__NEXT_DATA__` JSON for mediaAssets (HLS / MP4).
   */
  function parseHotmartNextData(nextData) {
    const assets = nextData?.props?.pageProps?.applicationData?.mediaAssets;
    if (!Array.isArray(assets)) return [];
    const out = [];
    for (const a of assets) {
      if (!a || typeof a !== "object") continue;
      const url = a.url || a.urlEncrypted || a.hlsUrl || "";
      if (!url || !/^https?:\/\//i.test(url)) continue;
      out.push({
        url,
        isHls: /\.m3u8(?:[?#]|$)/i.test(url) || String(a.contentType || "").includes("mpegurl"),
        title: cleanSegmentName(a.title || a.name || "", 70),
      });
    }
    return out;
  }

  /**
   * Scan DOM anchor links for downloadable lesson attachments (.pdf, .zip, .vtt, etc.).
   */
  function scanDocumentAttachments(doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") return [];
    const seen = new Set();
    const out = [];
    const base = doc.location?.href || "";
    try {
      for (const a of doc.querySelectorAll("a[href]")) {
        const rawHref = a.getAttribute("href") || "";
        if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("javascript:")) continue;
        let abs;
        try { abs = new URL(rawHref, base).href; } catch { continue; }
        if (!/^https?:\/\//i.test(abs)) continue;
        const m = abs.match(ATTACHMENT_EXT_RE);
        if (!m && !a.hasAttribute("download")) continue;
        if (seen.has(abs)) continue;
        seen.add(abs);
        const ext = m ? m[1].toLowerCase() : "file";
        const textTitle = cleanSegmentName(a.getAttribute("download") || a.textContent || "", 70);
        const pathName = (() => {
          try { return decodeURIComponent(new URL(abs).pathname.split("/").pop() || ""); } catch { return ""; }
        })();
        out.push({
          url: abs,
          title: textTitle || cleanSegmentName(pathName, 70) || `Attachment.${ext}`,
          ext,
        });
        if (out.length >= 40) break;
      }
    } catch {}
    return out;
  }

  /**
   * Fetch Udemy curriculum for the current logged-in course tab using same-origin cookies.
   */
  async function fetchUdemyCourseData(doc, fetchImpl) {
    if (!doc || !fetchImpl) return null;
    try {
      let courseId = null;
      const bodyAttr =
        doc.body?.getAttribute?.("data-clp-course-id") ||
        doc.querySelector?.("[data-course-id]")?.getAttribute?.("data-course-id") ||
        null;
      if (bodyAttr && /^\d+$/.test(bodyAttr)) {
        courseId = bodyAttr;
      }
      if (!courseId) {
        const html = doc.documentElement?.innerHTML || "";
        const m = html.match(/["']courseId["']\s*:\s*(\d{4,10})/) || html.match(/\/api-2\.0\/courses\/(\d{4,10})\//);
        if (m) courseId = m[1];
      }
      if (!courseId) return null;

      const origin = doc.location.origin;
      const apiUrl =
        `${origin}/api-2.0/courses/${courseId}/subscriber-curriculum-items/` +
        `?page_size=200&fields[lecture]=title,object_index,asset,supplementary_assets` +
        `&fields[chapter]=title,object_index` +
        `&fields[asset]=asset_type,title,time_estimation,media_sources,stream_urls,captions`;

      const res = await fetchImpl(apiUrl, {
        credentials: "include",
        headers: {
          Accept: "application/json, text/plain, */*",
          "X-Requested-With": "XMLHttpRequest",
        },
      });
      if (!res.ok) return null;
      const data = await res.json();
      const parsed = parseUdemyCurriculumItems(data?.results || []);
      return {
        platform: "udemy",
        courseId,
        lessons: parsed.lessons,
        attachments: parsed.attachments,
      };
    } catch {
      return null;
    }
  }

  /**
   * Run active course adapter for the current top-level document.
   */
  async function scanCoursePage(doc, fetchImpl) {
    if (!doc || !doc.location?.href) return null;
    const platform = detectCoursePlatform(doc.location.href);
    const attachments = scanDocumentAttachments(doc);
    const lessons = [];

    if (platform === "udemy") {
      const udemy = await fetchUdemyCourseData(doc, fetchImpl);
      if (udemy) {
        lessons.push(...udemy.lessons);
        attachments.push(...udemy.attachments);
      }
    }

    // Hotmart & Next.js-based course portals (`__NEXT_DATA__`)
    if (platform === "hotmart" || platform === "kiwify" || platform === "skool") {
      try {
        const nextEl = doc.querySelector("script#__NEXT_DATA__");
        if (nextEl && nextEl.textContent) {
          const parsed = JSON.parse(nextEl.textContent);
          for (const asset of parseHotmartNextData(parsed)) {
            lessons.push({
              id: `next_${lessons.length}`,
              title: asset.title || doc.title || "Lesson",
              hlsUrl: asset.isHls ? asset.url : null,
              mp4Url: asset.isHls ? null : asset.url,
              durationSec: 0,
              subtitles: [],
            });
          }
        }
      } catch {}
    }

    if (!platform && lessons.length === 0 && attachments.length === 0) return null;
    return {
      platform: platform || "generic",
      lessons,
      attachments,
    };
  }

  globalThis.__LGH_COURSES__ = {
    detectCoursePlatform,
    formatLessonTitle,
    parseUdemyCurriculumItems,
    parseHotmartNextData,
    scanDocumentAttachments,
    scanCoursePage,
  };
})();
