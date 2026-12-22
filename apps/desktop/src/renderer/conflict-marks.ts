/**
 * Git conflict markers: find the regions in a file and say what each choice
 * leaves behind. Pure text, no DOM, so the editor and the tests share it.
 */
export type ConflictRegion = {
  /** 0-based line indexes. */
  start: number; // <<<<<<<
  mid: number; // =======
  end: number; // >>>>>>>
  /** diff3 / zdiff3 style: the `|||||||` line, when present. */
  base?: number;
  currentLabel: string;
  incomingLabel: string;
  current: string[];
  incoming: string[];
};

export type ConflictChoice = "current" | "incoming" | "both" | "both-reverse";

const START = /^<{7}(?: (.*))?$/;
const BASE = /^\|{7}(?: .*)?$/;
const MID = /^={7}$/;
const END = /^>{7}(?: (.*))?$/;

export function parseConflicts(text: string): ConflictRegion[] {
  const lines = text.split("\n");
  const out: ConflictRegion[] = [];
  let i = 0;
  while (i < lines.length) {
    const s = START.exec(lines[i].replace(/\r$/, ""));
    if (!s) {
      i++;
      continue;
    }
    let base: number | undefined;
    let mid = -1;
    let end = -1;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j].replace(/\r$/, "");
      if (START.test(l)) break; // an unterminated block: the next one starts here
      if (base == null && mid < 0 && BASE.test(l)) base = j;
      else if (mid < 0 && MID.test(l)) mid = j;
      else if (mid >= 0 && END.test(l)) {
        end = j;
        break;
      }
    }
    if (mid < 0 || end < 0) {
      i++;
      continue;
    }
    const e = END.exec(lines[end].replace(/\r$/, ""));
    out.push({
      start: i,
      mid,
      end,
      base,
      currentLabel: (s[1] ?? "").trim(),
      incomingLabel: (e?.[1] ?? "").trim(),
      current: lines.slice(i + 1, base ?? mid),
      incoming: lines.slice(mid + 1, end),
    });
    i = end + 1;
  }
  return out;
}

export function hasConflictMarkers(text: string): boolean {
  return parseConflicts(text).length > 0;
}

/** What the region becomes for a choice (the lines that replace start..end). */
export function resolvedLines(r: ConflictRegion, choice: ConflictChoice): string[] {
  if (choice === "current") return r.current;
  if (choice === "incoming") return r.incoming;
  if (choice === "both") return [...r.current, ...r.incoming];
  return [...r.incoming, ...r.current];
}

/** Replace one region of `text` with the chosen side. Returns the new text. */
export function resolveRegion(text: string, r: ConflictRegion, choice: ConflictChoice): string {
  const lines = text.split("\n");
  lines.splice(r.start, r.end - r.start + 1, ...resolvedLines(r, choice));
  return lines.join("\n");
}

/** Resolve every region the same way. */
export function resolveAll(text: string, choice: ConflictChoice): string {
  const regions = parseConflicts(text);
  let out = text;
  for (let k = regions.length - 1; k >= 0; k--) out = resolveRegion(out, regions[k], choice);
  return out;
}
