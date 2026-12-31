/** The order of the "connect a phone" steps and what lets you move on. */
import type { RemoteStatus } from "./remote-core";

export type WizardStep = "type" | "tailscale" | "https" | "qr" | "phone" | "done";
export type WizardPhone = "iPhone" | "Android";

export function wizardSteps(alerts: boolean): WizardStep[] {
  return alerts ? ["type", "tailscale", "https", "qr", "phone", "done"] : ["type", "tailscale", "qr", "done"];
}

/** The device that paired since the window was opened, if any. */
export function pairedSince(before: ReadonlySet<string>, status: RemoteStatus): RemoteStatus["devices"][number] | null {
  return status.devices.find((d) => !before.has(d.id)) ?? null;
}

export function canContinue(
  step: WizardStep,
  s: { status: RemoteStatus; alerts: boolean; phone: WizardPhone; paired: boolean }
): boolean {
  if (step === "tailscale") return !!s.status.url;
  if (step === "https") return !!s.status.url?.startsWith("https:");
  // An iPhone that wants notifications only pairs later, from its home-screen icon.
  if (step === "qr") return s.paired || (s.alerts && s.phone === "iPhone");
  if (step === "phone") return s.paired;
  return true;
}
