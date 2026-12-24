/**
 * Models a Gemini CLI card can be switched to. The CLI has no command that
 * lists them, so these are the ids it accepts for `--model` / `/model set`
 * (checked with 0.74.1).
 */
export type GeminiModelOption = { id: string; label: string };

export const GEMINI_MODELS: readonly GeminiModelOption[] = [
  { id: "auto", label: "Auto" },
  { id: "gemini-3.1-pro-preview", label: "3.1 Pro" },
  { id: "gemini-3.8-flash", label: "3.8 Flash" },
  { id: "gemini-3.5-flash", label: "3.5 Flash" },
  { id: "gemini-3-flash-preview", label: "3 Flash" },
  { id: "gemini-3.1-flash-lite", label: "3.1 Flash-Lite" },
];

export function isGeminiModel(id: unknown): id is string {
  return typeof id === "string" && GEMINI_MODELS.some((m) => m.id === id);
}

export function geminiModelLabel(id: string | undefined): string | null {
  return GEMINI_MODELS.find((m) => m.id === id)?.label ?? null;
}
