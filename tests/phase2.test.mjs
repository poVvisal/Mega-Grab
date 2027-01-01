import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

function loadBrowserModule(relPath, globalKey) {
  const code = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const sandbox = {
    globalThis: {},
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    BigInt,
    Map,
    Set,
    Date,
    Math,
    JSON,
    console,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox, { filename: relPath });
  return sandbox[globalKey];
}

const DASH = loadBrowserModule("src/dash.js", "__LGH_DASH__");
const MP4_MERGE = loadBrowserModule("src/mp4-merge.js", "__LGH_MP4_MERGE__");
const SOCIAL = loadBrowserModule("src/social/adapters.js", "__LGH_SOCIAL__");

function makeBox(type, payload) {
  const out = new Uint8Array(8 + payload.byteLength);
  const v = new DataView(out.buffer);
  v.setUint32(0, out.byteLength, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function concatBytes(list) {
  const total = list.reduce((s, a) => s + a.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of list) {
    out.set(a, off);
    off += a.byteLength;
  }
  return out;
}

function buildSyntheticMp4(handler, sampleByte) {
  const ftyp = makeBox("ftyp", new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0]));
  const mvhdPayload = new Uint8Array(100);
  const mvhd = makeBox("mvhd", mvhdPayload);

  const tkhdPayload = new Uint8Array(84);
  new DataView(tkhdPayload.buffer).setUint32(12, 1, false);
  const tkhd = makeBox("tkhd", tkhdPayload);

  const hdlrPayload = new Uint8Array(24);
  for (let i = 0; i < 4; i++) hdlrPayload[8 + i] = handler.charCodeAt(i);
  const hdlr = makeBox("hdlr", hdlrPayload);

  const stcoPayload = new Uint8Array(12);
  const stcoView = new DataView(stcoPayload.buffer);
  stcoView.setUint32(4, 1, false); // 1 chunk

  const mdatPayload = new Uint8Array(16).fill(sampleByte);
  const mdat = makeBox("mdat", mdatPayload);

  // Compute exact original chunk offset = ftyp + moov + 8 (mdat header)
  const buildWithOffset = (chunkOffset) => {
    stcoView.setUint32(8, chunkOffset, false);
    const stco = makeBox("stco", stcoPayload);
    const stbl = makeBox("stbl", stco);
    const minf = makeBox("minf", stbl);
    const mdia = makeBox("mdia", concatBytes([hdlr, minf]));
    const trak = makeBox("trak", concatBytes([tkhd, mdia]));
    const moov = makeBox("moov", concatBytes([mvhd, trak]));
    return { moov, full: concatBytes([ftyp, moov, mdat]) };
  };

  const probe = buildWithOffset(0);
  const exactOffset = ftyp.byteLength + probe.moov.byteLength + 8;
  return buildWithOffset(exactOffset).full;
}

