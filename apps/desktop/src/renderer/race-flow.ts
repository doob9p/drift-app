import type { BoardCard, ClaudeCard, CliAgent } from "./board-types.js";
import { t } from "./i18n.js";
import { openRaceSheet, type RaceSheetInput } from "./race-sheet.js";
import {
  RACE_AGENT_LABEL,
  buildRacePrompt,
  raceBranch,
  raceId,
  raceLayout,
  type RaceInfo,
} from "../shared/race-core.js";

export type RaceFlowDeps = {
  findCard: (id: string) => BoardCard | undefined;
  base: (cwd: string) => Promise<{ root: string; head: string } | { error: string }>;
  addWorktree: (input: { repo: string; branch: string; baseRef?: string }) => Promise<{ path: string } | { error: string }>;
  openClaude: (input: {
    cwd: string;
    agent?: CliAgent;
    title: string;
    initialPrompt: string;
    layout: { x: number; y: number };
    meta: { race: RaceInfo; sourceCardId: string };
  }) => Promise<ClaudeCard | null>;
  linkClaude: (cardId: string, sourceCardId: string) => void;
  adopt: (input: { worktree: string; target: string; base: string; label: string }) => Promise<{ ok: true } | { error: string }>;
  showToast: (message: string, kind?: "info" | "ok" | "error", opts?: { detail?: string; ms?: number }) => void;
};

const CARD_W = 720;
const GAP = 40;

/** Same task → one worktree + card per agent, all from the source's HEAD. */
export async function startRace(
  deps: RaceFlowDeps,
  sourceId: string,
  input: RaceSheetInput
): Promise<{ ok: true } | { error: string }> {
  const source = deps.findCard(sourceId);
  if (!source || source.kind !== "claude") return { error: "source_missing" };
  const base = await deps.base(source.cwd);
  if ("error" in base) return { error: t(`race.err.${base.error}`) };
  const id = raceId(Date.now(), Math.random().toString(36).slice(2, 6));
  const spots = raceLayout(source, input.agents.length, { w: CARD_W, gap: GAP });
  const prompt = buildRacePrompt(input.task);
  // One at a time: parallel `git worktree add` in one repo races on git's lock.
  const results: Array<{ agent: RaceSheetInput["agents"][number]; error?: string }> = [];
  for (const [i, agent] of input.agents.entries()) {
    const wt = await deps.addWorktree({ repo: base.root, branch: raceBranch(id, agent), baseRef: base.head });
    if ("error" in wt) {
      results.push({ agent, error: wt.error });
      continue;
    }
    const card = await deps.openClaude({
      cwd: wt.path,
      ...(agent === "claude" ? {} : { agent }),
      title: `${RACE_AGENT_LABEL[agent]} · ${source.title}`,
      initialPrompt: prompt,
      layout: spots[i]!,
      meta: { race: { id, agent, base: base.head, target: source.cwd }, sourceCardId: sourceId },
    });
    if (!card) {
      results.push({ agent, error: "open_failed" });
      continue;
    }
    deps.linkClaude(card.id, sourceId);
    results.push({ agent });
  }
  const failed = results.filter((r): r is { agent: typeof r.agent; error: string } => !!r.error);
  if (failed.length === results.length) return { error: failed[0]!.error };
  if (failed.length) {
    deps.showToast(t("race.partial"), "error", {
      detail: failed.map((f) => `${RACE_AGENT_LABEL[f.agent]}: ${f.error}`).join("\n"),
      ms: 8000,
    });
  }
  return { ok: true };
}

export function openRaceStarter(deps: RaceFlowDeps, sourceId: string): void {
  const source = deps.findCard(sourceId);
  if (!source || source.kind !== "claude") return;
  openRaceSheet({
    sourceTitle: source.title,
    onSubmit: (input) => startRace(deps, sourceId, input),
  });
}

/** Race card menu: apply this racer's result to the original folder. */
export async function adoptRace(deps: RaceFlowDeps, cardId: string): Promise<void> {
  const card = deps.findCard(cardId);
  if (!card || card.kind !== "claude" || !card.race) return;
  const r = await deps.adopt({
    worktree: card.cwd,
    target: card.race.target,
    base: card.race.base,
    label: RACE_AGENT_LABEL[card.race.agent],
  });
  if ("ok" in r) {
    deps.showToast(t("race.adopted", { agent: RACE_AGENT_LABEL[card.race.agent] }), "ok");
    return;
  }
  if (r.error === "cancelled") return;
  if (r.error === "empty") {
    deps.showToast(t("race.empty"), "info");
    return;
  }
  deps.showToast(t("race.adoptFailed"), "error", { detail: r.error, ms: 8000 });
}
