/**
 * The iPad app by touch: a long press does what a right-click does on a
 * computer (the menus of tasks, papers, notes, files…).
 *
 * Radix's menus have a long press of their own, but it gives up at the
 * first pointer movement, and a finger always moves a little; this one
 * allows a few pixels. Where a long press means something else — text
 * being typed or selected (fields, notes, the PDF's text) — the system's
 * own selection is left alone.
 */

/** How long a press is "long", and how far a finger may drift meanwhile. */
const PRESS_MS = 500;
const SLOP_PX = 10;

/** Where a long press selects text instead (the system's own handles). */
const TEXT =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-editor, .mupdf-text-layer, .selection-handle';

export function installLongPress(): () => void {
  let timer: number | null = null;
  let start: { x: number; y: number; target: Element } | null = null;
  // The tap that ends a long press shouldn't also click what's under it.
  let swallowClick = false;

  const cancel = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    start = null;
  };

  const onStart = (e: TouchEvent) => {
    cancel();
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    // The Pencil selects and draws; it doesn't open menus.
    if ((t as Touch & { touchType?: string }).touchType === "stylus") return;
    const target = e.target as Element | null;
    if (!target?.closest || target.closest(TEXT)) return;
    start = { x: t.clientX, y: t.clientY, target };
    timer = window.setTimeout(() => {
      // A task picked up to drag: its drag decides (planner-dnd.tsx).
      if (!start || document.documentElement.dataset.dragging) return cancel();
      const { x, y, target } = start;
      timer = null;
      start = null;
      const menu = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        screenX: x,
        screenY: y,
        button: 2,
        buttons: 2,
        view: window,
      });
      target.dispatchEvent(menu);
      swallowClick = true;
      window.setTimeout(() => {
        swallowClick = false;
      }, 600);
    }, PRESS_MS);
  };

  const onMove = (e: TouchEvent) => {
    if (!start) return;
    const t = e.touches[0];
    if (!t || Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLOP_PX) {
      cancel();
    }
  };

  const onClick = (e: MouseEvent) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  };

  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchmove", onMove, { passive: true });
  document.addEventListener("touchend", cancel, { passive: true });
  document.addEventListener("touchcancel", cancel, { passive: true });
  document.addEventListener("click", onClick, true);
  return () => {
    cancel();
    document.removeEventListener("touchstart", onStart);
    document.removeEventListener("touchmove", onMove);
    document.removeEventListener("touchend", cancel);
    document.removeEventListener("touchcancel", cancel);
    document.removeEventListener("click", onClick, true);
  };
}