describe("Phase 2.1: MPEG-DASH MPD Parser & sidx", () => {
  it("parses SegmentTemplate with $Number%04d$ and BaseURL inheritance", () => {
    const mpd = `<?xml version="1.0"?>
      <MPD type="static" mediaPresentationDuration="PT12S">
        <BaseURL>https://cdn.example.com/stream/</BaseURL>
        <Period>
          <AdaptationSet mimeType="video/mp4">
            <SegmentTemplate timescale="1000" duration="4000" startNumber="1"
              initialization="init_$RepresentationID$.mp4"
              media="seg_$RepresentationID$_$Number%04d$.m4s" />
            <Representation id="1080p" bandwidth="4500000" width="1920" height="1080" codecs="avc1.640028"/>
            <Representation id="720p" bandwidth="2000000" width="1280" height="720" codecs="avc1.4d401f"/>
          </AdaptationSet>
          <AdaptationSet mimeType="audio/mp4" lang="en">
            <SegmentTemplate timescale="1000" duration="4000" startNumber="1"
              initialization="init_a.mp4" media="seg_a_$Number$.m4s" />
            <Representation id="a1" bandwidth="128000" codecs="mp4a.40.2"/>
          </AdaptationSet>
        </Period>
      </MPD>`;

    const res = DASH.parseMpd(mpd, "https://origin.example.com/manifest.mpd");
    assert.equal(res.videoTracks.length, 2);
    assert.equal(res.videoTracks[0].height, 1080);
    assert.equal(res.videoTracks[0].initUrl, "https://cdn.example.com/stream/init_1080p.mp4");
    assert.equal(res.videoTracks[0].segments.length, 3);
    assert.equal(res.videoTracks[0].segments[0].url, "https://cdn.example.com/stream/seg_1080p_0001.m4s");
    assert.equal(res.audioTracks.length, 1);
    assert.equal(res.audioTracks[0].lang, "en");
  });

  it("parses SegmentTimeline including r=\"-1\" repeat-until-period-end", () => {
    const mpd = `<MPD type="static" mediaPresentationDuration="PT10S">
      <Period>
        <AdaptationSet mimeType="video/mp4">
          <SegmentTemplate timescale="1000" media="chunk_$Time$.m4s">
            <SegmentTimeline>
              <S t="0" d="2000" r="-1"/>
            </SegmentTimeline>
          </SegmentTemplate>
          <Representation id="v1" bandwidth="1000000" width="1280" height="720"/>
        </AdaptationSet>
      </Period>
    </MPD>`;
    const res = DASH.parseMpd(mpd, "https://cdn.example.com/a/b.mpd");
    assert.equal(res.videoTracks[0].segments.length, 5);
    assert.equal(res.videoTracks[0].segments[4].url, "https://cdn.example.com/a/chunk_8000.m4s");
  });

  it("parses SegmentList and SegmentBase", () => {
    const mpd = `<MPD type="static" mediaPresentationDuration="PT8S">
      <Period>
        <AdaptationSet mimeType="video/mp4">
          <Representation id="vList" bandwidth="800000" height="480">
            <SegmentList duration="4" timescale="1">
              <Initialization sourceURL="init.mp4"/>
              <SegmentURL media="s1.m4s"/>
              <SegmentURL media="s2.m4s"/>
            </SegmentList>
          </Representation>
          <Representation id="vBase" bandwidth="1500000" height="720">
            <BaseURL>video.mp4</BaseURL>
            <SegmentBase indexRange="600-999">
              <Initialization range="0-599"/>
            </SegmentBase>
          </Representation>
        </AdaptationSet>
      </Period>
    </MPD>`;
    const res = DASH.parseMpd(mpd, "https://cdn.example.com/m.mpd");
    const vBase = res.videoTracks.find((t) => t.repId === "vBase");
    const vList = res.videoTracks.find((t) => t.repId === "vList");
    assert.equal(vBase.initRange.start, 0);
    assert.equal(vBase.initRange.end, 599);
    assert.equal(vBase.indexRange.start, 600);
    assert.equal(vBase.indexRange.end, 999);
    assert.equal(vList.segments.length, 2);
  });

  it("parses ISO BMFF sidx v0 box into exact byte ranges", () => {
    // 32-byte sidx header + 2 * 12-byte references = 56 bytes
    const buf = new Uint8Array(56);
    const v = new DataView(buf.buffer);
    v.setUint32(0, 56, false);
    buf.set([0x73, 0x69, 0x64, 0x78], 4); // 'sidx'
    buf[8] = 0; // version 0
    v.setUint32(16, 1000, false); // timescale
    v.setUint32(20, 0, false); // earliestPresentationTime
    v.setUint32(24, 0, false); // firstOffset
    v.setUint16(30, 2, false); // refCount = 2
    // ref 0: size 1000, dur 2000
    v.setUint32(32, 1000, false);
    v.setUint32(36, 2000, false);
    // ref 1: size 1500, dur 2000
    v.setUint32(44, 1500, false);
    v.setUint32(48, 2000, false);

    const segs = DASH.parseSidxBox(buf, 600);
    assert.equal(segs.length, 2);
    assert.equal(segs[0].range.start, 656);
    assert.equal(segs[0].range.end, 1655);
    assert.equal(segs[1].range.start, 1656);
    assert.equal(segs[1].range.end, 3155);
  });
});

describe("Phase 2.3: Header-Splice MP4 Merger", () => {
  it("merges progressive video + audio MP4s with byte-exact chunk offsets", () => {
    const videoMp4 = buildSyntheticMp4("vide", 0xaa);
    const audioMp4 = buildSyntheticMp4("soun", 0xbb);
    const merged = MP4_MERGE.mergeMp4Buffers(videoMp4, audioMp4);

    const top = MP4_MERGE.listBoxes(merged);
    assert.equal(top[0].type, "ftyp");
    assert.equal(top[1].type, "moov");
    assert.equal(top[2].type, "mdat");
    assert.equal(top[3].type, "mdat");

    // Verify patched stco offsets point directly to 0xaa and 0xbb payloads
    const moov = top[1];
    const moovChildren = MP4_MERGE.listBoxes(merged, moov.dataStart, moov.end);
    const traks = moovChildren.filter((b) => b.type === "trak");
    assert.equal(traks.length, 2);

    const readFirstStco = (trakBox) => {
      const s = new TextDecoder("latin1").decode(merged.subarray(trakBox.start, trakBox.end));
      const idx = s.indexOf("stco");
      const view = new DataView(merged.buffer, merged.byteOffset + trakBox.start + idx + 4);
      return view.getUint32(8, false);
    };

    const vOff = readFirstStco(traks[0]);
    const aOff = readFirstStco(traks[1]);
    assert.equal(merged[vOff], 0xaa);
    assert.equal(merged[aOff], 0xbb);
  });

  it("auto-promotes stco to co64 when chunk offset exceeds 4 GiB", () => {
    const videoMp4 = buildSyntheticMp4("vide", 0xaa);
    const desc = MP4_MERGE.extractMp4Descriptor(videoMp4);
    const moovChildren = MP4_MERGE.listBoxes(desc.moovBytes, 8, desc.moovBytes.byteLength);
    const trak = moovChildren.find((b) => b.type === "trak");
    const trakBytes = desc.moovBytes.slice(trak.start, trak.end);

    const patched = MP4_MERGE.patchTrackBox(trakBytes, 0x100000000, 1);
    const text = new TextDecoder("latin1").decode(patched);
    assert.ok(text.includes("co64"), "Expected stco to promote to co64 above 4 GiB");
    assert.ok(!text.includes("stco"), "stco should be replaced by co64");
  });
});

