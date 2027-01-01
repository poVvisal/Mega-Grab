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

const UTILS = loadBrowserModule("src/stream-utils.js", "__LGH_UTILS__");
const META = loadBrowserModule("src/shared/metadata.js", "__LGH_META__");
const FB = loadBrowserModule("src/social/facebook.js", "__LGH_SOCIAL_FB__");

describe("Phase 1.1: HTTP Range-Verdict State Machine", () => {
  it("returns RESTART when server ignores Range and replies 200", () => {
    const res = UTILS.evaluateRangeResponse({
      mode: "part",
      status: 200,
      expectedStart: 1024,
      expectedEnd: 2047,
      contentLength: 50000,
    });
    assert.equal(res.verdict, "RESTART");
  });

  it("returns WRITE for valid 206 part response", () => {
    const res = UTILS.evaluateRangeResponse({
      mode: "part",
      status: 206,
      contentRange: "bytes 1024-2047/10000",
      contentLength: 1024,
      expectedStart: 1024,
      expectedEnd: 2047,
      expectedTotal: 10000,
    });
    assert.equal(res.verdict, "WRITE");
    assert.equal(res.start, 1024);
    assert.equal(res.end, 2047);
  });

  it("returns APPEND and FINISHED in resume mode", () => {
    const mid = UTILS.evaluateRangeResponse({
      mode: "resume",
      status: 206,
      contentRange: "bytes 0-999/2000",
      contentLength: 1000,
      expectedStart: 0,
    });
    assert.equal(mid.verdict, "APPEND");

    const end = UTILS.evaluateRangeResponse({
      mode: "resume",
      status: 206,
      contentRange: "bytes 1000-1999/2000",
      contentLength: 1000,
      expectedStart: 1000,
    });
    assert.equal(end.verdict, "FINISHED");
  });

  it("returns REJECT on mismatched range start or total", () => {
    const badStart = UTILS.evaluateRangeResponse({
      mode: "part",
      status: 206,
      contentRange: "bytes 500-999/2000",
      contentLength: 500,
      expectedStart: 0,
    });
    assert.equal(badStart.verdict, "REJECT");

    const badTotal = UTILS.evaluateRangeResponse({
      mode: "part",
      status: 206,
      contentRange: "bytes 0-999/3000",
      contentLength: 1000,
      expectedStart: 0,
      expectedTotal: 2000,
    });
    assert.equal(badTotal.verdict, "REJECT");
  });
});

describe("Phase 1.2: DRM Detection (Manifest & MP4)", () => {
  it("detects HLS SAMPLE-AES / FairPlay while allowing clear AES-128", () => {
    const clearHls = `#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://example.com/k"\nseg.ts`;
    assert.equal(UTILS.detectManifestDrm(clearHls).protected, false);

    const fpHls = `#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery",URI="skd://abc"\nseg.ts`;
    const drm = UTILS.detectManifestDrm(fpHls);
    assert.equal(drm.protected, true);
    assert.ok(drm.systems.includes("FairPlay"));
  });

  it("detects DASH Widevine ContentProtection", () => {
    const mpd = `<MPD><Period><AdaptationSet><ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/></AdaptationSet></Period></MPD>`;
    const drm = UTILS.detectManifestDrm(mpd);
    assert.equal(drm.protected, true);
    assert.ok(drm.systems.includes("Widevine"));
  });

  it("detects MP4 pssh box inside moov", () => {
    // Build minimal moov(24 bytes) containing pssh(16 bytes)
    const buf = new Uint8Array(24);
    const v = new DataView(buf.buffer);
    v.setUint32(0, 24, false);
    buf.set([0x6d, 0x6f, 0x6f, 0x76], 4); // moov
    v.setUint32(8, 16, false);
    buf.set([0x70, 0x73, 0x73, 0x68], 12); // pssh
    const res = UTILS.detectMp4Drm(buf);
    assert.equal(res.protected, true);
    assert.ok(res.systems.includes("CENC/PSSH"));
  });
});

describe("Phase 1.5: BCP-47 Fuzzy Subtitle Language Matching", () => {
  it("matches regional variants and ISO-639-2 aliases", () => {
    assert.equal(UTILS.matchLanguageTag("en-US", "en-US"), 100);
    assert.ok(UTILS.matchLanguageTag("en-US", "en") >= 70);
    assert.ok(UTILS.matchLanguageTag("eng", "en-GB") >= 70);
    assert.equal(UTILS.matchLanguageTag("fr", "en"), 0);
  });

  it("ranks non-SDH English above SDH English when preferSdh is false", () => {
    const ranked = UTILS.rankSubtitleTracks([
      { lang: "es", label: "Spanish" },
      { lang: "en-US", label: "English (SDH)" },
      { lang: "eng", label: "English" },
    ], "en", { preferSdh: false });
    assert.equal(ranked[0].label, "English");
    assert.equal(ranked[1].label, "English (SDH)");
  });
});

describe("Phase 1.6: Image Magic Bytes & Dimensions", () => {
  it("reads PNG IHDR dimensions without decoding", () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const v = new DataView(png.buffer);
    v.setUint32(8, 13, false);
    png.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
    v.setUint32(16, 1920, false);
    v.setUint32(20, 1080, false);
    const info = UTILS.readImageDimensions(png);
    assert.equal(info.format, "png");
    assert.equal(info.width, 1920);
    assert.equal(info.height, 1080);
  });

  it("reads JPEG SOF0 dimensions", () => {
    const jpg = new Uint8Array([
      0xff, 0xd8, // SOI
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x02, 0xd0, 0x05, 0x00, 0x03, 0x01, // SOF0 1280x720
      0xff, 0xd9, // EOI
    ]);
    const info = UTILS.readImageDimensions(jpg);
    assert.equal(info.format, "jpeg");
    assert.equal(info.width, 1280);
    assert.equal(info.height, 720);
  });
});

