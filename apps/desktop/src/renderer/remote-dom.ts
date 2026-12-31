/** DOM helpers for the remote access screens: text always goes in as text. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...children: (Node | string | null | false | undefined)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  for (const c of children) if (c) el.append(c);
  return el;
}

export function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = h("button", `remote-btn ${className}`, label);
  b.type = "button";
  b.onclick = onClick;
  return b;
}

/** Same switch as the other settings: an invisible checkbox over a drawn track. */
export function toggle(label: string, checked: boolean, onChange: (on: boolean) => void, id = ""): HTMLElement {
  const input = h("input", "settings-toggle");
  input.type = "checkbox";
  input.id = id;
  input.checked = checked;
  input.setAttribute("aria-label", label);
  input.onchange = () => onChange(input.checked);
  const track = h("span", "settings-switch-track");
  track.setAttribute("aria-hidden", "true");
  return h("label", "settings-switch", input, track);
}

/** A stroked 24px icon from one path. */
export function icon(d: string): HTMLElement {
  const box = h("span", "remote-ico");
  box.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  return box;
}

export const PHONE_ICON = "M9 3h6a2 2 0 012 2v14a2 2 0 01-2 2H9a2 2 0 01-2-2V5a2 2 0 012-2zM11 18h2";
export const BELL_ICON = "M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4";
