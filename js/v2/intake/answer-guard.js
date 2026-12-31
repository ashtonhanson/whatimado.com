/** Guards that keep intake from treating an off-script reply as the expected answer. */

import { isLocationSkip } from "../state/location.js";

const PLACE_WORD = /^[\p{L}\p{M}0-9 .,'’/-]+$/u;
const CONVERSATION =
  /\b(i|i'm|im|i've|ive|dont|don't|do not|didn't|did not|have|haven't|need|yes|no|yeah|yep|nope|safe|house|housing|home|job|help|please|thanks|thank)\b/i;

/**
 * @param {string} text
 * @param {{ allowSkip?: boolean, allowPostal?: boolean }} [options]
 */
export function looksLikePlaceAnswer(text, options = {}) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return false;
  if (options.allowSkip && isLocationSkip(trimmed)) return true;
  if (trimmed.length > 60) return false;
  if (/[?!]/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 6) return false;
  if (options.allowPostal && /^(skip|n\/a|na|none|not applicable|pass|\d{5}(?:-\d{4})?|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})$/i.test(trimmed)) {
    return true;
  }
  if (words.length > 2 && CONVERSATION.test(trimmed)) return false;
  if (words.length === 1 && CONVERSATION.test(trimmed) && !/^(usa|us|uk|uae)$/i.test(trimmed)) return false;
  return PLACE_WORD.test(trimmed);
}

/** Short place-like replies that should not be parsed as housing, ID, or similar chip answers. */
export function looksLikeBarePlaceReply(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return false;
  if (/^(usa|us|u\.s\.a?\.?|uk|united states|united kingdom|canada|mexico)$/i.test(trimmed)) return true;
  return looksLikePlaceAnswer(trimmed) && trimmed.split(/\s+/).length <= 3 && !CONVERSATION.test(trimmed);
}
