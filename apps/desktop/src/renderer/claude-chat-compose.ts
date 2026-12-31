/** The chat view's message box: commands, files, pasted images, history, draft. */
import { splitRefs } from "../shared/claude-chat-refs-core.js";
import { loadImages, loadRefs, saveImages, saveRefs, thumbnail } from "./claude-chat-images.js";
import { refChip } from "./claude-chat-ref-chip.js";
import { t } from "./i18n.js";

const DRAFT_KEY = "drift.claudeDraft.";
const MAX_SUGGESTIONS = 8;

export type ComposeDeps = {
  commands: (cardId: string) => Promise<{ name: string; description: string }[]>;
  files: (cardId: string, query: string) => Promise<string[]>;
  /** Saves a pasted picture and returns the path to type. */
  saveImage: (png: string) => Promise<string | null>;
  /** Data URL of a picture on disk, for its thumbnail. */
  preview: (path: string) => Promise<string | null>;
  history: (cardId: string) => string[];
  /** `now`: ⌘⏎, cancel the running turn and send. */
  submit: (now?: boolean) => void;
  /** The text or the attachments may have changed. */
  changed: () => void;
  interrupt: () => void;
  find: () => void;
  /** ⌥↑ / ⌥↓ */
  jump: (step: -1 | 1) => void;
};

export function saveDraft(cardId: string, text: string): void {
  if (text) localStorage.setItem(DRAFT_KEY + cardId, text);
  else localStorage.removeItem(DRAFT_KEY + cardId);
}

export function loadDraft(cardId: string): string {
  return localStorage.getItem(DRAFT_KEY + cardId) ?? "";
}

function toPng(file: File): Promise<string> {
  return createImageBitmap(file).then((bitmap) => {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return canvas.toDataURL("image/png");
  });
}

