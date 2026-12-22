/** The root layout, innerHeight and visual viewport can resize on different
 * frames. Use the smallest visible height, in layout coordinates, only once. */
export function typingViewport(layoutHeight, visual, beforeFocus, keyboardRect, innerHeight = layoutHeight) {
  const top = Math.max(0, visual?.offsetTop ?? 0);
  const height = Math.min(visual?.height || innerHeight, innerHeight);
  const keyboardTop = keyboardRect?.height && keyboardRect.top > top ? keyboardRect.top : Infinity;
  const bottom = Math.min(layoutHeight, top + height, keyboardTop);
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
