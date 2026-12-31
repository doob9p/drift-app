/**
 * A Flow the card started: a one-line bar above the input. A tap brings up its
 * steps and log; a failed run opens as a screen of its own.
 */
import type { RemoteRun } from "../shared/remote-core";
import { call } from "./api";
import { el, icon } from "./dom";
import { t } from "./strings";

/** How often the open log is read again while the run goes. */
const LOG_MS = 1500;
const CLOSED = "flow-closed";
const BACK = "M15 5l-7 7 7 7";

const closedRuns = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(CLOSED) ?? "[]") as string[];
  } catch {
    return [];
  }
};

const time = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `0:${String(s).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const live = (run: RemoteRun) => run.status === "running" || run.status === "waiting";

/** The step a run is at: the failed one, else the one going, else the last that ran. */
const current = (run: RemoteRun) =>
  run.steps.find((s) => s.status === "fail") ??
  run.steps.find((s) => s.status === "running" || s.status === "waiting" || s.status === "stopped") ??
  [...run.steps].reverse().find((s) => s.status === "ok") ??
  run.steps[0];

const mark = (status: string) => el("span", { className: `flow-mark ${status}`, role: "img", ariaLabel: status });

export function flowView(cardId: string, host: HTMLElement, fail: (message: string) => void) {
  const node = el("div", { className: "flow-bar", hidden: true });
  let run: RemoteRun | undefined;
  /** When `run` arrived: step times are counted on from there. */
  let at = 0;
  let screen: { node: HTMLElement; full: boolean } | null = null;
  /** The step whose log is open; null follows the run. */
  let picked: string | null = null;
  let log = { key: "", text: "" };
  let timer = 0;
  let sure = 0;

  const stepTime = (s: RemoteRun["steps"][number]) =>
    s.exitCode ? `exit ${s.exitCode}` : s.ms === undefined ? "" : time(s.ms + (s.status === "running" ? Date.now() - at : 0));

  function drawBar(): void {
    node.hidden = !run || closedRuns().includes(run.runId);
    if (!run || node.hidden) return;
    const step = current(run);
    const index = run.steps.indexOf(step!) + 1;
    const label = {
      running: step?.label ?? run.name,
      waiting: `${t("flowWaiting")} · ${step?.label ?? ""}`,
      done: `${run.name} · ${t("flowDone")}`,
      error: `${t("flowFailed")} · ${step?.label ?? ""}`,
      aborted: `${run.name} · ${t("flowStopped")}`,
    }[run.status];
    const done = run.status === "done" ? run.steps.length : index - 1;
    const bar = el("span", { className: "progress", hidden: !live(run) });
    bar.style.width = `${Math.round(((done + 0.5) / run.steps.length) * 100)}%`;
    node.className = `flow-bar ${run.status}`;
    node.replaceChildren(
      el(
        "button",
        { type: "button", className: "open", onclick: open },
        mark({ running: "running", waiting: "waiting", done: "ok", error: "fail", aborted: "skipped" }[run.status]),
        el("b", { textContent: label }),
        live(run) && el("small", { textContent: `${index}/${run.steps.length}` })
      ),
      live(run) ? "" : el("button", { type: "button", className: "dismiss", ariaLabel: t("flowClose"), textContent: "✕", onclick: dismiss }),
      bar
    );
  }

  function dismiss(): void {
    if (run) localStorage.setItem(CLOSED, JSON.stringify([...closedRuns(), run.runId].slice(-50)));
    close();
    drawBar();
  }

  function close(): void {
    screen?.node.remove();
    screen = null;
    picked = null;
    window.clearInterval(timer);
    window.clearTimeout(sure);
  }

  function open(): void {
    if (!run) return;
    close();
    const full = run.status === "error";
    const body = el("div", { className: full ? "flow-body" : "panel flow" });
    const wrap = full
      ? el("div", { className: "flow-full" })
      : el("div", { className: "sheet-back", onclick: (e: Event) => e.target === wrap && close() }, body);
    screen = { node: wrap, full };
    if (full) {
      wrap.append(
        el(
          "header",
          {},
          el("button", { type: "button", className: "icon", ariaLabel: "Back", onclick: close }, icon(BACK)),
          el("h1", { textContent: run.name })
        ),
        body,
        el(
          "div",
          { className: "flow-actions" },
          el("button", { type: "button", className: "primary", textContent: t("flowFix"), onclick: askFix }),
          el("button", { type: "button", className: "plain", textContent: t("flowClose"), onclick: dismiss })
        )
      );
    }
    host.append(wrap);
    drawScreen();
    void readLog();
    timer = window.setInterval(() => {
      if (run && live(run)) void readLog();
    }, LOG_MS);
  }

  async function askFix(): Promise<void> {
    if (!run) return;
    const text = t("flowFixMessage")
      .replace("{flow}", run.name)
      .replace("{step}", current(run)?.label ?? "")
      .replace("{run}", run.runId);
    const res = await call("/api/send", { card: cardId, text });
    if (res.status !== 200) return fail(t("sendFailed"));
    close();
  }

  function stopButton(): HTMLElement {
    const button = el("button", { type: "button", className: "plain danger", textContent: t(sure ? "flowStopSure" : "flowStop") });
    button.onclick = async () => {
      if (!sure) {
        // A second tap within a few seconds: one stray touch must not stop a deploy.
        sure = window.setTimeout(() => {
          sure = 0;
          drawScreen();
        }, 3000);
        drawScreen();
        return;
      }
      window.clearTimeout(sure);
      sure = 0;
      if ((await call("/api/run-stop", { card: cardId, run: run?.runId })).status !== 200) fail(t("sendFailed"));
    };
    return button;
  }

  function drawScreen(): void {
    if (!screen || !run) return;
    const body = screen.full ? screen.node.querySelector(".flow-body")! : screen.node.firstElementChild!;
    const shown = picked ?? current(run)?.id;
    const scroller = body.querySelector(".flow-log");
    // Reading further up stays put; at the end, new lines are followed.
    const top = scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 24 ? scroller.scrollTop : null;
    const pre = el("pre", { className: "flow-log", textContent: log.key === `${run.runId}:${shown}` ? log.text || t("flowNoLog") : "…" });
    const rows = run.steps.flatMap((s) => {
      const row = el(
        "button",
        {
          type: "button",
          className: `flow-step ${s.status}`,
          onclick: () => {
            picked = s.id;
            drawScreen();
            void readLog();
          },
        },
        mark(s.status),
        el("span", { textContent: s.label }),
        el("small", { textContent: stepTime(s) })
      );
      // The full screen keeps the steps together and gives the log the rest.
      return s.id === shown && !screen!.full ? [row, pre] : [row];
    });
    body.replaceChildren(
      ...(screen.full ? [] : [el("div", { className: "flow-head" }, el("h2", { textContent: run.name }), live(run) ? stopButton() : "")]),
      ...rows,
      ...(screen.full ? [pre] : [])
    );
    pre.scrollTop = top ?? pre.scrollHeight;
  }

  async function readLog(): Promise<void> {
    const step = picked ?? (run && current(run)?.id);
    if (!screen || !run || !step) return;
    const key = `${run.runId}:${step}`;
    const res = await call(`/api/run?card=${encodeURIComponent(cardId)}&run=${encodeURIComponent(run.runId)}&step=${encodeURIComponent(step)}`);
    if (res.status !== 200) return;
    const text = String(res.body.log ?? "");
    // Nothing new: leave the screen alone, so a tap is not lost to a redraw.
    if (log.key === key && log.text === text) return;
    log = { key, text };
    drawScreen();
  }

  /** Only the running step's clock moves between updates. */
  const tick = window.setInterval(() => {
    const step = run?.steps.find((s) => s.status === "running");
    const clock = screen?.node.querySelector(".flow-step.running small");
    if (step && clock) clock.textContent = stepTime(step);
  }, 1000);

  return {
    node,
    update(next: RemoteRun | undefined): void {
      const before = run;
      run = next;
      at = Date.now();
      drawBar();
      if (!screen) return;
      if (!run || run.runId !== before?.runId) return close();
      // The approval card is under the sheet: get out of its way.
      if (run.status === "waiting" && before.status !== "waiting") return close();
      if (run.status === "error" && !screen.full) return open();
      drawScreen();
      if (!live(run)) void readLog();
    },
    dispose(): void {
      window.clearInterval(tick);
      close();
    },
  };
}
