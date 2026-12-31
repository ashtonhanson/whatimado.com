import { FrameDockController, SNAP } from "../frame-dock.js?v=20261230-smooth6";
import { FrameBreatheController } from "../frame-breathe.js";

import { buildFrameTemplate } from "../frame/template.js";
import {
  PLACEHOLDER_FADE_MS,
  PLACEHOLDER_CYCLE_MS_MIN,
  PLACEHOLDER_CYCLE_MS_MAX,
  SCROLL_BOUNCE_MAX,
  SCROLL_BOUNCE_RELEASE_MS,
  SCROLL_THUMB_MIN_SCALE
} from "../frame/constants.js";
import { getBrand, getExamplePrompts } from "../config.js";
import {
  clearComposerDraft,
  readComposerDraftForCurrentScope,
  scheduleComposerDraftSave
} from "../state/composer-draft.js";

export class WhatimadoFrame extends HTMLElement {
  static get observedAttributes() {
    return ["anchor", "max-growth"];
  }

  constructor() {
    super();
    /** @type {HTMLElement|null} */
    this._body = null;
    /** @type {HTMLElement|null} */
    this._bodyContent = null;
    /** @type {HTMLElement|null} */
    this._scrollRail = null;
    /** @type {HTMLElement|null} */
    this._scrollThumb = null;
    /** @type {HTMLFormElement|null} */
    this._composerForm = null;
    /** @type {HTMLTextAreaElement|null} */
    this._composerInput = null;
    /** @type {HTMLButtonElement|null} */
    this._sendBtn = null;
    /** @type {HTMLButtonElement|null} */
    this._scrollBottomBtn = null;
    /** @type {(event: Event) => void} */
    this._onSendPointerDown = (event) => {
      event.preventDefault();
    };
    /** @type {(event: Event) => void} */
    this._onScrollBottomClick = () => this.scrollChatToBottom({ behavior: "smooth" });
    /** @type {ResizeObserver|null} */
    this._resizeObserver = null;
    /** @type {boolean} */
    this._built = false;
    /** @type {number|null} */
    this._placeholderTimer = null;
    /** @type {number} */
    this._placeholderIndex = 0;
    /** @type {boolean} */
    this._placeholderPaused = false;
    /** @type {number} */
    this._overscrollY = 0;
    /** @type {number|null} */
    this._bounceReleaseTimer = null;
    /** @type {number|null} */
    this._springCleanupTimer = null;
    /** @type {boolean} */
    this._bounceEnabled = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    /** @type {number} */
    this._touchStartY = 0;
    /** @type {number} */
    this._touchStartScroll = 0;
    /** @type {number} */
    this._baseThumbHeight = 28;
    /** @type {FrameDockController|null} */
    this._dock = null;
    /** @type {FrameBreatheController|null} */
    this._breathe = null;
    /** @type {HTMLElement|null} */
    this._dragRail = null;
    /** @type {HTMLElement|null} */
    this._resourcesFold = null;
    /** @type {HTMLTextAreaElement|null} */
    this._autosizeProbe = null;
    /** @type {HTMLButtonElement|null} */
    this._resourcesStickyBtn = null;
    /** @type {HTMLElement|null} */
    this._resourcesSheet = null;

    /** @type {boolean} */
    this._suppressMobileFocusGlide = false;
    /** @type {boolean} */
    this._submittingComposer = false;

    this._onComposerPointerDown = () => {
      if (this._dock?.mobileMode) this._dock.captureFocusViewport?.();
    };
    this._onComposerFocus = () => {
      this._composerInput?.classList.add("is-focused");
      this._pausePlaceholderCycle();
      if (this._dock?.mobileMode) {
        this._dock.captureFocusViewport?.();
        this._dock.cancelMobileComposerFocusRelease?.();
        window.scrollTo(0, 0);
        document.body.classList.add("is-mobile-composer-focus");
        this._dock.syncMobileKeyboard();
        // iOS often scrolls after the focus event — re-lock on the next frames.
        requestAnimationFrame(() => {
          window.scrollTo(0, 0);
          this._dock?.syncMobileKeyboard();
        });
        window.setTimeout(() => {
          window.scrollTo(0, 0);
          this._dock?.syncMobileKeyboard();
        }, 50);
        window.setTimeout(() => {
          window.scrollTo(0, 0);
          this._dock?.syncMobileKeyboard();
        }, 250);
        if (this._suppressMobileFocusGlide || this._dock.activeSnap === SNAP.MOBILE_FOCUS) return;
        // Chat stays at the ¾ reading snap so the constellation stays above
        // the frame and the sheet does not drop to the floor while typing.
        if (this._dock._mobileChatSheet) return;
        // Open home (landing / 3/4): keep the current sheet — do not glide or reflow.
        if (document.body.dataset.phase === "open") return;
      }
      if (!this._suppressMobileFocusGlide) this._dock?.mobileGlideToTyping();
    };
    this._onComposerBlur = (event) => {
      // Clicking Send blurs the textarea first and can steal the click — ignore.
      const next = /** @type {Event & { relatedTarget?: EventTarget|null }} */ (event).relatedTarget;
      if (next instanceof Element && next.closest(".whatimado-frame__composer-send")) {
        return;
      }
      this._composerInput?.classList.remove("is-focused");
      if (this._submittingComposer) return;
      if (this._dock?.mobileMode) {
        this._dock.releaseMobileComposerFocus?.();
        this._dock.syncMobileKeyboard();
        this._maybeResumePlaceholderCycle();
        return;
      }
      document.body.classList.remove("is-mobile-composer-focus");
      this._dock?.syncMobileKeyboard();
      this._maybeResumePlaceholderCycle();
    };
    this._onComposerInput = () => this._onComposerInputChange();
    this._onComposerViewportResize = () => this._autosizeComposer();
    this._onTaskFocus = (event) => {
      if (!this._dock?.mobileMode || !event.target.matches(".v2-mission-chat__input")) return;
      if (event.type === "focusin") {
        this._onComposerFocus();
      } else {
        this._onComposerBlur(event);
      }
    };
    this._onBodyScroll = () => {
      this._updateScrollFade();
      this._updateCustomScrollbar();
      this._updateScrollBottomBtn();
    };
    this._onWheel = (event) => this._handleWheelOverscroll(event);
    this._onTouchStart = (event) => this._handleTouchStart(event);
    this._onTouchMove = (event) => this._handleTouchMove(event);
    this._onTouchEnd = () => this._releaseOverscroll();
    this._onDragPointerDown = (event) => this._handleDragPointerDown(event);
    this._onDragPointerMove = (event) => this._handleDragPointerMove(event);
    this._onDragPointerUp = (event) => this._handleDragPointerUp(event);
    this._onResourcesStickyClick = () => this.toggleResourcesSheet();
  }

