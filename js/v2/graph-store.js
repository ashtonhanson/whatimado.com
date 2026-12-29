import { measureCssVarLength } from "./layout/measure-css-var.js";
import { wrapMapLabel } from "./map/callouts.js";
import { branchStepSvg, childOffset } from "./map/spines.js";

/** @typedef {{ id: string, type: "start"|"path"|"mission"|"task"|"action"|"more"|"goal", label: string, x: number, y: number, parentId?: string, title?: string, description?: string, accent?: string, ideaType?: string, tagline?: string, why?: string, cost?: string, timeline?: string, income?: string, done?: boolean, waiting?: boolean, bypassed?: boolean, chainIndex?: number, taskIndex?: number, stageIndex?: number, homeAngle?: number }} GraphNode */
/** @typedef {{ from: string, to: string }} GraphEdge */
/** @typedef {{ id?: string, label: string, title: string, description?: string, type?: string, tagline?: string, why?: string, cost?: string, timeline?: string, income?: string }} AdvisorPath */
export const graphStore = {
  nodes: [],
  edges: [],
  selectedId: null,
  /** @type {number|undefined} */
  focusRotation: undefined,
  /** @type {{ from: number, to: number, chosenId: string }|null} */
  focusSpin: null
};

export function resetGraph() {
  graphStore.nodes = [];
  graphStore.edges = [];
  graphStore.selectedId = null;
  graphStore.focusRotation = undefined;
  graphStore.focusSpin = null;
  possibilityNodes = null;
  possibilityEdges = null;
  branchChosenId = null;
}

/** Snapshot for guest persistence. */
export function serializeGraph() {
  return {
    nodes: graphStore.nodes.map((node) => ({ ...node })),
    edges: graphStore.edges.map((edge) => ({ ...edge })),
    selectedId: graphStore.selectedId
  };
}

/** @param {unknown} graph */
export function hydrateGraph(graph) {
  const source = graph && typeof graph === "object" ? /** @type {{ nodes?: unknown, edges?: unknown, selectedId?: unknown }} */ (graph) : {};
  if (!Array.isArray(source.nodes) || source.nodes.length === 0) {
    resetGraph();
    return;
  }
  graphStore.nodes = source.nodes
    .filter((node) => node && typeof node === "object")
    .map((node) => ({ .../** @type {GraphNode} */ (node) }));
  graphStore.edges = Array.isArray(source.edges)
    ? source.edges
        .filter((edge) => edge && typeof edge === "object")
        .map((edge) => ({ .../** @type {GraphEdge} */ (edge) }))
    : [];
  graphStore.selectedId = typeof source.selectedId === "string" ? source.selectedId : null;
}

/** @param {string} id @param {number} index */
function sanitizePathId(id, index) {
  const base = String(id || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `path-${index + 1}`;
}

const MAP_LABEL_SKIP = new Set([
  "a", "an", "the", "and", "or", "for", "to", "of", "with", "your", "into", "in", "on", "at", "from", "by"
]);

/** One or two words for the node on the map. */
export function shortenMapLabel(value) {
  const words = String(value || "")
    .replace(/[/|]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ""))
    .filter(Boolean);
  if (!words.length) return "";
  const kept = words.filter((word) => !MAP_LABEL_SKIP.has(word.toLowerCase()));
  return (kept.length ? kept : words).slice(0, 2).join(" ");
}

/** Phone map titles stay one short word when two words would run off the screen. */
export function mapNodeLabel(value, { compact = false } = {}) {
  const short = shortenMapLabel(value);
  if (!compact || short.length <= 14) return short;
  return short.split(/\s+/)[0] || short;
}

/** HUD hover accents — distinct hues; yellow reserved for selected state */
export const PATH_ACCENT_PALETTE = ["#3df0de", "#6eb9e8", "#1ec9b8", "#5ce0d4"];

/** @param {number} index */
export function pathAccentForIndex(index) {
  return PATH_ACCENT_PALETTE[index % PATH_ACCENT_PALETTE.length];
}

/** Compact arc above YOU — short connectors, matching the constellation silhouette. */
const PATH_LAYOUT_SLOTS = [
  { x: 0.28, y: 0.52 },
  { x: 0.39, y: 0.38 },
  { x: 0.5, y: 0.28 },
  { x: 0.61, y: 0.38 },
  { x: 0.72, y: 0.52 },
  { x: 0.5, y: 0.44 }
];

export const MAX_PATH_NODES = PATH_LAYOUT_SLOTS.length;

/**
 * Spread possibility paths across an arc so a title beside one node clears the next.
 * @param {number} index
 * @param {number} count
 */
function pathFanSlot(index, count) {
  const n = Math.max(1, Math.min(MAX_PATH_NODES, count));
  if (n === 1) return { x: 0.5, y: 0.28 };
  const t = Math.max(0, Math.min(1, index / (n - 1)));
  return {
    x: 0.14 + t * 0.72,
    y: 0.52 - Math.sin(t * Math.PI) * 0.28
  };
}

