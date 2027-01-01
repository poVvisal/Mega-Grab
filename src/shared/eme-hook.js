// src/shared/eme-hook.js — MAIN world
// Hooks MediaKeySession.prototype.update and EventTarget.prototype.addEventListener
// to capture Widevine license challenges and responses.

(function () {
  if (typeof MediaKeySession === "undefined") return;

  const proxy = (object, method, handler) => {
    const original = object[method];
    if (typeof original !== "function") return;
    Object.defineProperty(object, method, {
      value: new Proxy(original, { apply: handler }),
      configurable: true,
      writable: true,
    });
  };

  const b64 = {
    encode: (b) => btoa(String.fromCharCode(...new Uint8Array(b))),
    decode: (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  };

  // Hook license response: MediaKeySession.update(response)
  proxy(MediaKeySession.prototype, "update", async (target, thisArg, args) => {
    if (thisArg == null || !(thisArg instanceof MediaKeySession)) {
      return target.apply(thisArg, args);
    }

    const license = args[0];
    if (license && license.byteLength > 0) {
      window.postMessage(
        {
          source: "lgh-eme-hook",
          type: "LGH_LICENSE_RESPONSE",
          payload: b64.encode(license),
          timestamp: Date.now(),
        },
        "*"
      );
    }

    return target.apply(thisArg, args);
  });

  // Hook challenge: MediaKeyMessageEvent on MediaKeySession
  proxy(EventTarget.prototype, "addEventListener", (target, thisArg, args) => {
    const [type, listener] = args;
    if (
      thisArg == null ||
      !(thisArg instanceof MediaKeySession) ||
      typeof MediaKeyMessageEvent === "undefined" ||
      type !== "message" ||
      !listener
    ) {
      return target.apply(thisArg, args);
    }

    args[1] = async function (event) {
      if (
        event instanceof MediaKeyMessageEvent &&
        event.isTrusted &&
        event.message.byteLength > 2
      ) {
        window.postMessage(
          {
            source: "lgh-eme-hook",
            type: "LGH_LICENSE_CHALLENGE",
            payload: b64.encode(event.message),
            messageType: event.messageType,
            timestamp: Date.now(),
          },
          "*"
        );
      }

      if (listener.handleEvent) {
        listener.handleEvent.call(listener, event);
      } else {
        listener.call(this, event);
      }
    };

    return target.apply(thisArg, args);
  });
})();