  connectedCallback() {
    if (!this._built) this._build();
    this._applyAnchorStyles();
    this._observeBody();
    this._composerForm?.addEventListener("submit", this._onSubmit);
    this._composerInput?.addEventListener("keydown", this._onKeydown);
    this._composerInput?.addEventListener("pointerdown", this._onComposerPointerDown);
    this._composerInput?.addEventListener("focus", this._onComposerFocus);
    this._composerInput?.addEventListener("blur", this._onComposerBlur);
    this._composerInput?.addEventListener("input", this._onComposerInput);
    window.addEventListener("resize", this._onComposerViewportResize);
    window.visualViewport?.addEventListener("resize", this._onComposerViewportResize);
    this._body?.addEventListener("focusin", this._onTaskFocus);
    this._body?.addEventListener("focusout", this._onTaskFocus);
    this._body?.addEventListener("scroll", this._onBodyScroll, { passive: true });
    this._body?.addEventListener("wheel", this._onWheel, { passive: false });
    this._body?.addEventListener("touchstart", this._onTouchStart, { passive: true });
    this._body?.addEventListener("touchmove", this._onTouchMove, { passive: false });
    this._body?.addEventListener("touchend", this._onTouchEnd, { passive: true });
    this._body?.addEventListener("touchcancel", this._onTouchEnd, { passive: true });
    this._initPlaceholderCycle();
    this._initDock();
    requestAnimationFrame(() => {
      this._updateScrollState();
      this._initPhaseLayout();
    });
  }

