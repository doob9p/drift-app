/**
 * Claude ↔ board web card control (MCP `web_*` tools).
 *
 * Claude Code (in a Claude card) calls the Drift MCP server, which posts to
 * the hook server → `handleTool` here. We drive the web card's guest
 * webContents directly: DOM snapshot via executeJavaScript, trusted input via
 * sendInputEvent / insertText, screenshots via capturePage.
 *
 * The renderer owns the board, so card lookup / opening / the AI cursor and
 * confirmation dialogs go through `ask` / `tell` (IPC to the main window).
 */
import { webContents as allWebContents, type WebContents } from "electron";
import { riskyLabel } from "./web-ai-risk";

export type WebAiCard = {
  cardId: string;
  title: string;
  url: string;
  webContentsId: number | null;
  aiAllowed: boolean;
  /** Site where the user turned off asking before destructive clicks. */
  aiNoAskOrigin?: string;
  sourceCardId?: string;
};

export type WebAiResult = {
  text?: string;
  image?: { data: string; mimeType: string };
  error?: string;
};

type Deps = {
  /** Request/response to the renderer (board). */
  ask: (type: string, payload: unknown, timeoutMs?: number) => Promise<unknown>;
  /** Fire-and-forget notification to the renderer. */
  tell: (type: string, payload: unknown) => void;
};

const SNAPSHOT_JS = `(() => {
  const vw = innerWidth, vh = innerHeight;
  const sel = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[contenteditable=""],[contenteditable=true]';
  document.querySelectorAll('[data-drift-ref]').forEach((e) => e.removeAttribute('data-drift-ref'));
  const out = [];
  let n = 0;
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) continue;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
    const ref = ++n;
    el.setAttribute('data-drift-ref', String(ref));
    const raw = el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || '';
    out.push({
      ref,
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute('type') || '',
      role: el.getAttribute('role') || '',
      label: String(raw).trim().replace(/\\s+/g, ' ').slice(0, 80),
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
      disabled: !!el.disabled,
    });
    if (n >= 150) break;
  }
  const text = (document.body ? document.body.innerText : '').replace(/\\n{3,}/g, '\\n\\n').slice(0, 4000);
  return { url: location.href, title: document.title, vw, vh, scrollY: Math.round(scrollY), docH: Math.round(document.documentElement.scrollHeight), elements: out, text };
})()`;

/** Fields that hold a password, including ones switched to "show password". */
const IS_PASSWORD_JS = `(e) => !!e && !!e.getAttribute && ((e.getAttribute('type') || '').toLowerCase() === 'password' || /password/i.test(e.getAttribute('autocomplete') || ''))`;

/** The element with focus, looking through shadow roots. */
const FOCUSED_JS = `(() => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; })()`;

const locateRefJs = (ref: number): string => `((ref) => {
  const el = document.querySelector('[data-drift-ref="' + ref + '"]');
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const raw = el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || '';
  const type = (el.getAttribute('type') || '').toLowerCase();
  return {
    x: r.left + r.width / 2,
    y: r.top + r.height / 2,
    label: String(raw).trim().replace(/\\s+/g, ' ').slice(0, 80),
    password: (${IS_PASSWORD_JS})(el),
    textEntry: el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|submit|reset|image|checkbox|radio|file)$/.test(type)),
  };
})(${ref})`;

/** Label of the control a click at (x, y) CSS px would activate. */
const hitLabelJs = (x: number, y: number): string => `((x, y) => {
  let doc = document, el = doc.elementFromPoint(x, y);
  while (el) {
    if (el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (inner && inner !== el) { el = inner; continue; }
    }
    if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
      const r = el.getBoundingClientRect();
      let child = null;
      try { child = el.contentDocument; } catch {}
      if (!child) return { frame: true, label: '' };
      x -= r.left; y -= r.top; doc = child; el = doc.elementFromPoint(x, y);
      continue;
    }
    break;
  }
  if (!el) return { frame: false, label: '' };
  const control = el.closest('a[href],button,input,summary,label,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],[role=switch],[role=checkbox],[role=radio],[onclick]');
  const textEntry = (e) => e.isContentEditable || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !/^(button|submit|reset|image|checkbox|radio|file)$/i.test(e.getAttribute('type') || ''));
  const target = control || el;
  if (textEntry(target)) return { frame: false, label: '' };
  const raw = String(target.getAttribute('aria-label') || target.innerText || target.value || target.getAttribute('title') || target.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ');
  // Without a control around it, long text is page content, not a button label.
  return { frame: false, label: control || raw.length <= 40 ? raw.slice(0, 80) : '' };
})(${JSON.stringify(x)}, ${JSON.stringify(y)})`;

