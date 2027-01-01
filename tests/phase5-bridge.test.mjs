import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

import {
  BRIDGE_HOST_NAME,
  MSG_TYPES,
  sanitizeSaveName,
  toSafeSaveName,
  normalizeKeyMaterial,
  keyLines,
  validateDownloadRequest,
  buildN_m3u8DLArgs,
  redactArgs,
  redactString,
  shellQuote,
  formatShellCommand,
  parseProgressLine,
  stripSecretsFromRecord,
  isPrerollUrl,
  detectServiceName,
  extractEpisodeTag,
  cleanMediaTitle,
} from "../bridge/protocol.mjs";
import {
  MAX_FRAME_BYTES,
  encodeFrame,
  createFrameDecoder,
} from "../bridge/native-framing.mjs";
import { createProcessManager, cleanIntermediates } from "../bridge/process-manager.mjs";
import { createHttpServer } from "../bridge/host.mjs";
import { createToolInstaller } from "../bridge/tool-installer.mjs";
import { computeInstallPlan } from "../bridge/install-host.mjs";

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

describe("Phase 5.1: Shared Bridge Protocol & Redaction", () => {
  it("exports BRIDGE_HOST_NAME and BINARY_NOT_FOUND message type", () => {
    assert.equal(BRIDGE_HOST_NAME, "com.megagrab.bridge");
    assert.equal(MSG_TYPES.BINARY_NOT_FOUND, "BINARY_NOT_FOUND");
  });

  it("normalizes KID:KEY and single KEY entries and rejects malformed keys", () => {
    const keys = normalizeKeyMaterial(
      "00112233445566778899AABBCCDDEEFF:FFEEDDCCBBAA99887766554433221100\n0123456789abcdef0123456789abcdef"
    );
    assert.equal(keys.length, 2);
    assert.deepEqual(keys[0], {
      kid: "00112233445566778899aabbccddeeff",
      key: "ffeeddccbbaa99887766554433221100",
    });
    assert.deepEqual(keys[1], {
      kid: "",
      key: "0123456789abcdef0123456789abcdef",
    });
    // Also accept { kid, k } objects via keyLines()
    assert.deepEqual(
      keyLines([
        { kid: "00112233445566778899aabbccddeeff", k: "ffeeddccbbaa99887766554433221100" },
        "0123456789abcdef0123456789abcdef",
      ]),
      [
        "00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100",
        "0123456789abcdef0123456789abcdef",
      ]
    );
    assert.throws(() => normalizeKeyMaterial("not-hex;rm -rf /"), /Invalid keyMaterial/);
    assert.throws(() => normalizeKeyMaterial("abc"), /Invalid keyMaterial/);
  });

  it("rejects unsafe URL protocols and header injection", () => {
    assert.throws(
      () => validateDownloadRequest({ url: "file:///etc/passwd" }),
      /Unsupported URL protocol/
    );
    assert.throws(
      () => validateDownloadRequest({ url: "https://example.com/a.m3u8", headers: { Referer: "https://a.com\r\nX-Inject: 1" } }),
      /disallowed characters/
    );
  });

  it("builds N_m3u8DL-RE args with --auto-select, --no-ansi-color, ffmpeg mux, subs, and redacts secrets", () => {
    const task = {
      url: "https://cdn.example.com/master.m3u8",
      saveName: "lesson_01",
      headers: {
        Referer: "https://course.example.com/",
        Authorization: "Bearer super_secret_token_xyz",
        Cookie: "sid=secret_cookie_val",
      },
      keyMaterial: [
        { kid: "00112233445566778899aabbccddeeff", key: "ffeeddccbbaa99887766554433221100" },
        { kid: "", key: "aabbccddeeff00112233445566778899" },
      ],
      options: {
        saveDir: "/tmp/out",
        tmpDir: "/tmp/work",
        remuxMp4: true,
        downloadSubtitles: true,
      },
    };

    const argsWithFfmpeg = buildN_m3u8DLArgs(task, { hasFfmpeg: true });
    assert.ok(argsWithFfmpeg.includes("--auto-select"));
    assert.ok(argsWithFfmpeg.includes("--no-ansi-color"));
    assert.ok(argsWithFfmpeg.includes("-M") && argsWithFfmpeg.includes("format=mp4"));
    assert.ok(argsWithFfmpeg.includes("-ss") && argsWithFfmpeg.includes("all"));
    assert.ok(argsWithFfmpeg.includes("00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100"));
    // Verify deterministic arg ordering: --save-dir -> --save-name -> -H -> --key -> -ss -> -M
    assert.ok(argsWithFfmpeg.indexOf("--save-dir") < argsWithFfmpeg.indexOf("--save-name"));
    assert.ok(argsWithFfmpeg.indexOf("--save-name") < argsWithFfmpeg.indexOf("-H"));
    assert.ok(argsWithFfmpeg.indexOf("-H") < argsWithFfmpeg.indexOf("--key"));
    assert.ok(argsWithFfmpeg.indexOf("--key") < argsWithFfmpeg.indexOf("-M"));

    const argsWithoutFfmpeg = buildN_m3u8DLArgs(task, { hasFfmpeg: false });
    assert.equal(argsWithoutFfmpeg.includes("-M"), false);

    const redacted = redactArgs(argsWithFfmpeg);
    const joined = redacted.join(" ");
    assert.equal(joined.includes("ffeeddccbbaa99887766554433221100"), false);
    assert.equal(joined.includes("aabbccddeeff00112233445566778899"), false);
    assert.equal(joined.includes("super_secret_token_xyz"), false);
    assert.equal(joined.includes("secret_cookie_val"), false);
    assert.ok(joined.includes("--key <REDACTED>"));
    assert.ok(joined.includes("Authorization: <REDACTED>"));
    assert.ok(joined.includes("Cookie: <REDACTED>"));
    assert.ok(joined.includes("Referer: https://course.example.com/"));

    const psCmd = formatShellCommand("N_m3u8DL-RE", argsWithFfmpeg, { shell: "powershell", redact: true });
    assert.equal(psCmd.includes("ffeeddccbbaa99887766554433221100"), false);
    assert.ok(psCmd.includes("--auto-select"));

    // Platform-aware shellQuote (POSIX single quotes prevent $ expansion; cmd uses double quotes)
    assert.equal(shellQuote("https://a.com/$foo", true), "'https://a.com/$foo'");
    assert.equal(shellQuote("it's", true), "'it'\\''s'");
    assert.equal(shellQuote('say "hi"', false), '"say \\"hi\\""');
    const posixCmd = formatShellCommand("N_m3u8DL-RE", ["https://a.com/$var?x=1"], { shell: "posix" });
    assert.ok(posixCmd.includes("'https://a.com/$var?x=1'"));
    const cmdCmd = formatShellCommand("N_m3u8DL-RE", ["https://a.com/test?x=1"], { shell: "cmd" });
    assert.ok(cmdCmd.includes('"https://a.com/test?x=1"'));
  });

  it("parses N_m3u8DL-RE stdout progress lines without confusing bitrate for transfer speed", () => {
    const p1 = parseProgressLine("Vid 1920x1080 | 5000 Kbps | 45.20% | 12/26 | 8.45MB/s | 00:00:14");
    assert.equal(p1.percent, 45.2);
    assert.equal(p1.speedText, "8.45MB/s");
    assert.equal(p1.etaText, "00:00:14");
    assert.equal(p1.doneSegments, 12);
    assert.equal(p1.totalSegments, 26);
    assert.equal(p1.phase, "downloading");

    const p2 = parseProgressLine("INFO : Binary merging...");
    assert.equal(p2.phase, "remuxing");

    const p3 = parseProgressLine("WARN : Decrypting stream with key...");
    assert.equal(p3.phase, "decrypting");
  });
});

