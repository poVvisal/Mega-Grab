/**
 * Telegram Media Downloader — WebA (/a/) Floating Multi-Select & Context Menu Module
 *
 * 1. Detects selected messages on WebA reliably (class + checkbox + select-control fallbacks)
 * 2. Shows a floating glass "Download Selected (N)" bar directly on the main HTML whenever
 *    1+ media messages are selected (no dependency on WebA's hashed toolbar classes)
 * 3. Also injects "Download" / "Download Selected (N)" into WebA's #portals context menu
 * 4. Resolves direct DOM/progressive URLs or briefly opens #MediaViewer per unloaded item,
 *    routing everything into content.js's shared floating Downloads queue
 */
(function () {
  "use strict";

  const INIT_GUARD = Symbol.for("tel-downloader:weba-batch-initialized");
  if (window[INIT_GUARD]) return;
  window[INIT_GUARD] = true;

  const bridge = window[Symbol.for("tel-downloader:bridge")];
  if (!bridge || !bridge.isWebA) return;

  const logger = bridge.logger || {
    info: (msg) => console.log("[Tel Download WebA]", msg),
    error: (msg) => console.error("[Tel Download WebA]", msg),
  };

  const NATIVE_DOWNLOAD_LABELS = new Set([
    "download",
    "save",
    "save as",
    "save as...",
    "save to downloads",
    "下载",
    "下載",
    "保存",
    "скачать",
    "сохранить",
  ]);

  const DOWNLOAD_SVG =
    window.__LGH_UI__?.lucideIcon?.("download", 15, 2.1) ||
    '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>';

  let lastContextMessage = null;
  let lastContextAt = 0;
  let batchRunning = false;
  let batchStatusText = "";
  let floatingBarEl = null;
  let floatingBtnEl = null;
  let inlineBtnEl = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const getMessageId = (el) =>
    el?.getAttribute?.("data-message-id") ||
    el?.id?.replace(/^message-?/i, "") ||
    "";

  const findMessageElement = (node) =>
    node?.closest?.('[data-message-id], .Message, .message-list-item') || null;

  const isSelectControlChecked = (ctrl) => {
    if (!ctrl || !(ctrl instanceof Element)) return false;
    if (
      ctrl.classList.contains("is-selected") ||
      ctrl.classList.contains("selected") ||
      ctrl.classList.contains("checked")
    ) {
      return true;
    }
    if (ctrl.querySelector('input[type="checkbox"]:checked')) return true;
    const checkIcon = ctrl.querySelector('.icon-check, [class*="icon-check"]');
    if (checkIcon) {
      const style = getComputedStyle(checkIcon);
      if (style.opacity !== "0" && style.visibility !== "hidden" && style.display !== "none") {
        return true;
      }
    }
    const inner = ctrl.querySelector('[class*="check"], .Checkbox-main, span, i');
    if (inner) {
      const style = getComputedStyle(inner);
      if (style.opacity !== "0" && style.visibility !== "hidden" && style.display !== "none") {
        if (inner.className && /\b(checked|selected|active)\b/i.test(String(inner.className))) return true;
      }
    }
    return false;
  };

  const getSelectedMessages = () => {
    const found = new Set();

    // Strategy 1: Standard & hashed WebA selection classes (including restricted/protected chats)
    for (const el of document.querySelectorAll(
      '.Message.is-selected, .Message.selected, [data-message-id].is-selected, [data-message-id].selected, .message-list-item.is-selected, .message-list-item.selected, [data-message-id][class*="selected"]'
    )) {
      const msg = findMessageElement(el) || el;
      if (msg) found.add(msg);
    }

    // Strategy 2: Checked select-control indicators (fallback only if Strategy 1 found none)
    if (found.size === 0) {
      for (const ctrl of document.querySelectorAll(
        '.message-select-control, [class*="message-select-control"], [class*="select-control"], .Message input[type="checkbox"]:checked, [data-message-id] input[type="checkbox"]:checked'
      )) {
        if (ctrl.matches('input[type="checkbox"]:checked') || isSelectControlChecked(ctrl)) {
          const msg = findMessageElement(ctrl);
          if (msg) found.add(msg);
        }
      }
    }

    // Strategy 3: Restricted-group fallback — scan visible messages with active check icons
    if (found.size === 0) {
      for (const icon of document.querySelectorAll(
        '[data-message-id] .icon-check, .Message .icon-check, [data-message-id] [class*="icon-check"]'
      )) {
        if (icon.closest('.MessageMeta, .message-outgoing-status, .Reactions, .ReactionButton')) continue;
        const msg = findMessageElement(icon);
        if (msg) found.add(msg);
      }
    }

    // Dedupe by data-message-id and preserve DOM order
    const seenIds = new Set();
    const out = [];
    for (const el of found) {
      const id = getMessageId(el);
      if (id && seenIds.has(id)) continue;
      if (id) seenIds.add(id);
      out.push(el);
    }
    return out;
  };

  const isVideoMessage = (el) =>
    Boolean(
      el?.querySelector(
        'video, .Video, .video-duration, .message-media-duration, .message-video, .round-video, .RoundVideo, .icon-play, .icon-large-play, [class*="Video"], [class*="video-duration"], [class*="media-duration"]'
      )
    );

  const isAudioMessage = (el) =>
    Boolean(el?.querySelector('audio, .Audio, .Voice, .audio-player, .voice-message'));

  const isDocumentMessage = (el) =>
    Boolean(el?.querySelector('.File, .Document, .file-icon, .file-icon-container'));

  const isPhotoMessage = (el) => {
    if (!el) return false;
    const nodes = el.querySelectorAll(
      'img.full-media, .Photo img, .AlbumItem img, .media-inner img, .media-inner canvas, .Media img, .Media canvas, .protected-content img, .protected-content canvas'
    );
    for (const node of nodes) {
      if (node.closest('.Avatar, .emoji, .Sticker, .Reactions, .ReactionButton, .WebPage')) continue;
      return true;
    }
    return false;
  };

  const hasDownloadableMedia = (el) =>
    Boolean(el && (isVideoMessage(el) || isPhotoMessage(el) || isAudioMessage(el) || isDocumentMessage(el)));

  const getDirectMediaFromBubble = (el) => {
    if (!el) return null;

    const video = el.querySelector("video");
    const videoUrl = bridge.getMediaSource?.(video);
    if (videoUrl && !videoUrl.startsWith("data:")) {
      return { kind: "video", url: videoUrl };
    }

    const audio = el.querySelector("audio");
    const audioUrl = bridge.getMediaSource?.(audio);
    if (audioUrl && !audioUrl.startsWith("data:")) {
      return { kind: "audio", url: audioUrl };
    }

    if (isDocumentMessage(el)) {
      const link = el.querySelector('a[download][href], .File a[href^="blob:"]');
      if (link?.href) {
        return { kind: "file-link", url: link.href, fileName: link.getAttribute("download") || "" };
      }
      return { kind: "document-click", el };
    }

    if (!isVideoMessage(el) && isPhotoMessage(el)) {
      const imgs = Array.from(el.querySelectorAll("img.full-media, .Photo img, .media-inner img, .Media img"))
        .filter((img) => !img.closest(".Avatar, .emoji, .Sticker, .Reactions") && !img.classList.contains("thumbnail"));
      for (const img of imgs) {
        const src = bridge.getMediaSource?.(img);
        if (src && !src.startsWith("data:")) {
          return { kind: "image", url: src };
        }
      }
    }

    return null;
  };

  const closeWebAContextMenus = () => {
    try {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    } catch {}
  };

  const exitSelectionModeIfNeeded = async () => {
    const cancelBtn =
      document.querySelector('.MessageSelectToolbar button[aria-label="Cancel"]') ||
      document.querySelector('.MessageSelectToolbar .icon-close')?.closest("button") ||
      document.querySelector('.MessageSelectToolbar button:not(.tel-weba-inline-dl-btn)') ||
      document.querySelector('.SelectModeToolbar button[aria-label="Cancel"]') ||
      document.querySelector('.SelectModeToolbar .Button.round');
    if (cancelBtn) {
      cancelBtn.click();
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    }
    for (let i = 0; i < 10; i++) {
      await sleep(60);
      if (getSelectedMessages().length === 0) return;
    }
    // Second fallback via Escape if toolbar button didn't exit selection mode
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    await sleep(160);
  };

  const closeWebAMediaViewer = async () => {
    const closeBtn =
      document.querySelector('#MediaViewer .MediaViewerActions button[aria-label="Close"]') ||
      document.querySelector('#MediaViewer button[title="Close"]') ||
      document.querySelector('#MediaViewer .icon-close')?.closest("button");
    if (closeBtn) {
      closeBtn.click();
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    }
    for (let i = 0; i < 15; i++) {
      if (!document.querySelector("#MediaViewer .MediaViewerSlide--active")) break;
      await sleep(60);
    }
  };

  const captureFromMediaViewer = async (msgEl, expectVideo) => {
    const clickTarget =
      msgEl.querySelector(".media-inner, .AlbumItem, .Video, .Photo, img.full-media, .round-video, .Media") ||
      msgEl.querySelector("video, img, canvas");
    if (!clickTarget) return null;

    const prevSlide = document.querySelector("#MediaViewer .MediaViewerSlide--active");
    const prevUrl =
      bridge.getMediaSource?.(prevSlide?.querySelector(".VideoPlayer video, video")) ||
      bridge.getMediaSource?.(prevSlide?.querySelector(".MediaViewerContent img")) ||
      "";

    clickTarget.scrollIntoView({ block: "center", behavior: "instant" });
    await sleep(80);
    clickTarget.click();

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const slide = document.querySelector("#MediaViewer .MediaViewerSlide--active");
      if (slide) {
        const video = slide.querySelector(".VideoPlayer video, video");
        const vUrl = bridge.getMediaSource?.(video);
        if (vUrl && !vUrl.startsWith("data:") && vUrl !== prevUrl) {
          return { kind: "video", url: vUrl };
        }
        if (!expectVideo) {
          const img = slide.querySelector(".MediaViewerContent img.full-media, .MediaViewerContent > div > img");
          const iUrl = bridge.getMediaSource?.(img);
          if (iUrl && !iUrl.startsWith("data:") && iUrl !== prevUrl) {
            return { kind: "image", url: iUrl };
          }
        }
      }
      await sleep(120);
    }

    const slide = document.querySelector("#MediaViewer .MediaViewerSlide--active");
    if (slide) {
      const vUrl = bridge.getMediaSource?.(slide.querySelector(".VideoPlayer video, video"));
      if (vUrl && !vUrl.startsWith("data:")) return { kind: "video", url: vUrl };
      const iUrl = bridge.getMediaSource?.(slide.querySelector(".MediaViewerContent > div > img, .MediaViewerContent img"));
      if (iUrl && !iUrl.startsWith("data:")) return { kind: "image", url: iUrl };
    }
    return null;
  };

  const getDocumentFileName = (msgEl, fallbackId) => {
    const titleEl = msgEl?.querySelector?.(
      ".File .file-title, .File .title, .Document .file-title, .file-subtitle, [class*='file-title']"
    );
    const raw = (titleEl?.textContent || "").trim();
    if (raw) return raw;
    return `telegram_file_${fallbackId || Date.now()}.bin`;
  };

  const downloadDocumentFromBubble = (msgEl, itemId) => {
    const initialName = getDocumentFileName(msgEl, itemId);
    const enqueueCustom = bridge.enqueueCustomTask;
    if (typeof enqueueCustom !== "function") return null;

    return enqueueCustom({
      key: `weba-doc:${itemId || initialName}`,
      fileName: initialName,
      executor: ({ signal, setFileName }) =>
        new Promise((resolve, reject) => {
          if (signal?.aborted) {
            reject(new DOMException("Cancelled", "AbortError"));
            return;
          }

          // Check if Telegram already rendered a direct blob link on this bubble
          const existingLink = msgEl.querySelector('a[download][href^="blob:"], .File a[href^="blob:"]');
          if (existingLink?.href) {
            const name = existingLink.getAttribute("download") || initialName;
            if (name) setFileName?.(name);
            fetch(existingLink.href, { signal })
              .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
              .then((blob) => resolve({ blob, fileName: name }))
              .catch(reject);
            return;
          }

          let settled = false;
          const origClick = HTMLAnchorElement.prototype.click;
          const origDispatch = HTMLAnchorElement.prototype.dispatchEvent;

          const cleanup = () => {
            if (HTMLAnchorElement.prototype.click === hookedClick) {
              HTMLAnchorElement.prototype.click = origClick;
            }
            if (HTMLAnchorElement.prototype.dispatchEvent === hookedDispatch) {
              HTMLAnchorElement.prototype.dispatchEvent = origDispatch;
            }
            clearTimeout(timeoutId);
            signal?.removeEventListener?.("abort", onAbort);
          };

          const finishErr = (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
          };

          const onAbort = () => finishErr(new DOMException("Cancelled", "AbortError"));
          signal?.addEventListener?.("abort", onAbort, { once: true });

          const tryInterceptAnchor = (anchorEl) => {
            try {
              const href = typeof anchorEl?.href === "string" ? anchorEl.href : "";
              const dlAttr = anchorEl?.getAttribute?.("download");
              // Only intercept Telegram's own blob document save, never Mega Grab's fallback anchors
              if (
                !settled &&
                href.startsWith("blob:") &&
                !anchorEl.dataset?.lghInternal &&
                (dlAttr !== null || anchorEl.download)
              ) {
                const realName = (dlAttr || anchorEl.download || initialName).trim() || initialName;
                settled = true;
                cleanup();
                if (realName) setFileName?.(realName);
                fetch(href, { signal })
                  .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
                  .then((blob) => resolve({ blob, fileName: realName }))
                  .catch(reject);
                return true;
              }
            } catch {
              // Fall through to native click
            }
            return false;
          };

          const hookedClick = function (...args) {
            if (tryInterceptAnchor(this)) return;
            return origClick.apply(this, args);
          };

          const hookedDispatch = function (ev, ...rest) {
            if (ev?.type === "click" && tryInterceptAnchor(this)) return false;
            return origDispatch.call(this, ev, ...rest);
          };

          const timeoutId = setTimeout(() => {
            finishErr(new Error("Timed out waiting for Telegram to fetch document"));
          }, 120000);

          HTMLAnchorElement.prototype.click = hookedClick;
          HTMLAnchorElement.prototype.dispatchEvent = hookedDispatch;

          const findFileClickTarget = () =>
            msgEl.querySelector(".File .action-icon") ||
            msgEl.querySelector(".File .file-icon-container") ||
            msgEl.querySelector(".File button") ||
            msgEl.querySelector(".Document button") ||
            msgEl.querySelector(".icon-download")?.closest("button, [role='button'], div") ||
            msgEl.querySelector(".File.interactive") ||
            msgEl.querySelector(".File, .Document");

          const fileBtn = findFileClickTarget();
          if (!fileBtn) {
            finishErr(new Error("Could not find document download button"));
            return;
          }

          let retriedAfterCache = false;
          const hadDownloadIcon = Boolean(msgEl.querySelector(".icon-download"));
          const cacheObserver = new MutationObserver(() => {
            if (settled || retriedAfterCache) return;
            // If Telegram finished caching the file (download/spinner icons gone) without auto-saving,
            // click once more to trigger its blob anchor download.
            const stillDownloading = Boolean(
              msgEl.querySelector(".icon-download, .ProgressSpinner, [class*='ProgressSpinner']")
            );
            if (hadDownloadIcon && !stillDownloading) {
              retriedAfterCache = true;
              setTimeout(() => {
                if (settled) return;
                const nextBtn = findFileClickTarget();
                if (nextBtn) nextBtn.click();
              }, 450);
            }
          });
          cacheObserver.observe(msgEl, { childList: true, subtree: true, attributes: true });

          const prevCleanup = cleanup;
          const fullCleanup = () => {
            cacheObserver.disconnect();
            prevCleanup();
          };
          // Ensure abort/timeout/intercept also disconnect cacheObserver
          signal?.addEventListener?.("abort", () => cacheObserver.disconnect(), { once: true });

          fileBtn.scrollIntoView({ block: "center", behavior: "instant" });
          fileBtn.click();

          // Clean up observer when promise settles
          const origResolve = resolve;
          resolve = (val) => { fullCleanup(); origResolve(val); };
          const origReject = reject;
          reject = (err) => { fullCleanup(); origReject(err); };
        }),
    });
  };

  const downloadWebAMessages = async (rawElements) => {
    if (batchRunning) return;
    const targets = (Array.isArray(rawElements) ? rawElements : [])
      .filter((el) => el && el.isConnected && hasDownloadableMedia(el));
    if (!targets.length) return;

    batchRunning = true;
    batchStatusText = `Preparing 0/${targets.length}…`;
    syncFloatingSelectionBar();

    let openedViewer = false;
    try {
      closeWebAContextMenus();
      const targetItems = targets.map((el) => ({
        el,
        id: getMessageId(el),
        expectVideo: isVideoMessage(el),
      }));
      // Exit selection mode if any item needs MediaViewer OR document click
      // (clicking .File while in selection mode only toggles the checkbox!)
      const needExitSelection = targetItems.some((t) => {
        const direct = getDirectMediaFromBubble(t.el);
        return !direct || direct.kind === "document-click";
      });

      if (needExitSelection && getSelectedMessages().length > 0) {
        await exitSelectionModeIfNeeded();
      }

      for (let idx = 0; idx < targetItems.length; idx++) {
        const item = targetItems[idx];
        batchStatusText = `Queuing ${idx + 1}/${targetItems.length}…`;
        syncFloatingSelectionBar();

        const msgEl =
          (item.id && document.querySelector(`[data-message-id="${CSS.escape(item.id)}"]`)) ||
          item.el;
        if (!msgEl || !msgEl.isConnected) continue;

        const direct = getDirectMediaFromBubble(msgEl);
        if (direct) {
          if (direct.kind === "video") {
            bridge.tel_download_video?.(direct.url, { batch: true });
          } else if (direct.kind === "audio") {
            bridge.tel_download_audio?.(direct.url, { batch: true });
          } else if (direct.kind === "image") {
            bridge.tel_download_image?.(direct.url, { batch: true });
          } else if (direct.kind === "file-link") {
            const fileName = direct.fileName || getDocumentFileName(msgEl, item.id);
            bridge.enqueueCustomTask?.({
              key: `weba-link:${item.id || fileName}`,
              fileName,
              executor: async ({ signal }) => {
                const res = await fetch(direct.url, { signal });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return { blob: await res.blob(), fileName };
              },
            });
          } else if (direct.kind === "document-click") {
            await downloadDocumentFromBubble(msgEl, item.id);
          }
          await sleep(180);
          continue;
        }

        const resolved = await captureFromMediaViewer(msgEl, item.expectVideo);
        openedViewer = true;
        if (resolved?.url) {
          if (resolved.kind === "video") bridge.tel_download_video?.(resolved.url, { batch: true });
          else if (resolved.kind === "image") bridge.tel_download_image?.(resolved.url, { batch: true });
        }
        await closeWebAMediaViewer();
        await sleep(160);
      }

      if (openedViewer && document.querySelector("#MediaViewer .MediaViewerSlide--active")) {
        await closeWebAMediaViewer();
      }
    } catch (err) {
      logger.error(`WebA batch download error: ${err?.message || err}`);
    } finally {
      batchRunning = false;
      batchStatusText = "";
      syncFloatingSelectionBar();
    }
  };

  // =========================================================================
  // 1. INLINE BOTTOM SELECTION TOOLBAR BUTTON + FLOATING FALLBACK
  // =========================================================================

  const findSelectionToolbar = () => {
    const directSelectors = [
      ".MessageSelectToolbar .MessageSelectToolbar-inner",
      ".MessageSelectToolbar",
      ".SelectModeToolbar",
      '[class*="MessageSelectToolbar"]',
      '[class*="SelectModeToolbar"]',
    ];
    for (const sel of directSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width >= 180 && r.height >= 32 && r.height <= 96) {
          return el;
        }
      }
    }

    // Fallback for restricted/hashed WebA builds: locate the bottom bar displaying "N message(s) selected"
    const scope = document.querySelector("#MiddleColumn, .MiddleColumn, main") || document.body;
    if (!scope) return null;
    for (const node of scope.querySelectorAll("div, span")) {
      if (node.children.length > 0) continue;
      const txt = (node.textContent || "").trim();
      if (!/^\d+\s+\S+\s+selected$/i.test(txt) && !/selected\s*\(?\d+\)?/i.test(txt)) continue;
      let cur = node.parentElement;
      while (cur && cur !== document.body) {
        const r = cur.getBoundingClientRect();
        if (r.width >= 220 && r.height >= 36 && r.height <= 88 && r.bottom >= window.innerHeight - 160) {
          return cur;
        }
        cur = cur.parentElement;
      }
    }
    return null;
  };

  const ensureInlineToolbarButton = (toolbar) => {
    if (!toolbar) return null;
    let existing = toolbar.querySelector(".tel-weba-inline-dl-btn");
    if (existing) {
      inlineBtnEl = existing;
      return existing;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tel-weba-inline-dl-btn";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const latest = getSelectedMessages().filter(hasDownloadableMedia);
      if (latest.length) downloadWebAMessages(latest);
    });

    const actionsGroup = toolbar.querySelector('.MessageSelectToolbar-actions, [class*="actions"]');
    if (actionsGroup) {
      actionsGroup.prepend(btn);
    } else {
      const trailingBtn = toolbar.querySelector(":scope > button:last-of-type");
      if (trailingBtn) {
        toolbar.insertBefore(btn, trailingBtn);
      } else {
        toolbar.appendChild(btn);
      }
    }
    inlineBtnEl = btn;
    return btn;
  };

  const removeStaleInlineButtons = (activeToolbar) => {
    for (const btn of document.querySelectorAll(".tel-weba-inline-dl-btn")) {
      if (!activeToolbar || !activeToolbar.contains(btn)) {
        btn.remove();
      }
    }
  };

  const ensureFloatingBar = () => {
    if (floatingBarEl && floatingBarEl.isConnected) return;
    floatingBarEl = document.createElement("div");
    floatingBarEl.id = "tel-weba-floating-bar";
    floatingBarEl.className = "tel-weba-floating-bar";
    floatingBarEl.hidden = true;

    floatingBtnEl = document.createElement("button");
    floatingBtnEl.type = "button";
    floatingBtnEl.className = "tel-weba-floating-btn";
    floatingBtnEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const latest = getSelectedMessages().filter(hasDownloadableMedia);
      if (latest.length) downloadWebAMessages(latest);
    });

    floatingBarEl.appendChild(floatingBtnEl);
    document.body.appendChild(floatingBarEl);
  };

  const applyBatchButtonState = (btn, label, title, disabled) => {
    if (!btn) return;
    btn.disabled = disabled;
    if (btn.dataset.label !== label) {
      btn.dataset.label = label;
      btn.innerHTML = `${DOWNLOAD_SVG}<span>${label}</span>`;
    }
    if (title && btn.title !== title) {
      btn.title = title;
      btn.setAttribute("aria-label", title);
    }
  };

  const syncFloatingSelectionBar = () => {
    if (!document.body) return;
    ensureFloatingBar();

    const toolbar = findSelectionToolbar();
    removeStaleInlineButtons(toolbar);

    if (batchRunning) {
      const statusLabel = batchStatusText || "Queuing…";
      if (toolbar) {
        const inlineBtn = ensureInlineToolbarButton(toolbar);
        inlineBtn.hidden = false;
        applyBatchButtonState(inlineBtn, statusLabel, statusLabel, true);
        floatingBarEl.hidden = true;
      } else {
        floatingBarEl.hidden = false;
        applyBatchButtonState(floatingBtnEl, statusLabel, statusLabel, true);
      }
      return;
    }

    const selected = getSelectedMessages();
    const downloadable = selected.filter(hasDownloadableMedia);

    if (downloadable.length === 0) {
      floatingBarEl.hidden = true;
      if (inlineBtnEl && inlineBtnEl.isConnected) inlineBtnEl.hidden = true;
      return;
    }

    const inlineLabel = `Download (${downloadable.length})`;
    const floatLabel = `Download Selected (${downloadable.length})`;
    const title = `Download ${downloadable.length} selected media file${downloadable.length === 1 ? "" : "s"}`;

    if (toolbar) {
      const inlineBtn = ensureInlineToolbarButton(toolbar);
      inlineBtn.hidden = false;
      applyBatchButtonState(inlineBtn, inlineLabel, title, false);
      floatingBarEl.hidden = true;
    } else {
      floatingBarEl.hidden = false;
      applyBatchButtonState(floatingBtnEl, floatLabel, title, false);
    }
  };

  // =========================================================================
  // 2. RIGHT-CLICK CONTEXT MENU INJECTION (SUPPORTS #portals & ALL MENU SHAPES)
  // =========================================================================

  document.addEventListener(
    "contextmenu",
    (event) => {
      const target = event.target instanceof Element ? event.target : event.target?.parentElement;
      const msgEl = findMessageElement(target);
      if (msgEl) {
        lastContextMessage = msgEl;
        lastContextAt = Date.now();
        // Schedule quick retries after React mounts the portal menu
        setTimeout(injectContextMenuItem, 40);
        setTimeout(injectContextMenuItem, 140);
      }
    },
    true
  );

  const hasNativeDownloadMenuItem = (container) => {
    for (const item of container.querySelectorAll('.MenuItem:not(.tel-weba-ctx-download), [role="menuitem"]:not(.tel-weba-ctx-download)')) {
      const text = (item.textContent || "").trim().toLowerCase();
      if (NATIVE_DOWNLOAD_LABELS.has(text) || item.querySelector(".icon-download")) {
        const style = getComputedStyle(item);
        if (style.display !== "none" && style.visibility !== "hidden") return true;
      }
    }
    return false;
  };

  const injectContextMenuItem = () => {
    const selected = getSelectedMessages();
    const downloadableSelected = selected.filter(hasDownloadableMedia);
    const isMulti = downloadableSelected.length > 1;
    const singleTarget =
      !isMulti && lastContextMessage && Date.now() - lastContextAt < 8000 && hasDownloadableMedia(lastContextMessage)
        ? lastContextMessage
        : downloadableSelected.length === 1
          ? downloadableSelected[0]
          : null;

    if (!isMulti && !singleTarget) return;

    // Find any open menu container inside #portals or document.body that holds MenuItems
    const menuItems = document.querySelectorAll('#portals .MenuItem, #portals [role="menuitem"], .Menu .MenuItem, [role="menu"] [role="menuitem"]');
    const containers = new Set();
    for (const mi of menuItems) {
      if (mi.classList.contains("tel-weba-ctx-download")) continue;
      const parent = mi.parentElement;
      if (parent && parent.offsetParent !== null) containers.add(parent);
    }

    for (const container of containers) {
      if (container.querySelector(".tel-weba-ctx-download")) continue;
      if (!isMulti && hasNativeDownloadMenuItem(container)) continue;

      const menuItem = document.createElement("div");
      menuItem.className = "MenuItem compact tel-weba-ctx-download";
      menuItem.setAttribute("role", "menuitem");
      menuItem.tabIndex = 0;

      const label = isMulti
        ? `Download Selected (${downloadableSelected.length})`
        : "Download";

      menuItem.innerHTML = `<i class="icon icon-download tel-weba-ctx-icon" aria-hidden="true"></i><span>${label}</span>`;
      const onTrigger = (e) => {
        e.preventDefault();
        e.stopPropagation();
        downloadWebAMessages(isMulti ? downloadableSelected : [singleTarget]);
      };
      menuItem.addEventListener("click", onTrigger);
      menuItem.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") onTrigger(e);
      });

      container.prepend(menuItem);
    }
  };

  // =========================================================================
  // OBSERVER LOOP
  // =========================================================================

  let rafPending = false;
  const scheduleSync = () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      syncFloatingSelectionBar();
      injectContextMenuItem();
    });
  };

  const observer = new MutationObserver(scheduleSync);
  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "checked"],
    });
  }
  document.addEventListener("click", scheduleSync, true);
  setInterval(() => {
    if (!document.hidden) {
      syncFloatingSelectionBar();
      injectContextMenuItem();
    }
  }, 800);

  logger.info("WebA floating multi-select & context-menu module initialized.");
})();
