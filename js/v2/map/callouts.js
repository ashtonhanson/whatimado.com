/**
 * Mission order on the roadmap, starting at 1. These are stages, not tasks.
 * @param {number} orderIndex
 */
export function missionNumberLabel(orderIndex) {
  const index = Number.isFinite(Number(orderIndex)) ? Math.max(0, Math.floor(Number(orderIndex))) : 0;
  return `Mission ${index + 1}`;
}

/**
 * Split a long map title onto a second line. Short titles stay one line.
 * @param {string} text
 * @returns {string[]}
 */
export function wrapMapLabel(text, maxLine = 18) {
  const full = String(text || "").trim();
  const limit = Math.max(8, maxLine);
  if (full.length <= limit) return full ? [full] : [];
  const mid = full.length / 2;
  let split = -1;
  let best = Infinity;
  for (let i = 4; i <= full.length - 4; i += 1) {
    if (full[i] !== " ") continue;
    const dist = Math.abs(i - mid);
    if (dist < best) {
      best = dist;
      split = i;
    }
  }
  if (split < 0) return [full.slice(0, limit), full.slice(limit, limit * 2)].filter(Boolean);
  return [full.slice(0, split).trim(), full.slice(split + 1).trim()].filter(Boolean).slice(0, 2);
}

/**
 * Homepage constellation: titles never overlap. Prefer centered above each dot
 * (desktop + mobile landing). Optional side flips remain for non-aboveOnly callers.
 * @param {Array<{ kind?: string, kicker?: unknown, nx: number, ny: number, nr?: number, w: number, h: number, left: number, top: number, side?: string, descent?: number, hidden?: boolean }>} items
 * @param {Array<{ nx: number, ny: number, nr: number }>} dots
 * @param {{ left: number, right: number, top?: number, bottom?: number } | null} [bounds]
 * @param {number} [gap]
 * @param {Array<{ left: number, right: number, top: number, bottom: number }>} [obstacles] Screen chrome titles must not cover.
 * @param {number} [drift] Vertical px each dot (and its title) bobs on its own idle float.
 * @param {{ aboveOnly?: boolean }} [options] Landing page: keep every title above its node.
 */
