// bridge/test-host.mjs — sends a framed PING to the host and reads the framed reply
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const hostCmd = process.platform === "win32"
  ? join(__dirname, "run-host.bat")
  : join(__dirname, "run-host.sh");

const child = spawn(hostCmd, [], {
  stdio: ["pipe", "pipe", "pipe"],
  shell: process.platform === "win32",
});

// --- send framed PING ---
const msg = JSON.stringify({ type: "PING" });
const payload = Buffer.from(msg, "utf8");
const len = Buffer.alloc(4);
len.writeUInt32LE(payload.length, 0);
child.stdin.write(len);
child.stdin.write(payload);

// --- read framed response ---
let acc = Buffer.alloc(0);
child.stdout.on("data", (d) => (acc = Buffer.concat([acc, d])));
child.stderr.on("data", (d) => process.stderr.write("[host stderr] " + d));

const timer = setTimeout(() => {
  console.log("Timed out. Raw stdout bytes:", acc.length, acc.toString("hex"));
  child.kill();
  process.exit(1);
}, 5000);

child.stdout.on("data", () => {
  if (acc.length < 4) return;
  const n = acc.readUInt32LE(0);
  if (acc.length < 4 + n) return;
  clearTimeout(timer);
  const body = acc.slice(4, 4 + n).toString("utf8");
  console.log("Response:", body);
  child.kill();
  process.exit(0);
});