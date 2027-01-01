// bridge/cdm-sidecar.mjs — local-only; never bundled into dist/
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function loadDevice() {
  const wvdPath = process.env.WIDEVINE_DEVICE_WVD;
  if (!wvdPath) {
    throw new Error("WIDEVINE_DEVICE_WVD is not set");
  }
  await readFile(wvdPath); // readability check only; parsing is handled by Python
  return { wvdPath };
}

export async function extractKeys(licenseB64, device) {
  return new Promise((resolve, reject) => {
    const py = spawn("python3", [join(__dirname, "py-extract-keys.py"), device.wvdPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    py.stdout.on("data", (d) => (stdout += d.toString()));
    py.stderr.on("data", (d) => (stderr += d.toString()));

    py.on("error", (err) => reject(err));

    py.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`py-extract-keys exited ${code}: ${stderr.slice(-500)}`));
        return;
      }
      const keys = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && l.includes(":"))
        .map((l) => {
          const [kid, key] = l.split(":", 2);
          return { kid: kid.toLowerCase(), key: key.toLowerCase() };
        });
      if (keys.length === 0) {
        reject(new Error(`No keys extracted. Python stderr:\n${stderr.slice(-1000)}`));
        return;
      }
      resolve(keys);
    });

    py.stdin.write(licenseB64);
    py.stdin.end();
  });
}