export function separateHomeTitles(items, dots, bounds = null, gap = 5, obstacles = [], drift = 0, { aboveOnly = false } = {}) {
  if (!items.length) return;
  const cx = items.reduce((sum, item) => sum + item.nx, 0) / items.length;
  const rank = (item) => (item.kind === "start" ? 0 : item.kicker ? 1 : 2);
  /* aboveOnly: seat outer fan titles first so Skills/Train nudge around Mission, not hide Stabilize/Explore. */
  const order = [...items].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (aboveOnly ? Math.abs(b.nx - cx) - Math.abs(a.nx - cx) : Math.abs(a.nx - cx) - Math.abs(b.nx - cx))
  );
  const pad = 3;
  /* Neighbors float out of phase, so vertical clearance also covers the full bob. */
  const padY = pad + Math.max(0, drift);
  const touches = (a, b) =>
    a.left < b.right + pad && b.left < a.right + pad && a.top < b.bottom + padY && b.top < a.bottom + padY;
  /* Earlier passes clamp titles flush to the edge, so allow sub-pixel rounding there. */
  const slack = 1;
  const inBounds = (box) =>
    !bounds ||
    (box.left >= bounds.left - slack &&
      box.right <= bounds.right + slack &&
      (bounds.top == null || box.top >= bounds.top - slack) &&
      (bounds.bottom == null || box.bottom <= bounds.bottom + slack));
  /** @type {Array<{ left: number, right: number, top: number, bottom: number }>} */
  const placed = [...obstacles];
  for (const item of order) {
    item.hidden = false;
    const nr = item.nr || 6;
    /* Cap descent so titles keep a real gap above the dot instead of sitting on it. */
    const above = {
      side: "above",
      left: item.nx - item.w / 2,
      top: item.ny - nr - gap - item.h + Math.min(item.descent || 0, 2)
    };
    const below = { side: "below", left: item.nx - item.w / 2, top: item.ny + nr + gap };
    const left = { side: "left", left: item.nx - nr - gap - item.w, top: item.ny - item.h / 2 };
    const right = { side: "right", left: item.nx + nr + gap, top: item.ny - item.h / 2 };
    const current = { side: item.side || "above", left: item.left, top: item.top };
    const outward = item.nx < cx ? [left, right] : [right, left];
    /* Prefer sliding outward first so fan titles clear Mission without stacking on it. */
    /* YOU stays centered on its dot — sideways nudges made it look untethered on mobile. */
    const nudgeXs =
      aboveOnly && item.kind === "start"
        ? [0]
        : aboveOnly
          ? item.nx < cx
            ? [0, -8, -16, -24, -32, -40, 8, 16, 24]
            : [0, 8, 16, 24, 32, 40, -8, -16, -24]
          : [0, 6, -6, 12, -12];
    const nudged = (spot) => nudgeXs.map((dx) => ({ ...spot, left: spot.left + dx }));
    /* aboveOnly may lift a little (still above) when the fan is tight — keep lifts small so titles stay near their dots. */
    const aboveVariants = aboveOnly
      ? [0, 6, 12].flatMap((lift) => nudged({ ...above, top: above.top - lift }))
      : nudged(above);
    /* Landing (aboveOnly): every title stays above its dot — never fall back to a below seat. */
    const candidates = aboveOnly
      ? aboveVariants
      : item.kind === "start"
        ? [current, ...nudged(above), right, left]
        : item.kicker
          ? [current, ...nudged(above), ...outward]
          : [current, ...nudged(above), ...outward, ...nudged(below)];
    const clear = candidates.find((spot) => {
      const box = { left: spot.left, right: spot.left + item.w, top: spot.top, bottom: spot.top + item.h };
      if (!inBounds(box)) return false;
      if (placed.some((other) => touches(box, other))) return false;
      return !dots.some((dot) => {
        if (Math.hypot(dot.nx - item.nx, dot.ny - item.ny) < 1) return false;
        return touches(box, {
          left: dot.nx - dot.nr,
          right: dot.nx + dot.nr,
          top: dot.ny - dot.nr,
          bottom: dot.ny + dot.nr
        });
      });
    });
    if (!clear) {
      /* Mission / You / landing titles stay above the dot when the band is tight. */
      if (aboveOnly || item.kicker || item.kind === "start") {
        item.hidden = false;
        item.side = "above";
        const edge = bounds?.left != null ? bounds.left : above.left;
        const rightEdge = bounds?.right != null ? bounds.right : above.left + item.w;
        item.left = Math.min(Math.max(above.left, edge), Math.max(edge, rightEdge - item.w));
        let top = above.top;
        if (bounds?.top != null) top = Math.max(top, bounds.top);
        if (bounds?.bottom != null) top = Math.min(top, bounds.bottom - item.h);
        /* Lift until clear of already-placed titles when possible (cap so titles stay near the dot). */
        for (let lift = 0; lift <= 16; lift += 4) {
          const trialTop = top - lift;
          if (bounds?.top != null && trialTop < bounds.top - slack) break;
          const box = { left: item.left, right: item.left + item.w, top: trialTop, bottom: trialTop + item.h };
          if (placed.some((other) => touches(box, other))) continue;
          top = trialTop;
          break;
        }
        item.top = top;
        placed.push({ left: item.left, right: item.left + item.w, top: item.top, bottom: item.top + item.h });
        continue;
      }
      item.hidden = true;
      continue;
    }
    item.side = clear.side;
    item.left = clear.left;
    item.top = clear.top;
    placed.push({ left: item.left, right: item.left + item.w, top: item.top, bottom: item.top + item.h });
  }
}

/**
 * Settings and Analytics titles sit above their own dots and stay fully on screen.
 * @param {Array<{ nodeId?: string, nx: number, ny: number, nr?: number, w: number, h: number, left: number, top: number, side?: string }>} items
 * @param {{ left: number, right: number } | null} [bounds]
 */
export function pinSpokeTitles(items, bounds = null) {
  const edge = 8;
  /* Keep YOU + explore titles far enough apart that each word stays its own label. */
  const minGap = 18;
  const gaps = {
    "option-settings": 4,
    "option-analytics": 4,
    "option-notes": 4,
    "option-roadmaps": 4
  };
  for (const item of items) {
    const gap = gaps[item.nodeId];
    if (gap == null) continue;
    const nr = item.nr || 6;
    item.side = "above";
    const ideal = item.nx - item.w / 2;
    item.left = ideal;
    item.top = item.ny - nr - gap - item.h + Math.min(item.descent || 0, 2);
    if (!bounds) continue;
    const clamped = Math.min(Math.max(item.left, bounds.left + edge), bounds.right - edge - item.w);
    /* A small nudge keeps the word on screen. A bigger slide would leave the dot. */
    if (Math.abs(clamped - ideal) <= 12) item.left = clamped;
  }
  const you = items.find((item) => item.kind === "start" || item.nodeId === "start");
  const pinned = items.filter((item) => gaps[item.nodeId] != null);
  const group = you ? [you, ...pinned] : pinned;
  for (let i = 0; i < group.length; i += 1) {
    for (let j = i + 1; j < group.length; j += 1) {
      const a = group[i];
      const b = group[j];
      const overlapX = Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top);
      if (overlapX <= minGap || overlapY <= 2) continue;
      const shift = (overlapX + minGap) / 2;
      if (a.nx <= b.nx) {
        a.left -= shift;
        b.left += shift;
      } else {
        b.left -= shift;
        a.left += shift;
      }
    }
  }
}

