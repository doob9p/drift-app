/** User-authored deploy / build pipelines (mini flow runner). */

export type FlowStepKind = "local" | "ssh" | "approve" | "upload";

export type FlowStep = {
  id: string;
  kind: FlowStepKind;
  /** Short label shown in the editor and board. */
  label: string;
  /** Shell command for local / ssh steps. */
  command?: string;
  /** Working directory for local / ssh / upload (local base) steps. */
  cwd?: string;
  /** Saved SSH session id for ssh / upload steps. */
  sessionId?: string;
  /**
   * Local files or folders to upload (absolute, or relative to cwd).
   * Used by upload steps — uses the session’s saved password like SSH login.
   */
  paths?: string[];
  /** Remote destination directory for upload steps. */
  remoteDir?: string;
  /**
   * Lines to send automatically when a local/ssh step waits for input
   * (account name, yes/no, passwords, …). One answer per line, in order.
   */
  autoInputs?: string[];
  timeoutMs?: number;
};

/** Colors a flow tag can take; the renderer maps each to a chip style. */
export const FLOW_TAG_COLORS = [
  "gray",
  "blue",
  "green",
  "teal",
  "orange",
  "red",
  "purple",
  "pink",
] as const;
export type FlowTagColor = (typeof FLOW_TAG_COLORS)[number];

/** A label the user makes once and puts on any number of flows. */
export type FlowTag = {
  id: string;
  name: string;
  color: FlowTagColor;
};

export type FlowDef = {
  id: string;
  name: string;
  steps: FlowStep[];
  /** Ids of the FlowTags on this flow, in the order they were added. */
  tags?: string[];
  /** Optional sidebar folder name (same idea as SSH host folders). */
  folder?: string;
  /**
   * Project repo this flow deploys (absolute path). Lets a Claude session find
   * "the flow for the project I'm working in". Falls back to step cwds.
   */
  projectDir?: string;
  createdAt: string;
  updatedAt: string;
};

export type FlowStepRunStatus =
  | "pending"
  | "running"
  | "waiting"
  | "ok"
  | "fail"
  | "skipped";

export type FlowRunStatus =
  | "idle"
  | "running"
  | "waiting"
  | "done"
  | "error";

export type FlowStepRuntime = {
  stepId: string;
  status: FlowStepRunStatus;
  exitCode?: number | null;
  output?: string;
  error?: string;
};

export type FlowEvent =
  | {
      type: "started";
      runId: string;
      flowId: string;
      cardId?: string;
    }
  | {
      type: "step";
      runId: string;
      flowId: string;
      cardId?: string;
      stepId: string;
      status: FlowStepRunStatus;
      exitCode?: number | null;
      output?: string;
      error?: string;
    }
  | {
      /** Live stdout/stderr chunk while a step is running. */
      type: "output";
      runId: string;
      flowId: string;
      cardId?: string;
      stepId: string;
      chunk: string;
    }
  | {
      type: "waiting";
      runId: string;
      flowId: string;
      cardId?: string;
      stepId: string;
      label: string;
    }
  | {
      type: "finished";
      runId: string;
      flowId: string;
      cardId?: string;
      status: "done" | "error";
      error?: string;
    }
  | {
      type: "aborted";
      runId: string;
      flowId: string;
      cardId?: string;
    };
