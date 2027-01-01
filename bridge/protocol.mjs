/**
 * Mega Grab Bridge — ESM Protocol Re-Export
 *
 * Imports the single-source-of-truth browser/Node protocol module
 * (`src/shared/bridge-protocol.js`) with zero duplication.
 */

import "../src/shared/bridge-protocol.js";

export const PROTO = globalThis.__LGH_BRIDGE_PROTO__;

export const {
  BRIDGE_HOST_NAME,
  PROTOCOL_VERSION,
  BRIDGE_SETUP_URL,
  MSG_TYPES,
  sanitizeSaveName,
  toSafeSaveName,
  normalizeKeyMaterial,
  keyLines,
  sanitizeHeaders,
  validateDownloadRequest,
  buildN_m3u8DLArgs,
  redactArgs,
  collectTaskSecrets,
  redactString,
  shellQuote,
  formatShellCommand,
  parseProgressLine,
  stripSecretsFromRecord,
  isPrerollUrl,
  detectServiceName,
  extractEpisodeTag,
  cleanMediaTitle,
} = PROTO;
