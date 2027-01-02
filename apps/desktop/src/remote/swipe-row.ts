/** A list row that slides left to show one button behind it, as in a messenger. */
import { el } from "./dom";

const WIDTH = 84;
/** Less than this is a tap with a shaky finger. */
const SLOP = 8;
/** A touch browser sends the click some time after the finger lifts. */
const CLICK_WAIT = 300;

/** The list is rebuilt on every change: which row is open outlives it. */
let openId: string | null = null;
let shut: () => void = () => {};

/**
 * Rebuilding the list under a finger loses the slide or the tap. The returned
 * function says whether to wait; `refresh` then runs once the finger is gone.
 */
export function holdWhileTouched(list: HTMLElement, refresh: () => void): () => boolean {
  let held = false;
  let missed = false;
  let timer = 0;
  list.addEventListener("pointerdown", () => {
    window.clearTimeout(timer);
    held = true;
  });
  const release = () => {
    if (!held) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      held = false;
      if (missed) refresh();
      missed = false;
    }, CLICK_WAIT);
  };
  for (const end of ["pointerup", "pointercancel", "pointerleave"]) list.addEventListener(end, release);
  return () => {
    missed ||= held;
    return held;
  };
}

export function closeSwipe(): void {
  shut();
  shut = () => {};
  openId = null;
}

export function swipeRow(id: string, row: HTMLButtonElement, label: string, onAction: () => void): HTMLElement {
  const action = el("button", { type: "button", className: "swipe-action", textContent: label });
  const node = el("div", { className: "swipe" }, action, row);
  let from = { x: 0, y: 0, left: 0 };
  let left = 0;
  let active = false;
  let moved = false;

  const place = (to: number) => {
    left = to;
    row.style.transform = to ? `translateX(${to}px)` : "";
    node.classList.toggle("open", to !== 0);
  };
  const settle = (open: boolean) => {
    if (!open) {
      place(0);
      if (openId === id) openId = null;
      return;
    }
    if (openId !== id) closeSwipe();
    openId = id;
    shut = () => place(0);
    place(-WIDTH);
  };
  if (openId === id) settle(true);

  row.onpointerdown = (e) => {
    if (e.button !== 0) return;
    from = { x: e.clientX, y: e.clientY, left };
    active = true;
    moved = false;
  };
  row.onpointermove = (e) => {
    if (!active) return;
    const dx = e.clientX - from.x;
    if (!moved) {
      if (Math.abs(dx) < SLOP || Math.abs(dx) < Math.abs(e.clientY - from.y)) return;
      moved = true;
      node.classList.add("dragging");
      row.setPointerCapture(e.pointerId);
    }
    place(Math.max(-WIDTH, Math.min(0, from.left + dx)));
  };
  const end = () => {
    if (!active) return;
    active = false;
    if (!moved) return;
    node.classList.remove("dragging");
    settle(left < -WIDTH / 2);
  };
  row.onpointerup = end;
  row.onpointercancel = end;
  // The click that ends a slide, or a tap while a button is showing, opens nothing.
  row.addEventListener(
    "click",
    (e) => {
      if (!moved && openId === null) return;
      e.stopImmediatePropagation();
      if (!moved) closeSwipe();
      moved = false;
    },
    { capture: true }
  );
  // Reached without a finger (VoiceOver, a keyboard): show what is focused.
  action.onfocus = () => settle(true);
  action.onclick = () => {
    closeSwipe();
    onAction();
  };
  return node;
}