/**
 * Every title centered above its own dot, slid just enough to stay inside the stage.
 * @param {Array<{ nx: number, ny: number, nr?: number, w: number, h: number, left: number, top: number, side?: string }>} items
 * @param {{ left: number, right: number } | null} [bounds]
 */
export function placeTitlesAbove(items, bounds = null, gap = 6) {
  const edge = 8;
  for (const item of items) {
    item.side = "above";
    item.left = item.nx - item.w / 2;
    /* Baseline nudge, capped so Mission/task titles keep a clear gap above the dot. */
    item.top = item.ny - (item.nr || 6) - gap - item.h + Math.min(item.descent || 0, 2);
    /* A dot past the stage edge keeps its title with it rather than sliding into view alone. */
    if (!bounds || item.nx < bounds.left || item.nx > bounds.right) continue;
    item.left = Math.min(Math.max(item.left, bounds.left + edge), Math.max(bounds.left + edge, bounds.right - edge - item.w));
  }
}

/** @param {{ left: number, top: number, w: number, h: number }} a @param {{ left: number, top: number, w: number, h: number }} b */
function boxesTouch(a, b) {
  return a.left < b.left + b.w + 2 && a.left + a.w + 2 > b.left && a.top < b.top + b.h + 2 && a.top + a.h + 2 > b.top;
}

/** @param {{ nx: number, ny: number, nr?: number }} dot @param {{ left: number, top: number, w: number, h: number }} box */
function dotInBox(dot, box) {
  const r = (dot.nr || 6) + 3;
  return dot.nx + r > box.left && dot.nx - r < box.left + box.w && dot.ny + r > box.top && dot.ny - r < box.top + box.h;
}

/**
 * Slide a right-side title further right until no nearby dot sits under it.
 * Later columns stay put: walking across them is what stacked titles on the next mission.
 * @param {{ nx: number, ny: number, nr?: number, w: number, h: number, left: number, top: number }} item
 * @param {Array<{ nx: number, ny: number, nr?: number }>} dots
 */
function stepRightPastDots(item, dots, gap = 5) {
  for (let pass = 0; pass < dots.length; pass += 1) {
    let moved = false;
    for (const dot of dots) {
      if (dot === item) continue;
      /* A zoomed-out map packs later columns close. Do not walk a title across them. */
      if (dot.nx > item.nx + (item.nr || 6) + 22) continue;
      if (Math.hypot(dot.nx - item.nx, dot.ny - item.ny) > Math.max(40, item.w + 16)) continue;
      const r = (dot.nr || 6) + 3;
      if (dot.nx + r <= item.left || dot.nx - r >= item.left + item.w) continue;
      if (dot.ny + r <= item.top || dot.ny - r >= item.top + item.h) continue;
      item.left = dot.nx + (dot.nr || 6) + gap;
      moved = true;
    }
    if (!moved) break;
  }
}

/**
 * Slide a left-side title further left until no nearby dot sits under it.
 * @param {{ nx: number, ny: number, nr?: number, w: number, h: number, left: number, top: number }} item
 * @param {Array<{ nx: number, ny: number, nr?: number }>} dots
 */
function stepLeftPastDots(item, dots, gap = 5) {
  for (let pass = 0; pass < dots.length; pass += 1) {
    let moved = false;
    for (const dot of dots) {
      if (dot === item) continue;
      if (dot.nx < item.nx - (item.nr || 6) - 22) continue;
      if (Math.hypot(dot.nx - item.nx, dot.ny - item.ny) > Math.max(40, item.w + 16)) continue;
      const r = (dot.nr || 6) + 3;
      if (dot.nx + r <= item.left || dot.nx - r >= item.left + item.w) continue;
      if (dot.ny + r <= item.top || dot.ny - r >= item.top + item.h) continue;
      item.left = dot.nx - (dot.nr || 6) - gap - item.w;
      moved = true;
    }
    if (!moved) break;
  }
}

/**
 * Right-side titles whose boxes collide are stacked top to bottom in dot order,
 * then each stack is centered on its dots so no title drifts far from its node.
 * @param {Array<{ ny: number, w: number, h: number, left: number, top: number }>} items
 */
function stackRightTitles(items) {
  const sorted = [...items].sort((a, b) => a.ny - b.ny);
  const spanX = (a, b) => Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left) > 0;
  let stack = [];
  const settle = () => {
    if (stack.length < 2) return;
    const drift = stack.reduce((sum, item) => sum + (item.top + item.h / 2 - item.ny), 0) / stack.length;
    stack.forEach((item) => {
      item.top -= drift;
    });
  };
  for (const item of sorted) {
    const prev = stack.find((other) => spanX(other, item) && item.top < other.top + other.h + 8);
    if (prev) {
      const floor = Math.max(...stack.filter((other) => spanX(other, item)).map((other) => other.top + other.h + 8));
      item.top = Math.max(item.top, floor);
      stack.push(item);
    } else {
      settle();
      stack = [item];
    }
  }
  settle();
}

