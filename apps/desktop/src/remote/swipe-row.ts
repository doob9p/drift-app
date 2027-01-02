/** A list row that slides left to show one button behind it, as in a messenger. */
import { el } from "./dom";

const WIDTH = 84;
/** Less than this is a tap with a shaky finger. */
const SLOP = 8;

/** The list is rebuilt on every change: which row is open, and whether a finger is on one, outlive it. */
let openId: string | null = null;
let dragging = false;
let shut: () => void = () => {};

export const swiping = () => dragging;

export function closeSwipe(): void {
  shut();
  shut = () => {};
  openId = null;
}

export function swipeRow(id: string, row: HTMLButtonElement, label: string, onAction: () => void, settled: () => void): HTMLElement {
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
      moved = dragging = true;
      node.classList.add("dragging");
      row.setPointerCapture(e.pointerId);
    }
    place(Math.max(-WIDTH, Math.min(0, from.left + dx)));
  };
  const end = () => {
    if (!active) return;
    active = false;
    if (!moved) return;
    dragging = false;
    node.classList.remove("dragging");
    settle(left < -WIDTH / 2);
    settled();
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