/** @param {GraphNode[]} nodes */
function placePathFan(nodes) {
  const paths = nodes.filter((node) => node.type === "path");
  paths.forEach((node, index) => {
    const slot = pathFanSlot(index, paths.length);
    node.x = slot.x;
    node.y = slot.y;
  });
}

/** @param {AdvisorPath} path @param {number} index @param {number} [count] */
function pathNodeFromAdvisor(path, index, count = index + 1) {
  const slot = pathFanSlot(index, count);
  const title = String(path.title || path.label || `Path ${index + 1}`).trim();
  const tagline = String(path.tagline || path.description || "").trim();
  return {
    id: sanitizePathId(path.id, index),
    type: "path",
    label: shortenMapLabel(path.label || title, 14),
    title,
    description: tagline,
    ideaType: String(path.type || "").trim(),
    tagline,
    why: String(path.why || "").trim(),
    cost: String(path.cost || "").trim(),
    timeline: String(path.timeline || "").trim(),
    income: String(path.income || "").trim(),
    x: slot.x,
    y: slot.y,
    parentId: "start",
    accent: pathAccentForIndex(index)
  };
}

/**
 * Populate live graph from advisor path proposals.
 * @param {AdvisorPath[]} paths
 * @param {{ keepSelectedId?: string | null }} [options]
 */
export function loadAdvisorPaths(paths, options = {}) {
  const trimmed = paths.slice(0, MAX_PATH_NODES);
  /** @type {GraphNode[]} */
  const nodes = [{ id: "start", type: "start", label: "You", x: 0.5, y: 0.7 }];
  /** @type {GraphEdge[]} */
  const edges = [];
  const used = new Set(["start"]);

  trimmed.forEach((path, index) => {
    const node = pathNodeFromAdvisor(path, index, trimmed.length);
    let id = node.id;
    if (used.has(id)) id = sanitizePathId(`${id}-${index + 1}`, index);
    used.add(id);
    node.id = id;
    nodes.push(node);
    edges.push({ from: "start", to: id });
  });

  possibilityNodes = null;
  possibilityEdges = null;
  graphStore.nodes = nodes;
  graphStore.edges = edges;
  placePathFan(graphStore.nodes);
  const keep = options.keepSelectedId;
  graphStore.selectedId = keep && nodes.some((node) => node.id === keep) ? keep : null;
}

/**
 * Append extra path nodes without rebuilding the rest of the map.
 * @param {AdvisorPath[]} paths
 */
export function appendAdvisorPaths(paths) {
  const nodes = possibilityNodes || graphStore.nodes;
  const edges = possibilityEdges || graphStore.edges;
  const existingPaths = nodes.filter((node) => node.type === "path");
  const startIndex = existingPaths.length;
  const room = MAX_PATH_NODES - startIndex;
  if (room <= 0) return [];

  const used = new Set(nodes.map((node) => node.id));
  /** @type {GraphNode[]} */
  const added = [];

  paths.slice(0, room).forEach((path, offset) => {
    const index = startIndex + offset;
    const node = pathNodeFromAdvisor(path, index, startIndex + Math.min(room, paths.length));
    let id = node.id;
    if (used.has(id)) id = sanitizePathId(`${id}-${index + 1}`, index);
    used.add(id);
    node.id = id;
    nodes.push(node);
    edges.push({ from: "start", to: id });
    added.push(node);
  });

  placePathFan(nodes);
  if (possibilityNodes && branchChosenId && added.length) showRoadmapBranch(branchChosenId);
  return added;
}

/** Placeholder possibility nodes for scaffold demo */
export function seedPossibilityNodes() {
  graphStore.nodes = [
    { id: "start", type: "start", label: "You", x: 0.5, y: 0.82 },
    {
      id: "path-a",
      type: "path",
      label: "Rebuild",
      x: 0.22,
      y: 0.35,
      parentId: "start",
      accent: pathAccentForIndex(0)
    },
    {
      id: "path-b",
      type: "path",
      label: "Train",
      x: 0.5,
      y: 0.2,
      parentId: "start",
      accent: pathAccentForIndex(1)
    },
    {
      id: "path-c",
      type: "path",
      label: "Freelance",
      x: 0.78,
      y: 0.35,
      parentId: "start",
      accent: pathAccentForIndex(2)
    }
  ];
  graphStore.edges = [
    { from: "start", to: "path-a" },
    { from: "start", to: "path-b" },
    { from: "start", to: "path-c" }
  ];
  graphStore.selectedId = null;
}

