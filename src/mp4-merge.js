/**
 * Mega Grab — Header-Splice Progressive MP4 Merger
 *
 * Pure zero-dependency JS exposing `globalThis.__LGH_MP4_MERGE__`.
 * Merges a progressive video MP4 and a progressive audio MP4 (e.g., Reddit v.redd.it
 * video + DASH_AUDIO, or SegmentBase single-file DASH) by splicing `trak` boxes into
 * a single `moov` and rewriting `stco`/`co64` chunk offsets (auto-promoting `stco`
 * to `co64` when any chunk offset exceeds 4 GiB).
 *
 * Supports both:
 * - `mergeMp4Buffers(videoBytes, audioBytes)` -> merged Uint8Array
 * - `planStreamingMp4Merge(videoHeader, audioHeader)` -> O(header) RAM merge plan
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_MP4_MERGE__) return;

  const FOUR_GIB = 0x100000000;

  function readFourCC(bytes, offset) {
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  }

  function writeFourCC(bytes, offset, str) {
    for (let i = 0; i < 4; i++) bytes[offset + i] = str.charCodeAt(i) & 0xff;
  }

  /**
   * Lists ISO BMFF boxes within [start, end).
   */
  function listBoxes(bytes, start = 0, end = bytes.byteLength) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = [];
    let pos = start;
    while (pos + 8 <= end) {
      let size = view.getUint32(pos, false);
      const type = readFourCC(bytes, pos + 4);
      let headerSize = 8;
      if (size === 1) {
        if (pos + 16 > end) break;
        size = Number(view.getBigUint64(pos + 8, false));
        headerSize = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < headerSize || pos + size > end) break;
      out.push({ type, start: pos, size, headerSize, dataStart: pos + headerSize, end: pos + size });
      pos += size;
    }
    return out;
  }

  function makeBox(type, payload) {
    const total = 8 + payload.byteLength;
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    view.setUint32(0, total, false);
    writeFourCC(out, 4, type);
    out.set(payload, 8);
    return out;
  }

  function concatUint8(arrays) {
    let total = 0;
    for (const a of arrays) total += a.byteLength;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
      out.set(a, offset);
      offset += a.byteLength;
    }
    return out;
  }

  /**
   * Finds handler type ('vide', 'soun', etc.) inside a `trak` box.
   */
  function getTrackHandlerType(trakBytes) {
    const trakBoxes = listBoxes(trakBytes, 8, trakBytes.byteLength);
    const mdia = trakBoxes.find((b) => b.type === "mdia");
    if (!mdia) return "";
    const mdiaBoxes = listBoxes(trakBytes, mdia.dataStart, mdia.end);
    const hdlr = mdiaBoxes.find((b) => b.type === "hdlr");
    if (!hdlr || hdlr.dataStart + 12 > hdlr.end) return "";
    return readFourCC(trakBytes, hdlr.dataStart + 8);
  }

  /**
   * Rewrites `stco` / `co64` chunk offsets inside a `trak` box by adding `offsetDelta`.
   * Automatically promotes `stco` to `co64` if any resulting offset >= 4 GiB.
   * Also sets `tkhd` track_ID to `newTrackId`.
   */
  function patchTrackBox(trakBytes, offsetDelta, newTrackId) {
    const CONTAINER_TYPES = new Set(["trak", "mdia", "minf", "stbl"]);

    function rewriteBox(buf, box) {
      if (box.type === "tkhd") {
        const copy = buf.slice(box.start, box.end);
        const v = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
        const version = copy[box.headerSize];
        const idOffset = box.headerSize + (version === 1 ? 20 : 12);
        if (idOffset + 4 <= copy.byteLength) {
          v.setUint32(idOffset, newTrackId, false);
        }
        return copy;
      }

      if (box.type === "stco" || box.type === "co64") {
        const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        const entryCount = view.getUint32(box.dataStart + 4, false);
        const offsets = new Array(entryCount);
        let needs64 = box.type === "co64";
        let pos = box.dataStart + 8;

        for (let i = 0; i < entryCount; i++) {
          const orig = box.type === "co64"
            ? Number(view.getBigUint64(pos, false))
            : view.getUint32(pos, false);
          pos += box.type === "co64" ? 8 : 4;
          const next = orig + offsetDelta;
          if (next >= FOUR_GIB) needs64 = true;
          offsets[i] = next;
        }

        const outType = needs64 ? "co64" : "stco";
        const payload = new Uint8Array(8 + entryCount * (needs64 ? 8 : 4));
        const pv = new DataView(payload.buffer);
        // version + flags = 0
        pv.setUint32(4, entryCount, false);
        let wp = 8;
        for (let i = 0; i < entryCount; i++) {
          if (needs64) {
            pv.setBigUint64(wp, BigInt(offsets[i]), false);
            wp += 8;
          } else {
            pv.setUint32(wp, offsets[i] >>> 0, false);
            wp += 4;
          }
        }
        return makeBox(outType, payload);
      }

      if (CONTAINER_TYPES.has(box.type)) {
        const children = listBoxes(buf, box.dataStart, box.end);
        const rebuilt = children.map((c) => rewriteBox(buf, c));
        return makeBox(box.type, concatUint8(rebuilt));
      }

      return buf.slice(box.start, box.end);
    }

    const rootBox = { type: "trak", start: 0, size: trakBytes.byteLength, headerSize: 8, dataStart: 8, end: trakBytes.byteLength };
    return rewriteBox(trakBytes, rootBox);
  }

  /**
   * Computes a streaming merge plan from two MP4 buffers (or header+mdat descriptors).
   * Returns `{ headerBytes, videoMdat, audioMdat, totalSize }`.
   */
  function planStreamingMp4Merge(videoDesc, audioDesc) {
    const ftyp = videoDesc.ftypBytes;
    const vMoov = videoDesc.moovBytes;
    const aMoov = audioDesc.moovBytes;

    const vChildren = listBoxes(vMoov, 8, vMoov.byteLength);
    const aChildren = listBoxes(aMoov, 8, aMoov.byteLength);

    const mvhdBox = vChildren.find((b) => b.type === "mvhd");
    const vTraks = vChildren
      .filter((b) => b.type === "trak")
      .map((b) => vMoov.slice(b.start, b.end));
    const aTraks = aChildren
      .filter((b) => b.type === "trak")
      .map((b) => aMoov.slice(b.start, b.end));

    const videoTrack = vTraks.find((t) => getTrackHandlerType(t) === "vide") || vTraks[0];
    const audioTrack = aTraks.find((t) => getTrackHandlerType(t) === "soun") || aTraks[0];
    if (!mvhdBox || !videoTrack || !audioTrack) {
      throw new Error("MP4 merge requires valid mvhd, video trak, and audio trak boxes");
    }

    // Clone mvhd and set next_track_ID = 3
    const mvhdCopy = vMoov.slice(mvhdBox.start, mvhdBox.end);
    const mvhdView = new DataView(mvhdCopy.buffer, mvhdCopy.byteOffset, mvhdCopy.byteLength);
    const mvhdVersion = mvhdCopy[8];
    const nextTrackOffset = 8 + (mvhdVersion === 1 ? 108 : 96);
    if (nextTrackOffset + 4 <= mvhdCopy.byteLength) {
      mvhdView.setUint32(nextTrackOffset, 3, false);
    }

    // Two-pass offset calculation (second pass handles any stco->co64 size growth)
    let moovBytes = null;
    let videoDelta = 0;
    let audioDelta = 0;

    for (let pass = 0; pass < 3; pass++) {
      const estMoovSize = moovBytes ? moovBytes.byteLength : (8 + mvhdCopy.byteLength + videoTrack.byteLength + audioTrack.byteLength);
      const newVideoMdatStart = ftyp.byteLength + estMoovSize;
      const newAudioMdatStart = newVideoMdatStart + videoDesc.mdatSize;

      videoDelta = newVideoMdatStart - videoDesc.mdatOffset;
      audioDelta = newAudioMdatStart - audioDesc.mdatOffset;

      const patchedVideo = patchTrackBox(videoTrack, videoDelta, 1);
      const patchedAudio = patchTrackBox(audioTrack, audioDelta, 2);
      const nextMoov = makeBox("moov", concatUint8([mvhdCopy, patchedVideo, patchedAudio]));

      if (moovBytes && nextMoov.byteLength === moovBytes.byteLength) {
        moovBytes = nextMoov;
        break;
      }
      moovBytes = nextMoov;
    }

    const headerBytes = concatUint8([ftyp, moovBytes]);
    return {
      headerBytes,
      videoDelta,
      audioDelta,
      videoMdat: { start: videoDesc.mdatOffset, size: videoDesc.mdatSize },
      audioMdat: { start: audioDesc.mdatOffset, size: audioDesc.mdatSize },
      totalSize: headerBytes.byteLength + videoDesc.mdatSize + audioDesc.mdatSize,
    };
  }

  function extractMp4Descriptor(bytes) {
    const boxes = listBoxes(bytes, 0, bytes.byteLength);
    const ftyp = boxes.find((b) => b.type === "ftyp");
    const moov = boxes.find((b) => b.type === "moov");
    const mdat = boxes.find((b) => b.type === "mdat");
    if (!moov || !mdat) {
      throw new Error("MP4 buffer missing moov or mdat box");
    }
    const ftypBytes = ftyp
      ? bytes.slice(ftyp.start, ftyp.end)
      : makeBox("ftyp", new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31]));
    return {
      ftypBytes,
      moovBytes: bytes.slice(moov.start, moov.end),
      mdatOffset: mdat.start,
      mdatSize: mdat.size,
    };
  }

  /**
   * Merges two complete progressive MP4 buffers (video + audio) into one playable MP4 Uint8Array.
   */
  function mergeMp4Buffers(videoInput, audioInput) {
    const vBytes = videoInput instanceof Uint8Array ? videoInput : new Uint8Array(videoInput);
    const aBytes = audioInput instanceof Uint8Array ? audioInput : new Uint8Array(audioInput);

    const vDesc = extractMp4Descriptor(vBytes);
    const aDesc = extractMp4Descriptor(aBytes);
    const plan = planStreamingMp4Merge(vDesc, aDesc);

    const out = new Uint8Array(plan.totalSize);
    let pos = 0;
    out.set(plan.headerBytes, pos);
    pos += plan.headerBytes.byteLength;
    out.set(vBytes.subarray(vDesc.mdatOffset, vDesc.mdatOffset + vDesc.mdatSize), pos);
    pos += vDesc.mdatSize;
    out.set(aBytes.subarray(aDesc.mdatOffset, aDesc.mdatOffset + aDesc.mdatSize), pos);
    return out;
  }

  globalThis.__LGH_MP4_MERGE__ = {
    listBoxes,
    getTrackHandlerType,
    patchTrackBox,
    extractMp4Descriptor,
    planStreamingMp4Merge,
    mergeMp4Buffers,
  };
})();