  disconnectedCallback() {
    this._stopPlaceholderCycle();
    this._resizeObserver?.disconnect();
    this._composerForm?.removeEventListener("submit", this._onSubmit);
    this._composerInput?.removeEventListener("keydown", this._onKeydown);
    this._composerInput?.removeEventListener("pointerdown", this._onComposerPointerDown);
    this._composerInput?.removeEventListener("focus", this._onComposerFocus);
    this._composerInput?.removeEventListener("blur", this._onComposerBlur);
    this._composerInput?.removeEventListener("input", this._onComposerInput);
    window.removeEventListener("resize", this._onComposerViewportResize);
    window.visualViewport?.removeEventListener("resize", this._onComposerViewportResize);
    this._body?.removeEventListener("focusin", this._onTaskFocus);
    this._body?.removeEventListener("focusout", this._onTaskFocus);
    this._sendBtn?.removeEventListener("pointerdown", this._onSendPointerDown);
    this._scrollBottomBtn?.removeEventListener("click", this._onScrollBottomClick);
    this._resourcesStickyBtn?.removeEventListener("click", this._onResourcesStickyClick);
    this._body?.removeEventListener("scroll", this._onBodyScroll);
    this._body?.removeEventListener("wheel", this._onWheel);
    this._body?.removeEventListener("touchstart", this._onTouchStart);
    this._body?.removeEventListener("touchmove", this._onTouchMove);
    this._body?.removeEventListener("touchend", this._onTouchEnd);
    this._body?.removeEventListener("touchcancel", this._onTouchEnd);
    this._dragRail?.removeEventListener("pointerdown", this._onDragPointerDown);
    this._autosizeProbe?.remove();
    this._autosizeProbe = null;
    this.removeEventListener("pointermove", this._onDragPointerMove);
    this.removeEventListener("pointerup", this._onDragPointerUp);
    this.removeEventListener("pointercancel", this._onDragPointerUp);
    document.removeEventListener("pointermove", this._onDragPointerMove);
    document.removeEventListener("pointerup", this._onDragPointerUp);
    document.removeEventListener("pointercancel", this._onDragPointerUp);
    this._clearBounceReleaseTimer();
    this._clearSpringCleanupTimer();
    this._breathe?.stop();
  }

  attributeChangedCallback(name) {
    if (name === "anchor" || name === "max-growth") {
      this._applyAnchorStyles();
      this._updateScrollState();
    }
  }

  /** @returns {HTMLElement} */
  get bodyEl() {
    if (!this._body) this._build();
    return /** @type {HTMLElement} */ (this._body);
  }

  /** @returns {HTMLTextAreaElement|null} */
  get composerInput() {
    return this._composerInput;
  }

  /** Scroll the chat column to the top without clearing state. */
  scrollChatToTop({ behavior = "auto" } = {}) {
    if (!this._body) return;
    const motion =
      behavior === "smooth" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "smooth"
        : "auto";
    this._body.scrollTo({ top: 0, behavior: motion });
    this._updateScrollFade();
    this._updateCustomScrollbar();
    this._updateScrollBottomBtn();
  }

  /** Scroll the chat column to the newest content at the bottom. */
  scrollChatToBottom({ behavior = "smooth" } = {}) {
    if (!this._body) return;
    const motion =
      behavior === "smooth" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "smooth"
        : "auto";
    this._body.scrollTo({ top: this._body.scrollHeight, behavior: motion });
    this._updateScrollFade();
    this._updateCustomScrollbar();
    this._updateScrollBottomBtn();
  }

  /**
   * Thin Resources fold under the drag handle — expand or collapse the list.
   * @param {boolean} [open]
   */
  toggleResourcesSheet(open) {
    const btn = this._resourcesStickyBtn;
    const sheet = this._resourcesSheet;
    const fold = this._resourcesFold;
    if (!btn || !sheet || fold?.hidden) return;
    const next = typeof open === "boolean" ? open : btn.getAttribute("aria-expanded") !== "true";
    btn.setAttribute("aria-expanded", next ? "true" : "false");
    btn.classList.toggle("is-open", next);
    fold?.classList.toggle("is-open", next);
    sheet.hidden = !next;
    sheet.classList.toggle("is-open", next);
  }

  /**
   * Sync the Resources fold from the rail payload.
   * @param {{ html: string, region: string, visible: boolean }} payload
   */
  setResourcesSheetContent({ html = "", region = "", visible = false } = {}) {
    const btn = this._resourcesStickyBtn;
    const sheet = this._resourcesSheet;
    const fold = this._resourcesFold;
    const list = this.querySelector("#whatimado-frame-resources-list");
    const regionEl = this.querySelector("#whatimado-frame-resources-region");
    if (!(btn instanceof HTMLButtonElement) || !sheet || !(list instanceof HTMLElement)) return;
    if (regionEl instanceof HTMLElement) regionEl.textContent = region;
    list.innerHTML = html;
    const show = Boolean(visible && html.trim());
    if (fold) fold.hidden = !show;
    this.classList.toggle("has-resources-sticky", show);
    if (!show) this.toggleResourcesSheet(false);
  }

  /** Restore unsent composer text for the current session/journey scope. */
  restoreComposerDraft() {
    const text = readComposerDraftForCurrentScope();
    if (!this._composerInput || !text) return;
    this._composerInput.value = text;
    this._pausePlaceholderCycle();
    this._autosizeComposer();
  }

  focusComposer({ glideOnMobile = true } = {}) {
    if (!glideOnMobile) this._suppressMobileFocusGlide = true;
    this._composerInput?.focus({ preventScroll: true });
    if (!glideOnMobile) {
      requestAnimationFrame(() => {
        this._suppressMobileFocusGlide = false;
      });
    }
  }