/** Ambient ghost map — generic roadmap silhouette on first load */
export const GHOST_GRAPH = {
  nodes: [
    { id: "ghost-start", type: "start", label: "You", x: 0.5, y: 0.82 },
    { id: "ghost-stabilize", type: "path", label: "Stabilize", x: 0.16, y: 0.52 },
    { id: "ghost-skills", type: "path", label: "Skills", x: 0.35, y: 0.28 },
    { id: "ghost-train", type: "path", label: "Train", x: 0.65, y: 0.28 },
    { id: "ghost-explore", type: "path", label: "Explore", x: 0.84, y: 0.52 },
    { id: "ghost-mission", type: "mission", label: "Next step", x: 0.5, y: 0.08 }
  ],
  edges: [
    { from: "ghost-start", to: "ghost-stabilize" },
    { from: "ghost-start", to: "ghost-skills" },
    { from: "ghost-start", to: "ghost-train" },
    { from: "ghost-start", to: "ghost-explore" },
    { from: "ghost-skills", to: "ghost-mission" },
    { from: "ghost-train", to: "ghost-mission" }
  ]
};

/**
 * Phone landing: widen You's fan so spokes read longer and titles land on their
 * own dots. Keep the same vertical span as desktop so open-home zoom does not
 * shrink the whole constellation.
 */
export function getGhostGraph() {
  const mobile =
    typeof window !== "undefined" && window.matchMedia("(max-width: 900px)").matches;
  if (!mobile) return GHOST_GRAPH;
  return {
    nodes: [
      { id: "ghost-start", type: "start", label: "You", x: 0.5, y: 0.82 },
      { id: "ghost-stabilize", type: "path", label: "Stabilize", x: 0.03, y: 0.5 },
      { id: "ghost-skills", type: "path", label: "Skills", x: 0.18, y: 0.26 },
      { id: "ghost-train", type: "path", label: "Train", x: 0.82, y: 0.26 },
      { id: "ghost-explore", type: "path", label: "Explore", x: 0.97, y: 0.5 },
      { id: "ghost-mission", type: "mission", label: "Next step", x: 0.5, y: 0.08 }
    ],
    edges: GHOST_GRAPH.edges
  };
}

/** @param {string} id */
export function selectGraphNode(id) {
  graphStore.selectedId = id;
}

/** Possibility constellation, kept while a roadmap branch is on screen. */
let possibilityNodes = null;
let possibilityEdges = null;
/** @type {string|null} */
let branchChosenId = null;

export const ROADMAP_MORE_ID = "roadmap-more";
export const ROADMAP_GOAL_ID = "roadmap-goal";

function rememberPossibilities() {
  if (possibilityNodes) return;
  possibilityNodes = graphStore.nodes.map((node) => ({ ...node }));
  possibilityEdges = graphStore.edges.map((edge) => ({ ...edge }));
}

export function restorePossibilityMap() {
  if (!possibilityNodes) return;
  graphStore.nodes = possibilityNodes.map((node) => ({ ...node }));
  graphStore.edges = possibilityEdges.map((edge) => ({ ...edge }));
  possibilityNodes = null;
  possibilityEdges = null;
  branchChosenId = null;
}

/** When linked, the selected roadmap is the left-to-right spoke and the map can spin to it. */
export let roadmapFocusLinked = true;

/**
 * After a roadmap is confirmed, the chosen roadmap stays on the horizontal line.
 * The other roadmaps hang in a vertical stack above that line, greyed out.
 */
export let spineAlternatePaths = false;

/** @param {boolean} on */
export function setSpineAlternatePaths(on) {
  spineAlternatePaths = Boolean(on);
  return spineAlternatePaths;
}

/** @param {boolean} linked */
export function setRoadmapFocusLinked(linked) {
  roadmapFocusLinked = Boolean(linked);
  return roadmapFocusLinked;
}

/** Extra spokes so a single chosen roadmap never collapses into one line. */
const EXPLORE_OPTIONS = [
  { id: "option-settings", label: "Settings" },
  { id: "option-notes", label: "Notes" },
  { id: "option-roadmaps", label: "My Paths" }
];

/** You on the left, selected spoke pointing right, in SVG units of the 800×240 map. */
const MAP_W = 800;
const MAP_H = 240;
const YOU_LINKED = { x: 200, y: 168 };
const MISSION_STEP = 34;
const TASK_STACK_STEP = 30;
const MAP_LABEL_FONT = "500 26px sans-serif";
/** Screen length of every line that leaves You, so each title stays with its own dot after the map is fitted. */
const SPOKE_SCREEN_PX = { mobile: 108, desktop: 156 };

/** @returns {boolean} */
function isMobileMapLayout() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 900px)").matches;
}

/** @returns {number} */
function mapStageWidthPx() {
  return typeof window !== "undefined" ? Math.min(Math.max(window.innerWidth || 800, 320), 960) * 0.94 : 720;
}

/** @returns {number} */
function mapPxPerUnit() {
  return mapStageWidthPx() / MAP_W;
}

/**
 * Painted SVG scale of the live map stage. Desktop chat is wider than the
 * 960px layout cap, so spacing that used the cap drew the nodes too far apart.
 * @returns {number}
 */
function layoutPxPerUnit() {
  if (typeof document === "undefined") return mapPxPerUnit();
  const stage = document.querySelector(".whatimado-map__stage");
  const width = stage?.getBoundingClientRect?.().width;
  if (width > 40) return width / MAP_W;
  return mapPxPerUnit();
}

