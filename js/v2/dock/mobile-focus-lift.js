/**
 * Mobile composer focus — fight iOS Safari's focus scroll, then pack a
 * deterministic stack: menu → gap → map → hero/subtitle → prompt → keyboard.
 */

import { measureCssVarLength } from "../layout/measure-css-var.js";

/** Menu → map gap while focused (px). Hardcoded — CSS var measurement was unreliable. */
const FOCUS_MAP_HEAD_GAP_PX = -6;
/** Map → hero gap while focused (px). */
const FOCUS_MAP_HERO_GAP_PX = 6;
/**
 * Hero/subtitle → prompt gap while focused (px).
 * Raising this moves hero+subtitle up (map-head nudges alone only grew the map).
 */
const FOCUS_HERO_PROMPT_GAP_PX = 13;
/** Mid-glide fits read a moving frame, so fit once more after the sheet stops. */
const SETTLE_FIT_MS = 140;
let settleFitTimer = 0;
let settleFitPending = false;

function sheetCoversMap() {
  const frame = document.getElementById("dynamic-frame");
  if (!(frame instanceof HTMLElement)) return false;
  return frame.classList.contains("is-mobile-expanded") || frame._dock?.activeSnap === "mobile-expanded";
}

function cancelPendingMapFit() {
  window.clearTimeout(settleFitTimer);
  settleFitTimer = 0;
  settleFitPending = false;
}

function lockDocumentScroll() {
  if (window.scrollX || window.scrollY) {
    window.scrollTo(0, 0);
  }
  if (document.documentElement.scrollTop) {
    document.documentElement.scrollTop = 0;
  }
  if (document.body.scrollTop) {
    document.body.scrollTop = 0;
  }
}

/** @param {HTMLElement} el */
function clearPinStyles(el) {
  el.style.removeProperty("position");
  el.style.removeProperty("top");
  el.style.removeProperty("left");
  el.style.removeProperty("right");
  el.style.removeProperty("width");
  el.style.removeProperty("height");
  el.style.removeProperty("transform");
  el.style.removeProperty("z-index");
  el.style.removeProperty("overflow");
  el.style.removeProperty("--v2-map-svg-h");
  el.style.removeProperty("--v2-map-band-shift");
  delete el.dataset.focusPinned;
  delete el.dataset.readingPinned;
  delete el.dataset.pinH;
  delete el.dataset.sceneFit;
}

/**
 * @param {HTMLElement} map
 * @param {{ top: number, left: number, width: number, height: number, svgHeight?: number, zIndex: string }} box
 */
function applyMapPin(map, box) {
  map.style.position = "fixed";
  map.style.top = `${Math.round(box.top)}px`;
  map.style.left = `${Math.round(box.left)}px`;
  map.style.width = `${Math.round(box.width)}px`;
  map.style.height = `${Math.round(box.height)}px`;
  map.style.right = "auto";
  map.style.transform = "none";
  map.style.overflow = "hidden";
  map.style.zIndex = box.zIndex;
  const svgH = Math.round(box.svgHeight ?? box.height);
  map.style.setProperty("--v2-map-svg-h", `${svgH}px`);
  map.style.setProperty("--v2-map-band-shift", `${Math.max(0, Math.round((box.height - svgH) / 2))}px`);
}

/** True while the software keyboard or composer focus should freeze the map camera. */
export function isMobileMapCameraFrozen() {
  return (
    document.body.classList.contains("is-mobile-keyboard-open") ||
    document.body.classList.contains("is-mobile-composer-focus")
  );
}