/**
 * Demo nodes, the selected roadmap, and mission nodes keep titles above the dot.
 * Task titles and unused roadmap titles sit beside the node so they stay off the spine.
 * @param {{ role?: string, kind?: string, nodeId?: string }} item
 */
function titleSitsAboveNode(item) {
  if (item.role === "mission" || item.kind === "main" || item.kind === "start") return true;
  const id = String(item.nodeId || "");
  return id.startsWith("ghost-") || id.startsWith("option-");
}

/**
 * Task titles sit gap px to the right of their dots. Unused roadmap titles sit
 * beside their dots. Mission titles, the selected roadmap, and demo nodes sit above.
 * @param {Array<{ role?: string, kind?: string, nodeId?: string, nx: number, ny: number, nr?: number, w: number, h: number, left: number, top: number, side?: string }>} items
 * @param {{ left: number, right: number } | null} [bounds]
 * @param {number} [gap]
 */
export function placeTitlesRoadmapStyle(items, bounds = null, gap = 5) {
  const you = items.find((item) => item.kind === "start");
  const beside = [];
  const rest = [];
  for (const item of items) {
    if (!titleSitsAboveNode(item) && (item.role === "task" || item.kind === "path")) beside.push(item);
    else rest.push(item);
  }
  placeTitlesAbove(rest, bounds, gap);
  for (const item of beside) {
    item.side = "right";
    item.left = item.nx + (item.nr || 6) + gap;
    item.top = item.ny - item.h / 2;
  }
  const right = beside.filter((item) => item.side === "right");
  const left = beside.filter((item) => item.side === "left");
  for (let round = 0; round < 2; round += 1) {
    right.forEach((item) => stepRightPastDots(item, items, gap));
    left.forEach((item) => stepLeftPastDots(item, items, gap));
    stackRightTitles(right);
    stackRightTitles(left);
  }
  right.forEach((item) => stepRightPastDots(item, items, gap));
  left.forEach((item) => stepLeftPastDots(item, items, gap));
  /*
   * Homepage / ghost constellation: YOU always stays centered above its dot.
   * Dropping it below put the word on the demo label and made it look untethered.
   */
  if (!you) return;
  const openHomeYou = items.every(
    (item) =>
      item.kind === "start" ||
      String(item.nodeId || "").startsWith("ghost-") ||
      String(item.nodeId || "").startsWith("option-")
  );
  if (openHomeYou) {
    you.side = "above";
    you.left = you.nx - you.w / 2;
    you.top = you.ny - (you.nr || 6) - gap - you.h + Math.min(you.descent || 0, 2);
    return;
  }
  const midY = you.top + you.h / 2;
  const blocked = items.some((other) => {
    if (other === you) return false;
    const r = (other.nr || 6) + 3;
    const dotInBox =
      other.nx + r > you.left &&
      other.nx - r < you.left + you.w &&
      other.ny + r > you.top &&
      other.ny - r < you.top + you.h;
    if (dotInBox) return true;
    /* Every spoke is tethered to You; a line to a dot overhead can run through the title. */
    if (other.role === "task" || other.role === "mission" || other.ny >= midY) return false;
    const x = you.nx + ((other.nx - you.nx) * (you.ny - midY)) / (you.ny - other.ny);
    return x > you.left - 4 && x < you.left + you.w + 4;
  });
  if (blocked) {
    you.side = "below";
    you.top = you.ny + (you.nr || 6) + gap;
  }
}

/**
 * Node ids from one node to another along the drawn lines, shortest first.
 * @param {Array<{ from: string, to: string }>} edges
 * @param {string} fromId
 * @param {string} toId
 * @returns {string[]} empty when the two are not connected
 */
export function trailNodeIds(edges, fromId, toId) {
  if (!fromId || !toId) return [];
  /** @type {Map<string, string[]>} */
  const links = new Map();
  const link = (a, b) => {
    if (!links.has(a)) links.set(a, []);
    links.get(a).push(b);
  };
  for (const { from, to } of edges) {
    if (!from || !to) continue;
    link(from, to);
    link(to, from);
  }
  /** @type {Map<string, string>} */
  const cameFrom = new Map([[fromId, ""]]);
  const queue = [fromId];
  while (queue.length) {
    const id = queue.shift();
    if (id === toId) break;
    for (const next of links.get(id) || []) {
      if (cameFrom.has(next)) continue;
      cameFrom.set(next, id);
      queue.push(next);
    }
  }
  if (!cameFrom.has(toId)) return [];
  const trail = [];
  for (let id = toId; id; id = cameFrom.get(id) || "") trail.unshift(id);
  return trail;
}

