// bridge/cdm-sidecar.mjs — local-only, never bundled into dist/
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PY_HELPER = path.join(__dirname, "py-extract-keys.py");

/**
 * Load the Widevine device descriptor from the environment.
 * Expects WIDEVINE_DEVICE_WVD=/absolute/path/to/device.wvd
 */
export async function loadDevice() {
  const wvdPath = process.env.WIDEVINE_DEVICE_WVD;
  if (!wvdPath) {
    throw new Error(
      "WIDEVINE_DEVICE_WVD is not set. Point it at your .wvd file before starting the host."
    );
  }
  return { wvdPath };
}

/**
 * Extract KID:KEY pairs from a base64-encoded license response.
 *
 * Delegates to py-extract-keys.py, which uses pywidevine:
 *   cdm.parse_license(session_id, licence_bytes)
 *   cdm.get_keys(session_id) → [{kid, key}, …]
 *
 * Returns [{ kid, key }, …] with lowercase hex strings.
 */
export async function extractKeys(licenseB64, device) {
  const licenseBytes = Buffer.from(licenseB64, "base64");

  const { stdout } = await execFileAsync(
    "python3",
    [PY_HELPER, device.wvdPath],
    {
      input: licenseBytes,
      maxBuffer: 10 * 1024 * 1024, // 10 MB — generous for license payloads
      timeout: 30_000,             // 30 s hard timeout
    }
  );

  return stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [kid, key] = line.split(":");
      return {
        kid: kid.toLowerCase(),
        key: key.toLowerCase(),
      };
    });
}