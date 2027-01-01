import assert from "node:assert/strict";
import test from "node:test";
import { clearTitlesOffNodes, keepRoadmapTitlesNearNodes, nodeObstacleBoxes, pinBesideTitlesRight, pinTaskTitlesRight, placeCrowdedPathTitlesBelow, placeTitlesAbove, placeTitlesRoadmapStyle, separateHomeTitles, separateRoadmapTitles, snapTitlesTowardNodes, trailNodeIds } from "./callouts.js";

test("landing titles never overlap, even through the idle float", () => {
  const dot = (nx, ny) => ({ nx, ny, nr: 6 });
  const dots = [dot(100, 60), dot(130, 50), dot(160, 60), dot(130, 120)];
  const items = [
    { nodeId: "a", kind: "path", nx: 100, ny: 60, nr: 6, w: 50, h: 14, side: "above", left: 75, top: 35 },
    { nodeId: "b", kind: "sat", kicker: true, nx: 130, ny: 50, nr: 6, w: 60, h: 28, side: "above", left: 100, top: 11 },
    { nodeId: "c", kind: "path", nx: 160, ny: 60, nr: 6, w: 50, h: 14, side: "above", left: 135, top: 35 },
    { nodeId: "start", kind: "start", nx: 130, ny: 120, nr: 6, w: 30, h: 14, side: "below", left: 115, top: 131 }
  ];
  const drift = 8;
  separateHomeTitles(items, dots, { left: 0, right: 300, top: 0, bottom: 200 }, 5, [], drift);
  const shown = items.filter((item) => !item.hidden);
  assert.equal(shown.length, items.length);
  for (const a of shown) {
    for (const b of shown) {
      if (a === b) continue;
      const apartX = a.left + a.w <= b.left || b.left + b.w <= a.left;
      const apartY = a.top + a.h + drift <= b.top || b.top + b.h + drift <= a.top;
      assert.ok(apartX || apartY, `${a.nodeId} and ${b.nodeId} overlap`);
    }
  }
});

test("sample titles sit above their dots and stay inside the screen", () => {
  const items = [
    { nx: 200, ny: 100, nr: 6, w: 40, h: 12, left: 0, top: 0 },
    { nx: 385, ny: 120, nr: 6, w: 70, h: 12, left: 0, top: 0 },
    { nx: 4, ny: 120, nr: 6, w: 60, h: 12, left: 0, top: 0 }
  ];
  placeTitlesAbove(items, { left: 0, right: 390 });
  assert.equal(items[0].left, 180);
  assert.ok(items[0].top + items[0].h <= 100 - 6);
  assert.ok(items[1].left + items[1].w <= 390 - 8);
  assert.ok(items[2].left >= 8);
  assert.ok(items.every((item) => item.side === "above"));
});

test("landing aboveOnly keeps visible titles above their own dots", () => {
  const dot = (nx, ny) => ({ nx, ny, nr: 6 });
  const dots = [dot(100, 60), dot(130, 50), dot(160, 60), dot(130, 120)];
  const items = [
    { nodeId: "a", kind: "path", nx: 100, ny: 60, nr: 6, w: 50, h: 14, side: "above", left: 75, top: 35 },
    { nodeId: "b", kind: "sat", kicker: true, nx: 130, ny: 50, nr: 6, w: 60, h: 28, side: "above", left: 100, top: 11 },
    { nodeId: "c", kind: "path", nx: 160, ny: 60, nr: 6, w: 50, h: 14, side: "above", left: 135, top: 35 },
    { nodeId: "start", kind: "start", nx: 130, ny: 120, nr: 6, w: 30, h: 14, side: "above", left: 115, top: 95 }
  ];
  separateHomeTitles(items, dots, { left: 0, right: 300, top: 0, bottom: 200 }, 5, [], 0, { aboveOnly: true });
  const shown = items.filter((item) => !item.hidden);
  assert.ok(shown.length >= 2);
  assert.ok(shown.every((item) => item.side === "above"));
  assert.ok(items.find((item) => item.kicker) && !items.find((item) => item.kicker).hidden);
  assert.ok(items.find((item) => item.kind === "start") && !items.find((item) => item.kind === "start").hidden);
});

test("trail runs from You through the roadmap and mission down to the task", () => {
  const edges = [
    { from: "start", to: "option-settings" },
    { from: "start", to: "path-a" },
    { from: "start", to: "path-b" },
    { from: "path-a", to: "milestone-0" },
    { from: "milestone-0", to: "milestone-1" },
    { from: "milestone-1", to: "t1" },
    { from: "t1", to: "t2" }
  ];
  assert.deepEqual(trailNodeIds(edges, "start", "t2"), ["start", "path-a", "milestone-0", "milestone-1", "t1", "t2"]);
  assert.deepEqual(trailNodeIds(edges, "start", "milestone-0"), ["start", "path-a", "milestone-0"]);
  assert.deepEqual(trailNodeIds(edges, "start", "missing"), []);
});

