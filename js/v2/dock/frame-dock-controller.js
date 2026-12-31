import {
  GLIDE_FRICTION,
  GLIDE_MIN_SPEED,
  KICKER_RESERVE_DEFAULT,
  MOBILE_GLIDE_EASE_MS,
  MOBILE_GROW_EASE_MS,
  MOBILE_MQ,
  SNAP,
  SNAP_EASE_MS
} from "./constants.js";
import {
  clampTop,
  mapDimStrength,
  measureAnchors,
  measureMobileAnchors,
  measureMobileFrameChrome,
  resolveMobileSnap,
  resolveSnap
} from "./anchors.js";
import { computeReleaseVelocity, easeOutQuint } from "./glide.js";
import {
  clearFocusOrientationTimers,
  cancelMobileComposerFocusRelease,
  releaseMobileComposerFocus,
  scheduleMobileComposerFocusResync,
  syncMobileFocusLift,
  syncMobileReadingMap,
  unpinMobileReadingMap
} from "./mobile-focus-lift.js?v=20261230-smooth6";
import { clearKeyboardDock, syncMobileKeyboard } from "./mobile-keyboard.js?v=20261230-smooth6";
import { measureCssVarLength } from "../layout/measure-css-var.js";

export class FrameDockController {
  /**
   * @param {HTMLElement} frameEl
   * @param {{ onLayout?: () => void, onDockSettled?: () => void, onDockProgress?: (frameTop: number) => void }} [options]
   */
  constructor(frameEl, options = {}) {
    this.frameEl = frameEl;
    this.onLayout = options.onLayout ?? (() => {});
    this.onDockSettled = options.onDockSettled ?? (() => {});
    this.onDockProgress = options.onDockProgress ?? (() => {});
    this.mainEl = /** @type {HTMLElement|null} */ (frameEl.closest(".v2-main"));
    /** @type {typeof SNAP[keyof typeof SNAP]} */
    this.activeSnap = SNAP.HOME;
    /** @type {number} */
    this._topPx = 0;
    /** @type {number} */
    this._velocityY = 0;
    /** @type {boolean} */
    this._docked = false;
    /** @type {boolean} */
    this._dragging = false;
    /** @type {number|null} */
    this._dimMapBottom = null;
    /** @type {boolean} */
    this._gliding = false;
    /** @type {boolean} */
    this._settling = false;
    /** @type {{ pointerId: number, startY: number, startTop: number }|null} */
    this._pointer = null;
    /** @type {{ y: number, t: number }[]} */
    this._dragSamples = [];
    /** @type {ReturnType<typeof measureAnchors>|null} */
    this._anchors = null;
    /** @type {number|null} */
    this._dragRaf = null;
    /** @type {number|null} */
    this._glideRaf = null;
    /** @type {number|null} */
    this._settleRaf = null;
    /** @type {number} */
    this._pendingClientY = 0;
    /** @type {number|null} */
    this._defaultFrameHeight = null;
    /** @type {boolean} */
    this._motionEnabled = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    /** @type {boolean} */
    this._dockTransition = false;
    /** @type {boolean} */
    this._mobileMode = false;
    /**
     * After first send — sheet is floor-pinned (composer at screen bottom)
     * through the three chat snaps. Landing stays a compact mid bar.
     * @type {boolean}
     */
    this._mobileChatSheet = false;
    /** @type {boolean} */
    this._keyboardDocked = false;
    this._beforeFocusHeight = 0;
    /** Layout height before the keyboard opened. Kept even if focus arrives after the first keystroke. */
    this._restViewportHeight = 0;
    this._replyScrollFrame = null;
    /** Frozen frame top (px) while the keyboard is open on a chat sheet. */
    this._keyboardFrozenTop = null;
    /** @type {number|null} */
    this._keyboardCloseTimer = null;
    /** @type {boolean} */
    this._focusLiftResyncScheduled = false;
    /** @type {number|null} */
    this._focusOrientationTimer = null;
    /** @type {number|null} */
    this._focusOrientationTimer2 = null;
    /** @type {number|null} */
    this._focusReleaseTimer = null;
    /** @type {number|null} */
    this._focusReleaseRaf = null;
    /** @type {(() => void)|null} */
    this._mobileViewportHandler = null;
    /** @type {(() => void)|null} */
    this._mobileOrientationHandler = null;
  }

  /** @returns {boolean} */
  _isMobile() {
    return MOBILE_MQ.matches;
  }

  _bindMobileViewportWatch() {
    if (this._mobileViewportHandler) return;

    this._mobileViewportHandler = () => {
      if (!this._mobileMode || !this.mainEl) return;
      if (document.body.classList.contains("is-mobile-composer-focus")) {
        window.scrollTo(0, 0);
        this.syncMobileKeyboard();
        return;
      }
      this.rememberRestViewport();
      this.syncMobileKeyboard();
      if (this._keyboardDocked) return;
      this._anchors = null;
      if (this.activeSnap === SNAP.MOBILE_COLLAPSED) {
        this.growForContent();
      } else {
        this.remeasure();
      }
    };

    this._mobileOrientationHandler = () => {
      if (!this._mobileMode || !this.mainEl) return;
      this.syncMobileKeyboard();
      if (
        this._keyboardDocked ||
        document.body.classList.contains("is-mobile-composer-focus")
      ) {
        return;
      }
      this._anchors = null;
      this.remeasure();
    };

    window.visualViewport?.addEventListener("resize", this._mobileViewportHandler);
    window.visualViewport?.addEventListener("scroll", this._mobileViewportHandler);
    window.addEventListener("resize", this._mobileViewportHandler);
    navigator.virtualKeyboard?.addEventListener("geometrychange", this._mobileViewportHandler);
    window.addEventListener("orientationchange", this._mobileOrientationHandler);
  }

  _unbindMobileViewportWatch() {
    if (!this._mobileViewportHandler) return;
    window.visualViewport?.removeEventListener("resize", this._mobileViewportHandler);
    window.visualViewport?.removeEventListener("scroll", this._mobileViewportHandler);
    window.removeEventListener("resize", this._mobileViewportHandler);
    navigator.virtualKeyboard?.removeEventListener("geometrychange", this._mobileViewportHandler);
    cancelAnimationFrame(this._replyScrollFrame);
    this._replyScrollFrame = null;
    this._mobileViewportHandler = null;
    if (this._mobileOrientationHandler) {
      window.removeEventListener("orientationchange", this._mobileOrientationHandler);
      this._mobileOrientationHandler = null;
    }
    clearFocusOrientationTimers(this);
  }

  /** Re-pack map + hero after rotation while the composer stays focused. */
  scheduleMobileComposerFocusResync() {
    scheduleMobileComposerFocusResync(this);
  }

  cancelMobileComposerFocusRelease() {
    cancelMobileComposerFocusRelease(this);
  }