/** Screen pixels per SVG unit at the default roadmap camera. */
function layoutScreenScale() {
  return Math.max(0.2, layoutPxPerUnit() * mapLayoutZoom());
}

/** Spokes added beside Settings, including Analytics. */
let extraExploreOptions = [];

/** @param {Array<{ id: string, label: string }>} options */
export function setExtraExploreOptions(options) {
  extraExploreOptions = Array.isArray(options) ? options.filter((option) => option?.id && option?.label) : [];
  return extraExploreOptions;
}

/** @returns {number} */
function taskLabelLinePx() {
  return measureCssVarLength("--v2-map-task-label-line-h") || 17.5;
}

/** @returns {number} Painted node radius in SVG units. */
function nodeRadiusSvg() {
  if (typeof document === "undefined") return 17;
  const lg = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--v2-map-node-lg"));
  return Number.isFinite(lg) && lg > 0 ? lg : 17;
}

/**
 * How many lines this title will paint. The map caps a title at two lines.
 * @param {string} text
 */
function titleLineCount(text) {
  return Math.max(1, wrapMapLabel(text).length);
}

/**
 * One step for every child in a column. Roadmap columns and mission columns
 * call this with their own titles, so a wrapped title only lengthens its column.
 * @param {string[]} titles
 */
function stepForTitles(titles, { singleLine = false } = {}) {
  const mobile = isMobileMapLayout();
  const lineCount =
    singleLine || mobile
      ? 1
      : (titles || []).reduce((max, title) => Math.max(max, titleLineCount(title)), 1);
  return branchStepSvg({
    lineCount,
    linePx: taskLabelLinePx(),
    pxPerUnit: mapPxPerUnit() * 0.5,
    nodeRadius: nodeRadiusSvg(),
    minStep: mobile ? 16 : 28,
    air: mobile ? 0.35 : 1.2
  });
}

/**
 * Vertical step for a linked roadmap or mission column.
 * Titles sit beside those dots, so the gap only needs the painted node and one title line.
 * @returns {number}
 */
function linkedColumnStep() {
  const mobile = isMobileMapLayout();
  const scale = layoutScreenScale();
  const nodePx = nodeRadiusSvg() * 2 * scale;
  const titlePx = mobile ? 20 : 22;
  const gapPx = Math.max(nodePx, titlePx) + (mobile ? 12 : 14);
  return Math.max(mobile ? 16 : 22, gapPx / scale);
}

/**
 * SVG length that paints as `px` at the default roadmap camera.
 * @returns {number}
 */
function youSpokeRadius() {
  const mobile = isMobileMapLayout();
  const px = mobile ? SPOKE_SCREEN_PX.mobile : SPOKE_SCREEN_PX.desktop;
  const unit = layoutScreenScale();
  if (!(unit > 0)) return px;
  const radius = px / unit;
  if (!mobile) return radius;
  /* Analytics is the leftmost linked spoke (~215°). Past this length its dot leaves the map and the title detaches. */
  const leftCos = Math.cos((215 * Math.PI) / 180);
  const maxRadius = (YOU_LINKED.x - 28) / -leftCos;
  return Math.min(radius, maxRadius);
}

/** Phone option spokes reach a little past the cap so the Settings title clears its neighbours. */
const MOBILE_OPTION_SPOKE_PUSH = 1.06;

/** Settings, Analytics, Notes, and My Paths sit further from You than the chosen path. */
function optionSpokeRadius() {
  const base = youSpokeRadius();
  if (!isMobileMapLayout()) return base * 1.08;
  const unit = layoutScreenScale();
  const wanted = unit > 0 ? 108 / unit : base * 1.45;
  const leftCos = Math.cos((215 * Math.PI) / 180);
  const maxRadius = (YOU_LINKED.x + 48) / -leftCos;
  return Math.min(Math.max(base, wanted), maxRadius) * MOBILE_OPTION_SPOKE_PUSH;
}

/**
 * @param {Record<string, number>} degrees Angle from You, counterclockwise from pointing right.
 * @param {number} radius
 * @returns {Record<string, { dx: number, dy: number }>}
 */
function optionRing(degrees, radius) {
  return Object.fromEntries(
    Object.entries(degrees).map(([id, deg]) => {
      const rad = (deg * Math.PI) / 180;
      return [id, { dx: Math.cos(rad) * radius, dy: -Math.sin(rad) * radius }];
    })
  );
}

/** The selected roadmap runs right, so the options arc ~60° apart over You — titles stay readable. */
const LINKED_OPTION_DEGREES = {
  "option-analytics": 220,
  "option-settings": 160,
  "option-notes": 100,
  "option-roadmaps": 45
};
const OPTION_OFFSETS = [
  { dx: -175, dy: -90 },
  { dx: -40, dy: -86 },
  { dx: 110, dy: -78 }
];

/**
 * Unlinked: You at the bottom center, the selected roadmap straight above,
 * options fanned to the left, other roadmaps stacked in a column on the right.
 */
