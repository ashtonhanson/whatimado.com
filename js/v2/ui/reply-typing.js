// One reveal per conversation. Persistence and the next turn never wait on the animation.
const active = new WeakMap();
const segmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;

/** About 55–60 words/minute, with longer pauses at natural breaks. */
export function typingDelay(character, random = Math.random) {
  const key = 90 + random() * 180;
  if (/[.!?…\n]/u.test(character)) return key + 250 + random() * 350;
  if (/[,;:—]/u.test(character)) return key + 100 + random() * 180;
  return key;
}

// Copy the already formatted DOM, never partial HTML or raw Markdown.
function* reveal(source, target) {
  for (const node of source.childNodes) {
    const copy = node.cloneNode(false);
    if (node.nodeType === Node.TEXT_NODE) {
      copy.data = "";
      target.append(copy);
      for (const part of segmenter?.segment(node.data) ?? node.data) {
        const character = part.segment ?? part;
        copy.appendData(character);
        yield character;
      }
    } else {
      target.append(copy);
      if (node.nodeName === "BR") yield "\n";
      else yield* reveal(node, copy);
    }
  }
}

export function finishReply(thread) {
  active.get(thread)?.();
}

export function typeReply(thread, message, follow) {
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (motion.matches || document.hidden) return;

  const body = message.querySelector(".v2-msg-body");
  const check = message.querySelector(".v2-msg-check");
  const preview = body.cloneNode(false);
  // The live region announces the complete response once, not every keystroke.
  preview.setAttribute("aria-hidden", "true");
  body.classList.add("sr-only");
  body.after(preview);
  if (check) check.hidden = true;
  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = "v2-msg__reveal";
  skip.textContent = "Show full reply";
  message.querySelector(".v2-msg-label").append(skip);

  const scroller = message.closest(".v2-mission-chat__thread, .whatimado-frame__body");
  const steps = reveal(body, preview);
  let timer;
  function finish() {
    clearTimeout(timer);
    active.delete(thread);
    document.removeEventListener("visibilitychange", finish);
    motion.removeEventListener("change", finish);
    preview.remove();
    skip.remove();
    body.classList.remove("sr-only");
    if (check) check.hidden = false;
  }

  function tick() {
    if (!message.isConnected) return finish();
    // Only follow a reader who was already at the end of the conversation.
    const atEnd = follow && scroller &&
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 32;
    const next = steps.next();
    if (next.done) finish();
    else timer = setTimeout(tick, typingDelay(next.value));
    if (atEnd) scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
  }

  active.set(thread, finish);
  skip.addEventListener("click", finish, { once: true });
  document.addEventListener("visibilitychange", finish);
  motion.addEventListener("change", finish);
  tick();
}