  releaseMobileComposerFocus(onComplete) {
    releaseMobileComposerFocus(this, { onComplete });
    this._beforeFocusHeight = 0;
    this.rememberRestViewport();
  }

  _syncMobileFocusLift(options) {
    syncMobileFocusLift(this, options);
  }

  /** Pin prompt above the software keyboard via Visual Viewport — no page scroll */
  syncMobileKeyboard() {
    syncMobileKeyboard(this);
  }

  /** Keep the pre-keyboard layout height while the prompt is idle. */
  rememberRestViewport() {
    if (!this._mobileMode) return;
    if (this._keyboardDocked || document.body.classList.contains("is-mobile-composer-focus")) return;
    const height = document.documentElement.clientHeight || window.innerHeight;
    if (height > 0) this._restViewportHeight = height;
  }

  /** Capture the rest height before the keyboard can shrink the layout. */
  captureFocusViewport() {
    if (this._beforeFocusHeight > 0) return;
    const rest = this._restViewportHeight || document.documentElement.clientHeight || window.innerHeight;
    if (rest > 0) this._beforeFocusHeight = rest;
  }

  _clearKeyboardDock() {
    clearKeyboardDock(this);
  }

  /** @returns {number} */
  get topPx() {
    return this._topPx;
  }

  /** True while the frame is easing into dock after hero dismiss. */
  get isInDockTransition() {
    return this._dockTransition || this._settling;
  }

  /** @returns {boolean} */
  get mobileMode() {
    return this._mobileMode;
  }

  /** @returns {boolean} */
  get keyboardDocked() {
    return this._keyboardDocked;
  }

  /** Map band height — only during hero dismiss; frozen once dock settles */
  _syncMapBandLayout(frameTopPx) {
    document.documentElement.style.setProperty("--v2-docked-frame-top", `${frameTopPx}px`);
  }

  _anchorCache() {
    return { defaultFrameHeight: this._defaultFrameHeight };
  }

  _refreshAnchors() {
    if (!this.mainEl) return null;
    this._anchors = this._mobileMode
      ? measureMobileAnchors(this.mainEl, this.frameEl)
      : measureAnchors(this.mainEl, this.frameEl, this._anchorCache());
    return this._anchors;
  }

  _captureDefaultMetrics() {
    this._defaultFrameHeight = this.frameEl.offsetHeight;
  }

  _stopMotion() {
    if (this._glideRaf !== null) {
      cancelAnimationFrame(this._glideRaf);
      this._glideRaf = null;
    }
    if (this._settleRaf !== null) {
      cancelAnimationFrame(this._settleRaf);
      this._settleRaf = null;
    }
    this._gliding = false;
    this._settling = false;
    this._dockTransition = false;
    this._velocityY = 0;
    this.frameEl.classList.remove("is-gliding", "is-settling");
  }

  /** Mobile home — short prompt strip under the title stack (not the floor strip). */
  enterMobileOpenLayout() {
    if (!this.mainEl || !this._isMobile()) return;

    this._unbindMobileViewportWatch();
    this._mobileMode = true;
    this._mobileChatSheet = false;
    this._stopMotion();
    this._docked = true;
    this.activeSnap = SNAP.MOBILE_FOCUS;
    this._anchors = null;
    this._defaultFrameHeight = null;
    this._dockTransition = false;

    this._clearOpenHomeCompact();
    document.documentElement.style.removeProperty("--v2-docked-frame-top");
    document.documentElement.style.removeProperty("--whatimado-frame-top");
    this.frameEl.style.removeProperty("top");
    this.frameEl.style.removeProperty("bottom");
    this.frameEl.style.removeProperty("height");
    this.frameEl.classList.add("is-docked", "is-mobile-docked");
    this.frameEl.classList.remove(
      "is-dragging",
      "is-animating",
      "is-gliding",
      "is-settling",
      "is-mobile-sheet-floored"
    );
    document.body.classList.remove("is-frame-dragging");
    this.frameEl.dataset.snap = SNAP.MOBILE_FOCUS;
    document.body.classList.remove("is-hero-dismissing");

    requestAnimationFrame(() => {
      const anchors = this._refreshAnchors();
      if (!anchors) {
        document.body.classList.add("is-mobile-shell-ready");
        return;
      }
      /* A restored chat enters the sheet in the same frame; landing layout must not undo it. */
      if (!this._mobileChatSheet) {
        /*
         * Homepage: CSS landing top (~32–38vh) with equal packing above a short
         * prompt strip. Do not use the 25vh reading snap here — that crushes the
         * map — and do not floor-stretch to the screen bottom.
         */
        this.frameEl.classList.add("is-mobile-typing");
        this.frameEl.classList.remove("is-mobile-reading", "is-mobile-expanded", "is-mobile-sheet-floored");
        document.body.classList.remove("is-mobile-reading", "is-mobile-expanded");
        const cssDefault = measureCssVarLength("--whatimado-frame-top-default");
        const floorTop = anchors.mapFocusTop ?? anchors.typingTop ?? anchors.mainH - 120;
        let openPromptTop =
          cssDefault > 0 ? cssDefault : anchors.homePromptTop ?? anchors.readingTop ?? anchors.homeBase;
        openPromptTop = Math.min(Math.max(openPromptTop, (anchors.readingTop ?? 0) + 64), floorTop - 48);
        this._applyOpenHomePromptStrip(openPromptTop);
        unpinMobileReadingMap();
      }
      this._bindMobileViewportWatch();
      this.rememberRestViewport();
      requestAnimationFrame(() => {
        document.body.classList.add("is-mobile-shell-ready");
        window.dispatchEvent(new Event("resize"));
      });
    });
  }

  /**
   * Open-home prompt: short strip at frameTop, packed titles above, never floor-stretched.
   * @param {number} frameTopPx
   */
  _applyOpenHomePromptStrip(frameTopPx) {
    if (this._keyboardDocked) return;
    this._applyTop(frameTopPx, { snap: SNAP.MOBILE_FOCUS });
    this.frameEl.classList.remove("is-mobile-sheet-floored");
    this.frameEl.style.bottom = "auto";
    const chromeH = measureMobileFrameChrome(this.frameEl);
    this.frameEl.style.height = `${chromeH}px`;
    let top = frameTopPx;
    if (this._mobileMode && this.mainEl) {
      this._openHomeLandingTop = frameTopPx;
      /* Phone: the type group never shrinks below its floor; lower the frame into the empty screen below. */
      this._applyOpenHomeCompactMobile(frameTopPx, { dry: true });
      const push = this._openHomePushPx || 0;
      this._openHomePushPx = 0;
      if (push > 0.5) {
        const maxTop = Math.max(frameTopPx, this.mainEl.clientHeight * 0.58);
        top = Math.min(maxTop, frameTopPx + Math.ceil(push));
        this._applyTop(top, { snap: SNAP.MOBILE_FOCUS });
        this.frameEl.style.height = `${chromeH}px`;
      }
    }
    this._applyOpenHomeCompact(top);
  }

