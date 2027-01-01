import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");

function loadBrowserModule(relPath, globalKey, extra = {}) {
  const code = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const sandbox = {
    globalThis: {},
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Map,
    Set,
    Date,
    Math,
    JSON,
    console,
    ...extra,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox, { filename: relPath });
  return sandbox[globalKey];
}

const UTILS = loadBrowserModule("src/stream-utils.js", "__LGH_UTILS__");
const LEDGER = loadBrowserModule("src/shared/ledger.js", "__LGH_LEDGER__");
const TRACKS = loadBrowserModule("src/shared/track-selector.js", "__LGH_TRACKS__", { __LGH_UTILS__: UTILS });
const SUBS = loadBrowserModule("src/shared/subtitles.js", "__LGH_SUBS__");

describe("Phase 3.1 & 3.7: Download Ledger, Checkpoints, TTL Cache & Event Bus", () => {
  it("canonicalizes signed CDN URLs so re-scans match after token rotation", async () => {
    const ledger = LEDGER.createLedger({ memoryOnly: true });
    const url1 = "https://cdn.example.com/v/1080.mp4?id=42&token=abc123&expires=999999";
    const url2 = "https://cdn.example.com/v/1080.mp4?expires=888888&id=42&token=xyz789";

    await ledger.recordReceipt({ url: url1, variant: "1080p", fileName: "demo.mp4", size: 12345, sha256: "deadbeef" });
    assert.equal(await ledger.hasReceipt(url2, "1080p"), true);
    assert.equal(await ledger.hasReceipt(url2, "720p"), false);
    assert.equal((await ledger.findBySha256("deadbeef"))?.fileName, "demo.mp4");
  });

  it("refuses to write receipts for cancelled or incomplete runs", async () => {
    const ledger = LEDGER.createLedger({ memoryOnly: true });
    const r1 = await ledger.recordReceipt({ url: "https://ex.com/a.mp4", cancelled: true });
    const r2 = await ledger.recordReceipt({ url: "https://ex.com/b.mp4", completed: false });
    assert.equal(r1, null);
    assert.equal(r2, null);
  });

  it("persists and reloads resume checkpoints and expires TTL cache entries", async () => {
    const ledger = LEDGER.createLedger({ memoryOnly: true });
    await ledger.saveCheckpoint("job_1", { doneSegments: [0, 1, 2], total: 10 });
    const loaded = await ledger.loadCheckpoint("job_1");
    assert.equal(loaded.total, 10);
    await ledger.deleteCheckpoint("job_1");
    assert.equal(await ledger.loadCheckpoint("job_1"), null);

    await ledger.setCache("signed_key", "secret", 5000);
    assert.equal(await ledger.getCache("signed_key", Date.now()), "secret");
    assert.equal(await ledger.getCache("signed_key", Date.now() + 10000), null);
  });

  it("exports and imports ledger JSON across machines", async () => {
    const src = LEDGER.createLedger({ memoryOnly: true });
    await src.recordReceipt({ url: "https://ex.com/lesson1.mp4", variant: "720p", fileName: "L1.mp4" });
    const exported = await src.exportLedger();

    const dst = LEDGER.createLedger({ memoryOnly: true });
    const res = await dst.importLedger(exported);
    assert.equal(res.imported, 1);
    assert.equal(await dst.hasReceipt("https://ex.com/lesson1.mp4", "720p"), true);
  });

  it("delivers typed events on the event bus", () => {
    const bus = LEDGER.createEventBus();
    const seen = [];
    const off = bus.on("MEDIA_FOUND", (p) => seen.push(p.id));
    bus.emit("MEDIA_FOUND", { id: "s1" });
    off();
    bus.emit("MEDIA_FOUND", { id: "s2" });
    assert.deepEqual(seen, ["s1"]);
  });
});

describe("Phase 3.2: Quality Rules & Track Selector", () => {
  it("picks preferred resolution and codec with ordered fallback & never-skip", () => {
    const variants = [
      { id: "v4k", height: 2160, bandwidth: 12000000, codecs: "av01.0.08M.08" },
      { id: "v1080_hevc", height: 1080, bandwidth: 4000000, codecs: "hvc1.1.6.L93" },
      { id: "v1080_avc", height: 1080, bandwidth: 4200000, codecs: "avc1.640028" },
      { id: "v720", height: 720, bandwidth: 2000000, codecs: "avc1.4d401f" },
    ];
    const picked = TRACKS.selectVideoTrack(variants, {
      videoQuality: ["1080p", "720p", "best"],
      videoCodecs: ["avc", "hevc"],
    });
    assert.equal(picked.id, "v1080_avc");

    // Never-skip invariant even when preferred heights are absent
    const fallback = TRACKS.selectVideoTrack([{ id: "v360", height: 360, bandwidth: 500000 }], {
      videoQuality: ["1080p"],
    });
    assert.equal(fallback.id, "v360");
  });

  it("picks audio tracks by ordered language fallback", () => {
    const audio = [
      { id: "es", lang: "es-ES", bandwidth: 128000 },
      { id: "en", lang: "en-US", bandwidth: 128000 },
    ];
    const picked = TRACKS.selectAudioTrack(audio, { audioLanguages: ["orig", "en"] });
    assert.equal(picked.id, "en");
  });
});

describe("Phase 3.4: TTML/DFXP -> VTT/SRT Converter & SDH Cleaner", () => {
  it("converts TTML clock, offset, and tick timestamps with <br/> to VTT and SRT", () => {
    const ttml = `<?xml version="1.0" encoding="utf-8"?>
      <tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000">
        <body><div>
          <p begin="00:00:01.000" end="00:00:03.500">[music playing]<br/>JOHN: Hello world!</p>
          <p begin="4s" dur="2.5s"><span>Second line</span></p>
          <p begin="70000000t" end="90000000t">(applause)</p>
        </div></body>
      </tt>`;

    const vtt = SUBS.convertTtml(ttml, "vtt", { stripSdh: true });
    assert.ok(vtt.startsWith("WEBVTT"));
    assert.ok(vtt.includes("00:00:01.000 --> 00:00:03.500"));
    assert.ok(vtt.includes("Hello world!"));
    assert.ok(!vtt.includes("[music playing]"));
    assert.ok(!vtt.includes("JOHN:"));
    assert.ok(!vtt.includes("(applause)"));

    const srt = SUBS.convertTtml(ttml, "srt", { stripSdh: false });
    assert.ok(srt.includes("00:00:04,000 --> 00:00:06,500"));
    assert.ok(srt.includes("00:00:07,000 --> 00:00:09,000"));
  });
});
