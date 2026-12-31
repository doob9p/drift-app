/** Changes a Claude card's permission mode from the phone, with the same Shift+Tab the Mac uses. */
import type { RemoteMode } from "../../src/shared/remote-core";

/** What the footer says: a mode, "other" (one we can't pick), or null (can't tell). */
export type ScreenMode = RemoteMode | "other" | null;

export type ModeIo = {
  read: () => Promise<ScreenMode>;
  /** Sends one Shift+Tab; false when the card is gone or must not be typed into. */
  press: () => boolean;
  wait?: (ms: number) => Promise<unknown>;
};

/** Four modes and up to two more the CLI may have in its cycle. */
const MAX_PRESSES = 6;
const POLL_MS = 60;
const POLLS = 20;

/** Returns what the footer shows afterwards. Nothing is pressed unless it can be read first. */
export async function cycleToMode(target: RemoteMode, io: ModeIo): Promise<ScreenMode> {
  const wait = io.wait ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  let now = await io.read();
  for (let i = 0; i < MAX_PRESSES && now && now !== target; i++) {
    if (!io.press()) break;
    const before: ScreenMode = now;
    for (let poll = 0; poll < POLLS && now === before; poll++) {
      await wait(POLL_MS);
      now = await io.read();
    }
    // The key did nothing: pressing again would only pile up.
    if (now === before) break;
  }
  return now;
}
