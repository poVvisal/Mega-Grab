/**
 * Mega Grab Bridge — Chrome/Firefox Native Messaging 4-Byte Framing
 *
 * Implements the official WebExtensions Native Messaging wire format:
 *   [4-byte UInt32LE payload length][UTF-8 JSON payload]
 * Enforces `MAX_FRAME_BYTES = 1048576` (1 MiB) on both decode and encode.
 */

export const MAX_FRAME_BYTES = 1048576;

export function makeFrameTooLargeError(byteLength) {
  const payload = {
    type: "ERROR",
    code: "FRAME_TOO_LARGE",
    message: `Native message frame (${byteLength} bytes) exceeds MAX_FRAME_BYTES (${MAX_FRAME_BYTES})`,
  };
  const err = new Error(payload.message);
  err.code = "FRAME_TOO_LARGE";
  err.payload = payload;
  return err;
}

export function encodeFrame(obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  if (body.length > MAX_FRAME_BYTES) {
    throw makeFrameTooLargeError(body.length);
  }
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

export function writeNativeMessage(stream, obj) {
  let frame;
  try {
    frame = encodeFrame(obj);
  } catch (err) {
    if (err?.code === "FRAME_TOO_LARGE" && err.payload) {
      frame = encodeFrame(err.payload);
    } else {
      throw err;
    }
  }
  stream.write(frame);
}

/**
 * Stateful streaming frame decoder for Native Messaging `stdin`.
 * Handles arbitrary chunk splits, coalesced frames, invalid JSON, and oversize
 * headers (`> MAX_FRAME_BYTES`), reporting structured `{ type: "ERROR", code }`
 * objects via `onError`.
 */
export function createFrameDecoder(onMessage, onError) {
  let buffer = Buffer.alloc(0);
  let halted = false;

  return function pushChunk(chunk) {
    if (halted || !chunk || chunk.length === 0) return;
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    buffer = buffer.length === 0 ? part : Buffer.concat([buffer, part]);

    while (!halted && buffer.length >= 4) {
      const msgLen = buffer.readUInt32LE(0);
      if (msgLen === 0) {
        buffer = buffer.subarray(4);
        continue;
      }
      if (msgLen > MAX_FRAME_BYTES) {
        halted = true;
        buffer = Buffer.alloc(0);
        onError?.({
          type: "ERROR",
          code: "FRAME_TOO_LARGE",
          message: `Incoming native frame (${msgLen} bytes) exceeds MAX_FRAME_BYTES (${MAX_FRAME_BYTES})`,
        });
        return;
      }
      if (buffer.length < 4 + msgLen) {
        return;
      }
      const rawJson = buffer.subarray(4, 4 + msgLen).toString("utf8");
      buffer = buffer.subarray(4 + msgLen);
      let parsed;
      try {
        parsed = JSON.parse(rawJson);
      } catch (err) {
        onError?.({
          type: "ERROR",
          code: "INVALID_JSON",
          message: `Invalid JSON frame: ${err?.message || "parse error"}`,
        });
        continue;
      }
      onMessage?.(parsed);
    }
  };
}
