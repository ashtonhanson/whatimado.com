/** Restore the intake question a user message was answering. */

import { emptyLocationDraft, emptyUserLocation, normalizeLocationDraft, normalizeUserLocation } from "../state/location.js";
import { emptyUserProfile, normalizeUserProfile } from "../state/user-profile.js";
import { INTAKE_STEP, getChipStep, isChipStep } from "./profile-chips.js";
import { isLocationStep } from "./location.js";

/**
 * @typedef {{
 *   profile: import("../state/user-profile.js").UserProfile,
 *   location: import("../state/location.js").UserLocation,
 *   locationDraft: import("../state/location.js").LocationDraft,
 *   profileIntakeStep: string | null,
 *   completedIntakeSteps: string[],
 *   intakeComplete: boolean,
 *   clarifyingQuestionsAsked: number,
 *   locationConfirmed: boolean,
 *   awaitingPathModeChoice: boolean,
 *   pathMode: "direct"|"flexible"|null,
 *   turnCount: number
 * }} IntakeCheckpoint
 */

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * @param {{
 *   journey: import("../state/journey.js").Journey,
 *   profile: import("../state/user-profile.js").UserProfile,
 *   location: import("../state/location.js").UserLocation,
 *   locationDraft: import("../state/location.js").LocationDraft
 * }} store
 * @returns {IntakeCheckpoint}
 */
export function captureIntakeCheckpoint(store) {
  const journey = store.journey;
  return {
    profile: normalizeUserProfile(store.profile),
    location: normalizeUserLocation(store.location),
    locationDraft: normalizeLocationDraft(store.locationDraft),
    profileIntakeStep: journey.profileIntakeStep || null,
    completedIntakeSteps: [...(journey.completedIntakeSteps || [])],
    intakeComplete: Boolean(journey.intakeComplete),
    clarifyingQuestionsAsked: Number(journey.clarifyingQuestionsAsked) || 0,
    locationConfirmed: Boolean(journey.locationConfirmed),
    awaitingPathModeChoice: Boolean(journey.awaitingPathModeChoice),
    pathMode: journey.pathMode === "direct" || journey.pathMode === "flexible" ? journey.pathMode : null,
    turnCount: Number(journey.turnCount) || 0
  };
}

/**
 * @param {unknown} raw
 * @returns {IntakeCheckpoint | null}
 */
export function normalizeIntakeCheckpoint(raw) {
  if (!raw || typeof raw !== "object") return null;
  const source = /** @type {Record<string, unknown>} */ (raw);
  return {
    profile: normalizeUserProfile(source.profile),
    location: normalizeUserLocation(source.location),
    locationDraft: normalizeLocationDraft(source.locationDraft),
    profileIntakeStep: typeof source.profileIntakeStep === "string" && source.profileIntakeStep ? source.profileIntakeStep : null,
    completedIntakeSteps: Array.isArray(source.completedIntakeSteps)
      ? source.completedIntakeSteps.map((step) => String(step || "")).filter(Boolean)
      : [],
    intakeComplete: Boolean(source.intakeComplete),
    clarifyingQuestionsAsked: Number(source.clarifyingQuestionsAsked) || 0,
    locationConfirmed: Boolean(source.locationConfirmed),
    awaitingPathModeChoice: Boolean(source.awaitingPathModeChoice),
    pathMode: source.pathMode === "direct" || source.pathMode === "flexible" ? source.pathMode : null,
    turnCount: Number(source.turnCount) || 0
  };
}

/**
 * @param {{
 *   journey: import("../state/journey.js").Journey,
 *   profile: import("../state/user-profile.js").UserProfile,
 *   location: import("../state/location.js").UserLocation,
 *   locationDraft: import("../state/location.js").LocationDraft
 * }} store
 * @param {IntakeCheckpoint} checkpoint
 */
export function restoreIntakeCheckpoint(store, checkpoint) {
  const next = normalizeIntakeCheckpoint(checkpoint);
  if (!next) return;
  store.profile = clone(next.profile);
  store.location = clone(next.location);
  store.locationDraft = clone(next.locationDraft);
  store.journey.profileIntakeStep = next.profileIntakeStep;
  store.journey.completedIntakeSteps = [...next.completedIntakeSteps];
  store.journey.intakeComplete = next.intakeComplete;
  store.journey.clarifyingQuestionsAsked = next.clarifyingQuestionsAsked;
  store.journey.locationConfirmed = next.locationConfirmed;
  store.journey.awaitingPathModeChoice = next.awaitingPathModeChoice;
  store.journey.pathMode = next.pathMode;
  store.journey.turnCount = next.turnCount;
}

function advisorTextBefore(messages, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (messages[i]?.role !== "user") return String(messages[i]?.content || "");
  }
  return "";
}

function inferStepFromAdvisor(text) {
  const asked = String(text || "");
  if (!asked) return null;
  for (const step of Object.values(INTAKE_STEP)) {
    const spec = getChipStep(step);
    if (spec?.prompt && asked.includes(spec.prompt.slice(0, 48))) return step;
  }
  if (/what country do you live in/i.test(asked)) return INTAKE_STEP.LOCATION_COUNTRY;
  if (/what state, province, or region/i.test(asked)) return INTAKE_STEP.LOCATION_REGION;
  if (/what city or town/i.test(asked)) return INTAKE_STEP.LOCATION_CITY;
  if (/zip or postal code/i.test(asked)) return INTAKE_STEP.LOCATION_POSTAL;
  if (/what should i call you/i.test(asked)) return INTAKE_STEP.NAME;
  if (/did i miss something|what you can already do|already good at/i.test(asked)) return INTAKE_STEP.CLARIFYING;
  return null;
}

