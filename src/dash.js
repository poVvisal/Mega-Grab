/**
 * Mega Grab — Full MPEG-DASH MPD Parser & Segment Resolver
 *
 * Pure zero-dependency JS exposing `globalThis.__LGH_DASH__`.
 * Works identically in browser MAIN world and Node.js unit tests (no DOMParser dependency).
 *
 * Supports:
 * - Multi-period MPDs and hierarchical BaseURL resolution
 * - All 4 DASH addressing modes:
 *   1. SegmentTemplate ($Number$, $Number%0Nd$, $Time$, $RepresentationID$, $Bandwidth$)
 *   2. SegmentTemplate + SegmentTimeline (<S t d r/> including r="-1")
 *   3. SegmentList (<Initialization>, <SegmentURL media mediaRange/>)
 *   4. SegmentBase (indexRange + Initialization range) + ISO BMFF `sidx` v0/v1 box parser
 * - Video, Audio, and Subtitle (WebVTT / TTML / STPP) track extraction
 * - ContentProtection DRM detection
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_DASH__) return;

  function decodeXmlEntities(str) {
    if (!str || typeof str !== "string") return "";
    return str
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }

  /**
   * Minimal, dependency-free XML tree parser sufficient for MPEG-DASH MPDs.
   */
  function parseXml(xmlText) {
    if (typeof xmlText !== "string") return null;
    const cleaned = xmlText
      .replace(/^\uFEFF/, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<\?[\s\S]*?\?>/g, "")
      .replace(/<!DOCTYPE[\s\S]*?>/gi, "");

    const root = { tag: "#root", attrs: {}, children: [], text: "" };
    const stack = [root];
    const tokenRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m;

    while ((m = tokenRe.exec(cleaned)) !== null) {
      const [, isClose, rawTag, rawAttrs, isSelfClose, textChunk] = m;
      const top = stack[stack.length - 1];
      if (textChunk !== undefined) {
        if (textChunk.trim()) top.text += decodeXmlEntities(textChunk);
        continue;
      }
      const tag = rawTag.includes(":") ? rawTag.split(":").pop() : rawTag;
      if (isClose) {
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].tag === tag) {
            stack.length = i;
            break;
          }
        }
        continue;
      }
      const attrs = {};
      if (rawAttrs) {
        const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let am;
        while ((am = attrRe.exec(rawAttrs)) !== null) {
          attrs[am[1]] = decodeXmlEntities(am[2] !== undefined ? am[2] : am[3]);
        }
      }
      const node = { tag, rawTag, attrs, children: [], text: "" };
      top.children.push(node);
      if (!isSelfClose) {
        stack.push(node);
      }
    }

    return root.children.find((c) => c.tag.toUpperCase() === "MPD") || root.children[0] || null;
  }

  function childByTag(node, tag) {
    if (!node?.children) return null;
    return node.children.find((c) => c.tag === tag) || null;
  }

  function childrenByTag(node, tag) {
    if (!node?.children) return [];
    return node.children.filter((c) => c.tag === tag);
  }

  /**
   * Parses ISO-8601 duration strings (e.g. PT1H2M3.5S, P0Y0M0DT0H10M0.000S) to seconds.
   */
  function parseIsoDuration(str) {
    if (!str || typeof str !== "string") return 0;
    const m = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(str.trim());
    if (!m) return 0;
    const days = Number(m[3] || 0);
    const hours = Number(m[4] || 0);
    const mins = Number(m[5] || 0);
    const secs = Number(m[6] || 0);
    return days * 86400 + hours * 3600 + mins * 60 + secs;
  }

  function resolveUrl(rel, base) {
    if (!rel) return base || "";
    try {
      return base ? new URL(rel, base).href : rel;
    } catch {
      return rel;
    }
  }

  function resolveBaseUrl(node, parentBase) {
    const baseNode = childByTag(node, "BaseURL");
    if (!baseNode || !baseNode.text.trim()) return parentBase;
    return resolveUrl(baseNode.text.trim(), parentBase);
  }

  function parseByteRange(rangeStr) {
    if (!rangeStr || typeof rangeStr !== "string") return null;
    const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(rangeStr);
    if (!m) return null;
    return { start: parseInt(m[1], 10), end: parseInt(m[2], 10) };
  }

  /**
   * Expands DASH SegmentTemplate variables ($RepresentationID$, $Bandwidth$, $Number$, $Time$, %0Nd).
   */
  function expandTemplate(template, vars) {
    if (!template) return "";
    return template.replace(/\$([A-Za-z]+)(?:%0(\d+)d)?\$|\$\$/g, (match, name, padWidth) => {
      if (match === "$$") return "$";
      let val = "";
      if (name === "RepresentationID") val = String(vars.repId ?? "");
      else if (name === "Bandwidth") val = String(vars.bandwidth ?? "");
      else if (name === "Number") val = String(vars.number ?? 0);
      else if (name === "Time") val = String(vars.time ?? 0);
      else return match;
      if (padWidth) {
        const w = parseInt(padWidth, 10);
        if (w > 0) val = val.padStart(w, "0");
      }
      return val;
    });
  }

  function mergeSegmentTemplates(parentTpl, childTpl) {
    if (!parentTpl) return childTpl;
    if (!childTpl) return parentTpl;
    return {
      tag: "SegmentTemplate",
      attrs: { ...parentTpl.attrs, ...childTpl.attrs },
      children: childTpl.children.length ? childTpl.children : parentTpl.children,
    };
  }

  /**
   * Parses an ISO BMFF `sidx` (Segment Index) box (version 0 or 1) into byte-range segments.
   * @param {Uint8Array|ArrayBuffer} input
   * @param {number} [sidxStartOffset=0] Byte offset of the `sidx` box within the media file.
   */
  function parseSidxBox(input, sidxStartOffset = 0) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
    if (bytes.byteLength < 32) return [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Find 'sidx' box inside buffer
    let boxOffset = 0;
    let boxSize = 0;
    while (boxOffset + 8 <= bytes.byteLength) {
      const size = view.getUint32(boxOffset, false);
      const type = String.fromCharCode(
        bytes[boxOffset + 4],
        bytes[boxOffset + 5],
        bytes[boxOffset + 6],
        bytes[boxOffset + 7]
      );
      if (type === "sidx") {
        boxSize = size === 0 ? bytes.byteLength - boxOffset : size;
        break;
      }
      if (size < 8) break;
      boxOffset += size;
    }
    if (!boxSize || boxOffset + 32 > bytes.byteLength) return [];

    const version = bytes[boxOffset + 8];
    const timescale = view.getUint32(boxOffset + 16, false) || 1;
    let pos = boxOffset + 20;
    let earliestPresentationTime = 0;
    let firstOffset = 0;

    if (version === 0) {
      earliestPresentationTime = view.getUint32(pos, false);
      firstOffset = view.getUint32(pos + 4, false);
      pos += 8;
    } else {
      earliestPresentationTime = Number(view.getBigUint64(pos, false));
      firstOffset = Number(view.getBigUint64(pos + 8, false));
      pos += 16;
    }

    pos += 2; // reserved
    const refCount = view.getUint16(pos, false);
    pos += 2;

    let currentOffset = sidxStartOffset + boxOffset + boxSize + firstOffset;
    let currentTime = earliestPresentationTime;
    const segments = [];

    for (let i = 0; i < refCount && pos + 12 <= boxOffset + boxSize; i++) {
      const refWord = view.getUint32(pos, false);
      const refType = (refWord >>> 31) & 1;
      const refSize = refWord & 0x7fffffff;
      const subsegDuration = view.getUint32(pos + 4, false);
      pos += 12;

      if (refType === 0 && refSize > 0) {
        segments.push({
          index: i,
          range: { start: currentOffset, end: currentOffset + refSize - 1 },
          duration: subsegDuration / timescale,
          startTime: currentTime / timescale,
        });
      }
      currentOffset += refSize;
      currentTime += subsegDuration;
    }

    return segments;
  }

  function detectTrackKind(adaptAttrs, repAttrs) {
    const contentType = (adaptAttrs.contentType || repAttrs.contentType || "").toLowerCase();
    const mimeType = (repAttrs.mimeType || adaptAttrs.mimeType || "").toLowerCase();
    const codecs = (repAttrs.codecs || adaptAttrs.codecs || "").toLowerCase();
    if (contentType === "video" || mimeType.startsWith("video/")) return "video";
    if (contentType === "audio" || mimeType.startsWith("audio/")) return "audio";
    if (
      contentType === "text" ||
      mimeType.startsWith("text/") ||
      mimeType.includes("ttml") ||
      mimeType.includes("vtt") ||
      codecs.startsWith("wvtt") ||
      codecs.startsWith("stpp")
    ) {
      return "subtitle";
    }
    if (Number(repAttrs.width || adaptAttrs.width) > 0 || Number(repAttrs.height || adaptAttrs.height) > 0) {
      return "video";
    }
    return "other";
  }

  function buildSegmentsForRepresentation({
    repNode,
    adaptNode,
    periodNode,
    baseUrl,
    periodDuration,
    repId,
    bandwidth,
  }) {
    const periodTpl = childByTag(periodNode, "SegmentTemplate");
    const adaptTpl = mergeSegmentTemplates(periodTpl, childByTag(adaptNode, "SegmentTemplate"));
    const tpl = mergeSegmentTemplates(adaptTpl, childByTag(repNode, "SegmentTemplate"));

    const varsBase = { repId, bandwidth };

    // Mode 1 & 2: SegmentTemplate (with optional SegmentTimeline)
    if (tpl) {
      const attrs = tpl.attrs;
      const timescale = Number(attrs.timescale || 1) || 1;
      const startNumber = Number(attrs.startNumber ?? 1);
      const initTpl = attrs.initialization || "";
      const mediaTpl = attrs.media || "";
      const initUrl = initTpl ? resolveUrl(expandTemplate(initTpl, varsBase), baseUrl) : null;
      const segments = [];

      const timeline = childByTag(tpl, "SegmentTimeline");
      if (timeline) {
        const sNodes = childrenByTag(timeline, "S");
        let curTime = 0;
        let segNum = startNumber;

        for (let i = 0; i < sNodes.length; i++) {
          const s = sNodes[i];
          if (s.attrs.t !== undefined) {
            curTime = Number(s.attrs.t);
          }
          const d = Number(s.attrs.d || 0);
          if (d <= 0) continue;

          let r = s.attrs.r !== undefined ? Number(s.attrs.r) : 0;
          if (r < 0) {
            // r="-1": repeat until next S@t or end of period
            const nextT = sNodes[i + 1]?.attrs?.t !== undefined
              ? Number(sNodes[i + 1].attrs.t)
              : Math.round(periodDuration * timescale);
            const remaining = Math.max(0, nextT - curTime);
            r = Math.max(0, Math.ceil(remaining / d) - 1);
          }
          const count = Math.min(r + 1, 20000);
          for (let k = 0; k < count; k++) {
            const rel = expandTemplate(mediaTpl, { ...varsBase, number: segNum, time: curTime });
            segments.push({
              url: resolveUrl(rel, baseUrl),
              duration: d / timescale,
              number: segNum,
              time: curTime,
            });
            curTime += d;
            segNum++;
          }
        }
      } else {
        const segDur = Number(attrs.duration || 0);
        if (segDur > 0 && periodDuration > 0 && mediaTpl) {
          const durSec = segDur / timescale;
          const count = Math.min(Math.ceil(periodDuration / durSec), 20000);
          for (let i = 0; i < count; i++) {
            const num = startNumber + i;
            const rel = expandTemplate(mediaTpl, { ...varsBase, number: num, time: i * segDur });
            segments.push({
              url: resolveUrl(rel, baseUrl),
              duration: durSec,
              number: num,
            });
          }
        }
      }

      return { addressing: timeline ? "SegmentTimeline" : "SegmentTemplate", initUrl, initRange: null, indexRange: null, segments };
    }

    // Mode 3: SegmentList
    const segList = childByTag(repNode, "SegmentList") || childByTag(adaptNode, "SegmentList");
    if (segList) {
      const timescale = Number(segList.attrs.timescale || 1) || 1;
      const segDur = Number(segList.attrs.duration || 0) / timescale;
      const initNode = childByTag(segList, "Initialization");
      const initUrl = initNode?.attrs?.sourceURL
        ? resolveUrl(initNode.attrs.sourceURL, baseUrl)
        : (initNode?.attrs?.range ? baseUrl : null);
      const initRange = parseByteRange(initNode?.attrs?.range);
      const segments = childrenByTag(segList, "SegmentURL").map((u, idx) => ({
        url: u.attrs.media ? resolveUrl(u.attrs.media, baseUrl) : baseUrl,
        range: parseByteRange(u.attrs.mediaRange),
        duration: segDur,
        number: idx + 1,
      }));
      return { addressing: "SegmentList", initUrl, initRange, indexRange: null, segments };
    }

    // Mode 4: SegmentBase (single-file byte-range or full file)
    const segBase = childByTag(repNode, "SegmentBase") || childByTag(adaptNode, "SegmentBase");
    if (segBase) {
      const initNode = childByTag(segBase, "Initialization");
      const initRange = parseByteRange(initNode?.attrs?.range);
      const indexRange = parseByteRange(segBase.attrs.indexRange);
      const initUrl = initNode?.attrs?.sourceURL ? resolveUrl(initNode.attrs.sourceURL, baseUrl) : baseUrl;
      return {
        addressing: "SegmentBase",
        initUrl,
        initRange,
        indexRange,
        mediaUrl: baseUrl,
        segments: baseUrl ? [{ url: baseUrl, range: null, duration: periodDuration }] : [],
      };
    }

    // Direct single-file BaseURL (e.g. WebVTT subtitle or progressive MP4)
    return {
      addressing: "DirectBaseURL",
      initUrl: null,
      initRange: null,
      indexRange: null,
      mediaUrl: baseUrl,
      segments: baseUrl ? [{ url: baseUrl, range: null, duration: periodDuration }] : [],
    };
  }

  /**
   * Parses a DASH MPD XML string into structured video, audio, and subtitle tracks.
   */
  function parseMpd(mpdText, manifestUrl = "") {
    if (typeof mpdText !== "string" || !/<MPD[\s>]/i.test(mpdText)) return null;
    const mpd = parseXml(mpdText);
    if (!mpd || mpd.tag.toUpperCase() !== "MPD") return null;

    const isLive = (mpd.attrs.type || "").toLowerCase() === "dynamic";
    const totalDuration = parseIsoDuration(mpd.attrs.mediaPresentationDuration || "");
    const mpdBase = resolveBaseUrl(mpd, manifestUrl);
    const periods = childrenByTag(mpd, "Period");

    const videoTracks = [];
    const audioTracks = [];
    const subtitleTracks = [];

    // DRM detection
    let drm = { hasUnsupportedDrm: false, schemes: [], reason: "" };
    if (globalThis.__LGH_UTILS__?.detectManifestDrm) {
      drm = globalThis.__LGH_UTILS__.detectManifestDrm(mpdText);
    } else if (/<ContentProtection\b/i.test(mpdText)) {
      const hasWidevine = /edef8ba9-79d6-4ace-a3c8-27dcd51d21ed/i.test(mpdText);
      const hasPlayReady = /9a04f079-9840-4286-ab92-e65be0885f95/i.test(mpdText);
      if (hasWidevine || hasPlayReady) {
        const schemes = [];
        if (hasWidevine) schemes.push("Widevine");
        if (hasPlayReady) schemes.push("PlayReady");
        drm = { hasUnsupportedDrm: true, schemes, reason: `DRM protected (${schemes.join(", ")})` };
      }
    }

    for (let pIdx = 0; pIdx < periods.length; pIdx++) {
      const period = periods[pIdx];
      const periodBase = resolveBaseUrl(period, mpdBase);
      const nextPeriodStart = periods[pIdx + 1]?.attrs?.start ? parseIsoDuration(periods[pIdx + 1].attrs.start) : 0;
      const curPeriodStart = period.attrs.start ? parseIsoDuration(period.attrs.start) : 0;
      const periodDuration =
        parseIsoDuration(period.attrs.duration || "") ||
        (nextPeriodStart > curPeriodStart ? nextPeriodStart - curPeriodStart : 0) ||
        (periods.length === 1 ? totalDuration : 0);

      for (const adapt of childrenByTag(period, "AdaptationSet")) {
        const adaptBase = resolveBaseUrl(adapt, periodBase);
        const lang = (adapt.attrs.lang || "").trim();

        for (const rep of childrenByTag(adapt, "Representation")) {
          const repBase = resolveBaseUrl(rep, adaptBase);
          const kind = detectTrackKind(adapt.attrs, rep.attrs);
          const repId = rep.attrs.id || `p${pIdx}_r${videoTracks.length + audioTracks.length}`;
          const bandwidth = Number(rep.attrs.bandwidth || 0);
          const width = Number(rep.attrs.width || adapt.attrs.width || 0);
          const height = Number(rep.attrs.height || adapt.attrs.height || 0);
          const codecs = rep.attrs.codecs || adapt.attrs.codecs || "";
          const mimeType = rep.attrs.mimeType || adapt.attrs.mimeType || "";
          const frameRate = rep.attrs.frameRate || adapt.attrs.frameRate || "";

          const segInfo = buildSegmentsForRepresentation({
            repNode: rep,
            adaptNode: adapt,
            periodNode: period,
            baseUrl: repBase,
            periodDuration,
            repId,
            bandwidth,
          });

          const track = {
            id: `${pIdx}:${repId}`,
            periodIndex: pIdx,
            repId,
            kind,
            lang: (rep.attrs.lang || lang || "").toLowerCase(),
            bandwidth,
            width,
            height,
            codecs,
            mimeType,
            frameRate,
            duration: periodDuration,
            label:
              kind === "video"
                ? (height ? `${height}p` : bandwidth ? `${Math.round(bandwidth / 1000)}k` : repId)
                : (lang || (bandwidth ? `${Math.round(bandwidth / 1000)}k` : repId)),
            ...segInfo,
          };

          if (kind === "video") videoTracks.push(track);
          else if (kind === "audio") audioTracks.push(track);
          else if (kind === "subtitle") subtitleTracks.push(track);
        }
      }
    }

    videoTracks.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    audioTracks.sort((a, b) => b.bandwidth - a.bandwidth);

    return {
      format: "dash",
      url: manifestUrl,
      isLive,
      duration: totalDuration || videoTracks[0]?.duration || 0,
      periodCount: periods.length,
      drm,
      videoTracks,
      audioTracks,
      subtitleTracks,
    };
  }

  globalThis.__LGH_DASH__ = {
    parseXml,
    parseIsoDuration,
    expandTemplate,
    parseSidxBox,
    parseMpd,
  };
})();