const YOU_UNLINKED = { x: 400, y: 182 };
const UNLINKED_PLUS = { dx: 44, dy: -82 };
const UNLINKED_MISSION_STEP = 32;
/** The column's lowest roadmap sits here; earlier roadmaps move up as new ones slot in beneath. */
const UNLINKED_COLUMN = { dx: 160, dy: 0 };
/** The column's top stays this far under the selected roadmap so its line clears the plus. */
const UNLINKED_COLUMN_PLUS_CLEAR = 40;
/** The selected roadmap holds straight up, so the options fan out ~40° apart on the left. */
const UNLINKED_OPTION_DEGREES = {
  "option-analytics": 95,
  "option-settings": 135,
  "option-notes": 175,
  "option-roadmaps": 215
};

/** 1 fits the three-quarter gap. Top and bottom snaps use the larger spread. */
export let mapSpread = 1;

/** @param {number} spread */
export function setMapSpread(spread) {
  mapSpread = Math.max(1, Math.min(1.7, spread));
  return mapSpread;
}

/** @type {Map<string, number>} */
const homeAngles = new Map();

/**
 * @param {string} id
 * @param {number} index
 * @param {number} count
 */
function angleFor(id, index, count) {
  if (!homeAngles.has(id)) {
    homeAngles.set(id, count <= 1 ? 0 : (index / count) * Math.PI * 2);
  }
  return homeAngles.get(id) || 0;
}

/**
 * You sits on the horizontal roadmap. The chosen path runs to the right.
 * Other roadmaps drop in one column under that chosen node.
 * Settings, notes, and the rest stay on a wider arc above You.
 * @param {GraphNode[]} nodes
 * @param {number} rotation
 * @param {string} chosenId
 */
/** Horizontal milestone nodes (stage headers), not tasks. */
function milestoneChain(nodes) {
  return nodes
    .filter((node) => node.type === "mission")
    .sort((a, b) => (a.chainIndex ?? 0) - (b.chainIndex ?? 0));
}

/**
 * @param {GraphNode[]} nodes
 * @param {string} milestoneId
 */
function tasksForMilestone(nodes, milestoneId) {
  return nodes
    .filter((node) => node.type === "task" && node.parentId === milestoneId)
    .sort((a, b) => (a.taskIndex ?? 0) - (b.taskIndex ?? 0));
}

/**
 * @param {string} text
 */
function measureTitlePx(text, maxLine = 18) {
  const lines = wrapMapLabel(text || "", maxLine);
  const label = lines.reduce((best, line) => (line.length > best.length ? line : best), "").toUpperCase();
  if (typeof document === "undefined") return label.length * 7;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return label.length * 7;
  ctx.font = MAP_LABEL_FONT;
  return ctx.measureText(label).width + label.length * 0.5;
}

/**
 * Screen-sized title width → spacing between milestone columns (SVG units).
 * @param {GraphNode[]} milestones
 * @param {GraphNode[]} nodes
 */
function paintedMapTitle(text, type = "") {
  const mobile = isMobileMapLayout();
  if (type === "task" || (mobile && type === "path")) {
    const short = mapNodeLabel(text || "", { compact: mobile });
    /* Phone roadmap titles paint as one word so they clear the mission tasks beside them. */
    return mobile && type === "path" && short.length > 10 ? short.split(/\s+/)[0] || short : short;
  }
  return mapNodeLabel(text || "", { compact: mobile });
}

/** Width of the title the map actually paints, at the default 20px label size. */
function measurePaintedTitlePx(text) {
  const label = String(text || "").toUpperCase();
  if (!label) return 0;
  if (typeof document === "undefined") return label.length * 11;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return label.length * 11;
  ctx.font = "600 20px Montserrat, sans-serif";
  return ctx.measureText(label).width + label.length * 0.8;
}

function linkedMilestoneStep(milestones, nodes, extraTitles = []) {
  let maxTitlePx = 0;
  for (const title of extraTitles) maxTitlePx = Math.max(maxTitlePx, measurePaintedTitlePx(title));
  for (const milestone of milestones) {
    for (const task of tasksForMilestone(nodes, milestone.id)) {
      maxTitlePx = Math.max(maxTitlePx, measurePaintedTitlePx(paintedMapTitle(task.title || task.label || "", "task")));
    }
  }
  /* Mission titles sit centered above their dots, so neighbors share the gap half and half. */
  let maxMissionPx = 0;
  for (const milestone of milestones) {
    maxMissionPx = Math.max(
      maxMissionPx,
      measurePaintedTitlePx(paintedMapTitle(milestone.title || milestone.label || "", "mission"))
    );
  }
  const unit = layoutPxPerUnit();
  const zoom = mapLayoutZoom();
  const radiusPx = nodeRadiusSvg() * unit * zoom;
  /* Leave just enough air for a right-side task title to clear the next column. */
  const titleAir = isMobileMapLayout() ? 10 : 16;
  const gapPx = Math.max(radiusPx + 8 + maxTitlePx + titleAir + radiusPx, maxMissionPx + (isMobileMapLayout() ? 12 : 20));
  return Math.max(MISSION_STEP, gapPx / (unit * zoom));
}

