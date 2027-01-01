/** Settings → Remote access: the switch, notifications and the paired devices. */
import type { RemoteBridge } from "../../electron/preload";
import { remoteSetupSteps, type RemoteSetupStep, type RemoteStatus, type TailscaleState } from "../shared/remote-core";
import { t } from "./i18n.js";
import { button, h, icon, PHONE_ICON, toggle } from "./remote-dom.js";
import { openRemoteWizard } from "./remote-wizard.js";
import "./remote.css";

const TAILSCALE_DOWNLOAD = "https://tailscale.com/download";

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

  /** Rechecks now instead of waiting for the next round: switching on again runs the same check. */
  const recheck = () => button(t("settings.remote.setup.recheck"), "", () => void api.setEnabled(true).then(update));

  function step(st: RemoteSetupStep, n: number, tailscale: TailscaleState): HTMLElement {
    const text =
      st.id === "install"
        ? t("settings.remote.setup.installText")
        : st.id === "signin"
          ? t(tailscale === "signed_out" ? "settings.remote.setup.signinText" : "settings.remote.setup.stoppedText")
          : t("settings.remote.setup.phoneText");
    const current = st.state === "current";
    const actions =
      current &&
      h(
        "div",
        "remote-step-actions",
        st.id === "install" && button(`${t("settings.remote.setup.get")} ↗`, "primary", () => openExternal(TAILSCALE_DOWNLOAD)),
        recheck()
      );
    const el = h(
      "li",
      `remote-step is-${st.state}`,
      h("span", "remote-step-num", st.state === "done" ? "✓" : String(n)),
      h(
        "div",
        "remote-grow",
        h("div", "remote-name", t(`settings.remote.setup.${st.id}`)),
        st.state !== "done" && h("div", "remote-sub", text),
        actions,
        current && h("p", "remote-step-wait", t("settings.remote.setup.waiting"))
      )
    );
    if (current) el.setAttribute("aria-current", "step");
    return el;
  }

  /** Switched on but Tailscale is not ready: say what to do next instead of an error line. */
  function setup(s: RemoteStatus, tailscale: TailscaleState): HTMLElement[] {
    const steps = remoteSetupSteps(tailscale);
    const done = steps.filter((x) => x.state === "done").length;
    return [
      h(
        "div",
        "remote-setup-head",
        h(
          "div",
          "remote-grow",
          h("div", "remote-hero-title", t("settings.remote.setup.title")),
          h("div", "remote-sub", t("settings.remote.setup.lead"))
        ),
        h("span", "remote-sub", t("settings.remote.setup.progress", { n: String(done) })),
        toggle(t("settings.remote.enable"), s.enabled, (next) => void api.setEnabled(next).then(update), "settings-remote-enabled")
      ),
      h("ol", "remote-steps", ...steps.map((x, i) => step(x, i + 1, tailscale))),
      h("p", "remote-sub", t("settings.remote.setup.later")),
    ];
  }

  function paint(): void {
    if (!status) return;
    const s = status;
    const on = !!s.url;
    if (s.enabled && !on && s.tailscale && s.tailscale !== "running") {
      host.replaceChildren(...setup(s, s.tailscale));
      return;
    }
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
