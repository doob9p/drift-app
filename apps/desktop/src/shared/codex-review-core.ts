/**
 * Codex review of a card's uncommitted changes (`codex exec review`): a second
 * model reads what the card's agent wrote. Pure helpers, no DOM / no Node.
 * Shared by the Electron main process, the renderer and unit tests.
 */

export type ReviewTrigger = "auto" | "manual";
export type ReviewStatus = "clean" | "findings" | "error" | "skipped";
export type ReviewSkipReason =
  | "auto_off"
  | "not_repo"
  | "no_code_changes"
  | "codex_missing"
  | "busy";

export type ReviewFinding = {
  /** 0 = most severe (Codex prints P0–P3). */
  priority: number;
  title: string;
  /** "path:line" or "path:start-end" as Codex printed it. */
  location: string;
  body: string;
};

export type ReviewResult = {
  status: ReviewStatus;
  at: number;
  trigger: ReviewTrigger;
  root?: string;
  /** Codex's one-paragraph verdict. */
  summary: string;
  findings: ReviewFinding[];
  reason?: ReviewSkipReason;
  /** status === "error". */
  message?: string;
};

/** What a card keeps (and restores) about its last review. */
export type ReviewInfo = {
  status: Exclude<ReviewStatus, "skipped"> | "reviewing";
  at: number;
  trigger?: ReviewTrigger;
  summary?: string;
  findings?: ReviewFinding[];
  message?: string;
};

const FINDING_RE = /^\s*[-*]\s*\[P(\d)\]\s*(.+?)\s*$/;
/** Title and location are joined by an em dash (or " - " in older builds). */
const LOCATION_RE = /^(.*?)\s+(?:—|–|-{1,2})\s+(\S+:\d+(?:-\d+)?)$/;

/**
 * Parse the final message of `codex exec review`:
 *
 *   <summary paragraph>
 *
 *   Full review comments:
 *
 *   - [P1] Title — /abs/path/file.ts:2-2
 *     Body lines…
 */
export function parseCodexReview(text: string, root?: string): {
  summary: string;
  findings: ReviewFinding[];
} {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const findings: ReviewFinding[] = [];
  const summaryLines: string[] = [];
  let current: ReviewFinding | null = null;
  let body: string[] = [];
  let inComments = false;
  const flush = () => {
    if (current) {
      current.body = body.join("\n").trim();
      findings.push(current);
    }
    current = null;
    body = [];
  };
  for (const line of lines) {
    const m = FINDING_RE.exec(line);
    if (m) {
      flush();
      inComments = true;
      const rest = m[2]!;
      const loc = LOCATION_RE.exec(rest);
      current = {
        priority: Number(m[1]),
        title: (loc ? loc[1]! : rest).trim(),
        location: loc ? relativeTo(loc[2]!, root) : "",
        body: "",
      };
      continue;
    }
    if (current) {
      body.push(line.replace(/^ {2,4}/, ""));
      continue;
    }
    if (/^\s*(full )?review comments:?\s*$/i.test(line)) {
      inComments = true;
      continue;
    }
    if (!inComments) summaryLines.push(line);
  }
  flush();
  return { summary: summaryLines.join("\n").trim(), findings };
}

function relativeTo(location: string, root?: string): string {
  if (!root) return location;
  const base = root.replace(/[\\/]+$/, "");
  for (const sep of ["/", "\\"]) {
    if (location.startsWith(base + sep)) return location.slice(base.length + 1);
  }
  return location;
}

export function reviewStatusOf(findings: ReviewFinding[]): "clean" | "findings" {
  return findings.length ? "findings" : "clean";
}

/** Message pasted into the card so its agent fixes what Codex found. */
export function buildReviewFixPrompt(input: {
  findings: ReviewFinding[];
  summary?: string;
}): string {
  const items = input.findings
    .map((f) => {
      const head = `- [P${f.priority}] ${f.title}${f.location ? ` (${f.location})` : ""}`;
      const body = f.body
        ? `\n${f.body
            .split("\n")
            .map((l) => `  ${l}`)
            .join("\n")}`
        : "";
      return head + body;
    })
    .join("\n");
  return [
    "Codex reviewed the uncommitted changes and found the issues below.",
    "Check each one against the code. Fix the real ones; for any you disagree with, say why in one line.",
    "",
    items,
  ].join("\n");
}