/** Recenter the constellation in the pinned stage when height changes. */
function fitPinnedMap(map) {
  if (sheetCoversMap()) {
    cancelPendingMapFit();
    return;
  }
  /* Keyboard / composer focus: keep the current scale and pan — do not refit. */
  if (isMobileMapCameraFrozen()) {
    cancelPendingMapFit();
    return;
  }
  const nextH = Math.round(
    Number.parseFloat(map.style.getPropertyValue("--v2-map-svg-h")) ||
      map.getBoundingClientRect().height
  );
  const frameTop = Math.round(document.getElementById("dynamic-frame")?.getBoundingClientRect().top || 0);
  const prevH = Number(map.dataset.pinH || 0);
  const prevTop = Number(map.dataset.pinFrameTop || 0);
  const heightChanged = Math.abs(nextH - prevH) >= 6;
  const frameMoved = Math.abs(frameTop - prevTop) >= 8;
  map.dataset.pinH = String(nextH);
  map.dataset.pinFrameTop = String(frameTop);
  const host = /** @type {HTMLElement & { fitLockedScene?: (opts?: { animate?: boolean }) => void }} */ (map);
  const run = () => {
    if (sheetCoversMap() || isMobileMapCameraFrozen()) return;
    host.fitLockedScene?.({ animate: false });
  };
  if (heightChanged || frameMoved || map.dataset.sceneFit !== "1") {
    map.dataset.sceneFit = "1";
    requestAnimationFrame(() => requestAnimationFrame(run));
    settleFitPending = true;
  }
  /* Chat re-renders (ticking a task) sync without moving anything; they must not refit the map. */
  if (!settleFitPending) return;
  window.clearTimeout(settleFitTimer);
  settleFitTimer = window.setTimeout(() => {
    settleFitPending = false;
    run();
  }, SETTLE_FIT_MS);
}

/**
 * Pack map + hero into the band between the menu and the prompt frame.
 * Re-runs on every sync so keyboard dock updates reflow the stack.
 * @param {import("./frame-dock-controller.js").FrameDockController} controller
 */
export function pinMobileFocusChrome(controller) {
  lockDocumentScroll();

  const map = document.getElementById("possibility-map");
  const kicker = document.getElementById("frame-kicker");
  if (!map || !controller?.frameEl) return;

  const mapHeadGap = FOCUS_MAP_HEAD_GAP_PX;
  const heroGap = FOCUS_HERO_PROMPT_GAP_PX;
  const mapHeroGap = FOCUS_MAP_HERO_GAP_PX;

  const gutter = measureCssVarLength("--v2-main-gutter") || 14;
  const frameRect = controller.frameEl.getBoundingClientRect();
  const promptTop = frameRect.top;
  const contentLeft = gutter;
  const contentWidth = Math.max(0, window.innerWidth - gutter * 2);
  /* Start at the viewport top so the constellation can show through the clear menu bar. */
  const mapTop = Math.round(mapHeadGap);
  const kickerVisible =
    Boolean(kicker) &&
    document.body.dataset.phase === "open" &&
    !kicker.classList.contains("hidden") &&
    !kicker.classList.contains("is-dismissing");

  if (!kickerVisible) {
    const mapH = Math.max(160, window.innerHeight - mapTop);
    const tuck = 110;
    const svgH = Math.max(140, Math.round(promptTop - mapTop + tuck));
    applyMapPin(map, {
      top: mapTop,
      left: contentLeft,
      width: contentWidth,
      height: mapH,
      svgHeight: svgH,
      zIndex: "40"
    });
    map.dataset.focusPinned = "1";
    delete map.dataset.readingPinned;
    if (kicker) clearPinStyles(kicker);
    fitPinnedMap(map);
    return;
  }

  if (!kicker) return;

  const kickerReserve = measureCssVarLength("--v2-kicker-reserve") || 56;
  const kickerHeight = Math.max(
    kickerReserve,
    Math.ceil(kicker.scrollHeight || kicker.getBoundingClientRect().height || kickerReserve)
  );

  const kickerBottom = Math.round(promptTop - heroGap);
  const available = kickerBottom - mapTop;

  // Prefer keeping full kicker; give remaining band to the map.
  let usedKickerH = Math.min(kickerHeight, Math.max(36, available - 72));
  let mapHeight = Math.max(72, available - usedKickerH - mapHeroGap);
  let kickerTop = mapTop + mapHeight + mapHeroGap;

  // If prompt sits too high (keyboard), compress map first, then kicker.
  if (kickerTop + usedKickerH > kickerBottom) {
    usedKickerH = Math.max(36, kickerBottom - mapTop - mapHeroGap - 72);
    mapHeight = Math.max(72, kickerBottom - mapTop - mapHeroGap - usedKickerH);
    kickerTop = mapTop + mapHeight + mapHeroGap;
  }

  applyMapPin(map, {
    top: mapTop,
    left: contentLeft,
    width: contentWidth,
    height: Math.round(mapHeight),
    zIndex: "40"
  });
  map.dataset.focusPinned = "1";
  delete map.dataset.readingPinned;

  kicker.style.position = "fixed";
  kicker.style.top = `${Math.round(kickerTop)}px`;
  kicker.style.left = `${contentLeft}px`;
  kicker.style.width = `${contentWidth}px`;
  kicker.style.height = `${Math.round(usedKickerH)}px`;
  kicker.style.right = "auto";
  kicker.style.transform = "none";
  kicker.style.zIndex = "30";
  kicker.dataset.focusPinned = "1";
  fitPinnedMap(map);
}