export function wireCompose(
  cardId: string,
  input: HTMLTextAreaElement,
  menu: HTMLElement,
  strip: HTMLElement,
  deps: ComposeDeps
): {
  attach: (tokens: string[]) => void;
  attachRefs: (raws: string[]) => void;
  take: () => { images: string[]; refs: string[] };
  /** Same as Enter. */
  send: () => void;
} {
  type Choice = { value: string; label: string; detail: string };
  let choices: Choice[] = [];
  let picked = 0;
  /** Span of the typed token a choice replaces. */
  let range: [number, number] = [0, 0];
  let asked = 0;
  let recall = -1;

  const close = () => {
    choices = [];
    menu.replaceChildren();
    menu.classList.add("is-hidden");
  };

  let images = loadImages(cardId);
  let refs = loadRefs(cardId);

  function removable(chip: HTMLElement, remove: () => void): HTMLElement {
    const item = document.createElement("span");
    item.className = "claude-chat-attachment";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "×";
    button.setAttribute("aria-label", t("chat.view.removeAttachment"));
    button.addEventListener("click", () => {
      remove();
      paintAttached();
      input.focus();
    });
    item.append(chip, button);
    return item;
  }

  function paintAttached(): void {
    saveImages(cardId, images);
    saveRefs(cardId, refs);
    strip.classList.toggle("is-hidden", !images.length && !refs.length);
    strip.replaceChildren(
      ...refs.flatMap((raw, i) =>
        splitRefs(raw).refs.map((ref) => removable(refChip(ref), () => refs.splice(i, 1)))
      ),
      ...images.map((token, i) => removable(thumbnail(token, deps.preview), () => images.splice(i, 1)))
    );
    deps.changed();
  }

  const attach = (tokens: string[]) => {
    images = [...images, ...tokens];
    paintAttached();
  };
  const attachRefs = (raws: string[]) => {
    refs = [...refs, ...raws];
    paintAttached();
  };
  paintAttached();

  function paint(): void {
    menu.classList.toggle("is-hidden", !choices.length);
    menu.replaceChildren(
      ...choices.map((c, i) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "claude-chat-choice";
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(i === picked));
        const label = document.createElement("span");
        label.textContent = c.label;
        const detail = document.createElement("span");
        detail.textContent = c.detail;
        row.append(label, detail);
        // pointerdown: a click would take focus from the box first.
        row.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          apply(i);
        });
        return row;
      })
    );
    const row = menu.children[picked] as HTMLElement | undefined;
    if (row) {
      menu.scrollTop = Math.min(row.offsetTop, Math.max(menu.scrollTop, row.offsetTop + row.offsetHeight - menu.clientHeight));
    }
  }

  function apply(i: number): void {
    const c = choices[i];
    if (!c) return;
    input.setRangeText(`${c.value} `, range[0], range[1], "end");
    close();
    saveDraft(cardId, input.value);
    deps.changed();
    input.focus();
  }

  async function suggest(): Promise<void> {
    const ask = ++asked;
    const before = input.value.slice(0, input.selectionStart);
    const command = /^\/([\w:-]*)$/.exec(before);
    const file = /(?:^|\s)@([^\s@]+)$/.exec(before);
    let next: Choice[] = [];
    if (command) {
      const q = command[1]!.toLowerCase();
      const all = await deps.commands(cardId);
      next = all
        .filter((c) => c.name.toLowerCase().includes(q))
        .sort((a, b) => Number(!a.name.startsWith(q)) - Number(!b.name.startsWith(q)))
        .slice(0, MAX_SUGGESTIONS)
        .map((c) => ({ value: `/${c.name}`, label: `/${c.name}`, detail: c.description }));
      range = [0, before.length];
    } else if (file) {
      const found = await deps.files(cardId, file[1]!);
      next = found.slice(0, MAX_SUGGESTIONS).map((p) => ({
        value: `@${p}`,
        label: p.split("/").pop()!,
        detail: p,
      }));
      range = [before.length - file[1]!.length - 1, before.length];
    }
    if (ask !== asked) return;
    choices = next;
    picked = 0;
    paint();
  }

  const send = (now = false) => {
    close();
    recall = -1;
    deps.submit(now);
  };

  input.addEventListener("input", () => {
    recall = -1;
    saveDraft(cardId, input.value);
    deps.changed();
    void suggest();
  });
  input.addEventListener("blur", close);
  input.addEventListener("paste", (e) => {
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
    if (!file) return;
    e.preventDefault();
    void toPng(file)
      .then((png) => deps.saveImage(png))
      .then((path) => {
        if (path) attach([path]);
      });
  });
  input.addEventListener("keydown", (e) => {
    // App shortcuts (⌘⇧F, ⌘K…) still work from the box; typed keys stay here.
    if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
    else if (!e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      e.stopPropagation();
      deps.find();
      return;
    }
    // isComposing: the Enter that finishes a Hangul syllable must not send.
    if (e.isComposing) return;
    if (choices.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        picked = (picked + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length;
        paint();
        return;
      }
      // A command typed in full is sent, not completed.
      const typed = input.value.trim() === choices[picked]!.value;
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !typed)) {
        e.preventDefault();
        apply(picked);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
    }
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      deps.jump(e.key === "ArrowUp" ? -1 : 1);
    } else if (e.key === "ArrowUp" && (recall >= 0 || !input.value)) {
      const past = deps.history(cardId);
      if (!past.length) return;
      e.preventDefault();
      recall = Math.min(recall + 1, past.length - 1);
      input.value = past[past.length - 1 - recall]!;
      deps.changed();
    } else if (e.key === "ArrowDown" && recall >= 0) {
      e.preventDefault();
      const past = deps.history(cardId);
      recall--;
      input.value = recall < 0 ? "" : past[past.length - 1 - recall]!;
      deps.changed();
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      send(e.metaKey || e.ctrlKey);
    } else if (e.key === "Escape") deps.interrupt();
  });
  input.setAttribute("aria-label", t("chat.view.placeholder"));
  return {
    attach,
    attachRefs,
    send: () => send(),
    take: () => {
      const taken = { images, refs };
      images = [];
      refs = [];
      paintAttached();
      return taken;
    },
  };
}