  /** After send — floor the composer, park at mid reading (sheet covers lower ¾) */
  mobileGlideToBottom() {
    if (!this._mobileMode || !this.mainEl) return;
    if (document.body.classList.contains("is-chat-full-stage")) {
      this.raiseChatForTyping({ animate: true });
      return;
    }

    this._mobileChatSheet = true;
    // Drop keyboard pin + focus packing so the sheet can settle to the floor.
    if (this._keyboardDocked || this.frameEl.classList.contains("is-mobile-keyboard")) {
      this._keyboardDocked = false;
      this._keyboardFrozenTop = null;
      if (this._keyboardCloseTimer != null) {
        window.clearTimeout(this._keyboardCloseTimer);
        this._keyboardCloseTimer = null;
      }
      this.frameEl.classList.remove("is-mobile-keyboard");
      document.body.classList.remove("is-mobile-keyboard-open");
      this.frameEl.style.removeProperty("transform");
    }
    releaseMobileComposerFocus(this);

    this._anchors = null;
    const anchors = this._refreshAnchors();
    if (!anchors) return;

    this.activeSnap = SNAP.MOBILE_COLLAPSED;
    this._applyMobileSnapClasses(SNAP.MOBILE_COLLAPSED);

    const target = anchors.readingTop ?? anchors.collapsedTop;
    const syncMap = () => this._syncMobileSheetMap();

    if (this._motionEnabled) {
      this._easeToAnchor(target, SNAP.MOBILE_COLLAPSED, {
        durationMs: MOBILE_GLIDE_EASE_MS,
        onTick: syncMap,
        onComplete: syncMap
      });
    } else {
      this._applyTop(target, { snap: SNAP.MOBILE_COLLAPSED });
      syncMap();
    }
  }

  /** Re-anchor typing position after compact layout (composer flush below kicker) */
  refreshMobileTypingPosition() {
    if (!this._mobileMode || !this.mainEl || this._keyboardDocked) return;

    this._anchors = null;
    const anchors = this._refreshAnchors();
    if (!anchors) return;

    if (this._motionEnabled) {
      this._easeToAnchor(anchors.homePromptTop, SNAP.MOBILE_FOCUS, { durationMs: MOBILE_GLIDE_EASE_MS });
    } else {
      this._applyTop(anchors.homePromptTop, { snap: SNAP.MOBILE_FOCUS });
    }
  }

  /** Glide to typing / map-focus strip (landing mid-bar, or floor strip after chat) */
  mobileGlideToTyping() {
    if (!this._mobileMode || !this.mainEl) return;

    this._anchors = null;
    const anchors = this._refreshAnchors();
    if (!anchors) return;

    this.activeSnap = SNAP.MOBILE_FOCUS;
    this._applyMobileSnapClasses(SNAP.MOBILE_FOCUS);

    const target = this._mobileChatSheet
      ? anchors.mapFocusTop ?? anchors.typingTop
      : anchors.homePromptTop;
    const syncMap = () => this._syncMobileSheetMap();

    if (this._motionEnabled) {
      this._easeToAnchor(target, SNAP.MOBILE_FOCUS, {
        durationMs: MOBILE_GLIDE_EASE_MS,
        onTick: syncMap,
        onComplete: syncMap
      });
    } else {
      this._applyTop(target, { snap: SNAP.MOBILE_FOCUS });
      syncMap();
    }
  }

  /** After hero copy fades on mobile — expand reading sheet for messages */
  enterMobileChatMode() {
    if (!this.mainEl || !this._mobileMode) return;
    this.mobileGlideToBottom();
    this.growForContent();
  }

  /** Subtle pull-up hint that the sheet is draggable */
  playMobileHint() {
    if (!this._mobileMode || !this._motionEnabled || this._dragging) return;
    this.frameEl.classList.remove("is-mobile-hint");
    void this.frameEl.offsetWidth;
    this.frameEl.classList.add("is-mobile-hint");
    const cleanup = () => this.frameEl.classList.remove("is-mobile-hint");
    this.frameEl.addEventListener("animationend", cleanup, { once: true });
    window.setTimeout(cleanup, 1400);
  }

  /**
   * Expand bottom-anchored reading sheet as messages accumulate.
   */
  growForContent() {
    if (!this._mobileMode || !this.mainEl || this._keyboardDocked || this._dragging || this._gliding || this._settling) {
      return;
    }

    if (this.activeSnap !== SNAP.MOBILE_COLLAPSED) return;

    const anchors = this._refreshAnchors();
    if (!anchors) return;

    const targetTop = anchors.collapsedTop;
    const syncMap = () => this._syncMobileSheetMap();
    if (Math.abs(targetTop - this._topPx) < 0.75) {
      syncMap();
      return;
    }

    if (this._motionEnabled) {
      this._easeToAnchor(targetTop, SNAP.MOBILE_COLLAPSED, {
        durationMs: MOBILE_GROW_EASE_MS,
        onTick: syncMap,
        onComplete: syncMap
      });
    } else {
      this._applyTop(targetTop, { snap: SNAP.MOBILE_COLLAPSED });
      syncMap();
    }
  }

  /** Leave mobile sheet mode when viewport widens */
  exitMobileMode() {
    if (!this._mobileMode) return;
    this._clearKeyboardDock();
    this._mobileMode = false;
    this._unbindMobileViewportWatch();
    this._mobileChatSheet = false;
    this.frameEl.classList.remove(
      "is-mobile-docked",
      "is-mobile-hint",
      "is-mobile-reading",
      "is-mobile-expanded",
      "is-mobile-sheet-floored"
    );
    document.body.classList.remove("is-mobile-reading", "is-mobile-expanded");
    unpinMobileReadingMap();
    const phase = document.body.dataset.phase || "open";
    if (phase === "open") {
      this.enterOpenLayout();
    } else {
      this.enterDockedHome({ animate: false });
    }
  }

  /** Initial open layout — frame at default vh; map band stays independent */
  enterOpenLayout() {
    if (this._mobileMode) {
      this._mobileMode = false;
      this._unbindMobileViewportWatch();
      this.frameEl.classList.remove("is-mobile-docked", "is-mobile-hint");
    }
    if (!this.mainEl) return;

    this._stopMotion();
    /* Body carries the open-home band; :root stays on the chat snap (25vh). */
    const openVh =
      Number.parseFloat(
        getComputedStyle(document.body).getPropertyValue("--whatimado-frame-top-default")
      ) ||
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--whatimado-frame-top-default")
      ) ||
      48;

