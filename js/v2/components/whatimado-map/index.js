/* Keep graph-store unversioned so every importer shares one store instance. */
import { getGhostGraph, graphStore, linkedRoadmapFocusX, mapLayoutZoom, mapNodeLabel, placeLinkedBranch, relayoutLinkedSpread, roadmapFocusLinked, setRoadmapFocusLinked, showRoadmapBranch, spineAlternatePaths } from "../../graph-store.js";
import { annualGoal } from "../../map/goal-income.js?v=20261222-goal1";
import { appStore } from "../../state/store.js";
import { measureAnchors } from "../../dock/anchors.js";
import {
  BOUND_GLIDE_DAMP,
  BOUND_PULL,
  GLIDE_FRICTION,
  GLIDE_MAX_SPEED,
  GLIDE_MIN_SPEED,
  GLIDE_VEL_SCALE,
  HOME_RETURN_KICK,
  HOME_RETURN_KICK_MAX,
  HOME_SETTLE_DIST,
  HOME_SETTLE_SPEED,
  HOME_SOFT_RADIUS,
  HOME_SPRING_DAMP,
  HOME_SPRING_DAMP_SETTLE,
  HOME_SPRING_K,
  SCALE_CENTER_X,
  SCALE_CENTER_Y,
  VIEW_H,
  VIEW_W,
  MOBILE_MQ,
  ZOOM_MAX,
  ZOOM_OVERVIEW_MIN
} from "../../map/constants.js?v=20261226-zoom8";
import {
  driftOffset,
  escapeHtml,
  getMapBounds,
  getNodeRadii,
  readGraphShiftY,
  svgScale,
  svgScaleXY,
  trimLineToNodeEdges
} from "../../map/geometry.js";
import {
  clearTitlesOffNodes,
  keepRoadmapTitlesNearNodes,
  missionNumberLabel,
  nodeObstacleBoxes,
  pinBesideTitlesRight,
  placeCrowdedPathTitlesBelow,
  pinSpokeTitles,
  pinTaskTitlesRight,
  snapTitlesTowardNodes,
  placeTitlesRoadmapStyle,
  separateHomeTitles,
  separateRoadmapTitles,
  trailNodeIds,
  wrapMapLabel
} from "../../map/callouts.js?v=20270101-titles2";
import { segmentVerticalSpines } from "../../map/spines.js";
import {
  clientToSvg,
  computeChatFrameGravityPan,
  computeChatFrameGravityPanAtMainTop,
  computeDefaultScenePan,
  computeMobileFocusBandPan,
  computeMobileOpenHomePan,
  computeOpenHomeGravityPan,
  computePanForFocalNode,
  chatFocalBand,
  computePanForNodeAboveFrame,
  chatFollowCenterX,
  computeTimelineFrameFit,
  isOpenHomePhase,
  predictOpenHomeAuraBottom
} from "../../map/pan.js?v=20261230-scale1";

/** How long the camera eases into a snap or crosshair home. */
const CAMERA_EASE_MS = 360;
/** Chat follow pans mainly sideways, with a short vertical settle. */
const CHAT_FOLLOW_EASE_MS = 720;
/** How long nodes take to ease into a new layout, such as a roadmap slotting into the stack. */
const LAYOUT_GLIDE_MS = 560;
/** Reduced motion keeps the slot-in legible but short. */
const LAYOUT_GLIDE_REDUCED_MS = 280;

/** Tether dot and gap lengths; must match the edge stroke-dasharray in map-canvas.css. */
const EDGE_DASH_ON = 1.35;
const EDGE_DASH_OFF = 5.75;
/** Tethers end this far inside the dot so no hairline shows between line and node. */
const EDGE_TUCK = 0.6;
/** The glowing trail line's width over a normal edge; must match map-canvas.css. */
const EDGE_THICK_SCALE = 2.4;
/** Painted height of one title line, in screen px, at the default camera. */
const LABEL_SCREEN_PX = 20;
/** Screen px between a dot's edge and its title, above or to the right. */
const TITLE_GAP_PX = 4;
/* Landing titles need a little air above the dot without floating far off it. */
const HOME_TITLE_GAP_PX = 8;
/** "My Paths" over the selected path title, relative to the title size. */
const KICKER_SCALE = 0.8;
const KICKER_GAP_PX = 3;
/** Unscaled dot diameter the home sample paints on a phone. */
const MOBILE_HOME_DOT_PX = 12.48;
/** Every phone roadmap dot paints at the open mission's size: the home dot at the mission's 0.84 rest scale. */
const MOBILE_ROADMAP_DOT_PX = MOBILE_HOME_DOT_PX * 0.84;
/** Desktop chosen-roadmap dots paint near the mobile home-sample size. */
const DESKTOP_ROADMAP_DOT_PX = 20.8;
/** Thumb target across a phone roadmap dot at the default scale. Task rows sit about 22px apart. */
const MOBILE_HIT_PX = 30;

/**
 * Stretch the dot spacing so a tether of this length starts and ends on a dot.
 * @param {number} length
 */
function dashesEndingOnDots(length, scale = 1) {
  const on = EDGE_DASH_ON * scale;
  const off = EDGE_DASH_OFF * scale;
  const period = on + off;
  if (length < period) return "";
  const count = Math.max(1, Math.round((length - on) / period));
  const stretch = length / (count * period + on);
  return `${(on * stretch).toFixed(3)} ${(off * stretch).toFixed(3)}`;
}