/**
 * Title sits on the node the way the constellation reference does:
 * mission titles above that mission's dot, task titles level with that task's dot.
 * @param {Array<{ nx: number, ny: number, nr: number, w: number, h: number, left: number, top: number, kind: string, role?: string, side?: string }>} items
 * @param {{ left: number, right: number, top?: number, bottom?: number } | null} [bounds] visible stage edges in screen px
 * @param {{ spineAbove?: boolean }} [options] center every spine title on the horizontal line over its dot
 */
export function placeTitleBesideNode(items, bounds = null, { spineAbove = false } = {}) {
  const you = items.find((item) => item.kind === "start");
  const edgePad = 6;
  const placeAbove = (item, gap = 16) => {
    item.side = "above";
    const ideal = item.nx - item.w / 2;
    item.left = ideal;
    item.top = item.ny - item.nr - gap - item.h;
    if (!bounds) return;
    const stayAbove = item.role === "mission" || item.kind === "main";
    const roomRight = Math.max(bounds.left + edgePad, bounds.right - edgePad - item.w);
    const clamped = Math.min(Math.max(item.left, bounds.left + edgePad), roomRight);
    /* A mission title belongs above its dot. Sliding it right puts it on the line to the next mission. */
    const dotInside =
      item.nx > bounds.left &&
      item.nx < bounds.right &&
      (bounds.top == null || item.ny >= bounds.top) &&
      (bounds.bottom == null || item.ny <= bounds.bottom);
    /* Once the dot leaves the band above the prompt, the title leaves with it. */
    if (!dotInside) {
      item.left = ideal;
      return;
    }
    if (stayAbove || Math.abs(clamped - ideal) <= 12) {
      item.left = clamped;
      return;
    }
    item.side = "right";
    item.left = item.nx + item.nr + 8;
    item.top = item.ny - item.h / 2;
  };
  const placeSide = (item, dx) => {
    const nearLeft = bounds && item.nx < bounds.left + Math.max(item.w, 48) + item.nr + 12;
    if (dx < 0 && !nearLeft) {
      item.side = "left";
      item.left = item.nx - item.nr - 8 - item.w;
    } else {
      item.side = "right";
      item.left = item.nx + item.nr + 8;
    }
    item.top = item.ny - item.h / 2;
    /* A side title past the stage edge gets cut off. Keep it on this dot: the other side, then above. */
    const dotVisible = bounds && item.nx > bounds.left && item.nx < bounds.right;
    const pastLeft = bounds && item.left < bounds.left + edgePad;
    const pastRight = bounds && item.left + item.w > bounds.right - edgePad;
    if (dotVisible && pastLeft && item.side === "left") {
      item.side = "right";
      item.left = item.nx + item.nr + 8;
      item.top = item.ny - item.h / 2;
    } else if (dotVisible && pastRight && !spineAbove && item.side === "right") placeAbove(item);
  };
  /** Titles that belong beside a dot stay on its right, even when the line is long. */
  const placeRightOfNode = (item) => {
    item.side = "right";
    item.left = item.nx + item.nr + 8;
    item.top = item.ny - item.h / 2;
  };
  const placeBelow = (item) => {
    item.side = "below";
    item.left = item.nx - item.w / 2;
    item.top = item.ny + item.nr + 8;
  };
  if (you) placeAbove(you);
  const others = items.filter((item) => item !== you);
  /* Tasks sit just under the line, inside the old 28px spine band. Counting them as spine
     put the first task title in the mission's above-slot and left a gap at the task dot. */
  const spine = you
    ? others.filter(
        (item) =>
          item.role !== "task" &&
          item.kind !== "path" &&
          item.nx > you.nx &&
          Math.abs(item.ny - you.ny) < 28
      )
    : [];
  const dotOverYouTitle = (item) =>
    Math.abs(item.nx - you.nx) < you.w / 2 + item.nr + 6 &&
    item.ny + item.nr + 6 > you.top &&
    item.ny - item.nr - 6 < you.top + you.h;
  /** Every spoke is tethered to You, so a line to a node overhead can run through the title. */
  const tetherThroughYouTitle = (item) => {
    const midY = you.top + you.h / 2;
    if (item.ny >= midY) return false;
    const x = you.nx + ((item.nx - you.nx) * (you.ny - midY)) / (you.ny - item.ny);
    return x > you.left - 4 && x < you.left + you.w + 4;
  };
  if (you && (others.some(dotOverYouTitle) || others.some(tetherThroughYouTitle))) {
    placeBelow(you);
    if (others.some(dotOverYouTitle)) placeSide(you, spine.length ? -1 : 1);
  }
  const rightmost = spine.reduce((best, item) => (!best || item.nx > best.nx ? item : best), null);
  const top = others
    .filter((item) => item.kind !== "path" && item.role !== "task" && item.role !== "mission" && !spine.includes(item))
    .reduce((best, item) => (!best || item.ny < best.ny ? item : best), null);
  others.forEach((item) => {
    if (item.nodeId === "option-settings" || item.nodeId === "option-analytics") return;
    if (item.role === "mission" || item.kind === "main") {
      placeAbove(item, 5);
      return;
    }
    if (item.role === "task" || item.kind === "path") {
      placeRightOfNode(item);
      return;
    }
    if (spine.includes(item)) {
      if (item === rightmost && !spineAbove) placeSide(item, 1);
      else placeAbove(item);
      return;
    }
    if (item === top) placeAbove(item);
    else placeSide(item, item.nx - (you?.nx ?? item.nx));
  });
  pinSpokeTitles(items, bounds);
}

