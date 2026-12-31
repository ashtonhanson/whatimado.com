import { SNAP } from "./constants.js";
import { measureCssVarLength } from "../layout/measure-css-var.js";
import { typingSheetTop, typingViewport } from "./typing-viewport.js?v=20261230-smooth6";
import { syncMobileFocusLift, syncMobileReadingMap } from "./mobile-focus-lift.js?v=20261230-smooth6";

/** Ignore brief inset=0 blips while iOS is still opening/closing the keyboard. */
const KEYBOARD_CLOSE_GRACE_MS = 220;

function currentViewport(controller) {
  const rest = controller._beforeFocusHeight || controller._restViewportHeight || 0;
  return typingViewport(
    document.documentElement.clientHeight || window.innerHeight,
    window.visualViewport,
    rest,
    navigator.virtualKeyboard?.boundingRect,
    window.innerHeight
  );
}

function replyContext(frame) {
  const task = frame.querySelector(".v2-mission-chat__input:focus")?.closest(".v2-mission-chat");
  const thread = task?.querySelector(".v2-mission-chat__thread");
  const messages = thread
    ? thread.querySelectorAll(".v2-msg--advisor:not(.v2-msg--typing)")
    : frame.querySelectorAll(".v2-messages > .v2-msg--advisor:not(.v2-msg--typing)");
  const reply = messages[messages.length - 1];
  return { reply, thread, target: task?.querySelector(".v2-mission-chat__composer") ?? reply };
}

// Cards and missions can follow the last answer. Align the actual answer,
// not the end of the entire sheet, without scrolling the page or the map.
function showReply(controller, viewport) {
  if (controller._replyScrollFrame) return;
  controller._replyScrollFrame = requestAnimationFrame(() => {
    controller._replyScrollFrame = null;
    if (!document.body.classList.contains("is-mobile-composer-focus")) return;
    // Some browsers finish moving the visual viewport after the resize event.
    const settled = currentViewport(controller);
    if (settled.bottom !== viewport.bottom || settled.top !== viewport.top || settled.open !== viewport.open) {
      syncMobileKeyboard(controller);
      return;
    }
    const frame = controller.frameEl;
    // Android may leave the textarea scrolled to the first line after autosizing.
    // Don't override the caret when the user is editing earlier text.
    const input = frame.composerInput;
    if (document.activeElement === input && input.selectionStart === input.value.length) {
      input.scrollTop = input.scrollHeight;
    }
    if (!controller._mobileChatSheet && !frame.classList.contains("has-chat")) return;
    const body = frame.querySelector(".whatimado-frame__body");
    const { target, thread } = replyContext(frame);
    if (!body || !target?.getClientRects().length) return;
    if (thread) thread.scrollTop = thread.scrollHeight;
    const delta = target.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + 12;
    body.scrollTo({ top: body.scrollTop + delta, behavior: "instant" });
  });
}

/**
 * Pin the composer to the unobscured viewport. The map camera stays frozen;
 * the sheet can borrow vertical space for the last reply and multiline input.
 */