/** Five-point star around a node, point-up. */
function starPolygonPoints(cx, cy, outerR, innerR) {
  const pts = [];
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`);
  }
  return pts.join(" ");
}

/**
 * Map ambient ghost seats onto the next store graph so You and path spokes glide
 * into the system-generated possibility map (and later the chosen roadmap).
 * @param {{ id: string, x: number, y: number }[]} prev
 * @param {import("../../graph-store.js").GraphNode[]} nodes
 */
function remapAmbientPrevToStore(prev, nodes) {
  const ghostStart = prev.find((node) => node.id === "ghost-start") || prev.find((node) => /start/i.test(node.id));
  const ghostPaths = prev
    .filter((node) => node.id !== ghostStart?.id && !/mission|goal|more/i.test(node.id))
    .slice()
    .sort((a, b) => a.x - b.x);
  /** @type {{ id: string, x: number, y: number }[]} */
  const mapped = [];
  for (const node of nodes) {
    if (node.type === "start" && ghostStart) {
      mapped.push({ id: node.id, x: ghostStart.x, y: ghostStart.y });
      continue;
    }
    if (node.type === "path" && ghostPaths.length) {
      const seat = ghostPaths.shift();
      mapped.push({ id: node.id, x: seat.x, y: seat.y });
    }
  }
  return mapped.length ? mapped : prev;
}

/** @param {import("../../graph-store.js").GraphNode} node */
function nodeMapTitleLines(node) {
  if (!node || node.type === "more" || node.type === "goal") return [];
  if (node.type === "start") return [node.label || "You"];
  const mobile = window.matchMedia("(max-width: 900px)").matches;
  if (node.type === "task" || (mobile && node.type === "path")) {
    const short = mapNodeLabel(node.title || node.label || "", { compact: mobile });
    /* A two-word roadmap title runs into the mission tasks beside that column. */
    const label = mobile && node.type === "path" && short.length > 10 ? short.split(/\s+/)[0] : short;
    return label ? [label] : [];
  }
  /* Keep short mission titles on one line so the default camera can hold a 20px label. */
  return wrapMapLabel(node.title || node.label || "", 18);
}

/** @param {DOMMatrix|null|undefined} ctm */
function invertCtm(ctm) {
  if (!ctm) return null;
  try {
    return ctm.inverse();
  } catch {
    return null;
  }
}

/** @param {{ left: number, right: number, top: number, bottom: number }} a @param {{ left: number, right: number, top: number, bottom: number }} b */
function screenBoxesOverlap(a, b, pad) {
  return a.left - pad < b.right && a.right + pad > b.left && a.top - pad < b.bottom && a.bottom + pad > b.top;
}

/**
 * If two titles touch, lift the higher node's title. Horizontal position stays on that node.
 * @param {Array<{ left: number, top: number, w: number, h: number, nx: number, ny: number, nr?: number, side?: string }>} items
 */
/**
 * Screen px between the last line's baseline and the bottom of the text box.
 * @param {SVGTextElement} text
 * @param {DOMRect} rect
 */
function labelDescent(text, rect) {
  const spans = text.querySelectorAll("tspan");
  const last = spans[spans.length - 1];
  const ctm = text.getScreenCTM();
  if (!(last instanceof SVGTSpanElement) || !ctm || !last.getNumberOfChars()) return 0;
  try {
    const start = last.getStartPositionOfChar(0);
    const baseline = start.matrixTransform(ctm).y;
    return Math.max(0, Math.min(rect.height / 2, rect.bottom - baseline));
  } catch {
    return 0;
  }
}

function holdTitlesOnNodes(items) {
  const homeTop = new Map(items.map((item) => [item, item.top]));
  for (let pass = 0; pass < 8; pass++) {
    let hit = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (
          a.nodeId === "option-settings" || a.nodeId === "option-analytics" || a.nodeId === "option-notes" || a.nodeId === "option-roadmaps" ||
          b.nodeId === "option-settings" || b.nodeId === "option-analytics" || b.nodeId === "option-notes" || b.nodeId === "option-roadmaps"
        ) continue;
        if (a.role === "mission" || b.role === "mission" || a.kind === "main" || b.kind === "main") continue;
        const ba = { left: a.left, right: a.left + a.w, top: a.top, bottom: a.top + a.h };
        const bb = { left: b.left, right: b.left + b.w, top: b.top, bottom: b.top + b.h };
        if (!screenBoxesOverlap(ba, bb, 3)) continue;
        const mover = a.ny <= b.ny ? a : b;
        if (mover.side === "left" || mover.side === "right") {
          if (mover.role === "task" || mover.kind === "path") continue;
          const other = mover === a ? b : a;
          if (other.side === "above" && typeof mover.nr === "number") {
            mover.side = "above";
            mover.left = mover.nx - mover.w / 2;
            mover.top = mover.ny - mover.nr - 16 - mover.h;
            hit = true;
          }
          continue;
        }
        if (a.side === "below" || b.side === "below") {
          const lower = a.ny >= b.ny ? a : b;
          const upper = lower === a ? b : a;
          const minTop = upper.top + upper.h + 4;
          if (lower.top < minTop) {
            lower.top = minTop;
            lower.left = lower.nx - lower.w / 2;
            hit = true;
          }
          continue;
        }
        const ceiling = homeTop.get(mover) - 3 * (mover.h + 2);
        if (mover.top <= ceiling + 1) continue;
        mover.top = Math.max(ceiling, mover.top - (mover.h + 2));
        mover.left = mover.nx - mover.w / 2;
        hit = true;
      }
    }
    if (!hit) break;
  }
}

/**
 * Step a title past a neighboring dot without leaving its side of the node.
 * @param {{ left: number, top: number, w: number, h: number, nx: number, ny: number, side?: string }} item
 * @param {Array<{ nx: number, ny: number, nr: number }>} nodes
 */
function clearTitleFromNodes(item, nodes) {
  for (let pass = 0; pass < 5; pass++) {
    let moved = false;
    for (const node of nodes) {
      const apart = Math.hypot(node.nx - item.nx, node.ny - item.ny);
      if (apart < 2 || apart > item.nr + node.nr + 36) continue;
      /* A later column is spaced by layout, not by walking this title across it. */
      if (item.side === "right" && node.nx > item.nx + (item.nr || 6) + 22) continue;
      if (item.side === "left" && node.nx < item.nx - (item.nr || 6) - 22) continue;
      const box = { left: item.left, right: item.left + item.w, top: item.top, bottom: item.top + item.h };
      const obs = {
        left: node.nx - node.nr - 3,
        right: node.nx + node.nr + 3,
        top: node.ny - node.nr - 3,
        bottom: node.ny + node.nr + 3
      };
      if (!screenBoxesOverlap(box, obs, 1)) continue;
      if (item.side === "right") item.left = obs.right + 6;
      else if (item.side === "left") item.left = obs.left - item.w - 6;
      else if (item.side === "below") item.top = obs.bottom + 4;
      else {
        /* Stay on this dot. Walking up past every neighbor is what left Roadmaps floating. */
        const beside = item.ny - (item.nr || 6) - item.h - 4;
        item.top = Math.max(obs.top - item.h - 6, beside);
      }
      moved = true;
    }
    if (!moved) break;
  }
}

const MAP_TEMPLATE = `
  <div class="whatimado-map__pan-surface" part="pan-surface" aria-hidden="true"></div>
  <div class="whatimado-map__stage">
    <svg class="whatimado-map__svg" part="svg" role="img" aria-label="Possibility map">
      <defs>
        <filter id="whatimado-node-shadow" x="-80%" y="-80%" width="260%" height="260%">
          <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="rgba(0,0,0,0.5)" />
          <feDropShadow dx="0" dy="1" stdDeviation="2" flood-color="rgba(110, 185, 232,0.35)" />
        </filter>
        <filter id="whatimado-node-shadow-primary" x="-90%" y="-90%" width="280%" height="280%">
          <feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="rgba(0,0,0,0.55)" />
          <feDropShadow dx="0" dy="1" stdDeviation="3" flood-color="rgba(245,213,71,0.45)" />
        </filter>
        <filter id="whatimado-node-aura" x="-300%" y="-300%" width="700%" height="700%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="blur1" />
          <feGaussianBlur in="blur1" stdDeviation="4" result="blur2" />
          <feColorMatrix in="blur2" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0.42 0" result="soft" />
          <feMerge>
            <feMergeNode in="soft" />
          </feMerge>
        </filter>
        <filter id="whatimado-gold-smoke-aura" x="-380%" y="-420%" width="860%" height="920%" color-interpolation-filters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.018 0.045" numOctaves="2" seed="4" result="noise">
            <animate attributeName="baseFrequency" dur="7.5s" values="0.018 0.045;0.032 0.07;0.015 0.038;0.026 0.058;0.018 0.045" repeatCount="indefinite" />
          </feTurbulence>
          <feGaussianBlur in="SourceGraphic" stdDeviation="11" result="glow" />
          <feDisplacementMap in="glow" in2="noise" scale="16" xChannelSelector="R" yChannelSelector="G" result="smoked" />
          <feColorMatrix
            in="smoked"
            type="matrix"
            values="1 0 0 0 0.04
                    0 0.92 0 0 0.04
                    0 0 0.35 0 0
                    0 0 0 0.58 0"
            result="tint"
          />
          <feGaussianBlur in="tint" stdDeviation="3.2" result="soft" />
          <feMerge>
            <feMergeNode in="soft" />
          </feMerge>
        </filter>
      </defs>
      <g class="whatimado-map__pan">
        <g class="whatimado-map__layer whatimado-map__layer--ghost"></g>
        <g class="whatimado-map__layer whatimado-map__layer--live"></g>
      </g>
    </svg>
      <div class="whatimado-map__chrome">
      <p class="whatimado-map__roadmap-sticky" hidden></p>
      <button type="button" class="whatimado-map__new-roadmap hidden" part="new-roadmap">New roadmap</button>
      <div class="whatimado-map__timeline-col">
        <div class="whatimado-map__timeline-tools">
          <button type="button" class="whatimado-map__help-btn" part="map-help" aria-haspopup="dialog" aria-label="How to use the map">
            <svg class="whatimado-map__help-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9.4 9.2a2.7 2.7 0 1 1 3.8 2.5c-.8.4-1.2 1-1.2 1.9v.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
              <circle cx="12" cy="17.4" r="1.1" fill="currentColor" />
            </svg>
          </button>
          <button type="button" class="whatimado-map__link-btn is-linked" part="focus-link" aria-pressed="true" aria-label="Linked. The selected path runs left to right. Unlink to keep the constellation.">
            <svg class="whatimado-map__link-icon whatimado-map__link-icon--on" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M10 13a5 5 0 0 0 7.54.54l1.92-1.92a5 5 0 0 0-7.07-7.07l-1.1 1.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-1.92 1.92a5 5 0 0 0 7.07 7.07l1.1-1.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
            </svg>
            <svg class="whatimado-map__link-icon whatimado-map__link-icon--off" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 17H7a5 5 0 0 1 0-10h2M15 7h2a5 5 0 0 1 0 10h-2M8 12h8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
            </svg>
          </button>
          <button type="button" class="whatimado-map__you-btn" part="you-reset" aria-pressed="false" aria-label="Center the map">
            <svg class="whatimado-map__you-crosshair" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="6.6" fill="none" stroke="currentColor" stroke-width="1.65" />
              <path d="M12 3v18M3 12h18" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" />
              <circle cx="12" cy="12" r="1.2" fill="currentColor" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </div>
`;

export class WhatimadoMap extends HTMLElement {
  static get observedAttributes() {
    return ["mode"];
  }

  constructor() {
    super();
    /** @type {boolean} */
    this._built = false;
    /** @type {boolean} */
    this._ghostDismissed = false;
    /** @type {SVGGElement|null} */
    this._panLayer = null;
    /** @type {HTMLElement|null} */
    this._panSurface = null;
    /** @type {HTMLButtonElement|null} */
    this._youBtn = null;
    /** @type {HTMLButtonElement|null} */
    this._helpBtn = null;
    /** @type {number} */
    this._panX = 0;
    /** @type {number} */
    this._panY = 0;
    /** @type {boolean} */
    this._userPanned = false;
    /** @type {boolean} */
    this._expandedSnap = false;
    /** @type {{ x: number, y: number, t: number }[]} */
    this._panSamples = [];
    /** @type {number} */
    this._panVelX = 0;
    /** @type {number} */
    this._panVelY = 0;
    /** @type {boolean} */
    this._panGliding = false;
    /** @type {number|null} */
    this._panGlideRaf = null;
    /** @type {{ pointerId: number, startPanX: number, startPanY: number, startClientX: number, startClientY: number, scaleX: number, scaleY: number }|null} */
    this._panPointer = null;
    /** @type {number|null} */
    this._panMoveRaf = null;
    /** @type {number} */
    this._panPendingClientX = 0;
    /** @type {number} */
    this._panPendingClientY = 0;
    /** @type {Element|null} */
    this._panCaptureEl = null;
    /** @type {number|null} */
    this._panResetRaf = null;
    /** @type {number|null} */
    this._gravityRaf = null;
    /** Live camera-ease targets — retarget mid-flight without canceling the RAF. */
    this._panAnimFromX = 0;
    this._panAnimFromY = 0;
    this._panAnimTargetX = 0;
    this._panAnimTargetY = 0;
    this._panAnimStartMs = 0;
    this._panAnimDurationMs = 680;
    /** @type {"out"|"inout"} */
    this._panAnimEase = "out";
    /** @type {boolean} */
    this._focalLocked = false;
    /** @type {string|null} */
    this._focalNodeId = null;
    /** @type {SVGElement|null} */
    this._svg = null;
    /** @type {SVGGElement|null} */
    this._ghostLayer = null;
    /** @type {SVGGElement|null} */
    this._liveLayer = null;
    /** @type {string|null} */
    this._selectedId = null;
    /** @type {Set<string>} */
    this._currentIds = new Set();
    /** @type {string|null} */
    this._pathPreviewId = null;
    /** @type {string|null} */
    this._hoverNodeId = null;
    /** @type {number|null} */
    this._hoverRaf = null;
    /** @type {{ x: number, y: number }} */
    this._lastHoverClient = { x: 0, y: 0 };
    /** @type {string|null} */
    this._anchorId = "ghost-start";
    /** @type {(nodeId: string) => void|null} */
    this._onSelect = null;
    /** @type {(() => boolean)|null} */
    this._promptEmptyChecker = null;
    /** @type {number|null} */
    this._driftFrame = null;
    /** @type {number} */
    this._driftStartMs = 0;
    /** @type {boolean} */
    this._driftReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    /** @type {import("../../graph-store.js").GraphNode[]} */
    this._liveNodes = [];
    /**
     * @type {Map<string, {
     *   baseX: number, baseY: number, radius: number,
     *   originX: number, originY: number,
     *   delay: number, duration: number,
     *   dragX: number, dragY: number,
     *   glideVx: number, glideVy: number,
     *   homeVx: number, homeVy: number,
     *   driftAnchorX: number, driftAnchorY: number,
     *   groupEl: SVGGElement,
     *   circleEl: SVGCircleElement, auraEl: SVGCircleElement|null,
     *   hitEl: SVGCircleElement|null, textEl: SVGTextElement|null
     * }>}
     */
    this._driftNodes = new Map();
    /** @type {{ lineEl: SVGLineElement, fromId: string, toId: string }[]} */
    this._driftEdges = [];
    /** @type {{
     *   nodeId: string, pointerId: number,
     *   startSvgX: number, startSvgY: number,
     *   startBaseX: number, startBaseY: number,
     *   moved: boolean,
     *   prevX: number, prevY: number,
     *   velX: number, velY: number
     * }|null} */
    this._pointer = null;

    /** @type {boolean} */
    this._globalPanActive = false;
    /** While true, map pan/band follow hero dismiss; locked false after dock settles */
    this._frameCoupled = true;
    /** @type {number} */
    this._zoom = 1;
    /** @type {{ startDist: number, startZoom: number, startPanX: number, startPanY: number, focalX: number, focalY: number }|null} */
    this._pinch = null;
    /** Chat-scroll follow paused while the user pans/pinches the map. */
    this._chatFollowPaused = false;
    /** @type {number|null} */
    this._chatFollowResumeTimer = null;
    /** @type {string} */
    this._chatFollowId = "";
    /** @type {string} */
    this._chatFollowTargetId = "";
    /** Vertical chat-follow line locks after the first settle so moves stay horizontal. */
    this._chatFollowHasY = false;

    this._onPinchTouchStart = (event) => this._handlePinchTouchStart(event);
    this._onPinchTouchMove = (event) => this._handlePinchTouchMove(event);
    this._onPinchTouchEnd = (event) => this._handlePinchTouchEnd(event);
    this._onWheel = (event) => this._handleWheel(event);

    this._onPointerMove = (event) => this._handlePointerMove(event);
    this._onPointerUp = (event) => this._handlePointerUp(event);
    this._onPointerLeave = () => this.setNodeHover(null);
    this._onGlobalPanMove = (event) => this._handlePanMove(event);
    this._onGlobalPanUp = (event) => this._finishPanPointer(event);
    this._onPanTouchMove = (event) => {
      if (this._panPointer || this._pinch) event.preventDefault();
    };
    /** Hover via geometry — SVG :hover is unreliable under pan-surface stacking */
    this._onHoverPointerMove = (event) => this._handleHoverPointerMove(event);
    this._onHoverMouseMove = (event) => this._handleHoverPointerMove(event);
  }

  connectedCallback() {
    if (!this._built) this._build();
    window.addEventListener("pointermove", this._onHoverPointerMove, { passive: true, capture: true });
    window.addEventListener("mousemove", this._onHoverMouseMove, { passive: true, capture: true });
    window.addEventListener("wheel", this._onWheel, { passive: false, capture: true });
    this._applyMode();
    if (this._ghostLayer?.childElementCount === 0) {
      this.loadGhostGraph();
    }
    /* Homepage landing silhouette (0268242f preview) until a real roadmap replaces it. */
    if (this._liveLayer?.childElementCount === 0) {
      this.loadAmbientLiveGraph();
    }
    this._refreshDrift();
    this._onViewportResize = () => {
      this._syncMobileHeaderMapTools();
      this._retryCalloutsWhenStill();
      /*
       * iOS Safari fires resize when the keyboard opens. Refitting here was
       * scaling the constellation up into the menu bar — freeze until blur.
       */
      if (
        window.matchMedia("(max-width: 900px)").matches &&
        (document.body.classList.contains("is-mobile-keyboard-open") ||
          document.body.classList.contains("is-mobile-composer-focus") ||
          document.getElementById("dynamic-frame")?._dock?._keyboardDocked)
      ) {
        return;
      }
      if (this._liveNodes.some((node) => node.type === "task")) {
        relayoutLinkedSpread();
        this.syncLiveFromStore();
        // The dock resizes the pinned stage later in the same resize event.
        cancelAnimationFrame(this._roadmapResizeFrame);
        this._roadmapResizeFrame = requestAnimationFrame(() => {
          if (!this._userPanned && !this._pinch) this.syncRoadmapBranchFit();
        });
        return;
      }
      if (window.matchMedia("(max-width: 900px)").matches) {
        relayoutLinkedSpread();
      }
      if (window.matchMedia("(max-width: 900px)").matches && !isOpenHomePhase()) {
        this.syncDesktopViewBox();
        if (!this._userPanned) this.syncSnapCamera();
      } else if (this._userPanned || isOpenHomePhase()) {
        this.syncDesktopViewBox();
      } else {
        this.syncDesktopViewBox();
        if (!this.syncSnapCamera()) {
          const target = this._computeChatFrameGravityPan();
          if (typeof target.zoom === "number") this._zoom = target.zoom;
          this._animatePanTo(target.panX, target.panY, false);
        }
      }
    };
    window.addEventListener("resize", this._onViewportResize);
    requestAnimationFrame(() => {
      this._frameCoupled = true;
      this.syncFrameGravity({ animate: false });
      this.lockFromFrame();
    });
    this._syncMobileHeaderMapTools();
  }

  /** Full-screen help explaining the touch or mouse gestures for this layout. */
  _openMapHelp() {
    const dialog = document.getElementById("map-help-dialog");
    if (!(dialog instanceof HTMLDialogElement) || dialog.open) return;
    if (!dialog.dataset.wired) {
      dialog.dataset.wired = "1";
      dialog.querySelector(".v2-map-help__close")?.addEventListener("click", () => dialog.close());
      dialog.addEventListener("close", () => this._helpBtn?.focus({ preventScroll: true }));
    }
    dialog.showModal();
  }

  /**
   * Help / Link / crosshair stay off the landing constellation.
   * After a path is selected they move into the menu bar, left of Undo, with no frames.
   */
  _syncMobileHeaderMapTools() {
    const headerSlot = document.getElementById("header-map-tools");
    const cornerSlot = document.getElementById("map-corner-tools");
    const tools = this.querySelector(".whatimado-map__timeline-tools");
    const chrome = this.querySelector(".whatimado-map__chrome");
    const order = [this._helpBtn, this._linkBtn, this._youBtn].filter(Boolean);
    const show = this.classList.contains("is-roadmap-open");
    const mobile = window.matchMedia("(max-width: 900px)").matches;
    /* Phone: menu bar. Desktop: upper right corner of the map space. */
    const activeSlot = mobile ? headerSlot : cornerSlot;
    const idleSlots = [mobile ? cornerSlot : headerSlot, document.getElementById("rail-map-tools")];

    if (tools) tools.hidden = true;
    idleSlots.forEach((slot) => {
      if (!slot) return;
      slot.hidden = true;
      slot.setAttribute("aria-hidden", "true");
    });

    if (!show) {
      if (activeSlot) {
        activeSlot.hidden = true;
        activeSlot.setAttribute("aria-hidden", "true");
      }
      if (tools && order.length) tools.append(...order);
    } else if (activeSlot) {
      activeSlot.hidden = false;
      activeSlot.setAttribute("aria-hidden", "false");
      activeSlot.append(...order);
    } else if (tools) {
      tools.hidden = false;
      tools.append(...order);
    }

    if (chrome && this._roadmapSticky && this._roadmapSticky.parentElement !== chrome) {
      chrome.prepend(this._roadmapSticky);
    }
    const timeline = document.getElementById("map-timeline");
    const col = this.querySelector(".whatimado-map__timeline-col");
    if (timeline && col && timeline.parentElement !== col) col.append(timeline);
  }

  /**
   * How far a pinch or wheel can shrink the map. Low enough that the whole
   * node map can sit in the 3/4 band, and that any state can make the map small.
   */
  _pinchZoomFloor() {
    return ZOOM_OVERVIEW_MIN;
  }

  /** Stop following prompt frame after hero dismiss completes. */
  lockFromFrame() {
    this._frameCoupled = false;
  }

  /** Phone home: viewport Y of the YOU aura bottom once the camera settles (null until nodes exist). */
  predictOpenHomeAuraBottom() {
    return predictOpenHomeAuraBottom(this);
  }

  /** Re-enable frame coupling on home reset (new roadmap prompt). */
  unlockFrameCoupling() {
    this._frameCoupled = true;
    this.syncFrameGravity({ animate: false });
    this.lockFromFrame();
  }

  /** Stop a camera ease without touching title layout. */
  _stopCameraEase() {
    if (this._gravityRaf !== null) {
      cancelAnimationFrame(this._gravityRaf);
      this._gravityRaf = null;
    }
    this.classList.remove("is-camera-easing");
  }

  /** Frame slide must not take the constellation with it. */
  cancelPanFromFrameDrag() {
    this._cancelPanMoveFrame();
    this._stopPanGlide();
    this._stopCameraEase();
    this._releasePanCapture();
    if (this._globalPanActive) {
      this._detachGlobalPanListeners();
    }
    this._panPointer = null;
    this._panSamples = [];
    this.classList.remove("is-panning");
    this.setNodeHover(null);
  }

  disconnectedCallback() {
    this._stopDriftLoop();
    this._stopPanGlide();
    this.cancelPanFromFrameDrag();
    if (this._panResetRaf !== null) {
      cancelAnimationFrame(this._panResetRaf);
      this._panResetRaf = null;
    }
    this._stopCameraEase();
    this._onSelect = null;
    this._promptEmptyChecker = null;
    this.removeEventListener("pointermove", this._onPointerMove);
    this.removeEventListener("pointerleave", this._onPointerLeave);
    this.removeEventListener("pointerup", this._onPointerUp);
    this.removeEventListener("pointercancel", this._onPointerUp);
    window.removeEventListener("resize", this._onViewportResize);
    cancelAnimationFrame(this._roadmapResizeFrame);
    window.removeEventListener("pointermove", this._onHoverPointerMove, true);
    window.removeEventListener("mousemove", this._onHoverMouseMove, true);
    window.removeEventListener("wheel", this._onWheel, true);
    if (this._hoverRaf !== null) {
      cancelAnimationFrame(this._hoverRaf);
      this._hoverRaf = null;
    }
    this._detachGlobalPanListeners();
    this.removeEventListener("touchstart", this._onPinchTouchStart);
    this.removeEventListener("touchmove", this._onPinchTouchMove);
    this.removeEventListener("touchend", this._onPinchTouchEnd);
    this.removeEventListener("touchcancel", this._onPinchTouchEnd);
  }

  attributeChangedCallback(name) {
    if (name === "mode") this._applyMode();
  }

  /** @param {(nodeId: string) => void} handler */
  setNodeSelectHandler(handler) {
    this._onSelect = handler;
  }

  /** @param {() => boolean} checker Returns true when prompt box is empty */
  setPromptEmptyChecker(checker) {
    this._promptEmptyChecker = checker;
  }

  loadGhostGraph() {
    if (this._ghostLayer) this._ghostLayer.innerHTML = "";
  }

  /** Floating nodes on load — edges live on the live layer so they persist after ghost dismiss */
  loadAmbientLiveGraph() {
    const ghost = getGhostGraph();
    this._liveNodes = ghost.nodes;
    this._anchorId = "ghost-start";
    this._renderLayer(this._liveLayer, ghost.nodes, ghost.edges, {
      layer: "live"
    });
    this._applyAnchorStyles();
  }

  _syncLinkButton() {
    const linked = roadmapFocusLinked;
    this._linkBtn?.classList.toggle("is-linked", linked);
    this._linkBtn?.setAttribute("aria-pressed", linked ? "true" : "false");
    const label = linked
      ? "Linked. The map follows the selected path and keeps it running to the right of You. Click to unlink and leave the map where it is."
      : "Unlinked. The map stays put when you change paths. Click to link it so the selected path runs to the right of You.";
    this._linkBtn?.setAttribute("aria-label", label);
    this._linkBtn?.setAttribute("title", label);
  }

  _toggleFocusLink() {
    setRoadmapFocusLinked(!roadmapFocusLinked);
    this._syncLinkButton();
    const chosen =
      this._liveNodes.find((node) => node.id === (this._selectedId || graphStore.selectedId) && node.type === "path") ||
      this._liveNodes.find((node) => node.type === "path");
    if (!chosen) return;
    showRoadmapBranch(chosen.id);
    this.syncLiveFromStore();
    if (roadmapFocusLinked && !this.syncSnapCamera()) this.resetToYou({ animate: true });
  }

  _cancelLayoutSpin() {
    if (this._layoutSpinRaf) cancelAnimationFrame(this._layoutSpinRaf);
    this._layoutSpinRaf = 0;
  }

  /**
   * Spin spokes around You so the selected roadmap lands pointing right.
   * @param {GraphNode[]} nodes
   * @param {GraphEdge[]} edges
   * @param {{ id: string, x: number, y: number }[]} prev
   * @param {{ from: number, to: number, chosenId: string }} spin
   */
  _animateLinkedSpin(nodes, edges, prev, spin) {
    const started = performance.now();
    const duration = 680;
    const step = (now) => {
      const t = Math.min(1, (now - started) / duration);
      const eased = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
      placeLinkedBranch(nodes, spin.from + (spin.to - spin.from) * eased, spin.chosenId);
      this._renderLayer(this._liveLayer, nodes, edges, { layer: "live" });
      this._applyAnchorStyles();
      if (t < 1) {
        this._layoutSpinRaf = requestAnimationFrame(step);
        return;
      }
      this._layoutSpinRaf = 0;
      graphStore.focusRotation = spin.to;
      this.syncSnapCamera();
    };
    placeLinkedBranch(nodes, spin.from, spin.chosenId);
    this._renderLayer(this._liveLayer, nodes, edges, { layer: "live" });
    this._layoutSpinRaf = requestAnimationFrame(step);
  }

  /** @param {GraphNode[]} nodes @param {GraphEdge[]} edges */
  loadLiveGraph(nodes, edges) {
    let prev = this._liveNodes.map((node) => ({ id: node.id, x: node.x, y: node.y }));
    /* Ambient ghost-* silhouette → real possibility/roadmap ids: carry spoke seats so the glide is continuous. */
    if (prev.some((node) => String(node.id).startsWith("ghost-")) && nodes.some((node) => node.id === "start")) {
      prev = remapAmbientPrevToStore(prev, nodes);
    }
    const spin = graphStore.focusSpin;
    graphStore.focusSpin = null;
    this._cancelLayoutSpin();
    this._liveNodes = nodes;
    const start = nodes.find((n) => n.type === "start");
    this._anchorId = start?.id ?? nodes[0]?.id ?? this._anchorId;
    const moved = prev.some((node) => {
      const next = nodes.find((entry) => entry.id === node.id);
      return next && Math.hypot(next.x - node.x, next.y - node.y) > 0.03;
    });
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (roadmapFocusLinked && spin && moved && !reduce) {
      this._animateLinkedSpin(nodes, edges, prev, spin);
      return;
    }
    const carried = this._layoutGlideOffsets(performance.now());
    this._renderLayer(this._liveLayer, nodes, edges, { layer: "live" });
    this._glideFromPrevious(prev, carried);
  }

  /**
   * Ease nodes from where they were drawn into their new slots. A roadmap that
   * was not on the map yet comes out from under the roadmap above it.
   * @param {{ id: string, x: number, y: number }[]} prev
   * @param {Map<string, { x: number, y: number }>} carried Offsets still left from a glide in progress
   */
  _glideFromPrevious(prev, carried) {
    this._layoutGlide = null;
    this.querySelectorAll(".whatimado-map__node--live.is-entering").forEach((el) => el.classList.remove("is-entering"));
    if (!prev.length) return;
    const before = new Map(prev.map((node) => [node.id, node]));
    if (!this._liveNodes.some((node) => before.has(node.id) && node.type !== "start")) return;

    /** @type {Map<string, { x: number, y: number }>} */
    const from = new Map();
    /** @type {string[]} */
    const entering = [];
    let pathAbove = null;
    for (const node of this._liveNodes) {
      let start = before.get(node.id);
      let startId = node.id;
      if (!start && node.type === "path" && pathAbove) {
        start = before.get(pathAbove);
        startId = pathAbove;
        entering.push(node.id);
      }
      if (node.type === "path" && before.has(node.id)) pathAbove = node.id;
      if (!start) continue;
      const carry = carried.get(startId);
      const dx = (start.x - node.x) * VIEW_W + (carry?.x || 0);
      const dy = (start.y - node.y) * VIEW_H + (carry?.y || 0);
      if (Math.hypot(dx, dy) < 0.5) continue;
      from.set(node.id, { x: dx, y: dy });
    }
    if (!from.size) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this._layoutGlide = { from, startMs: performance.now(), durationMs: reduce ? LAYOUT_GLIDE_REDUCED_MS : LAYOUT_GLIDE_MS };
    entering.forEach((id) => {
      this.querySelector(`.whatimado-map__node--live[data-node-id="${id}"]`)?.classList.add("is-entering");
    });
  }

  /**
   * What is left of the layout glide at this moment, per node, in SVG units.
   * @param {number} now
   * @returns {Map<string, { x: number, y: number }>}
   */
  _layoutGlideOffsets(now) {
    /** @type {Map<string, { x: number, y: number }>} */
    const out = new Map();
    const glide = this._layoutGlide;
    if (!glide) return out;
    const t = Math.max(0, (now - glide.startMs) / glide.durationMs);
    if (t >= 1) {
      this._layoutGlide = null;
      this.querySelectorAll(".whatimado-map__node--live.is-entering").forEach((el) => el.classList.remove("is-entering"));
      this._scheduleSettledCallouts({ hideUntil: this.classList.contains("is-titles-pending") });
      return out;
    }
    const left = (1 - t) ** 3;
    glide.from.forEach((offset, id) => out.set(id, { x: offset.x * left, y: offset.y * left }));
    return out;
  }

  /**
   * Run a redraw that must not move the phone camera, such as a task's done state
   * changing. Zoom and pan stay exactly where they were, user panning included.
   * @param {() => void} redraw
   */
  holdCamera(redraw) {
    if (!window.matchMedia("(max-width: 900px)").matches) {
      redraw();
      return;
    }
    const kept = {
      zoom: this._zoom,
      panX: this._panX,
      panY: this._panY,
      userPanned: this._userPanned,
      focalLocked: this._focalLocked,
      focalNodeId: this._focalNodeId
    };
    this._cameraHeld = true;
    try {
      redraw();
    } finally {
      this._cameraHeld = false;
      this._stopCameraEase();
      this._zoom = kept.zoom;
      this._panX = kept.panX;
      this._panY = kept.panY;
      this._userPanned = kept.userPanned;
      this._focalLocked = kept.focalLocked;
      this._focalNodeId = kept.focalNodeId;
      this._applyPanTransform();
    }
  }

  /** Sync live layer from graph-store */
  syncLiveFromStore() {
    this.loadLiveGraph(graphStore.nodes, graphStore.edges);
    this._applyAnchorStyles();
    this._syncRoadmapSticky();
    if (this.dataset.readingPinned === "1" || this.dataset.focusPinned === "1") {
      this.fitLockedScene({ animate: false });
      return;
    }
    const fresh = this.querySelector(".whatimado-map__new-roadmap");
    const onRoadmap = this._liveNodes.some((node) => node.type === "path" || node.type === "task");
    fresh?.classList.toggle("hidden", !onRoadmap);
    if (isOpenHomePhase()) return;
    this.syncDesktopViewBox();
    if (this._userPanned) return;
    if (this.syncSnapCamera()) return;
    if (this._liveNodes.some((node) => node.type === "task" || node.type === "path")) {
      if (this._focusNodeId && this._liveNodes.some((node) => node.id === this._focusNodeId)) {
        this.centerOnNode(this._focusNodeId, { animate: false });
        return;
      }
      if (this.syncRoadmapBranchFit({ animate: false })) return;
    }
    if (window.matchMedia("(max-width: 900px)").matches) return;
    this._userPanned = false;
    const target = this._computeChatFrameGravityPan();
    if (typeof target.zoom === "number") this._zoom = target.zoom;
    this._animatePanTo(target.panX, target.panY, false);
  }

  /** Fade out ambient ghost (Step B — full personalize in Step D) */
  dismissGhost({ instant = false } = {}) {
    if (this._ghostDismissed && !instant) return;
    this._ghostDismissed = true;
    if (instant) {
      this.classList.remove("is-dismissing-ghost");
      this.classList.add("is-ghost-dismissed");
      if (this.getAttribute("mode") === "ghost") {
        this.setAttribute("mode", "faint");
      }
      return;
    }
    this.classList.add("is-dismissing-ghost");
    window.setTimeout(() => {
      this.classList.add("is-ghost-dismissed");
      if (this.getAttribute("mode") === "ghost") {
        this.setAttribute("mode", "faint");
      }
    }, 480);
  }

  /** @param {string|null} id */
  setSelectedNode(id) {
    this._selectedId = id;
    if (id && this._liveNodes.length <= 2) {
      this._focalLocked = true;
      this._focalNodeId = id;
      this.centerOnNode(id);
    } else if (!this._focusNodeId) {
      this._focalLocked = false;
      this._focalNodeId = null;
    }
    this._applyAnchorStyles();
    this.setPathPreview(null);
    this._syncRoadmapSticky();
  }

  /**
   * Put one node in the open band above the prompt and under the menu.
   * @param {string|null|undefined} id
   * @param {{ animate?: boolean }} [options]
   */
  centerOnNode(id, { animate = true } = {}) {
    if (this._cameraHeld) return;
    if (!id || !this._liveNodes.some((node) => node.id === id)) return;
    this._userPanned = false;
    this._focalLocked = true;
    this._focalNodeId = id;
    this._focusNodeId = id;
    this.syncDesktopViewBox();
    this._youBtn?.classList.add("is-active");
    this._youBtn?.setAttribute("aria-pressed", "true");
    if (this._nodeSitsInOpenBand(id)) return;
    const target = computePanForNodeAboveFrame(this, id);
    this._animatePanTo(target.panX, target.panY, animate, { duration: 560, ease: "inout" });
  }

  /** True when chat-scroll may drive the camera. */
  canChatFollow() {
    if (this._cameraHeld) return false;
    if (this._chatFollowPaused) return false;
    if (this._panPointer || this._pinch) return false;
    /* Focus-pin packs the band while typing; keyboard freeze must not be fought. */
    if (this.dataset.focusPinned === "1") return false;
    if (document.body.classList.contains("is-mobile-keyboard-open")) return false;
    return this._liveNodes.some(
      (node) => node.type === "mission" || node.type === "task" || node.type === "path"
    );
  }

  /**
   * Glide the chat-visible mission/task into the focal band centered above the prompt.
   * Same smooth path on mobile and desktop. Chat reclaim clears a sticky user-pan.
   * @param {string|null|undefined} id
   * @param {{ animate?: boolean, soft?: boolean }} [options]
   */
  followChatNode(id, { animate = true, soft = false } = {}) {
    if (!this.canChatFollow()) return;
    if (!id || !this._liveNodes.some((node) => node.id === id)) return;
    /* Chat focus reclaims the camera after a manual pan/zoom. */
    this._userPanned = false;

    // Keep the chat-visible section centered above the prompt and close enough to read.
    if (this._liveNodes.some((node) => node.type === "task")) {
      const from = { zoom: this._zoom, panX: this._panX, panY: this._panY };
      this._chatFollowId = this._chatFollowTargetId = id;
      this._focusNodeId = id;
      if (this._fitWorkPicture()) {
        if (animate) this._easeCameraFrom(from, this._driftReducedMotion ? 420 : CHAT_FOLLOW_EASE_MS, "inout");
        return;
      }
    }

    const alreadyHere =
      this._chatFollowId === id &&
      this._chatFollowTargetId === id &&
      this._nodeSitsInOpenBand(id);
    if (soft && (alreadyHere || this._gravityRaf != null)) return;
    if (!soft && alreadyHere) return;
    /* Same target already easing in — do not restart mid-glide. */
    if (animate && this._chatFollowTargetId === id && this._gravityRaf != null) return;

    const keptZoom = this._zoom;
    const target = computePanForNodeAboveFrame(this, id);
    this._chatFollowHasY = true;
    this._chatFollowId = id;
    this._chatFollowTargetId = id;
    this._zoom = keptZoom;

    if (!animate) {
      this._panX = target.panX;
      this._panY = target.panY;
      this._applyPanTransform();
      this._pullNodeIntoOpenBand(id);
      return;
    }

    /* Same duration/ease on desktop and mobile — retargetable glide, no title reflow. */
    const duration = this._driftReducedMotion ? 520 : 920;
    this._animatePanTo(target.panX, target.panY, true, {
      duration,
      ease: "inout",
      layout: false,
      forceSlide: true
    });
  }

  /**
   * Pause chat-driven camera while the user manipulates the map.
   * @param {number} [resumeMs]
   */
  pauseChatFollow(resumeMs = 1400) {
    this._chatFollowPaused = true;
    this._chatFollowTargetId = "";
    this._chatFollowHasY = false;
    if (this._chatFollowResumeTimer != null) {
      window.clearTimeout(this._chatFollowResumeTimer);
      this._chatFollowResumeTimer = null;
    }
    if (resumeMs <= 0) return;
    this._chatFollowResumeTimer = window.setTimeout(() => {
      this._chatFollowResumeTimer = null;
      /* Always lift the temporary pause so chat can reclaim; skip auto-resume when they parked the camera. */
      this._chatFollowPaused = false;
      if (this._userPanned) return;
      this.dispatchEvent(new CustomEvent("chat-follow-resume", { bubbles: true }));
    }, resumeMs);
  }

  /** Hand the camera back to chat follow and the default framing. */
  releaseUserCamera() {
    this._userPanned = false;
    this._chatFollowPaused = false;
    if (this._chatFollowResumeTimer != null) {
      window.clearTimeout(this._chatFollowResumeTimer);
      this._chatFollowResumeTimer = null;
    }
  }

  /** The open strip under the menu and above the prompt. */
  _openBand() {
    const stage = this.querySelector(".whatimado-map__stage")?.getBoundingClientRect();
    const frame = document.getElementById("dynamic-frame")?.getBoundingClientRect();
    if (!stage || !frame || stage.width < 40 || stage.height < 40) return null;
    return chatFocalBand(stage, frame);
  }

  /** @param {string} id */
  _nodeScreenCenter(id) {
    const body = this._liveLayer?.querySelector(
      `.whatimado-map__node[data-node-id="${CSS.escape(id)}"] .whatimado-map__node-body`
    );
    if (!(body instanceof SVGCircleElement)) return null;
    const rect = body.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  /** @param {string} id */
  _nodeSitsInOpenBand(id) {
    const band = this._openBand();
    const center = this._nodeScreenCenter(id);
    if (!band || !center) return false;
    const midX = (band.left + band.right) / 2;
    const bandH = Math.max(1, band.bottom - band.top);
    return Math.abs(center.y - band.midY) <= bandH * 0.18 && Math.abs(center.x - midX) <= 48;
  }

  /** Horizontal-only chat follow: node is centered on the open-band mid X. */
  _nodeCenteredOnFollowX(id) {
    const stage = this.querySelector(".whatimado-map__stage")?.getBoundingClientRect();
    const center = this._nodeScreenCenter(id);
    if (!stage || !center) return false;
    return Math.abs(center.x - chatFollowCenterX(stage)) <= 8;
  }

  /**
   * Pixel-nudge a node onto the open-band mid after a hard camera set.
   * @param {string} id
   */
  _pullNodeIntoOpenBand(id) {
    const band = this._openBand();
    const center = this._nodeScreenCenter(id);
    const layer = this._liveLayer;
    const svg = this._svg;
    if (!band || !center || !layer || !svg) return;
    const midX = (band.left + band.right) / 2;
    const dy = band.midY - center.y;
    const dx = midX - center.x;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    const inv = invertCtm(layer.getScreenCTM());
    if (!inv) return;
    const origin = svg.createSVGPoint();
    const shifted = svg.createSVGPoint();
    shifted.x = dx;
    shifted.y = dy;
    const local = shifted.matrixTransform(inv);
    const zero = origin.matrixTransform(inv);
    const zoom = this._zoom || 1;
    const panDx = (local.x - zero.x) * zoom;
    const panDy = (local.y - zero.y) * zoom;
    if (!Number.isFinite(panDx) || !Number.isFinite(panDy)) return;
    this._panX += panDx;
    this._panY += panDy;
    this._applyPanTransform();
  }

  /** The active roadmap name, pinned across the top of the map. */
  _syncRoadmapSticky() {
    const el = this._roadmapSticky;
    if (!el) return;
    const pathId = appStore.journey.roadmapPathId || this._selectedId;
    const node = this._liveNodes.find((entry) => entry.id === pathId && entry.type === "path");
    const title = String(node?.title || node?.label || "").trim();
    el.textContent = title;
    el.hidden = !title;
  }

  /** Highlight a node without making it the chosen roadmap. @param {string|null} id */
  setFocusedNode(id) {
    this._focusedId = id || null;
    this.querySelectorAll(".whatimado-map__node--live.is-focused").forEach((el) => {
      el.classList.remove("is-focused");
    });
    if (!id) {
      this._syncAlternateVisibility();
      return;
    }
    this.querySelector(`.whatimado-map__node--live[data-node-id="${id}"]`)?.classList.add("is-focused");
    this._syncAlternateVisibility();
  }

  /** Show the vertical line only as far as the unchosen roadmap that is selected. */
  _syncAlternateVisibility() {
    const layer = this._liveLayer;
    if (!layer) return;
    layer.querySelectorAll(".whatimado-map__edge.is-alternate-edge").forEach((edge) => {
      edge.classList.remove("is-revealed");
    });
    let cursor = this._focusedId || "";
    for (let step = 0; cursor && step < 8; step += 1) {
      const edge = [...layer.querySelectorAll(".whatimado-map__edge.is-alternate-edge")].find(
        (line) => line.getAttribute("data-to") === cursor
      );
      if (!edge) break;
      edge.classList.add("is-revealed");
      cursor = edge.getAttribute("data-from") || "";
    }
  }

  /** Mirror path-card hover on the matching live node */
  /** @param {string|null} id */
  setPathPreview(id) {
    if (this._pathPreviewId === id) return;

    if (this._pathPreviewId) {
      const prev = this.querySelector(
        `.whatimado-map__node--live[data-node-id="${this._pathPreviewId}"]`
      );
      prev?.classList.remove("is-path-preview");
    }

    this._pathPreviewId = id;

    if (!id) return;

    const group = this.querySelector(`.whatimado-map__node--live[data-node-id="${id}"]`);
    group?.classList.add("is-path-preview");
  }

  /** Direct map hover — geometry-driven, separate from path-card preview */
  /** @param {string|null} id */
  setNodeHover(id) {
    if (this._hoverNodeId === id) return;

    if (this._hoverNodeId) {
      const prev = this.querySelector(
        `.whatimado-map__node--live[data-node-id="${this._hoverNodeId}"]`
      );
      prev?.classList.remove("is-hover");
    }

    this._hoverNodeId = id;

    if (id) {
      const group = this.querySelector(`.whatimado-map__node--live[data-node-id="${id}"]`);
      group?.classList.add("is-hover");
    }
    this.dispatchEvent(
      new CustomEvent("map-node-hover", { bubbles: true, detail: { nodeId: id || "" } })
    );
  }

  /** @param {string} id */
  setAnchorNode(id) {
    this._anchorId = id;
    this._applyAnchorStyles();
  }

  /** @returns {string|null} */
  getAnchorNodeId() {
    return this._anchorId;
  }

  /** Cancel pan glide animation without clearing release velocity */
  _cancelPanGlideFrame() {
    if (this._panGlideRaf !== null) {
      cancelAnimationFrame(this._panGlideRaf);
      this._panGlideRaf = null;
    }
    this._panGliding = false;
  }

  /** Stop inertial pan glide and zero velocity */
  _stopPanGlide() {
    this._cancelPanGlideFrame();
    this._panVelX = 0;
    this._panVelY = 0;
  }

  /**
   * Release velocity for canvas pan — same friction family as frame/node glide.
   * @param {{ x: number, y: number, t: number }[]} samples
   * @param {number} scaleX svg units per pixel
   * @param {number} [scaleY]
   */
  _computePanReleaseVelocity(samples, scaleX, scaleY = scaleX) {
    if (samples.length < 2) return { vx: 0, vy: 0 };

    const last = samples[samples.length - 1];
    const prev = samples[Math.max(0, samples.length - 4)];
    const dt = last.t - prev.t;
    if (dt <= 0) return { vx: 0, vy: 0 };

    const pxPerMsX = (last.x - prev.x) / dt;
    const pxPerMsY = (last.y - prev.y) / dt;
    const pxPerFrameX = pxPerMsX * (1000 / 60) * scaleX;
    const pxPerFrameY = pxPerMsY * (1000 / 60) * scaleY;

    let vx = pxPerFrameX * GLIDE_VEL_SCALE;
    let vy = pxPerFrameY * GLIDE_VEL_SCALE;
    const speed = Math.hypot(vx, vy);
    if (speed > GLIDE_MAX_SPEED) {
      vx = (vx / speed) * GLIDE_MAX_SPEED;
      vy = (vy / speed) * GLIDE_MAX_SPEED;
    }

    return { vx, vy };
  }

  /** Inertial pan glide — velocity is set before calling; do not zero it here */
  _startPanGlide() {
    this._cancelPanGlideFrame();
    this._panGliding = true;

    const step = () => {
      this._panVelX *= GLIDE_FRICTION;
      this._panVelY *= GLIDE_FRICTION;
      this._panX += this._panVelX;
      this._panY += this._panVelY;
      this._applyPanTransform();

      if (Math.hypot(this._panVelX, this._panVelY) < GLIDE_MIN_SPEED) {
        this._stopPanGlide();
        this._layoutCalloutsAfterUserMove();
        return;
      }

      this._panGlideRaf = requestAnimationFrame(step);
    };

    this._panGlideRaf = requestAnimationFrame(step);
  }

  /** @returns {{ panX: number, panY: number }} */
  _computeMobileOpenHomePan() {
    return computeMobileOpenHomePan(this);
  }

  /** @returns {{ panX: number, panY: number }} */
  _computeOpenHomeGravityPan() {
    return computeOpenHomeGravityPan(this);
  }

  /**
   * Desktop chat uses a viewBox as tall as the column so nodes stay round
   * and can pan through the space behind the prompt.
   */
  syncDesktopViewBox() {
    if (!this._svg) return;
    const openHome =
      document.body.dataset.phase === "open" && !document.body.classList.contains("is-hero-dismissing");
    if (window.matchMedia("(max-width: 900px)").matches || openHome) {
      this._svg.setAttribute("viewBox", `0 0 ${VIEW_W} ${VIEW_H}`);
      this._svg.removeAttribute("preserveAspectRatio");
      return;
    }
    const stage = this.querySelector(".whatimado-map__stage");
    const rect = stage?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const vbH = VIEW_W * (rect.height / rect.width);
    this._svg.setAttribute("viewBox", `0 0 ${VIEW_W} ${vbH}`);
    this._svg.setAttribute("preserveAspectRatio", "xMidYMin meet");
  }

  /** @returns {{ panX: number, panY: number }} */
  _computeChatFrameGravityPan() {
    this.syncDesktopViewBox();
    return computeChatFrameGravityPan(this);
  }

  /**
   * @param {number} frameTopMainPx
   * @returns {{ panX: number, panY: number }}
   */
  _computeChatFrameGravityPanAtMainTop(frameTopMainPx) {
    return computeChatFrameGravityPanAtMainTop(this, frameTopMainPx);
  }

  /** During hero dismiss — map follows projected frame top */
  syncGravityForFrameTop(frameTopMainPx, { animate = false } = {}) {
    if (!this._frameCoupled || (this._focalLocked && !this._focalNodeId)) return;

    const target = this._computeChatFrameGravityPanAtMainTop(frameTopMainPx);
    if (typeof target.zoom === "number") this._zoom = target.zoom;
    this._animatePanTo(target.panX, target.panY, animate);
  }

  /** Frozen default when decoupled — centers graph in map stage */
  _computeDefaultScenePan() {
    return computeDefaultScenePan(this);
  }

  /** Recenter a locked constellation after the mobile map band is resized. */
  fitLockedScene({ animate = false } = {}) {
    if ((this.dataset.readingPinned === "1" || this.dataset.focusPinned === "1") && this.syncSpreadForFrame()) {
      return;
    }
    const chatPinned = this.dataset.readingPinned === "1" || this.dataset.focusPinned === "1";
    const target = chatPinned ? this._computeChatFrameGravityPan() : this._computeDefaultScenePan();
    if (typeof target.zoom === "number") this._zoom = target.zoom;
    this._animatePanTo(target.panX, target.panY, animate);
  }

  /**
   * @param {string} nodeId
   * @returns {{ panX: number, panY: number }}
   */
  _computePanForFocalNode(nodeId) {
    return computePanForFocalNode(this, nodeId);
  }

  /**
   * @param {number} targetX
   * @param {number} targetY
   * @param {boolean} [animate]
   * @param {{ duration?: number, ease?: "out"|"inout", layout?: boolean }} [options]
   */
  _animatePanTo(targetX, targetY, animate = false, { duration = 680, ease = "out", layout = false, forceSlide = false } = {}) {
    this._stopPanGlide();

    const distance = Math.hypot(targetX - this._panX, targetY - this._panY);
    /* forceSlide: chat→map follow stays a glide even when OS reduce-motion is on. */
    const slide = animate && distance > 1.5 && (forceSlide || !this._driftReducedMotion);
    if (!slide) {
      this._stopCameraEase();
      this._panX = targetX;
      this._panY = targetY;
      this._applyPanTransform();
      /* Camera moves must not reflow titles — they stay in node SVG space. */
      if (layout) this._layoutCallouts();
      return;
    }

    /* Mid-flight retarget: keep the RAF, restart the ease from the live pan. */
    this._panAnimFromX = this._panX;
    this._panAnimFromY = this._panY;
    this._panAnimTargetX = targetX;
    this._panAnimTargetY = targetY;
    this._panAnimStartMs = performance.now();
    this._panAnimDurationMs = Math.max(120, duration);
    this._panAnimEase = ease;
    this.classList.add("is-camera-easing");

    if (this._gravityRaf !== null) return;

    const tick = (now) => {
      const ms = this._panAnimDurationMs;
      const t = Math.min(1, (now - this._panAnimStartMs) / ms);
      const eased =
        this._panAnimEase === "inout"
          ? t < 0.5
            ? 4 * t * t * t
            : 1 - (-2 * t + 2) ** 3 / 2
          : 1 - (1 - t) ** 5;
      this._panX = this._panAnimFromX + (this._panAnimTargetX - this._panAnimFromX) * eased;
      this._panY = this._panAnimFromY + (this._panAnimTargetY - this._panAnimFromY) * eased;
      this._applyPanTransform();
      if (t < 1) {
        this._gravityRaf = requestAnimationFrame(tick);
      } else {
        this._gravityRaf = null;
        this.classList.remove("is-camera-easing");
        this._panX = this._panAnimTargetX;
        this._panY = this._panAnimTargetY;
        this._applyPanTransform();
      }
    };

    this._gravityRaf = requestAnimationFrame(tick);
  }

  /** @returns {DOMRect|null} */
  getStartNodeScreenRect() {
    const start = this._liveNodes.find((node) => node.type === "start");
    if (!start) return null;

    const group = this.querySelector(`.whatimado-map__node--live[data-node-id="${start.id}"]`);
    if (!group) return null;

    const body = group.querySelector(".whatimado-map__node-body") ?? group;
    return body.getBoundingClientRect();
  }

  /** @returns {{ panX: number, panY: number }} */
  _computeMobileFocusBandPan() {
    return computeMobileFocusBandPan(this);
  }

  /** Neutralized — focus must not repack / auto-pan the node map. */
  syncMobileFocusBand() {}

  /** Neutralized — focus/blur must not animate map pan back to home. */
  resetMobileFocusBand() {}

  /** Align map to hero/frame layout while coupled; no-op once dock has settled. */
  syncFrameGravity({ animate = false } = {}) {
    if (!this._frameCoupled || (this._focalLocked && !this._focalNodeId)) return;

    let target;
    if (this._focalLocked && this._focalNodeId) {
      target = this._computePanForFocalNode(this._focalNodeId);
    } else if (isOpenHomePhase()) {
      target = this._computeOpenHomeGravityPan();
    } else {
      if (this.syncSnapCamera()) return;
      target = this._computeChatFrameGravityPan();
    }

    if (typeof target.zoom === "number") {
      this._zoom = target.zoom;
      if (!this._userPanned) this._fitZoomFloor = this._zoom;
    }
    this._animatePanTo(target.panX, target.panY, animate);
  }

  /**
   * Selected mission or task the crosshair and sheet snaps should frame.
   * Prefers the open working context over You or a path.
   * @returns {string|null}
   */
  _workFocusId() {
    const workOf = (id) => {
      if (!id) return null;
      const node = this._liveNodes.find((entry) => entry.id === id);
      return node && (node.type === "mission" || node.type === "task") ? node : null;
    };
    const focused = workOf(this._focusNodeId);
    if (focused) return focused.id;
    let mission = null;
    let task = null;
    for (const id of this._currentIds || []) {
      const node = workOf(id);
      if (node?.type === "task") task = node;
      else if (node?.type === "mission") mission = node;
    }
    if (task) return task.id;
    if (mission) return mission.id;
    const missionId = workOf(appStore.journey.focusMissionId)?.id || workOf(this._selectedId)?.id || null;
    if (missionId) return missionId;
    /* Before a mission exists, the chosen roadmap is the section the camera centers on. */
    const pathId = appStore.journey.roadmapPathId || this._selectedId || graphStore.selectedId;
    const path = pathId ? this._liveNodes.find((node) => node.id === pathId && node.type === "path") : null;
    return path?.id || null;
  }

  /**
   * You, its first branches, the open path, and the current missions/tasks.
   * The camera can center the selected work without clipping You off the left.
   * @returns {Set<string>|null}
   */
  _workNeighborhoodIds() {
    const chosenPathId = appStore.journey.roadmapPathId || this._selectedId || graphStore.selectedId;
    const ids = new Set(["start", "option-settings", "option-analytics", "option-notes", "option-roadmaps"]);
    for (const node of this._liveNodes) {
      if (node.type === "mission" || node.type === "task" || node.type === "more") ids.add(node.id);
      if (chosenPathId && node.id === chosenPathId) ids.add(node.id);
    }
    return ids.size ? ids : null;
  }

  /**
   * Mission id for a selected mission/task — the column the home camera should sit on.
   * @param {string|null|undefined} focusId
   * @returns {string|null}
   */
  _missionFocusId(focusId) {
    const node = focusId ? this._liveNodes.find((entry) => entry.id === focusId) : null;
    if (!node) return null;
    if (node.type === "mission") return node.id;
    if (node.type === "task" && node.parentId) return node.parentId;
    return node.id;
  }

  /**
   * Sheet is covering the map (top snap, or still above the 3/4 line).
   * @param {HTMLElement} frame
   * @param {HTMLElement} main
   * @param {number} [frameTop]
   */
  _frameCoversMap(frame, main, frameTop) {
    const snap = frame._dock?.activeSnap;
    if (snap === "mobile-expanded" || snap === "top") return true;
    const anchors = measureAnchors(main, frame);
    const top =
      Number.isFinite(frameTop)
        ? frameTop
        : Number.isFinite(frame._dock?.topPx)
          ? frame._dock.topPx
          : frame.getBoundingClientRect().top - main.getBoundingClientRect().top;
    if (window.matchMedia("(max-width: 900px)").matches) {
      const reading = anchors.readingTop ?? anchors.homeBase;
      return Number.isFinite(reading) && top < reading - 8;
    }
    return top < anchors.homeBase - 1;
  }

  /**
   * At home or lower, zoom and center the roadmap between the timeline and the prompt.
   * Tucked above home, the map holds where it was.
   * On mobile this only runs while the sheet rests low enough to show the map band.
   * @param {number} [frameTop] Frame top in main coordinates
   * @param {{ animate?: boolean }} [options]
   * @returns {boolean} Whether the camera was fitted
   */
  syncSpreadForFrame(frameTop, { animate = false } = {}) {
    if (this._cameraHeld) return true;
    if (this._userPanned) return false;
    if (!this._liveNodes.some((node) => node.type === "more" || node.type === "path" || node.type === "start")) {
      return false;
    }
    const frame = document.getElementById("dynamic-frame");
    const main = document.querySelector(".v2-main");
    if (!(frame instanceof HTMLElement) || !(main instanceof HTMLElement)) return false;
    if (this._frameCoversMap(frame, main, frameTop)) return false;
    if (window.matchMedia("(max-width: 900px)").matches) {
      if (isOpenHomePhase()) return false;
      if (
        frame._dock?._keyboardDocked ||
        document.body.classList.contains("is-mobile-composer-focus") ||
        document.body.classList.contains("is-mobile-keyboard-open")
      ) {
        return false;
      }
    }
    const selectedId = this._selectedId || graphStore.selectedId;
    const chosenPathId = appStore.journey.roadmapPathId || selectedId;
    const hasChosenPath = Boolean(
      chosenPathId && this._liveNodes.some((node) => node.type === "path" && node.id === chosenPathId)
    );
    const hasRoadmapColumns = this._liveNodes.some((node) => node.type === "task") || hasChosenPath;
    const workId = this._workFocusId();
    const mobile = window.matchMedia("(max-width: 900px)").matches;
    const snap = frame._dock?.activeSnap;
    const desktopBottom = !mobile && (snap === "mobile-focus" || snap === "bottom");
    const from = { zoom: this._zoom, panX: this._panX, panY: this._panY };
    this._userPanned = false;
    if (hasRoadmapColumns) {
      /* Default framing: You on the left, the roadmap running right, close on the chat section. */
      this._fitBand({
        centerNodeId: this._missionFocusId(workId) || workId,
        from,
        animate,
        neighborhood: true,
        liftY: 0
      });
      if (!animate && this._layoutGlide) this._easeCameraFrom(from, this._layoutGlide.durationMs);
      return true;
    }
    /* Landing rest keeps the homepage camera. Once the prompt rises for typing or chat, fit the demo map into the band above it. */
    const landingRest = isOpenHomePhase() && (snap === "bottom" || snap === "mobile-focus" || snap == null);
    if (!landingRest && this._fitVisibleConstellation()) {
      if (animate) this._easeCameraFrom(from, CAMERA_EASE_MS);
      else if (this._layoutGlide) this._easeCameraFrom(from, this._layoutGlide.durationMs);
      return true;
    }
    /* Ghost constellation above the chat: leave room so Mission/Next Step stays above its dot. */
    const allGhost = this._liveNodes.every((node) => String(node.id).startsWith("ghost-"));
    const options = allGhost
      ? mobile
        ? {
            minZoom: mapLayoutZoom(),
            maxZoom: 1.2,
            bandTop: (this.querySelector(".whatimado-map__stage")?.getBoundingClientRect().top ?? 0) + 8,
            reserve: { above: 34, below: 6, left: 44, right: 44 }
          }
        : {
            minZoom: mapLayoutZoom(),
            maxZoom: mapLayoutZoom(),
            fixedZoom: mapLayoutZoom(),
            /* Keep the middle of the fan from sinking when the prompt frame rises. */
            liftY: desktopBottom ? 0.02 : -0.04,
            reserve: { above: 48, below: 10, left: 56, right: 56 }
          }
      : {
          centerNodeId: roadmapFocusLinked ? null : selected?.id,
          minZoom: mapLayoutZoom(),
          fixedZoom: mapLayoutZoom(),
          liftY: desktopBottom ? 0.03 : 0
        };
    const fit = computeTimelineFrameFit(this, options);
    this._zoom = fit.zoom;
    this._animatePanTo(fit.panX, fit.panY, false);
    this._fitZoomFloor = this._zoom;
    let easeMs = 0;
    if (animate) easeMs = CAMERA_EASE_MS;
    else if (this._layoutGlide) easeMs = this._layoutGlide.durationMs;
    if (easeMs) this._easeCameraFrom(from, easeMs);
    /* Titles hold their spots through camera moves, so a new zoom needs a fresh title layout once settled. */
    if (allGhost && Math.abs(fit.zoom - (this._calloutZoom ?? from.zoom)) > 0.02) {
      window.clearTimeout(this._ghostTitleTimer);
      this._ghostTitleTimer = window.setTimeout(() => this._layoutCallouts(), easeMs + 40);
    }
    return true;
  }

  /**
   * Travel from an earlier framing to the one just applied, so the camera
   * follows nodes that are gliding into a new layout instead of jumping.
   * @param {{ zoom: number, panX: number, panY: number }} from
   * @param {number} durationMs
   */
  _easeCameraFrom(from, durationMs, ease = "out") {
    const to = { zoom: this._zoom, panX: this._panX, panY: this._panY };
    if (Math.abs(to.zoom - from.zoom) < 0.005 && Math.hypot(to.panX - from.panX, to.panY - from.panY) < 1) return;
    this._stopPanGlide();
    this._stopCameraEase();
    this.classList.add("is-camera-easing");
    const started = performance.now();
    const tick = (now) => {
      const t = Math.min(1, Math.max(0, (now - started) / durationMs));
      const eased =
        ease === "inout"
          ? t < 0.5
            ? 4 * t * t * t
            : 1 - (-2 * t + 2) ** 3 / 2
          : 1 - (1 - t) ** 3;
      this._zoom = from.zoom + (to.zoom - from.zoom) * eased;
      this._panX = from.panX + (to.panX - from.panX) * eased;
      this._panY = from.panY + (to.panY - from.panY) * eased;
      this._applyPanTransform();
      if (t < 1) {
        this._gravityRaf = requestAnimationFrame(tick);
      } else {
        this._gravityRaf = null;
        this.classList.remove("is-camera-easing");
      }
    };
    this._zoom = from.zoom;
    this._panX = from.panX;
    this._panY = from.panY;
    this._applyPanTransform();
    this._gravityRaf = requestAnimationFrame(tick);
  }

  /** Re-fit the roadmap to wherever the prompt currently sits. */
  syncSnapCamera({ force = false, animate = false } = {}) {
    if (force) this._userPanned = false;
    const frame = document.getElementById("dynamic-frame");
    const main = document.querySelector(".v2-main");
    if (!(frame instanceof HTMLElement) || !(main instanceof HTMLElement)) return false;
    const dockTop = frame._dock?.topPx;
    const top = Number.isFinite(dockTop) ? dockTop : frame.getBoundingClientRect().top - main.getBoundingClientRect().top;
    return this.syncSpreadForFrame(top, { animate });
  }

  /**
   * Fit the active roadmap branch (milestones, task columns, +) above the prompt frame.
   * @param {{ animate?: boolean }} [options]
   * @returns {boolean}
   */
  syncRoadmapBranchFit({ animate = false } = {}) {
    if (this._cameraHeld) return true;
    if (
      window.matchMedia("(max-width: 900px)").matches &&
      (document.body.classList.contains("is-mobile-keyboard-open") ||
        document.body.classList.contains("is-mobile-composer-focus") ||
        document.getElementById("dynamic-frame")?._dock?._keyboardDocked)
    ) {
      return true;
    }
    if (this._userPanned) return false;
    const chosenPathId = appStore.journey.roadmapPathId || this._selectedId || graphStore.selectedId;
    const hasChosenPath = Boolean(
      chosenPathId && this._liveNodes.some((node) => node.type === "path" && node.id === chosenPathId)
    );
    const hasRoadmapColumns = this._liveNodes.some((node) => node.type === "task") || hasChosenPath;
    if (!hasRoadmapColumns) return false;
    this._userPanned = false;
    this.syncDesktopViewBox();
    const from = { zoom: this._zoom, panX: this._panX, panY: this._panY };
    const workId = this._workFocusId();
    this._fitBand({
      animate,
      from,
      centerNodeId: this._missionFocusId(workId) || workId,
      neighborhood: true,
      liftY: 0
    });
    return true;
  }

  /**
   * Scale the map into the band under the menu and above the prompt.
   * Home snaps center the selected mission while keeping You and its first branches on the left.
   * Desktop bottom keeps the full constellation and lifts it a little.
   * @param {{ centerNodeId?: string|null, animate?: boolean, from?: { zoom: number, panX: number, panY: number }|null, neighborhood?: boolean, liftY?: number }} [options]
   */
  _fitBand({ centerNodeId = null, animate = false, from = null, neighborhood = false, liftY = 0 } = {}) {
    const start = from || { zoom: this._zoom, panX: this._panX, panY: this._panY };
    if (neighborhood && this._fitWorkPicture()) {
      if (animate) this._easeCameraFrom(start, CAMERA_EASE_MS);
      return;
    }
    const nearIds = neighborhood ? this._workNeighborhoodIds() : null;
    const mobile = window.matchMedia("(max-width: 900px)").matches;
    const layoutZoom = mapLayoutZoom();
    /* Desktop 3/4 may shrink for a short band, but stays ~25% larger than the old 0.32 floor.
       Phone home picks zoom so the mission sits right of center with You on the left edge. */
    const mayShrink = Boolean(neighborhood && !mobile);
    const mobileHome = Boolean(mobile && neighborhood);
    const desktopHomeZoom = Math.min(layoutZoom, 0.4);
    const stageW = this.querySelector(".whatimado-map__stage")?.clientWidth || this.clientWidth || 390;
    const options = {
      centerNodeId: neighborhood ? centerNodeId : null,
      includeNode: nearIds ? (node) => nearIds.has(node.id) : undefined,
      minZoom: mayShrink ? desktopHomeZoom : mobileHome ? 0.3 : layoutZoom,
      maxZoom: mobileHome ? 0.38 : layoutZoom,
      /* Phone home picks zoom from You-left + mission bias; desktop home may shrink to the 0.4 floor. */
      fixedZoom: mayShrink || mobileHome ? undefined : layoutZoom,
      keepLeft: Boolean(neighborhood),
      pinLeftFocus: mobileHome,
      /* Phone 3/4: equal pad above/below the selected roadmap in the menu→prompt band. */
      centerRoadmapBand: mobileHome,
      liftY,
      /* Phone: mission a little right of center while You's spokes sit on the left edge. */
      biasX: mobileHome ? stageW * 0.08 : 0,
      /* Room for mission/task titles above the dots and for You's left spokes. */
      reserve: neighborhood
        ? {
            above: mobile ? 22 : 34,
            below: mobile ? 22 : 16,
            /* Desktop 3/4 pins You's spokes to the band's left edge after fit. */
            left: mobile ? 8 : 14,
            right: 24
          }
        : undefined
    };
    const fit = computeTimelineFrameFit(this, options);
    this._zoom = fit.zoom;
    this._animatePanTo(fit.panX, fit.panY, false);
    this._fitZoomFloor = this._zoom;
    if (neighborhood) {
      /* Desktop home: pull left until You's first branches kiss the map-band edge. */
      this._keepYouClusterOnStage({ pinLeft: !mobile });
      /* Phone 3/4: sit 5px lower in the menu→prompt band. */
      if (mobileHome) this._nudgePanByScreen(0, 5);
      /* Desktop 3/4: keepYou may pin You to the short band top — ease the whole framing down a touch. */
      if (!mobile && liftY < 0) {
        const band = this._openBand();
        const drop = Math.round(Math.abs(liftY) * Math.max(80, (band?.bottom ?? 0) - (band?.top ?? 0)));
        if (drop >= 4) this._nudgePanByScreen(0, drop);
      }
    }
    if (animate) this._easeCameraFrom(start, CAMERA_EASE_MS);
  }

  /**
   * Every live roadmap node, so hanging tasks, unused paths, and option spokes stay in the band.
   * @returns {Set<string>|null}
   */
  _workPictureIds() {
    const ids = new Set(this._liveNodes.map((node) => node.id));
    return ids.size ? ids : null;
  }

  /**
   * The highlighted mission column the chat is currently on.
   * @returns {Set<string>}
   */
  _highlightSectionIds() {
    const ids = new Set();
    const followId = this._chatFollowId && this._liveNodes.some((node) => node.id === this._chatFollowId)
      ? this._chatFollowId
      : null;
    const focusId = followId || this._workFocusId();
    const missionId = this._missionFocusId(focusId) || focusId;
    if (missionId) ids.add(missionId);
    if (focusId) ids.add(focusId);
    this._liveNodes.forEach((node) => {
      if (node.type === "task" && missionId && node.parentId === missionId) ids.add(node.id);
    });
    if (!this._liveNodes.some((node) => node.type === "task" || node.type === "mission")) {
      const pathId = appStore.journey.roadmapPathId || this._selectedId || graphStore.selectedId;
      if (pathId) ids.add(pathId);
      this._liveNodes.forEach((node) => {
        if (node.type === "path" || node.type === "more" || node.type === "goal") ids.add(node.id);
      });
    }
    return ids;
  }

  /**
   * The mission and task the chat is on, used as the camera center.
   * @returns {Set<string>}
   */
  _highlightFocusIds() {
    const ids = new Set();
    const followId = this._chatFollowId && this._liveNodes.some((node) => node.id === this._chatFollowId)
      ? this._chatFollowId
      : null;
    const focusId = followId || this._workFocusId();
    const missionId = this._missionFocusId(focusId);
    if (missionId) ids.add(missionId);
    if (focusId) ids.add(focusId);
    return ids.size ? ids : this._highlightSectionIds();
  }

  /**
   * You plus the mission column the chat is currently on, so the camera can stay close.
   * @returns {Set<string>}
   */
  _roadmapCloseIds() {
    const ids = new Set(["start"]);
    const pathId = appStore.journey.roadmapPathId || this._selectedId || graphStore.selectedId;
    if (pathId) ids.add(pathId);
    this._highlightSectionIds().forEach((id) => ids.add(id));
    return ids;
  }

  /**
   * Demo constellation or possibility map: keep every live node in the band above the prompt.
   * @returns {boolean}
   */
  _fitVisibleConstellation() {
    const ids = new Set(this._liveNodes.map((node) => node.id));
    return ids.size ? this._fitIdsInOpenBand(ids, { allowShrink: true }) : false;
  }

  /**
   * Default roadmap camera: the highlighted chat section sits above the prompt
   * middle, large enough to read, and stays inside the menu-to-prompt band.
   * @returns {boolean}
   */
  _fitWorkPicture() {
    const ids = this._highlightSectionIds();
    const focusIds = this._highlightFocusIds();
    const allIds = this._workPictureIds();
    if (!ids.size || !focusIds.size || !allIds) return false;
    const stage = this.querySelector(".whatimado-map__stage")?.getBoundingClientRect();
    const frame = document.getElementById("dynamic-frame")?.getBoundingClientRect();
    const band = this._openBand();
    if (!stage || !frame || !band) return false;
    const mobile = window.matchMedia("(max-width: 900px)").matches;
    const pad = mobile ? 8 : 10;
    const top = Math.max(stage.top + 8, mobile ? band.top : 36);
    const bottom = Math.min(stage.bottom - 8, frame.top - 10);
    if (bottom - top < 60) return false;
    const preferZoom = mapLayoutZoom();
    const floor = mobile ? Math.max(ZOOM_OVERVIEW_MIN, 0.32) : 0.34;
    const targetX = chatFollowCenterX(stage);
    const targetY = (top + bottom) / 2;

    this._stopCameraEase();
    this._stopPanGlide();
    this._zoom = preferZoom;
    for (let pass = 0; pass < 8; pass++) {
      this._applyPanTransform();
      this._layoutCallouts();
      const focusDots = this._nodeDotScreenBox(focusIds);
      const picture = this._workPictureScreenBox(ids);
      const allBox = this._workPictureScreenBox(allIds);
      if (!focusDots || !picture || !allBox) return false;
      this._nudgePanByScreen(
        targetX - (focusDots.left + focusDots.right) / 2,
        targetY - (focusDots.top + focusDots.bottom) / 2
      );
      const placedAll = this._workPictureScreenBox(allIds) || allBox;
      const placed = this._workPictureScreenBox(ids) || picture;
      let dy = 0;
      if (placedAll.top < top + 2) dy = top + 2 - placedAll.top;
      else if (placedAll.bottom > bottom - 2) dy = bottom - 2 - placedAll.bottom;
      if (placed.top + dy < top + 2) dy = top + 2 - placed.top;
      if (placed.bottom + dy > bottom - 2) dy = bottom - 2 - placed.bottom;
      if (Math.abs(dy) >= 1) this._nudgePanByScreen(0, dy);
      const settled = this._workPictureScreenBox(ids) || placed;
      const focusNowDots = this._nodeDotScreenBox(focusIds);
      const focusMid = focusNowDots ? (focusNowDots.left + focusNowDots.right) / 2 : targetX;
      const leftNeed = focusMid - settled.left;
      const rightNeed = settled.right - focusMid;
      const canCenterHighlight =
        targetX - leftNeed >= stage.left + pad &&
        targetX + rightNeed <= stage.right - pad;
      const overflowX = canCenterHighlight
        ? 0
        : Math.max(24, leftNeed + rightNeed - (stage.width - pad * 2));
      const overflowY = settled.bottom - settled.top - (bottom - top - pad * 2);
      const fits =
        settled.top >= top + 2 &&
        settled.bottom <= bottom - 2 &&
        canCenterHighlight &&
        Math.max(overflowX, overflowY) < 2;
      if (fits || this._zoom <= floor + 0.001 || pass === 7) {
        const focusNow = this._nodeDotScreenBox(focusIds);
        if (focusNow) {
          this._nudgePanByScreen(targetX - (focusNow.left + focusNow.right) / 2, 0);
        }
        this._keepHighlightContextOnStage(ids, stage, pad);
        this._keepTopNodesOnStage(allIds, ids, stage, frame);
        this._centerLinkedRoadmapFocus();
        this._keepPictureAbovePrompt(allIds, frame);
        this._fitZoomFloor = this._zoom;
        this._layoutCallouts();
        return true;
      }
      const shrink = Math.max(overflowX, overflowY, 0) / Math.max(1, bottom - top);
      const nextZoom = this._zoom * Math.max(0.92, 1 - shrink * 0.55);
      this._zoom = Math.max(floor, Math.min(preferZoom, nextZoom));
    }
    this._centerLinkedRoadmapFocus();
    this._keepPictureAbovePrompt(allIds, frame);
    this._fitZoomFloor = this._zoom;
    this._layoutCallouts();
    return true;
  }

  /**
   * Before a mission exists, sit the chosen row where the mission camera will put it.
   */
  _centerLinkedRoadmapFocus() {
    if (this._liveNodes.some((node) => node.type === "mission" || node.type === "task")) return;
    if (!Number.isFinite(linkedRoadmapFocusX)) return;
    const stage = this.querySelector(".whatimado-map__stage")?.getBoundingClientRect();
    const chosen = this._liveNodes.find((node) => node.type === "path" && node.id === (this._selectedId || graphStore.selectedId));
    const you = this._liveNodes.find((node) => node.id === "start");
    const box = chosen ? this._nodeDotScreenBox(new Set([chosen.id])) : null;
    const youBox = you ? this._nodeDotScreenBox(new Set([you.id])) : null;
    if (!stage || !chosen || !you || !box || !youBox || chosen.x === you.x) return;
    const chosenMid = (box.left + box.right) / 2;
    const youMid = (youBox.left + youBox.right) / 2;
    const pxPerNorm = (chosenMid - youMid) / (chosen.x - you.x);
    const anchorX = chosenMid + (linkedRoadmapFocusX - chosen.x) * pxPerNorm;
    this._nudgePanByScreen(chatFollowCenterX(stage) - anchorX, 0);
  }

  /**
   * Lift the roadmap just enough that the lowest node stays above the prompt.
   * @param {Set<string>} ids
   * @param {DOMRect} frame
   */
  _keepPictureAbovePrompt(ids, frame) {
    const box = this._workPictureScreenBox(ids);
    if (!box || !frame) return;
    const limit = frame.top - 8;
    if (box.bottom <= limit) return;
    this._nudgePanByScreen(0, limit - box.bottom);
  }

  /**
   * Keep the highlighted section on stage.
   * @param {Set<string>} ids
   * @param {DOMRect} stage
   * @param {number} pad
   */
  _keepHighlightContextOnStage(ids, stage, pad) {
    const highlight = this._workPictureScreenBox(ids);
    if (!highlight) return;
    let dx = 0;
    if (highlight.left < stage.left + pad) dx = stage.left + pad - highlight.left;
    else if (highlight.right > stage.right - pad) dx = stage.right - pad - highlight.right;
    if (Math.abs(dx) >= 1) this._nudgePanByScreen(dx, 0);
  }

  /**
   * Nudge down just enough to keep the top nodes on stage, without covering the highlight.
   * @param {Set<string>} allIds
   * @param {Set<string>} highlightIds
   * @param {DOMRect} stage
   * @param {DOMRect} frame
   */
  _keepTopNodesOnStage(allIds, highlightIds, stage, frame) {
    const allDots = this._nodeDotScreenBox(allIds);
    const highlight = this._workPictureScreenBox(highlightIds);
    if (!allDots) return;
    const minTop = stage.top + 8;
    if (allDots.top >= minTop) return;
    const dy = minTop - allDots.top;
    if (highlight && highlight.bottom + dy > frame.top - 8) return;
    this._nudgePanByScreen(0, dy);
  }

  /**
   * Keep the painted roadmap inside the menu→prompt band, with You on the left when it still fits.
   * @param {{ ids: Set<string>, leftLimit: number, rightLimit: number, top: number, bottom: number, pinYou?: boolean }} spec
   */
  _clampRoadmapInBand({ ids, leftLimit, rightLimit, top, bottom, pinYou = true }) {
    const box = this._workPictureScreenBox(ids);
    const youBox = this._workPictureScreenBox(new Set(["start"]));
    if (!box) return;
    let dx = 0;
    let dy = 0;
    if (box.bottom > bottom - 2) dy = bottom - 2 - box.bottom;
    else if (box.top < top + 2) dy = top + 2 - box.top;
    if (pinYou && youBox && youBox.left > leftLimit + 2) dx = leftLimit - youBox.left;
    else if (box.left < leftLimit - 2) dx = leftLimit - box.left;
    if (box.right + dx > rightLimit + 2 && box.left + dx > leftLimit) {
      dx -= box.right + dx - rightLimit;
    }
    if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) this._nudgePanByScreen(dx, dy);
  }

  /**
   * Scale and center these nodes in the space above the prompt.
   * @param {Set<string>} ids
   * @param {{ allowShrink?: boolean }} [options]
   * @returns {boolean}
   */
  _fitIdsInOpenBand(ids, { allowShrink = true } = {}) {
    if (!ids?.size) return false;
    const stage = this.querySelector(".whatimado-map__stage")?.getBoundingClientRect();
    const band = this._openBand();
    if (!stage || !band) return false;
    const top = band.top;
    const bottom = band.bottom;
    if (bottom - top < 60) return false;
    const pad = 4;
    const midX = chatFollowCenterX(stage);
    const mobile = window.matchMedia("(max-width: 900px)").matches;
    /* Stay at the default roadmap zoom. Shrink only when that work still misses the band. */
    const preferFloor = mapLayoutZoom();
    const floor = !allowShrink ? preferFloor : mobile ? Math.max(ZOOM_OVERVIEW_MIN, 0.18) : 0.22;

    this._stopCameraEase();
    this._stopPanGlide();
    this._zoom = mapLayoutZoom();
    for (let pass = 0; pass < 8; pass++) {
      this._applyPanTransform();
      this._layoutCallouts();
      const box = this._workPictureScreenBox(ids);
      if (!box) return false;
      const overflowX = box.right - box.left - (stage.width - pad * 2);
      const overflowY = box.bottom - box.top - (bottom - top - pad * 2);
      this._nudgePanByScreen(
        midX - (box.left + box.right) / 2,
        (top + bottom) / 2 - (box.top + box.bottom) / 2
      );
      const placed = this._workPictureScreenBox(ids) || box;
      const outside =
        placed.top < top + 2 ||
        placed.bottom > bottom - 2 ||
        placed.left < stage.left + pad ||
        placed.right > stage.right - pad;
      const fitted = !outside && Math.max(overflowX, overflowY) < 2;
      if (fitted || this._zoom <= floor + 0.001 || pass === 7) {
        this._fitZoomFloor = this._zoom;
        this._layoutCallouts();
        return true;
      }
      const unit = this._liveLayer?.getScreenCTM();
      if (!unit) return false;
      const nodes = this._liveNodes.filter((node) => ids.has(node.id));
      const xs = nodes.map((node) => node.x);
      const ys = nodes.map((node) => node.y);
      const spanX = Math.max(0.04, Math.max(...xs) - Math.min(...xs)) * VIEW_W * Math.abs(unit.a);
      const spanY = Math.max(0.04, Math.max(...ys) - Math.min(...ys)) * VIEW_H * Math.abs(unit.d);
      const shrink = Math.max(overflowX / Math.max(1, spanX), overflowY / Math.max(1, spanY), 0);
      /* Ease down in small steps so the map stays as large as the band allows. */
      const nextZoom = this._zoom * Math.max(0.92, 1 - shrink * 0.55);
      this._zoom = Math.max(outside ? floor : preferFloor, nextZoom);
    }
    this._fitZoomFloor = this._zoom;
    return true;
  }

  /** Frame the newly generated mission and its destination, not the earlier path spokes.
   * Measure painted labels too: they scale with the camera from the default size. */
  _fitMobileDestination(missionId) {
    const mission = this._liveNodes.filter((node) => node.type === "mission").at(-1);
    const goal = this._liveNodes.find((node) => node.type === "goal");
    if (!mission || !goal || (missionId && missionId !== mission.id)) return false;
    const stage = this.querySelector(".whatimado-map__stage")?.getBoundingClientRect();
    const frame = document.getElementById("dynamic-frame")?.getBoundingClientRect();
    if (!stage || !frame) return false;
    const top = Math.max(stage.top, (this._workPictureTop() ?? 0) + 5);
    const bottom = Math.min(stage.bottom, frame.top) - 4;
    const height = bottom - top;
    if (height < 60) return false;
    const tasks = this._liveNodes.filter((node) => node.type === "task" && node.parentId === mission.id);
    const current = tasks.find((node) => node.id === appStore.journey.focusMissionId) || tasks[0];
    const last = tasks.length === 2 && height >= 88 ? tasks[1] : current;
    if (!last) return false;
    const ids = new Set([mission.id, goal.id, current.id, last.id]);

    this._stopCameraEase();
    this._stopPanGlide();
    this._zoom = mapLayoutZoom();
    for (let pass = 0; pass < 3; pass++) {
      this._applyPanTransform();
      this._layoutCallouts();
      const box = this._workPictureScreenBox(ids);
      if (!box) return false;
      const overflowX = box.right - box.left - (stage.width - 24);
      const overflowY = box.bottom - box.top - height;
      if (Math.max(overflowX, overflowY) < 1 || pass === 2) {
        this._nudgePanByScreen((stage.left + stage.right - box.left - box.right) / 2, (top + bottom - box.top - box.bottom) / 2);
        this._fitZoomFloor = this._zoom;
        return true;
      }
      // Remove the spill from the scalable distance between dots and titles.
      const unit = this._liveLayer.getScreenCTM();
      if (!unit) return false;
      const spanX = Math.abs(goal.x - mission.x) * VIEW_W * Math.abs(unit.a);
      const spanY = Math.abs(last.y - mission.y) * VIEW_H * Math.abs(unit.d);
      const shrink = Math.max(overflowX / Math.max(1, spanX), overflowY / Math.max(1, spanY));
      this._zoom *= Math.max(0.6, 1 - shrink);
    }
    return false;
  }

  /**
   * Phone: the short band may reach up under the header icons, which sit in a thin row.
   * @returns {number|null}
   */
  _workPictureTop() {
    if (!window.matchMedia("(max-width: 900px)").matches) return null;
    let bottom = -Infinity;
    document.querySelectorAll(".v2-mobile-header-controls button:not([hidden]), .v2-brand .v2-brand-word").forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) bottom = Math.max(bottom, rect.bottom);
    });
    return Number.isFinite(bottom) ? bottom - 4 : null;
  }

  /**
   * Screen box around the dots of these nodes, ignoring titles.
   * @param {Set<string>} ids
   */
  _nodeDotScreenBox(ids) {
    const layer = this._liveLayer;
    if (!layer) return null;
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (const id of ids) {
      const body = layer.querySelector(
        `.whatimado-map__node[data-node-id="${CSS.escape(id)}"] .whatimado-map__node-body`
      );
      const rect = body?.getBoundingClientRect();
      if (!rect || rect.width <= 0) continue;
      box.left = Math.min(box.left, rect.left);
      box.right = Math.max(box.right, rect.right);
      box.top = Math.min(box.top, rect.top);
      box.bottom = Math.max(box.bottom, rect.bottom);
    }
    return Number.isFinite(box.left) ? box : null;
  }

  /**
   * Screen box around the dots and visible titles of these nodes.
   * @param {Set<string>} ids
   */
  _workPictureScreenBox(ids) {
    const layer = this._liveLayer;
    if (!layer) return null;
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (const id of ids) {
      const group = layer.querySelector(`.whatimado-map__node[data-node-id="${CSS.escape(id)}"]`);
      if (!group) continue;
      const parts = [group.querySelector(".whatimado-map__node-body")];
      if (!group.classList.contains("is-label-crowded")) {
        parts.push(...group.querySelectorAll(".whatimado-map__label, .whatimado-map__kicker, .whatimado-map__goal-star, .whatimado-map__goal-title, .whatimado-map__goal-income"));
      }
      for (const el of parts) {
        const rect = el?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || getComputedStyle(el).visibility === "hidden") continue;
        box.left = Math.min(box.left, rect.left);
        box.right = Math.max(box.right, rect.right);
        box.top = Math.min(box.top, rect.top);
        box.bottom = Math.max(box.bottom, rect.bottom);
      }
    }
    return Number.isFinite(box.left) ? box : null;
  }

  /**
   * Shift the live pan by a screen-pixel delta (positive dy moves content down).
   * @param {number} dx
   * @param {number} dy
   */
  _nudgePanByScreen(dx, dy) {
    const layer = this._liveLayer;
    const svg = this._svg;
    if (!layer || !svg || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) return;
    const inv = invertCtm(layer.getScreenCTM());
    if (!inv) return;
    const origin = svg.createSVGPoint();
    const shifted = svg.createSVGPoint();
    shifted.x = dx;
    shifted.y = dy;
    const local = shifted.matrixTransform(inv);
    const zero = origin.matrixTransform(inv);
    const zoom = this._zoom || 1;
    const panDx = (local.x - zero.x) * zoom;
    const panDy = (local.y - zero.y) * zoom;
    if (!Number.isFinite(panDx) || !Number.isFinite(panDy)) return;
    this._panX += panDx;
    this._panY += panDy;
    this._applyPanTransform();
  }

  /**
   * After a home fit, nudge only if You or its first branches are clipped.
   * With pinLeft, also pull the leftmost spokes flush to the map-band left edge.
   * Do not re-center that cluster — the mission column owns the framing.
   * @param {{ pinLeft?: boolean }} [options]
   */
  _keepYouClusterOnStage({ pinLeft = false } = {}) {
    const band = this._openBand();
    const layer = this._liveLayer;
    const svg = this._svg;
    const stage = this.querySelector(".whatimado-map__stage")?.getBoundingClientRect();
    if (!band || !layer || !svg || !stage) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const id of ["start", "option-settings", "option-analytics", "option-notes", "option-roadmaps"]) {
      const group = layer.querySelector(`.whatimado-map__node[data-node-id="${CSS.escape(id)}"]`);
      const body = group?.querySelector(".whatimado-map__node-body");
      if (!(body instanceof SVGCircleElement)) continue;
      const rect = body.getBoundingClientRect();
      if (rect.width <= 0) continue;
      /* Dots only — titles ride with the pan and must not pull the camera. */
      minX = Math.min(minX, rect.left);
      minY = Math.min(minY, rect.top);
      maxY = Math.max(maxY, rect.bottom);
    }
    if (!Number.isFinite(minX)) return;
    /* Prefer keeping You's cluster on stage over the stricter band pad.
       On desktop, stay clear of the frosted left rail instead of the bleed edge. */
    const main = document.querySelector(".v2-main")?.getBoundingClientRect();
    const desktop = !window.matchMedia("(max-width: 900px)").matches;
    const topLimit = Math.max(stage.top + 6, band.top - 10);
    const bottomLimit = Math.min(stage.bottom - 6, band.bottom + 10);
    const leftLimit = desktop && main
      ? Math.max(main.left + 14, band.left)
      : Math.max(stage.left + 8, band.left - 4);
    let dx = 0;
    let dy = 0;
    if (minX < leftLimit) dx = leftLimit - minX;
    else if (pinLeft && minX > leftLimit + 2) dx = leftLimit - minX;
    if (minY < topLimit) dy = topLimit - minY;
    else if (maxY > bottomLimit) dy = bottomLimit - maxY;
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
    this._nudgePanByScreen(dx, dy);
  }

  /**
   * Crosshair: the same default camera as the current 3/4 or bottom snap.
   * @param {{ animate?: boolean }} [options]
   */
  resetToYou({ animate = true } = {}) {
    const workId = this._workFocusId();
    const preferred =
      workId ||
      (this._selectedId && this._liveNodes.some((node) => node.id === this._selectedId) && this._selectedId) ||
      (this._focusNodeId && this._liveNodes.some((node) => node.id === this._focusNodeId) && this._focusNodeId) ||
      (this._liveNodes.some((node) => node.id === "start") ? "start" : "");
    if (!preferred) return;
    this.releaseUserCamera();
    this._focalLocked = true;
    this._focalNodeId = preferred;
    this._focusNodeId = preferred;
    this._youBtn?.classList.add("is-active");
    this._youBtn?.setAttribute("aria-pressed", "true");
    this.syncDesktopViewBox();
    if (!this.syncSnapCamera({ force: true, animate })) {
      const from = { zoom: this._zoom, panX: this._panX, panY: this._panY };
      this._fitBand({
        centerNodeId: this._missionFocusId(preferred) || preferred,
        from,
        animate,
        neighborhood: true,
        liftY: 0
      });
    }
  }

  /** @param {TouchList} touches */
  _touchDistance(touches) {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
  }

  /** @param {TouchList} touches */
  _touchCenter(touches) {
    return {
      x: (touches[0].clientX + touches[1].clientX) / 2,
      y: (touches[0].clientY + touches[1].clientY) / 2
    };
  }

  /**
   * Keep the viewBox point under the cursor/pinch while zoom changes.
   * @param {number} focalX
   * @param {number} focalY
   * @param {number} fromZoom
   * @param {number} fromPanX
   * @param {number} fromPanY
   * @param {number} nextZoom
   */
  _applyZoomKeepingPoint(focalX, focalY, fromZoom, fromPanX, fromPanY, nextZoom) {
    const zoom = Math.max(this._pinchZoomFloor(), Math.min(ZOOM_MAX, nextZoom));
    if (!(fromZoom > 0) || zoom === fromZoom) return false;
    const ratio = zoom / fromZoom;
    this._zoom = zoom;
    this._panX = ratio * fromPanX + (1 - ratio) * (focalX - SCALE_CENTER_X);
    this._panY = ratio * fromPanY + (1 - ratio) * (focalY - SCALE_CENTER_Y);
    this._focalLocked = true;
    this._focalNodeId = null;
    this._userPanned = true;
    this._youBtn?.classList.remove("is-active");
    this._youBtn?.setAttribute("aria-pressed", "false");
    this._applyPanTransform();
    return true;
  }

  /**
   * The constellation band: the map stage, cut off where the prompt frame begins.
   * @param {number} clientX
   * @param {number} clientY
   */
  _mapBandContains(clientX, clientY) {
    const pinned = this.dataset.readingPinned === "1" || this.dataset.focusPinned === "1";
    const stage = this.querySelector(".whatimado-map__stage");
    const rect = pinned ? this.getBoundingClientRect() : stage?.getBoundingClientRect();
    if (!rect || rect.width < 40 || rect.height < 40) return false;
    const frame = document.getElementById("dynamic-frame");
    let bottom = rect.bottom;
    if (frame instanceof HTMLElement) {
      const frameTop = frame.getBoundingClientRect().top;
      if (frameTop > rect.top + 24) bottom = Math.min(bottom, frameTop);
    }
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY < bottom;
  }

  /**
   * True only when the pointer is on the node map itself, not the prompt, sidebar, or page chrome.
   * @param {number} clientX
   * @param {number} clientY
   */
  _pointerInMap(clientX, clientY) {
    if (this.getAttribute("mode") === "hidden") return false;
    if (!this._mapBandContains(clientX, clientY)) return false;
    const hit = document.elementFromPoint(clientX, clientY);
    if (!(hit instanceof Element)) return false;
    if (hit.closest("whatimado-frame, .v2-frame-kicker, .v2-sidebar, .v2-rail, header, .v2-header, .v2-topbar")) {
      return false;
    }
    if (hit.closest(".whatimado-map__you-btn, .whatimado-map__link-btn, .whatimado-map__help-btn, .whatimado-map__new-roadmap, .v2-map-timeline")) {
      return false;
    }
    return Boolean(hit.closest("whatimado-map"));
  }

  /**
   * Mouse wheel zooms the map. A trackpad pinch arrives as a wheel event with ctrlKey.
   * Both are ignored outside the node-map band so the rest of the page stays still.
   * @param {WheelEvent} event
   */
  _handleWheel(event) {
    if (this.getAttribute("mode") === "hidden") return;
    if (document.body.classList.contains("is-frame-dragging")) return;

    const inMap = this._pointerInMap(event.clientX, event.clientY);
    if (!inMap) {
      // A trackpad pinch outside the map would scale the whole page. Swallow only that.
      if (event.ctrlKey) event.preventDefault();
      return;
    }

    event.preventDefault();
    this._stopPanGlide();
    this.pauseChatFollow(1400);

    let delta = event.deltaY;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= 400;
    if (!Number.isFinite(delta) || delta === 0) return;

    // Pinch deltas are steeper than a mouse notch, so they use a lighter gain.
    const speed = event.ctrlKey ? 0.01 : 0.0024;
    const factor = Math.min(1.35, Math.max(0.74, Math.exp(-delta * speed)));
    const focal = this._clientToSvg(event.clientX, event.clientY);
    this._applyZoomKeepingPoint(focal.x, focal.y, this._zoom, this._panX, this._panY, this._zoom * factor);
  }

  /** @param {TouchEvent} event */
  _handlePinchTouchStart(event) {
    if (event.touches.length !== 2) return;
    if (this.getAttribute("mode") === "hidden") return;
    const touches = Array.from(event.touches);
    if (!touches.every((touch) => this._mapBandContains(touch.clientX, touch.clientY))) return;
    const target = event.target;
    if (target instanceof Element && target.closest("whatimado-frame, .whatimado-map__you-btn, .whatimado-map__link-btn, .whatimado-map__help-btn, .whatimado-map__new-roadmap, .v2-map-timeline")) {
      return;
    }

    event.preventDefault();
    this.pauseChatFollow(0);
    this._stopPanGlide();
    if (this._panPointer) {
      this.cancelPanFromFrameDrag();
    }
    this._cancelNodeDrag();

    const center = this._touchCenter(event.touches);
    const focal = this._clientToSvg(center.x, center.y);

    this._pinch = {
      startDist: this._touchDistance(event.touches),
      startZoom: this._zoom,
      startPanX: this._panX,
      startPanY: this._panY,
      focalX: focal.x,
      focalY: focal.y,
      startCenterX: center.x,
      startCenterY: center.y
    };
    this.classList.add("is-pinch-zooming");
  }

  /** @param {TouchEvent} event */
  _handlePinchTouchMove(event) {
    if (!this._pinch || event.touches.length < 2) return;
    event.preventDefault();
    const dist = this._touchDistance(event.touches);
    if (this._pinch.startDist <= 0) return;

    const nextZoom = Math.max(
      this._pinchZoomFloor(),
      Math.min(ZOOM_MAX, this._pinch.startZoom * (dist / this._pinch.startDist))
    );
    const center = this._touchCenter(event.touches);
    const { x: scaleX, y: scaleY } = svgScaleXY(this._svg);
    const panDx = (center.x - this._pinch.startCenterX) * scaleX;
    const panDy = (center.y - this._pinch.startCenterY) * scaleY;
    const fromZoom = this._pinch.startZoom > 0 ? this._pinch.startZoom : 1;
    const ratio = nextZoom / fromZoom;
    this._zoom = nextZoom;
    this._panX = ratio * this._pinch.startPanX + (1 - ratio) * (this._pinch.focalX - SCALE_CENTER_X) + panDx;
    this._panY = ratio * this._pinch.startPanY + (1 - ratio) * (this._pinch.focalY - SCALE_CENTER_Y) + panDy;
    this._focalLocked = true;
    this._focalNodeId = null;
    this._userPanned = true;
    this._youBtn?.classList.remove("is-active");
    this._youBtn?.setAttribute("aria-pressed", "false");
    this._applyPanTransform();
  }

  /** @param {TouchEvent} event */
  _handlePinchTouchEnd(event) {
    if (event.touches.length >= 2) return;

    if (this._pinch) {
      this._focalLocked = true;
      this._focalNodeId = null;
      this.pauseChatFollow(1400);
    }
    this._pinch = null;
    this.classList.remove("is-pinch-zooming");
    this._layoutCalloutsAfterUserMove();
  }

  /** Apply camera transform: built-in graph shift + user pan offset + pinch zoom */
  _applyPanTransform() {
    if (!this._panLayer) return;
    this._writePanTransform(this._zoom);
    /* Title size is fitted per zoom, so a new zoom refits once the camera settles. */
    if (this._calloutZoom !== this._zoom && !this._layingOut) this._retryCalloutsWhenStill();
    /*
     * Titles live in each node's SVG space and ride with the dots.
     * Never reflow callouts from a camera write — collision layout mid-pan
     * is what made titles drift at staggered times.
     */
  }

  /** @param {number} z */
  _writePanTransform(z) {
    if (!this._panLayer) return;
    const shiftY = readGraphShiftY();
    this._panLayer.setAttribute(
      "transform",
      `translate(${this._panX}, ${shiftY + this._panY}) translate(${SCALE_CENTER_X}, ${SCALE_CENTER_Y}) scale(${z}) translate(${-SCALE_CENTER_X}, ${-SCALE_CENTER_Y})`
    );
    this._holdLabelScreenSize(z);
  }

  /**
   * Titles live in map space, so a camera zoom scales them with the nodes.
   * Clear any leftover counter-scale from the previous screen-size hold.
   * @param {number} _z
   */
  _holdLabelScreenSize(_z) {
    if (!this._liveLayer) return;
    this._liveLayer
      .querySelectorAll(".whatimado-map__label, .whatimado-map__kicker, .whatimado-map__goal-title, .whatimado-map__goal-income")
      .forEach((el) => {
        el.removeAttribute("transform");
      });
  }

  _detachGlobalPanListeners() {
    document.removeEventListener("pointermove", this._onGlobalPanMove);
    document.removeEventListener("pointerup", this._onGlobalPanUp);
    document.removeEventListener("pointercancel", this._onGlobalPanUp);
    document.removeEventListener("touchmove", this._onPanTouchMove);
    document.body.classList.remove("is-map-panning");
    this._globalPanActive = false;
  }

  _releasePanCapture() {
    const el = this._panCaptureEl;
    const pointer = this._panPointer;
    this._panCaptureEl = null;
    if (!el || !pointer) return;
    try {
      if (el.hasPointerCapture?.(pointer.pointerId)) {
        el.releasePointerCapture(pointer.pointerId);
      }
    } catch {
      /* already released */
    }
  }

  _cancelPanMoveFrame() {
    if (this._panMoveRaf !== null) {
      cancelAnimationFrame(this._panMoveRaf);
      this._panMoveRaf = null;
    }
  }

  /** @param {PointerEvent} event */
  _finishPanPointer(event) {
    if (!this._panPointer || event.pointerId !== this._panPointer.pointerId) return;

    this._flushPanMove();
    this._cancelPanMoveFrame();

    const startPanX = this._panPointer.startPanX;
    const startPanY = this._panPointer.startPanY;
    const scaleX = this._panPointer.scaleX;
    const scaleY = this._panPointer.scaleY;

    this._releasePanCapture();
    if (this._globalPanActive) {
      this._detachGlobalPanListeners();
    }

    const { vx, vy } = this._computePanReleaseVelocity(this._panSamples, scaleX, scaleY);
    this._panSamples = [];
    this._panPointer = null;
    this.classList.remove("is-panning");

    if (Math.hypot(this._panX - startPanX, this._panY - startPanY) > 6) {
      this._focalLocked = true;
      this._focalNodeId = null;
      this._userPanned = true;
    }

    this.pauseChatFollow(1400);

    if (!this._driftReducedMotion && Math.hypot(vx, vy) >= GLIDE_MIN_SPEED) {
      this._panVelX = vx;
      this._panVelY = vy;
      this._startPanGlide();
    } else {
      this._layoutCalloutsAfterUserMove();
    }
  }

  /**
   * Global pan entry — any visible map background outside the prompt frame.
   * @param {PointerEvent} event
   */
  handleGlobalPanPointerDown(event) {
    if (event.button !== 0) return;
    if (this._pinch) return;
    if (this.getAttribute("mode") === "hidden") return;
    if (document.body.classList.contains("is-frame-dragging")) return;
    /* On phones one finger is for nodes; moving the map takes two fingers. */
    if (event.pointerType === "touch" && window.matchMedia("(max-width: 900px)").matches) return;

    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("whatimado-frame")) return;
    if (target.closest(".whatimado-map__node")) return;
    if (target.closest(".whatimado-map__you-btn, .whatimado-map__link-btn, .whatimado-map__help-btn, .whatimado-map__new-roadmap, .v2-map-timeline")) return;

    this._beginPanPointer(event);
  }

  /** @param {PointerEvent} event */
  _beginPanPointer(event) {
    event.preventDefault();
    this.pauseChatFollow(0);
    this._youBtn?.classList.remove("is-active");
    this._youBtn?.setAttribute("aria-pressed", "false");
    this._stopPanGlide();
    this._cancelPanMoveFrame();

    const { x: scaleX, y: scaleY } = svgScaleXY(this._svg);
    const captureEl = event.target instanceof Element ? event.target : this._panSurface;

    this._globalPanActive = true;
    document.body.classList.add("is-map-panning");
    document.addEventListener("pointermove", this._onGlobalPanMove);
    document.addEventListener("pointerup", this._onGlobalPanUp);
    document.addEventListener("pointercancel", this._onGlobalPanUp);
    document.addEventListener("touchmove", this._onPanTouchMove, { passive: false });

    this._panSamples = [{ x: event.clientX, y: event.clientY, t: performance.now() }];
    this._panPendingClientX = event.clientX;
    this._panPendingClientY = event.clientY;
    this._panPointer = {
      pointerId: event.pointerId,
      startPanX: this._panX,
      startPanY: this._panY,
      startClientX: event.clientX,
      startClientY: event.clientY,
      scaleX,
      scaleY
    };
    this._panCaptureEl = captureEl;
    try {
      captureEl?.setPointerCapture?.(event.pointerId);
    } catch {
      this._panCaptureEl = null;
    }
    this.classList.add("is-panning");
  }

  _build() {
    if (this._built) return;
    this._built = true;
    this.innerHTML = MAP_TEMPLATE;
    this._panSurface = this.querySelector(".whatimado-map__pan-surface");
    this._svg = this.querySelector(".whatimado-map__svg");
    this._panLayer = this.querySelector(".whatimado-map__pan");
    this._ghostLayer = this.querySelector(".whatimado-map__layer--ghost");
    this._liveLayer = this.querySelector(".whatimado-map__layer--live");
    this._youBtn = this.querySelector(".whatimado-map__you-btn");
    this._roadmapSticky = this.querySelector(".whatimado-map__roadmap-sticky");
    if (this._svg) {
      this._svg.setAttribute("viewBox", `0 0 ${VIEW_W} ${VIEW_H}`);
    }
    const focusSelected = (event) => {
      if (typeof event.button === "number" && event.button > 0) return;
      event.preventDefault();
      event.stopPropagation();
      const now = performance.now();
      if (now - (this._crosshairAt || 0) < 350) return;
      this._crosshairAt = now;
      this.resetToYou();
    };
    this._youBtn?.addEventListener("pointerdown", focusSelected);
    this._youBtn?.addEventListener("click", focusSelected);
    this._linkBtn = this.querySelector(".whatimado-map__link-btn");
    this._syncLinkButton();
    this._linkBtn?.addEventListener("click", () => this._toggleFocusLink());
    this._helpBtn = this.querySelector(".whatimado-map__help-btn");
    this._helpBtn?.addEventListener("click", () => this._openMapHelp());
    this._syncMobileHeaderMapTools();
    this.querySelector(".whatimado-map__new-roadmap")?.addEventListener("click", () => {
      this.dispatchEvent(new CustomEvent("map-new-roadmap", { bubbles: true }));
    });
    this._applyPanTransform();
    this.addEventListener("touchstart", this._onPinchTouchStart, { passive: false });
    this.addEventListener("touchmove", this._onPinchTouchMove, { passive: false });
    this.addEventListener("touchend", this._onPinchTouchEnd, { passive: false });
    this.addEventListener("touchcancel", this._onPinchTouchEnd, { passive: false });
    this.addEventListener("pointermove", this._onPointerMove);
    this.addEventListener("pointerleave", this._onPointerLeave);
    this.addEventListener("pointerup", this._onPointerUp);
    this.addEventListener("pointercancel", this._onPointerUp);
  }

  /**
   * Drive path-node hover from screen geometry so pan-surface / frame stacking
   * cannot swallow :hover / pointerenter.
   * @param {PointerEvent|MouseEvent} event
   */
  _handleHoverPointerMove(event) {
    if ("pointerType" in event && event.pointerType === "touch") return;
    if (document.body.classList.contains("is-frame-dragging") || this._panPointer || this._pinch) {
      if (this._hoverNodeId) this.setNodeHover(null);
      return;
    }
    this._lastHoverClient.x = event.clientX;
    this._lastHoverClient.y = event.clientY;
    if (this._hoverRaf !== null) return;
    this._hoverRaf = requestAnimationFrame(() => {
      this._hoverRaf = null;
      this._syncNodeHover(this._lastHoverClient.x, this._lastHoverClient.y);
    });
  }

  /**
   * @param {number} clientX
   * @param {number} clientY
   */
  _syncNodeHover(clientX, clientY) {
    /** Pulling a node apart keeps it lit — the glow rides the drag and the spring back */
    if (this._pointer) {
      this.setNodeHover(this._pointer.nodeId);
      return;
    }
    if (this._panPointer || this._pinch) {
      if (this._hoverNodeId) this.setNodeHover(null);
      return;
    }
    if (this.getAttribute("mode") === "hidden") {
      if (this._hoverNodeId) this.setNodeHover(null);
      return;
    }

    const id = this._hitTestHoverNodeId(clientX, clientY);
    this.setNodeHover(id);
  }

  /**
   * @param {number} clientX
   * @param {number} clientY
   * @returns {string|null}
   */
  _hitTestHoverNodeId(clientX, clientY) {
    const top = document.elementFromPoint(clientX, clientY);
    if (top instanceof Element) {
      if (
        top.closest(".v2-rail") ||
        top.closest(".v2-mobile-menu-btn") ||
        top.closest(".v2-mobile-menu-backdrop") ||
        top.closest(".whatimado-map__you-btn") ||
        top.closest(".whatimado-map__link-btn") ||
        top.closest("input, textarea, button, a, select, label")
      ) {
        return null;
      }
    }

    /** @type {string|null} */
    let bestId = null;
    let bestDist = Infinity;

    for (const [id, drift] of this._driftNodes) {
      const graphNode = this._liveNodes.find((entry) => entry.id === id);
      if (!graphNode || graphNode.type === "start" || graphNode.type === "goal") continue;

      const hit =
        drift.groupEl.querySelector(".whatimado-map__node-hit") ??
        drift.circleEl;
      if (!hit) continue;

      const rect = hit.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const cx = (rect.left + rect.right) / 2;
      const cy = (rect.top + rect.bottom) / 2;
      const radius = Math.max(rect.width, rect.height) / 2 + 8;
      const dist = Math.hypot(clientX - cx, clientY - cy);
      if (dist > radius) continue;

      if (dist < bestDist) {
        bestDist = dist;
        bestId = id;
      }
    }

    return bestId;
  }

  /**
   * @param {number} clientX
   * @param {number} clientY
   */
  _clientToSvg(clientX, clientY) {
    return clientToSvg(this, clientX, clientY);
  }

  /**
   * Pointer position in live-layer units, so a dragged node tracks the cursor at any camera zoom.
   * @param {number} clientX
   * @param {number} clientY
   */
  _clientToLayer(clientX, clientY) {
    const ctm = this._liveLayer?.getScreenCTM();
    if (!ctm || !this._svg) return this._clientToSvg(clientX, clientY);
    const pt = this._svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const local = pt.matrixTransform(ctm.inverse());
    return { x: local.x, y: local.y };
  }

  _applyMode() {
    const mode = this.getAttribute("mode") || "hidden";
    this.dataset.mode = mode;
    const hidden = mode === "hidden";
    this.setAttribute("aria-hidden", hidden ? "true" : "false");
  }

  _stopDriftLoop() {
    if (this._driftFrame !== null) {
      cancelAnimationFrame(this._driftFrame);
      this._driftFrame = null;
    }
  }

  _refreshDrift() {
    this._driftNodes.clear();
    this._driftEdges = [];

    this.querySelectorAll(".whatimado-map__node--live").forEach((groupEl, index) => {
      const id = groupEl.getAttribute("data-node-id");
      const circle = groupEl.querySelector(".whatimado-map__node-body");
      const aura = groupEl.querySelector(".whatimado-map__node-aura");
      const hit = groupEl.querySelector(".whatimado-map__node-hit");
      const text = groupEl.querySelector("text");
      if (!id || !circle) return;

      const baseX = parseFloat(circle.getAttribute("cx") || "0");
      const baseY = parseFloat(circle.getAttribute("cy") || "0");
      const radius = parseFloat(circle.getAttribute("r") || "6");
      const delay = parseFloat(groupEl.getAttribute("data-drift-delay") ?? String((index * 0.85) % 5));
      const duration = parseFloat(groupEl.getAttribute("data-drift-duration") ?? "11");

      this._driftNodes.set(id, {
        baseX,
        baseY,
        radius,
        originX: baseX,
        originY: baseY,
        delay,
        duration,
        dragX: 0,
        dragY: 0,
        glideVx: 0,
        glideVy: 0,
        homeVx: 0,
        homeVy: 0,
        driftAnchorX: 0,
        driftAnchorY: 0,
        isTask: groupEl.classList.contains("is-task") || groupEl.classList.contains("is-alternate"),
        /* The roadmap runs past the 800-unit box. The camera frames it; pulling those dots back collapses the gaps. */
        isBranch:
          groupEl.classList.contains("is-mission") ||
          groupEl.classList.contains("is-task") ||
          groupEl.classList.contains("is-roadmap") ||
          groupEl.classList.contains("is-more") ||
          groupEl.classList.contains("is-goal") ||
          groupEl.classList.contains("is-alternate"),
        groupEl: /** @type {SVGGElement} */ (groupEl),
        circleEl: /** @type {SVGCircleElement} */ (circle),
        auraEl: aura ? /** @type {SVGCircleElement} */ (aura) : null,
        hitEl: hit ? /** @type {SVGCircleElement} */ (hit) : null,
        textEl: text ? /** @type {SVGTextElement} */ (text) : null
      });
    });

    this.querySelectorAll(".whatimado-map__edge").forEach((lineEl) => {
      const fromId = lineEl.getAttribute("data-from");
      const toId = lineEl.getAttribute("data-to");
      if (!fromId || !toId) return;
      this._driftEdges.push({
        lineEl: /** @type {SVGLineElement} */ (lineEl),
        fromId,
        toId
      });
    });

    this._driftStartMs = performance.now();
    this._stopDriftLoop();
    if (this._driftNodes.size > 0) {
      this._driftFrame = requestAnimationFrame((t) => this._tickDrift(t));
    }
  }

  /** A phone roadmap: titles laid out at the default scale, trail-width lines, thumb-sized targets. */
  _mapHoldsStill() {
    return this.classList.contains("is-roadmap-open") && window.matchMedia("(max-width: 900px)").matches;
  }

  /** Bake ambient drift into base coords; record anchor so transform stays continuous */
  _commitDriftToBase(nodeId) {
    const node = this._driftNodes.get(nodeId);
    if (!node || this._driftReducedMotion) return;

    const elapsed = performance.now() - this._driftStartMs;
    const drift = driftOffset(elapsed, node.delay, node.duration);

    node.driftAnchorX = drift.x;
    node.driftAnchorY = drift.y;
    node.baseX += drift.x;
    node.baseY += drift.y;
    this._syncNodePosition(node);

    const graphNode = this._liveNodes.find((n) => n.id === nodeId);
    if (graphNode) {
      graphNode.x = node.baseX / VIEW_W;
      graphNode.y = node.baseY / VIEW_H;
    }
  }

  /**
   * @param {number} elapsed
   * @param {typeof this._driftNodes extends Map<string, infer N> ? N : never} node
   */
  _driftTransform(elapsed, node) {
    if (this._driftReducedMotion) return { x: 0, y: 0 };
    const drift = driftOffset(elapsed, node.delay, node.duration);
    return {
      x: drift.x - node.driftAnchorX,
      y: drift.y - node.driftAnchorY
    };
  }

  /** @param {string} nodeId */
  _syncGraphNode(nodeId) {
    const node = this._driftNodes.get(nodeId);
    const graphNode = this._liveNodes.find((n) => n.id === nodeId);
    if (!node || !graphNode) return;
    graphNode.x = node.baseX / VIEW_W;
    graphNode.y = node.baseY / VIEW_H;
  }

  /**
   * Ease an out-of-frame node back into the visible map band.
   * @param {typeof this._driftNodes extends Map<string, infer N> ? N : never} node
   * @param {number} ox
   * @param {number} oy
   * @returns {boolean}
   */
  _applyBoundsRecovery(node, ox, oy) {
    const { minX, maxX, minY, maxY } = getMapBounds();
    const cx = node.baseX + ox;
    const cy = node.baseY + oy;
    let nx = node.baseX;
    let ny = node.baseY;
    let adjusted = false;

    if (!node.isBranch && cx < minX) {
      nx += (minX - cx) * BOUND_PULL;
      if (node.glideVx < 0) node.glideVx *= BOUND_GLIDE_DAMP;
      adjusted = true;
    } else if (!node.isBranch && cx > maxX) {
      nx += (maxX - cx) * BOUND_PULL;
      if (node.glideVx > 0) node.glideVx *= BOUND_GLIDE_DAMP;
      adjusted = true;
    }

    /* Task stacks, alternate roadmaps, and the Settings / Analytics spokes can run deeper than the 240-unit band. The camera fit frames them. */
    const spokeId = node.groupEl?.getAttribute("data-node-id") || "";
    const boundY = !node.isTask && spokeId !== "option-settings" && spokeId !== "option-analytics";
    if (boundY && cy < minY) {
      ny += (minY - cy) * BOUND_PULL;
      if (node.glideVy < 0) node.glideVy *= BOUND_GLIDE_DAMP;
      adjusted = true;
    } else if (boundY && cy > maxY) {
      ny += (maxY - cy) * BOUND_PULL;
      if (node.glideVy > 0) node.glideVy *= BOUND_GLIDE_DAMP;
      adjusted = true;
    }

    if (!adjusted) return false;

    node.baseX = nx;
    node.baseY = ny;
    this._syncNodePosition(node);
    return true;
  }

  /**
   * Spring a node back toward its layout home when pulled too far.
   * @param {typeof this._driftNodes extends Map<string, infer N> ? N : never} node
   * @returns {boolean}
   */
  _applyHomeSpring(node) {
    const dx = node.originX - node.baseX;
    const dy = node.originY - node.baseY;
    const dist = Math.hypot(dx, dy);
    const speed = Math.hypot(node.homeVx, node.homeVy);

    if (dist < HOME_SETTLE_DIST && speed < HOME_SETTLE_SPEED) {
      node.baseX = node.originX;
      node.baseY = node.originY;
      node.homeVx = 0;
      node.homeVy = 0;
      this._syncNodePosition(node);
      return true;
    }

    if (dist <= HOME_SOFT_RADIUS && speed < HOME_SETTLE_SPEED * 0.45) {
      return false;
    }

    const pull =
      dist > HOME_SOFT_RADIUS
        ? HOME_SPRING_K * (1 + Math.min((dist - HOME_SOFT_RADIUS) * 0.009, 0.85))
        : HOME_SPRING_K * (0.5 + (1 - dist / HOME_SOFT_RADIUS) * 0.18);

    const nearT = dist < HOME_SOFT_RADIUS ? 1 - dist / HOME_SOFT_RADIUS : 0;
    const damp = HOME_SPRING_DAMP - nearT * (HOME_SPRING_DAMP - HOME_SPRING_DAMP_SETTLE);

    node.homeVx += dx * pull;
    node.homeVy += dy * pull;
    node.homeVx *= damp;
    node.homeVy *= damp;
    node.baseX += node.homeVx;
    node.baseY += node.homeVy;
    node.glideVx *= 0.92;
    node.glideVy *= 0.92;
    this._syncNodePosition(node);
    return true;
  }

  /** @param {typeof this._driftNodes extends Map<string, infer N> ? N : never} node */
  _syncNodePosition(node) {
    const shiftX = node.baseX - parseFloat(node.circleEl.getAttribute("cx") || String(node.baseX));
    const shiftY = node.baseY - parseFloat(node.circleEl.getAttribute("cy") || String(node.baseY));
    if (shiftX || shiftY) {
      /* Laid-out titles use absolute tspan coordinates, so carry them with the node. */
      node.groupEl.querySelectorAll(".whatimado-map__label tspan, .whatimado-map__kicker tspan, .whatimado-map__label-hit").forEach((el) => {
        const x = parseFloat(el.getAttribute("x") || "");
        const y = parseFloat(el.getAttribute("y") || "");
        if (Number.isFinite(x)) el.setAttribute("x", (x + shiftX).toFixed(2));
        if (Number.isFinite(y)) el.setAttribute("y", (y + shiftY).toFixed(2));
      });
      node.groupEl.querySelectorAll(".whatimado-map__plus line").forEach((el) => {
        for (const [name, shift] of [["x1", shiftX], ["x2", shiftX], ["y1", shiftY], ["y2", shiftY]]) {
          const value = parseFloat(el.getAttribute(name) || "");
          if (Number.isFinite(value)) el.setAttribute(name, (value + shift).toFixed(2));
        }
      });
    }
    node.circleEl.setAttribute("cx", String(node.baseX));
    node.circleEl.setAttribute("cy", String(node.baseY));
    if (node.hitEl) {
      node.hitEl.setAttribute("cx", String(node.baseX));
      node.hitEl.setAttribute("cy", String(node.baseY));
    }
    if (node.auraEl) {
      node.auraEl.setAttribute("cx", String(node.baseX));
      node.auraEl.setAttribute("cy", String(node.baseY));
    }
    if (node.textEl) {
      node.textEl.setAttribute("x", String(node.baseX));
      node.textEl.setAttribute("y", String(node.baseY - node.radius - 6));
    }
  }

  /**
   * Line endpoints follow the painted node (JS drift + CSS idle float), not the
   * un-floated layout center. Hit pad stays put so drag targets do not bob.
   * @param {typeof this._driftNodes extends Map<string, infer N> ? N : never} node
   * @param {number} ox
   * @param {number} oy
   * @param {number} fallbackR
   * @param {number} scale Layer units per screen pixel, camera zoom included
   */
  _visualCenterForEdge(node, ox, oy, fallbackR, scale) {
    const x = node.baseX + ox;
    const y = node.baseY + oy;
    const body = node.circleEl;
    const hit = node.hitEl ?? body;
    if (!body || !hit) return { x, y, r: fallbackR };

    const bodyRect = body.getBoundingClientRect();
    const hitRect = hit.getBoundingClientRect();
    if (bodyRect.width <= 0 || hitRect.width <= 0) return { x, y, r: fallbackR };

    return {
      x: x + ((bodyRect.left + bodyRect.right) / 2 - (hitRect.left + hitRect.right) / 2) * scale,
      y: y + ((bodyRect.top + bodyRect.bottom) / 2 - (hitRect.top + hitRect.bottom) / 2) * scale,
      r: Math.max(fallbackR * 0.45, (Math.max(bodyRect.width, bodyRect.height) / 2) * scale)
    };
  }

  /** @param {number} timestamp */
  _tickDrift(timestamp) {
    if (!this._driftStartMs) this._driftStartMs = timestamp;
    const elapsed = timestamp - this._driftStartMs;
    const { lg: trimRadius } = getNodeRadii();
    /** @type {Map<string, { x: number, y: number, r: number }>} */
    const centers = new Map();
    const glide = this._layoutGlideOffsets(performance.now());
    /** @type {Array<[string, typeof this._driftNodes extends Map<string, infer N> ? N : never, number, number]>} */
    const placed = [];

    for (const [id, node] of this._driftNodes) {
      const isDragging = this._pointer?.nodeId === id;
      const isGliding = Math.hypot(node.glideVx, node.glideVy) > GLIDE_MIN_SPEED;
      const drift = this._driftTransform(elapsed, node);
      let ox = drift.x;
      let oy = drift.y;

      if (isDragging) {
        ox = node.dragX + drift.x;
        oy = node.dragY + drift.y;
      } else if (isGliding) {
        node.baseX += node.glideVx;
        node.baseY += node.glideVy;
        node.glideVx *= GLIDE_FRICTION;
        node.glideVy *= GLIDE_FRICTION;
        this._syncNodePosition(node);

        const graphNode = this._liveNodes.find((n) => n.id === id);
        if (graphNode) {
          graphNode.x = node.baseX / VIEW_W;
          graphNode.y = node.baseY / VIEW_H;
        }
      } else {
        node.glideVx = 0;
        node.glideVy = 0;
      }

      if (!isDragging) {
        const homeAdjusted = this._applyHomeSpring(node);
        if (homeAdjusted) {
          this._syncGraphNode(id);
        }
      }

      if (!isDragging && this._applyBoundsRecovery(node, ox, oy)) {
        this._syncGraphNode(id);
      }

      const settle = glide.get(id);
      if (settle) {
        ox += settle.x;
        oy += settle.y;
      }
      node.groupEl.setAttribute("transform", `translate(${ox}, ${oy})`);
      placed.push([id, node, ox, oy]);
    }

    /* Every transform is written before any dot is measured, so the frame lays out once. */
    const layerCtm = this._liveLayer?.getScreenCTM();
    const scale = layerCtm ? 1 / (Math.hypot(layerCtm.a, layerCtm.b) || 1) : svgScale(this._svg);
    for (const [id, node, ox, oy] of placed) {
      centers.set(id, this._visualCenterForEdge(node, ox, oy, trimRadius, scale));
    }

    /* Phone roadmap lines are drawn at the trail's thickness, so their dots spread by the same factor. */
    const still = this._mapHoldsStill();
    const dashScale = still ? EDGE_THICK_SCALE : 1;
    for (const edge of this._driftEdges) {
      const a = centers.get(edge.fromId);
      const b = centers.get(edge.toId);
      if (!a || !b) continue;

      const trimmed = trimLineToNodeEdges(a.x, a.y, a.r - EDGE_TUCK, b.x, b.y, b.r - EDGE_TUCK);
      edge.lineEl.setAttribute("x1", String(trimmed.x1));
      edge.lineEl.setAttribute("y1", String(trimmed.y1));
      edge.lineEl.setAttribute("x2", String(trimmed.x2));
      edge.lineEl.setAttribute("y2", String(trimmed.y2));
      edge.lineEl.style.strokeDasharray =
        still && edge.lineEl.classList.contains("is-trail")
          ? ""
          : dashesEndingOnDots(Math.hypot(trimmed.x2 - trimmed.x1, trimmed.y2 - trimmed.y1), dashScale);
    }

    this._driftFrame = requestAnimationFrame((t) => this._tickDrift(t));
  }

  _applyAnchorStyles() {
    for (const [id, node] of this._driftNodes) {
      const isLayoutAnchor = id === this._anchorId;
      const graphNode = this._liveNodes.find((n) => n.id === id);
      const isStart = graphNode?.type === "start";
      const isSelected = id === this._selectedId;

      const group = node.groupEl;
      group.classList.toggle("is-anchor", isLayoutAnchor);
      group.classList.toggle("is-support", !isSelected);
      group.classList.toggle("is-primary", isLayoutAnchor);
      group.classList.toggle("is-start", Boolean(isStart));
      group.classList.toggle("is-roadmap", graphNode?.type === "path");
      group.classList.toggle("is-mission", graphNode?.type === "mission");
      group.classList.toggle("is-task", graphNode?.type === "task");
      group.classList.toggle("is-more", graphNode?.type === "more");
      group.classList.toggle("is-goal", graphNode?.type === "goal");
      group.classList.toggle("is-complete", Boolean(graphNode?.done));
      group.classList.toggle("is-selected", isSelected);
      group.classList.toggle("is-current", this._currentIds.has(id));
    }
    this._applyTrail();
  }

  /** On an open roadmap, light the line from You to the current mission, and on to its task. */
  _applyTrail() {
    const layer = this._liveLayer;
    if (!layer) return;
    const lines = [...layer.querySelectorAll(".whatimado-map__edge--live")];
    lines.forEach((line) => line.classList.remove("is-trail"));
    layer.querySelectorAll(".is-trail-node").forEach((group) => group.classList.remove("is-trail-node"));
    const start = this._liveNodes.find((node) => node.type === "start");
    if (!start || !this.classList.contains("is-roadmap-open")) return;
    const current = this._liveNodes.filter((node) => this._currentIds.has(node.id));
    const target =
      current.find((node) => node.type === "task") ||
      current.find((node) => node.type === "mission") ||
      this._liveNodes.find((node) => node.id === this._selectedId && node.type === "path");
    if (!target) return;
    const edges = lines.map((line) => ({ from: line.getAttribute("data-from") || "", to: line.getAttribute("data-to") || "" }));
    const trail = trailNodeIds(edges, start.id, target.id);
    if (!trail.length) return;
    const steps = new Set();
    for (let i = 1; i < trail.length; i += 1) {
      steps.add(`${trail[i - 1]}>${trail[i]}`);
      steps.add(`${trail[i]}>${trail[i - 1]}`);
    }
    lines.forEach((line, index) => {
      if (steps.has(`${edges[index].from}>${edges[index].to}`)) line.classList.add("is-trail");
    });
    this._driftNodes.get(start.id)?.groupEl.classList.add("is-trail-node");
    for (const id of trail) {
      const node = this._liveNodes.find((n) => n.id === id);
      if (node?.type === "mission" || node?.type === "task") this._driftNodes.get(id)?.groupEl.classList.add("is-trail-node");
    }
  }

  /**
   * Glow the node whose working context is open in the chat.
   * @param {Array<string | null | undefined>} ids
   */
  setCurrentNodes(ids) {
    this._currentIds = new Set((ids || []).map((id) => String(id || "")).filter(Boolean));
    this._applyAnchorStyles();
  }

  /**
   * @param {PointerEvent} event
   * @param {string} nodeId
   */
  /** A second finger turns a node drag into a pinch; the node stays where it was. */
  _cancelNodeDrag() {
    const pointer = this._pointer;
    if (!pointer) return;
    this._pointer = null;
    const driftNode = this._driftNodes.get(pointer.nodeId);
    if (!driftNode) return;
    driftNode.baseX = pointer.startBaseX;
    driftNode.baseY = pointer.startBaseY;
    driftNode.dragX = 0;
    driftNode.dragY = 0;
    driftNode.glideVx = 0;
    driftNode.glideVy = 0;
    driftNode.groupEl.classList.remove("is-dragging");
    try {
      driftNode.groupEl.releasePointerCapture(pointer.pointerId);
    } catch {
      /* Capture may already be gone. */
    }
    this._syncNodePosition(driftNode);
  }

  _onNodePointerDown(event, nodeId) {
    if (event.button !== 0) return;
    if (this._pinch) return;

    const driftNode = this._driftNodes.get(nodeId);
    if (!driftNode) return;

    event.preventDefault();
    event.stopPropagation();
    driftNode.groupEl.setPointerCapture(event.pointerId);

    this._commitDriftToBase(nodeId);

    const pt = this._clientToLayer(event.clientX, event.clientY);

    driftNode.dragX = 0;
    driftNode.dragY = 0;
    driftNode.glideVx = 0;
    driftNode.glideVy = 0;
    driftNode.groupEl.classList.add("is-dragging");

    this._pointer = {
      nodeId,
      pointerId: event.pointerId,
      startSvgX: pt.x,
      startSvgY: pt.y,
      startBaseX: driftNode.baseX,
      startBaseY: driftNode.baseY,
      moved: false,
      prevX: pt.x,
      prevY: pt.y,
      velX: 0,
      velY: 0
    };
  }

  /** @param {PointerEvent} event */
  _handlePointerMove(event) {
    if (this._panPointer && event.pointerId === this._panPointer.pointerId) {
      this._handlePanMove(event);
      return;
    }

    if (!this._pointer || event.pointerId !== this._pointer.pointerId) return;

    const driftNode = this._driftNodes.get(this._pointer.nodeId);
    if (!driftNode) return;

    const pt = this._clientToLayer(event.clientX, event.clientY);
    const dx = pt.x - this._pointer.startSvgX;
    const dy = pt.y - this._pointer.startSvgY;

    const ctm = this._liveLayer?.getScreenCTM();
    const pxPerUnit = ctm ? Math.hypot(ctm.a, ctm.b) || 1 : 1;
    if (Math.hypot(dx, dy) * pxPerUnit > 16) {
      this._pointer.moved = true;
    }

    driftNode.dragX = dx;
    driftNode.dragY = dy;

    this._pointer.velX = pt.x - this._pointer.prevX;
    this._pointer.velY = pt.y - this._pointer.prevY;
    this._pointer.prevX = pt.x;
    this._pointer.prevY = pt.y;
  }

  /** @param {PointerEvent} event */
  _handlePointerUp(event) {
    if (this._panPointer && event.pointerId === this._panPointer.pointerId) {
      this._handlePanUp(event);
      return;
    }

    if (!this._pointer || event.pointerId !== this._pointer.pointerId) return;

    const { nodeId, moved, startBaseX, startBaseY } = this._pointer;
    const driftNode = this._driftNodes.get(nodeId);

    if (driftNode) {
      if (moved) {
        driftNode.baseX = startBaseX + driftNode.dragX;
        driftNode.baseY = startBaseY + driftNode.dragY;
        driftNode.dragX = 0;
        driftNode.dragY = 0;

        const distFromHome = Math.hypot(
          driftNode.baseX - driftNode.originX,
          driftNode.baseY - driftNode.originY
        );

        if (distFromHome > HOME_SOFT_RADIUS) {
          driftNode.glideVx = 0;
          driftNode.glideVy = 0;
          if (distFromHome > 0.5) {
            const nx = (driftNode.originX - driftNode.baseX) / distFromHome;
            const ny = (driftNode.originY - driftNode.baseY) / distFromHome;
            const kick = Math.min(HOME_RETURN_KICK_MAX, distFromHome * HOME_RETURN_KICK);
            driftNode.homeVx = nx * kick;
            driftNode.homeVy = ny * kick;
          }
        } else {
          let vx = this._pointer.velX * GLIDE_VEL_SCALE;
          let vy = this._pointer.velY * GLIDE_VEL_SCALE;
          const speed = Math.hypot(vx, vy);
          if (speed > GLIDE_MAX_SPEED) {
            vx = (vx / speed) * GLIDE_MAX_SPEED;
            vy = (vy / speed) * GLIDE_MAX_SPEED;
          }
          driftNode.glideVx = vx;
          driftNode.glideVy = vy;
        }

        this._syncNodePosition(driftNode);

        /*
         * The drag offset has just moved from the group transform into baseX/baseY.
         * Collapse the transform to drift-only now instead of waiting for the next
         * drift tick, so the node does not render (and hit-test) at double offset
         * for a frame.
         */
        const elapsed = performance.now() - this._driftStartMs;
        const drift = this._driftTransform(elapsed, driftNode);
        driftNode.groupEl.setAttribute("transform", `translate(${drift.x}, ${drift.y})`);

        this._syncGraphNode(nodeId);
      } else {
        driftNode.dragX = 0;
        driftNode.dragY = 0;
        this._handleNodeClick(nodeId);
      }

      try {
        driftNode.groupEl.releasePointerCapture(event.pointerId);
      } catch {
        /* pointer already released */
      }
      driftNode.groupEl.classList.remove("is-dragging");
    }

    this._pointer = null;
    /** Re-test under a stationary cursor so the glow does not wait for the next move */
    if (event.pointerType !== "touch") {
      this._lastHoverClient.x = event.clientX;
      this._lastHoverClient.y = event.clientY;
      this._syncNodeHover(event.clientX, event.clientY);
    } else {
      this.setNodeHover(null);
    }
  }

  /** @param {PointerEvent} event */
  _handlePanMove(event) {
    if (!this._panPointer || event.pointerId !== this._panPointer.pointerId) return;
    if (document.body.classList.contains("is-frame-dragging")) {
      this.cancelPanFromFrameDrag();
      return;
    }

    this._panPendingClientX = event.clientX;
    this._panPendingClientY = event.clientY;
    this._panSamples.push({ x: event.clientX, y: event.clientY, t: performance.now() });
    if (this._panSamples.length > 8) this._panSamples.shift();

    if (this._panMoveRaf !== null) return;
    this._panMoveRaf = requestAnimationFrame(() => {
      this._panMoveRaf = null;
      this._flushPanMove();
    });
  }

  _flushPanMove() {
    const pointer = this._panPointer;
    if (!pointer) return;

    const dx = (this._panPendingClientX - pointer.startClientX) * pointer.scaleX;
    const dy = (this._panPendingClientY - pointer.startClientY) * pointer.scaleY;
    this._panX = pointer.startPanX + dx;
    this._panY = pointer.startPanY + dy;
    this._applyPanTransform();
  }

  /** @param {PointerEvent} event */
  _handlePanUp(event) {
    this._finishPanPointer(event);
  }

  /** @param {string} nodeId */
  _handleNodeClick(nodeId) {
    const node = this._liveNodes.find((n) => n.id === nodeId);
    if (!node || node.type === "goal") return;
    if (node.type !== "start") this._focusNodeId = nodeId;
    this.centerOnNode(nodeId);

    const promptEmpty = this._promptEmptyChecker?.() ?? true;

    this.dispatchEvent(
      new CustomEvent("map-node-select", {
        bubbles: true,
        detail: { nodeId, node, promptEmpty }
      })
    );

    if (!promptEmpty && node.type !== "start") {
      this._selectedId = nodeId;
      this._applyAnchorStyles();
      this._onSelect?.(nodeId);
    }
    this._syncRoadmapSticky();
  }

  /** @param {SVGGElement} layer */
  _bindNodeInteractions(layer) {
    layer.querySelectorAll('.whatimado-map__node[data-layer="live"]').forEach((el) => {
      const id = el.getAttribute("data-node-id");
      if (!id || el.classList.contains("is-goal")) return;

      el.addEventListener("pointerdown", (event) => this._onNodePointerDown(event, id));
    });
  }

  /**
   * SVG text is scaled by the viewBox, so probe the painted height and
   * choose a font that lands at the requested screen size.
   * @param {SVGTextElement[]} texts
   */
  _applyLabelFont(texts, fontPx) {
    texts.forEach((text) => {
      text.style.fontSize = `${fontPx}px`;
      text.style.letterSpacing = "0.04em";
      text.style.strokeWidth = "1px";
    });
    this._liveLayer?.querySelectorAll(".whatimado-map__kicker").forEach((kicker) => {
      if (!(kicker instanceof SVGTextElement)) return;
      kicker.style.fontSize = `${fontPx * KICKER_SCALE}px`;
      kicker.style.strokeWidth = "1px";
    });
    this._liveLayer?.querySelectorAll(".whatimado-map__goal-title").forEach((title) => {
      if (!(title instanceof SVGTextElement)) return;
      title.style.fontSize = `${fontPx * 1.05}px`;
      title.style.letterSpacing = "0.02em";
      title.style.strokeWidth = "0";
    });
    this._liveLayer?.querySelectorAll(".whatimado-map__goal-income").forEach((income) => {
      if (!(income instanceof SVGTextElement)) return;
      income.style.fontSize = `${fontPx * 0.9}px`;
      income.style.letterSpacing = "0.01em";
      income.style.strokeWidth = "0";
    });
    this._spaceGoalLines(fontPx);
  }

  /**
   * Title sits just above the star and income just below it, with even line spacing
   * at whatever size the labels were fitted to.
   * @param {number} fontPx
   */
  _spaceGoalLines(fontPx) {
    this._liveLayer?.querySelectorAll(".whatimado-map__node.is-goal").forEach((group) => {
      const star = group.querySelector(".whatimado-map__goal-star");
      if (!(star instanceof SVGGraphicsElement)) return;
      let box;
      try {
        box = star.getBBox();
      } catch {
        return;
      }
      group.querySelectorAll(".whatimado-map__goal-title, .whatimado-map__goal-income").forEach((el) => {
        if (!(el instanceof SVGElement)) return;
        el.dataset.anchorX = (box.x + box.width / 2).toFixed(2);
        el.dataset.anchorY = (box.y + box.height / 2).toFixed(2);
      });
      const gap = fontPx * 0.3;
      const incomeGap = fontPx * 0.72;
      const titleSize = fontPx * 1.05;
      const incomeSize = fontPx * 0.9;
      const titleEl = group.querySelector(".whatimado-map__goal-title");
      const title = titleEl?.querySelector("tspan");
      if (titleEl instanceof SVGTextElement && title) {
        /* Sit the goal word beside the star so it stays off the chosen roadmap title. */
        titleEl.setAttribute("text-anchor", "start");
        const titleX = box.x + box.width + gap;
        titleEl.setAttribute("x", String(titleX));
        title.setAttribute("x", String(titleX));
        title.setAttribute("y", String(box.y + box.height / 2 + titleSize * 0.32));
      }
      const lines = group.querySelectorAll(".whatimado-map__goal-income tspan");
      if (lines[0]) lines[0].setAttribute("y", String(box.y + box.height + incomeGap + incomeSize * 0.78));
      if (lines[1]) lines[1].setAttribute("dy", "1.25em");
    });
  }

  /**
   * Pick the SVG font size that paints `target` px tall on screen at the current
   * camera. Callers pass a rest size, then a zoom-scaled size so titles ride with the map.
   * @param {SVGTextElement[]} texts
   * @param {number} [target]
   */
  _fitLabelFont(texts, target = 26) {
    const ctm = this._panLayer?.getScreenCTM();
    const paintScale = ctm ? Math.hypot(ctm.a, ctm.b) : this._zoom || 1;
    const key = `${paintScale.toFixed(5)}:${target}`;
    if (this._labelFontKey === key && this._labelFontPx) {
      this._applyLabelFont(texts, this._labelFontPx);
      return this._labelFontPx;
    }
    const probe = 20;
    texts.forEach((text) => {
      text.style.fontSize = `${probe}px`;
    });
    /* Measure one line: a wrapped title is two lines tall and would halve every font. */
    const sample = texts.find((text) => text.querySelectorAll("tspan").length <= 1) || texts[0];
    const lines = Math.max(1, sample.querySelectorAll("tspan").length);
    const painted = sample.getBoundingClientRect().height / lines;
    const scale = painted / probe;
    const fontPx = scale > 0.02 ? Math.max(4, Math.min(160, target / scale)) : target;
    this._labelFontKey = key;
    this._labelFontPx = fontPx;
    this._applyLabelFont(texts, fontPx);
    return fontPx;
  }

  _retryCalloutsWhenStill() {
    if (this._calloutRetryRaf != null) return;
    const wait = () => {
      if (!this.isConnected) {
        this._calloutRetryRaf = null;
        return;
      }
      if (this._userIsMovingMap() || this._layoutGlide) {
        this._calloutRetryRaf = requestAnimationFrame(wait);
        return;
      }
      this._calloutRetryRaf = null;
      this._layoutCallouts();
      this.classList.remove("is-titles-pending");
    };
    this._calloutRetryRaf = requestAnimationFrame(wait);
  }

  /**
   * After a user pan/pinch: only reflow titles when zoom changed.
   * Open-home titles stay pinned in SVG — re-running collision against screen
   * bounds after every move is what made Mission/Next Step jump around.
   */
  _layoutCalloutsAfterUserMove() {
    const openHome =
      isOpenHomePhase() ||
      (this._liveNodes.length > 0 &&
        this._liveNodes.every((node) => String(node.id).startsWith("ghost-")));
    if (openHome && Math.abs((this._zoom || 1) - (this._calloutZoom ?? this._zoom ?? 1)) < 0.02) {
      return;
    }
    this._layoutCallouts();
  }

  /**
   * Wait until camera ease + node glide are done, then place titles once at final zoom.
   * Avoids the shrink-on-node flash when a roadmap first paints.
   * @param {{ hideUntil?: boolean }} [options]
   */
  _scheduleSettledCallouts({ hideUntil = false } = {}) {
    if (hideUntil) this.classList.add("is-titles-pending");
    window.clearTimeout(this._settleTitleTimer);
    const attempt = () => {
      this._settleTitleTimer = null;
      if (!this.isConnected) return;
      if (this._userIsMovingMap() || this._layoutGlide) {
        this._settleTitleTimer = window.setTimeout(attempt, 48);
        return;
      }
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!this.isConnected) return;
          if (this._userIsMovingMap() || this._layoutGlide) {
            this._settleTitleTimer = window.setTimeout(attempt, 48);
            return;
          }
          this._layoutCallouts();
          this.classList.remove("is-titles-pending");
        });
      });
    };
    this._settleTitleTimer = window.setTimeout(attempt, 0);
  }

  /**
   * The map is being dragged, gliding, pinched, or camera-eased. Titles already
   * sit in SVG space, so they ride with their nodes and are not placed again.
   */
  _userIsMovingMap() {
    return Boolean(
      this._panPointer ||
        this._panGliding ||
        this._pinch ||
        this._gravityRaf != null ||
        this.classList.contains("is-camera-easing")
    );
  }

  /**
   * Roadmap dots are sized against the layout zoom, not a live pinch, so they grow
   * and shrink with the map the same way the home sample does.
   * @returns {number} scale on every roadmap dot
   */
  _syncRoadmapDotSize() {
    let boost = 1;
    const mobile = window.matchMedia("(max-width: 900px)").matches;
    const body = this._liveLayer?.querySelector(
      ".whatimado-map__node--live:not(.is-more):not(.is-goal):not(.is-alternate) .whatimado-map__node-body"
    );
    const ctm = body?.closest(".whatimado-map__node")?.getScreenCTM();
    if (this.classList.contains("is-chosen-roadmap") && body && ctm) {
      const r = parseFloat(body.getAttribute("r") || "0");
      /* Read the camera's scale off the DOM, not this._zoom: mid-ease the two disagree and every dot would jump. */
      const stage = this._panLayer?.parentNode;
      const stageCtm = stage instanceof SVGGraphicsElement ? stage.getScreenCTM() : null;
      const panCtm = this._panLayer?.getScreenCTM();
      const pxPerSvg =
        stageCtm && panCtm
          ? Math.hypot(stageCtm.a, stageCtm.b) * (Math.hypot(ctm.a, ctm.b) / (Math.hypot(panCtm.a, panCtm.b) || 1))
          : Math.hypot(ctm.a, ctm.b) / (this._zoom || 1);
      const restPx = 2 * r * pxPerSvg * mapLayoutZoom();
      const target = mobile ? MOBILE_HOME_DOT_PX : DESKTOP_ROADMAP_DOT_PX;
      if (restPx > 0.5) boost = Math.max(1, target / restPx);
      if (mobile) {
        const hit = body.closest(".whatimado-map__node")?.querySelector(".whatimado-map__node-hit");
        const hitPx = 2 * parseFloat(hit?.getAttribute("r") || "0") * pxPerSvg * mapLayoutZoom();
        if (hitPx > 0.5) this.style.setProperty("--v2-roadmap-hit-scale", Math.max(1, MOBILE_HIT_PX / hitPx).toFixed(3));
        const plus = this._liveLayer?.querySelector(".whatimado-map__node--live.is-more .whatimado-map__node-body");
        const plusPx = 2 * parseFloat(plus?.getAttribute("r") || "0") * pxPerSvg * mapLayoutZoom();
        if (plusPx > 0.5) this.style.setProperty("--v2-roadmap-plus-scale", (MOBILE_ROADMAP_DOT_PX / plusPx).toFixed(3));
      } else {
        this.style.removeProperty("--v2-roadmap-hit-scale");
        this.style.removeProperty("--v2-roadmap-plus-scale");
      }
    } else {
      this.style.removeProperty("--v2-roadmap-hit-scale");
      this.style.removeProperty("--v2-roadmap-plus-scale");
    }
    if (boost === 1) this.style.removeProperty("--v2-roadmap-dot-boost");
    else this.style.setProperty("--v2-roadmap-dot-boost", boost.toFixed(3));
    return boost;
  }

  /**
   * Place each title beside its own node, then pin it so it stays with the dot while the map pans.
   */
  _layoutCallouts() {
    if (this._layingOut) return;
    /* Camera ease / user pan: titles ride in SVG space; lay them out once the map settles. */
    if (this._userIsMovingMap()) {
      this._retryCalloutsWhenStill();
      return;
    }
    const layer = this._liveLayer;
    const svg = this._svg;
    if (!layer || !svg) return;
    const texts = [...layer.querySelectorAll(".whatimado-map__label")];
    if (!texts.length) return;
    const stage = this.querySelector(".whatimado-map__stage");
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    if (stageRect.width < 40 || stageRect.height < 40) return;

    this._layingOut = true;
    try {
      this._calloutZoom = this._zoom;
      this._holdLabelScreenSize(this._zoom);
      const dotBoost = this._syncRoadmapDotSize();
      const restCenter = (body) => {
        const host = body?.closest(".whatimado-map__node");
        const ctm = host?.getScreenCTM();
        if (!body || !ctm) return null;
        const cx = parseFloat(body.getAttribute("cx") || "0");
        const cy = parseFloat(body.getAttribute("cy") || "0");
        const r = parseFloat(body.getAttribute("r") || "6");
        const center = svg.createSVGPoint();
        center.x = cx;
        center.y = cy;
        const edge = svg.createSVGPoint();
        edge.x = cx + r;
        edge.y = cy;
        const screen = center.matrixTransform(ctm);
        const edgeScreen = edge.matrixTransform(ctm);
        /* Boosted roadmap dots paint larger than the layout radius, so titles clear the painted edge. */
        const boosted = dotBoost > 1 && !host.classList.contains("is-more") && !host.classList.contains("is-goal");
        const nr = Math.hypot(edgeScreen.x - screen.x, edgeScreen.y - screen.y) * (boosted ? dotBoost : 1);
        return {
          nx: screen.x,
          ny: screen.y,
          nr,
          nodeLeft: screen.x - nr,
          nodeRight: screen.x + nr,
          nodeTop: screen.y - nr
        };
      };

      const buildItems = () => texts.map((text) => {
        const group = text.closest(".whatimado-map__node");
        const body = group?.querySelector(".whatimado-map__node-body");
        const rect = text.getBoundingClientRect();
        const rest = restCenter(body);
        const kind = group?.classList.contains("is-start")
          ? "start"
          : group?.classList.contains("is-roadmap") && group.classList.contains("is-selected")
            ? "main"
            : group?.classList.contains("is-roadmap")
              ? "path"
              : "sat";
        const role = group?.classList.contains("is-mission")
          ? "mission"
          : group?.classList.contains("is-task")
            ? "task"
            : "";
        const kicker = group?.querySelector(".whatimado-map__kicker");
        const kickerRect = kicker instanceof SVGTextElement ? kicker.getBoundingClientRect() : null;
        /* Mission kickers can measure 0×0 before fonts paint — reserve space so the stack stays above the dot. */
        const kickerH =
          kicker instanceof SVGTextElement
            ? Math.max(kickerRect?.width > 0 ? kickerRect.height : 0, 11) + KICKER_GAP_PX
            : 0;
        const labelH = Math.max(4, rect.height);
        return {
          text,
          descent: labelDescent(text, rect),
          tspan: text.querySelector("tspan"),
          kicker: kickerH ? kicker : null,
          kickerH,
          labelH,
          group: text.closest(".whatimado-map__node"),
          leader: group?.querySelector(".whatimado-map__leader"),
          kind,
          role,
          nodeId: group?.getAttribute("data-node-id") || "",
          locked: false,
          w: Math.max(12, rect.width, kickerRect?.width || 0),
          h: labelH + kickerH,
          left: rect.left,
          top: rect.top - kickerH,
          nx: rest?.nx ?? rect.left,
          ny: rest?.ny ?? rect.top,
          nr: rest?.nr ?? 6,
          nodeLeft: rest?.nodeLeft ?? rect.left,
          nodeRight: rest?.nodeRight ?? rect.right,
          nodeTop: rest?.nodeTop ?? rect.top
        };
      }).filter((item) => item.tspan && item.group);

      const dots = [];
      layer.querySelectorAll(".whatimado-map__node-body").forEach((el) => {
        if (el.closest(".is-more") || el.closest(".is-goal")) return;
        const rest = restCenter(el);
        if (rest) dots.push(rest);
      });
      const mobile = window.matchMedia("(max-width: 900px)").matches;
      texts.forEach((text) => text.closest(".whatimado-map__node")?.classList.remove("is-label-crowded"));
      const shown = (item) => getComputedStyle(item.text).visibility !== "hidden";
      const crowdedPairs = (list) => {
        const visible = list.filter(shown);
        const pairs = [];
        for (let i = 0; i < visible.length; i++) {
          for (let j = i + 1; j < visible.length; j++) {
            const a = visible[i];
            const b = visible[j];
            const ba = { left: a.left, right: a.left + a.w, top: a.top, bottom: a.top + a.h };
            const bb = { left: b.left, right: b.left + b.w, top: b.top, bottom: b.top + b.h };
            if (screenBoxesOverlap(ba, bb, 1)) pairs.push([a, b]);
          }
        }
        return pairs;
      };

      let items = [];
      texts.forEach((text) => text.closest(".whatimado-map__node")?.classList.remove("is-kicker-off"));
      /** The selected path title was pushed off its spot over the dot to make room for "My Paths". Mission numbers stay. */
      const kickerDisplaced = (list) =>
        list.some(
          (item) =>
            item.kicker &&
            item.group.classList.contains("is-roadmap") &&
            item.side === "above" &&
            item.top < item.ny - item.nr - 16 - item.h - 1
        );
      /* The landing constellation keeps its homepage titles after the chat starts, until real paths replace it. */
      const openHome =
        isOpenHomePhase() ||
        texts.every((text) => (text.closest(".whatimado-map__node")?.getAttribute("data-node-id") || "").startsWith("ghost-"));
      /* Title box height on screen at the default camera; zoom then scales that size. */
      const zoom = this._zoom || 1;
      const layoutZoom = mapLayoutZoom();
      /* Home rest is the landing camera. Roadmap rest is the layout zoom, so a tighter fit scales titles with the map. */
      if (!this._userPanned) this._labelRestZoom = openHome ? zoom : layoutZoom;
      const restZoom = this._labelRestZoom > 0 ? this._labelRestZoom : openHome ? zoom : layoutZoom;
      /* Default camera: a normal 20px title. Zoomed out or in, titles follow the map. */
      const zoomScale = restZoom > 0 ? zoom / restZoom : 1;
      const fittedTarget = LABEL_SCREEN_PX;
      let labelTarget = Math.max(6, fittedTarget * zoomScale);
      for (let attempt = 0; attempt < 6; attempt += 1) {
        this._fitLabelFont(texts, labelTarget);
        items = buildItems();
        if (!items.length) return;
        /* Placement is relative to each dot only, so moving the map never shifts a title. */
        placeTitlesRoadmapStyle(items, null, openHome ? HOME_TITLE_GAP_PX : TITLE_GAP_PX);
        if (openHome) {
          const space = this._homeTitleSpace();
          /* Mobile + desktop landing: every title stays above its node (nudge sideways only). */
          separateHomeTitles(items, dots, space.bounds, HOME_TITLE_GAP_PX, space.obstacles, space.drift, {
            aboveOnly: true
          });
          /* YOU must stay centered above its own dot — never slide into the spokes. */
          const you = items.find((item) => item.kind === "start");
          if (you) {
            you.hidden = false;
            you.side = "above";
            you.left = you.nx - you.w / 2;
            /* No descent nudge — that was seating the word on the yellow node. */
            you.top = you.ny - (you.nr || 6) - Math.max(HOME_TITLE_GAP_PX, 10) - you.h;
            you.group.classList.remove("is-label-crowded");
          }
          items.forEach((item) => {
            if (item.hidden) item.group.classList.add("is-label-crowded");
          });
          /* Zoomed far out, the landing fan is smaller than its titles. Hide a colliding title rather than stack the words. */
          if (zoomScale < 0.72) {
            const rank = (item) => (item.kind === "start" ? 3 : item.kicker ? 2 : 1);
            for (const [a, b] of crowdedPairs(items)) {
              if (a.hidden || b.hidden) continue;
              const drop = rank(a) < rank(b) ? a : b;
              drop.hidden = true;
              drop.group.classList.add("is-label-crowded");
            }
          }
          break;
        }
        items.forEach((item) => clearTitleFromNodes(item, dots));
        holdTitlesOnNodes(items);
        items.forEach((item) => clearTitleFromNodes(item, dots));
        pinSpokeTitles(items, null);
        keepRoadmapTitlesNearNodes(items, TITLE_GAP_PX);
        const goalBoxes = [...layer.querySelectorAll(".whatimado-map__goal-title, .whatimado-map__goal-income")]
          .map((el) => el.getBoundingClientRect())
          .filter((box) => box.width > 1 && box.height > 1)
          .map((box) => ({ left: box.left, top: box.top, w: box.width, h: box.height }));
        const titleObstacles = [...goalBoxes, ...nodeObstacleBoxes(dots)];
        separateRoadmapTitles(items, TITLE_GAP_PX, titleObstacles);
        pinBesideTitlesRight(items, TITLE_GAP_PX);
        clearTitlesOffNodes(items, dots, TITLE_GAP_PX);
        separateRoadmapTitles(items, TITLE_GAP_PX, titleObstacles);
        pinBesideTitlesRight(items, TITLE_GAP_PX);
        clearTitlesOffNodes(items, dots, TITLE_GAP_PX);
        separateRoadmapTitles(items, TITLE_GAP_PX, titleObstacles);
        clearTitlesOffNodes(items, dots, TITLE_GAP_PX);
        snapTitlesTowardNodes(items, dots, TITLE_GAP_PX);
        clearTitlesOffNodes(items, dots, TITLE_GAP_PX);
        const titlesOverlap = crowdedPairs(items).length > 0;
        const titlesHitNodes = items.some((item) => {
          if (!shown(item)) return false;
          const box = { left: item.left, right: item.left + item.w, top: item.top, bottom: item.top + item.h };
          return dots.some((dot) => screenBoxesOverlap(box, {
            left: dot.nx - dot.nr,
            right: dot.nx + dot.nr,
            top: dot.ny - dot.nr,
            bottom: dot.ny + dot.nr
          }, 1));
        });
        if (!kickerDisplaced(items) && !titlesOverlap && !titlesHitNodes) break;
        /* Keep the default size readable. Zoomed out, the floor follows the map so titles can keep shrinking. */
        const titleFloor =
          zoomScale >= 0.98
            ? 16
            : Math.max(6, fittedTarget * Math.min(1, zoomScale) * 0.8);
        if ((titlesOverlap || titlesHitNodes) && labelTarget > titleFloor) {
          labelTarget = Math.max(titleFloor, labelTarget - 1);
          this._labelFontKey = "";
        }
        if (kickerDisplaced(items)) {
          items.forEach((item) => {
            if (item.kicker && item.group.classList.contains("is-roadmap")) item.group.classList.add("is-kicker-off");
          });
        }
      }
      if (mobile) {
        const rank = (item) =>
          item.kind === "start" ? 6 : item.kind === "main" ? 5 : item.group.classList.contains("is-mission") ? 4 : item.group.classList.contains("is-task") ? 3 : item.kind === "path" ? 2 : 1;
        const keepLabel = (item) =>
          item.kind === "path" ||
          item.kind === "main" ||
          item.role === "mission" ||
          item.role === "task" ||
          item.nodeId === "option-settings" ||
          item.nodeId === "option-analytics" ||
          item.nodeId === "option-notes" ||
          item.nodeId === "option-roadmaps";
        for (const [a, b] of crowdedPairs(items)) {
          if (keepLabel(a) || keepLabel(b)) continue;
          if (a.group.classList.contains("is-label-crowded") || b.group.classList.contains("is-label-crowded")) continue;
          (rank(a) < rank(b) ? a : b).group.classList.add("is-label-crowded");
        }
      }
      if (!openHome) {
        pinBesideTitlesRight(items, TITLE_GAP_PX);
        clearTitlesOffNodes(items, dots, TITLE_GAP_PX);
        const goalBoxes = [...layer.querySelectorAll(".whatimado-map__goal-title, .whatimado-map__goal-income")]
          .map((el) => el.getBoundingClientRect())
          .filter((box) => box.width > 1 && box.height > 1)
          .map((box) => ({ left: box.left, top: box.top, w: box.width, h: box.height }));
        separateRoadmapTitles(items, TITLE_GAP_PX, [...goalBoxes, ...nodeObstacleBoxes(dots)]);
        clearTitlesOffNodes(items, dots, TITLE_GAP_PX);
        snapTitlesTowardNodes(items, dots, TITLE_GAP_PX);
        clearTitlesOffNodes(items, dots, TITLE_GAP_PX);
        if (mobile) {
          placeCrowdedPathTitlesBelow(items, dots, TITLE_GAP_PX, { left: 4, right: (this.clientWidth || 390) - 4 });
          separateRoadmapTitles(items, TITLE_GAP_PX, [...goalBoxes, ...nodeObstacleBoxes(dots)]);
          clearTitlesOffNodes(items, dots, TITLE_GAP_PX);
          pinTaskTitlesRight(items, TITLE_GAP_PX);
        }
      }
      this._writeCallouts(items);
      this._calloutZoom = this._zoom;
      this.classList.remove("is-titles-pending");
    } finally {
      this._layingOut = false;
    }
  }

  /**
   * Where homepage titles may sit: inside the stage and above an open chat frame.
   * Phone titles may use the clear middle of the menu bar, so its logo and buttons are obstacles.
   */
  _homeTitleSpace() {
    const stage = this.querySelector(".whatimado-map__stage");
    if (!(stage instanceof Element)) return { bounds: null, obstacles: [], drift: 0 };
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { bounds: null, obstacles: [], drift: 0 };
    const mobile = window.matchMedia("(max-width: 900px)").matches;
    const float = this.querySelector(".whatimado-map__node-float");
    const floatStyle = float ? getComputedStyle(float) : null;
    const drift =
      floatStyle && floatStyle.animationName !== "none"
        ? Math.abs(parseFloat(floatStyle.getPropertyValue("--node-float-amp")) || 0) *
          Math.abs(float instanceof SVGGraphicsElement ? float.getScreenCTM()?.d || 1 : 1)
        : 0;
    /* Desktop keeps the top of the map host open so Mission/Next Step can stay above its dot when the chat rises. */
    const bounds = {
      left: rect.left + 4,
      right: rect.right - 4,
      top: this.getBoundingClientRect().top + 4,
      bottom: rect.bottom
    };
    const frame = document.getElementById("dynamic-frame");
    if (!isOpenHomePhase() && frame instanceof HTMLElement) {
      const frameTop = frame.getBoundingClientRect().top;
      if (frameTop > bounds.top && frameTop < bounds.bottom) bounds.bottom = frameTop - 4;
    }
    const obstacles = [];
    const chrome = mobile ? ".v2-brand .v2-brand-word, .v2-mobile-header-controls" : ".v2-map-corner-tools:not([hidden])";
    document.querySelectorAll(chrome).forEach((el) => {
      this._watchTitleChrome(el);
      const box = el.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        obstacles.push({ left: box.left, right: box.right, top: box.top, bottom: box.bottom });
      }
    });
    return { bounds, obstacles, drift };
  }

  /**
   * The logo and header settle after brand fonts load, often after the first
   * title layout; redo the landing titles when they change size.
   * @param {Element} el
   */
  _watchTitleChrome(el) {
    if (typeof ResizeObserver !== "function") return;
    if (!this._titleChromeObserver) {
      this._titleChromeWatched = new WeakSet();
      this._titleChromeObserver = new ResizeObserver(() => this._relayoutLandingTitles());
      document.fonts?.ready.then(() => this._relayoutLandingTitles());
    }
    if (this._titleChromeWatched.has(el)) return;
    this._titleChromeWatched.add(el);
    this._titleChromeObserver.observe(el);
  }

  _relayoutLandingTitles() {
    if (this._titleChromeFrame) return;
    this._titleChromeFrame = requestAnimationFrame(() => {
      this._titleChromeFrame = 0;
      if (!this.isConnected || !this._liveNodes.length) return;
      if (!this._liveNodes.every((node) => String(node.id).startsWith("ghost-"))) return;
      this._layoutCallouts();
    });
  }

  /**
   * @param {Array<{ text: SVGTextElement, tspan: SVGTSpanElement, group: SVGGElement, leader: SVGLineElement|null, left: number, top: number, w: number, h: number, nx: number, ny: number, nr: number }>} items
   */
  _writeCallouts(items) {
    const svg = this._svg;
    if (!svg) return;
    /** Left edge for a line of this width inside the item box, keeping the box's side alignment. */
    const alignedLeft = (item, width) =>
      item.side === "left"
        ? item.left + item.w - width
        : item.side === "right"
          ? item.left
          : item.left + (item.w - width) / 2;

    /** @param {SVGTextElement} text @param {SVGTSpanElement} tspan @param {SVGGElement} group @param {number} left @param {number} top */
    const nudgeTextTo = (text, tspan, group, left, top) => {
      const actual = text.getBoundingClientRect();
      const ctm = group.getScreenCTM();
      if (!ctm || actual.width < 1) return;
      const float = this._floatScreenOffset(text);
      const dx = left - (actual.left - float.x);
      const dy = top - (actual.top - float.y);
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      const origin = svg.createSVGPoint();
      origin.x = 0;
      origin.y = 0;
      const shifted = svg.createSVGPoint();
      shifted.x = dx;
      shifted.y = dy;
      const inv = invertCtm(ctm);
      if (!inv) return;
      const a = origin.matrixTransform(inv);
      const b = shifted.matrixTransform(inv);
      const x = parseFloat(tspan.getAttribute("x") || "0") + (b.x - a.x);
      const y = parseFloat(tspan.getAttribute("y") || "0") + (b.y - a.y);
      tspan.setAttribute("x", x.toFixed(1));
      tspan.setAttribute("y", y.toFixed(1));
      text.querySelectorAll("tspan").forEach((span, index) => {
        if (index > 0) span.setAttribute("x", x.toFixed(1));
      });
    };

    items.forEach((item) => {
      /* Titles beside a dot are left-justified; titles above or below are centered. */
      item.text.setAttribute("text-anchor", item.side === "right" ? "start" : item.side === "left" ? "end" : "middle");
      const ctm = item.group.getScreenCTM();
      if (!ctm) return;
      const body = item.group.querySelector(".whatimado-map__node-body");
      if (body) {
        const cx = parseFloat(body.getAttribute("cx") || "0");
        const cy = parseFloat(body.getAttribute("cy") || "0");
        const r = item.nr / (Math.hypot(ctm.a, ctm.b) || 1);
        const [ax, ay] =
          item.side === "right" ? [cx + r, cy] : item.side === "left" ? [cx - r, cy] : item.side === "below" ? [cx, cy + r] : [cx, cy - r];
        [item.text, item.kicker].forEach((el) => {
          if (!el) return;
          el.dataset.anchorX = ax.toFixed(2);
          el.dataset.anchorY = ay.toFixed(2);
        });
      }
      const point = svg.createSVGPoint();
      point.x = item.left + item.w / 2;
      point.y = item.top + item.kickerH + item.labelH * 0.86;
      const inv0 = invertCtm(ctm);
      if (!inv0) return;
      const local = point.matrixTransform(inv0);
      item.tspan.setAttribute("x", local.x.toFixed(1));
      item.tspan.setAttribute("y", local.y.toFixed(1));
      item.text.querySelectorAll("tspan").forEach((span, index) => {
        if (index > 0) span.setAttribute("x", local.x.toFixed(1));
      });
      const kickerSpan = item.kicker?.querySelector("tspan");
      if (kickerSpan) {
        kickerSpan.setAttribute("x", local.x.toFixed(1));
        kickerSpan.setAttribute("y", local.y.toFixed(1));
      }
    });

    items.forEach((item) => {
      const labelW = item.text.getBoundingClientRect().width;
      nudgeTextTo(item.text, item.tspan, item.group, alignedLeft(item, labelW), item.top + item.kickerH);
      const kickerSpan = item.kicker?.querySelector("tspan");
      if (item.kicker instanceof SVGTextElement && kickerSpan instanceof SVGTSpanElement) {
        const kickerW = item.kicker.getBoundingClientRect().width;
        nudgeTextTo(item.kicker, kickerSpan, item.group, alignedLeft(item, kickerW), item.top);
      }
    });

    const thumbTargets = this._mapHoldsStill();
    items.forEach((item) => {
      const hit = item.group.querySelector(".whatimado-map__label-hit");
      if (!(hit instanceof SVGRectElement)) return;
      const ctm = item.group.getScreenCTM();
      const shown = thumbTargets && ctm && getComputedStyle(item.text).visibility !== "hidden";
      if (!shown) {
        hit.setAttribute("width", "0");
        hit.setAttribute("height", "0");
        return;
      }
      const unit = 1 / (Math.hypot(ctm.a, ctm.b) || 1);
      const box = item.text.getBBox();
      const padX = 10 * unit;
      const padY = 4 * unit;
      hit.setAttribute("x", (box.x - padX).toFixed(1));
      hit.setAttribute("y", (box.y - padY).toFixed(1));
      hit.setAttribute("width", (box.width + padX * 2).toFixed(1));
      hit.setAttribute("height", (box.height + padY * 2).toFixed(1));
    });

    items.forEach((item) => {
      const line = item.leader;
      if (!line) return;
      const textRect = item.text.getBoundingClientRect();
      const gap = 8;
      const near =
        textRect.left - gap < item.nx + item.nr &&
        textRect.right + gap > item.nx - item.nr &&
        textRect.top - gap < item.ny + item.nr &&
        textRect.bottom + gap > item.ny - item.nr;
      if (item.kind === "start" || near) {
        line.setAttribute("x1", "0");
        line.setAttribute("y1", "0");
        line.setAttribute("x2", "0");
        line.setAttribute("y2", "0");
        return;
      }
      const ctm = item.group.getScreenCTM();
      if (!ctm) return;
      const end = this._leaderEnd(item.nx, item.ny, textRect);
      const crosses = items.some((other) => {
        if (other === item) return false;
        const box = other.text.getBoundingClientRect();
        for (let t = 0.2; t <= 0.9; t += 0.1) {
          const x = item.nx + (end.x - item.nx) * t;
          const y = item.ny + (end.y - item.ny) * t;
          if (x > box.left && x < box.right && y > box.top && y < box.bottom) return true;
        }
        return false;
      });
      if (crosses) {
        line.setAttribute("x1", "0");
        line.setAttribute("y1", "0");
        line.setAttribute("x2", "0");
        line.setAttribute("y2", "0");
        return;
      }
      const ldx = end.x - item.nx;
      const ldy = end.y - item.ny;
      const llen = Math.hypot(ldx, ldy) || 1;
      const inv = invertCtm(ctm);
      if (!inv) return;
      const from = svg.createSVGPoint();
      from.x = item.nx + (ldx / llen) * (item.nr + 3);
      from.y = item.ny + (ldy / llen) * (item.nr + 3);
      const to = svg.createSVGPoint();
      to.x = end.x;
      to.y = end.y;
      const a = from.matrixTransform(inv);
      const b = to.matrixTransform(inv);
      line.setAttribute("x1", a.x.toFixed(1));
      line.setAttribute("y1", a.y.toFixed(1));
      line.setAttribute("x2", b.x.toFixed(1));
      line.setAttribute("y2", b.y.toFixed(1));
    });
  }

  /**
   * Screen shift of the idle float, so title layout stays in rest space
   * while the words ride the same motion as the dot.
   * @param {Element} text
   */
  _floatScreenOffset(text) {
    const svg = this._svg;
    const floatEl = text.closest(".whatimado-map__node-float");
    const nodeEl = text.closest(".whatimado-map__node");
    if (!svg || !floatEl || !nodeEl) return { x: 0, y: 0 };
    const nodeCtm = nodeEl.getScreenCTM();
    const floatCtm = floatEl.getScreenCTM();
    if (!nodeCtm || !floatCtm) return { x: 0, y: 0 };
    const origin = svg.createSVGPoint();
    const rest = origin.matrixTransform(nodeCtm);
    const floated = origin.matrixTransform(floatCtm);
    return { x: floated.x - rest.x, y: floated.y - rest.y };
  }

  /**
   * Point on the title box closest to the node, so the leader stops at the words.
   * @param {number} nx
   * @param {number} ny
   * @param {DOMRect} rect
   */
  _leaderEnd(nx, ny, rect) {
    const cx = Math.max(rect.left, Math.min(nx, rect.right));
    const cy = Math.max(rect.top, Math.min(ny, rect.bottom));
    return { x: cx, y: cy };
  }

  /**
   * @param {SVGGElement|null} layer
   * @param {GraphNode[]} nodes
   * @param {GraphEdge[]} edges
   * @param {{ layer: "ghost"|"live", edgesOnly?: boolean, nodesOnly?: boolean }} options
   */
  _renderLayer(layer, nodes, edges, options) {
    if (!layer) return;
    if (options.layer === "live") {
      /* Stay open for a chosen roadmap even when focus moves to a mission/task. */
      const roadmapOpen =
        nodes.some((node) => node.type === "mission" || node.type === "task") ||
        nodes.some((node) => node.type === "path" && node.id === this._selectedId);
      this.classList.toggle("is-roadmap-open", roadmapOpen);
      this.classList.toggle(
        "is-chosen-roadmap",
        nodes.some((node) => node.type === "task")
      );
      this._syncMobileHeaderMapTools();
    }

    const parts = [];
    /** @type {{ isAnchor: boolean, html: string }[]} */
    const nodeParts = [];
    const skipEdges = options.nodesOnly === true;
    const skipNodes = options.edgesOnly === true;

    if (!skipEdges) {
      const drawnEdges = segmentVerticalSpines(edges, nodes);
      drawnEdges.forEach(({ from, to }) => {
        const a = nodes.find((n) => n.id === from);
        const b = nodes.find((n) => n.id === to);
        if (!a || !b) return;
        const ax = a.x * VIEW_W;
        const ay = a.y * VIEW_H;
        const bx = b.x * VIEW_W;
        const by = b.y * VIEW_H;
        const alternateEdge =
          options.layer === "live" &&
          spineAlternatePaths &&
          b.type === "path" &&
          b.id !== this._selectedId;
        const futureEdge = options.layer === "live" && (a.type === "goal" || b.type === "goal");
        parts.push(
          `<line class="whatimado-map__edge whatimado-map__edge--${options.layer}${alternateEdge ? " is-alternate-edge" : ""}${futureEdge ? " is-future-edge" : ""}" data-from="${escapeHtml(from)}" data-to="${escapeHtml(to)}" x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" />`
        );
      });
    }

    if (!skipNodes) {
      const { lg: radiusLg } = getNodeRadii();
      const nodeR = radiusLg;
      const branchRootId =
        options.layer === "live"
          ? edges.find((edge) => edge.to === "milestone-0")?.from
          : null;

      nodes.forEach((node, index) => {
        const cx = node.x * VIEW_W;
        const cy = node.y * VIEW_H;
        const isLayoutAnchor = this._anchorId === node.id;
        const isStart = node.type === "start";
        const isSelected = node.id === this._selectedId;
        const r = nodeR;
        const classes = [
          "whatimado-map__node",
          `whatimado-map__node--${options.layer}`,
          isStart ? "is-start" : "",
          node.type === "path" ? "is-roadmap" : "",
          node.type === "mission" ? "is-mission" : "",
          node.type === "task" ? "is-task" : "",
          node.type === "more" ? "is-more" : "",
          node.type === "goal" ? "is-goal" : "",
          node.done ? "is-complete" : "",
          node.waiting ? "is-waiting" : "",
          node.bypassed ? "is-bypassed" : "",
          isLayoutAnchor ? "is-anchor is-primary" : "",
          !isSelected ? "is-support" : "",
          isSelected ? "is-selected" : "",
          spineAlternatePaths && node.type === "path" && !isSelected ? "is-alternate" : "",
          this._focusedId === node.id ? "is-focused" : ""
        ]
          .filter(Boolean)
          .join(" ");

        const titleLines = options.layer === "live" ? nodeMapTitleLines(node) : [];
        const title = titleLines[0] || "";
        const isAlternate = spineAlternatePaths && node.type === "path" && !isSelected;
        const isGoal = node.type === "goal";
        const bodyR = node.type === "more" || isGoal ? r : r;
        const income = isGoal ? annualGoal(node, appStore.location) : null;
        const goalTitle = income ? "Est. income" : "Goal";
        const goalLines = !isGoal ? [] : income
          ? [income.amount, income.basis].filter(Boolean)
          : wrapMapLabel(node.description || node.title || node.label, 15);
        const mobileMap = window.matchMedia("(max-width: 900px)").matches;
        /* Goal destination star: prior 1.5×, then +25%. */
        const goalScale = 1.5 * 1.25;
        const starOuter = r * (mobileMap ? 3.5 : 1.42) * goalScale;
        const starInner = r * (mobileMap ? 1.4 : 0.56) * goalScale;
        const goalStar = isGoal ? starPolygonPoints(cx, cy, starOuter, starInner) : "";
        const kickerText =
          title && node.type === "path" && node.id === branchRootId
            ? "My Paths"
            : title && node.type === "mission"
              ? missionNumberLabel(node.chainIndex ?? 0)
              : "";
        const driftDelay = (index * 0.85) % 5;
        const driftDuration = 9 + (index % 4) * 1.2;
        const styleVars = [
          node.type === "path" && node.accent ? `--node-accent: ${node.accent}` : "",
          `--node-float-delay: ${(index * 0.65) % 3.4}s`,
          `--node-float-duration: ${3.4 + (index % 4) * 0.55}s`
        ]
          .filter(Boolean)
          .join("; ");

        nodeParts.push({
          isAnchor: isLayoutAnchor,
          html: `
        <g class="${classes}" data-node-id="${escapeHtml(node.id)}" data-layer="${options.layer}" data-drift-delay="${driftDelay}" data-drift-duration="${driftDuration}" style="${styleVars}">
          <circle class="whatimado-map__node-hit" cx="${cx}" cy="${cy}" r="${Math.max(r + 16, 30)}" />
          <g class="whatimado-map__node-float">
          <circle class="whatimado-map__node-aura" cx="${cx}" cy="${cy}" r="${r + 4}" />
            <circle class="whatimado-map__node-body" cx="${cx}" cy="${cy}" r="${bodyR}" />
            ${node.type === "more"
              ? `<g class="whatimado-map__plus" aria-hidden="true"><line x1="${cx - r * 0.5}" y1="${cy}" x2="${cx + r * 0.5}" y2="${cy}" /><line x1="${cx}" y1="${cy - r * 0.5}" x2="${cx}" y2="${cy + r * 0.5}" /></g>`
              : ""}
            ${isGoal
              ? `<polygon class="whatimado-map__goal-star" points="${goalStar}" aria-hidden="true" />
            <text class="whatimado-map__goal-title" text-anchor="start"><tspan x="${cx + starOuter + r * 0.4}" y="${cy}">${goalTitle}</tspan></text>
            <text class="whatimado-map__goal-income" text-anchor="middle">${goalLines.map((line, i) =>
              `<tspan x="${cx}" ${i ? 'dy="1.25em"' : `y="${cy + starOuter + r * 1.4}"`}>${escapeHtml(line)}</tspan>`).join("")}</text>`
              : ""}
            ${kickerText
              ? `<text class="whatimado-map__kicker" text-anchor="middle"><tspan x="${cx}" y="${cy}">${escapeHtml(kickerText)}</tspan></text>`
              : ""}
            ${titleLines.length ? `<rect class="whatimado-map__label-hit" x="${cx}" y="${cy}" width="0" height="0" />` : ""}
            ${titleLines.length
              ? `<text class="whatimado-map__label" text-anchor="middle">${titleLines
                  .map(
                    (line, lineIndex) =>
                      `<tspan x="${cx}"${lineIndex ? ' dy="1.15em"' : ` y="${cy}"`}>${escapeHtml(line)}</tspan>`
                  )
                  .join("")}</text>`
              : ""}
            ${node.waiting
              ? `<g class="whatimado-map__badge whatimado-map__badge--waiting" transform="translate(${cx + r * 0.85}, ${cy - r * 0.85})"><circle r="7" /><text y="3" text-anchor="middle">◷</text></g>`
              : ""}
          </g>
        </g>
      `
        });
      });

      nodeParts.sort((a, b) => Number(a.isAnchor) - Number(b.isAnchor));
      parts.push(...nodeParts.map((n) => n.html));
    }

    layer.innerHTML = parts.join("");

    if (!skipNodes && options.layer === "live") {
      this._bindNodeInteractions(layer);
    }

    if (options.layer === "live" || options.edgesOnly) {
      this._refreshDrift();
    }

    if (options.layer === "live") {
      this._applyAnchorStyles();
      const roadmapish = this._liveNodes.some(
        (node) => node.type === "mission" || node.type === "task" || node.type === "path"
      );
      const openHome =
        isOpenHomePhase() ||
        this._liveNodes.every((node) => String(node.id).startsWith("ghost-"));
      /* Roadmap paint: hide seed titles and place once after glide/camera settle. */
      if (roadmapish && !openHome) {
        this._scheduleSettledCallouts({ hideUntil: true });
      } else {
        this._layoutCallouts();
        this._scheduleSettledCallouts({ hideUntil: false });
      }
      this._syncAlternateVisibility();
    }

    if (options.layer === "live" && this._pathPreviewId) {
      const previewId = this._pathPreviewId;
      this._pathPreviewId = null;
      this.setPathPreview(previewId);
    }

    if (options.layer === "live" && this._hoverNodeId) {
      const hoverId = this._hoverNodeId;
      this._hoverNodeId = null;
      this.setNodeHover(hoverId);
    }
  }
}

if (!customElements.get("whatimado-map")) {
  customElements.define("whatimado-map", WhatimadoMap);
}