/** Labels of every button in a frame (for clicks Drift can't hit-test). */
const FRAME_BUTTONS_JS = `Array.from(document.querySelectorAll('a[href],button,input[type=submit],input[type=button],[role=button]')).map((e) => String(e.getAttribute('aria-label') || e.innerText || e.value || '').trim().replace(/\\s+/g, ' ').slice(0, 80))`;

/** What Enter (or Space on a button) would activate: the focused control, or its form's submit button. */
const activationLabelsJs = (key: "Enter" | "Space"): string => `((key) => {
  const a = ${FOCUSED_JS};
  if (!a || a === document.body) return [];
  const label = (e) => String(e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('title') || e.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
  const button = a.matches('button,a[href],summary,[role=button],[role=link],[role=menuitem],input[type=submit],input[type=button],input[type=image]');
  if (button) return [label(a)];
  if (key !== 'Enter' || !a.form) return [];
  const submit = Array.from(a.form.elements).concat(Array.from(a.form.querySelectorAll('input[type=image]')))
    .find((e) => (e.tagName === 'BUTTON' && e.type === 'submit') || (e.tagName === 'INPUT' && /^(submit|image)$/i.test(e.type)));
  return submit ? [label(submit)] : [];
})(${JSON.stringify(key)})`;

const FOCUS_STATE_JS = `(() => { const a = ${FOCUSED_JS}; return { password: (${IS_PASSWORD_JS})(a), frame: !!a && (a.tagName === 'IFRAME' || a.tagName === 'FRAME') }; })()`;

/** Center of the focused element (CSS px), or null. */
const ACTIVE_CENTER_JS = `(() => { const a = document.activeElement; if (!a || a === document.body) return null; const r = a.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return null; return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; })()`;

const scrollJs = (dy: number, to: string): string => `((dy, to) => {
  const pick = () => {
    let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    while (el && el !== document.body && el !== document.documentElement) {
      const st = getComputedStyle(el);
      if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 4) return el;
      el = el.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  };
  const box = pick();
  if (to === 'top') box.scrollTop = 0;
  else if (to === 'bottom') box.scrollTop = box.scrollHeight;
  else box.scrollBy(0, dy);
  return { scrollTop: Math.round(box.scrollTop), scrollHeight: Math.round(box.scrollHeight), clientHeight: Math.round(box.clientHeight) };
})(${JSON.stringify(dy)}, ${JSON.stringify(to)})`;

/** sendInputEvent key names for common keys. */
const KEY_NAMES: Record<string, string> = {
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  escape: "Escape",
  esc: "Escape",
  backspace: "Backspace",
  delete: "Delete",
  space: "Space",
  arrowup: "Up",
  up: "Up",
  arrowdown: "Down",
  down: "Down",
  arrowleft: "Left",
  left: "Left",
  arrowright: "Right",
  right: "Right",
  pageup: "PageUp",
  pagedown: "PageDown",
  home: "Home",
  end: "End",
};

/** Longest a web_key press may stay down (games: holding to move). */
const MAX_HOLD_MS = 5000;