const STEP_ORDER = [
  INTAKE_STEP.CLARIFYING,
  INTAKE_STEP.ID,
  INTAKE_STEP.HOUSING,
  INTAKE_STEP.TRANSPORT,
  INTAKE_STEP.DEPENDENTS,
  INTAKE_STEP.INCOME,
  INTAKE_STEP.PATH,
  INTAKE_STEP.FOUNDER,
  INTAKE_STEP.WORK_MODE,
  INTAKE_STEP.BUSINESS_SETUP,
  INTAKE_STEP.SKILLS,
  INTAKE_STEP.RELOCATE,
  INTAKE_STEP.LOCATION_COUNTRY,
  INTAKE_STEP.LOCATION_REGION,
  INTAKE_STEP.LOCATION_CITY,
  INTAKE_STEP.LOCATION_POSTAL,
  INTAKE_STEP.NAME
];

function clearStepField(profile, step) {
  const next = normalizeUserProfile(profile);
  if (step === INTAKE_STEP.ID) next.idStatus = "";
  if (step === INTAKE_STEP.HOUSING) next.housingStatus = "";
  if (step === INTAKE_STEP.TRANSPORT) next.transportStatus = "";
  if (step === INTAKE_STEP.DEPENDENTS) next.dependentSupport = "";
  if (step === INTAKE_STEP.INCOME) next.incomeUrgency = "";
  if (step === INTAKE_STEP.PATH) next.pathPreference = "";
  if (step === INTAKE_STEP.FOUNDER) next.founderStage = "";
  if (step === INTAKE_STEP.WORK_MODE || step === INTAKE_STEP.BUSINESS_SETUP) next.workMode = "";
  if (step === INTAKE_STEP.SKILLS) next.skills = "";
  if (step === INTAKE_STEP.RELOCATE) next.willingToRelocate = "";
  if (step === INTAKE_STEP.NAME) next.name = "";
  return next;
}

function rewindProfileFromStep(profile, step) {
  const start = STEP_ORDER.indexOf(step);
  let next = normalizeUserProfile(profile);
  if (start < 0) return next;
  STEP_ORDER.slice(start).forEach((item) => {
    next = clearStepField(next, item);
  });
  return next;
}

/**
 * Old chats have no saved checkpoint. Rebuild the question state from the prompt above the answer.
 * @param {import("../state/journey.js").Journey} journey
 * @param {import("../state/user-profile.js").UserProfile} profile
 * @param {import("../state/location.js").UserLocation} location
 * @param {import("../state/location.js").LocationDraft} locationDraft
 * @param {number} index
 * @returns {IntakeCheckpoint}
 */
export function inferCheckpointBeforeMessage(journey, profile, location, locationDraft, index) {
  const messages = Array.isArray(journey.messages) ? journey.messages : [];
  const step = inferStepFromAdvisor(advisorTextBefore(messages, index));
  const remainingUsers = messages.slice(0, index).filter((turn) => turn.role === "user").length;
  const checkpoint = captureIntakeCheckpoint({ journey, profile, location, locationDraft });
  checkpoint.turnCount = remainingUsers;
  if (!step) {
    if (index <= 0) {
      checkpoint.profile = emptyUserProfile();
      checkpoint.location = emptyUserLocation();
      checkpoint.locationDraft = emptyLocationDraft();
      checkpoint.profileIntakeStep = null;
      checkpoint.completedIntakeSteps = [];
      checkpoint.intakeComplete = false;
      checkpoint.clarifyingQuestionsAsked = 0;
      checkpoint.locationConfirmed = false;
      checkpoint.pathMode = null;
    }
    return checkpoint;
  }

  const start = STEP_ORDER.indexOf(step);
  checkpoint.profileIntakeStep = step;
  checkpoint.intakeComplete = false;
  checkpoint.awaitingPathModeChoice = step === INTAKE_STEP.PATH_MODE;
  checkpoint.completedIntakeSteps = (checkpoint.completedIntakeSteps || []).filter((item) => {
    const at = STEP_ORDER.indexOf(item);
    return start < 0 || at < start;
  });
  checkpoint.profile = rewindProfileFromStep(checkpoint.profile, step);
  if (isChipStep(step) || step === INTAKE_STEP.CLARIFYING || step === INTAKE_STEP.LOCATION_COUNTRY) {
    checkpoint.location = emptyUserLocation();
    checkpoint.locationDraft = emptyLocationDraft();
    checkpoint.locationConfirmed = false;
  } else if (isLocationStep(step) || step === INTAKE_STEP.NAME) {
    checkpoint.locationConfirmed = false;
    if (step === INTAKE_STEP.LOCATION_REGION) checkpoint.locationDraft.region = "";
    if (step === INTAKE_STEP.LOCATION_CITY || step === INTAKE_STEP.LOCATION_POSTAL || step === INTAKE_STEP.NAME) {
      checkpoint.locationDraft.city = step === INTAKE_STEP.LOCATION_CITY ? "" : checkpoint.locationDraft.city;
    }
    if (step === INTAKE_STEP.LOCATION_POSTAL || step === INTAKE_STEP.NAME) checkpoint.locationDraft.postal = "";
    if (step === INTAKE_STEP.LOCATION_CITY) checkpoint.locationDraft.postal = "";
  }
  return checkpoint;
}

export function checkpointForUserMessage(journey, profile, location, locationDraft, index) {
  const turn = journey.messages?.[index];
  return normalizeIntakeCheckpoint(turn?.before) || inferCheckpointBeforeMessage(journey, profile, location, locationDraft, index);
}
