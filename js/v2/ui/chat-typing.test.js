import assert from "node:assert/strict";
import test from "node:test";
import { typingSheetTop, typingViewport } from "../dock/typing-viewport.js";
import { typingDelay } from "./reply-typing.js";

test("Android layout resize opens the keyboard dock without subtracting the keyboard twice", () => {
  const resized = typingViewport(428, { height: 428, offsetTop: 0 }, 892);
  assert.deepEqual(resized, { top: 0, bottom: 428, inset: 0, open: true });
  assert.deepEqual(typingViewport(428, null, 892), resized);
  assert.equal(typingViewport(892, { height: 892 }, 892).open, false);
});

test("visual-only resize accounts for Safari panning and keyboard overlays", () => {
  const panned = typingViewport(844, { height: 390, offsetTop: 26 }, 844);
  assert.deepEqual(panned, { top: 26, bottom: 416, inset: 428, open: true });
  const overlay = typingViewport(844, { height: 844 }, 844, { top: 410, height: 434 });
  assert.equal(overlay.bottom, 410);
  assert.equal(overlay.open, true);
  assert.equal(typingViewport(844, { height: 820 }, 844).open, false);
});

test("a shorter window does not imply the fixed layout has also shrunk", () => {
  const visible = { top: 0, bottom: 370, inset: 474, open: true };
  // The window can resize first, before VisualViewport catches up.
  assert.deepEqual(typingViewport(844, { height: 844 }, 844, null, 370), visible);
  assert.deepEqual(typingViewport(844, null, 844, null, 370), visible);
  const panned = typingViewport(844, { height: 390, offsetTop: 26 }, 844, null, 390);
  assert.deepEqual(panned, { top: 26, bottom: 416, inset: 428, open: true });
  // When the layout catches up, do not lift the prompt a second time.
  assert.deepEqual(typingViewport(370, { height: 844 }, 844, null, 370), { ...visible, inset: 0 });
});

test("the sheet keeps its snap or moves just enough for the reply and growing input", () => {
  const viewport = typingViewport(428, null, 892);
  assert.equal(typingSheetTop(120, viewport, 56, 90, 130), 120);
  assert.equal(typingSheetTop(223, viewport, 56, 130, 130), 144);
  assert.equal(typingSheetTop(790, viewport, 56, 130, 900), 56);
  assert.equal(typingSheetTop(790, { top: 0, bottom: 180 }, 56, 135, 900), 45);
});

test("reply cadence varies, with longer pauses after punctuation and line breaks", () => {
  const typical = () => 0.5;
  assert.equal(typingDelay("a", () => 0), 90);
  assert.equal(typingDelay("a", typical), 180);
  assert.ok(typingDelay(",", typical) > typingDelay("a", typical));
  for (const end of [".", "?", "!", "\n"]) {
    assert.ok(typingDelay(end, typical) > typingDelay(",", typical));
  }
});
