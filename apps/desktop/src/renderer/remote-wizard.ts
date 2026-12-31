/** "Connect a phone": one step at a time, from Tailscale to the first notification. */
import type { RemoteBridge } from "../../electron/preload";
import { PAIR_CODE_TTL_MS, type RemoteStatus } from "../shared/remote-core";
import { canContinue, pairedSince, wizardSteps, type WizardPhone, type WizardStep } from "../shared/remote-wizard-core";
import { t } from "./i18n.js";
import { BELL_ICON, button, h, icon, PHONE_ICON } from "./remote-dom.js";

const TAILSCALE_DNS = "https://login.tailscale.com/admin/dns";

type Options = {
  api: RemoteBridge;
  openExternal: (url: string) => void;
  status: RemoteStatus;
  onClose: () => void;
};

/** Returns the function that closes it. */
export function openRemoteWizard({ api, openExternal, status: initial, onClose }: Options): () => void {
  let status = initial;
  let index = 0;
  let alerts = true;
  let phone: WizardPhone = "iPhone";
  let qr: { image: string; url: string; expires: number } | null = null;
  let loadingQr = false;
  let checking = false;
  let checkFailed = false;
  let testResult: boolean | null = null;
  let closed = false;
  const before = new Set(initial.devices.map((d) => d.id));

  const dialog = h("dialog", "remote-wizard");
  const rail = h("ol", "remote-rail");
  const minutes = h("small");
  const content = h("div", "remote-content");
  const back = button(t("remoteWizard.back"), "", () => go(index - 1));
  const next = button("", "primary", () => (step() === "done" ? close() : go(index + 1)));
  const x = button("✕", "quiet remote-x", () => close());
  x.setAttribute("aria-label", t("remoteWizard.close"));
  dialog.append(
    h("nav", "", h("h2", "", t("settings.remote.pair")), rail, minutes),
    h("section", "", content, h("footer", "", back, next)),
    x
  );

  const step = (): WizardStep => wizardSteps(alerts)[index]!;
  const paired = () => pairedSince(before, status);

  function go(to: number): void {
    index = Math.max(0, Math.min(to, wizardSteps(alerts).length - 1));
    content.scrollTop = 0;
    paint();
    if (step() === "qr") void ensureQr();
  }

  async function ensureQr(): Promise<void> {
    if (loadingQr || (qr && qr.expires > Date.now())) return;
    loadingQr = true;
    const pair = await api.pair();
    loadingQr = false;
    if (!pair) return;
    // Closed while the code was being made: it must not stay usable.
    if (closed) return void api.cancelPair();
    qr = { image: pair.qr, url: pair.url, expires: Date.now() + PAIR_CODE_TTL_MS };
    paint();
  }

  const item = (n: number, title: string, text: string, side?: Node) =>
    h("div", "remote-item", h("i", "", String(n)), h("div", "remote-grow", h("b", "", title), h("p", "", text)), side);

  const title = (heading: string, lead: string) => [h("h3", "", heading), h("p", "remote-lead", lead)];

  const note = (label: string, text: string) => h("div", "remote-note", h("b", "", `${label} · `), text);

  function choice(on: boolean, path: string, name: string, text: string, pick: () => void): HTMLElement {
    const b = h("button", `remote-pick${on ? " is-on" : ""}`, icon(path), h("b", "", name), h("span", "", text));
    b.type = "button";
    b.setAttribute("aria-pressed", String(on));
    b.onclick = pick;
    return b;
  }

  function phoneTabs(): HTMLElement {
    return h(
      "div",
      "remote-seg",
      ...(["iPhone", "Android"] as const).map((name) => {
        const b = button(name, phone === name ? "is-on" : "", () => {
          phone = name;
          paint();
        });
        b.setAttribute("aria-pressed", String(phone === name));
        return b;
      })
    );
  }

  /** A drawn phone screen: what to tap, in order. */
  const mock = (n: number, lines: [string, boolean][], name: string, text: string) =>
    h(
      "figure",
      "",
      h("div", "remote-phone", ...lines.map(([line, strong]) => h("span", strong ? "is-strong" : "", line))),
      h("figcaption", "", h("b", "", `${n}. ${name}`), text)
    );

  const pages: Record<WizardStep, { name: string; body: () => Node[] }> = {
    type: {
      name: t("remoteWizard.type.name"),
      body: () => [
        ...title(t("remoteWizard.type.title"), t("remoteWizard.type.lead")),
        h(
          "div",
          "remote-picks",
          choice(alerts, BELL_ICON, t("remoteWizard.type.alerts"), t("remoteWizard.type.alertsText"), () => {
            alerts = true;
            paint();
          }),
          choice(!alerts, PHONE_ICON, t("remoteWizard.type.plain"), t("remoteWizard.type.plainText"), () => {
            alerts = false;
            paint();
          })
        ),
      ],
    },
    tailscale: {
      name: t("remoteWizard.tailscale.name"),
      body: () => [
        ...title(t("remoteWizard.tailscale.title"), t("remoteWizard.tailscale.lead")),
        item(
          1,
          t("remoteWizard.tailscale.mac"),
          status.url
            ? t("remoteWizard.tailscale.macReady")
            : status.error
              ? t(`settings.remote.error.${status.error}`)
              : t("remoteWizard.tailscale.macOff"),
          status.url
            ? h("span", "remote-live", t("remoteWizard.checked"))
            : status.enabled
              ? undefined
              : button(t("settings.remote.enable"), "primary", () => void api.setEnabled(true).then(update))
        ),
        item(2, t("remoteWizard.tailscale.install"), t("remoteWizard.tailscale.installText")),
        item(3, t("remoteWizard.tailscale.login"), t("remoteWizard.tailscale.loginText")),
      ],
    },
    https: {
      name: t("remoteWizard.https.name"),
      body: () => {
        const done = !!status.url?.startsWith("https:");
        const check = button(t(checking ? "remoteWizard.https.checking" : "remoteWizard.https.check"), "", () => {
          checking = true;
          checkFailed = false;
          paint();
          // Turning notifications on is what asks Tailscale for the certificate.
          void api.setPush(true).then((s) => {
            checking = false;
            checkFailed = !s.url?.startsWith("https:");
            update(s);
          });
        });
        check.disabled = checking;
        const row = (name: string, where: string, press: string, strong: boolean) =>
          h("div", "", h("span", "", h("b", "", name), ` — ${where}`), h("em", strong ? "is-strong" : "", press));
        return [
          ...title(t("remoteWizard.https.title"), t("remoteWizard.https.lead")),
          h(
            "div",
            "remote-browser",
            h("code", "", TAILSCALE_DNS.replace("https://", "")),
            row("① MagicDNS", t("remoteWizard.https.magic"), "Enable MagicDNS", false),
            row("② HTTPS Certificates", t("remoteWizard.https.bottom"), "Enable HTTPS", true)
          ),
          done
            ? h("p", "remote-live", t("remoteWizard.https.done"))
            : h(
                "div",
                "remote-actions",
                button(t("remoteWizard.https.open"), "primary", () => openExternal(TAILSCALE_DNS)),
                check
              ),
          ...(checkFailed ? [h("p", "remote-error", t("settings.remote.error.no_https"))] : []),
          note(t("remoteWizard.caution"), t("remoteWizard.https.caution")),
        ];
      },
    },
    qr: {
      name: t("remoteWizard.qr.name"),
      body: () => {
        const later = alerts && phone === "iPhone";
        const safariGuide = !alerts && phone === "iPhone" && !!status.url?.startsWith("https:");
        const image = h("div", "remote-qr");
        if (qr && qr.expires > Date.now()) {
          const img = h("img");
          img.src = qr.image;
          img.alt = "QR";
          img.dataset.url = qr.url;
          image.append(img);
        } else if (qr) {
          image.append(button(t("remoteWizard.qr.again"), "primary", () => void ensureQr()));
        }
        return [
          ...title(t("remoteWizard.qr.title"), t("remoteWizard.qr.lead")),
          phoneTabs(),
          h(
            "div",
            "remote-two",
            h("div", "", image, h("code", "remote-sub", status.url ?? "")),
            h(
              "div",
              "",
              item(1, t("remoteWizard.qr.camera"), t("remoteWizard.qr.cameraText")),
              item(
                2,
                t("remoteWizard.qr.tap"),
                t(safariGuide ? "remoteWizard.qr.tapHere" : phone === "iPhone" ? "remoteWizard.qr.safari" : "remoteWizard.qr.chrome")
              ),
              h("p", "remote-wait", paired() ? t("remoteWizard.qr.connected") : waitText()),
              h("p", "remote-sub", t(later ? "remoteWizard.qr.later" : "remoteWizard.qr.auto"))
            )
          ),
        ];
      },
    },
    phone: {
      name: t("remoteWizard.phone.name"),
      body: () => {
        const device = paired();
        const k = (key: string) => t(`remoteWizard.phone.${key}`);
        return [
          ...title(k("title"), k("lead")),
          phoneTabs(),
          phone === "iPhone"
            ? h(
                "div",
                "remote-phones",
                mock(1, [[k("copy"), true], [k("share"), true]], "Safari", k("safariText")),
                mock(2, [[k("copyRow"), false], [k("addHome"), true]], k("addHome"), k("addHomeText")),
                mock(3, [[k("paste"), false], [k("connect"), true]], k("open"), k("openText")),
                mock(4, [[k("ask"), false], [k("allow"), true]], k("allowName"), k("allowText"))
              )
            : h(
                "div",
                "remote-phones is-two",
                mock(1, [[k("ask"), false], [k("allow"), true]], "Drift", k("tapAllow")),
                mock(2, [[k("askChrome"), false], [k("allow"), true]], k("permission"), k("allowAgain"))
              ),
          h("p", "remote-sub", t("remoteWizard.phone.fallback", { app: phone === "iPhone" ? "Drift" : "Chrome" })),
          h(
            "p",
            device ? "remote-live" : "remote-wait",
            !device ? waitText() : k(device.notify === "none" ? "connectedOnly" : "connectedAll")
          ),
          ...(!device && (!qr || qr.expires <= Date.now())
            ? [button(t("remoteWizard.qr.again"), "", () => go(wizardSteps(alerts).indexOf("qr")))]
            : []),
        ];
      },
    },
    done: {
      name: t("remoteWizard.done.name"),
      body: () => {
        const device = paired();
        if (!device) return title(t("remoteWizard.done.none"), t("remoteWizard.done.noneText"));
        const notifying = device.notify === "on";
        return [
          h("div", "remote-check", "✓"),
          ...title(
            t("remoteWizard.done.title"),
            t(notifying ? "remoteWizard.done.alerts" : alerts ? "remoteWizard.done.noAlertsYet" : "remoteWizard.done.plain")
          ),
          h(
            "div",
            "remote-card remote-device",
            icon(PHONE_ICON),
            h("div", "remote-grow", h("div", "remote-name", device.name)),
            notifying &&
              button(t("remoteWizard.done.test"), "", () => {
                void api.testNotify(device.id).then((ok) => {
                  testResult = ok;
                  paint();
                });
              })
          ),
          ...(testResult === null
            ? []
            : [h("p", testResult ? "remote-live" : "remote-error", t(testResult ? "remoteWizard.done.sent" : "remoteWizard.done.failed"))]),
          note(t("remoteWizard.done.remember"), t("remoteWizard.done.rememberText")),
        ];
      },
    },
  };

  function waitText(): string {
    const left = qr ? Math.ceil((qr.expires - Date.now()) / 1000) : 0;
    if (left <= 0) return qr ? t("remoteWizard.qr.expired") : "";
    return t("remoteWizard.qr.waiting", { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` });
  }

  function paint(): void {
    const keys = wizardSteps(alerts);
    content.dataset.step = step();
    rail.replaceChildren(
      ...keys.map((key, n) => {
        const li = h("li", n < index ? "is-done" : n === index ? "is-on" : "", h("i", "", n < index ? "✓" : String(n + 1)), pages[key].name);
        if (n === index) li.setAttribute("aria-current", "step");
        // Only backwards: going forward has to pass each step.
        if (n < index) li.onclick = () => go(n);
        return li;
      })
    );
    minutes.textContent = t(alerts ? "remoteWizard.minutesAlerts" : "remoteWizard.minutes");
    content.replaceChildren(...pages[step()].body());
    back.hidden = index === 0;
    next.textContent = t(step() === "done" ? "remoteWizard.finish" : "remoteWizard.next");
    next.disabled = !canContinue(step(), { status, alerts, phone, paired: !!paired() });
  }

  function update(s: RemoteStatus): void {
    const wasPaired = !!paired();
    status = s;
    // The address changed (http ↔ https): the old code points nowhere.
    if (qr && !(s.url && qr.url.startsWith(`${s.url}/`))) qr = null;
    if (!wasPaired && paired() && step() === "qr" && !(alerts && phone === "iPhone")) return go(index + 1);
    paint();
    if (step() === "qr") void ensureQr();
  }

  const off = api.onStatus(update);
  // Countdown only; repainting the whole page every second would drop focus.
  const tick = window.setInterval(() => {
    const wait = content.querySelector(".remote-wait");
    if (!wait || paired()) return;
    if (qr && qr.expires <= Date.now() && content.querySelector(".remote-qr img")) paint();
    else wait.textContent = waitText();
  }, 1000);

  function close(): void {
    if (closed) return;
    closed = true;
    window.clearInterval(tick);
    off();
    if (qr) void api.cancelPair();
    dialog.close();
    dialog.remove();
    onClose();
  }

  // Keys typed in this window are not app shortcuts.
  dialog.addEventListener("keydown", (e) => e.stopPropagation());
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  document.body.append(dialog);
  paint();
  dialog.showModal();
  return close;
}