    /** Landing snap is BOTTOM; HOME is the 3/4 sheet (frame top at 25vh). */
    this._docked = true;
    this.activeSnap = SNAP.BOTTOM;
    this._anchors = null;
    this._defaultFrameHeight = null;

    this._clearOpenHomeCompact();
    if (MOBILE_MQ.matches) {
      document.documentElement.style.removeProperty("--v2-kicker-reserve");
      document.documentElement.style.removeProperty("--whatimado-frame-top-default");
    } else {
      document.documentElement.style.setProperty("--v2-kicker-reserve", KICKER_RESERVE_DEFAULT);
    }
    document.documentElement.style.removeProperty("--v2-map-dim");
    document.documentElement.style.removeProperty("--v2-docked-frame-top");
    /* +15px grows the map band; section gap matches map → demo → Path Finder → prompt. */
    document.documentElement.style.setProperty(
      "--whatimado-frame-top",
      `calc(${openVh}vh + 15px + var(--v2-home-section-gap, 1.25rem))`
    );

    this.frameEl.classList.add("is-docked");
    this.frameEl.classList.remove("is-dragging", "is-animating", "is-gliding", "is-settling");
    document.body.classList.remove("is-frame-dragging");
    this.frameEl.dataset.snap = SNAP.BOTTOM;
    this.frameEl.style.removeProperty("top");
    document.body.classList.remove("is-hero-dismissing");

