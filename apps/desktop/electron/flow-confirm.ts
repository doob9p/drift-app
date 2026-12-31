import { BrowserWindow, dialog } from "electron";
import type { FlowDef } from "@drift/core";

const COMMAND_MAX = 600;
const STEPS_MAX = 20;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… (+${text.length - max})` : text;
}

/** What each step will actually do, for the approval dialog. */
export function describeFlowSteps(
  flow: FlowDef,
  sessionName: (id: string) => string,
  { steps = STEPS_MAX, command = COMMAND_MAX } = {}
): string {
  const lines = flow.steps.slice(0, steps).map((s, i) => {
    const where = s.kind === "ssh" || s.kind === "upload" ? ` @ ${sessionName(s.sessionId ?? "")}` : "";
    const body =
      s.kind === "upload"
        ? `${(s.paths ?? []).join(", ")} → ${s.remoteDir ?? ""}`
        : s.command ?? "";
    return `${i + 1}. [${s.kind}${where}] ${s.label}${body ? `\n${clip(body, command)}` : ""}`;
  });
  if (flow.steps.length > steps) lines.push(`… (+${flow.steps.length - steps})`);
  return lines.join("\n\n");
}

/** A Flow that Claude asked to run starts only after the user says so. */
export async function confirmFlowRun(
  win: BrowserWindow | null,
  flow: FlowDef,
  sessionName: (id: string) => string,
  ko: boolean,
  /** Closes the dialog: the phone answered first, or the request is gone. */
  signal?: AbortSignal
): Promise<boolean> {
  if (!win || win.isDestroyed()) return false;
  const { response } = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: ko ? ["취소", "실행"] : ["Cancel", "Run"],
    defaultId: 0,
    cancelId: 0,
    signal,
    message: ko ? `Claude가 "${flow.name}" Flow를 실행하려고 합니다` : `Claude wants to run the Flow "${flow.name}"`,
    detail: describeFlowSteps(flow, sessionName),
  });
  return response === 1;
}