  setComposerEnabled(enabled) {
    if (this._composerInput) this._composerInput.disabled = !enabled;
    const sendBtn = this._composerForm?.querySelector("button[type=submit]");
    if (sendBtn) sendBtn.disabled = !enabled;
  }

  /** Hero dismissed — collapse kicker gap and slide to Home Base */
  onHeroDismissed({ animate = true } = {}) {
    this._breathe?.stop();
    if (window.matchMedia("(max-width: 900px)").matches) {
      this._dock?.enterMobileChatMode();
      return;
    }
    this._dock?.enterDockedHome({ animate });
  }

  /** Re-measure snap anchors on resize */
  remeasureDock() {
    this._dock?.remeasure();
  }

  /** Drop or restore the prompt after the mission summary shows or hides. */
  applyTimelineInset() {
    this._dock?.refreshTimelineInset();
  }

  /** Sync keyboard pin + focus lift (deterministic, no timed retries). */
  scheduleMobileComposerFocusResync() {
    this._dock?.scheduleMobileComposerFocusResync();
  }

  syncMobileKeyboard() {
    this._dock?.syncMobileKeyboard();
  }

  /** Viewport crossed mobile breakpoint — re-init dock mode */
  reinitLayoutForViewport() {
    if (window.matchMedia("(max-width: 900px)").matches) {
      this._initPhaseLayout();
      return;
    }
    this._dock?.exitMobileMode();
  }

  /** True while the user is dragging the prompt frame. */
  isDragging() {
    return Boolean(this._dock?._dragging);
  }

  /** True while the frame is easing into dock after hero dismiss. */
  isDockSettling() {
    return this._dock?.isInDockTransition ?? false;
  }

  _initPhaseLayout() {
    const phase = document.body.dataset.phase || "open";
    if (phase === "open") {
      this._breathe?.stop();
      if (window.matchMedia("(max-width: 900px)").matches) {
        this._dock?.enterMobileOpenLayout();
      } else {
        this._dock?.enterOpenLayout();
      }
    } else if (window.matchMedia("(max-width: 900px)").matches) {
      this._dock?.enterMobileOpenLayout();
      this._dock?.enterMobileChatMode();
    } else {
      this._dock?.enterDockedHome({ animate: false });
    }
  }

  _initDock() {
    this._dock = new FrameDockController(this, {
      onLayout: () => this._updateScrollState(),
      onDockProgress: (frameTop) => {
        this.dispatchEvent(new CustomEvent("dock-progress", { bubbles: true, detail: { frameTop } }));
      },
      onDockSettled: () => {
        this._breathe?.start();
        this.dispatchEvent(new CustomEvent("dock-settled", { bubbles: true }));
      }
    });
    const inner = this.querySelector(".whatimado-frame__inner");
    if (inner instanceof HTMLElement) {
      this._breathe = new FrameBreatheController(this, inner);
    }
    this._dragRail = this.querySelector(".whatimado-frame__drag-rail");
    this._dragRail?.addEventListener("pointerdown", this._onDragPointerDown);
    this.addEventListener("pointermove", this._onDragPointerMove);
    this.addEventListener("pointerup", this._onDragPointerUp);
    this.addEventListener("pointercancel", this._onDragPointerUp);
  }

  _handleDragPointerDown(event) {
    if (!this._dock?.onDragStart(event)) return;
    event.preventDefault();
    event.stopPropagation();
    this._dragRail?.setPointerCapture(event.pointerId);
    document.addEventListener("pointermove", this._onDragPointerMove);
    document.addEventListener("pointerup", this._onDragPointerUp);
    document.addEventListener("pointercancel", this._onDragPointerUp);
  }

  /** @param {PointerEvent} event */
  _handleDragPointerMove(event) {
    this._dock?.onDragMove(event);
  }