    /* Desktop landing may sit below openVh (frame.css keeps room for the map), so read where it rendered. */
    const measuredTop = this.frameEl.getBoundingClientRect().top - this.mainEl.getBoundingClientRect().top;
    this._topPx = Number.isFinite(measuredTop) && measuredTop > 0 ? measuredTop : (this.mainEl.clientHeight * openVh) / 100;
    this.frameEl.dataset.openLandingTop = String(Math.round(this._topPx));
    this._setMapDim(0);
  }

  /** Drop three-quarter compact vars so the default landing CSS can take over. */
  _clearOpenHomeCompact() {
    document.body.removeAttribute("data-home-snap");
    document.documentElement.style.removeProperty("--v2-home-compact-scale");
    document.documentElement.style.removeProperty("--v2-home-compact-gap");
    document.documentElement.style.removeProperty("--v2-home-compact-prompt-gap");
    document.documentElement.style.removeProperty("--v2-open-compact-kicker-top");
    document.documentElement.style.removeProperty("--v2-open-compact-kicker-h");
    document.documentElement.style.removeProperty("--v2-open-compact-map-h");
    document.documentElement.style.removeProperty("--v2-open-compact-map-top");
    document.documentElement.style.removeProperty("--v2-kicker-top");
    document.documentElement.style.removeProperty("--v2-map-svg-h");
  }

  /**
   * Pack map + demo + Path Finder into the band above a raised prompt (3/4 snap).
   * Equal padding: menu → map → DEMO → Path Finder → subtitle → frame.
   * @param {number} frameTopPx Dock top in main coords (mobile may paint slightly lower)
   */
  _applyOpenHomeCompact(frameTopPx) {
    if (!this.mainEl) return;
    if (this._mobileMode) {
      this._applyOpenHomeCompactMobile(frameTopPx);
      return;
    }
    const sectionGap = measureCssVarLength("--v2-home-section-gap") || 20;
    const mainTop = this.mainEl.getBoundingClientRect().top;
    const paintedTop = this.frameEl.getBoundingClientRect().top - mainTop;
    const frameEdge = Number.isFinite(paintedTop) && paintedTop > 0 ? paintedTop : frameTopPx;
    const headerH = this._mobileMode
      ? measureCssVarLength("--v2-mobile-header-h") || 56
      : measureCssVarLength("--v2-map-graph-top-pad") || 16;
    /* Band starts under the menu bar. */
    const bandTop = headerH;
    const total = Math.max(96, frameEdge - bandTop);
    const kicker = document.getElementById("frame-kicker");
    const demo = kicker?.querySelector(".v2-kicker-demo");
    const brand = kicker?.querySelector(".v2-kicker-brand");
    const sub = kicker?.querySelector(".v2-kicker-sub");

    document.body.dataset.homeSnap = "three-quarter";

    /*
     * 4 blocks + 5 pads (menu→map, map→demo, demo→brand, brand→sub, sub→frame).
     * Pads 1–4 stay equal; sub→frame gets a little extra air before the prompt.
     * Shrink type until the map slot stays usable.
     */
    const promptExtra = 10;
    const minMap = 160;
    let scale = Math.max(0.55, Math.min(1, total / 320));
    let gap = sectionGap;
    let textH = 0;
    let mapH = minMap;
    for (let i = 0; i < 10; i += 1) {
      document.documentElement.style.setProperty("--v2-home-compact-scale", String(scale));
      document.documentElement.style.setProperty("--v2-home-compact-gap", `${gap}px`);
      document.documentElement.style.setProperty("--v2-kicker-top", `${bandTop}px`);
      document.documentElement.style.setProperty("--v2-kicker-reserve", "160px");
      document.documentElement.style.setProperty("--v2-open-compact-kicker-h", "160px");
      void kicker?.offsetHeight;
      const demoH = Math.ceil(demo?.getBoundingClientRect().height || 14);
      const brandH = Math.ceil(brand?.getBoundingClientRect().height || 18);
      const subH = Math.ceil(sub?.getBoundingClientRect().height || 22);
      textH = demoH + brandH + subH;
      const free = Math.max(0, total - textH);
      const extra = Math.min(promptExtra, Math.max(0, free - minMap - 6 * 5));
      gap = Math.max(6, Math.min(sectionGap, Math.floor((free - extra) / 5)));
      mapH = free - gap * 5 - extra;
      if (mapH < minMap) {
        gap = Math.max(6, Math.floor((free - minMap - extra) / 5));
        mapH = Math.max(120, free - gap * 5 - extra);
      }
      if ((mapH >= minMap && gap >= Math.min(12, sectionGap)) || scale <= 0.55) break;
      scale = Math.max(0.55, scale - 0.05);
    }

    const finalExtra = Math.min(promptExtra, Math.max(0, total - textH - mapH - gap * 5));
    /* demo + gap + brand + gap + sub */
    const kickerH = textH + gap * 2;
    const mapTop = bandTop + gap;
    const kickerTop = Math.min(mapTop + mapH + gap, frameEdge - (gap + finalExtra) - kickerH);

    document.documentElement.style.setProperty("--v2-home-compact-scale", String(scale));
    document.documentElement.style.setProperty("--v2-home-compact-gap", `${gap}px`);
    document.documentElement.style.setProperty("--v2-home-compact-prompt-gap", `${gap + finalExtra}px`);
    document.documentElement.style.setProperty("--v2-open-compact-map-top", `${mapTop}px`);
    document.documentElement.style.setProperty("--v2-open-compact-map-h", `${mapH}px`);
    document.documentElement.style.setProperty("--v2-open-compact-kicker-h", `${kickerH}px`);
    document.documentElement.style.setProperty("--v2-open-compact-kicker-top", `${kickerTop}px`);
    document.documentElement.style.setProperty("--v2-map-svg-h", `${mapH}px`);
    document.documentElement.style.setProperty("--v2-kicker-reserve", `${kickerH}px`);
    document.documentElement.style.setProperty("--v2-kicker-top", `${kickerTop}px`);

    this.onLayout();
    requestAnimationFrame(() => {
      document.querySelector("whatimado-map")?.unlockFrameCoupling?.();
    });
  }

  /**
   * Phone home: the DEMO label, Path Finder title and subtitle are one group.
   * The group scales up (never down below the legibility floor) to fill the band
   * between the YOU node and the prompt frame. Every pad is the same --v2-home-group-pad:
   * menu / map / DEMO / title / subtitle / frame.
   * Sets this._openHomePushPx when the band is too short for the floor scale, so
   * _applyOpenHomePromptStrip can lower the frame (there is empty screen below it).
   * @param {number} frameTopPx
   */
  _applyOpenHomeCompactMobile(frameTopPx, { dry = false } = {}) {
    const root = document.documentElement;
    const pad = measureCssVarLength("--v2-home-group-pad") || 16;
    const scaleFloor = 1.05;
    /* The subtitle keeps its authored line break, so the group stops growing before line 1 would wrap. */
    const scaleCap = 1.12;
    const mainTop = this.mainEl.getBoundingClientRect().top;
    const paintedTop = this.frameEl.getBoundingClientRect().top - mainTop;
    const frameEdge = Number.isFinite(paintedTop) && paintedTop > 0 ? paintedTop : frameTopPx;
    const bandTop = measureCssVarLength("--v2-mobile-header-h") || 56;
    /* Bottom of the YOU aura (main coords): predicted from the camera model, estimated until nodes exist. */
    const predicted = document.querySelector("whatimado-map")?.predictOpenHomeAuraBottom?.();
    const auraBottom = Number.isFinite(predicted) ? predicted - mainTop : bandTop + pad + 150;
    const kicker = document.getElementById("frame-kicker");
    const demo = kicker?.querySelector(".v2-kicker-demo");
    const brand = kicker?.querySelector(".v2-kicker-brand");
    const sub = kicker?.querySelector(".v2-kicker-sub");
    document.body.dataset.homeSnap = "three-quarter";
    root.style.setProperty("--v2-home-compact-gap", `${pad}px`);
    root.style.setProperty("--v2-kicker-top", `${bandTop}px`);
    root.style.setProperty("--v2-kicker-reserve", "160px");
    root.style.setProperty("--v2-open-compact-kicker-h", "160px");

    const measureText = (scale) => {
      root.style.setProperty("--v2-home-compact-scale", String(scale));
      void kicker?.offsetHeight;
      return (
        Math.ceil(demo?.getBoundingClientRect().height || 0) +
        Math.ceil(brand?.getBoundingClientRect().height || 0) +
        Math.ceil(sub?.getBoundingClientRect().height || 0)
      );
    };

    /*
     * Band under YOU: pad, DEMO, pad, title, pad, subtitle, pad, frame.
     * The group takes the largest scale whose height fits that band.
     */
    const kickerTopFloor = auraBottom + pad;
    const free = frameEdge - pad - kickerTopFloor - 2 * pad;
    let scale = scaleFloor;
    let textH = measureText(scale);
    for (let i = 0; i < 5; i += 1) {
      scale = Math.max(0.5, Math.min(scaleCap, scale * (free / Math.max(1, textH))));
      textH = measureText(scale);
    }
    while (textH > free && scale > 0.5) {
      scale = Math.max(0.5, scale - 0.02);
      textH = measureText(scale);
    }

    /* Too short for the legibility floor: ask for a lower frame instead of shrinking type. */
    this._openHomePushPx = 0;
    if (scale < scaleFloor) {
      const floorH = measureText(scaleFloor);
      this._openHomePushPx = Math.max(0, kickerTopFloor + 3 * pad + floorH - frameEdge);
      scale = scaleFloor;
      textH = floorH;
    } else {
      textH = measureText(scale);
    }

    /* Equal pads: aura / DEMO / title / subtitle / frame share whatever height the band has. */
    const lowerPad = Math.max(pad, Math.floor(((frameEdge - auraBottom - textH) / 4) * 4) / 4);
    const kickerTop = auraBottom + lowerPad;
    const kickerH = textH + lowerPad * 2;
    const mapTop = bandTop;
    /*
     * Stage height must not depend on where YOU lands: the SVG is centred in it, so a stage
     * that tracks YOU would move YOU. It runs to the frame instead (nodes never sit below YOU).
     */
    const stageH = Math.max(120, frameEdge - mapTop);

    root.style.setProperty("--v2-home-compact-scale", String(scale));
    root.style.setProperty("--v2-home-compact-gap", `${lowerPad}px`);
    root.style.setProperty("--v2-home-compact-prompt-gap", `${lowerPad}px`);
    root.style.setProperty("--v2-open-compact-map-top", `${mapTop}px`);
    root.style.setProperty("--v2-open-compact-map-h", `${stageH}px`);
    root.style.setProperty("--v2-open-compact-kicker-h", `${kickerH}px`);
    root.style.setProperty("--v2-open-compact-kicker-top", `${kickerTop}px`);
    root.style.setProperty("--v2-map-svg-h", `${stageH}px`);
    root.style.setProperty("--v2-kicker-reserve", `${kickerH}px`);
    root.style.setProperty("--v2-kicker-top", `${kickerTop}px`);
    if (dry) return;

    this.onLayout();
    requestAnimationFrame(() => {
      document.querySelector("whatimado-map")?.unlockFrameCoupling?.();
    });
  }

  /** After first prompt — fade home copy; stay at landing so the map stays fully visible */
  enterDockedHome({ animate = true } = {}) {
    if (!this.mainEl) return;
    if (document.body.classList.contains("is-chat-full-stage")) {
      this.raiseChatForTyping({ animate });
      return;
    }

    this._stopMotion();
    this._docked = true;
    this.frameEl.classList.add("is-docked");

    const mainRect = this.mainEl.getBoundingClientRect();
    const frameRect = this.frameEl.getBoundingClientRect();
    this._topPx = frameRect.top - mainRect.top;
    this._syncMapBandLayout(this._topPx);

    this._dockTransition = Boolean(animate && this._motionEnabled);
    this.activeSnap = SNAP.HOME;
    document.body.classList.add("is-hero-dismissing");

    requestAnimationFrame(() => {
      this._captureDefaultMetrics();
      const anchors = this._refreshAnchors();
      if (!anchors) return;

      const alreadyHome = Math.abs(this._topPx - anchors.homeBase) < 8;

      if (animate && this._motionEnabled && !alreadyHome) {
        this._easeToAnchor(anchors.homeBase, SNAP.HOME, { finalizeDock: true });
      } else {
        document.documentElement.style.setProperty("--v2-kicker-reserve", "0px");
        this._applyTop(anchors.homeBase, { snap: SNAP.HOME });
        this.onDockProgress(anchors.homeBase);
        this._finishDockTransition();
      }
    });
  }

  /**
   * Lift the prompt sheet to the top snap so chat can use the full frame.
   * Keeps the mobile keyboard pin if the composer is already focused.
   * @param {{ animate?: boolean }} [options]
   */
  raiseChatForTyping({ animate = true } = {}) {
    if (!this.mainEl) return;

    if (this._mobileMode) {
      this._mobileChatSheet = true;
      this.snapTo(SNAP.MOBILE_EXPANDED, { animate });
      if (this._keyboardDocked || document.body.classList.contains("is-mobile-composer-focus")) {
        const anchors = this._refreshAnchors();
        if (anchors) {
          const mainRect = this.mainEl.getBoundingClientRect();
          this._keyboardFrozenTop = mainRect.top + (anchors.expandedTop ?? anchors.topLock);
        }
        this.syncMobileKeyboard();
      }
      return;
    }

    if (!this._docked) {
      this._stopMotion();
      this._docked = true;
      this.frameEl.classList.add("is-docked");
      document.body.classList.add("is-hero-dismissing");
      document.documentElement.style.setProperty("--v2-kicker-reserve", "0px");
    }
    this.snapTo(SNAP.TOP, { animate });
  }

  /** @param {typeof SNAP[keyof typeof SNAP]} snapId */
  snapTo(snapId, { animate = true } = {}) {
    if (!this.mainEl) return;

    this._stopMotion();
    const anchors = this._refreshAnchors();
    if (!anchors) return;

    const target = {
      [SNAP.TOP]: anchors.topLock,
      [SNAP.HOME]: anchors.homeBase,
      [SNAP.BOTTOM]: anchors.bottomCushion,
      [SNAP.MOBILE_EXPANDED]: anchors.expandedTop ?? anchors.topLock,
      [SNAP.MOBILE_COLLAPSED]: anchors.readingTop ?? anchors.collapsedTop,
      [SNAP.MOBILE_FOCUS]: anchors.mapFocusTop ?? anchors.typingTop
    }[snapId];
    if (!Number.isFinite(target)) return;

    this.activeSnap = snapId;
    if (this._mobileMode) this._applyMobileSnapClasses(snapId);
    if (animate && this._motionEnabled) {
      this._easeToAnchor(target, snapId, {
        onTick: this._mobileMode ? () => this._syncMobileSheetMap() : undefined,
        onComplete: () => {
          if (this._mobileMode) this._syncMobileSheetMap({ fit: true });
          this.frameEl.dispatchEvent(new CustomEvent("dock-settled", { bubbles: true }));
        }
      });
    } else {
      this._applyTop(target, { snap: snapId });
      if (this._mobileMode) this._syncMobileSheetMap({ fit: true });
      this.frameEl.dispatchEvent(new CustomEvent("dock-settled", { bubbles: true }));
    }
  }

  remeasure() {
    if (
      !this._docked ||
      !this.mainEl ||
      this._dragging ||
      this._gliding ||
      this._settling ||
      this._dockTransition
    ) {
      return;
    }

    const anchors = this._refreshAnchors();
    if (!anchors) return;

    if (this._mobileMode) {
      if (this._keyboardDocked || document.body.classList.contains("is-mobile-composer-focus")) {
        this.syncMobileKeyboard();
        return;
      }
      this.growForContent();
      this._applyTop(clampTop(this._topPx, anchors), { snap: this.activeSnap });
      return;
    }

    const target = {
      [SNAP.TOP]: anchors.topLock,
      [SNAP.HOME]: anchors.homeBase,
      [SNAP.BOTTOM]: anchors.bottomCushion
    }[this.activeSnap];

    this._applyTop(target, { snap: this.activeSnap });
  }

  /**
   * @param {PointerEvent} event
   */
  onDragStart(event) {
    if (!this._docked || !this.mainEl || event.button !== 0) return false;

    this._stopMotion();
    this._dragging = true;
    this._dragSamples = [{ y: event.clientY, t: performance.now() }];
    this._refreshAnchors();

    /** Bake CSS vh top into main-relative px so the first move is 1:1 */
    const mainRect = this.mainEl.getBoundingClientRect();
    const frameRect = this.frameEl.getBoundingClientRect();
    this._topPx = frameRect.top - mainRect.top - this._timelineInsetPx();

    const mapEl = document.getElementById("possibility-map");
    const mapStage = mapEl?.querySelector(".whatimado-map__stage");
    this._dimMapBottom = mapStage
      ? mapStage.getBoundingClientRect().bottom - mainRect.top
      : this.mainEl.clientHeight * 0.42;

    this._pointer = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startTop: this._topPx
    };
    this._pendingClientY = event.clientY;

    this.frameEl.classList.add("is-dragging");
    this.frameEl.classList.remove("is-animating");
    document.body.classList.add("is-frame-dragging");
    this.frameEl.dispatchEvent(new CustomEvent("frame-drag-start", { bubbles: true }));
    return true;
  }

  /**
   * @param {PointerEvent} event
   */
  onDragMove(event) {
    if (!this._dragging || !this._pointer || event.pointerId !== this._pointer.pointerId || !this.mainEl) {
      return;
    }

    this._pendingClientY = event.clientY;
    this._dragSamples.push({ y: event.clientY, t: performance.now() });
    if (this._dragSamples.length > 8) this._dragSamples.shift();

    if (this._dragRaf !== null) return;

    this._dragRaf = requestAnimationFrame(() => {
      this._dragRaf = null;
      this._flushDragMove();
    });
  }

  /** Free drag — 1:1 with pointer, no anchor magnetism */
  _flushDragMove() {
    if (!this._dragging || !this._pointer || !this.mainEl || !this._anchors) return;

    const dy = this._pendingClientY - this._pointer.startY;
    const next = clampTop(this._pointer.startTop + dy, this._anchors);
    this._applyTop(next, { layout: false });
    if (this._mobileMode && this._mobileChatSheet) {
      const anchors = this._anchors;
      const readingTop = anchors.readingTop ?? anchors.collapsedTop;
      const expandedTop = anchors.expandedTop ?? anchors.topLock;
      const mapFocusTop = anchors.mapFocusTop ?? anchors.typingTop;
      const midExpandRead = (expandedTop + readingTop) / 2;
      const midReadMap = (readingTop + mapFocusTop) / 2;
      if (next <= midExpandRead) {
        this._applyMobileSnapClasses(SNAP.MOBILE_EXPANDED);
      } else if (next <= midReadMap) {
        this._applyMobileSnapClasses(SNAP.MOBILE_COLLAPSED);
      } else {
        this._applyMobileSnapClasses(SNAP.MOBILE_FOCUS);
      }
      this._syncMobileSheetMap();
    }
  }

  /**
   * @param {PointerEvent} event
   */
  onDragEnd(event) {
    if (!this._dragging || !this._pointer || event.pointerId !== this._pointer.pointerId || !this.mainEl) {
      return;
    }

    if (this._dragRaf !== null) {
      cancelAnimationFrame(this._dragRaf);
      this._dragRaf = null;
      this._flushDragMove();
    }

    this._dragging = false;
    const startTop = this._pointer.startTop;
    this._pointer = null;
    this.frameEl.classList.remove("is-dragging");
    document.body.classList.remove("is-frame-dragging");
    this.frameEl.dispatchEvent(new CustomEvent("frame-drag-end", { bubbles: true }));
    this._dimMapBottom = null;

    const releaseVelocity = this._motionEnabled ? computeReleaseVelocity(this._dragSamples) : 0;
    this._dragSamples = [];

    /** Clicking the rail without a real pull must not snap away from the landing spot */
    if (Math.abs(this._topPx - startTop) < 6 && Math.abs(releaseVelocity) < GLIDE_MIN_SPEED) {
      return;
    }

    if (Math.abs(releaseVelocity) < GLIDE_MIN_SPEED || !this._motionEnabled) {
      this._finalizeSnap(releaseVelocity);
      return;
    }

    this._velocityY = releaseVelocity;
    this._startGlide();
  }

  /** Inertial glide — friction decay like map nodes, no anchor stickiness mid-glide */
  _startGlide() {
    this._gliding = true;
    this.frameEl.classList.add("is-gliding");

    const step = () => {
      if (!this._gliding || !this.mainEl) return;

      const anchors = this._anchors ?? this._refreshAnchors();
      if (!anchors) {
        this._stopMotion();
        return;
      }

      this._velocityY *= GLIDE_FRICTION;
      let next = this._topPx + this._velocityY;

      if (next <= anchors.topLock) {
        next = anchors.topLock;
        this._velocityY = 0;
      } else if (next >= anchors.bottomCushion) {
        next = anchors.bottomCushion;
        this._velocityY = 0;
      }

      this._applyTop(next, { layout: false });
      if (this._mobileMode) this._syncMobileSheetMap();

      if (Math.abs(this._velocityY) < GLIDE_MIN_SPEED) {
        this._gliding = false;
        this.frameEl.classList.remove("is-gliding");
        this._finalizeSnap(this._velocityY);
        return;
      }

      this._glideRaf = requestAnimationFrame(step);
    };

    this._glideRaf = requestAnimationFrame(step);
  }

  /** Once glide slows, pick anchor via midway zones + velocity bias, then ease in */
  _finalizeSnap(velocityY) {
    const anchors = this._refreshAnchors();
    if (!anchors) return;

    const openHome =
      document.body.dataset.phase === "open" && !document.body.classList.contains("is-hero-dismissing");

    let snap;
    let target;

    if (this._mobileMode && !this._mobileChatSheet) {
      /* Open home: focus = landing under kicker, collapsed = 3/4 (25vh), expanded = under menu. */
      const openAnchors = {
        ...anchors,
        typingTop: anchors.homePromptTop,
        mapFocusTop: anchors.homePromptTop
      };
      snap = resolveMobileSnap(this._topPx, velocityY, openAnchors);
      target = {
        [SNAP.MOBILE_EXPANDED]: anchors.expandedTop ?? anchors.topLock,
        [SNAP.MOBILE_COLLAPSED]: anchors.readingTop ?? anchors.collapsedTop,
        [SNAP.MOBILE_FOCUS]: anchors.homePromptTop ?? anchors.mapFocusTop
      }[snap];
      this._applyMobileSnapClasses(snap);
    } else if (this._mobileMode) {
      snap = resolveMobileSnap(this._topPx, velocityY, anchors);
      target = {
        [SNAP.MOBILE_EXPANDED]: anchors.expandedTop ?? anchors.topLock,
        [SNAP.MOBILE_COLLAPSED]: anchors.readingTop ?? anchors.collapsedTop,
        [SNAP.MOBILE_FOCUS]: anchors.mapFocusTop ?? anchors.typingTop
      }[snap];
      this._applyMobileSnapClasses(snap);
    } else {
      snap = resolveSnap(this._topPx, velocityY, anchors);
      /* Open home BOTTOM = default landing; HOME = 3/4 sheet at 25vh. */
      if (openHome && snap === SNAP.BOTTOM) {
        this.enterOpenLayout();
        this.frameEl.dispatchEvent(new CustomEvent("dock-settled", { bubbles: true }));
        return;
      }
      target = {
        [SNAP.TOP]: anchors.topLock,
        [SNAP.HOME]: anchors.homeBase,
        [SNAP.BOTTOM]: anchors.bottomCushion
      }[snap];
    }

    this.activeSnap = snap;

    /* Only the 3/4 sheet packs the home stack; top/expanded covers the map. */
    const compactSnaps = snap === SNAP.HOME || snap === SNAP.MOBILE_COLLAPSED;
    const landingSnaps = snap === SNAP.MOBILE_FOCUS || snap === SNAP.BOTTOM;

    const afterSettle = () => {
      if (openHome && compactSnaps) {
        this._applyOpenHomeCompact(this._topPx);
      } else if (openHome && landingSnaps && this._mobileMode && !this._mobileChatSheet) {
        /* Landing / focus: keep the short packed prompt strip under the titles. */
        this._applyOpenHomePromptStrip(this._topPx);
      } else if (openHome && landingSnaps) {
        this._clearOpenHomeCompact();
      }
      if (this._mobileMode) this._syncMobileSheetMap({ fit: true });
      this.frameEl.dispatchEvent(new CustomEvent("dock-settled", { bubbles: true }));
    };

    if (this._motionEnabled) {
      this._easeToAnchor(target, snap, {
        durationMs: this._mobileMode ? MOBILE_GLIDE_EASE_MS : SNAP_EASE_MS,
        onTick: this._mobileMode
          ? () => {
              this._syncMobileSheetMap();
              if (openHome && compactSnaps) this._applyOpenHomeCompact(this._topPx);
            }
          : openHome && compactSnaps
            ? () => this._applyOpenHomeCompact(this._topPx)
            : undefined,
        onComplete: afterSettle
      });
    } else {
      this._applyTop(target, { snap });
      afterSettle();
    }
  }

  /** @param {typeof SNAP[keyof typeof SNAP]} snap */
  _applyMobileSnapClasses(snap) {
    const expanded = snap === SNAP.MOBILE_EXPANDED;
    const reading = snap === SNAP.MOBILE_COLLAPSED || expanded;
    const mapFocus = snap === SNAP.MOBILE_FOCUS;
    const floored = this._mobileChatSheet && (expanded || snap === SNAP.MOBILE_COLLAPSED);
    this.frameEl.classList.toggle("is-mobile-typing", mapFocus);
    this.frameEl.classList.toggle("is-mobile-reading", reading);
    this.frameEl.classList.toggle("is-mobile-expanded", expanded);
    this.frameEl.classList.toggle("is-mobile-sheet-floored", floored);
    document.body.classList.toggle("is-mobile-reading", reading);
    document.body.classList.toggle("is-mobile-expanded", expanded);
  }

  /**
   * Mid snap: fit map in menu→frame gap.
   * Bottom snap: fill the screen above the composer strip.
   * Top snap: leave map frozen (no resize).
   */
  _syncMobileSheetMap({ fit = false } = {}) {
    if (!this._mobileMode) return;
    this._fitSheetMap = fit;
    syncMobileReadingMap(this);
    this._fitSheetMap = false;
  }

  /** Finalize hero dismiss — sync map band once, then map locks from frame. */
  _finishDockTransition() {
    this._dockTransition = false;
    document.body.classList.remove("is-hero-dismissing");
    document.documentElement.style.setProperty("--v2-kicker-reserve", "0px");
    this._syncMapBandLayout(this._topPx);
    this.onDockSettled();
  }

  /**
   * Smooth quintic ease into the chosen anchor — no oscillation.
   * @param {number} targetTop
   * @param {typeof SNAP[keyof typeof SNAP]} snapId
   * @param {{ finalizeDock?: boolean }} [options]
   */
  _easeToAnchor(targetTop, snapId, { finalizeDock = false, durationMs = SNAP_EASE_MS, onTick, onComplete } = {}) {
    this._stopMotion();
    this._settling = true;
    this.frameEl.classList.add("is-settling");

    const startTop = this._topPx;
    const startTime = performance.now();
    const startKicker = finalizeDock ? measureCssVarLength("--v2-kicker-reserve") : 0;

    const tick = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = easeOutQuint(t);
      const next = startTop + (targetTop - startTop) * eased;

      if (finalizeDock && startKicker > 0) {
        const kickerPx = startKicker * (1 - eased);
        document.documentElement.style.setProperty("--v2-kicker-reserve", `${kickerPx}px`);
      }

      if (finalizeDock) {
        this._syncMapBandLayout(next);
        this.onDockProgress(next);
      }

      this._applyTop(next, { layout: t >= 1, snap: t >= 1 ? snapId : null });
      onTick?.(next, t);

      if (t < 1) {
        this._settleRaf = requestAnimationFrame(tick);
        return;
      }

      this._settling = false;
      this.frameEl.classList.remove("is-settling");
      this.activeSnap = snapId;
      this.frameEl.dataset.snap = snapId;

      if (finalizeDock) {
        this._finishDockTransition();
      }

      onComplete?.();
    };

    this._settleRaf = requestAnimationFrame(tick);
  }

  /** Height of the mission summary. Added to the painted frame top, not the drag position. */
  _timelineInsetPx() {
    if (!document.body.classList.contains("has-map-timeline")) return 0;
    return measureCssVarLength("--v2-timeline-h") || 0;
  }

  /**
   * Where the phone frame paints for a dock top.
   * @param {number} topPx
   */
  _mobileFrameScreenTop(topPx) {
    const mainTop = this.mainEl?.getBoundingClientRect().top ?? 0;
    const promptDrop = measureCssVarLength("--v2-mobile-prompt-drop") || 8;
    return topPx + mainTop + promptDrop + this._timelineInsetPx();
  }

  /** Re-apply the current dock top after the timeline shows or hides. */
  refreshTimelineInset() {
    if (!Number.isFinite(this._topPx) || !this._docked) return;
    this._applyTop(this._topPx, { snap: this.activeSnap, layout: false });
  }

  /**
   * @param {number} topPx
   * @param {{ snap?: typeof SNAP[keyof typeof SNAP]|null, layout?: boolean }} [options]
   */
  _applyTop(topPx, { snap = null, layout = true } = {}) {
    if (!this.mainEl) return;

    if (this._keyboardDocked) return;

    this._topPx = topPx;

    if (this._mobileMode) {
      const bottomInset = measureCssVarLength("--v2-mobile-bottom-inset") || 0;
      const openHome =
        document.body.dataset.phase === "open" && !this._mobileChatSheet;
      /*
       * Open-home landing/3/4 prompt stays a short strip under the titles.
       * Only floor-stretch for chat sheets (and open-home expanded/reading covers).
       */
      const openHomeSheet =
        openHome &&
        (this.frameEl.classList.contains("is-mobile-reading") ||
          this.frameEl.classList.contains("is-mobile-expanded"));
      const floored =
        openHomeSheet ||
        (this._mobileChatSheet &&
          (this.frameEl.classList.contains("is-mobile-sheet-floored") ||
            this.frameEl.classList.contains("is-mobile-reading") ||
            this.frameEl.classList.contains("is-mobile-expanded")));
      this.frameEl.style.top = `${this._mobileFrameScreenTop(topPx)}px`;
      if (floored) {
        this.frameEl.classList.add("is-mobile-sheet-floored");
        this.frameEl.style.bottom = `${bottomInset}px`;
        this.frameEl.style.removeProperty("height");
      } else {
        this.frameEl.classList.remove("is-mobile-sheet-floored");
        this.frameEl.style.bottom = "auto";
        if (openHome && this.frameEl.classList.contains("is-mobile-typing")) {
          this.frameEl.style.height = `${measureMobileFrameChrome(this.frameEl)}px`;
        }
      }
    } else {
      this.frameEl.style.top = `${topPx + this._timelineInsetPx()}px`;
    }

    if (snap) {
      this.frameEl.dataset.snap = snap;
    }

    if (!this._mobileMode) {
      this._setMapDim(
        mapDimStrength(topPx, this.mainEl, this._dragging ? this._dimMapBottom ?? undefined : undefined)
      );
      if (this._docked && !this._dockTransition) this.onDockProgress(topPx);
    }
    if (layout) {
      this.onLayout();
      if (this._mobileMode) this._syncMobileFocusLift();
    }
  }

  /** @param {number} strength 0–1 */
  _setMapDim(strength) {
    document.documentElement.style.setProperty("--v2-map-dim", String(Math.max(0, Math.min(1, strength))));
    this.frameEl.style.setProperty("--v2-frame-elevation", String(Math.max(0, Math.min(1, strength))));
  }
}