test("roadmap titles keep a pad between them after they are pulled apart", () => {
  const items = [
    { nx: 80, ny: 40, left: 40, top: 20, w: 70, h: 16 },
    { nx: 80, ny: 58, left: 42, top: 30, w: 70, h: 16 }
  ];
  separateRoadmapTitles(items, 8);
  const [a, b] = items[0].top <= items[1].top ? items : [items[1], items[0]];
  assert.ok(a.top + a.h + 8 <= b.top + 0.01);
});

test("a roadmap title that walked across the map returns to its own node", () => {
  const items = [{ nx: 80, ny: 40, nr: 6, side: "right", left: 220, top: 32, w: 70, h: 16 }];
  keepRoadmapTitlesNearNodes(items, 8);
  assert.equal(items[0].left, 80 + 6 + 8);
  assert.equal(items[0].top, 40 - 8);
});

test("roadmap titles move off a fixed goal title", () => {
  const items = [{ nx: 80, ny: 40, left: 40, top: 20, w: 70, h: 16 }];
  separateRoadmapTitles(items, 8, [{ left: 50, top: 22, w: 40, h: 16 }]);
  const title = items[0];
  const goal = { left: 50, right: 90, top: 22, bottom: 38 };
  const overlapX = Math.min(title.left + title.w, goal.right) - Math.max(title.left, goal.left);
  const overlapY = Math.min(title.top + title.h, goal.bottom) - Math.max(title.top, goal.top);
  assert.ok(overlapX <= 0 || overlapY <= 0);
});

test("unused path titles sit beside their own nodes so names stay readable", () => {
  const items = [
    { kind: "start", nx: 80, ny: 180, nr: 6, w: 28, h: 12, left: 0, top: 0 },
    { kind: "main", nx: 180, ny: 120, nr: 6, w: 90, h: 16, left: 0, top: 0 },
    { kind: "path", nx: 180, ny: 168, nr: 6, w: 120, h: 14, left: 0, top: 0 },
    { kind: "path", nx: 180, ny: 216, nr: 6, w: 110, h: 14, left: 0, top: 0 }
  ];
  placeTitlesRoadmapStyle(items, { left: 0, right: 400 }, 8);
  for (const item of items.filter((entry) => entry.kind === "path")) {
    assert.equal(item.side, "right");
    assert.ok(Math.abs(item.top + item.h / 2 - item.ny) < 1, "path title stays level with its node");
    assert.ok(item.left >= item.nx + item.nr, "right title clears the node");
  }
});

test("mission titles sit above their nodes and task titles sit to the right", () => {
  const items = [
    { kind: "start", nx: 40, ny: 160, nr: 6, w: 24, h: 12, left: 0, top: 0 },
    { kind: "main", nx: 140, ny: 160, nr: 6, w: 90, h: 16, left: 0, top: 0 },
    { role: "mission", nx: 260, ny: 160, nr: 6, w: 80, h: 16, left: 0, top: 0 },
    { role: "task", nx: 260, ny: 210, nr: 6, w: 70, h: 14, left: 0, top: 0 }
  ];
  placeTitlesRoadmapStyle(items, { left: 0, right: 420 }, 8);
  const mission = items.find((item) => item.role === "mission");
  const task = items.find((item) => item.role === "task");
  const selected = items.find((item) => item.kind === "main");
  assert.equal(mission.side, "above");
  assert.ok(mission.top + mission.h <= mission.ny - mission.nr);
  assert.equal(selected.side, "above");
  assert.equal(task.side, "right");
  assert.ok(task.left >= task.nx + task.nr);
  assert.ok(Math.abs(task.top + task.h / 2 - task.ny) < 1);
});

test("mission task titles stay to the right of their nodes", () => {
  const items = [
    { role: "task", nx: 120, ny: 80, nr: 6, w: 64, h: 14, side: "above", left: 88, top: 50 }
  ];
  pinTaskTitlesRight(items, 8);
  assert.equal(items[0].side, "right");
  assert.equal(items[0].left, 120 + 6 + 8);
  assert.ok(Math.abs(items[0].top + items[0].h / 2 - 80) < 0.01);
});

test("unused path titles sit to the right even when the node is left of You", () => {
  const items = [
    { kind: "start", nx: 180, ny: 180, nr: 6, w: 28, h: 12, left: 0, top: 0 },
    { kind: "main", nx: 260, ny: 120, nr: 6, w: 90, h: 16, left: 0, top: 0 },
    { kind: "path", nx: 120, ny: 168, nr: 6, w: 80, h: 14, left: 0, top: 0 }
  ];
  placeTitlesRoadmapStyle(items, { left: 0, right: 400 }, 8);
  pinBesideTitlesRight(items, 8);
  const path = items.find((item) => item.kind === "path");
  assert.equal(path.side, "right");
  assert.ok(path.left >= path.nx + path.nr);
});