  /** @param {PointerEvent} event */
  _handleDragPointerUp(event) {
    document.removeEventListener("pointermove", this._onDragPointerMove);
    document.removeEventListener("pointerup", this._onDragPointerUp);
    document.removeEventListener("pointercancel", this._onDragPointerUp);
    if (this._dragRail?.hasPointerCapture(event.pointerId)) {
      try {
        this._dragRail.releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
    }
    this._dock?.onDragEnd(event);
  }

  _build() {
    if (this._built) return;
    this._built = true;

    const initialChildren = [...this.childNodes];
    const composer = /** @type {{ inputLabel?: string, sendLabel?: string }|undefined} */ (
      getBrand()?.composer
    );
    this.innerHTML = buildFrameTemplate(composer);

    this._body = this.querySelector(".whatimado-frame__body");
    this._bodyContent = this.querySelector(".whatimado-frame__body-content");
    this._scrollRail = this.querySelector(".whatimado-frame__scroll-rail");
    this._scrollThumb = this.querySelector(".whatimado-frame__scroll-thumb");
    this._composerForm = this.querySelector(".whatimado-frame__composer");
    this._composerInput = this.querySelector(".whatimado-frame__composer-input");
    this._sendBtn = /** @type {HTMLButtonElement|null} */ (
      this._composerForm?.querySelector("button[type=submit]") ?? null
    );
    this._scrollBottomBtn = /** @type {HTMLButtonElement|null} */ (
      this.querySelector(".whatimado-frame__scroll-bottom")
    );
    this._resourcesFold = /** @type {HTMLElement|null} */ (
      this.querySelector(".whatimado-frame__resources-fold")
    );
    this._resourcesStickyBtn = /** @type {HTMLButtonElement|null} */ (
      this.querySelector(".whatimado-frame__resources-sticky")
    );
    this._resourcesSheet = /** @type {HTMLElement|null} */ (
      this.querySelector(".whatimado-frame__resources-sheet")
    );
    // Prevent textarea blur before the click lands (mobile double-tap Send).
    this._sendBtn?.addEventListener("pointerdown", this._onSendPointerDown);
    this._scrollBottomBtn?.addEventListener("click", this._onScrollBottomClick);
    this._resourcesStickyBtn?.addEventListener("click", this._onResourcesStickyClick);
    this._autosizeComposer();

    const contentTarget = this._bodyContent || this._body;
    initialChildren.forEach((node) => {
      contentTarget?.appendChild(node);
    });
  }

  _parseAnchorVh() {
    const fromRoot = getComputedStyle(document.documentElement)
      .getPropertyValue("--whatimado-frame-top")
      .trim();
    const rootMatch = fromRoot.match(/^([\d.]+)vh$/);
    if (rootMatch) {
      const num = Number.parseFloat(rootMatch[1]);
      if (Number.isFinite(num)) return num;
    }

    const raw = this.getAttribute("anchor");
    const num = raw ? Number.parseFloat(raw) : 42;
    return Number.isFinite(num) ? num : 42;
  }

  /** @param {string} token */
  _readRootVh(token) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    const match = raw.match(/^([\d.]+)vh$/);
    return match ? Number.parseFloat(match[1]) : null;
  }

  /** Keep scroll layout stable — vertical position owned by dock controller */
  _syncAnchorToContent() {
    /* no-op: frame top is managed by FrameDockController */
  }

  _parseMaxGrowth() {
    return this.getAttribute("max-growth") || "";
  }

  /** Scrollable message area height (flex body-wrap) */
  _availableBodyHeight() {
    const wrap = this.querySelector(".whatimado-frame__body-wrap");
    if (wrap) return Math.max(80, wrap.clientHeight);
    return 120;
  }

  _applyAnchorStyles() {
    const maxGrowth = this._parseMaxGrowth();
    if (maxGrowth) {
      this.style.setProperty("--whatimado-frame-max-h", maxGrowth);
    } else {
      this.style.removeProperty("--whatimado-frame-max-h");
    }
  }

  _observeBody() {
    if (!this._body || typeof ResizeObserver === "undefined") return;
    this._resizeObserver = new ResizeObserver(() => this.notifyContentChange());
    this._resizeObserver.observe(this._body);
    if (this._bodyContent) this._resizeObserver.observe(this._bodyContent);
  }

  _clearBounceReleaseTimer() {
    if (this._bounceReleaseTimer !== null) {
      window.clearTimeout(this._bounceReleaseTimer);
      this._bounceReleaseTimer = null;
    }
  }

  _clearSpringCleanupTimer() {
    if (this._springCleanupTimer !== null) {
      window.clearTimeout(this._springCleanupTimer);
      this._springCleanupTimer = null;
    }
  }

  _cancelSpringBack() {
    this._clearSpringCleanupTimer();
    this._bodyContent?.classList.remove("is-spring-back");
  }

  _isAtScrollTop() {
    return !!this._body && (this._body.scrollTop <= 0 || this._overscrollY > 0);
  }

  _isAtScrollBottom() {
    if (!this._body) return true;
    return (
      this._body.scrollTop + this._body.clientHeight >= this._body.scrollHeight - 1 ||
      this._overscrollY < 0
    );
  }

  _clampOverscroll(value) {
    return Math.max(-SCROLL_BOUNCE_MAX, Math.min(SCROLL_BOUNCE_MAX, value));
  }

  _applyOverscroll(value) {
    this._cancelSpringBack();
    this._clearBounceReleaseTimer();
    this._overscrollY = this._clampOverscroll(value);
    if (!this._bodyContent) return;
    this._bodyContent.style.transform = this._overscrollY ? `translateY(${this._overscrollY}px)` : "";
    this._setThumbTransition("none");
    this._updateCustomScrollbar();
  }

