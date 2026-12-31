import { missionDraftContextStamp } from "./mission-model.js";
import { reconcileResourceDraftStamps } from "./drafts.js";

/** @typedef {{
 *   missionsStages: unknown[],
 *   missionDrafts: unknown[],
 *   taskChats: Record<string, unknown>,
 *   focusMissionId: string | null,
 *   messages?: unknown[],
 *   threadBreak?: number | null,
 *   kind?: "roadmap" | "chat",
 *   profile?: unknown,
 *   location?: unknown,
 *   locationDraft?: unknown,
 *   profileIntakeStep?: string | null,
 *   completedIntakeSteps?: string[],
 *   intakeComplete?: boolean,
 *   clarifyingQuestionsAsked?: number,
 *   locationConfirmed?: boolean,
 *   awaitingPathModeChoice?: boolean,
 *   pathMode?: "direct"|"flexible"|null,
 *   turnCount?: number
 * }} RoadmapUndoSnapshot */

export const ROADMAP_UNDO_MAX = 25;

/** @param {unknown} value */
function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * @param {import("../state/journey.js").Journey} journey
 * @param {{
 *   kind?: "roadmap" | "chat",
 *   profile?: unknown,
 *   location?: unknown,
 *   locationDraft?: unknown
 * }} [options]
 * @returns {RoadmapUndoSnapshot}
 */
export function snapshotRoadmapState(journey, options = {}) {
  return {
    kind: options.kind || "roadmap",
    missionsStages: clone(journey.missionsStages || []),
    missionDrafts: clone(journey.missionDrafts || []),
    taskChats: clone(journey.taskChats || {}),
    focusMissionId: typeof journey.focusMissionId === "string" ? journey.focusMissionId : null,
    messages: clone(journey.messages || []),
    threadBreak: Number.isInteger(journey.threadBreak) ? journey.threadBreak : null,
    profile: options.profile ? clone(options.profile) : undefined,
    location: options.location ? clone(options.location) : undefined,
    locationDraft: options.locationDraft ? clone(options.locationDraft) : undefined,
    profileIntakeStep: journey.profileIntakeStep || null,
    completedIntakeSteps: clone(journey.completedIntakeSteps || []),
    intakeComplete: Boolean(journey.intakeComplete),
    clarifyingQuestionsAsked: Number(journey.clarifyingQuestionsAsked) || 0,
    locationConfirmed: Boolean(journey.locationConfirmed),
    awaitingPathModeChoice: Boolean(journey.awaitingPathModeChoice),
    pathMode: journey.pathMode === "direct" || journey.pathMode === "flexible" ? journey.pathMode : null,
    turnCount: Number(journey.turnCount) || 0
  };
}

/**
 * @param {import("../state/journey.js").Journey} journey
 * @param {{ kind?: "roadmap" | "chat" }} [options]
 */
export function pushRoadmapUndo(journey, options = {}) {
  if (!Array.isArray(journey.roadmapUndoStack)) journey.roadmapUndoStack = [];
  journey.roadmapUndoStack.push(snapshotRoadmapState(journey, options));
  if (journey.roadmapUndoStack.length > ROADMAP_UNDO_MAX) journey.roadmapUndoStack.shift();
}

/**
 * @param {import("../state/journey.js").Journey} journey
 */
export function canRoadmapUndo(journey) {
  return Boolean(journey.roadmapUndoStack?.length);
}

/**
 * Drop generated drafts that no longer match restored mission context.
 * @param {import("../state/journey.js").Journey} journey
 * @param {unknown[]} drafts
 */
function reconcileDraftsAfterRestore(journey, drafts) {
  const missions = (journey.missionsStages || []).flatMap((stage) => stage.missions || []);
  const byTitle = new Map(missions.map((mission) => [mission.title, mission]));
  return (drafts || [])
    .map((raw) => {
      if (!raw || typeof raw !== "object") return null;
      const draft = /** @type {{ missionTitle?: string, contextStamp?: string, body?: string }} */ (raw);
      const mission = byTitle.get(String(draft.missionTitle || ""));
      if (!mission?.title || !draft.body) return null;
      const stamp = missionDraftContextStamp(mission);
      if (!draft.contextStamp || draft.contextStamp !== stamp) return null;
      return { ...draft, contextStamp: stamp };
    })
    .filter(Boolean);
}

/**
 * @param {import("../state/journey.js").Journey} journey
 * @returns {{ ok: true, kind: "roadmap" | "chat" } | { ok: false, reason: string }}
 */
export function popRoadmapUndo(journey) {
  const stack = journey.roadmapUndoStack;
  if (!Array.isArray(stack) || !stack.length) {
    return { ok: false, reason: "Nothing to undo." };
  }
  const snap = /** @type {RoadmapUndoSnapshot} */ (stack.pop());
  journey.missionsStages = clone(snap.missionsStages) || [];
  journey.taskChats = clone(snap.taskChats) || {};
  journey.focusMissionId = snap.focusMissionId || null;
  journey.missionDrafts = reconcileDraftsAfterRestore(journey, snap.missionDrafts);
  journey.missionResources = reconcileResourceDraftStamps(journey);
  if (Array.isArray(snap.messages)) {
    journey.messages = clone(snap.messages) || [];
  }
  if (snap.threadBreak === null || Number.isInteger(snap.threadBreak)) {
    journey.threadBreak = snap.threadBreak ?? null;
  }
  if (snap.kind === "chat") {
    if ("profileIntakeStep" in snap) journey.profileIntakeStep = snap.profileIntakeStep || null;
    if (Array.isArray(snap.completedIntakeSteps)) journey.completedIntakeSteps = clone(snap.completedIntakeSteps) || [];
    if ("intakeComplete" in snap) journey.intakeComplete = Boolean(snap.intakeComplete);
    if ("clarifyingQuestionsAsked" in snap) journey.clarifyingQuestionsAsked = Number(snap.clarifyingQuestionsAsked) || 0;
    if ("locationConfirmed" in snap) journey.locationConfirmed = Boolean(snap.locationConfirmed);
    if ("awaitingPathModeChoice" in snap) journey.awaitingPathModeChoice = Boolean(snap.awaitingPathModeChoice);
    if ("pathMode" in snap) {
      journey.pathMode = snap.pathMode === "direct" || snap.pathMode === "flexible" ? snap.pathMode : null;
    }
    if ("turnCount" in snap) journey.turnCount = Number(snap.turnCount) || 0;
  }
  return {
    ok: true,
    kind: snap.kind || "roadmap",
    profile: snap.profile,
    location: snap.location,
    locationDraft: snap.locationDraft
  };
}
