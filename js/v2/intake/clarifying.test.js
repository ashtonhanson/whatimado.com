import assert from "node:assert/strict";
import test from "node:test";
import {
  buildClarifyingPrompt,
  clarifyingFollowupFallback,
  clarifyingToIntakeBridge,
  isClarifyingCorrection,
  lacksBasicResources,
  shouldAdvancePastClarifying
} from "./clarifying.js";

const HOMELESS_DESIGNER = "I'm homeless and looking for a job. I know how to do graphic design and illustration.";

test("a homeless designer is never assumed to have a computer", () => {
  assert.equal(lacksBasicResources(HOMELESS_DESIGNER), true);
  assert.match(buildClarifyingPrompt(HOMELESS_DESIGNER), /Never assume they own or can privately use a computer/);
  const followUp = buildClarifyingPrompt(HOMELESS_DESIGNER, {
    turn: 2,
    transcript: `User: ${HOMELESS_DESIGNER}\n\nAdvisor: What can you reach today?\n\nUser: mostly my phone`
  });
  assert.match(followUp, /RESOURCE REALITY/);
});

test("housed users and advisor wording do not trigger the resource rule", () => {
  assert.equal(lacksBasicResources("I do graphic design from home and want more clients."), false);
  assert.equal(lacksBasicResources("I fix bikes", "Advisor: Is a shelter program helping you?\n\nUser: no, I have an apartment"), false);
  assert.doesNotMatch(buildClarifyingPrompt("I do graphic design from home and want more clients."), /RESOURCE REALITY/);
});

test("the first ability answer does not end the conversation", () => {
  assert.equal(shouldAdvancePastClarifying("I can cook and I like fixing bikes", 1), false);
  assert.equal(shouldAdvancePastClarifying("yes I cook", 1), false);
});

test("a later yes means the restatement was right", () => {
  assert.equal(shouldAdvancePastClarifying("yes, that's right", 2), true);
  assert.equal(shouldAdvancePastClarifying("No, I meant teaching, not cooking", 2), false);
});

test("the user can ask to move on after the first question", () => {
  assert.equal(shouldAdvancePastClarifying("that's all, let's continue", 1), true);
  assert.equal(shouldAdvancePastClarifying("move on", 0), false);
});

test("a correction keeps the listening turn open instead of jumping to intake", () => {
  assert.equal(isClarifyingCorrection("i meant landscaping type of stuff"), true);
  assert.equal(shouldAdvancePastClarifying("i meant landscaping type of stuff", 3), false);
  assert.equal(shouldAdvancePastClarifying("yard work I guess", 3), true);
});

test("the intake bridge reflects the last reply and the hard situation", () => {
  const bridge = clarifyingToIntakeBridge("yard work I guess", "im homeless I need some help");
  assert.match(bridge, /yard work I guess/);
  assert.match(bridge, /realistic|practical detail/);
});

test("clarifying prompts ask the advisor to listen before the next question", () => {
  assert.match(buildClarifyingPrompt("im homeless I need some help"), /LISTEN FIRST/);
  assert.match(buildClarifyingPrompt("im homeless I need some help"), /acknowledge the hard part/);
  assert.match(
    buildClarifyingPrompt("im homeless I need some help", { turn: 2, transcript: "User: i meant landscaping type of stuff" }),
    /accept the correction/
  );
});

test("a later fallback acknowledges a correction instead of jumping topics", () => {
  const reply = clarifyingFollowupFallback("i meant landscaping type of stuff", "im homeless I need some help");
  assert.match(reply, /correcting me/);
  assert.match(reply, /realistic|where you are/);
  assert.doesNotMatch(reply, /government photo ID|ZIP|where do you live/i);
});
