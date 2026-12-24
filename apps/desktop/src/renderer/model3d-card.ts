/**
 * Body of a 3D card on the board: the three.js viewer plus the bits that talk
 * to the main process (load model bytes, revert, export). board-pane.ts owns
 * the card shell (header, drag, resize, persistence).
 */
import type { Model3dManifest } from "../shared/model3d-types.js";
import { createModel3dView, type Model3dView } from "./model3d-view.js";

export type Model3dCardHandlers = {
  read(modelId: string): Promise<{ manifest: Model3dManifest; data: Uint8Array } | { error: string }>;
  revert(modelId: string, n: number): Promise<Model3dManifest | { error: string }>;
  exportModel(
    modelId: string,
    target: "web" | "game" | "raw"
  ): Promise<{ path: string; bytes: number } | { canceled: true } | { error: string }>;
  toast(text: string, kind?: "error"): void;
};

export type Model3dCardBody = {
  view: Model3dView;
  /** Point the card at a stored model and show its current version. */
  attach(modelId: string): Promise<void>;
  /** Reload the current version (after an edit / revert in main). */
  reload(): Promise<void>;
  busy(text: string | null, percent?: number): void;
  error(text: string | null): void;
  dispose(): void;
};

export function mountModel3dBody(
  host: HTMLElement,
  input: {
    modelId?: string;
    handlers: Model3dCardHandlers;
    t: (key: string, vars?: Record<string, string | number>) => string;
    /** The card now shows another model (persist it). */
    onModel(modelId: string, title: string): void;
  }
): Model3dCardBody {
  const { handlers, t } = input;
  let modelId = input.modelId;
  let disposed = false;

  const view = createModel3dView(host, {
    t,
    onRevert: (n) => {
      if (!modelId) return;
      const id = modelId;
      void handlers.revert(id, n).then(async (res) => {
        if ("error" in res) return handlers.toast(res.error, "error");
        await reload();
      });
    },
    onExport: (target) => {
      if (!modelId) return;
      void handlers.exportModel(modelId, target).then((res) => {
        if ("error" in res) handlers.toast(res.error, "error");
        else if ("path" in res) handlers.toast(t("model3d.exported", { path: res.path }));
      });
    },
  });

  async function show(id: string): Promise<void> {
    const res = await handlers.read(id);
    if (disposed) return;
    if ("error" in res) {
      view.setError(res.error);
      return;
    }
    view.setError(null);
    view.setManifest(res.manifest);
    await view.load(res.data);
    input.onModel(id, res.manifest.title);
  }

  async function reload(): Promise<void> {
    if (!modelId) return;
    try {
      await show(modelId);
    } catch (err) {
      view.setError(err instanceof Error ? err.message : String(err));
    }
  }

  if (modelId) void reload();

  return {
    view,
    async attach(id) {
      modelId = id;
      view.setBusy(null);
      await reload();
    },
    reload,
    busy(text, percent) {
      if (text === null) return view.setBusy(null);
      const label = text || t("model3d.generating");
      view.setBusy(typeof percent === "number" ? `${label} ${Math.round(percent)}%` : label);
    },
    error(text) {
      view.setBusy(null);
      view.setError(text);
    },
    dispose() {
      disposed = true;
      view.dispose();
    },
  };
}
