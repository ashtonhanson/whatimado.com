import { measureCssVarLength } from "../layout/measure-css-var.js";
import { MOBILE_MQ, SCALE_CENTER_X, SCALE_CENTER_Y, VIEW_H, VIEW_W, ZOOM_MAX, ZOOM_MIN } from "./constants.js";
import {
  clampPanYForOpenHome,
  clampPanYForTopPad,
  getNodeLabelMetrics,
  getNodeRadii,
  readGraphShiftY
} from "./geometry.js";

/**
 * SVG units per screen pixel. Uses the live viewBox so a tall desktop stage
 * stays uniformly scaled instead of assuming the 800×240 box is stretched.
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {DOMRect} stageRect
 */
function unitsPerPixel(mapEl, stageRect) {
  const svg = mapEl._svg || mapEl.querySelector(".whatimado-map__svg");
  const box = svg?.viewBox?.baseVal;
  return {
    scaleX: box?.width > 0 && stageRect.width > 0 ? box.width / stageRect.width : VIEW_W / stageRect.width,
    scaleY: box?.height > 0 && stageRect.height > 0 ? box.height / stageRect.height : VIEW_H / stageRect.height
  };
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function getGraphBounds(mapEl) {
  if (!mapEl._liveNodes.length) {
    return {
      minX: 0,
      maxX: VIEW_W,
      minY: 0,
      maxY: VIEW_H,
      cx: VIEW_W / 2,
      cy: VIEW_H / 2
    };
  }

  const { lg } = getNodeRadii();
  const { offset: labelOffset, cap: labelCap } = getNodeLabelMetrics(lg);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const node of mapEl._liveNodes) {
    if (node.type === "goal") continue;
    const cx = node.x * VIEW_W;
    const cy = node.y * VIEW_H;
    const r = lg;
    minX = Math.min(minX, cx - r);
    maxX = Math.max(maxX, cx + r);
    minY = Math.min(minY, cy - r - labelOffset - labelCap);
    maxY = Math.max(maxY, cy + r);
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2
  };
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function getFrameCenterInSvgCoords(mapEl) {
  const frame = document.getElementById("dynamic-frame");
  const stage = mapEl.querySelector(".whatimado-map__stage");
  if (!frame || !stage) return null;

  const frameRect = frame.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return null;

  const { scaleX, scaleY } = unitsPerPixel(mapEl, stageRect);
  const centerScreenX = (frameRect.left + frameRect.right) / 2;
  const centerScreenY = (frameRect.top + frameRect.bottom) / 2;

  return {
    x: (centerScreenX - stageRect.left) * scaleX,
    y: (centerScreenY - stageRect.top) * scaleY
  };
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function getStageCenterInSvgCoords(mapEl) {
  const stage = mapEl.querySelector(".whatimado-map__stage");
  if (!stage) return null;

  const stageRect = stage.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return null;

  const { scaleY } = unitsPerPixel(mapEl, stageRect);
  return {
    x: VIEW_W / 2,
    y: (stageRect.height / 2) * scaleY
  };
}

/** @returns {boolean} */
export function isOpenHomePhase() {
  return document.body.dataset.phase === "open";
}


/**
 * Screen Y the constellation must stay below (menu bar on mobile, top pad on desktop).
 * @param {DOMRect} stageRect
 */
function menuClearScreenY(stageRect) {
  if (!MOBILE_MQ.matches) {
    return stageRect.top + (measureCssVarLength("--v2-map-graph-top-pad") || 16);
  }
  const rail = document.querySelector(".v2-rail-brand");
  if (rail) {
    const bottom = rail.getBoundingClientRect().bottom;
    if (bottom > 0) return bottom + 8;
  }
  return (measureCssVarLength("--v2-mobile-header-h") || 56) + 8;
}

/**
 * Fit the constellation in a screen band and center it there.
 * Bottom of the graph stays at or above bottomScreenY.
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {number} topScreenY
 * @param {number} bottomScreenY
 * @returns {{ panX: number, panY: number, zoom: number }}
 */
function computeCenteredBandCamera(mapEl, topScreenY, bottomScreenY) {
  const stage = mapEl.querySelector(".whatimado-map__stage");
  if (!stage) return { panX: 0, panY: 0, zoom: 1 };

  const stageRect = stage.getBoundingClientRect();
  if (stageRect.height <= 0 || stageRect.width <= 0) return { panX: 0, panY: 0, zoom: 1 };

  const bounds = getGraphBounds(mapEl);
  const shiftY = readGraphShiftY();
  const { scaleY } = unitsPerPixel(mapEl, stageRect);
  const span = Math.max(1, bounds.maxY - bounds.minY);
  const availablePx = Math.max(48, bottomScreenY - topScreenY);
  const naturalPx = span / scaleY;
  const zoom = Math.max(1, Math.min(1.15, (availablePx / naturalPx) * 1.05));
  const fittedPx = naturalPx * zoom;
  let graphTop = topScreenY + Math.max(0, availablePx - fittedPx) / 2;
  if (graphTop + fittedPx > bottomScreenY) graphTop = bottomScreenY - fittedPx;

  const yPrime = (graphTop - stageRect.top) * scaleY;
  const panY = yPrime - shiftY - SCALE_CENTER_Y - zoom * (bounds.minY - SCALE_CENTER_Y);
  const panX = VIEW_W / 2 - bounds.cx;
  return { panX, panY, zoom };
}

/** Titles stay near 13px at any zoom, so the landing fit reserves pixels for the top title and the one under You. */
/* Room for Mission kicker + Next Step above the top home dots. */
const OPEN_HOME_LABEL_ABOVE_PX = 40;
const OPEN_HOME_LABEL_BELOW_PX = 18;
/** Laptop bands are shorter than the constellation; shrink it rather than push titles past the top edge. */
const OPEN_HOME_ZOOM_MIN = 0.6;
/** Desktop homepage asks for a 2× constellation; allow the camera to grow past the old 1.15 fit cap. */
const OPEN_HOME_ZOOM_MAX = 2.3;

/**
 * Phone home type group camera. True uniform SVG paint scale (`meet`), zoom limited by width so
 * STABILIZE / EXPLORE stay on screen, graph top pinned one group pad under the menu.
 * Nothing here depends on the kicker or stage height, so the frame-dock controller can ask
 * where the YOU aura will land (predictOpenHomeAuraBottom) and place the type group under it.
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {DOMRect} stageRect
 * @param {{ minY: number, cx: number }} dots
 */
function openHomeGroupFit(mapEl, stageRect, dots) {
  const svg = mapEl._svg || mapEl.querySelector(".whatimado-map__svg");
  const box = svg?.viewBox?.baseVal;
  const vbW = box?.width > 0 ? box.width : VIEW_W;
  const vbH = box?.height > 0 ? box.height : VIEW_H;
  const k = Math.min(stageRect.width / vbW, stageRect.height / vbH);
  const offY = Math.max(0, stageRect.height - vbH * k) / 2;
  const live = (mapEl._liveNodes || []).filter((n) => n.type !== "goal");
  const xs = live.map((n) => n.x * VIEW_W);
  const ys = live.map((n) => n.y * VIEW_H);
  const spanX = Math.max(1, Math.max(...xs) - Math.min(...xs));
  /* Dot centres keep 30px each side so the outer labels stay visible. */
  const sideMargin = 30;
  const widthFit = Math.max(0.1, stageRect.width - 2 * sideMargin) / (spanX * k);
  const zoom = Math.max(0.3, Math.min(widthFit, 1.1));
  /* Menu -> Mission / Next Step titles is one group pad; titles ride ~19px above the top dots. */
  const pad = measureCssVarLength("--v2-home-group-pad") || 16;
  const railBottom = document.querySelector(".v2-rail-brand")?.getBoundingClientRect().bottom || 0;
  const controlsBottom = document.querySelector(".v2-mobile-header-controls")?.getBoundingClientRect().bottom || 0;
  const menuBottom = Math.max(railBottom, controlsBottom, measureCssVarLength("--v2-mobile-header-h") || 56);
  const labelStack = 19;
  const top = menuBottom + pad + labelStack;
  const youCenter = top + zoom * k * (Math.max(...ys) - dots.minY);
  /* Node body is ~29.5px tall at zoom 1 on a 362px stage; the aura reaches ~1.1 body heights below centre. */
  const bodyH = 29.5 * zoom * (k / 0.4535);
  return { k, offY, zoom, top, youCenter, auraBottom: youCenter + 1.1 * bodyH };
}

/**
 * Viewport Y of the bottom of the YOU aura once the phone home camera has settled.
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap | null} mapEl
 * @returns {number | null}
 */
export function predictOpenHomeAuraBottom(mapEl) {
  const stage = mapEl?.querySelector?.(".whatimado-map__stage");
  if (!stage || !(mapEl._liveNodes || []).some((n) => n.type !== "goal")) return null;
  const stageRect = stage.getBoundingClientRect();
  if (stageRect.height <= 0 || stageRect.width <= 0) return null;
  return openHomeGroupFit(mapEl, stageRect, getNodeBounds(mapEl)).auraBottom;
}

function computeOpenHomeGroupPan(mapEl, stageRect, dots, shiftY) {
  const fit = openHomeGroupFit(mapEl, stageRect, dots);
  const yPrime = (fit.top - stageRect.top - fit.offY) / fit.k;
  return {
    panX: VIEW_W / 2 - SCALE_CENTER_X - fit.zoom * (dots.cx - SCALE_CENTER_X),
    panY: yPrime - shiftY - SCALE_CENTER_Y - fit.zoom * (dots.minY - SCALE_CENTER_Y),
    zoom: fit.zoom
  };
}

/**
 * Open-home camera: fit dots between the menu and Path Finder, with headroom for
 * Mission / Next Step titles above the top dots (same on mobile and desktop).
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {number} gapPx
 * @param {number} belowPadPx
 */
function computeOpenHomeBandPan(mapEl, gapPx, belowPadPx) {
  const stage = mapEl.querySelector(".whatimado-map__stage");
  const kicker = document.getElementById("frame-kicker");
  const brand = kicker?.querySelector(".v2-kicker-brand");
  if (!stage) return { panX: 0, panY: 0, zoom: 1 };
  const stageRect = stage.getBoundingClientRect();
  if (stageRect.height <= 0 || stageRect.width <= 0) return { panX: 0, panY: 0, zoom: 1 };

  const demo = kicker?.querySelector(".v2-kicker-demo");
  /* Clear the demo label (then Path Finder) so the constellation keeps air above the hero. */
  const textTop =
    demo?.getBoundingClientRect().top ??
    brand?.getBoundingClientRect().top ??
    kicker?.getBoundingClientRect().top ??
    stageRect.bottom;
  /* Phone: less top reserve so the fan can grow; titles still clear the menu. */
  const labelAbove = MOBILE_MQ.matches ? 28 : OPEN_HOME_LABEL_ABOVE_PX;
  const top = menuClearScreenY(stageRect) + labelAbove;
  /*
   * With the home demo label, map → demo uses the same --v2-home-section-gap as
   * demo → Path Finder. Without it, keep the older You → hero clearance stack.
   */
  /* Phone home type group: the aura bottom sits one group pad above DEMO. */
  const groupPad =
    MOBILE_MQ.matches && document.body.dataset.homeSnap === "three-quarter"
      ? measureCssVarLength("--v2-home-compact-gap")
      : 0;
  const sectionGap = groupPad || measureCssVarLength("--v2-home-section-gap") || 20;
  /*
   * Phone: leave room under You for aura/float so the node and spokes stay inside
   * the stage (aura radius when packed to the group pad).
   */
  const youGlowPad = MOBILE_MQ.matches ? (groupPad ? 18 : 28) : 0;
  const bottom = demo
    ? textTop - sectionGap - youGlowPad
    : textTop - gapPx - belowPadPx;

  const dots = getNodeBounds(mapEl);
  const shiftY = readGraphShiftY();
  if (groupPad && demo && (mapEl._liveNodes || []).some((n) => n.type !== "goal")) {
    return computeOpenHomeGroupPan(mapEl, stageRect, dots, shiftY);
  }
  const { scaleX, scaleY } = unitsPerPixel(mapEl, stageRect);
  const availablePx = Math.max(24, bottom - top);
  /* Phone home: fit to dot centers (not float/radius padding) so You spokes can grow longer. */
  let naturalPx = Math.max(1, dots.maxY - dots.minY) / scaleY;
  if (MOBILE_MQ.matches) {
    const ys = (mapEl._liveNodes || [])
      .filter((n) => n.type !== "goal")
      .map((n) => n.y * VIEW_H);
    if (ys.length) {
      const span = Math.max(1, Math.max(...ys) - Math.min(...ys));
      naturalPx = span / scaleY;
    }
  }
  if (!Number.isFinite(naturalPx) || naturalPx <= 0) naturalPx = 1;
  /*
   * Grow within the band only — never force a min zoom above maxFit (that was
   * clipping You and the lower spokes under overflow:hidden).
   */
  const grow = MOBILE_MQ.matches ? 1.08 : (naturalPx + 15) / Math.max(1, naturalPx);
  const maxFit = availablePx / Math.max(1, naturalPx);
  const desired = Math.min(OPEN_HOME_ZOOM_MAX, Math.max(OPEN_HOME_ZOOM_MIN, maxFit) * grow);
  let zoom = Math.max(0.42, Math.min(maxFit, desired));
  /* Phone home uses the desktop fan, so also keep Stabilize/Explore titles inside the stage. */
  if (MOBILE_MQ.matches) {
    const xs = (mapEl._liveNodes || [])
      .filter((n) => n.type !== "goal")
      .map((n) => n.x * VIEW_W);
    if (xs.length) {
      const spanX = Math.max(1, Math.max(...xs) - Math.min(...xs));
      const naturalW = spanX / scaleX;
      const titlePad = 88;
      const maxFitX = Math.max(24, stageRect.width - titlePad) / Math.max(1, naturalW);
      zoom = Math.min(zoom, maxFitX);
    }
  }
  const fittedPx = naturalPx * zoom;
  const graphTop = top + Math.max(0, availablePx - fittedPx) / 2;
  const yPrime = (graphTop - stageRect.top) * scaleY;
  return {
    panX: VIEW_W / 2 - SCALE_CENTER_X - zoom * (dots.cx - SCALE_CENTER_X),
    panY: yPrime - shiftY - SCALE_CENTER_Y - zoom * (dots.minY - SCALE_CENTER_Y),
    zoom
  };
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function computeMobileOpenHomePan(mapEl) {
  const gapPx = Math.max(14, measureCssVarLength("--v2-mobile-you-hero-gap") || 14);
  const driftSlackPx = Math.max(10, measureCssVarLength("--v2-mobile-open-drift-slack") || 10);
  return computeOpenHomeBandPan(mapEl, gapPx, OPEN_HOME_LABEL_BELOW_PX + driftSlackPx);
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function computeOpenHomeGravityPan(mapEl) {
  if (MOBILE_MQ.matches) {
    return computeMobileOpenHomePan(mapEl);
  }

  const gapPx =
    Math.max(14, measureCssVarLength("--v2-hero-node-gap") || 14) + (measureCssVarLength("--v2-hero-you-clear") || 0);
  return computeOpenHomeBandPan(mapEl, gapPx, OPEN_HOME_LABEL_BELOW_PX);
}

/** A short band at home can shrink the roadmap below pinch-zoom's floor rather than tuck it under the prompt. */
const FIT_ZOOM_MIN = 0.5;
/** The phone map is already a quarter of desktop scale; a short band shrinking it further piles the titles up. */
const FIT_ZOOM_MIN_MOBILE = 1;
/** Crosshair fit on desktop stays large enough that one-line titles keep a gap. */
export const ROADMAP_CROSSHAIR_ZOOM_MIN = 0.48;

/**
 * Nodes that belong to the open roadmap branch (not options or sibling paths).
 * @param {import("../graph-store.js").GraphNode} node
 * @param {string | null | undefined} chosenPathId
 */
export function isActiveRoadmapBranchNode(node, chosenPathId) {
  if (node.id === "start") return true;
  if (node.type === "more") return true;
  if (node.id === "option-settings" || node.id === "option-analytics") return true;
  if (chosenPathId && node.id === chosenPathId) return true;
  if (node.type === "mission" || node.type === "task") return true;
  return false;
}

/**
 * Dot extents only, including how far the idle float lifts them.
 * Titles scale with the camera, and the fit still reserves pixels for them at rest.
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 */
/**
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {{ includeNode?: (node: import("../graph-store.js").GraphNode) => boolean }} [options]
 */
function getNodeBounds(mapEl, { includeNode } = {}) {
  if (!mapEl._liveNodes.length) return getGraphBounds(mapEl);
  const { lg } = getNodeRadii();
  const float = mapEl.querySelector(".whatimado-map__node-float");
  const floatStyle = float ? getComputedStyle(float) : null;
  const lift =
    floatStyle && floatStyle.animationName !== "none"
      ? Math.abs(parseFloat(floatStyle.getPropertyValue("--node-float-amp")) || 0)
      : 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of mapEl._liveNodes) {
    if (node.type === "goal") continue;
    if (includeNode && !includeNode(node)) continue;
    const cx = node.x * VIEW_W;
    const cy = node.y * VIEW_H;
    const r = lg;
    const badgeLift = node.waiting ? 10 : 0;
    /* Dot bounds only — titles ride with pan/zoom; `reserve` keeps screen headroom. */
    minX = Math.min(minX, cx - r - (node.waiting ? 8 : 0));
    maxX = Math.max(maxX, cx + r + (node.waiting ? 8 : 0));
    minY = Math.min(minY, cy - r - lift - badgeLift);
    maxY = Math.max(maxY, cy + r + (node.waiting ? 6 : 0));
  }
  return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/**
 * Screen pixels per SVG unit for the desktop viewBox (`xMidYMin meet`),
 * plus the CSS shift that drops the svg below the timeline.
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {DOMRect} stageRect
 */
function svgMeetPaint(mapEl, stageRect) {
  const svg = mapEl._svg || mapEl.querySelector(".whatimado-map__svg");
  const box = svg?.viewBox?.baseVal;
  const vbW = box?.width > 0 ? box.width : VIEW_W;
  const vbH = box?.height > 0 ? box.height : VIEW_H;
  const pxPerUnit = Math.min(stageRect.width / vbW, stageRect.height / vbH);
  const letterY = Math.max(0, stageRect.height - vbH * pxPerUnit);
  const letterX = Math.max(0, stageRect.width - vbW * pxPerUnit);
  const align = svg?.getAttribute("preserveAspectRatio") || "";
  const originY = align.includes("YMin") ? 0 : align.includes("YMax") ? letterY : letterY / 2;
  let paintY = 0;
  if (svg) {
    const transform = getComputedStyle(svg).transform;
    const match = transform && transform !== "none" ? transform.match(/matrix\(([^)]+)\)/) : null;
    if (match) {
      const parts = match[1].split(",").map((part) => Number(part.trim()));
      if (parts.length === 6 && Number.isFinite(parts[5])) paintY = parts[5];
    }
  }
  return { pxPerUnit, originX: letterX / 2, originY, paintY };
}

/**
 * Scale and center the constellation in the band between the timeline and the prompt.
 * Uses the live viewBox meet (uniform) so a tall stage does not stretch the fit.
 * Titles scale with the camera, so `reserve` holds the pixels they reach past the dots at rest.
 * `centerNodeId` stays centered unless that would shrink the map past its floor;
 * then it slides off center only as far as keeps everything on screen.
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {{
 *   centerNodeId?: string|null,
 *   reserve?: { above: number, below: number, left: number, right: number } | null,
 *   includeNode?: (node: import("../graph-store.js").GraphNode) => boolean,
 *   minZoom?: number,
 *   maxZoom?: number,
 *   keepLeft?: boolean,
 *   liftY?: number,
 *   biasX?: number,
 *   pinLeftFocus?: boolean,
 *   centerRoadmapBand?: boolean
 * }} [options]
 */
export function computeTimelineFrameFit(mapEl, { centerNodeId = null, reserve = null, includeNode, minZoom, maxZoom, fixedZoom, keepLeft = false, liftY = 0, biasX = 0, pinLeftFocus = false, centerRoadmapBand = false, bandTop = null } = {}) {
  const stage = mapEl.querySelector(".whatimado-map__stage");
  const frame = document.getElementById("dynamic-frame");
  if (!stage || !frame) return { panX: 0, panY: 0, zoom: 1 };

  const stageRect = stage.getBoundingClientRect();
  const frameRect = frame.getBoundingClientRect();
  if (stageRect.height <= 0 || stageRect.width <= 0) return { panX: 0, panY: 0, zoom: 1 };

  const timeline = document.getElementById("map-timeline");
  /* Optical mid uses menu→prompt. Chrome/timeline only shrink the fit box so titles clear controls. */
  const visualBandTop = Number.isFinite(bandTop) ? bandTop : menuClearScreenY(stageRect);
  let top = visualBandTop;
  const chrome = stage.querySelector(".whatimado-map__chrome");
  if (chrome instanceof HTMLElement) {
    const bar = chrome.getBoundingClientRect();
    if (bar.height > 8 && bar.bottom > stageRect.top) top = Math.max(top, bar.bottom + 12);
  }
  if (timeline instanceof HTMLElement && !timeline.hidden && stage.contains(timeline) === false) {
    const bar = timeline.getBoundingClientRect();
    const overStage = bar.top < frameRect.top && bar.bottom > stageRect.top && bar.top < stageRect.bottom;
    if (bar.height > 4 && overStage) top = Math.max(top, bar.bottom + 8);
  }
  const clearance = measureCssVarLength("--v2-map-frame-clearance") || 12;
  const room = reserve || { above: 16, below: 10, left: 20, right: 20 };
  const bandBottom = frameRect.top - clearance;
  const fitBox = { top, bottom: bandBottom, left: stageRect.left, right: stageRect.right };
  const bottom = bandBottom - room.below;
  top += room.above;
  const availablePx = Math.max(24, bottom - top);
  const bandMidY = (visualBandTop + bandBottom) / 2;

  const bounds = getNodeBounds(mapEl, { includeNode });
  const focus = centerNodeId ? mapEl._liveNodes.find((node) => node.id === centerNodeId) : null;
  const { pxPerUnit, originX, originY, paintY } = svgMeetPaint(mapEl, stageRect);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const naturalH = spanY * pxPerUnit;
  const zoomY = availablePx / naturalH;
  const usableW = stageRect.width * 0.96;
  let zoomX;
  let cx;
  /* Positive biasX parks the focus a little right of stage center (phone home framing). */
  let screenCx = stageRect.width / 2 + (Number(biasX) || 0);
  const floor =
    typeof minZoom === "number" && Number.isFinite(minZoom)
      ? minZoom
      : MOBILE_MQ.matches
        ? FIT_ZOOM_MIN_MOBILE
        : FIT_ZOOM_MIN;
  const spanZoomX =
    Math.max(0.1, usableW - room.left - room.right) / (Math.max(1, bounds.maxX - bounds.minX) * pxPerUnit);
  if (focus) {
    cx = focus.x * VIEW_W;
    const halfX = Math.max(1, cx - bounds.minX, bounds.maxX - cx);
    const centeredZoomX = Math.max(0.1, usableW / 2 - Math.max(room.left, room.right)) / (halfX * pxPerUnit);
    zoomX = Math.max(centeredZoomX, Math.min(spanZoomX, floor));
  } else {
    cx = bounds.cx;
    zoomX = spanZoomX;
    screenCx += (room.left - room.right) / 2;
  }
  const explicitMin = typeof minZoom === "number" && Number.isFinite(minZoom);
  const zoomCeil =
    typeof maxZoom === "number" && Number.isFinite(maxZoom) ? Math.min(ZOOM_MAX, maxZoom) : ZOOM_MAX;
  /* A phone roadmap is wider than the stage at the usual floor, so the left spokes clip. */
  const mobileMin = explicitMin ? Math.min(minZoom, FIT_ZOOM_MIN) : FIT_ZOOM_MIN;
  const fitted = Math.min(zoomCeil, zoomY, zoomX);
  const desktopFloor = explicitMin ? minZoom : ZOOM_MIN;
  let zoom =
    typeof fixedZoom === "number" && fixedZoom > 0
      ? fixedZoom
      : MOBILE_MQ.matches
        ? Math.max(mobileMin, Math.min(zoomCeil, zoomX, Math.max(floor, zoomY)))
        : Math.max(desktopFloor, Math.min(zoomCeil, fitted));
  /* Phone home: scale so the leftmost You spoke sits on the left edge while the mission is a little right of center. */
  if (pinLeftFocus && focus && Number.isFinite(cx)) {
    const leftScreen = Math.max(10, room.left);
    const targetFocus = stageRect.width / 2 + (Number(biasX) || 0);
    /* Span from You's leftmost spoke only — not the full neighborhood width. */
    let leftGraph = bounds.minX;
    for (const node of mapEl._liveNodes) {
      if (!node.id?.startsWith("option-") && node.id !== "start") continue;
      if (includeNode && !includeNode(node)) continue;
      leftGraph = Math.min(leftGraph, node.x * VIEW_W);
    }
    const spanGraph = Math.max(1, cx - leftGraph);
    const pinZoom = (targetFocus - leftScreen) / (spanGraph * pxPerUnit);
    if (Number.isFinite(pinZoom) && pinZoom > 0) {
      const lo = explicitMin ? Math.min(minZoom, 0.28) : 0.28;
      const hi = typeof maxZoom === "number" && Number.isFinite(maxZoom) ? maxZoom : Math.min(zoomCeil, 0.38);
      zoom = Math.max(lo, Math.min(hi, pinZoom));
      screenCx = targetFocus;
    }
  }
  const scale = pxPerUnit * zoom;
  const margin = (stageRect.width - usableW) / 2;
  const overRight = screenCx + (bounds.maxX - cx) * scale + room.right - (stageRect.width - margin);
  const overLeft = margin - (screenCx - (cx - bounds.minX) * scale - room.left);
  if (keepLeft && overLeft > 0 && !pinLeftFocus) screenCx += overLeft;
  else if (pinLeftFocus && overLeft > 0) screenCx += overLeft;
  else if (!pinLeftFocus && overRight > 0 && overLeft < 0) screenCx -= Math.min(overRight, -overLeft);
  else if (!pinLeftFocus && overLeft > 0 && overRight < 0) screenCx += Math.min(overLeft, -overRight);

  const shiftY = readGraphShiftY();
  const bandH = Math.max(24, bandBottom - visualBandTop);
  const lift = (Number(liftY) || 0) * bandH;
  const fittedPx = naturalH * zoom;
  let panY;
  if (focus) {
    /* Optical mid of the selected work — mission column, or the whole roadmap branch on phone 3/4. */
    let focusCy = focus.y * VIEW_H;
    if (centerRoadmapBand) {
      let colMin = Infinity;
      let colMax = -Infinity;
      for (const node of mapEl._liveNodes) {
        if (includeNode && !includeNode(node)) continue;
        if (node.id?.startsWith("option-") || node.id === "start") continue;
        if (node.type !== "path" && node.type !== "mission" && node.type !== "task" && node.type !== "more") continue;
        const ny = node.y * VIEW_H;
        colMin = Math.min(colMin, ny);
        colMax = Math.max(colMax, ny);
      }
      if (Number.isFinite(colMin) && Number.isFinite(colMax)) focusCy = (colMin + colMax) / 2;
    } else if (focus.type === "mission") {
      let colMin = focusCy;
      let colMax = focusCy;
      for (const node of mapEl._liveNodes) {
        if (node.type !== "task" || node.parentId !== focus.id) continue;
        if (includeNode && !includeNode(node)) continue;
        const ny = node.y * VIEW_H;
        colMin = Math.min(colMin, ny);
        colMax = Math.max(colMax, ny);
      }
      focusCy = (colMin + colMax) / 2;
    }
    const focusScreenY = bandMidY - lift;
    const userY = (focusScreenY - stageRect.top - paintY - originY) / pxPerUnit;
    panY = userY - shiftY - SCALE_CENTER_Y - zoom * (focusCy - SCALE_CENTER_Y);
  } else {
    const graphTop = top + Math.max(0, availablePx - fittedPx) / 2 - lift;
    const userY = (graphTop - stageRect.top - paintY - originY) / pxPerUnit;
    panY = userY - shiftY - SCALE_CENTER_Y - zoom * (bounds.minY - SCALE_CENTER_Y);
  }
  const userX = (screenCx - originX) / pxPerUnit;
  const panX = userX - SCALE_CENTER_X - zoom * (cx - SCALE_CENTER_X);
  return { panX, panY, zoom, fitBox };
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function computeChatFrameGravityPan(mapEl) {
  const stage = mapEl.querySelector(".whatimado-map__stage");
  const frame = document.getElementById("dynamic-frame");
  if (!stage || !frame) return { panX: 0, panY: 0 };

  const stageRect = stage.getBoundingClientRect();
  const frameRect = frame.getBoundingClientRect();
  if (stageRect.height <= 0 || stageRect.width <= 0) return { panX: 0, panY: 0 };

  const clearance = measureCssVarLength("--v2-map-frame-clearance") || 16;
  return computeCenteredBandCamera(
    mapEl,
    menuClearScreenY(stageRect),
    frameRect.top - clearance
  );
}

/**
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {number} frameTopMainPx
 * @returns {{ panX: number, panY: number }}
 */
export function computeChatFrameGravityPanAtMainTop(mapEl, frameTopMainPx) {
  const stage = mapEl.querySelector(".whatimado-map__stage");
  const main = document.querySelector(".v2-main");
  if (!stage || !main) return { panX: 0, panY: 0 };

  const mainRect = main.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  if (stageRect.height <= 0 || stageRect.width <= 0) return { panX: 0, panY: 0 };

  const clearance = measureCssVarLength("--v2-map-frame-clearance") || 16;
  return computeCenteredBandCamera(
    mapEl,
    menuClearScreenY(stageRect),
    mainRect.top + frameTopMainPx - clearance
  );
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function computeDefaultFrameGravityPan(mapEl) {
  const bounds = getGraphBounds(mapEl);
  const frameCenter = getFrameCenterInSvgCoords(mapEl);
  if (!frameCenter) return { panX: 0, panY: 0 };

  const shiftY = readGraphShiftY();
  return {
    panX: frameCenter.x - bounds.cx,
    panY: frameCenter.y - shiftY - bounds.cy
  };
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function computeDefaultScenePan(mapEl) {
  const stage = mapEl.querySelector(".whatimado-map__stage");
  const stageCenter = getStageCenterInSvgCoords(mapEl);
  if (!stage || !stageCenter) return { panX: 0, panY: 0 };

  const stageRect = stage.getBoundingClientRect();
  if (stageRect.height <= 0 || stageRect.width <= 0) return { panX: 0, panY: 0 };

  const bounds = getGraphBounds(mapEl);
  const shiftY = readGraphShiftY();
  const panX = VIEW_W / 2 - bounds.cx;
  const panY = clampPanYForTopPad(
    stageCenter.y - shiftY - bounds.cy,
    bounds,
    stageRect,
    shiftY
  );

  return { panX, panY };
}

/** Screen-Y nudge for the chat focal line (mobile +10px, desktop +15px). */
export function chatFocalNudgePx() {
  return MOBILE_MQ.matches ? 10 : 15;
}

/**
 * Open band above the prompt where chat-follow centers a node.
 * @param {DOMRect} stageRect
 * @param {DOMRect} frameRect
 * @returns {{ top: number, bottom: number, midY: number, left: number, right: number }}
 */
export function chatFocalBand(stageRect, frameRect) {
  const mobile = MOBILE_MQ.matches;
  const railBottom = document.querySelector(".v2-rail-brand")?.getBoundingClientRect().bottom ?? 0;
  const top = mobile && railBottom > 0
    ? Math.max(railBottom + 10, stageRect.top + 8)
    : menuClearScreenY(stageRect);
  const bottom = Math.max(top + 48, Math.min(stageRect.bottom - 8, frameRect.top - 20));
  return {
    top,
    bottom,
    midY: (top + bottom) / 2 + chatFocalNudgePx(),
    left: stageRect.left + 16,
    right: stageRect.right - 16
  };
}

/**
 * Screen X of the prompt box's middle, where chat-follow centers the selected node.
 * @param {DOMRect} stageRect
 */
export function chatFollowCenterX(stageRect) {
  const prompt =
    document.querySelector("#dynamic-frame .whatimado-frame__composer") || document.getElementById("dynamic-frame");
  const rect = prompt?.getBoundingClientRect();
  if (!rect || rect.width <= 0) return stageRect.left + stageRect.width / 2;
  return rect.left + rect.width / 2;
}

/**
 * Place one node in the middle of the open gap above the prompt, not the frame's center.
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {string} nodeId
 * @returns {{ panX: number, panY: number }}
 */
export function computePanForNodeAboveFrame(mapEl, nodeId) {
  const node = mapEl._liveNodes.find((entry) => entry.id === nodeId);
  const stage = mapEl.querySelector(".whatimado-map__stage");
  const frame = document.getElementById("dynamic-frame");
  if (!node || !stage || !frame) return computeChatFrameGravityPan(mapEl);

  const stageRect = stage.getBoundingClientRect();
  const frameRect = frame.getBoundingClientRect();
  if (stageRect.width <= 0 || stageRect.height <= 0) return computeChatFrameGravityPan(mapEl);

  const band = chatFocalBand(stageRect, frameRect);
  const { scaleX, scaleY } = unitsPerPixel(mapEl, stageRect);
  const shiftY = readGraphShiftY();
  const zoom = mapEl._zoom || 1;
  const nodeX = node.x * VIEW_W;
  const nodeY = node.y * VIEW_H;
  const anchorX = (chatFollowCenterX(stageRect) - stageRect.left) * scaleX;
  const anchorY = (band.midY - stageRect.top) * scaleY;

  return {
    panX: anchorX - SCALE_CENTER_X - zoom * (nodeX - SCALE_CENTER_X),
    panY: anchorY - shiftY - SCALE_CENTER_Y - zoom * (nodeY - SCALE_CENTER_Y)
  };
}

/**
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {string} nodeId
 * @returns {{ panX: number, panY: number }}
 */
export function computePanForFocalNode(mapEl, nodeId) {
  const node = mapEl._liveNodes.find((entry) => entry.id === nodeId);
  const anchor = mapEl._frameCoupled
    ? getFrameCenterInSvgCoords(mapEl)
    : getStageCenterInSvgCoords(mapEl);
  if (!node || !anchor) {
    return mapEl._frameCoupled
      ? computeDefaultFrameGravityPan(mapEl)
      : computeDefaultScenePan(mapEl);
  }

  const shiftY = readGraphShiftY();
  const nodeX = node.x * VIEW_W;
  const nodeY = node.y * VIEW_H;

  return {
    panX: anchor.x - nodeX,
    panY: anchor.y - shiftY - nodeY
  };
}

/** @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl */
export function computeMobileFocusBandPan(mapEl) {
  const stage = mapEl.querySelector(".whatimado-map__stage");
  if (!stage) return { panX: 0, panY: 0 };

  const stageRect = stage.getBoundingClientRect();
  if (stageRect.height <= 0 || stageRect.width <= 0) return { panX: 0, panY: 0 };

  const bounds = getGraphBounds(mapEl);
  const shiftY = readGraphShiftY();
  const { scaleY } = unitsPerPixel(mapEl, stageRect);

  const headerH = measureCssVarLength("--v2-mobile-header-h") || 56;
  const mapHeadGap = measureCssVarLength("--v2-mobile-focus-map-head-gap") || 10;
  const bandTop = headerH + mapHeadGap;

  const panX = VIEW_W / 2 - bounds.cx;
  const panY = clampPanYForTopPad(
    (bandTop - stageRect.top) * scaleY - shiftY - bounds.minY,
    bounds,
    stageRect,
    shiftY
  );

  return { panX, panY };
}

/**
 * @param {import("../components/whatimado-map/index.js").WhatimadoMap} mapEl
 * @param {number} clientX
 * @param {number} clientY
 */
export function clientToSvg(mapEl, clientX, clientY) {
  if (!mapEl._svg) return { x: 0, y: 0 };
  const pt = mapEl._svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = mapEl._svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const svgPt = pt.matrixTransform(ctm.inverse());
  return { x: svgPt.x, y: svgPt.y };
}
