import type { FlowDef } from "@drift/core";
import { flowMatchesProject } from "./flow-mcp";

/**
 * "Next step" suggestions for a Claude session: after a turn ends, look at what
 * the session did (edited files, committed, deployed) and offer the Flow that
 * usually comes next. Pure logic, no fs / git / electron, so it can be tested.
 */

export type FlowKind = "test" | "deploy" | "verify" | "other";
export type NextStage = "test" | "deploy" | "verify";

const VERIFY_RE = /검증|verify|verification|health|smoke/i;
const TEST_RE = /\b(test|tests|vitest|jest|lint|typecheck|tsc|check)\b|테스트|린트/i;
const DEPLOY_RE = /deploy|release|publish|ship|배포|릴리스|rsync|scp|\bpm2\b|systemctl|docker push|kubectl/i;

function flowText(flow: FlowDef): string {
  return [
    flow.name,
    ...flow.steps.flatMap((s) => [s.label, s.command ?? ""]),
  ].join("\n");
}

/** Best guess what a Flow is for, from its name and steps. */
export function classifyFlow(flow: FlowDef): FlowKind {
  if (VERIFY_RE.test(flow.name)) return "verify";
  if (DEPLOY_RE.test(flow.name)) return "deploy";
  if (TEST_RE.test(flow.name)) return "test";
  const hasRemote = flow.steps.some((s) => s.kind === "ssh" || s.kind === "upload");
  const text = flowText(flow);
  if (hasRemote || DEPLOY_RE.test(text)) return "deploy";
  if (TEST_RE.test(text)) return "test";
  if (VERIFY_RE.test(text)) return "verify";
  return "other";
}

/** True when the Flow already ends with its own verification step. */
export function endsWithVerify(flow: FlowDef): boolean {
  const last = [...flow.steps].reverse().find((s) => s.kind !== "approve");
  return Boolean(last && VERIFY_RE.test(`${last.label} ${last.command ?? ""}`));
}

const DOC_RE = /\.(md|mdx|txt|rst)$|(^|\/)(docs?|\.github)\//i;

/** Edits that never need a test or a deploy (docs, notes). */
export function onlyDocs(files: string[]): boolean {
  return files.length > 0 && files.every((f) => DOC_RE.test(f.replace(/\\/g, "/")));
}

export type FlowStat = {
  accepted: number;
  dismissed: number;
  /** Dismissals in a row since the last accept. */
  streak: number;
  lastRunAt?: number;
  lastOk?: boolean;
};

export type NextStats = {
  /** key: `${stage}|${flowId}` */
  flows: Record<string, FlowStat>;
  /** flowId → repo HEAD at its last successful run. */
  deployed: Record<string, { head: string; at: number }>;
};

export function emptyStats(): NextStats {
  return { flows: {}, deployed: {} };
}

export function statKey(stage: NextStage, flowId: string): string {
  return `${stage}|${flowId}`;
}

export type NextSignals = {
  /** The Claude session's working directory. */
  project: string;
  /** Files this session edited since the last deploy. */
  editedFiles: string[];
  /** Uncommitted changes in the repo. */
  dirty: boolean;
  head?: string;
  /** A deploy-kind Flow that just finished OK in this project. */
  justDeployed?: string;
};

export type NextReason =
  | { kind: "edited"; count: number }
  | { kind: "deploy"; days?: number }
  | { kind: "verify" };

export type NextPick = {
  flowId: string;
  name: string;
  stage: NextStage;
  reason: NextReason;
  lastOk?: boolean;
  main: boolean;
};

export const MAX_PICKS = 3;
/** Dismissals in a row after which a Flow stops being offered at that stage. */
export const MUTE_AFTER = 3;

function score(stat: FlowStat | undefined, now: number): number {
  if (!stat) return 0;
  const recent =
    stat.lastRunAt && now - stat.lastRunAt < 14 * 86_400_000 ? 1 : 0;
  return stat.accepted * 2 - stat.dismissed + recent;
}

export function suggestNext(
  flows: FlowDef[],
  sig: NextSignals,
  stats: NextStats,
  now: number
): { stage: NextStage; picks: NextPick[] } | null {
  const mine = flows.filter((f) => flowMatchesProject(f, sig.project));
  if (!mine.length) return null;
  const kinds = new Map(mine.map((f) => [f.id, classifyFlow(f)]));
  const ofKind = (k: FlowKind) => mine.filter((f) => kinds.get(f.id) === k);

  let stage: NextStage | null = null;
  if (sig.justDeployed) {
    const ran = mine.find((f) => f.id === sig.justDeployed);
    if (ran && !endsWithVerify(ran) && ofKind("verify").length) stage = "verify";
  } else if (sig.editedFiles.length && !onlyDocs(sig.editedFiles)) {
    if (sig.dirty) stage = ofKind("test").length ? "test" : null;
    else stage = ofKind("deploy").length ? "deploy" : null;
  }
  if (!stage) return null;

  const rank = (list: FlowDef[], st: NextStage): FlowDef[] =>
    list
      .filter((f) => (stats.flows[statKey(st, f.id)]?.streak ?? 0) < MUTE_AFTER)
      .sort(
        (a, b) =>
          score(stats.flows[statKey(st, b.id)], now) -
          score(stats.flows[statKey(st, a.id)], now)
      );

  let primary = rank(ofKind(stage), stage);
  if (stage === "deploy") {
    // Skip a deploy Flow that already shipped this exact commit.
    primary = primary.filter(
      (f) => !sig.head || stats.deployed[f.id]?.head !== sig.head
    );
  }
  if (!primary.length) return null;

  const picks: NextPick[] = primary.slice(0, MAX_PICKS).map((f, i) => {
    const stat = stats.flows[statKey(stage!, f.id)];
    const dep = stats.deployed[f.id];
    const reason: NextReason =
      stage === "test"
        ? { kind: "edited", count: sig.editedFiles.length }
        : stage === "verify"
          ? { kind: "verify" }
          : {
              kind: "deploy",
              ...(dep ? { days: Math.floor((now - dep.at) / 86_400_000) } : {}),
            };
    return {
      flowId: f.id,
      name: f.name,
      stage: stage!,
      reason,
      ...(stat?.lastOk !== undefined ? { lastOk: stat.lastOk } : {}),
      main: i === 0,
    };
  });

  // After a commit the test Flow is a useful second choice next to deploy.
  if (stage === "deploy" && picks.length < MAX_PICKS) {
    for (const f of rank(ofKind("test"), "test")) {
      if (picks.length >= MAX_PICKS) break;
      const stat = stats.flows[statKey("test", f.id)];
      picks.push({
        flowId: f.id,
        name: f.name,
        stage: "test",
        reason: { kind: "edited", count: sig.editedFiles.length },
        ...(stat?.lastOk !== undefined ? { lastOk: stat.lastOk } : {}),
        main: false,
      });
    }
  }
  return { stage, picks };
}