test("a crowded unused path title drops under its own node", () => {
  const items = [
    { kind: "main", nx: 200, ny: 120, nr: 6, w: 120, h: 16, side: "below", left: 150, top: 128 },
    { kind: "path", nx: 130, ny: 132, nr: 6, w: 110, h: 14, side: "right", left: 144, top: 125 }
  ];
  const dots = [
    { nx: 200, ny: 120, nr: 6 },
    { nx: 130, ny: 132, nr: 6 }
  ];
  placeCrowdedPathTitlesBelow(items, dots, 8, { left: 0, right: 390 });
  const path = items.find((item) => item.kind === "path");
  assert.equal(path.side, "below");
  assert.ok(path.top >= path.ny + path.nr);
  const main = items.find((item) => item.kind === "main");
  const apartX = path.left + path.w <= main.left || main.left + main.w <= path.left;
  const apartY = path.top + path.h <= main.top || main.top + main.h <= path.top;
  assert.ok(apartX || apartY, "unused title clears the chosen title");
});

test("titles move off neighboring nodes", () => {
  const items = [
    { kind: "main", nx: 80, ny: 80, nr: 8, w: 70, h: 16, side: "above", left: 45, top: 40 },
    { kind: "path", nx: 80, ny: 120, nr: 8, w: 70, h: 14, side: "left", left: 2, top: 113 }
  ];
  const dots = [
    { nx: 80, ny: 80, nr: 8 },
    { nx: 80, ny: 48, nr: 8 },
    { nx: 80, ny: 120, nr: 8 }
  ];
  items[0].top = 40;
  items[0].left = 45;
  clearTitlesOffNodes(items, dots, 6);
  pinBesideTitlesRight(items, 6);
  clearTitlesOffNodes(items, dots, 6);
  for (const item of items) {
    for (const dot of dots) {
      const hit =
        item.left < dot.nx + dot.nr &&
        item.left + item.w > dot.nx - dot.nr &&
        item.top < dot.ny + dot.nr &&
        item.top + item.h > dot.ny - dot.nr;
      assert.equal(hit, false, `${item.kind} title overlaps a node`);
    }
  }
  assert.equal(items[1].side, "right");
});

test("titles that still overlap after leaving a node are pulled apart", () => {
  const items = [
    { nx: 80, ny: 40, nr: 6, left: 50, top: 18, w: 70, h: 16 },
    { nx: 96, ny: 52, nr: 6, left: 58, top: 24, w: 70, h: 16 }
  ];
  const dots = [
    { nx: 80, ny: 40, nr: 6 },
    { nx: 96, ny: 52, nr: 6 }
  ];
  separateRoadmapTitles(items, 8, nodeObstacleBoxes(dots));
  const [a, b] = items;
  const overlapX = Math.min(a.left + a.w, b.left + b.w) - Math.max(a.left, b.left);
  const overlapY = Math.min(a.top + a.h, b.top + b.h) - Math.max(a.top, b.top);
  assert.ok(overlapX <= 0 || overlapY <= 0);
});

test("a title that covers a neighboring node moves clear and stays near its own node", () => {
  const items = [
    { nodeId: "option-notes", kind: "sat", nx: 70, ny: 40, nr: 8, w: 36, h: 14, side: "above", left: 52, top: 14 },
    { nodeId: "option-roadmaps", kind: "sat", nx: 96, ny: 72, nr: 8, w: 64, h: 14, side: "above", left: 48, top: 34 }
  ];
  const dots = [
    { nx: 70, ny: 40, nr: 8 },
    { nx: 96, ny: 72, nr: 8 }
  ];
  clearTitlesOffNodes(items, dots, 4);
  snapTitlesTowardNodes(items, dots, 4);
  clearTitlesOffNodes(items, dots, 4);
  for (const item of items) {
    for (const dot of dots) {
      const hit =
        item.left < dot.nx + dot.nr &&
        item.left + item.w > dot.nx - dot.nr &&
        item.top < dot.ny + dot.nr &&
        item.top + item.h > dot.ny - dot.nr;
      assert.equal(hit, false, `${item.nodeId} overlaps a node`);
    }
    const cx = item.left + item.w / 2;
    const cy = item.top + item.h / 2;
    assert.ok(Math.hypot(cx - item.nx, cy - item.ny) < 48, `${item.nodeId} drifted away from its node`);
  }
});

test("roadmap titles that sit too close are given the same pad", () => {
  const items = [
    { nx: 80, ny: 40, left: 40, top: 20, w: 70, h: 16 },
    { nx: 80, ny: 58, left: 42, top: 38, w: 70, h: 16 }
  ];
  separateRoadmapTitles(items, 8);
  const [a, b] = items[0].top <= items[1].top ? items : [items[1], items[0]];
  assert.ok(a.top + a.h + 8 <= b.top + 0.01);
});