describe("Phase 5.2: sanitizeSaveName & Native Messaging Framing", () => {
  it("sanitizeSaveName rejects traversal, separators, and shell metacharacters", () => {
    assert.equal(sanitizeSaveName("my-video_2027.final"), "my-video_2027.final");
    const badNames = [
      "../escape",
      "dir/file",
      "dir\\file",
      "video;rm -rf",
      "video$(whoami)",
      "video`id`",
      "video|cat",
      "video&echo",
      "video>out",
      "video<in",
      "video\"quote",
      "video'quote",
      "video*glob",
      "video?q",
    ];
    for (const bad of badNames) {
      assert.throws(() => sanitizeSaveName(bad), /Invalid saveName/, `Expected rejection for ${bad}`);
    }
    // Windows reserved device names & Unicode NFC normalization
    assert.equal(sanitizeSaveName("CON"), "_CON");
    assert.equal(sanitizeSaveName("nul"), "_nul");
    assert.equal(sanitizeSaveName("COM1"), "_COM1");
    assert.equal(toSafeSaveName("AUX"), "_AUX");
    assert.equal(toSafeSaveName("../My: Lesson | Part 1?"), "My Lesson Part 1");
  });

  it("enforces MAX_FRAME_BYTES = 1048576 and rejects oversize frames with FRAME_TOO_LARGE", () => {
    assert.equal(MAX_FRAME_BYTES, 1048576);

    // Split chunk round-trip
    const frame = encodeFrame({ type: "PING", requestId: "r1" });
    const received = [];
    const errors = [];
    const push = createFrameDecoder((m) => received.push(m), (e) => errors.push(e));
    push(frame.subarray(0, 2));
    push(frame.subarray(2, 7));
    push(frame.subarray(7));
    assert.equal(errors.length, 0);
    assert.deepEqual(received, [{ type: "PING", requestId: "r1" }]);

    // Oversize incoming frame header -> { type: "ERROR", code: "FRAME_TOO_LARGE" }
    const oversizeErrors = [];
    const pushBig = createFrameDecoder(() => {}, (e) => oversizeErrors.push(e));
    const badHeader = Buffer.alloc(4);
    badHeader.writeUInt32LE(MAX_FRAME_BYTES + 1, 0);
    pushBig(badHeader);
    assert.equal(oversizeErrors.length, 1);
    assert.equal(oversizeErrors[0].type, "ERROR");
    assert.equal(oversizeErrors[0].code, "FRAME_TOO_LARGE");

    // Oversize outgoing frame -> throws FRAME_TOO_LARGE
    assert.throws(
      () => encodeFrame({ type: "TEST", pad: "x".repeat(MAX_FRAME_BYTES) }),
      (err) => err.code === "FRAME_TOO_LARGE" && err.payload?.type === "ERROR" && err.payload?.code === "FRAME_TOO_LARGE"
    );
  });
});