/** sendInputEvent name for a named key, or a single letter / digit. */
function keyName(key: unknown): string | undefined {
  if (typeof key !== "string") return undefined;
  if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase();
  const lower = key.toLowerCase();
  return Object.hasOwn(KEY_NAMES, lower) ? KEY_NAMES[lower] : undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function waitForLoad(wc: WebContents, timeoutMs: number): Promise<void> {
  if (!wc.isLoading()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wc.removeListener("did-stop-loading", done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    wc.once("did-stop-loading", done);
  });
}

export function createWebAi(deps: Deps) {
  /** Screenshot px → page DIP, per guest (screenshots may be downscaled). */
  const shotScale = new Map<number, number>();

  async function listCards(): Promise<WebAiCard[]> {
    const r = await deps.ask("list", {});
    return Array.isArray(r) ? (r as WebAiCard[]) : [];
  }

  function describe(c: WebAiCard): string {
    return `- ${c.cardId} "${c.title}" ${c.url} [${c.aiAllowed ? "AI control on" : "AI control off"}]`;
  }

  function pickCard(
    cards: WebAiCard[],
    claudeCardId: string,
    cardArg: unknown
  ): WebAiCard | { error: string } {
    if (!cards.length) {
      return { error: "No web cards on the Drift board. Use web_open to open one." };
    }
    if (typeof cardArg === "string" && cardArg.trim()) {
      const q = cardArg.trim().toLowerCase();
      const hit =
        cards.find((c) => c.cardId.toLowerCase() === q) ||
        cards.find((c) => c.title.toLowerCase().includes(q)) ||
        cards.find((c) => c.url.toLowerCase().includes(q));
      if (hit) return hit;
      return { error: `Web card not found: ${cardArg}\n${cards.map(describe).join("\n")}` };
    }
    const linked = cards.filter((c) => c.sourceCardId === claudeCardId);
    if (linked.length) return linked[linked.length - 1]!;
    const allowed = cards.filter((c) => c.aiAllowed);
    if (allowed.length === 1) return allowed[0]!;
    if (cards.length === 1) return cards[0]!;
    return {
      error: `Several web cards are open; pass "card" (id or title).\n${cards.map(describe).join("\n")}`,
    };
  }

  function guestOf(card: WebAiCard): WebContents | { error: string } {
    if (!card.aiAllowed) {
      return {
        error: `AI control is off for web card "${card.title}". Ask the user to turn on the AI toggle in that card's header, or open your own card with web_open.`,
      };
    }
    const wc =
      card.webContentsId != null ? allWebContents.fromId(card.webContentsId) : undefined;
    if (!wc || wc.isDestroyed()) {
      return { error: `Web card "${card.title}" is not ready yet. Try again in a moment.` };
    }
    return wc;
  }

  async function resolveTarget(
    claudeCardId: string,
    args: Record<string, unknown>
  ): Promise<{ card: WebAiCard; wc: WebContents } | { error: string }> {
    const card = pickCard(await listCards(), claudeCardId, args.card);
    if ("error" in card) return card;
    const wc = guestOf(card);
    if ("error" in wc) return wc;
    return { card, wc };
  }

  /** Animate the AI cursor, then send a real click at page DIP coords. */
  async function clickAt(card: WebAiCard, wc: WebContents, x: number, y: number) {
    const px = Math.round(x);
    const py = Math.round(y);
    deps.tell("active", { cardId: card.cardId });
    deps.tell("cursor", { cardId: card.cardId, x: px, y: py, click: true });
    await sleep(380);
    wc.sendInputEvent({ type: "mouseMove", x: px, y: py });
    wc.sendInputEvent({ type: "mouseDown", x: px, y: py, button: "left", clickCount: 1 });
    wc.sendInputEvent({ type: "mouseUp", x: px, y: py, button: "left", clickCount: 1 });
    await sleep(250);
    await waitForLoad(wc, 4000);
  }

  /** Letters and digits get no "char" event: key presses only, web_type enters text. */
  async function pressKey(wc: WebContents, key: string, holdMs = 0) {
    wc.sendInputEvent({ type: "keyDown", keyCode: key });
    if (key === "Enter") wc.sendInputEvent({ type: "char", keyCode: "\r" });
    if (key === "Space") wc.sendInputEvent({ type: "char", keyCode: " " });
    if (holdMs > 0) await sleep(holdMs);
    if (!wc.isDestroyed()) wc.sendInputEvent({ type: "keyUp", keyCode: key });
  }

  async function confirmRisky(label: string): Promise<boolean> {
    const r = (await deps.ask("confirm", { label }, 120_000)) as { ok?: boolean } | null;
    return r?.ok === true;
  }

  /** Runs js in every frame below the top one (cross-origin ones too). */
  async function inSubframes(wc: WebContents, js: string): Promise<unknown[]> {
    const top = wc.mainFrame;
    const results = await Promise.all(
      top.framesInSubtree
        .filter((f) => f !== top)
        .map((f) => f.executeJavaScript(js).catch(() => null))
    );
    return results.filter((r) => r != null);
  }

  async function passwordFocused(wc: WebContents): Promise<boolean> {
    type State = { password?: boolean; frame?: boolean };
    const top = (await wc.executeJavaScript(FOCUS_STATE_JS, true)) as State | null;
    if (top?.password) return true;
    if (!top?.frame) return false;
    return ((await inSubframes(wc, FOCUS_STATE_JS)) as State[]).some((s) => s.password);
  }

  /** Asks the user before the first risky label; returns an error when declined. */
  async function declined(
    card: WebAiCard,
    wc: WebContents,
    labels: string[],
    /** Labels from cross-origin frames: the site setting does not cover them. */
    frameLabels: string[] = []
  ): Promise<{ error: string } | null> {
    const pageUrl = card.aiNoAskOrigin ? wc.getURL() : "";
    const risky =
      riskyLabel(labels, pageUrl, card.aiNoAskOrigin) ?? riskyLabel(frameLabels, pageUrl, undefined);
    if (risky === undefined || (await confirmRisky(risky))) return null;
    return { error: `The user declined clicking "${risky}".` };
  }

  /** The same confirmation as web_click for Enter / Space on a button or form. */
  async function confirmKey(card: WebAiCard, wc: WebContents, key: string): Promise<{ error: string } | null> {
    if (key !== "Enter" && key !== "Space") return null;
    const js = activationLabelsJs(key);
    const top = (await wc.executeJavaScript(js, true)) as string[] | null;
    const focus = (await wc.executeJavaScript(FOCUS_STATE_JS, true)) as { frame?: boolean } | null;
    const inner = focus?.frame ? ((await inSubframes(wc, js)) as string[][]).flat() : [];
    return declined(card, wc, Array.isArray(top) ? top : [], inner);
  }

  /** Click by snapshot ref; returns the clicked label, or an error. */
  async function clickRef(
    card: WebAiCard,
    wc: WebContents,
    ref: number,
    opts: { forTyping?: boolean } = {}
  ): Promise<{ label: string } | { error: string }> {
    const loc = (await wc.executeJavaScript(locateRefJs(ref), true)) as {
      x: number;
      y: number;
      label: string;
      password: boolean;
      textEntry: boolean;
    } | null;
    if (!loc) {
      return { error: `Element [${ref}] not found. The page may have changed; call web_snapshot again.` };
    }
    if (opts.forTyping && loc.password) {
      return { error: "That is a password field. Ask the user to type passwords themselves." };
    }
    // Clicking into a text field is harmless; web_type on anything else is a click.
    if (!opts.forTyping || !loc.textEntry) {
      const no = await declined(card, wc, [loc.label]);
      if (no) return no;
    }
    await sleep(120); // let scrollIntoView settle
    const zoom = wc.getZoomFactor();
    await clickAt(card, wc, loc.x * zoom, loc.y * zoom);
    return { label: loc.label };
  }

  async function handleTool(
    claudeCardId: string,
    tool: string,
    rawArgs: unknown
  ): Promise<WebAiResult> {
    const args = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
    try {
      if (tool.startsWith("pdf_")) {
        const op = tool.slice(4);
        // Rendering image pages / diffing two versions can take a while.
        const r = (await deps.ask(
          "pdf",
          { op, claudeCardId, args },
          op === "compare" ? 300_000 : 30_000
        )) as { text?: string; image?: { data: string; mimeType: string }; error?: string } | null;
        if (!r) return { error: "The Drift board did not answer." };
        if (r.error) return { error: r.error };
        return { text: r.text || "", ...(r.image ? { image: r.image } : {}) };
      }

      if (tool === "web_list") {
        const cards = await listCards();
        if (!cards.length) return { text: "No web cards on the Drift board." };
        return { text: cards.map(describe).join("\n") };
      }

      if (tool === "web_open") {
        const url = typeof args.url === "string" ? args.url.trim() : "";
        if (!/^https?:\/\//i.test(url)) return { error: "url must start with http:// or https://" };
        let targetId: string | undefined;
        if (typeof args.card === "string" && args.card.trim()) {
          const card = pickCard(await listCards(), claudeCardId, args.card);
          if ("error" in card) return card;
          if (!card.aiAllowed) {
            return { error: `AI control is off for "${card.title}". Ask the user to turn on its AI toggle.` };
          }
          targetId = card.cardId;
        }
        const opened = (await deps.ask("open", {
          url,
          sourceCardId: claudeCardId,
          cardId: targetId,
        })) as { cardId?: string; needsPermission?: boolean; error?: string } | null;
        if (!opened?.cardId) return { error: opened?.error || "Could not open the web card." };
        if (opened.needsPermission) {
          return {
            error: `A web card for this URL already exists but AI control is off. Ask the user to turn on its AI toggle, or pass a different URL.`,
          };
        }
        // Wait for the webview to attach, then for the page to load.
        let card: WebAiCard | undefined;
        for (let i = 0; i < 40; i++) {
          card = (await listCards()).find((c) => c.cardId === opened.cardId);
          if (card?.webContentsId != null) break;
          await sleep(200);
        }
        if (!card || card.webContentsId == null) {
          return { text: `Opened web card ${opened.cardId}; the page is still attaching. Call web_snapshot shortly.` };
        }
        const wc = allWebContents.fromId(card.webContentsId);
        if (wc && !wc.isDestroyed()) {
          await sleep(300);
          await waitForLoad(wc, 15_000);
        }
        deps.tell("active", { cardId: card.cardId });
        return {
          text: `Opened web card ${card.cardId} (${wc?.getTitle() || url}). Call web_snapshot to see the page.`,
        };
      }

      const target = await resolveTarget(claudeCardId, args);
      if ("error" in target) return target;
      const { card, wc } = target;

      if (tool === "web_snapshot") {
        deps.tell("active", { cardId: card.cardId });
        deps.tell("scan", { cardId: card.cardId });
        const snap = (await wc.executeJavaScript(SNAPSHOT_JS, true)) as {
          url: string;
          title: string;
          vw: number;
          vh: number;
          scrollY: number;
          docH: number;
          elements: Array<{
            ref: number;
            tag: string;
            type: string;
            role: string;
            label: string;
            x: number;
            y: number;
            disabled: boolean;
          }>;
          text: string;
        };
        const lines = snap.elements.map((e) => {
          const kind = e.role || (e.type ? `${e.tag}[${e.type}]` : e.tag);
          return `[${e.ref}] ${kind} "${e.label}"${e.disabled ? " (disabled)" : ""}`;
        });
        return {
          text: [
            `Card ${card.cardId}: ${snap.title}`,
            `URL: ${snap.url}`,
            `Viewport ${snap.vw}x${snap.vh}, scrolled ${snap.scrollY}/${snap.docH}`,
            "",
            "Interactive elements in view (use ref with web_click / web_type):",
            lines.length ? lines.join("\n") : "(none in view — try web_scroll)",
            "",
            "Visible text (truncated):",
            snap.text,
          ].join("\n"),
        };
      }

      if (tool === "web_screenshot") {
        deps.tell("active", { cardId: card.cardId });
        deps.tell("scan", { cardId: card.cardId });
        const dip = (await wc.executeJavaScript(
          "({ w: innerWidth, h: innerHeight })",
          true
        )) as { w: number; h: number };
        const zoom = wc.getZoomFactor();
        const dipW = Math.max(1, Math.round(dip.w * zoom));
        const targetW = Math.min(dipW, 1280);
        const img = await wc.capturePage();
        const scaled = img.resize({ width: targetW });
        shotScale.set(wc.id, dipW / targetW);
        const size = scaled.getSize();
        return {
          text: `Screenshot of card ${card.cardId} (${size.width}x${size.height}). For web_click x/y, use pixel coordinates in this image.`,
          image: { data: scaled.toJPEG(72).toString("base64"), mimeType: "image/jpeg" },
        };
      }

      if (tool === "web_click") {
        if (typeof args.ref === "number" || typeof args.ref === "string") {
          const ref = Number(args.ref);
          if (!Number.isFinite(ref)) return { error: "ref must be a number from web_snapshot" };
          const r = await clickRef(card, wc, ref);
          if ("error" in r) return r;
          return { text: `Clicked [${ref}] "${r.label}". Call web_snapshot to see the result.` };
        }
        if (typeof args.x === "number" && typeof args.y === "number") {
          const scale = shotScale.get(wc.id) ?? 1;
          const zoom = wc.getZoomFactor();
          const hit = (await wc.executeJavaScript(
            hitLabelJs((args.x * scale) / zoom, (args.y * scale) / zoom),
            true
          )) as { frame?: boolean; label?: string } | null;
          const no = hit?.frame
            ? await declined(card, wc, [], ((await inSubframes(wc, FRAME_BUTTONS_JS)) as string[][]).flat())
            : await declined(card, wc, [hit?.label ?? ""]);
          if (no) return no;
          await clickAt(card, wc, args.x * scale, args.y * scale);
          return { text: `Clicked at (${args.x}, ${args.y}). Call web_snapshot or web_screenshot to see the result.` };
        }
        return { error: "Pass ref (from web_snapshot) or x and y (from web_screenshot)." };
      }

      if (tool === "web_type") {
        const textArg = typeof args.text === "string" ? args.text : "";
        if (!textArg) return { error: "text is required" };
        if (args.ref !== undefined) {
          const r = await clickRef(card, wc, Number(args.ref), { forTyping: true });
          if ("error" in r) return r;
        }
        if (await passwordFocused(wc)) {
          return { error: "The focused field is a password field. Ask the user to type passwords themselves." };
        }
        deps.tell("active", { cardId: card.cardId });
        if (args.ref !== undefined) {
          // Cursor is already on the field (clickRef); just show the badge.
          deps.tell("cursor", { cardId: card.cardId, badge: { kind: "typing" } });
        } else {
          const at = (await wc.executeJavaScript(ACTIVE_CENTER_JS, true)) as { x: number; y: number } | null;
          const zoom = wc.getZoomFactor();
          deps.tell("cursor", {
            cardId: card.cardId,
            ...(at ? { x: Math.round(at.x * zoom), y: Math.round(at.y * zoom) } : {}),
            badge: { kind: "typing" },
          });
          if (at) await sleep(300);
        }
        if (args.clear === true) {
          const selectAll = process.platform === "darwin" ? "meta" : "control";
          wc.sendInputEvent({ type: "keyDown", keyCode: "A", modifiers: [selectAll] });
          wc.sendInputEvent({ type: "keyUp", keyCode: "A", modifiers: [selectAll] });
          await pressKey(wc, "Backspace");
        }
        await wc.insertText(textArg);
        if (args.submit === true) {
          await sleep(80);
          const no = await confirmKey(card, wc, "Enter");
          if (no) return { error: `Typed ${textArg.length} characters but did not press Enter. ${no.error}` };
          deps.tell("cursor", { cardId: card.cardId, badge: { kind: "key", key: "Enter" } });
          await pressKey(wc, "Enter");
          await sleep(250);
          await waitForLoad(wc, 6000);
        }
        return { text: `Typed ${textArg.length} characters${args.submit === true ? " and pressed Enter" : ""}.` };
      }

      if (tool === "web_key") {
        const name = keyName(args.key);
        if (!name) return { error: `Unsupported key. Use a letter, a digit, or one of: ${Object.keys(KEY_NAMES).join(", ")}` };
        const holdMs = args.holdMs === undefined ? 0 : Number(args.holdMs);
        if (!(holdMs >= 0 && holdMs <= MAX_HOLD_MS)) return { error: `holdMs must be between 0 and ${MAX_HOLD_MS}.` };
        if ((name.length === 1 || name === "Space") && (await passwordFocused(wc))) {
          return { error: "The focused field is a password field. Ask the user to type passwords themselves." };
        }
        deps.tell("active", { cardId: card.cardId });
        deps.tell("cursor", { cardId: card.cardId, badge: { kind: "key", key: name } });
        await sleep(200);
        const no = await confirmKey(card, wc, name);
        if (no) return no;
        await pressKey(wc, name, holdMs);
        await sleep(150);
        await waitForLoad(wc, 4000);
        return { text: holdMs > 0 ? `Held ${name} for ${holdMs} ms.` : `Pressed ${name}.` };
      }

      if (tool === "web_scroll") {
        const to = args.to === "top" || args.to === "bottom" ? args.to : "";
        const dy = typeof args.dy === "number" ? args.dy : 600;
        deps.tell("active", { cardId: card.cardId });
        const view = (await wc.executeJavaScript("({ w: innerWidth, h: innerHeight })", true)) as { w: number; h: number };
        const zoomS = wc.getZoomFactor();
        const up = to === "top" || (!to && dy < 0);
        deps.tell("cursor", {
          cardId: card.cardId,
          x: Math.round((view.w / 2) * zoomS),
          y: Math.round((view.h / 2) * zoomS),
          badge: { kind: "scroll", dir: up ? "up" : "down" },
        });
        await sleep(350);
        const r = (await wc.executeJavaScript(scrollJs(dy, to), true)) as {
          scrollTop: number;
          scrollHeight: number;
          clientHeight: number;
        };
        await sleep(200);
        return { text: `Scrolled to ${r.scrollTop}/${Math.max(0, r.scrollHeight - r.clientHeight)}. Call web_snapshot to see what is in view.` };
      }

      return { error: `Unknown web tool: ${tool}` };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  return { handleTool };
}