  /** @param {"none"|"spring"|"ease"} mode */
  _setThumbTransition(mode) {
    if (!this._scrollThumb) return;
    if (mode === "spring") {
      this._scrollThumb.style.transition =
        `height ${SCROLL_BOUNCE_RELEASE_MS}ms cubic-bezier(0.34, 1.45, 0.64, 1), ` +
        `transform ${SCROLL_BOUNCE_RELEASE_MS}ms cubic-bezier(0.34, 1.45, 0.64, 1)`;
    } else if (mode === "ease") {
      this._scrollThumb.style.transition = "height 0.22s ease-out, transform 0.22s ease-out";
    } else {
      this._scrollThumb.style.transition = "transform 0.14s ease-out";
    }
  }

  _readThumbHeight(trackHeight) {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--whatimado-scroll-thumb-h")
      .trim();
    let preferred = 52;
    if (raw.endsWith("rem")) {
      const rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      preferred = Number.parseFloat(raw) * rootFont;
    } else if (raw.endsWith("px")) {
      preferred = Number.parseFloat(raw);
    }
    const capped = Math.min(preferred, trackHeight * 0.42);
    return Math.max(28, capped);
  }

  _cancelOverscroll() {
    this._clearBounceReleaseTimer();
    if (!this._overscrollY || !this._bodyContent) return;

    this._cancelSpringBack();
    this._overscrollY = 0;
    this._bodyContent.style.transform = "";
    this._setThumbTransition("ease");
    this._updateCustomScrollbar();
  }

  _scheduleOverscrollRelease() {
    this._clearBounceReleaseTimer();
    this._bounceReleaseTimer = window.setTimeout(() => this._releaseOverscroll(), 90);
  }

  _releaseOverscroll() {
    this._clearBounceReleaseTimer();
    if (!this._overscrollY || !this._bodyContent) return;

    this._cancelSpringBack();
    this._bodyContent.classList.add("is-spring-back");
    this._overscrollY = 0;
    this._bodyContent.style.transform = "translateY(0)";
    this._setThumbTransition("spring");
    this._updateCustomScrollbar();

    this._clearSpringCleanupTimer();
    this._springCleanupTimer = window.setTimeout(() => {
      this._springCleanupTimer = null;
      this._bodyContent?.classList.remove("is-spring-back");
      if (this._overscrollY === 0 && this._bodyContent) {
        this._bodyContent.style.transform = "";
      }
    }, SCROLL_BOUNCE_RELEASE_MS);
  }

  _handleWheelOverscroll(event) {
    if (!this._bounceEnabled || !this.classList.contains("is-scrollable") || !this._body) return;

    const atTop = this._isAtScrollTop();
    const atBottom = this._isAtScrollBottom();

    if (atTop && event.deltaY < 0) {
      event.preventDefault();
      this._applyOverscroll(this._overscrollY - event.deltaY * 0.32);
      this._scheduleOverscrollRelease();
      return;
    }

    if (atBottom && event.deltaY > 0) {
      event.preventDefault();
      this._applyOverscroll(this._overscrollY - event.deltaY * 0.32);
      this._scheduleOverscrollRelease();
      return;
    }

    if (this._overscrollY !== 0) {
      this._cancelOverscroll();
    }
  }

  _handleTouchStart(event) {
    if (!this._body || !event.touches[0]) return;
    this._touchStartY = event.touches[0].clientY;
    this._touchStartScroll = this._body.scrollTop;
  }

  _handleTouchMove(event) {
    if (!this._bounceEnabled || !this.classList.contains("is-scrollable") || !this._body || !event.touches[0]) {
      return;
    }

    const deltaY = event.touches[0].clientY - this._touchStartY;
    const atTop = this._isAtScrollTop();
    const atBottom = this._isAtScrollBottom();

    if (atTop && deltaY > 0) {
      event.preventDefault();
      this._applyOverscroll(deltaY * 0.42);
      return;
    }

    if (atBottom && deltaY < 0) {
      event.preventDefault();
      this._applyOverscroll(deltaY * 0.42);
    }
  }

