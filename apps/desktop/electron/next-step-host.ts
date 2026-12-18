import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FlowDef, FlowEvent } from "@drift/core";
import { flowMatchesProject } from "./flow-mcp";
import {
  classifyFlow,
  emptyStats,
  statKey,
  suggestNext,
  type NextPick,
  type NextStage,
  type NextStats,
} from "./next-step";

export type NextStepsPayload = { cardId: string; picks: NextPick[] };

type CardState = {
  edited: Set<string>;
  /** Fingerprint of the last suggestion, and whether the user acted on it. */
  lastKey?: string;
  handled?: boolean;
};

function git(cwd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", cwd, ...args],
      { timeout: 4000, windowsHide: true },
      (err, stdout) => resolve(err ? null : String(stdout).trim())
    );
  });
}

/**
 * Watches Claude sessions (edits, turn end) and Flow runs, and tells the
 * renderer which Flow to offer next. State that must survive restarts (which
 * Flows the user runs or dismisses, what was last deployed) lives in a small
 * JSON file.
 */
export function createNextStepHost(deps: {
  dataDir: () => string;
  listFlows: () => Promise<FlowDef[]>;
  /** The Claude session's working directory, if the card is known. */
  cwdOf: (cardId: string) => string | undefined;
  cardIds: () => string[];
  send: (payload: NextStepsPayload) => void;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const cards = new Map<string, CardState>();
  let stats: NextStats | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const file = () => path.join(deps.dataDir(), "next-steps.json");

  async function load(): Promise<NextStats> {
    if (stats) return stats;
    try {
      const raw = JSON.parse(await readFile(file(), "utf8")) as Partial<NextStats>;
      stats = {
        flows: raw.flows && typeof raw.flows === "object" ? raw.flows : {},
        deployed:
          raw.deployed && typeof raw.deployed === "object" ? raw.deployed : {},
      };
    } catch {
      stats = emptyStats();
    }
    return stats;
  }

  function scheduleSave(): void {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (!stats) return;
      void mkdir(deps.dataDir(), { recursive: true })
        .then(() => writeFile(file(), JSON.stringify(stats, null, 2), "utf8"))
        .catch(() => {});
    }, 500);
  }

  function state(cardId: string): CardState {
    let s = cards.get(cardId);
    if (!s) cards.set(cardId, (s = { edited: new Set() }));
    return s;
  }

  async function compute(
    cardId: string,
    justDeployed?: string
  ): Promise<void> {
    const cwd = deps.cwdOf(cardId);
    if (!cwd) return;
    const st = state(cardId);
    const [flows, s, head, porcelain] = await Promise.all([
      deps.listFlows(),
      load(),
      git(cwd, ["rev-parse", "HEAD"]),
      git(cwd, ["status", "--porcelain"]),
    ]);
    if (head === null) {
      // Not a git repo: nothing to tell committed from uncommitted.
      deps.send({ cardId, picks: [] });
      return;
    }
    const result = suggestNext(
      flows,
      {
        project: cwd,
        editedFiles: [...st.edited],
        dirty: Boolean(porcelain),
        head,
        ...(justDeployed ? { justDeployed } : {}),
      },
      s,
      now()
    );
    if (!result) {
      deps.send({ cardId, picks: [] });
      return;
    }
    // One suggestion per change: once handled, stay quiet until it changes.
    const key = `${result.stage}|${head}|${porcelain ? 1 : 0}|${st.edited.size}|${justDeployed ?? ""}`;
    if (key === st.lastKey && st.handled) {
      deps.send({ cardId, picks: [] });
      return;
    }
    if (key !== st.lastKey) {
      st.lastKey = key;
      st.handled = false;
    }
    deps.send({ cardId, picks: result.picks });
  }

  return {
    /** A Claude hook arrived for a card. */
    onHook(p: { cardId: string; event: string; status: string; editedFile?: string }): void {
      const st = state(p.cardId);
      if (p.editedFile) st.edited.add(p.editedFile);
      const ev = p.event.toLowerCase();
      if (ev === "userpromptsubmit") {
        deps.send({ cardId: p.cardId, picks: [] });
      } else if (ev === "stop") {
        void compute(p.cardId).catch(() => {});
      }
    },
    /** A Flow run changed; on a successful run, record it and suggest again. */
    onFlowEvent(event: FlowEvent): void {
      if (event.type !== "finished") return;
      const ok = event.status === "done";
      void (async () => {
        const [flows, s] = await Promise.all([deps.listFlows(), load()]);
        const flow = flows.find((f) => f.id === event.flowId);
        if (!flow) return;
        const kind = classifyFlow(flow);
        const stage: NextStage | null =
          kind === "test" || kind === "deploy" || kind === "verify" ? kind : null;
        if (stage) {
          const k = statKey(stage, flow.id);
          const cur = s.flows[k] ?? { accepted: 0, dismissed: 0, streak: 0 };
          s.flows[k] = { ...cur, lastRunAt: now(), lastOk: ok };
        }
        const touched = deps
          .cardIds()
          .filter((id) => {
            const cwd = deps.cwdOf(id);
            return cwd && flowMatchesProject(flow, cwd);
          });
        if (ok) {
          const cwd = touched.length ? deps.cwdOf(touched[0]!) : undefined;
          const head = cwd ? await git(cwd, ["rev-parse", "HEAD"]) : null;
          if (head) s.deployed[flow.id] = { head, at: now() };
          if (kind === "deploy") {
            for (const id of touched) state(id).edited.clear();
          }
        }
        scheduleSave();
        if (ok && kind === "deploy") {
          for (const id of touched) {
            // Edits are cleared by the deploy, so the verify stage runs on
            // its own signal rather than on edited files.
            await compute(id, flow.id).catch(() => {});
          }
        }
      })().catch(() => {});
    },
    /** The user clicked a suggestion or closed the strip. */
    async feedback(input: {
      cardId: string;
      flowId: string;
      stage: NextStage;
      action: "accept" | "dismiss";
    }): Promise<void> {
      const s = await load();
      const k = statKey(input.stage, input.flowId);
      const cur = s.flows[k] ?? { accepted: 0, dismissed: 0, streak: 0 };
      s.flows[k] =
        input.action === "accept"
          ? { ...cur, accepted: cur.accepted + 1, streak: 0 }
          : { ...cur, dismissed: cur.dismissed + 1, streak: cur.streak + 1 };
      state(input.cardId).handled = true;
      scheduleSave();
    },
    forget(cardId: string): void {
      cards.delete(cardId);
    },
  };
}

export type NextStepHost = ReturnType<typeof createNextStepHost>;
