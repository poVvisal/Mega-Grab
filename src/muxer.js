/**
 * Lemme Grab HLS — Zero-Dependency In-Browser Media Container Remuxer & Muxer
 *
 * Capabilities:
 * 1. MPEG-TS (.ts) -> ISO BMFF (.mp4) remuxing (H.264/AVC video + AAC ADTS or MP3 audio).
 * 2. Separate HLS audio (#EXT-X-MEDIA:TYPE=AUDIO in .ts or ID3-tagged .aac) muxed with TS video into one .mp4.
 * 3. Separate HLS fMP4 video (init + .m4s) + fMP4 audio (init + .m4s) combined into one dual-track fragmented .mp4.
 * 4. Safe validation & graceful fallback ({ ok: false, reason }) whenever streams use non-MP4 codecs.
 */

(function () {
  "use strict";

  if (window.__LGH_MUXER__) return;

  const AAC_SAMPLE_RATES = [
    96000, 88200, 64000, 48000, 44100, 32000, 24000,
    22050, 16000, 12000, 11025, 8000, 7350,
  ];

  const MP3_SAMPLE_RATES = [
    [11025, 12000, 8000],  // MPEG 2.5
    null,                  // reserved
    [22050, 24000, 16000], // MPEG 2
    [44100, 48000, 32000], // MPEG 1
  ];

  const MP3_BITRATES_V1_L3 = [
    0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
  ];
  const MP3_BITRATES_V2_L3 = [
    0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
  ];

  const PTS_WRAP = 8589934592; // 2^33 (33-bit 90kHz MPEG timestamp wrap)
  const PTS_HALF = 4294967296; // 2^32

  // =========================================================================
  // BINARY & EXP-GOLOMB HELPERS
  // =========================================================================

  function concatBuffers(buffers) {
    let total = 0;
    for (const b of buffers) {
      total += b.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const b of buffers) {
      const u8 = b instanceof Uint8Array ? b : new Uint8Array(b);
      out.set(u8, offset);
      offset += u8.byteLength;
    }
    return out;
  }

  function u32be(n) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n >>> 0, false);
    return b;
  }

  function u64be(n) {
    const b = new Uint8Array(8);
    const dv = new DataView(b.buffer);
    const hi = Math.floor(n / 0x100000000);
    const lo = n >>> 0;
    dv.setUint32(0, hi >>> 0, false);
    dv.setUint32(4, lo, false);
    return b;
  }

  function ascii4(type) {
    return new Uint8Array([
      type.charCodeAt(0) & 0xff,
      type.charCodeAt(1) & 0xff,
      type.charCodeAt(2) & 0xff,
      type.charCodeAt(3) & 0xff,
    ]);
  }

  function mp4Box(type, ...payloads) {
    let size = 8;
    for (const p of payloads) {
      if (p) size += p.byteLength;
    }
    const out = new Uint8Array(size);
    new DataView(out.buffer).setUint32(0, size >>> 0, false);
    out.set(ascii4(type), 4);
    let offset = 8;
    for (const p of payloads) {
      if (!p || !p.byteLength) continue;
      out.set(p, offset);
      offset += p.byteLength;
    }
    return out;
  }

  function mp4FullBox(type, version, flags, ...payloads) {
    const vf = new Uint8Array(4);
    vf[0] = version & 0xff;
    vf[1] = (flags >> 16) & 0xff;
    vf[2] = (flags >> 8) & 0xff;
    vf[3] = flags & 0xff;
    return mp4Box(type, vf, ...payloads);
  }

  function removeEmulationPrevention(nalu) {
    const out = new Uint8Array(nalu.length);
    let j = 0;
    for (let i = 0; i < nalu.length; i++) {
      if (i >= 2 && nalu[i] === 0x03 && nalu[i - 1] === 0x00 && nalu[i - 2] === 0x00) {
        continue;
      }
      out[j++] = nalu[i];
    }
    return out.subarray(0, j);
  }

  class BitReader {
    constructor(bytes) {
      this.bytes = bytes;
      this.bitOffset = 0;
    }
    readBits(n) {
      let val = 0;
      for (let i = 0; i < n; i++) {
        const byteIdx = this.bitOffset >> 3;
        if (byteIdx >= this.bytes.length) return 0;
        const bitIdx = 7 - (this.bitOffset & 7);
        val = (val << 1) | ((this.bytes[byteIdx] >> bitIdx) & 1);
        this.bitOffset++;
      }
      return val >>> 0;
    }
    readBit() {
      return this.readBits(1);
    }
    readUEG() {
      let zeros = 0;
      while (this.bitOffset < this.bytes.length * 8 && this.readBit() === 0) {
        zeros++;
        if (zeros > 31) return 0;
      }
      if (zeros === 0) return 0;
      return ((1 << zeros) - 1 + this.readBits(zeros)) >>> 0;
    }
    readSEG() {
      const ueg = this.readUEG();
      return (ueg & 1) ? ((ueg + 1) >> 1) : -(ueg >> 1);
    }
    skipScalingList(size) {
      let lastScale = 8;
      let nextScale = 8;
      for (let j = 0; j < size; j++) {
        if (nextScale !== 0) {
          const delta = this.readSEG();
          nextScale = (lastScale + delta + 256) % 256;
        }
        lastScale = nextScale === 0 ? lastScale : nextScale;
      }
    }
  }

  function parseSpsDimensions(spsRaw) {
    try {
      const rbsp = removeEmulationPrevention(spsRaw);
      if (rbsp.length < 4) return { width: 1920, height: 1080 };
      const br = new BitReader(rbsp);
      br.readBits(8); // forbidden_zero_bit + nal_ref_idc + nal_unit_type (7)
      const profileIdc = br.readBits(8);
      br.readBits(8); // constraint flags
      br.readBits(8); // level_idc
      br.readUEG();   // seq_parameter_set_id

      let chromaFormatIdc = 1;
      if (
        profileIdc === 100 || profileIdc === 110 || profileIdc === 122 ||
        profileIdc === 244 || profileIdc === 44 || profileIdc === 83 ||
        profileIdc === 86 || profileIdc === 118 || profileIdc === 128 ||
        profileIdc === 138 || profileIdc === 139 || profileIdc === 134
      ) {
        chromaFormatIdc = br.readUEG();
        if (chromaFormatIdc === 3) br.readBit(); // separate_colour_plane_flag
        br.readUEG(); // bit_depth_luma_minus8
        br.readUEG(); // bit_depth_chroma_minus8
        br.readBit(); // qpprime_y_zero_transform_bypass_flag
        const seqScalingMatrixPresent = br.readBit();
        if (seqScalingMatrixPresent) {
          const limit = chromaFormatIdc !== 3 ? 8 : 12;
          for (let i = 0; i < limit; i++) {
            if (br.readBit()) {
              br.skipScalingList(i < 6 ? 16 : 64);
            }
          }
        }
      }

      br.readUEG(); // log2_max_frame_num_minus4
      const picOrderCntType = br.readUEG();
      if (picOrderCntType === 0) {
        br.readUEG(); // log2_max_pic_order_cnt_lsb_minus4
      } else if (picOrderCntType === 1) {
        br.readBit();
        br.readSEG();
        br.readSEG();
        const numRefFramesInPocCycle = br.readUEG();
        for (let i = 0; i < numRefFramesInPocCycle; i++) br.readSEG();
      }
      br.readUEG(); // max_num_ref_frames
      br.readBit(); // gaps_in_frame_num_value_allowed_flag

      const picWidthInMbsMinus1 = br.readUEG();
      const picHeightInMapUnitsMinus1 = br.readUEG();
      const frameMbsOnlyFlag = br.readBit();
      if (!frameMbsOnlyFlag) br.readBit(); // mb_adaptive_frame_field_flag
      br.readBit(); // direct_8x8_inference_flag

      let cropLeft = 0, cropRight = 0, cropTop = 0, cropBottom = 0;
      if (br.readBit()) {
        cropLeft = br.readUEG();
        cropRight = br.readUEG();
        cropTop = br.readUEG();
        cropBottom = br.readUEG();
      }

      const cropUnitX = chromaFormatIdc === 0 ? 1 : chromaFormatIdc === 3 ? 1 : 2;
      const cropUnitY = (chromaFormatIdc === 1 ? 2 : 1) * (2 - frameMbsOnlyFlag);

      const width = (picWidthInMbsMinus1 + 1) * 16 - (cropLeft + cropRight) * cropUnitX;
      const height = (2 - frameMbsOnlyFlag) * (picHeightInMapUnitsMinus1 + 1) * 16 - (cropTop + cropBottom) * cropUnitY;

      if (width > 0 && width <= 16384 && height > 0 && height <= 16384) {
        return { width, height };
      }
    } catch {}
    return { width: 1920, height: 1080 };
  }

  // =========================================================================
  // MPEG-TS & ADTS DEMUXER
  // =========================================================================

  function parsePtsValue(buf, offset) {
    // 33-bit timestamp encoded in 5 bytes of PES header
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const b2 = buf[offset + 2];
    const b3 = buf[offset + 3];
    const b4 = buf[offset + 4];
    const hi = (b0 & 0x0e) >> 1;
    const mid = ((b1 << 7) | ((b2 & 0xfe) >> 1)) >>> 0;
    const lo = ((b3 << 7) | ((b4 & 0xfe) >> 1)) >>> 0;
    return hi * 0x40000000 + (mid << 15) + lo;
  }

  function createTimestampUnwrapper() {
    let lastUnwrapped = null;
    return function unwrap(raw33) {
      if (raw33 === null || raw33 === undefined) return null;
      if (lastUnwrapped === null) {
        lastUnwrapped = raw33;
        return raw33;
      }
      const prevMod = ((lastUnwrapped % PTS_WRAP) + PTS_WRAP) % PTS_WRAP;
      let delta = raw33 - prevMod;
      if (delta > PTS_HALF) delta -= PTS_WRAP;
      else if (delta < -PTS_HALF) delta += PTS_WRAP;
      lastUnwrapped = lastUnwrapped + delta;
      return lastUnwrapped;
    };
  }

  function splitAnnexBNalus(data) {
    const nalus = [];
    const len = data.length;
    let i = 0;
    let currentStart = -1;

    while (i < len - 2) {
      if (data[i] === 0x00 && data[i + 1] === 0x00) {
        if (data[i + 2] === 0x01) {
          const scStart = (i > 0 && data[i - 1] === 0x00) ? i - 1 : i;
          if (currentStart !== -1 && scStart > currentStart) {
            nalus.push(data.subarray(currentStart, scStart));
          }
          currentStart = i + 3;
          i += 3;
          continue;
        }
        if (i + 3 < len && data[i + 2] === 0x00 && data[i + 3] === 0x01) {
          if (currentStart !== -1 && i > currentStart) {
            nalus.push(data.subarray(currentStart, i));
          }
          currentStart = i + 4;
          i += 4;
          continue;
        }
      }
      i++;
    }
    if (currentStart !== -1 && currentStart < len) {
      nalus.push(data.subarray(currentStart, len));
    }
    return nalus;
  }

  function parseId3AudioPts(bytes) {
    // HLS packed audio segments (.aac / .mp3) carry a leading ID3v2 PRIV frame:
    // "com.apple.streaming.transportStreamTimestamp" + 8-byte big-endian 90kHz PTS
    let offset = 0;
    let pts = null;

    while (
      offset + 10 <= bytes.length &&
      bytes[offset] === 0x49 && // 'I'
      bytes[offset + 1] === 0x44 && // 'D'
      bytes[offset + 2] === 0x33 // '3'
    ) {
      const flags = bytes[offset + 5];
      const tagSize =
        ((bytes[offset + 6] & 0x7f) << 21) |
        ((bytes[offset + 7] & 0x7f) << 14) |
        ((bytes[offset + 8] & 0x7f) << 7) |
        (bytes[offset + 9] & 0x7f);
      const footer = (flags & 0x10) ? 10 : 0;
      const tagEnd = offset + 10 + tagSize + footer;
      if (tagEnd > bytes.length) break;

      if (pts === null) {
        const tagSlice = bytes.subarray(offset + 10, offset + 10 + tagSize);
        const needle = "com.apple.streaming.transportStreamTimestamp\0";
        outer: for (let i = 0; i + needle.length + 8 <= tagSlice.length; i++) {
          for (let k = 0; k < needle.length; k++) {
            if (tagSlice[i + k] !== needle.charCodeAt(k)) continue outer;
          }
          const tsOff = i + needle.length;
          const dv = new DataView(tagSlice.buffer, tagSlice.byteOffset + tsOff, 8);
          const hi = dv.getUint32(0, false) & 0x1;
          const lo = dv.getUint32(4, false);
          pts = hi * 0x100000000 + lo;
          break;
        }
      }
      offset = tagEnd;
    }

    return { bodyOffset: offset, pts };
  }

  function parseAdtsFramesFromBuffer(data, basePts90k, outAudio) {
    let i = 0;
    const len = data.length;
    let frameIndex = 0;

    while (i + 7 <= len) {
      if (data[i] !== 0xff || (data[i + 1] & 0xf6) !== 0xf0) {
        i++;
        continue;
      }
      const protectionAbsent = data[i + 1] & 0x01;
      const headerLen = protectionAbsent ? 7 : 9;
      const profileObjectType = ((data[i + 2] >> 6) & 0x03) + 1;
      const freqIdx = (data[i + 2] >> 2) & 0x0f;
      const sampleRate = AAC_SAMPLE_RATES[freqIdx];
      const channelConfig = ((data[i + 2] & 0x01) << 2) | ((data[i + 3] >> 6) & 0x03);
      const frameLen =
        ((data[i + 3] & 0x03) << 11) |
        (data[i + 4] << 3) |
        ((data[i + 5] >> 5) & 0x07);

      if (!sampleRate || frameLen <= headerLen || i + frameLen > len) {
        if (i + frameLen > len) break;
        i++;
        continue;
      }

      if (!outAudio.config) {
        outAudio.codec = "aac";
        outAudio.sampleRate = sampleRate;
        outAudio.channelCount = channelConfig || 2;
        outAudio.samplesPerFrame = 1024;
        const asc1 = ((profileObjectType & 0x1f) << 3) | ((freqIdx >> 1) & 0x07);
        const asc2 = ((freqIdx & 0x01) << 7) | ((outAudio.channelCount & 0x0f) << 3);
        outAudio.config = new Uint8Array([asc1, asc2]);
      }

      const rawAac = data.slice(i + headerLen, i + frameLen);
      const frameDuration90k = (1024 * 90000) / outAudio.sampleRate;
      const pts = basePts90k !== null ? basePts90k + frameIndex * frameDuration90k : null;

      outAudio.samples.push({
        data: rawAac,
        pts,
      });

      frameIndex++;
      i += frameLen;
    }
  }

  function parseMp3FramesFromBuffer(data, basePts90k, outAudio) {
    let i = 0;
    const len = data.length;
    let frameIndex = 0;

    while (i + 4 <= len) {
      if (data[i] !== 0xff || (data[i + 1] & 0xe0) !== 0xe0) {
        i++;
        continue;
      }
      const versionId = (data[i + 1] >> 3) & 0x03;
      const layer = (data[i + 1] >> 1) & 0x03;
      const bitrateIdx = (data[i + 2] >> 4) & 0x0f;
      const srIdx = (data[i + 2] >> 2) & 0x03;
      const padding = (data[i + 2] >> 1) & 0x01;
      const channelMode = (data[i + 3] >> 6) & 0x03;

      if (versionId === 1 || layer !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || srIdx === 3) {
        i++;
        continue;
      }

      const srTable = MP3_SAMPLE_RATES[versionId];
      if (!srTable) {
        i++;
        continue;
      }
      const sampleRate = srTable[srIdx];
      const isMpeg1 = versionId === 3;
      const bitrateKbps = isMpeg1 ? MP3_BITRATES_V1_L3[bitrateIdx] : MP3_BITRATES_V2_L3[bitrateIdx];
      const samplesPerFrame = isMpeg1 ? 1152 : 576;
      const coef = isMpeg1 ? 144 : 72;
      const frameLen = Math.floor((coef * bitrateKbps * 1000) / sampleRate) + padding;

      if (!bitrateKbps || frameLen < 24 || i + frameLen > len) {
        if (i + frameLen > len) break;
        i++;
        continue;
      }

      if (!outAudio.config) {
        outAudio.codec = "mp3";
        outAudio.sampleRate = sampleRate;
        outAudio.channelCount = channelMode === 3 ? 1 : 2;
        outAudio.samplesPerFrame = samplesPerFrame;
        outAudio.config = new Uint8Array(0);
      }

      const rawMp3 = data.slice(i, i + frameLen);
      const frameDuration90k = (samplesPerFrame * 90000) / outAudio.sampleRate;
      const pts = basePts90k !== null ? basePts90k + frameIndex * frameDuration90k : null;

      outAudio.samples.push({
        data: rawMp3,
        pts,
      });

      frameIndex++;
      i += frameLen;
    }
  }

  function detectTsLayout(bytes) {
    const candidates = [
      { stride: 188, syncOffset: 0 },
      { stride: 192, syncOffset: 4 },
      { stride: 204, syncOffset: 0 },
    ];
    const maxScan = Math.min(bytes.length, 32768);

    for (let start = 0; start < maxScan; start++) {
      for (const cand of candidates) {
        const p0 = start + cand.syncOffset;
        const p1 = p0 + cand.stride;
        const p2 = p1 + cand.stride;
        if (p1 >= bytes.length) continue;
        if (bytes[p0] === 0x47 && bytes[p1] === 0x47 && (p2 >= bytes.length || bytes[p2] === 0x47)) {
          return { start, stride: cand.stride, syncOffset: cand.syncOffset };
        }
      }
    }
    return null;
  }

  /**
   * Demuxes an array of Uint8Array segments (either MPEG-TS or packed ADTS/MP3 audio).
   */
  function demuxSegments(segmentBuffers, options = {}) {
    const expectVideo = options.expectVideo !== false;
    const unwrapPts = createTimestampUnwrapper();

    const video = {
      sps: null,
      pps: null,
      width: 1920,
      height: 1080,
      samples: [],
      unsupportedStreamType: null,
    };

    const audio = {
      codec: null, // "aac" | "mp3"
      config: null,
      sampleRate: 0,
      channelCount: 2,
      samplesPerFrame: 1024,
      samples: [],
      unsupportedStreamType: null,
    };

    let pmtPids = new Set();
    let videoPid = -1;
    let audioPid = -1;
    let audioStreamType = 0;

    const pesChunks = new Map(); // pid -> Uint8Array[]

    function flushPes(pid) {
      const parts = pesChunks.get(pid);
      if (!parts || parts.length === 0) return;
      pesChunks.set(pid, []);

      const pes = parts.length === 1 ? parts[0] : concatBuffers(parts);
      if (pes.length < 9) return;
      if (pes[0] !== 0x00 || pes[1] !== 0x00 || pes[2] !== 0x01) return;

      const flags2 = pes[7];
      const headerDataLen = pes[8];
      const payloadStart = 9 + headerDataLen;
      if (payloadStart >= pes.length) return;

      const ptsDtsFlags = (flags2 >> 6) & 0x03;
      let pts = null;
      let dts = null;

      if (ptsDtsFlags >= 2 && pes.length >= 14) {
        pts = unwrapPts(parsePtsValue(pes, 9));
        dts = pts;
        if (ptsDtsFlags === 3 && pes.length >= 19) {
          const rawDts = parsePtsValue(pes, 14);
          // Compute DTS relative to unwrapped PTS so B-frame negative delta never jumps by 2^33
          let diff = rawDts - (((pts % PTS_WRAP) + PTS_WRAP) % PTS_WRAP);
          if (diff > PTS_HALF) diff -= PTS_WRAP;
          else if (diff < -PTS_HALF) diff += PTS_WRAP;
          dts = pts + diff;
        }
      }

      const payload = pes.subarray(payloadStart);

      if (pid === videoPid) {
        const nalus = splitAnnexBNalus(payload);
        if (!nalus.length) return;

        // Split multi-AU PES payloads on Access Unit Delimiter (type 9) once VCL has been collected
        let currentParts = [];
        let currentByteLen = 0;
        let hasVcl = false;
        let isKeyframe = false;
        let auIndex = 0;

        const commitAccessUnit = () => {
          if (!hasVcl || currentParts.length === 0) {
            currentParts = [];
            currentByteLen = 0;
            hasVcl = false;
            isKeyframe = false;
            return;
          }
          const sampleBuf = new Uint8Array(currentByteLen);
          let off = 0;
          for (const n of currentParts) {
            new DataView(sampleBuf.buffer).setUint32(off, n.byteLength >>> 0, false);
            sampleBuf.set(n, off + 4);
            off += 4 + n.byteLength;
          }

          // Fallback frame step ~3000 ticks (30fps at 90kHz) if multi-AU PES lacks per-AU timestamps
          const fallbackStep = 3000;
          const prevSample = video.samples[video.samples.length - 1];
          const baseDts = dts !== null ? dts : (prevSample ? prevSample.dts + fallbackStep : 0);
          const basePts = pts !== null ? pts : baseDts;

          video.samples.push({
            data: sampleBuf,
            pts: basePts + auIndex * fallbackStep,
            dts: baseDts + auIndex * fallbackStep,
            isKeyframe,
          });

          auIndex++;
          currentParts = [];
          currentByteLen = 0;
          hasVcl = false;
          isKeyframe = false;
        };

        for (const rawNalu of nalus) {
          if (rawNalu.length === 0) continue;
          const nalType = rawNalu[0] & 0x1f;

          if (nalType === 9) {
            if (hasVcl) commitAccessUnit();
            continue;
          }
          if (nalType === 7) {
            if (!video.sps) {
              video.sps = rawNalu.slice();
              const dims = parseSpsDimensions(video.sps);
              video.width = dims.width;
              video.height = dims.height;
            }
            continue;
          }
          if (nalType === 8) {
            if (!video.pps) video.pps = rawNalu.slice();
            continue;
          }

          if (nalType >= 1 && nalType <= 5) {
            hasVcl = true;
            if (nalType === 5) isKeyframe = true;
          }

          if (nalType >= 1 && nalType <= 6) {
            const copy = rawNalu.slice();
            currentParts.push(copy);
            currentByteLen += 4 + copy.byteLength;
          }
        }
        commitAccessUnit();
      } else if (pid === audioPid) {
        if (audioStreamType === 0x0f) {
          parseAdtsFramesFromBuffer(payload, pts, audio);
        } else if (audioStreamType === 0x03 || audioStreamType === 0x04) {
          parseMp3FramesFromBuffer(payload, pts, audio);
        }
      }
    }

    let carry = new Uint8Array(0);
    let audioCarry = new Uint8Array(0);
    let detectedPackedAudio = false;

    for (const rawSeg of segmentBuffers) {
      const seg = rawSeg instanceof Uint8Array ? rawSeg : new Uint8Array(rawSeg);
      if (!seg.byteLength) continue;

      // Check for packed audio segment (ID3v2 + ADTS .aac or .mp3) when used for separate audio playlist
      const layout = detectTsLayout(seg);
      if (!layout && (!expectVideo || detectedPackedAudio || (seg[0] === 0x49 && seg[1] === 0x44 && seg[2] === 0x33) || seg[0] === 0xff)) {
        detectedPackedAudio = true;
        const { bodyOffset, pts: rawId3Pts } = parseId3AudioPts(seg);
        const unwrapped = rawId3Pts !== null ? unwrapPts(rawId3Pts) : null;
        const body = seg.subarray(bodyOffset);
        const combined = audioCarry.length ? concatBuffers([audioCarry, body]) : body;
        // Detect ADTS vs MP3
        if (combined.length >= 2 && combined[0] === 0xff && (combined[1] & 0xf6) === 0xf0) {
          parseAdtsFramesFromBuffer(combined, unwrapped, audio);
        } else {
          parseMp3FramesFromBuffer(combined, unwrapped, audio);
        }
        audioCarry = new Uint8Array(0);
        continue;
      }

      const buf = carry.byteLength > 0 ? concatBuffers([carry, seg]) : seg;
      const bufLayout = detectTsLayout(buf);
      if (!bufLayout) {
        carry = new Uint8Array(0);
        continue;
      }

      const { stride, syncOffset } = bufLayout;
      let pos = bufLayout.start;

      while (pos + stride <= buf.length) {
        const pktOff = pos + syncOffset;
        if (buf[pktOff] !== 0x47) {
          // Resync to next 0x47
          pos++;
          continue;
        }

        const pkt = buf.subarray(pktOff, pktOff + 188);
        pos += stride;

        const tei = pkt[1] & 0x80;
        if (tei) continue;

        const pusi = (pkt[1] & 0x40) !== 0;
        const pid = ((pkt[1] & 0x1f) << 8) | pkt[2];
        const scrambling = (pkt[3] >> 6) & 0x03;
        if (scrambling !== 0) {
          // Transport-level DVB-CSA / SAMPLE-AES encryption
          video.unsupportedStreamType = -1;
          continue;
        }

        const adaptCtrl = (pkt[3] >> 4) & 0x03;
        if ((adaptCtrl & 0x01) === 0) continue; // No payload

        let offset = 4;
        if (adaptCtrl === 2) continue;
        if (adaptCtrl === 3) {
          const adaptLen = pkt[4];
          offset = 5 + adaptLen;
          if (offset >= 188) continue;
        }

        const payload = pkt.subarray(offset, 188);

        // PAT (PID 0)
        if (pid === 0x0000) {
          let secOff = pusi ? 1 + payload[0] : 0;
          if (secOff + 8 <= payload.length && payload[secOff] === 0x00) {
            const sectionLen = ((payload[secOff + 1] & 0x0f) << 8) | payload[secOff + 2];
            const end = Math.min(payload.length, secOff + 3 + sectionLen - 4);
            for (let p = secOff + 8; p + 4 <= end; p += 4) {
              const progNum = (payload[p] << 8) | payload[p + 1];
              const progPid = ((payload[p + 2] & 0x1f) << 8) | payload[p + 3];
              if (progNum !== 0) pmtPids.add(progPid);
            }
          }
          continue;
        }

        // PMT
        if (pmtPids.has(pid)) {
          let secOff = pusi ? 1 + payload[0] : 0;
          if (secOff + 12 <= payload.length && payload[secOff] === 0x02) {
            const sectionLen = ((payload[secOff + 1] & 0x0f) << 8) | payload[secOff + 2];
            const progInfoLen = ((payload[secOff + 10] & 0x0f) << 8) | payload[secOff + 11];
            const end = Math.min(payload.length, secOff + 3 + sectionLen - 4);
            let p = secOff + 12 + progInfoLen;
            let nextVideoPid = -1;
            let nextAudioPid = -1;
            let nextAudioType = -1;

            while (p + 5 <= end) {
              const streamType = payload[p];
              const elemPid = ((payload[p + 1] & 0x1f) << 8) | payload[p + 2];
              const esInfoLen = ((payload[p + 3] & 0x0f) << 8) | payload[p + 4];
              p += 5 + esInfoLen;

              if (streamType === 0x1b) {
                if (nextVideoPid === -1) nextVideoPid = elemPid;
              } else if (streamType === 0x24 || streamType === 0x02 || streamType === 0xdb) {
                if (nextVideoPid === -1) video.unsupportedStreamType = streamType;
              } else if (streamType === 0x0f || streamType === 0x03 || streamType === 0x04) {
                if (nextAudioPid === -1) {
                  nextAudioPid = elemPid;
                  nextAudioType = streamType;
                }
              } else if (streamType === 0x81 || streamType === 0x87 || streamType === 0x06 || streamType === 0xcf) {
                if (nextAudioPid === -1) audio.unsupportedStreamType = streamType;
              }
            }

            if (nextVideoPid !== -1 && nextVideoPid !== videoPid) {
              if (videoPid !== -1) flushPes(videoPid);
              videoPid = nextVideoPid;
            }
            if (nextAudioPid !== -1 && nextAudioPid !== audioPid) {
              if (audioPid !== -1) flushPes(audioPid);
              audioPid = nextAudioPid;
              audioStreamType = nextAudioType;
            }
          }
          continue;
        }

        // Elementary Streams (Video & Audio PES)
        if (pid === videoPid || pid === audioPid) {
          if (pusi) {
            flushPes(pid);
            pesChunks.set(pid, [payload.slice()]);
          } else {
            let list = pesChunks.get(pid);
            if (!list) {
              list = [];
              pesChunks.set(pid, list);
            }
            if (list.length > 0) {
              list.push(payload.slice());
            }
          }
        }
      }

      carry = pos < buf.length ? buf.slice(pos) : new Uint8Array(0);
    }

    if (videoPid !== -1) flushPes(videoPid);
    if (audioPid !== -1) flushPes(audioPid);

    return { video, audio };
  }

  // =========================================================================
  // ISO BMFF / MP4 CONTAINER BUILDER (H.264 + AAC/MP3)
  // =========================================================================

  function compressRunLength(values) {
    const runs = [];
    for (const v of values) {
      const last = runs[runs.length - 1];
      if (last && last.value === v) {
        last.count++;
      } else {
        runs.push({ count: 1, value: v });
      }
    }
    return runs;
  }

  function buildSttsBox(durations) {
    const runs = compressRunLength(durations);
    const body = new Uint8Array(4 + runs.length * 8);
    const dv = new DataView(body.buffer);
    dv.setUint32(0, runs.length >>> 0, false);
    for (let i = 0; i < runs.length; i++) {
      dv.setUint32(4 + i * 8, runs[i].count >>> 0, false);
      dv.setUint32(8 + i * 8, Math.max(1, Math.round(runs[i].value)) >>> 0, false);
    }
    return mp4FullBox("stts", 0, 0, body);
  }

  function buildCttsBox(offsets) {
    let hasNonZero = false;
    let hasNegative = false;
    for (const off of offsets) {
      if (off !== 0) hasNonZero = true;
      if (off < 0) hasNegative = true;
    }
    if (!hasNonZero) return null;

    const runs = compressRunLength(offsets);
    const version = hasNegative ? 1 : 0;
    const body = new Uint8Array(4 + runs.length * 8);
    const dv = new DataView(body.buffer);
    dv.setUint32(0, runs.length >>> 0, false);
    for (let i = 0; i < runs.length; i++) {
      dv.setUint32(4 + i * 8, runs[i].count >>> 0, false);
      if (version === 1) {
        dv.setInt32(8 + i * 8, Math.round(runs[i].value) | 0, false);
      } else {
        dv.setUint32(8 + i * 8, Math.round(runs[i].value) >>> 0, false);
      }
    }
    return mp4FullBox("ctts", version, 0, body);
  }

  function buildStssBox(keyframeIndices) {
    const body = new Uint8Array(4 + keyframeIndices.length * 4);
    const dv = new DataView(body.buffer);
    dv.setUint32(0, keyframeIndices.length >>> 0, false);
    for (let i = 0; i < keyframeIndices.length; i++) {
      dv.setUint32(4 + i * 4, keyframeIndices[i] >>> 0, false);
    }
    return mp4FullBox("stss", 0, 0, body);
  }

  function buildStscBox() {
    // 1 sample per chunk (simple, universal player support)
    const body = new Uint8Array(16);
    const dv = new DataView(body.buffer);
    dv.setUint32(0, 1, false); // entry_count
    dv.setUint32(4, 1, false); // first_chunk
    dv.setUint32(8, 1, false); // samples_per_chunk
    dv.setUint32(12, 1, false); // sample_description_index
    return mp4FullBox("stsc", 0, 0, body);
  }

  function buildStszBox(sizes) {
    const body = new Uint8Array(8 + sizes.length * 4);
    const dv = new DataView(body.buffer);
    dv.setUint32(0, 0, false); // sample_size = 0 (variable)
    dv.setUint32(4, sizes.length >>> 0, false);
    for (let i = 0; i < sizes.length; i++) {
      dv.setUint32(8 + i * 4, sizes[i] >>> 0, false);
    }
    return mp4FullBox("stsz", 0, 0, body);
  }

  function buildChunkOffsetBox(offsets, use64Bit) {
    if (use64Bit) {
      const body = new Uint8Array(4 + offsets.length * 8);
      const dv = new DataView(body.buffer);
      dv.setUint32(0, offsets.length >>> 0, false);
      for (let i = 0; i < offsets.length; i++) {
        const hi = Math.floor(offsets[i] / 0x100000000);
        const lo = offsets[i] >>> 0;
        dv.setUint32(4 + i * 8, hi >>> 0, false);
        dv.setUint32(8 + i * 8, lo, false);
      }
      return mp4FullBox("co64", 0, 0, body);
    }

    const body = new Uint8Array(4 + offsets.length * 4);
    const dv = new DataView(body.buffer);
    dv.setUint32(0, offsets.length >>> 0, false);
    for (let i = 0; i < offsets.length; i++) {
      dv.setUint32(4 + i * 4, offsets[i] >>> 0, false);
    }
    return mp4FullBox("stco", 0, 0, body);
  }

  function buildAvc1Stsd(sps, pps, width, height) {
    const avcCBody = new Uint8Array(11 + sps.length + pps.length);
    const dvC = new DataView(avcCBody.buffer);
    avcCBody[0] = 1; // configurationVersion
    avcCBody[1] = sps[1] || 0x64; // AVCProfileIndication
    avcCBody[2] = sps[2] || 0x00; // profile_compatibility
    avcCBody[3] = sps[3] || 0x1f; // AVCLevelIndication
    avcCBody[4] = 0xff; // 4-byte NALU lengthSizeMinusOne = 3
    avcCBody[5] = 0xe1; // 1 SPS
    dvC.setUint16(6, sps.length, false);
    avcCBody.set(sps, 8);
    const ppsOff = 8 + sps.length;
    avcCBody[ppsOff] = 1; // 1 PPS
    dvC.setUint16(ppsOff + 1, pps.length, false);
    avcCBody.set(pps, ppsOff + 3);
    const avcC = mp4Box("avcC", avcCBody);

    const avc1Header = new Uint8Array(78);
    const dvA = new DataView(avc1Header.buffer);
    dvA.setUint16(6, 1, false); // data_reference_index = 1
    dvA.setUint16(24, width & 0xffff, false);
    dvA.setUint16(26, height & 0xffff, false);
    dvA.setUint32(28, 0x00480000, false); // 72 dpi horiz
    dvA.setUint32(32, 0x00480000, false); // 72 dpi vert
    dvA.setUint16(40, 1, false); // frame_count = 1
    dvA.setUint16(74, 0x0018, false); // depth = 24
    dvA.setInt16(76, -1, false); // pre_defined = -1
    const avc1 = mp4Box("avc1", avc1Header, avcC);

    const stsdHeader = u32be(1); // entry_count = 1
    return mp4FullBox("stsd", 0, 0, stsdHeader, avc1);
  }

  function buildMp4aStsd(audio) {
    let esdsPayload;
    if (audio.codec === "mp3") {
      // ObjectTypeIndication 0x6B = ISO/IEC 11172-3 (MPEG-1 Audio / MP3)
      esdsPayload = new Uint8Array([
        0x03, 0x19, 0x00, 0x02, 0x00,
        0x04, 0x11, 0x6b, 0x15, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x06, 0x01, 0x02,
      ]);
    } else {
      const asc = audio.config || new Uint8Array([0x12, 0x10]);
      esdsPayload = new Uint8Array([
        0x03, 23 + asc.length, 0x00, 0x02, 0x00,
        0x04, 15 + asc.length, 0x40, 0x15, 0x00, 0x00, 0x00, 0x00, 0x01, 0xf4, 0x00, 0x00, 0x01, 0xf4, 0x00,
        0x05, asc.length, ...asc,
        0x06, 0x01, 0x02,
      ]);
    }
    const esds = mp4FullBox("esds", 0, 0, esdsPayload);

    const mp4aHeader = new Uint8Array(28);
    const dv = new DataView(mp4aHeader.buffer);
    dv.setUint16(6, 1, false); // data_reference_index = 1
    dv.setUint16(16, audio.channelCount || 2, false);
    dv.setUint16(18, 16, false); // sampleSize = 16
    dv.setUint32(24, ((audio.sampleRate || 48000) << 16) >>> 0, false);

    const mp4a = mp4Box("mp4a", mp4aHeader, esds);
    return mp4FullBox("stsd", 0, 0, u32be(1), mp4a);
  }

  function buildMvhd(timescale, durationTicks, nextTrackId) {
    const body = new Uint8Array(96);
    const dv = new DataView(body.buffer);
    dv.setUint32(8, timescale >>> 0, false);
    dv.setUint32(12, Math.min(0xffffffff, Math.round(durationTicks)) >>> 0, false);
    dv.setUint32(16, 0x00010000, false); // rate = 1.0
    dv.setUint16(20, 0x0100, false); // volume = 1.0
    // Unity matrix
    dv.setUint32(32, 0x00010000, false);
    dv.setUint32(48, 0x00010000, false);
    dv.setUint32(64, 0x40000000, false);
    dv.setUint32(92, nextTrackId >>> 0, false);
    return mp4FullBox("mvhd", 0, 0, body);
  }

  function buildTrak(params) {
    const {
      trackId,
      isVideo,
      width,
      height,
      movieDuration90k,
      mediaTimescale,
      mediaDuration,
      mediaOffset90k,
      stsd,
      durations,
      cttsOffsets,
      keyframes,
      sizes,
      chunkOffsets,
      use64Bit,
    } = params;

    // tkhd (flags = 3: track_enabled | track_in_movie)
    const tkhdBody = new Uint8Array(80);
    const dvT = new DataView(tkhdBody.buffer);
    dvT.setUint32(8, trackId >>> 0, false);
    dvT.setUint32(16, Math.min(0xffffffff, Math.round(movieDuration90k)) >>> 0, false);
    dvT.setUint16(32, isVideo ? 0 : 0x0100, false); // volume
    dvT.setUint32(36, 0x00010000, false);
    dvT.setUint32(52, 0x00010000, false);
    dvT.setUint32(68, 0x40000000, false);
    if (isVideo) {
      dvT.setUint32(72, ((width & 0xffff) << 16) >>> 0, false);
      dvT.setUint32(76, ((height & 0xffff) << 16) >>> 0, false);
    }
    const tkhd = mp4FullBox("tkhd", 0, 3, tkhdBody);

    // Optional elst when audio starts slightly after video (A/V sync alignment)
    let edts = null;
    if (mediaOffset90k > 90) {
      const elstBody = new Uint8Array(28);
      const dvE = new DataView(elstBody.buffer);
      dvE.setUint32(0, 2, false); // 2 entries: empty delay + media play
      dvE.setUint32(4, Math.round(mediaOffset90k) >>> 0, false);
      dvE.setInt32(8, -1, false); // empty edit
      dvE.setUint16(12, 1, false);
      dvE.setUint32(16, Math.min(0xffffffff, Math.round(movieDuration90k - mediaOffset90k)) >>> 0, false);
      dvE.setInt32(20, 0, false); // media_time = 0
      dvE.setUint16(24, 1, false);
      edts = mp4Box("edts", mp4FullBox("elst", 0, 0, elstBody));
    }

    // mdhd
    const mdhdBody = new Uint8Array(20);
    const dvM = new DataView(mdhdBody.buffer);
    dvM.setUint32(8, mediaTimescale >>> 0, false);
    dvM.setUint32(12, Math.min(0xffffffff, Math.round(mediaDuration)) >>> 0, false);
    dvM.setUint16(16, 0x55c4, false); // "und" language
    const mdhd = mp4FullBox("mdhd", 0, 0, mdhdBody);

    // hdlr
    const handlerName = isVideo ? "VideoHandler\0" : "SoundHandler\0";
    const hdlrBody = new Uint8Array(20 + handlerName.length);
    hdlrBody.set(ascii4(isVideo ? "vide" : "soun"), 4);
    for (let i = 0; i < handlerName.length; i++) hdlrBody[20 + i] = handlerName.charCodeAt(i);
    const hdlr = mp4FullBox("hdlr", 0, 0, hdlrBody);

    // vmhd / smhd + dinf
    const mhd = isVideo
      ? mp4FullBox("vmhd", 0, 1, new Uint8Array(8))
      : mp4FullBox("smhd", 0, 0, new Uint8Array(4));
    const urlBox = mp4FullBox("url ", 0, 1, new Uint8Array(0));
    const dref = mp4FullBox("dref", 0, 0, u32be(1), urlBox);
    const dinf = mp4Box("dinf", dref);

    // stbl
    const stts = buildSttsBox(durations);
    const ctts = cttsOffsets ? buildCttsBox(cttsOffsets) : null;
    const stss = keyframes ? buildStssBox(keyframes) : null;
    const stsc = buildStscBox();
    const stsz = buildStszBox(sizes);
    const coBox = buildChunkOffsetBox(chunkOffsets, use64Bit);

    const stbl = mp4Box("stbl", stsd, stts, ctts, stss, stsc, stsz, coBox);
    const minf = mp4Box("minf", mhd, dinf, stbl);
    const mdia = mp4Box("mdia", mdhd, hdlr, minf);

    return mp4Box("trak", tkhd, edts, mdia);
  }

  /**
   * Remuxes MPEG-TS video segments (plus optional separate audio TS/ADTS segments) into MP4 Blob parts.
   */
  function remuxTsToMp4(videoSegments, separateAudioSegments = null) {
    try {
      const mainDemux = demuxSegments(videoSegments, { expectVideo: true });
      const { video } = mainDemux;
      let { audio } = mainDemux;

      if (video.unsupportedStreamType !== null) {
        return { ok: false, reason: `Unsupported video stream type (${video.unsupportedStreamType})` };
      }

      if (separateAudioSegments && separateAudioSegments.length > 0) {
        const extDemux = demuxSegments(separateAudioSegments, { expectVideo: false });
        if (extDemux.audio.samples.length > 0 && extDemux.audio.config !== null) {
          audio = extDemux.audio;
        } else if (extDemux.audio.unsupportedStreamType !== null) {
          return { ok: false, reason: "Separate audio uses non-MP4 codec" };
        }
      } else if (audio.unsupportedStreamType !== null && audio.samples.length === 0) {
        // Don't drop an AC-3/EC-3 audio track silently — fall back to .ts so audio is preserved!
        return { ok: false, reason: `Unsupported audio stream type (${audio.unsupportedStreamType})` };
      }

      if (!video.sps || !video.pps || video.samples.length === 0) {
        return { ok: false, reason: "No H.264 video samples or SPS/PPS found" };
      }

      // Compute video durations & CTTS offsets in 90,000 Hz timescale
      const vSamples = video.samples;
      const vDurations = new Array(vSamples.length);
      const vCtts = new Array(vSamples.length);
      const vSizes = new Array(vSamples.length);
      const vKeyframes = [];

      let lastValidDelta = 3000;
      let totalVideoDuration90k = 0;

      for (let i = 0; i < vSamples.length; i++) {
        const s = vSamples[i];
        vSizes[i] = s.data.byteLength;
        if (s.isKeyframe) vKeyframes.push(i + 1);

        let dur = lastValidDelta;
        if (i + 1 < vSamples.length) {
          const rawDelta = vSamples[i + 1].dts - s.dts;
          if (rawDelta > 0 && rawDelta < 900000) {
            dur = Math.round(rawDelta);
            lastValidDelta = dur;
          }
        }
        vDurations[i] = dur;
        totalVideoDuration90k += dur;
        vCtts[i] = Math.round(s.pts - s.dts);
      }

      const hasAudio = audio.samples.length > 0 && (audio.codec === "aac" || audio.codec === "mp3");
      const aSamples = hasAudio ? audio.samples : [];
      const aSizes = new Array(aSamples.length);
      const aDurations = new Array(aSamples.length);
      const spf = audio.samplesPerFrame || 1024;
      for (let i = 0; i < aSamples.length; i++) {
        aSizes[i] = aSamples[i].data.byteLength;
        aDurations[i] = spf;
      }

      const videoStartPts = vSamples[0].pts;
      const audioStartPts = hasAudio && aSamples[0].pts !== null ? aSamples[0].pts : videoStartPts;
      let audioOffset90k = Math.max(0, audioStartPts - videoStartPts);

      // Trim leading audio frames if audio started substantially before video
      let firstAudioIdx = 0;
      if (hasAudio && audioStartPts < videoStartPts - 4500) {
        while (
          firstAudioIdx + 1 < aSamples.length &&
          aSamples[firstAudioIdx].pts !== null &&
          aSamples[firstAudioIdx].pts < videoStartPts - 2000
        ) {
          firstAudioIdx++;
        }
        audioOffset90k = 0;
      }

      const activeAudioSamples = firstAudioIdx > 0 ? aSamples.slice(firstAudioIdx) : aSamples;
      const activeAudioSizes = firstAudioIdx > 0 ? aSizes.slice(firstAudioIdx) : aSizes;
      const activeAudioDurations = firstAudioIdx > 0 ? aDurations.slice(firstAudioIdx) : aDurations;
      const totalAudioSamplesCount = activeAudioSamples.length * spf;
      const totalAudioDuration90k = hasAudio
        ? audioOffset90k + (totalAudioSamplesCount * 90000) / (audio.sampleRate || 48000)
        : 0;

      const movieDuration90k = Math.max(totalVideoDuration90k, totalAudioDuration90k);

      // Compute mdat payload size first so we know exact header size & 32-bit vs 64-bit offsets
      let mdatPayloadBytes = 0;
      for (const sz of vSizes) mdatPayloadBytes += sz;
      for (const sz of activeAudioSizes) mdatPayloadBytes += sz;

      const use64Bit = mdatPayloadBytes + 16 * 1024 * 1024 > 0xffffffff;
      const mdatHeaderLen = use64Bit ? 16 : 8;

      const ftyp = mp4Box(
        "ftyp",
        ascii4("isom"),
        u32be(0x200),
        ascii4("isom"),
        ascii4("iso2"),
        ascii4("avc1"),
        ascii4("mp41")
      );

      // Two-pass moov build: Pass 1 measures exact moov byteLength, Pass 2 writes real file offsets!
      const buildMoovAtBase = (mdatDataStart) => {
        const vOffsets = new Array(vSamples.length);
        let cursor = mdatDataStart;
        for (let i = 0; i < vSamples.length; i++) {
          vOffsets[i] = cursor;
          cursor += vSizes[i];
        }

        const vStsd = buildAvc1Stsd(video.sps, video.pps, video.width, video.height);
        const videoTrak = buildTrak({
          trackId: 1,
          isVideo: true,
          width: video.width,
          height: video.height,
          movieDuration90k,
          mediaTimescale: 90000,
          mediaDuration: totalVideoDuration90k,
          mediaOffset90k: 0,
          stsd: vStsd,
          durations: vDurations,
          cttsOffsets: vCtts,
          keyframes: vKeyframes.length > 0 ? vKeyframes : null,
          sizes: vSizes,
          chunkOffsets: vOffsets,
          use64Bit,
        });

        let audioTrak = null;
        if (hasAudio && activeAudioSamples.length > 0) {
          const aOffsets = new Array(activeAudioSamples.length);
          for (let i = 0; i < activeAudioSamples.length; i++) {
            aOffsets[i] = cursor;
            cursor += activeAudioSizes[i];
          }
          const aStsd = buildMp4aStsd(audio);
          audioTrak = buildTrak({
            trackId: 2,
            isVideo: false,
            width: 0,
            height: 0,
            movieDuration90k,
            mediaTimescale: audio.sampleRate || 48000,
            mediaDuration: totalAudioSamplesCount,
            mediaOffset90k: audioOffset90k,
            stsd: aStsd,
            durations: activeAudioDurations,
            cttsOffsets: null,
            keyframes: null,
            sizes: activeAudioSizes,
            chunkOffsets: aOffsets,
            use64Bit,
          });
        }

        const mvhd = buildMvhd(90000, movieDuration90k, audioTrak ? 3 : 2);
        return mp4Box("moov", mvhd, videoTrak, audioTrak);
      };

      const dummyMoov = buildMoovAtBase(0);
      const realMdatDataStart = ftyp.byteLength + dummyMoov.byteLength + mdatHeaderLen;
      const finalMoov = buildMoovAtBase(realMdatDataStart);

      let mdatHeader;
      if (use64Bit) {
        mdatHeader = new Uint8Array(16);
        new DataView(mdatHeader.buffer).setUint32(0, 1, false);
        mdatHeader.set(ascii4("mdat"), 4);
        mdatHeader.set(u64be(16 + mdatPayloadBytes), 8);
      } else {
        mdatHeader = new Uint8Array(8);
        new DataView(mdatHeader.buffer).setUint32(0, (8 + mdatPayloadBytes) >>> 0, false);
        mdatHeader.set(ascii4("mdat"), 4);
      }

      // Return array of Uint8Arrays for zero-copy Blob construction
      const blobParts = [ftyp, finalMoov, mdatHeader];
      for (let i = 0; i < vSamples.length; i++) blobParts.push(vSamples[i].data);
      for (let i = 0; i < activeAudioSamples.length; i++) blobParts.push(activeAudioSamples[i].data);

      return {
        ok: true,
        ext: "mp4",
        mime: "video/mp4",
        parts: blobParts,
        hasAudio: Boolean(hasAudio && activeAudioSamples.length > 0),
        width: video.width,
        height: video.height,
      };
    } catch (err) {
      return {
        ok: false,
        reason: err?.message || "TS remux failed",
      };
    }
  }

  // =========================================================================
  // SEPARATE-TRACK fMP4 VIDEO + fMP4 AUDIO COMBINER
  // =========================================================================

  function listMp4Boxes(bytes, start = 0, end = bytes.byteLength) {
    const boxes = [];
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = start;

    while (pos + 8 <= end) {
      let size = dv.getUint32(pos, false);
      let headerLen = 8;
      if (size === 1) {
        if (pos + 16 > end) break;
        const hi = dv.getUint32(pos + 8, false);
        const lo = dv.getUint32(pos + 12, false);
        size = hi * 0x100000000 + lo;
        headerLen = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < headerLen || pos + size > end) break;

      const type = String.fromCharCode(
        bytes[pos + 4],
        bytes[pos + 5],
        bytes[pos + 6],
        bytes[pos + 7]
      );

      boxes.push({
        type,
        start: pos,
        end: pos + size,
        bodyStart: pos + headerLen,
        size,
      });
      pos += size;
    }
    return boxes;
  }

  function readTrackIdFromTkhd(bytes, trakBox) {
    const children = listMp4Boxes(bytes, trakBox.bodyStart, trakBox.end);
    const tkhd = children.find((b) => b.type === "tkhd");
    if (!tkhd) return null;
    const version = bytes[tkhd.bodyStart];
    const idOffset = tkhd.bodyStart + (version === 1 ? 20 : 12);
    if (idOffset + 4 > tkhd.end) return null;
    return new DataView(bytes.buffer, bytes.byteOffset + idOffset, 4).getUint32(0, false);
  }

  function patchTrackIdInInitBoxes(trakBytes, trexBytes, newTrackId) {
    const trakCopy = trakBytes.slice();
    const trakInner = listMp4Boxes(trakCopy, 8, trakCopy.byteLength);
    const tkhd = trakInner.find((b) => b.type === "tkhd");
    if (!tkhd) return null;
    const version = trakCopy[tkhd.bodyStart];
    const idOffset = tkhd.bodyStart + (version === 1 ? 20 : 12);
    new DataView(trakCopy.buffer).setUint32(idOffset, newTrackId >>> 0, false);

    let trexCopy = null;
    if (trexBytes) {
      trexCopy = trexBytes.slice();
      // FullBox header (12 bytes) + track_ID (4 bytes at offset 12)
      if (trexCopy.byteLength >= 16) {
        new DataView(trexCopy.buffer).setUint32(12, newTrackId >>> 0, false);
      }
    }
    return { trakCopy, trexCopy };
  }

  function patchFragmentSegment(segBuffer, newTrackId, nextSeqGetter) {
    const seg = (segBuffer instanceof Uint8Array ? segBuffer : new Uint8Array(segBuffer)).slice();
    const dv = new DataView(seg.buffer, seg.byteOffset, seg.byteLength);
    const topBoxes = listMp4Boxes(seg, 0, seg.byteLength);

    for (const box of topBoxes) {
      if (box.type !== "moof") continue;
      const moofChildren = listMp4Boxes(seg, box.bodyStart, box.end);
      for (const child of moofChildren) {
        if (child.type === "mfhd" && child.bodyStart + 8 <= child.end) {
          dv.setUint32(child.bodyStart + 4, nextSeqGetter() >>> 0, false);
        } else if (child.type === "traf" && newTrackId !== null) {
          const trafChildren = listMp4Boxes(seg, child.bodyStart, child.end);
          for (const tc of trafChildren) {
            if (tc.type === "tfhd" && tc.bodyStart + 8 <= tc.end) {
              dv.setUint32(tc.bodyStart + 4, newTrackId >>> 0, false);
            }
          }
        }
      }
    }
    return seg;
  }

  function splitCombinedFmp4(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const boxes = listMp4Boxes(u8);
    const firstFragIdx = boxes.findIndex((b) => b.type === "styp" || b.type === "moof");
    if (firstFragIdx <= 0) return null;
    const initBuf = u8.subarray(0, boxes[firstFragIdx].start);
    const segBufs = [];
    for (let i = firstFragIdx; i < boxes.length; i++) {
      if (boxes[i].type === "moof") {
        let end = boxes[i].end;
        if (i + 1 < boxes.length && boxes[i + 1].type === "mdat") {
          end = boxes[i + 1].end;
          i++;
        }
        segBufs.push(u8.subarray(boxes[i === 0 ? 0 : (boxes[i].type === "mdat" ? i - 1 : i)].start, end));
      }
    }
    return segBufs.length > 0 ? { initBuf, segBufs } : null;
  }

  /**
   * Combines separate fMP4 video (init + .m4s[]) and fMP4 audio (init + .m4s[]) into one .mp4.
   * Also accepts combined single-buffer fMP4 files when `videoSegBufs` / `audioSegBufs` are empty.
   */
  function muxFmp4Tracks(videoInitBuf, videoSegBufs, audioInitBuf, audioSegBufs) {
    try {
      let vInitSrc = videoInitBuf;
      let vSegs = Array.isArray(videoSegBufs) ? videoSegBufs : [];
      let aInitSrc = audioInitBuf;
      let aSegs = Array.isArray(audioSegBufs) ? audioSegBufs : [];

      if (vInitSrc && vSegs.length === 0) {
        const split = splitCombinedFmp4(vInitSrc);
        if (split) {
          vInitSrc = split.initBuf;
          vSegs = split.segBufs;
        }
      }
      if (aInitSrc && aSegs.length === 0) {
        const split = splitCombinedFmp4(aInitSrc);
        if (split) {
          aInitSrc = split.initBuf;
          aSegs = split.segBufs;
        }
      }

      if (!vInitSrc || !aInitSrc || !vSegs.length || !aSegs.length) {
        return { ok: false, reason: "Missing fMP4 init or media segments" };
      }

      const vInit = vInitSrc instanceof Uint8Array ? vInitSrc : new Uint8Array(vInitSrc);
      const aInit = aInitSrc instanceof Uint8Array ? aInitSrc : new Uint8Array(aInitSrc);

      const vTop = listMp4Boxes(vInit);
      const aTop = listMp4Boxes(aInit);

      const vFtyp = vTop.find((b) => b.type === "ftyp");
      const vMoov = vTop.find((b) => b.type === "moov");
      const aMoov = aTop.find((b) => b.type === "moov");
      if (!vFtyp || !vMoov || !aMoov) {
        return { ok: false, reason: "Invalid fMP4 init segment boxes" };
      }

      const vMoovChildren = listMp4Boxes(vInit, vMoov.bodyStart, vMoov.end);
      const aMoovChildren = listMp4Boxes(aInit, aMoov.bodyStart, aMoov.end);

      const vTrak = vMoovChildren.find((b) => b.type === "trak");
      const aTrak = aMoovChildren.find((b) => b.type === "trak");
      if (!vTrak || !aTrak) {
        return { ok: false, reason: "Missing trak in fMP4 init" };
      }

      const videoTrackId = readTrackIdFromTkhd(vInit, vTrak) || 1;
      const origAudioTrackId = readTrackIdFromTkhd(aInit, aTrak) || 1;
      const newAudioTrackId = origAudioTrackId === videoTrackId ? videoTrackId + 1 : origAudioTrackId;

      const aMvex = aMoovChildren.find((b) => b.type === "mvex");
      const aTrexBox = aMvex
        ? listMp4Boxes(aInit, aMvex.bodyStart, aMvex.end).find((b) => b.type === "trex")
        : null;

      const patchedAudio = patchTrackIdInInitBoxes(
        aInit.subarray(aTrak.start, aTrak.end),
        aTrexBox ? aInit.subarray(aTrexBox.start, aTrexBox.end) : null,
        newAudioTrackId
      );
      if (!patchedAudio) {
        return { ok: false, reason: "Failed to remap audio track ID" };
      }

      // Rebuild merged moov preserving all video moov children + inserting audio trak & trex
      const mergedMoovChildren = [];
      let insertedAudioTrak = false;
      let mergedMvex = false;

      for (const child of vMoovChildren) {
        if (child.type === "mvhd") {
          const mvhdCopy = vInit.slice(child.start, child.end);
          const version = mvhdCopy[8];
          const nextIdOff = 8 + (version === 1 ? 108 : 96);
          if (nextIdOff + 4 <= mvhdCopy.byteLength) {
            new DataView(mvhdCopy.buffer).setUint32(
              nextIdOff,
              (Math.max(videoTrackId, newAudioTrackId) + 1) >>> 0,
              false
            );
          }
          mergedMoovChildren.push(mvhdCopy);
        } else if (child.type === "trak") {
          mergedMoovChildren.push(vInit.subarray(child.start, child.end));
          if (!insertedAudioTrak) {
            mergedMoovChildren.push(patchedAudio.trakCopy);
            insertedAudioTrak = true;
          }
        } else if (child.type === "mvex") {
          const vMvexInner = vInit.subarray(child.bodyStart, child.end);
          mergedMoovChildren.push(
            patchedAudio.trexCopy
              ? mp4Box("mvex", vMvexInner, patchedAudio.trexCopy)
              : vInit.subarray(child.start, child.end)
          );
          mergedMvex = true;
        } else {
          mergedMoovChildren.push(vInit.subarray(child.start, child.end));
        }
      }

      if (!insertedAudioTrak) mergedMoovChildren.push(patchedAudio.trakCopy);
      if (!mergedMvex && patchedAudio.trexCopy) {
        mergedMoovChildren.push(mp4Box("mvex", patchedAudio.trexCopy));
      }

      const mergedMoov = mp4Box("moov", ...mergedMoovChildren);
      const ftypSlice = vInit.subarray(vFtyp.start, vFtyp.end);

      // Interleave video & audio fragments with monotonic mfhd sequence numbers
      let seq = 1;
      const nextSeq = () => seq++;
      const parts = [ftypSlice, mergedMoov];

      const maxLen = Math.max(vSegs.length, aSegs.length);
      for (let i = 0; i < maxLen; i++) {
        if (i < vSegs.length) {
          parts.push(patchFragmentSegment(vSegs[i], null, nextSeq));
        }
        if (i < aSegs.length) {
          parts.push(patchFragmentSegment(aSegs[i], newAudioTrackId, nextSeq));
        }
      }

      return {
        ok: true,
        ext: "mp4",
        mime: "video/mp4",
        parts,
        hasAudio: true,
      };
    } catch (err) {
      return {
        ok: false,
        reason: err?.message || "fMP4 track merge failed",
      };
    }
  }

  window.__LGH_MUXER__ = {
    remuxTsToMp4,
    muxFmp4Tracks,
  };
})();