/**
 * The smallest zoom the roadmap fit uses. Titles keep a fixed screen size,
 * so columns are spaced for this zoom and the fit never goes below it.
 * @returns {number}
 */
export function mapLayoutZoom() {
  return isMobileMapLayout() ? 0.44 : 0.42;
}

/**
 * The first mission uses the same column step, widened when an alternate roadmap
 * title beside that column is longer than the task titles.
 * @param {GraphNode[]} pathSiblings
 * @param {number} milestoneStep
 * @param {GraphNode[]} nodes
 * @param {GraphNode[]} milestones
 */
function linkedFirstMilestoneStep(pathSiblings, milestoneStep, nodes, milestones, chosenTitle = "") {
  const titles = pathSiblings.map((node) => paintedMapTitle(node.title || node.label || "", "path"));
  if (chosenTitle) titles.push(paintedMapTitle(chosenTitle, "path"));
  return Math.max(milestoneStep, linkedMilestoneStep(milestones, nodes, titles));
}

/**
 * @param {GraphNode[]} nodes
 * @param {GraphNode[]} milestones
 */
export function placeLinkedBranch(nodes, rotation, chosenId) {
  const spread = mapSpread;
  const originX = YOU_LINKED.x;
  const satellites = nodes.filter((node) => node.type !== "start" && node.type !== "more" && node.type !== "goal" && node.id !== chosenId);
  const pathSiblings = satellites.filter((node) => node.type === "path");
  const milestones = milestoneChain(satellites);
  const tasks = satellites.filter((node) => node.type === "task");
  const spoke = youSpokeRadius();
  const linkedOffsets = optionRing(LINKED_OPTION_DEGREES, optionSpokeRadius());
  const orbit = satellites.filter(
    (node) =>
      !pathSiblings.includes(node) &&
      !milestones.includes(node) &&
      !tasks.includes(node) &&
      !linkedOffsets[node.id]
  );
  const chosenNode = nodes.find((node) => node.id === chosenId);
  const milestoneStep = linkedMilestoneStep(milestones, nodes);
  const firstStep = linkedFirstMilestoneStep(
    pathSiblings,
    milestoneStep,
    nodes,
    milestones,
    chosenNode?.title || chosenNode?.label || ""
  );
  const mobile = isMobileMapLayout();
  /* You → selected path stays near the You spokes. Unused-path titles only widen the first mission gap. */
  const chosenReach = (milestones.length ? Math.max(spoke, mobile ? 36 : 52) : spoke) * (mobile ? 0.92 : 1);
  const chosenDist = chosenReach * spread;
  const firstMissionStep = Math.max(milestoneStep, firstStep);
  /** @param {number} index */
  const milestoneDist = (index) =>
    chosenDist + (firstMissionStep + milestoneStep * index) * spread;
  const lastDist = milestones.length ? milestoneDist(milestones.length - 1) : chosenDist;
  const plusScreen = mobile ? 12 : 18;
  const plusGap = milestones.length ? milestoneStep : plusScreen / layoutScreenScale();
  const plusDist = lastDist + plusGap * spread;
  /* Sit just past the plus so the star stays in the current camera. */
  const goalDist = plusDist + plusGap * 0.32 * spread;
  const originY = YOU_LINKED.y;
  const columnStep = linkedColumnStep();
  const siblingStep = linkedColumnStep();
  const chosenX = originX + Math.cos(rotation) * chosenDist;
  const chosenY = originY + Math.sin(rotation) * chosenDist;

  nodes.forEach((node) => {
    if (node.type === "start") {
      node.x = originX / MAP_W;
      node.y = originY / MAP_H;
      return;
    }
    if (node.id === chosenId) {
      node.x = chosenX / MAP_W;
      node.y = chosenY / MAP_H;
      return;
    }
    if (node.type === "more") {
      node.x = (originX + Math.cos(rotation) * plusDist) / MAP_W;
      node.y = (originY + Math.sin(rotation) * plusDist) / MAP_H;
      return;
    }
    if (node.type === "goal") {
      node.x = (originX + Math.cos(rotation) * goalDist) / MAP_W;
      node.y = (originY + Math.sin(rotation) * goalDist) / MAP_H;
      return;
    }
    const milestoneIndex = milestones.findIndex((entry) => entry.id === node.id);
    if (milestoneIndex >= 0) {
      const dist = milestoneDist(milestoneIndex);
      node.x = (originX + Math.cos(rotation) * dist) / MAP_W;
      node.y = (originY + Math.sin(rotation) * dist) / MAP_H;
      return;
    }
    if (node.type === "task" && node.parentId) {
      const parent = milestones.find((entry) => entry.id === node.parentId);
      const parentDist = milestoneDist(parent != null ? milestones.findIndex((entry) => entry.id === parent.id) : 0);
      const mx = originX + Math.cos(rotation) * parentDist;
      const my = originY + Math.sin(rotation) * parentDist;
      const perpX = -Math.sin(rotation);
      const perpY = Math.cos(rotation);
      const stack = childOffset(node.taskIndex ?? 0, columnStep) * spread;
      node.x = (mx + perpX * stack) / MAP_W;
      node.y = (my + perpY * stack) / MAP_H;
      return;
    }
    const siblingIndex = pathSiblings.findIndex((entry) => entry.id === node.id);
    if (siblingIndex >= 0) {
      node.x = chosenX / MAP_W;
      node.y = (chosenY + childOffset(siblingIndex, siblingStep) * spread) / MAP_H;
      return;
    }
    const index = Math.max(0, orbit.findIndex((entry) => entry.id === node.id));
    const slot = linkedOffsets[node.id] || OPTION_OFFSETS[index % OPTION_OFFSETS.length];
    node.x = (originX + slot.dx * spread) / MAP_W;
    node.y = (originY + slot.dy * spread) / MAP_H;
  });
}

