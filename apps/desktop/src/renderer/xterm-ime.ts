/**
 * Hangul (IME) input fixes for xterm.js 6.0 — ported from Patchbay
 * (MIT, renderer.js fixImeDiff + textarea handlers) after it proved smooth for
 * typing Korean into Claude Code prompts.
 *
 * Problems this addresses (all seen with macOS/Windows Korean IME):
 * 1. Whole prompt re-sent: outside a composition, xterm diffs its hidden
 *    textarea and, when the length stays the same but a char changes
 *    ("구"→"굿"), sends the *entire* textarea — which keeps everything typed
 *    since the last Enter. → send only the changed tail (DEL × n + new text).
 * 2. Reversed range: a composition that just started can have end < start;
 *    Enter then re-sends earlier text. → clamp end to the textarea length.
 * 3. Last syllable lost on blur: xterm sends the final composed char after a
 *    setTimeout, but blur clears the textarea first. → flush it on blur.
 * 4. Textarea grows across Shift+Enter lines and confuses later diffs. →
 *    clear it after each keyup when nothing is pending.
 *
 * Touches xterm internals (_core._compositionHelper). Re-check these names
 * when upgrading @xterm/xterm past 6.0; every patch no-ops if they're gone.
 */
import type { Terminal } from "@xterm/xterm";

type CompositionHelper = {
  _textarea: HTMLTextAreaElement;
  _isComposing: boolean;
  _isSendingComposition: boolean;
  _compositionPosition: { start: number; end: number };
  _dataAlreadySent?: string;
  _compositionView?: HTMLElement;
  _coreService: { triggerDataEvent: (data: string, wasUserInput?: boolean) => void };
  _handleAnyTextareaChanges?: () => void;
  _finalizeComposition?: (waitForPropagation: boolean) => void;
  readonly isComposing?: boolean;
  /** Our counter: diff sends still queued (keyup must not clear meanwhile). */
  _driftPending?: number;
};

function compositionHelper(term: Terminal): CompositionHelper | null {
  const ch = (term as unknown as { _core?: { _compositionHelper?: CompositionHelper } })
    ._core?._compositionHelper;
  return ch && typeof ch._handleAnyTextareaChanges === "function" ? ch : null;
}

export function installXtermImeFixes(term: Terminal): void {
  const ch = compositionHelper(term);
  const ta = term.textarea;
  if (!ch || !ta) return;

  // (2) Clamp a reversed composition range before xterm reads it.
  const finalize = ch._finalizeComposition;
  if (typeof finalize === "function") {
    ch._finalizeComposition = function (this: CompositionHelper, wait: boolean) {
      if (this._compositionPosition.end < this._compositionPosition.start) {
        this._compositionPosition.end = this._textarea.value.length;
      }
      return finalize.call(this, wait);
    };
  }

  // (1) Send only what changed instead of the whole textarea.
  ch._handleAnyTextareaChanges = function (this: CompositionHelper) {
    const before = this._textarea.value;
    this._driftPending = (this._driftPending ?? 0) + 1;
    setTimeout(() => {
      this._driftPending = (this._driftPending ?? 1) - 1;
      if (this._isComposing) return;
      const now = this._textarea.value;
      if (now === before) return;
      let i = 0;
      while (i < before.length && i < now.length && before[i] === now[i]) i++;
      this._dataAlreadySent = now.slice(i);
      this._coreService.triggerDataEvent(
        "\x7f".repeat(before.length - i) + now.slice(i),
        true
      );
    }, 0);
  };

  // (3) Flush the in-flight syllable before xterm's own blur clears it.
  // Capture phase so this runs before xterm's blur handler.
  ta.addEventListener(
    "blur",
    () => {
      if (!ch._isComposing && !ch._isSendingComposition) return;
      const s = ta.value.substring(
        ch._compositionPosition.start + (ch._dataAlreadySent?.length ?? 0)
      );
      ch._isSendingComposition = false;
      // compositionend may never come after blur — drop the preview too,
      // or the glyph shows twice ("지금금").
      ch._isComposing = false;
      ch._compositionView?.classList.remove("active");
      if (s) ch._coreService.triggerDataEvent(s, true);
    },
    true
  );

  // (4) Keep the hidden textarea short between keystrokes.
  let composing = false;
  ta.addEventListener("compositionstart", () => {
    composing = true;
  });
  ta.addEventListener("compositionend", () => {
    composing = false;
  });
  ta.addEventListener("blur", () => {
    composing = false;
  });
  ta.addEventListener("keyup", () => {
    // After xterm's own setTimeout(0) send; skip while anything is pending,
    // or fast typing drops a syllable ("마다 한글" → "마한글").
    setTimeout(() => {
      if (
        !composing &&
        !ch._isComposing &&
        !ch._isSendingComposition &&
        !ch._driftPending
      ) {
        ta.value = "";
      }
    }, 0);
  });
}
