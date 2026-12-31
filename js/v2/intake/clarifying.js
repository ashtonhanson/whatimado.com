/** One-question clarifying prompts. Skip PHI. Chips collect structured facts separately. */

import { isClosedTestingFlow, mentionsHousingInstability, mentionsReentryHardship } from "./persona-signals.js";

export function isFounderOrProjectPrompt(text) {
  const raw = String(text || "");
  const q = raw.toLowerCase();
  const score = [
    /\bwhatimado\b/,
    /\bbuilding\b.*\b(site|app|product|platform|project|business)\b/,
    /\bbusiness plan\b/,
    /\b(mobile )?(application|app|platform|startup)\b/,
    /\btarget (?:audience|market)\b/,
    /\b(grant|sponsor|nonprofit|workforce program)\b/,
    /\bpossibility map\b/,
    /\b(closed (?:data|beta|alpha)|functionality test|functional test|founding users|beta test)\b/,
    /\b(go[- ]to[- ]market|monetization|early users)\b/
  ].filter((pattern) => pattern.test(q)).length;
  return score >= 2 || (/\bwhatimado\b/.test(q) && raw.length > 350);
}

function mentionsStability(text) {
  return /\b(id\b|driver'?s license|housing|shelter|homeless|reentry|incarcerat|parole|released|got out)\b/i.test(
    String(text || "")
  );
}

/**
 * Housing loss or reentry: their own words say gear and a workspace cannot be assumed.
 * @param {string} userText
 * @param {string} [transcript] Only the User lines count; advisor wording must not trip it.
 */
export function lacksBasicResources(userText, transcript = "") {
  const userLines = String(transcript || "")
    .split(/\n\n/)
    .filter((line) => line.startsWith("User:"))
    .join("\n");
  const blob = `${userText || ""}\n${userLines}`;
  return mentionsHousingInstability(blob) || mentionsReentryHardship(blob);
}

const RESOURCE_REALITY =
  "RESOURCE REALITY: They are without stable housing or rebuilding basics. Never assume they own or can privately use a computer, software, " +
  "internet, a phone plan, a car, savings, or a place to work, and never ask what is stopping them as if work were a choice. " +
  "If a skill needs gear (design, illustration, coding, editing), ask what they can reach today, like a phone, a library or workforce center computer, " +
  "or a shelter program, or what they could show of their past work.\n";

/** A correction, hedge, or change of subject should keep the listening turn open. */
export function isClarifyingCorrection(text) {
  const reply = String(text || "").trim();
  if (!reply) return false;
  return /\b(i meant|i mean|actually|wait|no[,.]|not (?:that|quite|really)|rather|instead|you misunderstood|that'?s not|thats not|i was (?:talking|saying)|more like|kind of stuff|type of stuff)\b/i.test(
    reply
  );
}

/**
 * Stay in the ability conversation long enough to catch a misunderstanding.
 * The first reply is never enough. A later "yes" can mean the restatement was right.
 * A correction never ends the listening turn by itself.
 * @param {string} text
 * @param {number} questionsAsked
 */
