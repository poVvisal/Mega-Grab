/**
 * Firefox MV2 compatibility shim for Chrome MV3-style `chrome.*` API calls.
 *
 * 1. Promise bridge: In Firefox MV2, `browser.*` returns Promises while `chrome.*`
 *    is callback-only (returning `undefined` without a callback). This shim
 *    forwards callback-less `chrome.*` calls to `browser.*` while preserving
 *    callback-style invocations.
 * 2. DNR enums: Firefox's `declarativeNetRequest` uses plain strings and omits
 *    Chrome's enum objects (`RuleActionType`, `HeaderOperation`, `ResourceType`,
 *    `DomainType`, `RequestMethod`), which bundled YouTube Downloader reads on
 *    startup. This shim defines them (falling back to a Proxy if Firefox seals
 *    the native namespace object).
 */
(() => {
  "use strict";

  const b = globalThis.browser;
  const c = globalThis.chrome;
  if (!b || !c || b === c) return;

  const SHIM_GUARD = Symbol.for("lgh:firefox-chrome-shim");
  if (globalThis[SHIM_GUARD]) return;
  globalThis[SHIM_GUARD] = true;

  function defineOrAssign(obj, key, value) {
    try {
      obj[key] = value;
      if (obj[key] === value) return true;
    } catch {}
    try {
      Object.defineProperty(obj, key, {
        value,
        configurable: true,
        writable: true,
      });
      return obj[key] === value;
    } catch {
      return false;
    }
  }

  function wrapMethod(cObj, bObj, name) {
    if (!cObj || !bObj) return;
    const cFn = cObj[name];
    const bFn = bObj[name];
    if (typeof cFn !== "function" || typeof bFn !== "function") return;

    const wrapped = function (...args) {
      if (args.length > 0 && typeof args[args.length - 1] === "function") {
        return cFn.apply(cObj, args);
      }
      return bFn.apply(bObj, args);
    };

    defineOrAssign(cObj, name, wrapped);
  }

  wrapMethod(c.runtime, b.runtime, "sendMessage");

  for (const fn of ["sendMessage", "query", "create", "get", "update", "reload", "remove"]) {
    wrapMethod(c.tabs, b.tabs, fn);
  }

  for (const area of ["local", "sync", "session"]) {
    for (const fn of ["get", "set", "remove", "clear"]) {
      wrapMethod(c.storage?.[area], b.storage?.[area], fn);
    }
  }

  for (const fn of ["download", "search", "cancel", "erase", "open", "show"]) {
    wrapMethod(c.downloads, b.downloads, fn);
  }

  for (const fn of ["get", "getAll", "clear", "clearAll"]) {
    wrapMethod(c.alarms, b.alarms, fn);
  }

  for (const fn of ["contains", "getAll", "request", "remove"]) {
    wrapMethod(c.permissions, b.permissions, fn);
  }

  // Polyfill Chrome's declarativeNetRequest enum constants missing in Firefox
  const DNR_ENUMS = {
    RuleActionType: {
      BLOCK: "block",
      REDIRECT: "redirect",
      ALLOW: "allow",
      UPGRADE_SCHEME: "upgradeScheme",
      MODIFY_HEADERS: "modifyHeaders",
      ALLOW_ALL_REQUESTS: "allowAllRequests",
    },
    HeaderOperation: {
      APPEND: "append",
      SET: "set",
      REMOVE: "remove",
    },
    ResourceType: {
      MAIN_FRAME: "main_frame",
      SUB_FRAME: "sub_frame",
      STYLESHEET: "stylesheet",
      SCRIPT: "script",
      IMAGE: "image",
      FONT: "font",
      OBJECT: "object",
      XMLHTTPREQUEST: "xmlhttprequest",
      PING: "ping",
      CSP_REPORT: "csp_report",
      MEDIA: "media",
      WEBSOCKET: "websocket",
      WEBTRANSPORT: "webtransport",
      WEBBUNDLE: "webbundle",
      OTHER: "other",
    },
    DomainType: {
      FIRST_PARTY: "firstParty",
      THIRD_PARTY: "thirdParty",
    },
    RequestMethod: {
      CONNECT: "connect",
      DELETE: "delete",
      GET: "get",
      HEAD: "head",
      OPTIONS: "options",
      OTHER: "other",
      PATCH: "patch",
      POST: "post",
      PUT: "put",
    },
  };

  if (c.declarativeNetRequest && b.declarativeNetRequest) {
    for (const fn of ["getSessionRules", "updateSessionRules", "getDynamicRules", "updateDynamicRules"]) {
      wrapMethod(c.declarativeNetRequest, b.declarativeNetRequest, fn);
    }

    let allAttached = true;
    for (const [enumName, enumMap] of Object.entries(DNR_ENUMS)) {
      if (!c.declarativeNetRequest[enumName]) {
        if (!defineOrAssign(c.declarativeNetRequest, enumName, enumMap)) {
          allAttached = false;
        }
      }
      if (!b.declarativeNetRequest[enumName]) {
        defineOrAssign(b.declarativeNetRequest, enumName, enumMap);
      }
    }

    if (!allAttached) {
      const origDnr = c.declarativeNetRequest;
      const bDnr = b.declarativeNetRequest;
      const dnrProxy = new Proxy({}, {
        get(_unused, prop) {
          if (typeof prop === "string" && Object.hasOwn(DNR_ENUMS, prop) && !origDnr[prop]) {
            return DNR_ENUMS[prop];
          }
          const val = origDnr[prop];
          if (typeof val === "function") {
            const bVal = bDnr[prop];
            return function (...args) {
              if (args.length > 0 && typeof args[args.length - 1] === "function") {
                return val.apply(origDnr, args);
              }
              return typeof bVal === "function" ? bVal.apply(bDnr, args) : val.apply(origDnr, args);
            };
          }
          return val;
        },
        has(_unused, prop) {
          return (typeof prop === "string" && Object.hasOwn(DNR_ENUMS, prop)) || prop in origDnr;
        },
      });
      defineOrAssign(c, "declarativeNetRequest", dnrProxy);
    }
  }
})();