describe("Phase 5.3: Process Manager Queue (maxConcurrent = 2) & BINARY_NOT_FOUND", () => {
  it("emits BINARY_NOT_FOUND when N_m3u8DL-RE binary cannot be resolved", () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mg-nobin-"));
    try {
      const pm = createProcessManager({ env: { PATH: "" }, binDir: tmpBase });
      const events = [];
      const res = pm.spawnDownload({ url: "https://example.com/live.m3u8", taskId: "re_miss" }, (e) => events.push(e));
      assert.equal(res.accepted, false);
      assert.equal(res.code, "BINARY_NOT_FOUND");
      assert.equal(events[0].type, "BINARY_NOT_FOUND");
      assert.equal(events[0].code, "BINARY_NOT_FOUND");
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("queues a 3rd download when maxConcurrent = 2 and starts it after an active job completes", async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mg-queue-"));
    const fakeBin = path.join(tmpBase, process.platform === "win32" ? "N_m3u8DL-RE.exe" : "N_m3u8DL-RE");
    fs.writeFileSync(fakeBin, "stub");
    const slowMock = path.join(tmpBase, "slow.mjs");
    fs.writeFileSync(slowMock, 'setTimeout(() => { console.log("Vid 720p | 100.00% | 5.0MB/s | 00:00:00"); }, 120);');

    try {
      const pm = createProcessManager({
        maxConcurrent: 2,
        env: { N_M3U8DL_RE_PATH: fakeBin, PATH: "" },
        binDir: tmpBase,
        defaultSaveDir: path.join(tmpBase, "out"),
        tmpRoot: path.join(tmpBase, "tmp"),
        spawnFn: (_bin, _args, opts) => spawn(process.execPath, [slowMock], opts),
      });

      const doneIds = [];
      const thirdEvents = [];

      const waitAll = new Promise((resolve) => {
        const onEv = (e) => {
          if (e.taskId === "t3") thirdEvents.push(e);
          if (e.type === "DONE") {
            doneIds.push(e.taskId);
            if (doneIds.length === 3) resolve();
          }
        };
        const r1 = pm.spawnDownload({ taskId: "t1", url: "https://example.com/1.m3u8" }, onEv);
        const r2 = pm.spawnDownload({ taskId: "t2", url: "https://example.com/2.m3u8" }, onEv);
        const r3 = pm.spawnDownload({ taskId: "t3", url: "https://example.com/3.m3u8" }, onEv);

        assert.equal(r1.queued, false);
        assert.equal(r2.queued, false);
        assert.equal(r3.queued, true);
        assert.equal(r3.position, 1);
        assert.equal(pm.getStats().runningCount, 2);
        assert.equal(pm.getStats().queuedCount, 1);
      });

      await waitAll;
      assert.equal(doneIds.length, 3);
      assert.ok(thirdEvents.some((e) => e.type === "ACK" && e.queued === true));
      assert.ok(thirdEvents.some((e) => e.type === "ACK" && e.queued === false));
      assert.ok(thirdEvents.some((e) => e.type === "DONE" && e.exitCode === 0));
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("reports structured ERROR on abnormal non-zero exit code with redacted stderr", async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mg-fail-"));
    const fakeBin = path.join(tmpBase, process.platform === "win32" ? "N_m3u8DL-RE.exe" : "N_m3u8DL-RE");
    fs.writeFileSync(fakeBin, "stub");
    const failMock = path.join(tmpBase, "fail.mjs");
    fs.writeFileSync(failMock, 'console.error("Failed decrypting key aabbccddeeff00112233445566778899"); process.exit(2);');

    try {
      const pm = createProcessManager({
        env: { N_M3U8DL_RE_PATH: fakeBin, PATH: "" },
        binDir: tmpBase,
        defaultSaveDir: path.join(tmpBase, "out"),
        tmpRoot: path.join(tmpBase, "tmp"),
        spawnFn: (_bin, _args, opts) => spawn(process.execPath, [failMock], opts),
      });

      const events = [];
      await new Promise((resolve) => {
        pm.spawnDownload({
          taskId: "t_fail",
          url: "https://example.com/fail.m3u8",
          keyMaterial: [{ kid: "", key: "aabbccddeeff00112233445566778899" }],
        }, (e) => {
          events.push(e);
          if (e.type === "ERROR" || e.type === "DONE") resolve();
        });
      });

      const errEv = events.find((e) => e.type === "ERROR");
      assert.ok(errEv);
      assert.equal(errEv.code, "PROCESS_FAILED");
      assert.equal(errEv.exitCode, 2);
      assert.equal(errEv.message.includes("aabbccddeeff00112233445566778899"), false);
      assert.ok(errEv.message.includes("<REDACTED>"));
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});

describe("Phase 5.4: Key-Leakage Boundary (lgh_recent_downloads & Ledger)", () => {
  it("never stores any key hex substring in lgh_recent_downloads or ledger output after DOWNLOAD_REQUEST", async () => {
    const LEDGER_MOD = loadBrowserModule("src/shared/ledger.js", "__LGH_LEDGER__");
    const ledger = LEDGER_MOD.createLedger();
    const secretKid = "00112233445566778899aabbccddeeff";
    const secretKey = "ffeeddccbbaa99887766554433221100";

    const downloadRequest = validateDownloadRequest({
      url: "https://cdn.example.com/protected/master.m3u8?token=ephemeral123",
      saveName: "protected_lesson",
      headers: { Authorization: "Bearer super_secret_header_value" },
      keyMaterial: [{ kid: secretKid, key: secretKey }],
      options: { saveDir: "/tmp/out" },
    });

    // Simulate background.js completion persistence into lgh_recent_downloads & ledger
    const recentEntry = stripSecretsFromRecord({
      ...downloadRequest,
      fileName: downloadRequest.saveName,
      path: "mega-grab/video/protected_lesson",
      folder: "video",
      size: 1234567,
      mode: "bridge",
    });
    const lghRecentDownloads = [recentEntry];

    await ledger.recordReceipt(stripSecretsFromRecord({
      ...downloadRequest,
      url: downloadRequest.url,
      variant: "re",
      fileName: recentEntry.fileName,
      size: recentEntry.size,
      platform: "bridge",
      status: "completed",
    }));

    const exportedLedgerJson = await ledger.exportLedger();
    const recentDownloadsJson = JSON.stringify(lghRecentDownloads);

    for (const secret of [secretKid, secretKey, "super_secret_header_value"]) {
      assert.equal(recentDownloadsJson.includes(secret), false, `Found secret in lgh_recent_downloads: ${secret}`);
      assert.equal(exportedLedgerJson.includes(secret), false, `Found secret in ledger export: ${secret}`);
    }
    assert.ok(exportedLedgerJson.includes("protected_lesson"));
    assert.equal(recentEntry.keyMaterial, undefined);
    assert.equal(recentEntry.headers, undefined);
  });
});

describe("Phase 5.5: End-to-End Native Messaging Host Subprocess & Installer Plan", () => {
  it("handles PING, DRY_RUN_REQUEST, and oversize FRAME_TOO_LARGE over real stdio pipes", async () => {
    const child = spawn(process.execPath, [path.join(ROOT, "bridge", "host.mjs")], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PATH: "" },
    });

    const responses = [];
    const pushOut = createFrameDecoder((msg) => responses.push(msg));
    child.stdout.on("data", pushOut);

    const waitForCount = (n) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${n} responses (got ${responses.length})`)), 5000);
      const check = () => {
        if (responses.length >= n) {
          clearTimeout(timer);
          resolve();
        } else {
          setTimeout(check, 20);
        }
      };
      check();
    });

    try {
      // 1. PING
      child.stdin.write(encodeFrame({ type: "PING", requestId: "p1" }));
      await waitForCount(1);
      assert.equal(responses[0].type, "PONG");
      assert.equal(responses[0].requestId, "p1");

      // 2. DRY_RUN_REQUEST with key -> redacted
      child.stdin.write(encodeFrame({
        type: "DRY_RUN_REQUEST",
        requestId: "d1",
        url: "https://example.com/stream.m3u8",
        keyMaterial: "00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100",
      }));
      await waitForCount(2);
      assert.equal(responses[1].ok, true);
      assert.equal(responses[1].dryRun, true);
      assert.equal(JSON.stringify(responses[1]).includes("ffeeddccbbaa99887766554433221100"), false);

      // 3. Oversize frame (> MAX_FRAME_BYTES) -> FRAME_TOO_LARGE
      const bigHeader = Buffer.alloc(4);
      bigHeader.writeUInt32LE(MAX_FRAME_BYTES + 16, 0);
      child.stdin.write(bigHeader);
      await waitForCount(3);
      assert.equal(responses[2].type, "ERROR");
      assert.equal(responses[2].code, "FRAME_TOO_LARGE");
    } finally {
      child.stdin.end();
      await new Promise((resolve) => child.on("close", resolve));
    }
  });

  it("computes valid install plans for Windows, macOS, and Linux and validates Chrome ID", () => {
    assert.throws(
      () => computeInstallPlan({ chromeId: "bad-id", browser: "chrome", uninstall: false }),
      /32-character-extension-id/
    );

    const winPlan = computeInstallPlan(
      { chromeId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", browser: "all", uninstall: false },
      { platform: "win32", homedir: "C:\\Users\\test", localAppData: "C:\\Users\\test\\AppData\\Local" }
    );
    assert.equal(winPlan.manifests.length, 2);
    assert.equal(winPlan.registryKeys.length, 3);
    assert.ok(winPlan.launcherPath.endsWith("megagrab-host.cmd"));

    const linuxPlan = computeInstallPlan(
      { chromeId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", browser: "firefox", uninstall: false },
      { platform: "linux", homedir: "/home/test" }
    );
    assert.equal(linuxPlan.manifests.length, 1);
    assert.deepEqual(linuxPlan.manifests[0].content.allowed_extensions, ["mega-grab@mega-grab.local"]);
  });
});

describe("Phase 5.6: Process Manager Spawn Hygiene, Output Verification & HTTP Companion", () => {
  it("sets cwd to saveDir, prepends binDir to PATH, verifies output, and cleans intermediates", async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mg-phaseA-"));
    const binDir = path.join(tmpBase, "bin");
    const saveDir = path.join(tmpBase, "out");
    fs.mkdirSync(binDir, { recursive: true });
    const fakeBin = path.join(binDir, process.platform === "win32" ? "N_m3u8DL-RE.exe" : "N_m3u8DL-RE");
    fs.writeFileSync(fakeBin, "stub");

    const okMock = path.join(tmpBase, "ok-writer.mjs");
    fs.writeFileSync(
      okMock,
      'import fs from "node:fs"; fs.writeFileSync("video.mp4", "0123456789"); fs.writeFileSync("raw.m3u8", "#EXTM3U");'
    );
    const emptyMock = path.join(tmpBase, "empty.mjs");
    fs.writeFileSync(emptyMock, 'console.log("INFO: Nothing to download");');

    let capturedOpts = null;
    try {
      // 1. Verify cwd + PATH + intermediate cleanup + DONE
      const pmOk = createProcessManager({
        env: { PATH: "" },
        binDir,
        defaultSaveDir: saveDir,
        tmpRoot: path.join(tmpBase, "tmp"),
        verifyOutput: true,
        spawnFn: (_bin, _args, opts) => {
          capturedOpts = opts;
          return spawn(process.execPath, [okMock], opts);
        },
      });

      const okEvents = [];
      await new Promise((resolve) => {
        pmOk.spawnDownload({ taskId: "t_ok", url: "https://example.com/a.m3u8", saveName: "video" }, (ev) => {
          okEvents.push(ev);
          if (ev.type === "DONE" || ev.type === "ERROR") resolve();
        });
      });

      assert.equal(capturedOpts.cwd, saveDir);
      const pathKey = Object.keys(capturedOpts.env).find((k) => k.toLowerCase() === "path");
      assert.ok(String(capturedOpts.env[pathKey]).includes(binDir));
      const doneEv = okEvents.find((e) => e.type === "DONE");
      assert.ok(doneEv);
      assert.equal(doneEv.fileName, "video.mp4");
      assert.equal(fs.existsSync(path.join(saveDir, "raw.m3u8")), false);

      // 2. Verify NO_MEDIA_PRODUCED when exit 0 writes no media file
      const emptyDir = path.join(tmpBase, "empty-out");
      const pmEmpty = createProcessManager({
        env: { PATH: "" },
        binDir,
        defaultSaveDir: emptyDir,
        tmpRoot: path.join(tmpBase, "tmp2"),
        verifyOutput: true,
        spawnFn: (_bin, _args, opts) => spawn(process.execPath, [emptyMock], opts),
      });

      const emptyEvents = [];
      await new Promise((resolve) => {
        pmEmpty.spawnDownload({ taskId: "t_empty", url: "https://example.com/b.m3u8" }, (ev) => {
          emptyEvents.push(ev);
          if (ev.type === "DONE" || ev.type === "ERROR") resolve();
        });
      });

      const errEv = emptyEvents.find((e) => e.type === "ERROR");
      assert.ok(errEv);
      assert.equal(errEv.code, "NO_MEDIA_PRODUCED");
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("serves HTTP companion /status, enforces extension origin CORS, and polls /download/status", async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mg-http-"));
    const fakeBin = path.join(tmpBase, process.platform === "win32" ? "N_m3u8DL-RE.exe" : "N_m3u8DL-RE");
    fs.writeFileSync(fakeBin, "stub");
    const quickMock = path.join(tmpBase, "quick.mjs");
    fs.writeFileSync(quickMock, 'setTimeout(() => { console.log("Vid 1080p | 100.00% | 9.0MB/s | 00:00:00"); }, 60);');

    const pm = createProcessManager({
      env: { N_M3U8DL_RE_PATH: fakeBin, PATH: "" },
      binDir: tmpBase,
      defaultSaveDir: path.join(tmpBase, "out"),
      tmpRoot: path.join(tmpBase, "tmp"),
      spawnFn: (_bin, _args, opts) => spawn(process.execPath, [quickMock], opts),
    });
    const { server } = createHttpServer(pm, { port: 0, token: "test-tok" });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const extOrigin = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    try {
      // 1. Extension Origin allowed on /status with CORS header
      const stRes = await fetch(`${base}/status`, { headers: { Origin: extOrigin } });
      assert.equal(stRes.status, 200);
      assert.equal(stRes.headers.get("access-control-allow-origin"), extOrigin);
      const stBody = await stRes.json();
      assert.equal(stBody.status, "ok");
      assert.equal(stBody.binaryFound, true);

      // 2. Arbitrary web origin rejected on POST /download
      const badRes = await fetch(`${base}/download`, {
        method: "POST",
        headers: { Origin: "https://evil.example.com", "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/a.m3u8" }),
      });
      assert.equal(badRes.status, 403);

      // 3. Extension Origin accepted on POST /download and pollable via GET /download/status
      const dlRes = await fetch(`${base}/download`, {
        method: "POST",
        headers: { Origin: extOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: "http_t1", url: "https://example.com/a.m3u8", saveName: "clip" }),
      });
      assert.equal(dlRes.status, 200);
      const dlBody = await dlRes.json();
      assert.equal(dlBody.ok, true);
      assert.equal(dlBody.taskId, "http_t1");

      let finalStatus = null;
      for (let i = 0; i < 30; i++) {
        const pollRes = await fetch(`${base}/download/status?id=http_t1`, { headers: { Origin: extOrigin } });
        const pollBody = await pollRes.json();
        if (pollBody.state === "done" || pollBody.state === "error") {
          finalStatus = pollBody;
          break;
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.ok(finalStatus);
      assert.equal(finalStatus.state, "done");
      assert.equal(finalStatus.percent, 100);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("supports preroll detection, service/title/episode helpers, MKV+mkvmerge args, and MKV intermediate cleanup", () => {
    assert.equal(isPrerollUrl("https://cdn.example.com/ads/preroll-intro.m3u8"), true);
    assert.equal(isPrerollUrl("https://cdn.example.com/content/episode1.m3u8"), false);

    assert.equal(detectServiceName("https://www.youtube.com/watch?v=123"), "YouTube");
    assert.equal(detectServiceName("https://learn.coursera.org/lecture/1"), "Coursera");
    assert.equal(detectServiceName("https://video.myacademy.org/lesson"), "Myacademy");

    assert.equal(extractEpisodeTag("Show Name S1E3 - Pilot"), "S01E03");
    assert.equal(extractEpisodeTag("Documentary Season 2 Episode 11"), "S02E11");
    assert.equal(extractEpisodeTag("Standalone Movie"), "");

    assert.equal(cleanMediaTitle("Intro to Rust | YouTube", "YouTube"), "Intro to Rust");
    assert.equal(cleanMediaTitle("Lecture 04 - Watch Online", "Coursera"), "Lecture 04");

    const mkvArgs = buildN_m3u8DLArgs(
      {
        url: "https://cdn.example.com/master.m3u8",
        saveName: "lecture_04",
        options: {
          muxFormat: "mkv",
          downloadAllAudio: true,
          downloadSubtitles: true,
          subFormat: "SRT",
        },
      },
      { hasFfmpeg: true, hasMkvmerge: true }
    );
    assert.ok(mkvArgs.includes("-sa") && mkvArgs.includes("for=all"));
    assert.ok(mkvArgs.includes("--sub-format") && mkvArgs.includes("SRT"));
    assert.ok(mkvArgs.includes("-M") && mkvArgs.includes("format=mkv:muxer=mkvmerge"));

    // organizeByService + preroll flag in dryRunDownload
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mg-org-"));
    try {
      const pm = createProcessManager({
        env: { PATH: "" },
        binDir: tmpBase,
        defaultSaveDir: path.join(tmpBase, "downloads"),
      });
      const dry = pm.dryRunDownload({
        url: "https://cdn.example.com/ssai/bumper.m3u8",
        pageUrl: "https://vimeo.com/123456",
        pageTitle: "Short Film | Vimeo",
        options: { organizeByService: true },
      });
      assert.equal(dry.isPreroll, true);
      assert.equal(dry.saveDir, path.join(tmpBase, "downloads", "Vimeo", "Short Film"));

      // cleanIntermediates removes .mp4/.m4a when a non-empty .mkv exists
      const mkvDir = path.join(tmpBase, "mkv-clean");
      fs.mkdirSync(mkvDir, { recursive: true });
      fs.writeFileSync(path.join(mkvDir, "movie.mkv"), "mkv-bytes");
      fs.writeFileSync(path.join(mkvDir, "movie.mp4"), "temp-video");
      fs.writeFileSync(path.join(mkvDir, "movie.m4a"), "temp-audio");
      fs.writeFileSync(path.join(mkvDir, "meta.json"), "{}");
      cleanIntermediates(mkvDir);
      assert.equal(fs.existsSync(path.join(mkvDir, "movie.mkv")), true);
      assert.equal(fs.existsSync(path.join(mkvDir, "movie.mp4")), false);
      assert.equal(fs.existsSync(path.join(mkvDir, "movie.m4a")), false);
      assert.equal(fs.existsSync(path.join(mkvDir, "meta.json")), false);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("installs tools via /tools/install and reports progress on /tools/install/status", async () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "mg-inst-"));
    const binDir = path.join(tmpBase, "bin");
    const binName = process.platform === "win32" ? "N_m3u8DL-RE.exe" : "N_m3u8DL-RE";

    const installer = createToolInstaller({
      binDir,
      resolveFn: async () => ({
        url: "https://example.invalid/re.zip",
        filename: "re.zip",
        binary: binName,
      }),
      fetchBuf: async (_url, _headers, onProgress) => {
        onProgress?.(100, 10, 10);
        return Buffer.from("fake-zip");
      },
      extractFn: async (_archive, destDir) => {
        fs.writeFileSync(path.join(destDir, binName), "installed-binary");
      },
    });

    const pm = createProcessManager({
      env: { PATH: "" },
      binDir,
      spawnFn: () => { throw new Error("unused"); },
    });
    const { server } = createHttpServer(pm, { port: 0, token: "tok", toolInstaller: installer });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const extOrigin = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    try {
      const startRes = await fetch(`${base}/tools/install`, {
        method: "POST",
        headers: { Origin: extOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ tool: "downloader" }),
      });
      assert.equal(startRes.status, 202);

      let finalSt = null;
      for (let i = 0; i < 30; i++) {
        const stRes = await fetch(`${base}/tools/install/status?tool=downloader`, { headers: { Origin: extOrigin } });
        const stBody = await stRes.json();
        if (stBody.state === "done" || stBody.state === "error") {
          finalSt = stBody;
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.ok(finalSt);
      assert.equal(finalSt.state, "done");
      assert.equal(finalSt.progress, 100);
      assert.equal(fs.existsSync(path.join(binDir, binName)), true);

      const testRes = await fetch(`${base}/tools/test`, {
        method: "POST",
        headers: { Origin: extOrigin, "Content-Type": "application/json" },
        body: JSON.stringify({ tool: "downloader" }),
      });
      assert.equal(testRes.status, 200);
      const testBody = await testRes.json();
      assert.equal(testBody.found, true);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});