export function shouldAdvancePastClarifying(text, questionsAsked) {
  const reply = String(text || "").trim();
  const asked = Number(questionsAsked) || 0;
  if (!reply || asked < 1) return false;
  if (/\b(move on|that'?s all|let'?s continue|lets continue|go ahead|i'?m ready|im ready|that'?s enough|skip ahead)\b/i.test(reply)) {
    return true;
  }
  if (isClarifyingCorrection(reply) && asked < 6) return false;
  if (asked >= 3) return true;
  if (asked >= 2 && /^(yes|yep|yeah|correct|right|exactly|that'?s right|thats right|you got it|sounds right)\b/i.test(reply)) {
    return true;
  }
  return false;
}

/**
 * Human lead-in before the first structured question, so the chat does not snap into a checklist.
 * @param {string} lastUserText
 * @param {string} firstUserText
 */
export function clarifyingToIntakeBridge(lastUserText, firstUserText = "") {
  const last = String(lastUserText || "").trim();
  const opening = String(firstUserText || "").trim();
  const hardship = mentionsStability(opening) || mentionsStability(last) || lacksBasicResources(opening);
  const heard = last
    ? `I heard you: ${last.replace(/\s+/g, " ").slice(0, 140)}${last.length > 140 ? "…" : ""}.`
    : "Thanks for walking me through that.";
  if (hardship) {
    return `${heard} That helps me keep the plan realistic. Before we map options, I need one practical detail that changes which local help we can actually use.`;
  }
  return `${heard} That gives me a clearer picture. Before we map options, one practical detail will help the next steps fit your situation.`;
}

/**
 * @param {string} userText
 * @param {{ pathMode?: string | null, turn?: number, transcript?: string }} [options]
 */
export function buildClarifyingPrompt(userText, options = {}) {
  const safe = String(userText || "").trim().slice(0, 2000) || "[details omitted — career focus only]";
  const pathNote = " They will get flexible options at every step, so do not ask them to choose a direct or flexible path.";
  const turn = Number(options.turn) || 1;
  const transcript = String(options.transcript || "").trim().slice(0, 2500);
  const listen =
    "LISTEN FIRST: Start with one or two short sentences that show you heard their latest words, including hesitation, hardship, or a correction. Use their wording when you can. Do not skip straight to a new topic.\n" +
    "If they corrected you, accept the correction before asking anything else.\n" +
    "If they sound unsure, tired, or in a hard spot, name that gently without drama or pity.\n" +
    "Then ask exactly ONE short question that follows from what they just said.\n";
  const offScript =
    "If they answer a different question, refuse, joke, correct you, or go off topic, acknowledge what they actually said, show that you understand why they said it, and gently bring the same thread back. Do not treat an unrelated reply as the answer, and do not jump to ID, housing paperwork, or location.\n";
  const knownFacts =
    "KNOWN FACTS: Treat everything in their opening message as already known — job, business idea, assets, vehicle, constraints, skills. " +
    "Never re-ask a fact they already stated. Dig deeper on what they said (e.g. if they have a van, ask if it is big enough and reliable — do not ask whether they have transport). " +
    "If they said they want to start their own business, do not ask hired vs own. " +
    "Do not offer a generic skills menu (customer service, writing, hands-on, creative, teaching). " +
    "Keep it like a natural conversation, not a checklist. Only bring up vehicle, ID, or shelter if a clear gap appears.\n";
  const resources = lacksBasicResources(userText, transcript) ? RESOURCE_REALITY : "";

  if (turn >= 2) {
    return (
      "You are whatimado — a warm career and life planning peer, not a licensed professional.\n" +
      "PRIVACY: Do not collect or repeat medical, substance-use, or mental-health details.\n" +
      knownFacts +
      resources +
      listen +
      offScript +
      "If their latest message corrects you, accept the correction in their words before you restate anything.\n" +
      "Restate in one sentence what you think they can already do or enjoy, using their latest wording.\n" +
      "Then ask exactly ONE short question to check whether you misunderstood. Invite them to correct you.\n" +
      "Do not list career options. Do not ask about ID, housing, transport, children, or where they live unless they raised a gap. Plain text only.\n\n" +
      `Conversation:\n${transcript || `User: ${safe}`}${pathNote}`
    );
  }

  if (isFounderOrProjectPrompt(userText) || isClosedTestingFlow(userText)) {
    return (
      "You are whatimado, a practical advisor helping someone grow a product or site — not a personal job hunt.\n" +
      knownFacts +
      listen +
      offScript +
      "Ask ONE short follow-up about stage: still testing, first real users, a partner pilot, or funding.\n" +
      "Reference something specific they said. Plain text only. Do not ask where they live.\n\n" +
      `Founder message:\n${safe}${pathNote}`
    );
  }

  if (mentionsStability(userText)) {
    return (
      "You are whatimado, an empathetic career/life planning peer. This person may be rebuilding basics before job boards.\n" +
      knownFacts +
      resources +
      listen +
      offScript +
      "First acknowledge the hard part of what they said, then ask ONE short question that builds on a skill, schedule, asset, or what feels workable.\n" +
      "Do not re-ask vehicle, ID, housing, or children if they already covered it. Do not ask about medical, substance-use, or mental-health history. Plain text only.\n\n" +
      `User: ${safe}${pathNote}`
    );
  }

  return (
    "You are whatimado — a warm career and life planning peer, not a licensed professional.\n" +
    "PRIVACY: Do not collect or repeat medical, substance-use, or mental-health details.\n" +
    knownFacts +
    resources +
    listen +
    offScript +
    "Ask exactly ONE short clarifying question that builds on something specific they already said.\n" +
    "Leave room for them to correct a misunderstanding. Do not rush them toward a plan.\n" +
    "Do not ask about ID, housing, transport, children, or where they live unless they raised a gap. Do not list career options yet. Plain text only.\n\n" +
    `User: ${safe}${pathNote}`
  );
}

export function clarifyingFallback(userText) {
  if (isFounderOrProjectPrompt(userText) || isClosedTestingFlow(userText)) {
    return "Where is the project at right now — still testing, first users, a partner pilot, or looking for funding?";
  }
  if (mentionsStability(userText)) {
    return "I'm glad you reached out. We can take this one step at a time. What's one practical thing already going well that we should protect while the basics get stable?";
  }
  return "I'm glad you reached out. What's one thing you're already good at — or used to enjoy — that we should not ignore?";
}

/**
 * Fallback when a later clarifying turn cannot reach the model.
 * Stay with the last reply instead of jumping to a checklist question.
 * @param {string} lastUserText
 * @param {string} [firstUserText]
 */
export function clarifyingFollowupFallback(lastUserText, firstUserText = "") {
  const last = String(lastUserText || "").trim();
  const hardship = mentionsStability(firstUserText) || mentionsStability(last) || lacksBasicResources(firstUserText);
  if (isClarifyingCorrection(last)) {
    return hardship
      ? "Thanks for correcting me. I want to stay with what you actually meant, and keep this realistic for where you are. What kind of work did you have in mind?"
      : "Thanks for correcting me. I want to stay with what you actually meant. What kind of work did you have in mind?";
  }
  if (hardship) {
    return "I'm still with you. I want to be sure I heard the last part. Did I miss something about what you can already do?";
  }
  return "Thanks for saying that. I want to be sure I heard you. Did I miss something about what you can already do?";
}
