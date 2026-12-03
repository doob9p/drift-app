import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { newId } from "@drift/core";

/**
 * Spec review pipeline (phase 1): 기획서 → review.md (검토) → plan.md (구현 계획).
 * Each run lives in userData/drift/pipelines/<id>/ with a frozen copy of the
 * spec, per-stage instruction files Claude sessions read, and the outputs.
 * Sessions hand off through files, not chat, so every step stays inspectable.
 */

export type PipelineStageKey = "review" | "plan";
export type PipelineStageStatus = "pending" | "running" | "awaiting" | "approved";

export type PipelineStage = {
  key: PipelineStageKey;
  status: PipelineStageStatus;
  output: string;
  cardId?: string;
  sessionId?: string;
  /** Last time Claude was asked to write/revise the output (ms). */
  promptAt?: number;
  approvedAt?: number;
  feedback: Array<{ at: number; text: string }>;
};

export type PipelineRun = {
  id: string;
  title: string;
  /** Original file the user picked. */
  sourcePath: string;
  /** Frozen copy inside the run folder — the version this run reviewed. */
  specPath: string;
  /** Project folder sessions run in (code context); null = run folder. */
  cwd: string | null;
  dir: string;
  createdAt: number;
  updatedAt: number;
  stages: PipelineStage[];
  exported?: { path: string; at: number };
};

function root(): string {
  return path.join(app.getPath("userData"), "drift", "pipelines");
}

function runDir(id: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error("invalid run id");
  return path.join(root(), id);
}

async function readRun(id: string): Promise<PipelineRun | null> {
  try {
    const run = JSON.parse(
      await readFile(path.join(runDir(id), "run.json"), "utf8")
    ) as PipelineRun;
    run.dir = runDir(id);
    return run;
  } catch {
    return null;
  }
}

async function writeRun(run: PipelineRun): Promise<PipelineRun> {
  run.updatedAt = Date.now();
  await writeFile(
    path.join(run.dir, "run.json"),
    JSON.stringify(run, null, 2),
    "utf8"
  );
  return run;
}

export function stageOutputPath(run: PipelineRun, key: PipelineStageKey): string {
  return path.join(run.dir, `${key}.md`);
}

export function stageInstructionsPath(run: PipelineRun, key: PipelineStageKey): string {
  return path.join(run.dir, `${key}.instructions.md`);
}

function codeContext(run: PipelineRun): string {
  return run.cwd
    ? `- 작업 폴더: \`${run.cwd}\` — 관련 코드가 있으면 읽고 기존 구현과 비교하세요. **코드는 수정하지 않습니다.**`
    : "- 작업 폴더: 없음 (기획서만 검토)";
}

function reviewInstructions(run: PipelineRun): string {
  const out = stageOutputPath(run, "review");
  return `# 기획서 검토

구현 전에 잡아야 할 문제를 찾는 시니어 개발자로서 이 기획서를 검토합니다.

## 입력
- 기획서: \`${run.specPath}\` — PDF라면 페이지를 나눠 끝까지 모두 읽으세요.
${codeContext(run)}

## 찾을 것
- 수치·합계·잔액 등 계산이 서로 맞지 않는 부분
- 상태 흐름의 누락 (실패·반려·취소·예외 상태, 상태 전환 조건)
- 정책 설명과 화면·목업이 서로 다른 부분
- 정의되지 않은 규칙 (판정 기준, 권한, 기간 계산, 중복 처리 등)
- 문서 안의 모순 (변경 이력, 목차, 용어)
- 정책은 있는데 화면이 없거나 그 반대인 부분

## 결과 파일: \`${out}\`
- 제목: \`# ${run.title} 검토\`
- \`## 1. 잘못되었거나 불일치하는 부분\`
  - \`### 우선순위 높음 (금액·상태·로직)\` / \`### 우선순위 중간\` / \`### 우선순위 낮음 (구성·문구)\`
  - 항목마다 \`#### 1-N. 한 줄 요약 (p.쪽수)\` 아래에 근거(문서에 적힌 내용)와 \`수정안:\`
- \`## 2. 확인이 필요한 질문\` — 기획자에게 물어볼 것을 번호 목록으로
- 근거가 없는 지적은 쓰지 않습니다. 추측이면 추측이라고 표시합니다.

## 규칙
- \`${out}\` 외의 파일은 만들거나 수정하지 않습니다.
- 다 쓰면 "검토 완료" 한 줄로 답하고 멈춥니다. 사용자가 승인하거나 수정 요청을 보냅니다.
`;
}

