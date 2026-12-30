/** Asks once before closing or quitting would drop unsaved editor changes. */
export function createUnsavedGuard(confirmDiscard: (names: string[]) => boolean) {
  let names: string[] = [];
  let discarded = false;
  return {
    set(next: string[]): void {
      names = next;
      discarded = false;
    },
    /** Unsaved changes the user has not agreed to drop. */
    blocked(): boolean {
      return names.length > 0 && !discarded;
    },
    /** True when it is fine to go on; asks if needed. */
    allow(): boolean {
      if (names.length > 0 && !discarded) discarded = confirmDiscard(names);
      return names.length === 0 || discarded;
    },
    /** The discard did not happen after all: ask again next time. */
    rearm(): void {
      discarded = false;
    },
  };
}
