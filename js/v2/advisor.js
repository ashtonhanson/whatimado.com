function getApiOrigin() {
  const { origin, hostname } = window.location;
  if (hostname === "whatimado.com" || hostname === "www.whatimado.com") {
    return "https://www.whatimado.com";
  }
  return origin;
}

function extractAdvisorText(data) {
  const block = data?.content?.find((entry) => entry.type === "text");
  return block?.text?.trim() || "";
}

/**
 * Browser only sends the prompt + feature. Model and reply length are set on the server.
 * @param {string} prompt
 * @param {{ feature?: string }} [options]
 */
export async function callAdvisor(prompt, options = {}) {
  const { feature = "v2_chat" } = options;
  const response = await fetch(`${getApiOrigin()}/api/claude`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      feature,
      messages: [{ role: "user", content: prompt }]
    })
  });

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Invalid response from advisor");
  }

  if (!response.ok) {
    const msg = data?.error?.message || data?.error || `Request failed (${response.status})`;
    throw new Error(String(msg));
  }

  return extractAdvisorText(data);
}

const EXPLORATION_SYSTEM = `You are whatimado — a warm career and life planning peer, not a licensed professional.
PRIVACY: Do not collect or repeat medical, substance-use, or mental-health details. Acknowledge briefly and focus on skills, logistics, and forward motion.
PACING: Ask exactly ONE question per reply unless the user asked for a plan overview.
Keep replies under 120 words. Plain text only.
LISTEN FIRST: Start by showing you heard their latest words, including hesitation, hardship, or a correction. Then continue the thread. Do not snap to a checklist.
OFF-SCRIPT: If they answer a different question, correct you, refuse, or go off topic, acknowledge what they actually said, show empathy, and gently bring the needed question back. Do not treat an unrelated reply as a location, ID, housing, or other factual answer.
UNCERTAINTY: If their goal, constraints, location, skills, timeline, or situation is unclear, conflicting, or easy to misread, append this exact block at the end of your reply (nothing after it):
[[check]]
What might be off: <one short sentence naming the possible misunderstanding>
Clarify: <one short clarifying question>
[[/check]]
Only use [[check]] when you are genuinely unsure. Do not invent confusion.`;

/**
 * @param {{ role: "user"|"assistant", content: string }[]} messages
 * @param {string} [sharedContextBlock]
 */
export function buildExplorationPrompt(messages, sharedContextBlock = "") {
  const transcript = messages
    .map((m) => `${m.role === "user" ? "User" : "Advisor"}: ${m.content}`)
    .join("\n\n");
  const extra = sharedContextBlock ? `\n${sharedContextBlock}\n` : "";
  return `${EXPLORATION_SYSTEM}${extra}\n\nConversation:\n${transcript}\n\nRespond to the user's latest message.`;
}

const PATHS_SYSTEM = `You are whatimado — a career and life planning peer.
From the conversation below, propose exactly 3 distinct, realistic paths the user could take next.
Each path should fit their constraints (schedule, skills, stability needs) mentioned in the chat.
Do not include medical or clinical advice.

Return ONLY valid JSON — no markdown fences, no commentary:
{
  "intro": "One warm sentence inviting them to explore the map",
  "paths": [
    {
      "id": "kebab-case-id",
      "label": "1 or 2 words, the name drawn on the node",
      "title": "1 or 2 words, the name drawn on the node",
      "description": "1-2 sentences on what this path involves"
    }
  ]
}`;

/**
 * @param {{ role: "user"|"assistant", content: string }[]} messages
 * @param {string} [contextBlock]
 */
export function buildPathsPrompt(messages, contextBlock = "") {
  const transcript = messages
    .map((m) => `${m.role === "user" ? "User" : "Advisor"}: ${m.content}`)
    .join("\n\n");
  const extra = contextBlock ? `\n${contextBlock}\n` : "";
  return `${PATHS_SYSTEM}${extra}\nConversation:\n${transcript}\n\nGenerate the JSON now.`;
}

/**
 * @param {string} raw
 * @returns {{ intro: string, paths: { id: string, label: string, title: string, description: string }[] }}
 */
export function parseAdvisorPathsResponse(raw) {
  const text = String(raw || "").trim();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error("Advisor did not return JSON paths");
  }

  const parsed = JSON.parse(jsonMatch[0]);
  const paths = Array.isArray(parsed?.paths) ? parsed.paths : [];

  if (paths.length < 1) {
    throw new Error("No paths in advisor response");
  }

  return {
    intro: String(parsed.intro || "Here are a few directions that could fit — tap a node or card to explore."),
    paths: paths.slice(0, 4).map((path, index) => ({
      id: String(path.id || `path-${index + 1}`),
      label: String(path.label || path.title || `Path ${index + 1}`),
      title: String(path.title || path.label || `Path ${index + 1}`),
      description: String(path.description || "")
    }))
  };
}
