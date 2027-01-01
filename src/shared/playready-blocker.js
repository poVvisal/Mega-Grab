// src/shared/playready-blocker.js — MAIN world
// Hooks requestMediaKeySystemAccess and rejects PlayReady key systems
// so streaming sites fall back to Widevine where the .wvd can intercept.

(function () {
  "use strict";

  const PLAYREADY_KEY_SYSTEMS = [
    "com.microsoft.playready.recommendation",
    "com.microsoft.playready.recommendation.3000",
    "com.microsoft.playready.hardware",
    "com.microsoft.playready",
    "com.youtube.playready",
  ];

  const original = navigator.requestMediaKeySystemAccess;
  if (typeof original !== "function") return;

  navigator.requestMediaKeySystemAccess = function (keySystem, configs) {
    if (PLAYREADY_KEY_SYSTEMS.includes(keySystem)) {
      return Promise.reject(
        new DOMException(
          "PlayReady blocked by Mega-Grab (fallback to Widevine)",
          "NotSupportedError"
        )
      );
    }
    return original.call(this, keySystem, configs);
  };
})();