export function unpinMobileFocusChrome(controller) {
  const map = document.getElementById("possibility-map");
  const kicker = document.getElementById("frame-kicker");
  if (kicker) clearPinStyles(kicker);
  if (!map) return;
  if (controller?._mobileChatSheet) {
    delete map.dataset.focusPinned;
    return;
  }
  clearPinStyles(map);
}

/**
 * Fit the node map in the gap between the menu bar and the prompt frame.
 * The constellation stays above the frame.
 * @param {import("./frame-dock-controller.js").FrameDockController} controller
 */
export function syncMobileReadingMap(controller) {
  if (!controller?._mobileMode || !controller.frameEl) return;

  const map = document.getElementById("possibility-map");
  if (!map) return;

  if (!controller._mobileChatSheet) {
    if (map.dataset.readingPinned === "1") clearPinStyles(map);
    return;
  }

  const expanded =
    controller.frameEl.classList.contains("is-mobile-expanded") ||
    controller.activeSnap === "mobile-expanded";
  if (expanded) {
    cancelPendingMapFit();
    return;
  }

  const actualTop = controller.frameEl.getBoundingClientRect().top;
  const pinnedTop = Number(map.dataset.pinFrameTop || 0);
  const frameMoved = pinnedTop > 0 && Math.abs(actualTop - pinnedTop) >= 8;
  const keyboardOpen = document.body.classList.contains("is-mobile-keyboard-open");
  /*
   * Keyboard: keep the pinned band and camera. Composer focus alone should not
   * freeze a stale pin after the sheet has moved.
   */
  if (map.dataset.readingPinned === "1" && keyboardOpen) {
    cancelPendingMapFit();
    return;
  }
  if (map.dataset.readingPinned === "1" && isMobileMapCameraFrozen() && !frameMoved) {
    cancelPendingMapFit();
    return;
  }

  const clearance = measureCssVarLength("--v2-map-frame-clearance") || 16;
  /* Pin covers viewport-top→frame so nodes can ride into the transparent menu strip. */
  const anchors = controller._anchors;
  const readingTop = anchors?.readingTop ?? anchors?.collapsedTop;
  const readingFrameTop =
    typeof readingTop === "number" ? controller._mobileFrameScreenTop(readingTop) : NaN;
  /* Sheet above the 3/4 line (covering the map): leave pin and camera alone. */
  if (Number.isFinite(readingFrameTop) && actualTop < readingFrameTop - 8) {
    cancelPendingMapFit();
    return;
  }
  const mapTop = 0;
  const readingSvgH = Number.isFinite(readingFrameTop)
    ? Math.max(120, Math.round(readingFrameTop - mapTop - clearance))
    : Math.max(120, Math.round(actualTop - mapTop - clearance));
  const pinH = Math.max(120, Math.round(actualTop - mapTop - clearance));
  /* At 3/4 the stage matches the pin. At the bottom snap, fill the tall menu→frame
     band so the camera can center the mission with You still on the left. */
  const atBottom = pinH > readingSvgH + 24;
  const contentLeft = 0;
  const contentWidth = Math.max(0, window.innerWidth);

  applyMapPin(map, {
    top: mapTop,
    left: contentLeft,
    width: contentWidth,
    height: pinH,
    svgHeight: atBottom ? pinH : readingSvgH,
    zIndex: "40"
  });
  map.dataset.readingPinned = "1";
  delete map.dataset.focusPinned;
  const nextSvgH = Math.round(atBottom ? pinH : readingSvgH);
  const prevPinH = Number(map.dataset.pinH || 0);
  const bandChanged = prevPinH > 0 && Math.abs(nextSvgH - prevPinH) >= 6;
  if (controller._fitSheetMap || map.dataset.sceneFit !== "1" || bandChanged || frameMoved) {
    fitPinnedMap(map);
  }
}