describe("Phase 2.2: Social Platform Adapters Hub", () => {
  it("extracts Reddit v.redd.it video with DASH_AUDIO sibling candidates & galleries", () => {
    const payload = {
      title: "Cool Clip",
      author: "alice",
      secure_media: {
        reddit_video: {
          fallback_url: "https://v.redd.it/abc123/DASH_1080.mp4?source=fallback",
          width: 1920,
          height: 1080,
        },
      },
      gallery_data: { items: [{ media_id: "img1" }] },
      media_metadata: {
        img1: { s: { u: "https://preview.redd.it/pic.jpg?width=1080&amp;auto=webp", x: 1080, y: 1350 } },
      },
    };
    const items = SOCIAL.extractFromJson("www.reddit.com", payload);
    const vid = items.find((i) => i.kind === "video");
    const img = items.find((i) => i.kind === "image");
    assert.ok(vid);
    assert.ok(vid.audioCandidates.includes("https://v.redd.it/abc123/DASH_AUDIO_128.mp4"));
    assert.ok(img && !img.url.includes("&amp;"));
  });

  it("extracts X/Twitter highest-bitrate MP4 and upgrades photos to name=orig", () => {
    const payload = {
      video_info: {
        variants: [
          { content_type: "video/mp4", bitrate: 832000, url: "https://video.twimg.com/low.mp4" },
          { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/high.mp4" },
        ],
      },
      media: [
        { media_url_https: "https://pbs.twimg.com/media/Abc123.jpg?format=jpg&name=small" },
      ],
    };
    const items = SOCIAL.extractFromJson("x.com", payload);
    assert.equal(items.find((i) => i.kind === "video")?.url, "https://video.twimg.com/high.mp4");
    assert.ok(items.find((i) => i.kind === "image")?.url.includes("name=orig"));
  });

  it("extracts TikTok downloadAddr vs playAddr and photo-mode images", () => {
    const payload = {
      desc: "Dance",
      author: { uniqueId: "creator1" },
      video: {
        downloadAddr: "https://v16.tiktokcdn.com/orig.mp4",
        playAddr: "https://v16.tiktokcdn.com/play.mp4",
        width: 1080,
        height: 1920,
      },
      imagePost: {
        images: [{ imageURL: { urlList: ["https://p16.tiktokcdn.com/slide1.jpg"] }, imageWidth: 1080, imageHeight: 1920 }],
      },
    };
    const items = SOCIAL.extractFromJson("www.tiktok.com", payload);
    assert.ok(items.some((i) => i.role === "download" && i.url.includes("orig.mp4")));
    assert.ok(items.some((i) => i.role === "playback" && i.url.includes("play.mp4")));
    assert.ok(items.some((i) => i.kind === "image" && i.url.includes("slide1.jpg")));
  });

  it("extracts Instagram carousel_media at highest resolution", () => {
    const payload = {
      carousel_media: [
        {
          image_versions2: {
            candidates: [
              { url: "https://scontent.cdninstagram.com/sm.jpg", width: 320, height: 320 },
              { url: "https://scontent.cdninstagram.com/lg.jpg", width: 1080, height: 1350 },
            ],
          },
        },
        {
          video_versions: [
            { url: "https://scontent.cdninstagram.com/v_hd.mp4", width: 1080, height: 1920 },
          ],
        },
      ],
    };
    const items = SOCIAL.extractFromJson("www.instagram.com", payload);
    assert.equal(items.find((i) => i.kind === "image")?.url, "https://scontent.cdninstagram.com/lg.jpg");
    assert.equal(items.find((i) => i.kind === "video")?.url, "https://scontent.cdninstagram.com/v_hd.mp4");
  });
});