/**
 * Put a title back beside its own dot if placement walked it across the map.
 * @param {Array<{ left: number, top: number, w: number, h: number, nx: number, ny: number, nr?: number, side?: string, hidden?: boolean }>} items
 * @param {number} [gap]
 */
/**
 * Mission task titles always sit to the right of their own dots.
 * @param {Array<{ role?: string, side?: string, left: number, top: number, w: number, h: number, nx: number, ny: number, nr?: number, hidden?: boolean }>} items
 * @param {number} [gap]
 */
export function pinTaskTitlesRight(items, gap = 8) {
  for (const item of items) {
    if (item.hidden || item.role !== "task") continue;
    item.side = "right";
    item.left = item.nx + (item.nr || 6) + gap;
    item.top = item.ny - item.h / 2;
  }
}

/**
 * Task titles and unused roadmap titles sit to the right of their own dots.
 * @param {Array<{ role?: string, kind?: string, side?: string, left: number, top: number, w: number, h: number, nx: number, ny: number, nr?: number, hidden?: boolean }>} items
 * @param {number} [gap]
 */
export function pinBesideTitlesRight(items, gap = 8) {
  for (const item of items) {
    if (item.hidden) continue;
    if (item.role !== "task" && item.kind !== "path") continue;
    item.side = "right";
    item.left = item.nx + (item.nr || 6) + gap;
    item.top = item.ny - item.h / 2;
  }
}

/**
 * On a tight phone band, an unused roadmap title that still covers another title
 * or node drops under its own dot. Task titles stay on the right.
 * @param {Array<{ kind?: string, side?: string, left: number, top: number, w: number, h: number, nx: number, ny: number, nr?: number, hidden?: boolean }>} items
 * @param {Array<{ nx: number, ny: number, nr?: number }>} dots
 * @param {number} [gap]
 * @param {{ left?: number, right?: number } | null} [bounds]
 */
export function placeCrowdedPathTitlesBelow(items, dots, gap = 8, bounds = null) {
  const shown = items.filter((item) => !item.hidden);
  const boxOf = (item) => ({
    left: item.left,
    right: item.left + item.w,
    top: item.top,
    bottom: item.top + item.h
  });
  const hits = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
  for (const item of shown) {
    if (item.kind !== "path") continue;
    const box = boxOf(item);
    const titleHit = shown.some((other) => other !== item && hits(box, boxOf(other)));
    const nodeHit = dots.some((dot) => {
      if (Math.hypot(dot.nx - item.nx, dot.ny - item.ny) < 1) return false;
      const r = dot.nr || 6;
      return hits(box, { left: dot.nx - r, right: dot.nx + r, top: dot.ny - r, bottom: dot.ny + r });
    });
    if (!titleHit && !nodeHit) continue;
    item.side = "below";
    item.left = item.nx - item.w / 2;
    item.top = item.ny + (item.nr || 6) + gap;
    if (bounds?.left != null) item.left = Math.max(item.left, bounds.left);
    if (bounds?.right != null) item.left = Math.min(item.left, bounds.right - item.w);
  }
}

const NODE_CLEAR_PAD = 2;

function titleHitsNode(item, dot, pad = NODE_CLEAR_PAD) {
  const r = (dot.nr || 6) + pad;
  return (
    item.left < dot.nx + r &&
    item.left + item.w > dot.nx - r &&
    item.top < dot.ny + r &&
    item.top + item.h > dot.ny - r
  );
}

function titleHitsAnyNode(item, dots, pad = NODE_CLEAR_PAD) {
  return dots.some((dot) => titleHitsNode(item, dot, pad));
}

function preferredTitleSeat(item, gap) {
  const nr = item.nr || 6;
  if (item.role === "task" || item.kind === "path" || item.side === "right") {
    return { side: "right", left: item.nx + nr + gap, top: item.ny - item.h / 2 };
  }
  if (item.side === "below") {
    return { side: "below", left: item.nx - item.w / 2, top: item.ny + nr + gap };
  }
  if (item.side === "left") {
    return { side: "left", left: item.nx - nr - gap - item.w, top: item.ny - item.h / 2 };
  }
  return { side: "above", left: item.nx - item.w / 2, top: item.ny - nr - gap - item.h };
}

function titleDistance(item, left, top) {
  return Math.hypot(left + item.w / 2 - item.nx, top + item.h / 2 - item.ny);
}

