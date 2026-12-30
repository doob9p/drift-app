import { BrowserWindow, dialog } from "electron";
import type { FlowDef } from "@drift/core";

const COMMAND_MAX = 600;
const STEPS_MAX = 20;

function clip(text: string): string {
  return text.length > COMMAND_MAX
    ? `${text.slice(0, COMMAND_MAX)}… (+${text.length - COMMAND_MAX})`
    : text;
}

/** What each step will actually do, for the approval dialog. */
export function describeFlowSteps(flow: FlowDef, sessionName: (id: string) => string): string {
  const lines = flow.steps.slice(0, STEPS_MAX).map((s, i) => {
    const where = s.kind === "ssh" || s.kind === "upload" ? ` @ ${sessionName(s.sessionId ?? "")}` : "";
    const body =
      s.kind === "upload"
        ? `${(s.paths ?? []).join(", ")} → ${s.remoteDir ?? ""}`
        : s.command ?? "";
    return `${i + 1}. [${s.kind}${where}] ${s.label}${body ? `\n${clip(body)}` : ""}`;
  });
  if (flow.steps.length > STEPS_MAX) lines.push(`… (+${flow.steps.length - STEPS_MAX})`);
  return lines.join("\n\n");
}

/** A Flow that Claude asked to run starts only after the user says so. */
export async function confirmFlowRun(
  win: BrowserWindow | null,
  flow: FlowDef,
  sessionName: (id: string) => string,
  ko: boolean
): Promise<boolean> {
  if (!win || win.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: ko ? ["취소", "실행"] : ["Cancel", "Run"],
    defaultId: 0,
    cancelId: 0,
    message: ko ? `Claude가 "${flow.name}" Flow를 실행하려고 합니다` : `Claude wants to run the Flow "${flow.name}"`,
    detail: describeFlowSteps(flow, sessionName),
  });
  return response === 1;
}