export function syncMobileKeyboard(controller) {
  if (!controller._mobileMode) return;

  const frame = controller.frameEl;
  const focused = document.body.classList.contains("is-mobile-composer-focus");
  const viewport = currentViewport(controller);
  document.documentElement.style.setProperty("--v2-keyboard-inset", `${viewport.inset}px`);
  if (focused) {
    syncMobileFocusLift(controller);
    showReply(controller, viewport);
  }

  if (viewport.open && focused) {
    if (controller._keyboardCloseTimer != null) {
      window.clearTimeout(controller._keyboardCloseTimer);
      controller._keyboardCloseTimer = null;
    }

    const gap = measureCssVarLength("--v2-mobile-keyboard-gap") || 12;
    const promptDrop = measureCssVarLength("--v2-mobile-prompt-drop") || 8;
    const headerH = measureCssVarLength("--v2-mobile-header-h") || 56;
    const clearance = Math.max(0, gap - promptDrop);
    const hasChat = controller._mobileChatSheet || frame.classList.contains("has-chat");
    if (!controller._keyboardDocked) {
      controller._keyboardFrozenTop = frame.getBoundingClientRect().top;
    }
    controller._keyboardDocked = true;
    frame.classList.add("is-mobile-keyboard");
    document.body.classList.add("is-mobile-keyboard-open");
    // Resolve 100% against the actual fixed container, not window.innerHeight.
    // The latter may already exclude the keyboard while CSS still includes it.
    const bottom = `calc(100% - ${viewport.bottom - clearance}px)`;
    if (frame.style.bottom !== bottom) frame.style.bottom = bottom;
    frame.style.removeProperty("transform");
    const available = viewport.bottom - viewport.top;
    frame.style.setProperty("--typing-max-height", `${Math.max(40, Math.min(160, available * 0.25))}px`);
    if (hasChat) {
      frame.style.removeProperty("height");
      const { reply, thread, target } = replyContext(frame);
      const chrome = frame.querySelector(".whatimado-frame__composer").offsetHeight +
        frame.querySelector(".whatimado-frame__drag-rail").offsetHeight +
        frame.querySelector(".whatimado-frame__resources-fold").offsetHeight + clearance;
      const replyHeight = (reply?.offsetHeight ?? 0) + (thread ? target.offsetHeight + 12 : 0);
      const top = typingSheetTop(controller._keyboardFrozenTop, viewport, headerH, chrome, replyHeight);
      const topPx = `${top}px`;
      if (frame.style.top !== topPx) frame.style.top = topPx;
    } else {
      /* Open home: keep the short prompt strip. Pin it above the keys instead of stretching. */
      frame.style.top = "auto";
      const chromeH = Math.max(
        88,
        Math.ceil(frame.querySelector(".whatimado-frame__composer")?.offsetHeight || 64) + 28
      );
      const heightPx = `${chromeH}px`;
      if (frame.style.height !== heightPx) frame.style.height = heightPx;
    }
    return;
  }

  if (focused) {
    if (controller._keyboardDocked) {
      // Debounce: iOS often reports inset 0 for a frame while the keyboard is settling.
      if (controller._keyboardCloseTimer == null) {
        controller._keyboardCloseTimer = window.setTimeout(() => {
          controller._keyboardCloseTimer = null;
          if (!document.body.classList.contains("is-mobile-composer-focus")) return;
          if (currentViewport(controller).open) {
            syncMobileKeyboard(controller);
            return;
          }
          clearKeyboardDock(controller, { keepFocusLayout: true });
        }, KEYBOARD_CLOSE_GRACE_MS);
      }
    }
    return;
  }

  if (controller._keyboardCloseTimer != null) {
    window.clearTimeout(controller._keyboardCloseTimer);
    controller._keyboardCloseTimer = null;
  }
  clearKeyboardDock(controller);
}

export function clearKeyboardDock(controller, { keepFocusLayout = false } = {}) {
  if (controller._keyboardCloseTimer != null) {
    window.clearTimeout(controller._keyboardCloseTimer);
    controller._keyboardCloseTimer = null;
  }

  if (!controller._keyboardDocked && !controller.frameEl.classList.contains("is-mobile-keyboard")) {
    document.body.classList.remove("is-mobile-keyboard-open");
    controller.frameEl.style.removeProperty("transform");
    if (!keepFocusLayout) syncMobileFocusLift(controller);
    if (controller._mobileChatSheet) syncMobileReadingMap(controller);
    return;
  }

  controller._keyboardDocked = false;
  controller._keyboardFrozenTop = null;
  if (!keepFocusLayout) controller._beforeFocusHeight = 0;
  controller.rememberRestViewport?.();
  controller.frameEl.classList.remove("is-mobile-keyboard");
  document.body.classList.remove("is-mobile-keyboard-open");
  controller.frameEl.style.removeProperty("transform");

  if (!controller._mobileMode || !controller.mainEl) {
    if (!keepFocusLayout) syncMobileFocusLift(controller);
    return;
  }

  const anchors = controller._refreshAnchors();
  if (!anchors) return;

  const openHome =
    document.body.dataset.phase === "open" && !controller._mobileChatSheet;
  const cssDefault = measureCssVarLength("--whatimado-frame-top-default");
  const openLandingTop =
    cssDefault > 0 ? cssDefault : anchors.homePromptTop ?? anchors.readingTop;
  const target = {
    [SNAP.MOBILE_EXPANDED]: anchors.expandedTop ?? anchors.topLock,
    [SNAP.MOBILE_COLLAPSED]: anchors.readingTop ?? anchors.collapsedTop,
    [SNAP.MOBILE_FOCUS]: controller._mobileChatSheet
      ? anchors.mapFocusTop ?? anchors.typingTop
      : openLandingTop
  }[controller.activeSnap] ?? openLandingTop;

  if (openHome && typeof controller._applyOpenHomePromptStrip === "function") {
    controller._applyOpenHomePromptStrip(target);
  } else {
    controller._applyTop(target, { snap: controller.activeSnap });
  }
  if (!keepFocusLayout) syncMobileFocusLift(controller);
  if (controller._mobileChatSheet) syncMobileReadingMap(controller);
}
