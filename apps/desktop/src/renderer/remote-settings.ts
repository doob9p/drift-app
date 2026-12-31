/** Settings → Remote access: the switch, notifications and the paired devices. */
import type { RemoteBridge } from "../../electron/preload";
import type { RemoteStatus } from "../shared/remote-core";
import { t } from "./i18n.js";
import { button, h, icon, PHONE_ICON, toggle } from "./remote-dom.js";
import { openRemoteWizard } from "./remote-wizard.js";
import "./remote.css";

export function createRemoteSettings(host: HTMLElement, api: RemoteBridge, openExternal: (url: string) => void) {
  let status: RemoteStatus | null = null;
  let closeWizard: (() => void) | null = null;

  function connect(): void {
    if (!status) return;
    closeWizard = openRemoteWizard({ api, openExternal, status, onClose: () => (closeWizard = null) });
  }

  function device(d: RemoteStatus["devices"][number], push: boolean): HTMLElement {
    const seen = d.connected
      ? h("span", "remote-live", t("settings.remote.connected"))
      : t("settings.remote.lastSeen", { date: new Date(d.lastSeen).toLocaleDateString() });
    const notify =
      push &&
      (d.notify === "none"
        ? h("span", "remote-sub", t("settings.remote.notifyWaiting"))
        : h(
            "span",
            "remote-notify",
            t("settings.remote.notify"),
            toggle(`${d.name} ${t("settings.remote.notify")}`, d.notify === "on", (on) =>
              void api.setDeviceNotify(d.id, on).then(update)
            )
          ));
    return h(
      "div",
      "remote-card remote-device",
      icon(PHONE_ICON),
      h("div", "remote-grow", h("div", "remote-name", d.name), h("div", "remote-sub", seen)),
      notify,
      button(t("settings.remote.revoke"), "quiet", () => void api.revoke(d.id).then(update))
    );
  }

  function paint(): void {
    if (!status) return;
    const s = status;
    const on = !!s.url;
    const hero = h(
      "div",
      `remote-hero${on ? " is-on" : ""}`,
      icon(PHONE_ICON),
      h(
        "div",
        "remote-grow",
        h("div", "remote-hero-title", t(on ? "settings.remote.ready" : s.enabled ? "settings.remote.waiting" : "settings.remote.off")),
        h("div", "remote-sub", t("settings.remote.warning"))
      ),
      toggle(t("settings.remote.enable"), s.enabled, (next) => void api.setEnabled(next).then(update), "settings-remote-enabled")
    );
    const push =
      s.enabled &&
      h(
        "div",
        "remote-card",
        h(
          "div",
          "remote-row",
          h(
            "div",
            "remote-grow",
            h("div", "remote-name", t("settings.remote.push")),
            h("div", "remote-sub", t(s.push ? "settings.remote.pushOn" : "settings.remote.pushOff"))
          ),
          toggle(t("settings.remote.push"), s.push, (next) => void api.setPush(next).then(update), "settings-remote-push")
        ),
        !s.push && h("p", "remote-note", t("settings.remote.pushHint"))
      );
    const connectButton = button(t("settings.remote.pair"), "primary", connect);
    connectButton.id = "settings-remote-connect";
    host.replaceChildren(
      hero,
      ...(s.error ? [h("p", "remote-error", t(`settings.remote.error.${s.error}`))] : []),
      ...(push ? [push] : []),
      h("div", "remote-head", h("span", "", t("settings.remote.devices")), connectButton),
      ...(s.devices.length
        ? s.devices.map((d) => device(d, s.push))
        : [h("p", "remote-sub", t("settings.remote.noDevices"))])
    );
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
      closeWizard?.();
    },
  };
}