describe("Phase 1.4: Image Provenance Metadata Embedding", () => {
  it("redacts signed query tokens from source URLs", () => {
    const clean = META.redactUrl("https://cdn.example.com/p.jpg?width=2048&token=secret123&oe=ABC&sig=XYZ");
    assert.ok(clean.includes("width=2048"));
    assert.ok(!clean.includes("secret123"));
    assert.ok(!clean.includes("oe=ABC"));
    assert.ok(!clean.includes("sig=XYZ"));
  });

  it("embeds EXIF and XMP APP1 segments into JPEG", () => {
    const minimalJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const out = META.embedImageMetadata(minimalJpg, "image/jpeg", {
      sourceUrl: "https://example.com/img.jpg?token=secret",
      author: "Alice",
      caption: "Sunset",
    });
    assert.ok(out.byteLength > minimalJpg.byteLength);
    const ascii = new TextDecoder("latin1").decode(out);
    assert.ok(ascii.includes("Exif\0\0"));
    assert.ok(ascii.includes("http://ns.adobe.com/xap/1.0/"));
    assert.ok(ascii.includes("Alice"));
    assert.ok(!ascii.includes("secret"));
  });

  it("embeds valid PNG tEXt chunks before IDAT with matching CRC-32", () => {
    // Minimal PNG: sig(8) + IHDR(25) + IDAT(12) + IEND(12)
    const png = new Uint8Array(8 + 25 + 12 + 12);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const v = new DataView(png.buffer);
    v.setUint32(8, 13, false);
    png.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
    v.setUint32(33, 0, false);
    png.set([0x49, 0x44, 0x41, 0x54], 37); // IDAT
    v.setUint32(45, 0, false);
    png.set([0x49, 0x45, 0x4e, 0x44], 49); // IEND

    const out = META.embedImageMetadata(png, "image/png", {
      sourceUrl: "https://example.com/a.png",
      author: "Bob",
    });
    assert.ok(out.byteLength > png.byteLength);
    const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
    // Chunk immediately after IHDR (offset 33) must be tEXt with valid CRC
    const len = view.getUint32(33, false);
    const type = String.fromCharCode(out[37], out[38], out[39], out[40]);
    assert.equal(type, "tEXt");
    const storedCrc = view.getUint32(33 + 8 + len, false);
    const calcCrc = META.crc32(out, 37, 33 + 8 + len);
    assert.equal(storedCrc, calcCrc);
  });
});

describe("Phase 1.3: Facebook Adapter (orphic MIT port)", () => {
  it("upscales Facebook CDN ctp preview param to cstp maximum", () => {
    const preview = "https://scontent.xx.fbcdn.net/v/t39.30808-6/photo.jpg?ctp=s640x640&cstp=s2048x2048&oe=1234";
    const full = FB.expandFacebookCdnUrl(preview);
    assert.ok(full.includes("ctp=s2048x2048"));
  });

  it("extracts and ranks HD video over SD video from Relay payloads", () => {
    const payload = {
      data: {
        node: {
          title: "Demo Clip",
          browser_native_sd_url: "https://video.xx.fbcdn.net/sd.mp4",
          browser_native_hd_url: "https://video.xx.fbcdn.net/hd.mp4",
          viewer_image: {
            uri: "https://scontent.xx.fbcdn.net/pic.jpg?ctp=s480x480&cstp=s1920x1920",
            width: 1920,
            height: 1080,
          },
        },
      },
    };
    const cands = FB.extractFromPayload(payload, "relay");
    assert.equal(cands.length, 3);
    assert.equal(cands[0].url, "https://video.xx.fbcdn.net/hd.mp4");
    assert.equal(cands[0].role, "video_hd");
    assert.ok(cands.some((c) => c.kind === "image" && c.url.includes("ctp=s1920x1920")));
  });

  it("extracts modern Facebook Watch progressive_urls and pins active ?v= post", () => {
    const payload = {
      feed: [
        {
          id: "1111111111",
          progressive_urls: [
            { progressive_url: "https://video.xx.fbcdn.net/other_hd.mp4", metadata: { quality: "HD" } },
          ],
        },
        {
          id: "2373622060080553",
          progressive_urls: [
            { progressive_url: "https://video.xx.fbcdn.net/active_sd.mp4", metadata: { quality: "SD" } },
            { progressive_url: "https://video.xx.fbcdn.net/active_hd.mp4", metadata: { quality: "HD" } },
          ],
          dash_manifests: [
            { manifest_xml: '<MPD type="static"><Period></Period></MPD>' },
          ],
        },
      ],
    };
    const cands = FB.extractFromPayload(payload, "graphql", {
      pageUrl: "https://www.facebook.com/watch/?ref=saved&v=2373622060080553",
    });
    assert.equal(cands[0].url, "https://video.xx.fbcdn.net/active_hd.mp4");
    assert.equal(cands[0].isActivePost, true);
    assert.ok(cands.some((c) => c.kind === "dash" && c.isActivePost === true));
  });
});
