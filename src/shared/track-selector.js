/**
 * Mega Grab — Quality Rules & Track Priority Selector
 *
 * Pure zero-dependency JS exposing `globalThis.__LGH_TRACKS__`.
 * Selects the best video and audio tracks from multi-variant HLS/DASH streams
 * using ordered fallback lists (resolution, codec, language) with a strict
 * never-skip invariant: if any track exists, one is always returned.
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_TRACKS__) return;

  const DEFAULT_RULES = Object.freeze({
    videoQuality: ["best", "2160p", "1440p", "1080p", "720p", "480p"],
    videoCodecs: ["avc", "hevc", "vp9", "av1"],
    audioLanguages: ["orig", "en"],
  });

  function normalizeCodec(codecsStr) {
    const c = String(codecsStr || "").toLowerCase();
    if (/avc1|avc3|h\.?264/i.test(c)) return "avc";
    if (/hvc1|hev1|h\.?265|hevc/i.test(c)) return "hevc";
    if (/vp0?9/i.test(c)) return "vp9";
    if (/av01|av1/i.test(c)) return "av1";
    if (/mp4a|aac/i.test(c)) return "aac";
    if (/opus/i.test(c)) return "opus";
    if (/ec-3|ac-3|eac3|ac3/i.test(c)) return "ac3";
    return "";
  }

  function parseTargetHeight(ruleToken) {
    const t = String(ruleToken || "").trim().toLowerCase();
    if (t === "best" || t === "max" || t === "highest") return Infinity;
    if (t === "worst" || t === "min" || t === "lowest") return 0;
    const m = /^(\d{3,4})p?$/.exec(t);
    return m ? parseInt(m[1], 10) : null;
  }

  function codecRank(track, codecOrder) {
    const order = Array.isArray(codecOrder) && codecOrder.length ? codecOrder : DEFAULT_RULES.videoCodecs;
    const norm = normalizeCodec(track?.codecs || "");
    const idx = order.indexOf(norm);
    return idx >= 0 ? order.length - idx : 0;
  }

  /**
   * Selects the best video variant given ordered fallback rules.
   * Never-skip invariant: returns `null` ONLY when `tracks` is empty.
   */
  function selectVideoTrack(tracks, rules = {}) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    if (tracks.length === 1) return tracks[0];

    const qualityOrder = Array.isArray(rules.videoQuality) && rules.videoQuality.length
      ? rules.videoQuality
      : DEFAULT_RULES.videoQuality;
    const codecOrder = Array.isArray(rules.videoCodecs) && rules.videoCodecs.length
      ? rules.videoCodecs
      : DEFAULT_RULES.videoCodecs;

    const sortByQuality = (arr) =>
      [...arr].sort((a, b) => {
        const cr = codecRank(b, codecOrder) - codecRank(a, codecOrder);
        if (cr !== 0 && (Number(a.height || 0) === Number(b.height || 0))) return cr;
        return (Number(b.height || 0) - Number(a.height || 0)) ||
          (Number(b.bandwidth || 0) - Number(a.bandwidth || 0)) ||
          cr;
      });

    for (const token of qualityOrder) {
      const target = parseTargetHeight(token);
      if (target === null) continue;
      if (target === Infinity) {
        return sortByQuality(tracks)[0];
      }
      if (target === 0) {
        return [...tracks].sort((a, b) => (Number(a.height || 0) - Number(b.height || 0)) || (Number(a.bandwidth || 0) - Number(b.bandwidth || 0)))[0];
      }
      // Exact height match (within +/- 40px for 1080/1088/etc.)
      const exact = tracks.filter((t) => {
        const h = Number(t.height || 0);
        return h > 0 && Math.abs(h - target) <= 40;
      });
      if (exact.length) {
        return sortByQuality(exact)[0];
      }
    }

    // Never-skip fallback: return highest resolution / bandwidth
    return sortByQuality(tracks)[0];
  }

  /**
   * Selects the best audio track using ordered language fallbacks (`orig`, `en`, ...).
   */
  function selectAudioTrack(tracks, rules = {}) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    if (tracks.length === 1) return tracks[0];

    const langOrder = Array.isArray(rules.audioLanguages) && rules.audioLanguages.length
      ? rules.audioLanguages
      : DEFAULT_RULES.audioLanguages;
    const matcher = globalThis.__LGH_UTILS__?.matchLanguageTag;

    for (const pref of langOrder) {
      const p = String(pref || "").toLowerCase().trim();
      if (p === "orig" || p === "default") {
        const def = tracks.filter((t) => t.isDefault || t.default || /orig/i.test(t.label || ""));
        if (def.length) {
          return [...def].sort((a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0))[0];
        }
        continue;
      }
      const matched = tracks
        .map((t) => ({
          track: t,
          score: matcher
            ? matcher(t.lang || t.language || "", p)
            : ((t.lang || "").toLowerCase().startsWith(p) ? 2 : 0),
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || (Number(b.track.bandwidth || 0) - Number(a.track.bandwidth || 0)));
      if (matched.length) return matched[0].track;
    }

    return [...tracks].sort((a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0))[0];
  }

  globalThis.__LGH_TRACKS__ = {
    DEFAULT_RULES,
    normalizeCodec,
    selectVideoTrack,
    selectAudioTrack,
  };
})();
