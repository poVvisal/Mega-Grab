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

const TEMPLATES = loadBrowserModule("src/shared/filename-template.js", "__LGH_TEMPLATES__");

describe("Phase 4.2: Filename Templates", () => {
  it("formats nested archive templates and sanitizes illegal OS characters", () => {
    const out = TEMPLATES.formatFilename("{platform}/{author}/{title} [{quality}].{ext}", {
      platform: "YouTube",
      author: "Veritasium: Science?",
      title: "How <Lasers> Work | Part 1",
      quality: "1080p",
      ext: "mp4",
    });
    assert.equal(out, "youtube/Veritasium_ Science/How _Lasers_ Work _ Part 1 [1080p].mp4");
  });

  it("collapses empty brackets when optional tokens are missing and prevents traversal", () => {
    const out = TEMPLATES.formatFilename("../../{author}/{title} [{quality}].{ext}", {
      author: "..",
      title: "Lecture 01",
      quality: "",
      ext: "m4a",
    });
    assert.equal(out, "Lecture 01.m4a");
    assert.ok(!out.includes(".."));
  });
});

describe("Phase 4.6: Empty-State Diagnostics", () => {
  it("explains not-allowlisted, DRM-only, iframe, and press-play states", () => {
    assert.equal(TEMPLATES.diagnoseEmptyState({ allowed: false, hostname: "example.com" }).code, "not_allowlisted");
    assert.equal(TEMPLATES.diagnoseEmptyState({ allowed: true, drmCount: 2 }).code, "drm_only");
    assert.equal(TEMPLATES.diagnoseEmptyState({ allowed: true, hasIframes: true, hasVideos: false }).code, "iframe_hint");
    assert.equal(TEMPLATES.diagnoseEmptyState({ allowed: true }).code, "press_play");
  });
});