  _updateCustomScrollbar() {
    if (!this._scrollRail || !this._scrollThumb || !this._body) return;

    const scrollable = this.classList.contains("is-scrollable");
    this._scrollRail.hidden = !scrollable;
    if (!scrollable) return;

    const trackHeight = this._scrollRail.clientHeight;
    if (trackHeight <= 0) return;

    const { scrollTop, scrollHeight, clientHeight } = this._body;
    const scrollRange = Math.max(1, scrollHeight - clientHeight);

    this._baseThumbHeight = this._readThumbHeight(trackHeight);

    const push = Math.min(1, Math.abs(this._overscrollY) / SCROLL_BOUNCE_MAX);
    const heightScale = 1 - push * (1 - SCROLL_THUMB_MIN_SCALE);
    const thumbHeight =
      push > 0
        ? Math.max(14, this._baseThumbHeight * heightScale)
        : this._baseThumbHeight;

    const maxTravel = Math.max(0, trackHeight - this._baseThumbHeight);
    const scrollRatio = scrollTop / scrollRange;
    let thumbY = scrollRatio * maxTravel;

    if (this._overscrollY > 0) {
      thumbY -= (this._overscrollY / SCROLL_BOUNCE_MAX) * 12;
    } else if (this._overscrollY < 0) {
      thumbY += (-this._overscrollY / SCROLL_BOUNCE_MAX) * 12;
      thumbY += this._baseThumbHeight - thumbHeight;
    }

    if (thumbY < 0) thumbY = 0;
    const maxThumbY = Math.max(0, trackHeight - thumbHeight);
    if (thumbY > maxThumbY) thumbY = maxThumbY;

    this._scrollThumb.style.height = `${thumbHeight}px`;
    this._scrollThumb.style.transform = `translateY(${thumbY}px)`;
  }

  _updateScrollFade() {
    if (!this._body) return;
    const scrollable = this.classList.contains("is-scrollable");
    const fadeTop = scrollable && this._body.scrollTop > 6;
    this.classList.toggle("is-fade-top", fadeTop);
  }

  _updateScrollBottomBtn() {
    const btn = this._scrollBottomBtn;
    if (!btn || !this._body) return;
    const scrollable = this.classList.contains("is-scrollable");
    const remaining =
      this._body.scrollHeight - this._body.scrollTop - this._body.clientHeight;
    const show = scrollable && remaining > 72;
    btn.classList.toggle("is-visible", show);
    btn.setAttribute("aria-hidden", show ? "false" : "true");
    btn.tabIndex = show ? 0 : -1;
  }

  _updateScrollState() {
    if (!this._body) return;

    const bodyMax = this._availableBodyHeight();
    const scrollable = this._body.scrollHeight > bodyMax + 1;

    if (scrollable) {
      this._body.style.maxHeight = `${bodyMax}px`;
      this._body.style.overflowY = "auto";
      this.classList.add("is-scrollable");
    } else {
      this._body.style.maxHeight = "";
      this._body.style.overflowY = "";
      this.classList.remove("is-scrollable");
    }

    this._updateScrollFade();
    this._updateCustomScrollbar();
    this._updateScrollBottomBtn();
  }

  _onSubmit = (event) => {
    event.preventDefault();
    const text = this._composerInput?.value || "";
    if (!text.trim()) return;

    this._submittingComposer = true;
    if (this._composerInput) this._composerInput.value = "";
    this._autosizeComposer();
    this._maybeResumePlaceholderCycle();

    clearComposerDraft();

    this.dispatchEvent(
      new CustomEvent("composer-submit", {
        bubbles: true,
        detail: { text }
      })
    );

    if (this._dock?.mobileMode) {
      this._dock.mobileGlideToBottom();
      window.setTimeout(() => {
        this._submittingComposer = false;
        this._composerInput?.blur();
      }, 80);
    } else {
      this._submittingComposer = false;
    }
  };

  _initPlaceholderCycle() {
    const examplePrompts = getExamplePrompts();
    if (!this._composerInput || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (this._composerInput) {
        this._composerInput.placeholder = examplePrompts[0];
      }
      return;
    }
    this._placeholderIndex = 0;
    this._composerInput.placeholder = examplePrompts[0];
    this._schedulePlaceholderCycle();
  }

  _schedulePlaceholderCycle() {
    this._stopPlaceholderCycle();
    if (this._placeholderPaused || this._composerInput?.value.trim()) return;

    const delay = PLACEHOLDER_CYCLE_MS_MIN + Math.random() * (PLACEHOLDER_CYCLE_MS_MAX - PLACEHOLDER_CYCLE_MS_MIN);
    this._placeholderTimer = window.setTimeout(() => this._advancePlaceholder(), delay);
  }

  _stopPlaceholderCycle() {
    if (this._placeholderTimer !== null) {
      window.clearTimeout(this._placeholderTimer);
      this._placeholderTimer = null;
    }
  }

  _pausePlaceholderCycle() {
    this._placeholderPaused = true;
    this._stopPlaceholderCycle();
    this._composerInput?.classList.remove("is-placeholder-fading");
  }

  _maybeResumePlaceholderCycle() {
    if (this._composerInput?.value.trim()) return;
    this._placeholderPaused = false;
    this._schedulePlaceholderCycle();
  }