export function unpinMobileReadingMap() {
  const map = document.getElementById("possibility-map");
  if (map?.dataset.readingPinned === "1") {
    clearPinStyles(map);
  }
}

/** Clear leftover orientation timers from older focus resync storms. */
export function clearFocusOrientationTimers(controller) {
  if (controller._focusOrientationTimer !== null) {
    window.clearTimeout(controller._focusOrientationTimer);
    controller._focusOrientationTimer = null;
  }
  if (controller._focusOrientationTimer2 !== null) {
    window.clearTimeout(controller._focusOrientationTimer2);
    controller._focusOrientationTimer2 = null;
  }
}

/** Keep scroll locked + chrome packed while focused. */
export function scheduleMobileComposerFocusResync(controller) {
  syncMobileFocusLift(controller);
}

export function cancelMobileComposerFocusRelease(controller) {
  if (controller._focusReleaseTimer !== null) {
    window.clearTimeout(controller._focusReleaseTimer);
    controller._focusReleaseTimer = null;
  }
  if (controller._focusReleaseRaf !== null) {
    cancelAnimationFrame(controller._focusReleaseRaf);
    controller._focusReleaseRaf = null;
  }
}

/** Instant blur — restore landing absolute positioning. */
export function releaseMobileComposerFocus(controller, { onComplete } = {}) {
  cancelMobileComposerFocusRelease(controller);
  document.body.classList.remove("is-mobile-composer-focus");
  document.body.style.removeProperty("--v2-mobile-focus-prompt-top");
  document.documentElement.style.setProperty("--v2-mobile-focus-lift", "0px");
  document.documentElement.style.setProperty("--v2-mobile-focus-kicker-shift", "0px");
  unpinMobileFocusChrome(controller);
  lockDocumentScroll();
  if (controller._mobileChatSheet) syncMobileReadingMap(controller);
  onComplete?.();
}

/**
 * While focused: lock scroll and pack map/hero between menu and prompt.
 */
export function syncMobileFocusLift(controller) {
  if (!controller._mobileMode) return;

  if (!document.body.classList.contains("is-mobile-composer-focus")) {
    document.body.style.removeProperty("--v2-mobile-focus-prompt-top");
    document.documentElement.style.setProperty("--v2-mobile-focus-lift", "0px");
    document.documentElement.style.setProperty("--v2-mobile-focus-kicker-shift", "0px");
    unpinMobileFocusChrome(controller);
    if (controller._mobileChatSheet) syncMobileReadingMap(controller);
    return;
  }

  lockDocumentScroll();

  /*
   * Mission / chat sheet: never swap the reading map pin for focus packing.
   * That reflow was the source of the map scale-up and chrome crush on focus.
   *
   * Open home (landing / 3/4): keep the existing compact/landing chrome.
   * pinMobileFocusChrome was rearranging map + Path Finder on every tap.
   */
  if (
    controller._mobileChatSheet ||
    (document.body.dataset.phase === "open" && !controller._mobileChatSheet)
  ) {
    const frameRect = controller.frameEl.getBoundingClientRect();
    document.body.style.setProperty("--v2-mobile-focus-prompt-top", `${frameRect.top}px`);
    document.documentElement.style.setProperty("--v2-mobile-focus-lift", "0px");
    document.documentElement.style.setProperty("--v2-mobile-focus-kicker-shift", "0px");
    if (controller._mobileChatSheet) syncMobileReadingMap(controller);
    return;
  }

  pinMobileFocusChrome(controller);

  const frameRect = controller.frameEl.getBoundingClientRect();
  document.body.style.setProperty("--v2-mobile-focus-prompt-top", `${frameRect.top}px`);
  document.documentElement.style.setProperty("--v2-mobile-focus-lift", "0px");
  document.documentElement.style.setProperty("--v2-mobile-focus-kicker-shift", "0px");
}