/**
 * @param {GraphNode[]} nodes
 * @param {string} chosenId
 */
export function placeUnlinkedBranch(nodes, chosenId) {
  const { x: youX, y: youY } = YOU_UNLINKED;
  const satellites = nodes.filter((node) => node.type !== "start" && node.type !== "more" && node.type !== "goal" && node.id !== chosenId);
  const column = satellites.filter((node) => node.type === "path");
  const milestones = milestoneChain(satellites);
  const tasks = satellites.filter((node) => node.type === "task");
  const spoke = youSpokeRadius();
  const unlinkedOffsets = optionRing(UNLINKED_OPTION_DEGREES, optionSpokeRadius());
  const chosenSlot = { dx: 0, dy: -spoke };
  const extras = satellites.filter(
    (node) =>
      !column.includes(node) &&
      !milestones.includes(node) &&
      !tasks.includes(node) &&
      !unlinkedOffsets[node.id]
  );
  const milestoneStep = Math.max(UNLINKED_MISSION_STEP, linkedMilestoneStep(milestones, nodes, column.map((node) => node.title || node.label || "")) * 0.85);
  const columnGap = stepForTitles(column.map((node) => paintedMapTitle(node.title || node.label || "", "path")), { singleLine: true });
  const taskGap = stepForTitles([], { singleLine: true });
  const columnTop = chosenSlot.dy + UNLINKED_COLUMN_PLUS_CLEAR;

  nodes.forEach((node) => {
    /** @type {{ dx: number, dy: number }} */
    let slot;
    if (node.type === "start") slot = { dx: 0, dy: 0 };
    else if (node.id === chosenId) slot = chosenSlot;
    else if (node.type === "more") {
      slot = {
        dx: chosenSlot.dx + milestoneStep * (milestones.length + 1) + 8,
        dy: chosenSlot.dy
      };
    } else if (node.type === "goal") {
      slot = {
        dx: chosenSlot.dx + milestoneStep * (milestones.length + 1) + 30,
        dy: chosenSlot.dy
      };
    } else if (milestones.includes(node)) {
      const milestoneIndex = milestones.findIndex((entry) => entry.id === node.id);
      slot = { dx: chosenSlot.dx + milestoneStep * (milestoneIndex + 1), dy: chosenSlot.dy };
    } else if (node.type === "task" && node.parentId) {
      const parent = milestones.find((entry) => entry.id === node.parentId);
      const milestoneIndex = parent ? milestones.findIndex((entry) => entry.id === parent.id) : 0;
      slot = {
        dx: chosenSlot.dx + milestoneStep * (milestoneIndex + 1),
        dy: chosenSlot.dy + childOffset(node.taskIndex ?? 0, taskGap)
      };
    }
    else if (column.includes(node)) {
      slot = { dx: UNLINKED_COLUMN.dx, dy: columnTop + columnGap * column.indexOf(node) };
    } else if (unlinkedOffsets[node.id]) slot = unlinkedOffsets[node.id];
    else slot = { dx: -110 - 50 * extras.indexOf(node), dy: -100 };
    node.x = (youX + slot.dx) / MAP_W;
    node.y = (youY + slot.dy) / MAP_H;
  });
}

/** Re-place the linked figure after the prompt frame moves. */
export function relayoutLinkedSpread() {
  if (!roadmapFocusLinked) return false;
  const chosen =
    graphStore.nodes.find((node) => node.type === "path" && node.id === graphStore.selectedId) ||
    graphStore.nodes.find((node) => node.type === "path");
  if (!chosen) return false;
  placeLinkedBranch(graphStore.nodes, graphStore.focusRotation || 0, chosen.id);
  return true;
}

/**
 * Linked: You on the left, selected roadmap to the right, other options around You.
 * Unlinked: selected roadmap above You, options to the left, other roadmaps in a right column.
 * @param {string} pathId
 * @param {Array<{ missions?: { id?: string, title?: string, done?: boolean, waiting?: boolean }[] }>} [stages]
 */