function planInstructions(run: PipelineRun): string {
  const out = stageOutputPath(run, "plan");
  return `# 구현 계획 작성

승인된 검토 결과를 바탕으로 구현 계획을 세웁니다.

## 입력
- 기획서: \`${run.specPath}\`
- 승인된 검토: \`${stageOutputPath(run, "review")}\`
${codeContext(run)}

## 결과 파일: \`${out}\`
- 제목: \`# ${run.title} 구현 계획\`
- \`## Phase 0: 문서 확정\` — 구현 전에 기획자와 확정해야 할 검토 항목(번호로 참조)
- \`## Phase 1~N\` — 데이터 모델 → 서버 로직 → 화면 순으로, 각 Phase에 할 일과 완료 기준
- 작업 폴더에 코드가 있으면 항목마다 수정·추가할 파일 경로를 적습니다.
- \`## 테스트\` — 정책 표·상태 흐름을 테스트 케이스로 옮긴 목록
- \`## 결정이 필요한 것\` — 구현자가 판단할 수 없는 항목
- 검토에서 "수정안"을 고른 항목은 그 안을 따르고, 다른 안을 택했다면 이유를 씁니다.

## 규칙
- \`${out}\` 외의 파일은 만들거나 수정하지 않습니다. 코드는 수정하지 않습니다.
- 다 쓰면 "계획 완료" 한 줄로 답하고 멈춥니다.
`;
}

export async function listRuns(): Promise<PipelineRun[]> {
  let ids: string[] = [];
  try {
    ids = await readdir(root());
  } catch {
    return [];
  }
  const runs = (await Promise.all(ids.map((id) => readRun(id)))).filter(
    (r): r is PipelineRun => r != null
  );
  return runs.sort((a, b) => b.createdAt - a.createdAt);
}

export async function createRun(input: {
  sourcePath: string;
  cwd: string | null;
}): Promise<PipelineRun> {
  if (!existsSync(input.sourcePath)) throw new Error("기획서 파일을 찾을 수 없습니다");
  const id = newId();
  const dir = runDir(id);
  await mkdir(path.join(dir, "input"), { recursive: true });
  const base = path.basename(input.sourcePath);
  const specPath = path.join(dir, "input", base);
  await copyFile(input.sourcePath, specPath);
  const now = Date.now();
  const run: PipelineRun = {
    id,
    title: base.replace(/\.[^.]+$/, ""),
    sourcePath: input.sourcePath,
    specPath,
    cwd: input.cwd && existsSync(input.cwd) ? input.cwd : null,
    dir,
    createdAt: now,
    updatedAt: now,
    stages: [
      { key: "review", status: "pending", output: "review.md", feedback: [] },
      { key: "plan", status: "pending", output: "plan.md", feedback: [] },
    ],
  };
  await writeFile(stageInstructionsPath(run, "review"), reviewInstructions(run), "utf8");
  await writeFile(stageInstructionsPath(run, "plan"), planInstructions(run), "utf8");
  return writeRun(run);
}

/** Replace run state from the renderer (it owns the stage machine). */
export async function saveRun(run: PipelineRun): Promise<PipelineRun> {
  const existing = await readRun(run.id);
  if (!existing) throw new Error("run not found");
  // Paths are fixed at creation — never trust them from the renderer.
  return writeRun({
    ...run,
    dir: existing.dir,
    specPath: existing.specPath,
    sourcePath: existing.sourcePath,
    cwd: existing.cwd,
  });
}

export async function deleteRun(id: string): Promise<{ ok: true }> {
  await rm(runDir(id), { recursive: true, force: true });
  return { ok: true };
}

export async function outputInfo(
  id: string,
  key: PipelineStageKey
): Promise<{ exists: boolean; mtimeMs?: number; size?: number }> {
  const run = await readRun(id);
  if (!run) return { exists: false };
  try {
    const st = await stat(stageOutputPath(run, key));
    return { exists: st.size > 0, mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return { exists: false };
  }
}

/** Common credential shapes — exported docs must not carry them into a repo. */
const SECRET_PATTERNS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bcrsr_[A-Za-z0-9]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];

export function maskSecrets(text: string): { text: string; masked: number } {
  let masked = 0;
  let out = text;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, () => {
      masked++;
      return "[REDACTED]";
    });
  }
  return { text: out, masked };
}

export async function exportPlan(
  id: string,
  destDir: string
): Promise<{ ok: true; path: string; masked: number } | { error: string }> {
  const run = await readRun(id);
  if (!run) return { error: "run not found" };
  let body: string;
  try {
    body = await readFile(stageOutputPath(run, "plan"), "utf8");
  } catch {
    return { error: "plan.md가 없습니다" };
  }
  const { text, masked } = maskSecrets(body);
  const slug = run.title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "plan";
  const file = path.join(destDir, `${slug}-구현계획.md`);
  const header = `<!-- Drift 기획 검토 ${run.id} · 기획서 ${path.basename(run.specPath)} · ${new Date().toISOString().slice(0, 10)} -->\n\n`;
  try {
    await mkdir(destDir, { recursive: true });
    await writeFile(file, header + text, "utf8");
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  run.exported = { path: file, at: Date.now() };
  await writeRun(run);
  return { ok: true, path: file, masked };
}
