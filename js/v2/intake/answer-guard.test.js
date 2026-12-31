import assert from "node:assert/strict";
import test from "node:test";
import { looksLikeBarePlaceReply, looksLikePlaceAnswer } from "./answer-guard.js";
import { parseHousingStatus, parseIdStatus } from "./profile-chips.js";
import { applyLocationAnswer } from "./location.js";
import { INTAKE_STEP } from "./profile-chips.js";
import { emptyLocationDraft } from "../state/location.js";
import { inferCheckpointBeforeMessage } from "./edit-rewind.js";
import { createEmptyJourney } from "../state/journey.js";
import { emptyUserProfile } from "../state/user-profile.js";
import { emptyUserLocation } from "../state/location.js";

test("housing replies that mention no house stay needs, even if they also say safe", () => {
  assert.equal(parseHousingStatus("No I dont have a house right now. Safe, is a luck of the draw kind of thing."), "needs");
  assert.equal(parseHousingStatus("I have a reliable place"), "has");
  assert.equal(parseHousingStatus("USA"), "");
});

test("id chip still accepts the on-hand answer", () => {
  assert.equal(parseIdStatus("I have one on hand"), "has");
});

test("place answers reject a housing sentence and keep USA", () => {
  assert.equal(looksLikePlaceAnswer("USA"), true);
  assert.equal(looksLikePlaceAnswer("Austin"), true);
  assert.equal(looksLikePlaceAnswer("No I dont have a house right now. Safe?"), false);
  assert.equal(looksLikeBarePlaceReply("USA"), true);
  const rejected = applyLocationAnswer(
    INTAKE_STEP.LOCATION_CITY,
    "No I dont have a house right now. Safe, is a luck of the draw kind of thing.",
    { ...emptyLocationDraft(), country: "USA", region: "Texas" }
  );
  assert.equal(rejected.ok, false);
  assert.equal(rejected.draft.city, "");
});

test("editing a housing answer infers the housing chip step from the prompt above it", () => {
  const journey = createEmptyJourney();
  journey.messages = [
    { role: "assistant", content: "Housing changes which resources we can unlock and how we order your first steps. Do you have a safe place you can reliably stay for the next week, or should finding that be part of the plan?" },
    { role: "user", content: "USA" }
  ];
  journey.profileIntakeStep = INTAKE_STEP.LOCATION_POSTAL;
  journey.intakeComplete = false;
  const checkpoint = inferCheckpointBeforeMessage(
    journey,
    emptyUserProfile(),
    emptyUserLocation(),
    emptyLocationDraft(),
    1
  );
  assert.equal(checkpoint.profileIntakeStep, INTAKE_STEP.HOUSING);
  assert.equal(checkpoint.intakeComplete, false);
});
