/** Fixed elements use layout coordinates. A resized layout has already lost the
 * keyboard height, so only subtract the part still covering that layout. */
export function typingViewport(layoutHeight, visual, beforeFocus, keyboardRect) {
  const top = visual?.offsetTop ?? 0;
  const height = visual?.height ?? layoutHeight;
  const bottom = Math.min(layoutHeight, top + height, keyboardRect?.height ? keyboardRect.top : Infinity);
  const inset = Math.max(0, layoutHeight - bottom);
  return {
    top,
    bottom,
    inset,
    open: inset > 48 || layoutHeight - height > 48 || beforeFocus - layoutHeight > 48
  };
}

/** Keep the selected snap until it would crowd the reply. Never push the
 * composer below the keyboard, even in landscape with very little height. */
export function typingSheetTop(originalTop, viewport, header, chrome, replyHeight) {
  const latestTop = viewport.bottom - chrome;
  const ceiling = Math.max(viewport.top, header);
  const needed = Math.max(96, replyHeight + 24);
  return Math.max(viewport.top, Math.min(originalTop, latestTop, Math.max(ceiling, latestTop - needed)));
}