  _onComposerInputChange() {
    const value = this._composerInput?.value ?? "";
    if (value.trim()) {
      this._pausePlaceholderCycle();
    } else if (document.activeElement !== this._composerInput) {
      this._maybeResumePlaceholderCycle();
    }
    scheduleComposerDraftSave(value);
    this._autosizeComposer();
    if (this._dock?.mobileMode && document.activeElement === this._composerInput) {
      // Android can resume the IME on an already focused textarea without another focus event.
      this._dock.captureFocusViewport?.();
      this._composerInput?.classList.add("is-focused");
      document.body.classList.add("is-mobile-composer-focus");
      this._relockMobileTypingScroll();
      requestAnimationFrame(() => this._relockMobileTypingScroll());
    }
  }

  /** iOS scrolls the page and clipped ancestors to chase the caret on each keystroke. */
  _relockMobileTypingScroll() {
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    for (const el of [
      document.scrollingElement,
      document.body,
      this.closest(".v2-main"),
      this,
      this.querySelector(".whatimado-frame__inner")
    ]) {
      if (el && (el.scrollTop || el.scrollLeft)) {
        el.scrollTop = 0;
        el.scrollLeft = 0;
      }
    }
    this._dock?.syncMobileKeyboard();
  }

  _ensureAutosizeProbe() {
    const el = this._composerInput;
    if (!el) return null;
    if (this._autosizeProbe?.isConnected) return this._autosizeProbe;
    const probe = /** @type {HTMLTextAreaElement} */ (el.cloneNode(false));
    probe.removeAttribute("id");
    probe.setAttribute("aria-hidden", "true");
    probe.tabIndex = -1;
    probe.disabled = true;
    probe.style.cssText =
      "position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;height:0;min-height:0;max-height:none;overflow:hidden;resize:none;";
    (el.parentElement || this).appendChild(probe);
    this._autosizeProbe = probe;
    return probe;
  }

  /** Grow the prompt textarea with content — measure off-screen so typing never flashes. */
  _autosizeComposer() {
    const el = this._composerInput;
    const probe = this._ensureAutosizeProbe();
    if (!el || !probe) return;

    const styles = window.getComputedStyle(el);
    const maxH = Number.parseFloat(styles.maxHeight);
    const minH = Number.parseFloat(styles.minHeight) || 40;
    probe.style.width = `${el.clientWidth}px`;
    probe.style.font = styles.font;
    probe.style.letterSpacing = styles.letterSpacing;
    probe.style.lineHeight = styles.lineHeight;
    probe.style.padding = styles.padding;
    probe.style.border = styles.border;
    probe.style.boxSizing = styles.boxSizing;
    probe.style.whiteSpace = styles.whiteSpace;
    probe.value = el.value;
    probe.style.height = "0px";
    const probeStyles = window.getComputedStyle(probe);
    const border =
      styles.boxSizing === "border-box"
        ? (Number.parseFloat(probeStyles.borderTopWidth) || 0) +
          (Number.parseFloat(probeStyles.borderBottomWidth) || 0)
        : 0;
    const next = Math.max(minH, probe.scrollHeight + border);
    const capped = Number.isFinite(maxH) && maxH > 0 ? Math.min(next, maxH) : next;
    const painted = `${capped}px`;
    if (el.style.height !== painted) el.style.height = painted;
    el.style.overflowY = Number.isFinite(maxH) && next > maxH ? "auto" : "hidden";
  }

  _advancePlaceholder() {
    if (!this._composerInput || this._placeholderPaused || this._composerInput.value.trim()) return;

    this._composerInput.classList.add("is-placeholder-fading");
    window.setTimeout(() => {
      if (!this._composerInput || this._placeholderPaused || this._composerInput.value.trim()) return;

      this._placeholderIndex = (this._placeholderIndex + 1) % getExamplePrompts().length;
      this._composerInput.placeholder = getExamplePrompts()[this._placeholderIndex];
      this._composerInput.classList.remove("is-placeholder-fading");
      this._schedulePlaceholderCycle();
    }, PLACEHOLDER_FADE_MS);
  }

  _onKeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      this._composerForm?.requestSubmit();
    }
  };

  /** Call after DOM updates inside the body (new messages, etc.) */
  notifyContentChange() {
    requestAnimationFrame(() => {
      if (this._dock?.mobileMode && this.classList.contains("is-mobile-reading")) {
        this._dock.growForContent();
      }
      this._dock?.remeasure();
      this._updateScrollState();
      this._updateScrollFade();
    });
  }
}

if (!customElements.get("whatimado-frame")) {
  customElements.define("whatimado-frame", WhatimadoFrame);
}
