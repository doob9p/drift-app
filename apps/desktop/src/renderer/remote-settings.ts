/** Settings → Remote access: the switch, the pairing QR and the paired phones. */
import type { RemoteBridge } from "../../electron/preload";
import type { RemoteStatus } from "../shared/remote-core";
import { t } from "./i18n.js";

const QR_TTL_MS = 5 * 60_000;

export function createRemoteSettings(host: HTMLElement, api: RemoteBridge) {
  let status: RemoteStatus | null = null;
  let qr: { image: string; url: string; devices: number } | null = null;
  let timer = 0;

  function hideQr(): void {
    window.clearTimeout(timer);
    qr = null;
  }

  async function showQr(): Promise<void> {
    const pair = await api.pair();
    if (!pair) return;
    hideQr();
    qr = { image: pair.qr, url: pair.url, devices: status?.devices.length ?? 0 };
    timer = window.setTimeout(() => {
      qr = null;
      paint();
    }, QR_TTL_MS);
    paint();
  }

  function node<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    text = ""
  ): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }

  function button(label: string, onClick: () => void): HTMLButtonElement {
    const b = node("button", "settings-update-check", label);
    b.type = "button";
    b.onclick = onClick;
    return b;
  }

  function row(label: string, control: HTMLElement): HTMLElement {
    const r = node("div", "settings-update-row");
    r.append(node("span", "settings-about-label", label), control);
    return r;
  }

  /** Same switch as the other settings: an invisible checkbox over a drawn track. */
  function switchRow(
    id: string,
    label: string,
    checked: boolean,
    onChange: (on: boolean) => void
  ): HTMLElement {
    const input = node("input", "settings-toggle");
    input.type = "checkbox";
    input.id = id;
    input.checked = checked;
    input.onchange = () => onChange(input.checked);
    const track = node("span", "settings-switch-track");
    track.setAttribute("aria-hidden", "true");
    const control = node("span", "settings-switch");
    control.append(input, track);
    const copy = node("span", "settings-toggle-copy");
    copy.append(node("span", "", label));
    const line = node("label", "settings-toggle-row");
    line.append(copy, control);
    return line;
  }

  function paint(): void {
    if (!status) return;
    const current = status;
    // A new device means the code was used.
    if (qr && current.devices.length > qr.devices) hideQr();
    if (!current.url) hideQr();

    const parts: HTMLElement[] = [
      switchRow("settings-remote-enabled", t("settings.remote.enable"), current.enabled, (on) =>
        void api.setEnabled(on).then(update)
      ),
      node("p", "settings-hint", t("settings.remote.warning")),
    ];
    if (current.enabled) {
      parts.push(
        switchRow("settings-remote-push", t("settings.remote.push"), current.push, (on) => void api.setPush(on).then(update)),
        node("p", "settings-hint", t("settings.remote.pushHint"))
      );
    }

    if (current.error) parts.push(node("p", "settings-remote-error", t(`settings.remote.error.${current.error}`)));
    if (current.url) {
      parts.push(row(current.url, button(t("settings.remote.pair"), () => void showQr())));
      if (qr) {
        const box = node("div", "settings-remote-qr");
        const image = node("img", "");
        image.src = qr.image;
        image.alt = "QR";
        image.dataset.url = qr.url;
        box.append(image, node("p", "settings-hint", t("settings.remote.scan")));
        parts.push(box);
      }
    }
    for (const d of current.devices) {
      const label = d.connected ? `${d.name} · ${t("settings.remote.connected")}` : d.name;
      parts.push(
        row(
          `${label} · ${new Date(d.lastSeen).toLocaleDateString()}`,
          button(t("settings.remote.revoke"), () => void api.revoke(d.id).then(update))
        )
      );
    }
    host.replaceChildren(...parts);
  }

  function update(next: RemoteStatus): void {
    status = next;
    paint();
  }

  api.onStatus(update);

  return {
    /** Call when the pane opens. */
    async show(): Promise<void> {
      update(await api.status());
    },
    /** Call when the pane or the window closes: no QR left on screen. */
    hide(): void {
      if (!qr) return;
      hideQr();
      paint();
    },
  };
}
