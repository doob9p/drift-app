/**
 * Width grip for a drawer docked to the right of the board (inbox preview,
 * Pickle). Dragging the grip resizes the drawer; the width is saved per drawer.
 */
export function attachDrawerResize(host: HTMLElement, grip: HTMLElement, storageKey: string): void {
  const MIN = 380;
  try {
    const w = Number(localStorage.getItem(storageKey));
    if (w >= MIN) host.style.width = `${w}px`;
  } catch {
    /* 저장소 없음 */
  }
  grip.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    grip.setPointerCapture(ev.pointerId);
    const parent = host.parentElement!.getBoundingClientRect();
    const move = (e: PointerEvent) => {
      // pointerup을 놓친 경우(창 밖에서 뗌 등) 버튼이 안 눌려 있으면 끝낸다
      if ((e.buttons & 1) === 0) {
        end();
        return;
      }
      const w = Math.round(Math.max(MIN, Math.min(parent.width - 120, parent.right - e.clientX)));
      host.style.width = `${w}px`;
    };
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      grip.removeEventListener("lostpointercapture", end);
      if (grip.hasPointerCapture(ev.pointerId)) grip.releasePointerCapture(ev.pointerId);
      try {
        localStorage.setItem(storageKey, String(parseInt(host.style.width, 10)));
      } catch {
        /* 저장소 없음 */
      }
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
    grip.addEventListener("lostpointercapture", end);
  });
}
