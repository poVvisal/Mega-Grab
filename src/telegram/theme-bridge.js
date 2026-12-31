(() => {
  "use strict";

  const THEME_KEY = "lgh_theme";
  const LEGACY_THEME_KEY = "tmd_theme";
  const SETTINGS_KEY = "lgh_settings";
  const api = globalThis.browser ?? globalThis.chrome;
  const root = document.documentElement;

  const applyOrganizeFolders = (settings) => {
    const enabled = settings?.organizeFolders !== false;
    root.dataset.lghOrganizeFolders = enabled ? "true" : "false";
  };
  applyOrganizeFolders(null);

  const isValidTheme = (value) => value === "light" || value === "dark";
  const getSystemTheme = () =>
    window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";

  const applyTheme = (theme) => {
    const resolved = isValidTheme(theme) ? theme : getSystemTheme();
    if (root.dataset.lghTheme !== resolved) {
      root.dataset.lghTheme = resolved;
    }
    if (root.dataset.tmdTheme !== resolved) {
      root.dataset.tmdTheme = resolved;
    }
    window.dispatchEvent(new CustomEvent("tmd:theme-changed", { detail: { theme: resolved } }));
  };

  // Apply system preference immediately before async storage resolves.
  if (!isValidTheme(root.dataset.lghTheme)) {
    applyTheme(getSystemTheme());
  }

  const readStoredTheme = async () => {
    try {
      const data = await api?.storage?.local?.get([THEME_KEY, LEGACY_THEME_KEY, SETTINGS_KEY]);
      if (isValidTheme(data?.[THEME_KEY])) {
        applyTheme(data[THEME_KEY]);
      } else if (isValidTheme(data?.[LEGACY_THEME_KEY])) {
        applyTheme(data[LEGACY_THEME_KEY]);
        api?.storage?.local?.set({ [THEME_KEY]: data[LEGACY_THEME_KEY] })?.catch?.(() => {});
      }
      applyOrganizeFolders(data?.[SETTINGS_KEY]);
    } catch {
      // Ignore storage access errors.
    }
  };

  readStoredTheme();

  api?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes?.[THEME_KEY]) {
      const next = changes[THEME_KEY].newValue;
      applyTheme(isValidTheme(next) ? next : getSystemTheme());
    }
    if (changes?.[SETTINGS_KEY]) {
      applyOrganizeFolders(changes[SETTINGS_KEY].newValue);
    }
  });

  window.addEventListener("tmd:register-download-route", (event) => {
    const detail = event?.detail || {};
    const ack = () => {
      if (detail.routeId) {
        window.dispatchEvent(new CustomEvent("tmd:download-route-ack", { detail: { routeId: detail.routeId } }));
      }
    };
    try {
      api?.runtime?.sendMessage({
        type: "lgh:register-download-route",
        url: detail.url || "",
        fileName: detail.fileName || "",
        folder: detail.folder || "",
      })?.then?.(ack, ack);
    } catch {
      ack();
    }
  });

  window.addEventListener("tmd:set-theme", (event) => {
    const next = event?.detail?.theme;
    if (!isValidTheme(next)) return;
    applyTheme(next);
    try {
      api?.storage?.local?.set({ [THEME_KEY]: next })?.catch?.(() => {});
    } catch {
      // Ignore storage errors.
    }
  });

  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", async () => {
    try {
      const data = await api?.storage?.local?.get(THEME_KEY);
      if (!isValidTheme(data?.[THEME_KEY])) {
        applyTheme(getSystemTheme());
      }
    } catch {
      // Ignore storage errors.
    }
  });
})();
