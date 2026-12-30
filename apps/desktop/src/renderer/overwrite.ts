import type { TransferResult } from "../shared/editor-file";

/**
 * Run a copy/upload/download. If names would be overwritten, nothing has been
 * touched yet: ask once, then run it again with `overwrite`.
 */
export async function confirmOverwrite(
  run: (overwrite: boolean) => Promise<TransferResult>,
  ask: (names: string[]) => Promise<boolean>,
): Promise<TransferResult | { cancelled: true }> {
  const first = await run(false);
  if (!first.conflicts?.length) return first;
  return (await ask(first.conflicts)) ? run(true) : { cancelled: true };
}