export function showRoadmapBranch(pathId, stages = null) {
  rememberPossibilities();
  const source = possibilityNodes || graphStore.nodes;
  const paths = source.filter((node) => node.type === "path");
  const chosenSource = paths.find((node) => node.id === pathId) || paths[0];
  if (!chosenSource) return;
  branchChosenId = chosenSource.id;

  /** @type {GraphNode[]} */
  const spokes = [chosenSource];
  paths.forEach((node) => {
    if (node.id !== chosenSource.id) spokes.push(node);
  });
  [...EXPLORE_OPTIONS, ...extraExploreOptions].forEach((option) => {
    if (spokes.some((node) => node.id === option.id)) return;
    spokes.push({
      id: option.id,
      type: "action",
      label: option.label,
      title: option.label
    });
  });

  const ordered = [...spokes].sort((a, b) => a.id.localeCompare(b.id));
  ordered.forEach((node, index) => {
    node.homeAngle = angleFor(node.id, index, ordered.length);
  });

  /** @type {GraphNode[]} */
  const nodes = [{ id: "start", type: "start", label: "You", title: "You", x: 0.5, y: 0.76 }];
  /** @type {GraphEdge[]} */
  const edges = [];
  spokes.forEach((node) => {
    nodes.push({ ...node });
    edges.push({ from: "start", to: node.id });
  });

  if (spineAlternatePaths) {
    const alternates = nodes.filter((node) => node.type === "path" && node.id !== chosenSource.id);
    for (let index = edges.length - 1; index >= 0; index -= 1) {
      const edge = edges[index];
      if (edge.from === "start" && alternates.some((node) => node.id === edge.to)) edges.splice(index, 1);
    }
    alternates.forEach((node, index) => {
      const from = index === 0 ? chosenSource.id : alternates[index - 1].id;
      edges.push({ from, to: node.id });
    });
  }

  let attachId = chosenSource.id;
  if (Array.isArray(stages) && stages.length) {
    stages.slice(0, 8).forEach((stage, stageIndex) => {
      const milestoneId = `milestone-${stageIndex}`;
      const stageTitle = String(stage.label || `Stage ${stageIndex + 1}`).trim();
      nodes.push({
        id: milestoneId,
        type: "mission",
        label: shortenMapLabel(stageTitle) || `Stage ${stageIndex + 1}`,
        title: stageTitle,
        chainIndex: stageIndex,
        stageIndex,
        parentId: attachId
      });
      edges.push({ from: attachId, to: milestoneId });
      attachId = milestoneId;

      (stage.missions || []).slice(0, 8).forEach((mission, taskIndex) => {
        const id = String(mission.id || `mission-${stageIndex}-${taskIndex}`).slice(0, 64);
        const title = String(mission.title || "Task").trim();
        nodes.push({
          id,
          type: "task",
          label: shortenMapLabel(title) || `Task ${taskIndex + 1}`,
          title,
          done: Boolean(mission.done),
          waiting: Boolean(mission.waiting),
          bypassed: Boolean(mission.bypassed) && !mission.done,
          chainIndex: stageIndex,
          taskIndex,
          stageIndex,
          parentId: milestoneId
        });
        edges.push({ from: milestoneId, to: id });
      });
    });
  }

  const chosen = nodes.find((node) => node.id === chosenSource.id);
  if (chosen) {
    nodes.push({
      id: ROADMAP_MORE_ID,
      type: "more",
      label: "+",
      title: "+",
      x: chosen.x,
      y: chosen.y - 0.16,
      homeAngle: chosen.homeAngle
    });
    edges.push({ from: attachId, to: ROADMAP_MORE_ID });
    const goalTitle = String(chosenSource.title || chosenSource.label || "Goal").trim() || "Goal";
    nodes.push({
      id: ROADMAP_GOAL_ID,
      type: "goal",
      label: goalTitle,
      title: goalTitle,
      ideaType: chosenSource.ideaType,
      description: String(stages?.at(-1)?.label || goalTitle).trim(),
      income: String(chosenSource.income || "").trim(),
      x: chosen.x,
      y: chosen.y - 0.28,
      homeAngle: chosen.homeAngle
    });
    edges.push({ from: ROADMAP_MORE_ID, to: ROADMAP_GOAL_ID });
  }

  const target = 0;
  const from = Number.isFinite(graphStore.focusRotation) ? graphStore.focusRotation : 0;
  let delta = target - from;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const to = from + delta;
  graphStore.focusSpin = roadmapFocusLinked && Math.abs(delta) > 0.04 ? { from, to, chosenId: chosenSource.id } : null;
  if (roadmapFocusLinked) {
    placeLinkedBranch(nodes, to, chosenSource.id);
    graphStore.focusRotation = to;
  } else {
    placeUnlinkedBranch(nodes, chosenSource.id);
  }

  graphStore.nodes = nodes;
  graphStore.edges = edges;
}