/**
 * Move every visible title off every node, including its own dot and neighbors.
 * Each title takes the clear seat closest to its own node.
 * @param {Array<{ left: number, top: number, w: number, h: number, nx: number, ny: number, nr?: number, side?: string, role?: string, kind?: string, hidden?: boolean }>} items
 * @param {Array<{ nx: number, ny: number, nr?: number }>} dots
 * @param {number} [gap]
 */
export function clearTitlesOffNodes(items, dots, gap = 4) {
  const visible = items.filter((item) => !item.hidden);
  if (!visible.length || !dots.length) return;
  const staysRight = (item) => item.role === "task" || item.kind === "path" || item.side === "right";
  for (let pass = 0; pass < 12; pass += 1) {
    let moved = false;
    for (const item of visible) {
      if (!titleHitsAnyNode(item, dots)) continue;
      const preferred = preferredTitleSeat(item, gap);
      const keepSide = staysRight(item) ? "right" : preferred.side;
      const candidates = [preferred, { side: keepSide, left: item.left, top: item.top }];
      for (const dot of dots) {
        if (!titleHitsNode(item, dot) && !titleHitsNode({ ...item, ...preferred }, dot)) continue;
        const r = (dot.nr || 6) + NODE_CLEAR_PAD;
        candidates.push(
          { side: keepSide, left: item.left, top: dot.ny - r - gap - item.h },
          { side: keepSide, left: item.left, top: dot.ny + r + gap },
          { side: keepSide, left: dot.nx + r + gap, top: item.top },
          { side: keepSide, left: dot.nx - r - gap - item.w, top: item.top },
          { side: keepSide, left: dot.nx + r + gap, top: preferred.top },
          { side: keepSide, left: preferred.left, top: dot.ny - r - gap - item.h },
          { side: keepSide, left: preferred.left, top: dot.ny + r + gap }
        );
        if (staysRight(item)) {
          candidates.push(
            { side: "right", left: item.nx + (item.nr || 6) + gap, top: dot.ny - r - gap - item.h },
            { side: "right", left: item.nx + (item.nr || 6) + gap, top: dot.ny + r + gap },
            { side: "right", left: dot.nx + r + gap, top: item.ny - item.h / 2 }
          );
        }
      }
      let best = null;
      let bestScore = Infinity;
      for (const cand of candidates) {
        const probe = { ...item, left: cand.left, top: cand.top };
        if (titleHitsAnyNode(probe, dots)) continue;
        if (staysRight(item) && cand.left + 0.5 < item.nx) continue;
        const score = titleDistance(item, cand.left, cand.top);
        if (score < bestScore) {
          bestScore = score;
          best = cand;
        }
      }
      if (!best) {
        const blocker = dots.find((dot) => titleHitsNode(item, dot));
        if (!blocker) continue;
        const r = (blocker.nr || 6) + NODE_CLEAR_PAD;
        if (staysRight(item)) {
          item.side = "right";
          item.left = Math.max(item.left, blocker.nx + r + gap);
        } else if (item.side === "below") {
          item.top = Math.max(item.top, blocker.ny + r + gap);
        } else {
          item.top = Math.min(item.top, blocker.ny - r - gap - item.h);
        }
        moved = true;
        continue;
      }
      if (Math.abs(item.left - best.left) > 0.4 || Math.abs(item.top - best.top) > 0.4) {
        item.left = best.left;
        item.top = best.top;
        if (best.side) item.side = best.side;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

/**
 * Pull each title back toward its own node after collision passes, as long as
 * the closer seat stays clear of nodes and other titles.
 * @param {Array<{ left: number, top: number, w: number, h: number, nx: number, ny: number, nr?: number, side?: string, role?: string, kind?: string, hidden?: boolean }>} items
 * @param {Array<{ nx: number, ny: number, nr?: number }>} dots
 * @param {number} [gap]
 */
export function snapTitlesTowardNodes(items, dots, gap = 4) {
  const visible = items.filter((item) => !item.hidden);
  const boxesOverlap = (a, b) =>
    a.left < b.left + b.w && a.left + a.w > b.left && a.top < b.top + b.h && a.top + a.h > b.top;
  for (const item of visible) {
    const preferred = preferredTitleSeat(item, gap);
    const trySeat = (left, top, side) => {
      const probe = { ...item, left, top };
      if (titleHitsAnyNode(probe, dots)) return false;
      if (visible.some((other) => other !== item && boxesOverlap(probe, other))) return false;
      item.left = left;
      item.top = top;
      if (side) item.side = side;
      return true;
    };
    if (trySeat(preferred.left, preferred.top, preferred.side)) continue;
    let best = { left: item.left, top: item.top, dist: titleDistance(item, item.left, item.top) };
    for (let step = 1; step <= 12; step += 1) {
      const t = step / 12;
      const left = item.left + (preferred.left - item.left) * t;
      const top = item.top + (preferred.top - item.top) * t;
      const probe = { ...item, left, top };
      if (titleHitsAnyNode(probe, dots)) continue;
      if (visible.some((other) => other !== item && boxesOverlap(probe, other))) continue;
      const dist = titleDistance(item, left, top);
      if (dist + 0.4 < best.dist) best = { left, top, dist };
    }
    if (best.dist + 0.4 < titleDistance(item, item.left, item.top)) {
      item.left = best.left;
      item.top = best.top;
      item.side = preferred.side;
    }
  }
}

/**
 * Put a title back beside its own dot if placement walked it across the map.
 * @param {Array<{ left: number, top: number, w: number, h: number, nx: number, ny: number, nr?: number, side?: string, hidden?: boolean }>} items
 * @param {number} [gap]
 */
export function keepRoadmapTitlesNearNodes(items, gap = 8) {
  for (const item of items) {
    if (item.hidden) continue;
    const cx = item.left + item.w / 2;
    const cy = item.top + item.h / 2;
    const maxDist = (item.nr || 6) + gap + Math.max(item.w, item.h) + 18;
    if (Math.hypot(cx - item.nx, cy - item.ny) <= maxDist) continue;
    if (item.side === "right") {
      item.left = item.nx + (item.nr || 6) + gap;
      item.top = item.ny - item.h / 2;
    } else if (item.side === "left") {
      item.left = item.nx - (item.nr || 6) - gap - item.w;
      item.top = item.ny - item.h / 2;
    } else if (item.side === "below") {
      item.left = item.nx - item.w / 2;
      item.top = item.ny + (item.nr || 6) + gap;
    } else {
      item.side = "above";
      item.left = item.nx - item.w / 2;
      item.top = item.ny - (item.nr || 6) - gap - item.h;
    }
  }
}

/**
 * Push overlapping roadmap titles apart without moving them off their own dots.
 * Fixed boxes (goal title, income) stay put and titles move around them.
 * @param {Array<{ left: number, top: number, w: number, h: number, nx: number, ny: number, hidden?: boolean }>} items
 * @param {number} [gap]
 * @param {Array<{ left: number, top: number, w: number, h: number }>} [fixed]
 */
export function separateRoadmapTitles(items, gap = 8, fixed = []) {
  const visible = items.filter((item) => !item.hidden);
  if (!visible.length) return;
  const titleH = visible.reduce((sum, item) => sum + item.h, 0) / visible.length;
  /* Overview titles are tiny. An 8px pad would shove them off their dots. */
  const pad = titleH >= 12 ? gap : Math.min(gap, Math.max(3, titleH * 0.45));
  const origin = visible.map((item) => ({ left: item.left, top: item.top }));
  const pinned = fixed.map((box) => ({
    left: box.left,
    top: box.top,
    w: box.w,
    h: box.h,
    nx: box.left + box.w / 2,
    ny: box.top + box.h / 2,
    fixed: true
  }));
  const group = [...visible, ...pinned];
  for (let pass = 0; pass < 12; pass += 1) {
    let moved = false;
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i];
        const b = group[j];
        if (a.fixed && b.fixed) continue;
        const overlapX = Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top);
        if (overlapX <= -pad || overlapY <= -pad) continue;
        const first = a.ny < b.ny || (a.ny === b.ny && a.nx <= b.nx) ? a : b;
        const second = first === a ? b : a;
        const shiftY = (overlapY + pad) / 2;
        const shiftX = (overlapX + pad) / 2;
        const vertical = overlapY <= overlapX;
        if (first.fixed) {
          if (vertical) second.top += shiftY * 2;
          else second.left += second.nx >= first.nx ? shiftX * 2 : -shiftX * 2;
        } else if (second.fixed) {
          if (vertical) first.top -= shiftY * 2;
          else first.left += first.nx >= second.nx ? shiftX * 2 : -shiftX * 2;
        } else if (vertical) {
          first.top -= shiftY;
          second.top += shiftY;
        } else {
          first.left -= shiftX;
          second.left += shiftX;
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
  visible.forEach((item, index) => {
    /* Wide overview titles need more than a couple of pixels to clear the next column. */
    const maxMove = Math.max(pad * 8, item.h * 6, Math.min(item.w, 96));
    item.left = Math.min(origin[index].left + maxMove, Math.max(origin[index].left - maxMove, item.left));
    item.top = Math.min(origin[index].top + maxMove, Math.max(origin[index].top - maxMove, item.top));
  });
}

/**
 * Node circles as fixed boxes so a title separation pass can walk around the dots.
 * @param {Array<{ nx: number, ny: number, nr?: number }>} dots
 * @returns {Array<{ left: number, top: number, w: number, h: number }>}
 */
export function nodeObstacleBoxes(dots, pad = 3) {
  return dots.map((dot) => {
    const r = (dot.nr || 6) + pad;
    return { left: dot.nx - r, top: dot.ny - r, w: r * 2, h: r * 2 };
  });
}
