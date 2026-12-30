/**
 * `screen_*` MCP tools: let Claude see and drive other macOS apps (e.g. iPhone
 * Mirroring) the way computer use does. Capture and input go through
 * `screencapture` and a JXA (osascript) CGEvent bridge, so nothing extra to install.
 * Needs Screen Recording + Accessibility for Drift (macOS asks on first use).
 *
 * Safety: every app must be allowed by the user first (dialog, remembered for
 * this Drift run), a block list refuses terminals/keychain/settings/Drift itself,
 * and password-like typing is never auto-approved.
 */
import { isSystemShortcut } from "./system-keys";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { nativeImage } from "electron";
import {
  createAppControlPolicy,
  type AppControlPolicy,
} from "./app-control-policy";
import { isBlockedApp } from "./app-blocklist";

type ToolResult = { text?: string; image?: { data: string; mimeType: string }; error?: string };
type WinInfo = { id: number; x: number; y: number; w: number; h: number; owner: string; pid: number; bundle: string };

const JXA_WINDOW = `
ObjC.import('CoreGraphics');
ObjC.import('AppKit');
function run(argv) {
  const want = argv[0].toLowerCase();
  const alias = /iphone\\s*mirroring|iphone\\s*미러링|^미러링$/.test(want) ? ['iphone mirroring', 'iphone 미러링'] : [want];
  const exact = (w) => alias.includes(String(w.kCGWindowOwnerName).toLowerCase()) ? 1 : 0;
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0)));
  const ws = list.filter(w => w.kCGWindowLayer === 0 && alias.some(n => String(w.kCGWindowOwnerName).toLowerCase().includes(n)) && w.kCGWindowBounds.Width > 100 && w.kCGWindowBounds.Height > 100)
    .sort((a, b) => exact(b) - exact(a) || b.kCGWindowBounds.Width * b.kCGWindowBounds.Height - a.kCGWindowBounds.Width * a.kCGWindowBounds.Height);
  const w = ws[0];
  const running = w && $.NSRunningApplication.runningApplicationWithProcessIdentifier(w.kCGWindowOwnerPID);
  const bundle = running && !running.isNil() ? ObjC.unwrap(running.bundleIdentifier) || '' : '';
  return JSON.stringify(w ? { id: w.kCGWindowNumber, x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, w: w.kCGWindowBounds.Width, h: w.kCGWindowBounds.Height, owner: w.kCGWindowOwnerName, pid: w.kCGWindowOwnerPID, bundle: bundle } : null);
}`;

const JXA_INPUT = `
ObjC.import('ApplicationServices');
ObjC.import('AppKit');
const KEYS = { return: 36, enter: 36, tab: 48, space: 49, delete: 51, backspace: 51, escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126, home: 115, end: 119 };
const sleep = (s) => delay(s);
function mouse(t, x, y, b) { const e = $.CGEventCreateMouseEvent(null, t, { x: x, y: y }, b || 0); $.CGEventPost($.kCGHIDEventTap, e); }
function run(argv) {
  const a = JSON.parse(argv[0]);
  // Events go to whatever is in front: refuse unless that is the allowed app.
  if ($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier !== a.pid) return 'not frontmost';
  if (a.op === 'click') {
    mouse(5, a.x, a.y); sleep(0.08);
    const n = a.count || 1;
    for (let i = 1; i <= n; i++) {
      const dn = $.CGEventCreateMouseEvent(null, 1, { x: a.x, y: a.y }, 0); $.CGEventSetIntegerValueField(dn, 1, i); $.CGEventPost($.kCGHIDEventTap, dn);
      const up = $.CGEventCreateMouseEvent(null, 2, { x: a.x, y: a.y }, 0); $.CGEventSetIntegerValueField(up, 1, i); $.CGEventPost($.kCGHIDEventTap, up);
      sleep(0.05);
    }
  } else if (a.op === 'drag') {
    mouse(5, a.x, a.y); sleep(0.05); mouse(1, a.x, a.y); sleep(0.08);
    const steps = 14;
    for (let i = 1; i <= steps; i++) { mouse(6, a.x + (a.x2 - a.x) * i / steps, a.y + (a.y2 - a.y) * i / steps); sleep(0.015); }
    mouse(2, a.x2, a.y2);
  } else if (a.op === 'scroll') {
    mouse(5, a.x, a.y); sleep(0.05);
    const e = $.CGEventCreateScrollWheelEvent(null, 0, 2, a.dy, a.dx); $.CGEventPost($.kCGHIDEventTap, e);
  } else if (a.op === 'type') {
    for (const ch of Array.from(a.text)) {
      for (const down of [true, false]) {
        const e = $.CGEventCreateKeyboardEvent(null, 0, down);
        $.CGEventKeyboardSetUnicodeString(e, ch.length, ch);
        $.CGEventPost($.kCGHIDEventTap, e);
      }
      sleep(0.02);
    }
  } else if (a.op === 'key') {
    const code = KEYS[String(a.key).toLowerCase()];
    if (code === undefined) return 'unknown key';
    let flags = 0;
    for (const m of (a.mods || [])) flags |= ({ cmd: 0x100000, command: 0x100000, shift: 0x20000, option: 0x80000, alt: 0x80000, ctrl: 0x40000, control: 0x40000 })[m] || 0;
    for (const down of [true, false]) { const e = $.CGEventCreateKeyboardEvent(null, code, down); if (flags) $.CGEventSetFlags(e, flags); $.CGEventPost($.kCGHIDEventTap, e); }
  }
  return 'ok';
}`;

function osa(script: string, arg: string, timeout = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("osascript", ["-l", "JavaScript", "-e", script, arg], { timeout }, (err, stdout, stderr) =>
      err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout.trim())
    );
  });
}

function sh(cmd: string, args: string[], timeout = 15000): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout }, (err, _o, stderr) =>
      err ? reject(new Error((stderr || err.message).trim())) : resolve()
    );
  });
}

export function createScreenAi(
  policy: AppControlPolicy = createAppControlPolicy()
) {
  const lastShot = new Map<string, { win: WinInfo; scale: number }>();

  async function findWindow(app: string): Promise<WinInfo | null> {
    const out = await osa(JXA_WINDOW, app);
    return JSON.parse(out) as WinInfo | null;
  }

  async function ensureAllowed(app: string, owner: string): Promise<string | null> {
    return policy.ensureAllowed(app, owner);
  }

  async function handleTool(_fromCardId: string, tool: string, rawArgs: unknown): Promise<ToolResult> {
    if (process.platform !== "darwin") return { error: "screen_* tools are macOS only." };
    const args = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
    const appName = typeof args.app === "string" ? args.app.trim() : "";
    try {
      if (tool === "screen_apps") {
        const out = await osa(
          `function run(){return Application('System Events').processes.whose({backgroundOnly:false}).name().join('\\n')}`,
          ""
        );
        return { text: `Running apps:\n${out}` };
      }
      if (!appName) return { error: "app is required (e.g. \"iPhone Mirroring\"). See screen_apps." };
      const win = await findWindow(appName);
      if (!win) return { error: `No visible window for "${appName}". Open the app first.` };
      if (isBlockedApp(win.bundle)) {
        return { error: `"${win.owner}" is blocked for screen control (terminals, keychain, settings, Drift itself).` };
      }
      const denied = await ensureAllowed(appName, win.owner);
      if (denied) return { error: denied };

      const front = () =>
        osa(`function run(a){Application(a[0]).activate(); delay(0.3)}`, win.bundle || win.owner).catch(() => undefined);

      if (tool === "screen_screenshot") {
        await front();
        const fresh = (await findWindow(appName)) ?? win;
        if (fresh.owner !== win.owner) {
          return { error: `The "${appName}" window changed to "${fresh.owner}". Call screen_screenshot again.` };
        }
        const dir = mkdtempSync(path.join(tmpdir(), "drift-screen-"));
        const file = path.join(dir, "shot.png");
        try {
          await sh("screencapture", ["-x", "-o", "-l", String(fresh.id), file]);
          const img = nativeImage.createFromPath(file);
          const size = img.getSize();
          if (!size.width) {
            return { error: "Capture was empty. The app may block screen capture, or Drift lacks Screen Recording permission (System Settings → Privacy & Security)." };
          }
          const targetW = Math.min(size.width, 1280);
          const scaled = img.resize({ width: targetW });
          lastShot.set(win.owner.toLowerCase(), { win: fresh, scale: fresh.w / targetW });
          const s = scaled.getSize();
          return {
            text: `Screenshot of "${win.owner}" window (${s.width}x${s.height}). For screen_click/drag/scroll x/y use pixel coordinates in this image.`,
            image: { data: scaled.toJPEG(75).toString("base64"), mimeType: "image/jpeg" },
          };
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }

      const shot = lastShot.get(win.owner.toLowerCase());
      const toScreen = (x: number, y: number) => {
        if (!shot) throw new Error("Call screen_screenshot first; x/y refer to that image.");
        return { x: win.x + x * shot.scale, y: win.y + y * shot.scale };
      };
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
      /** Sends input only if the allowed app is in front. Null on success. */
      const input = async (event: Record<string, unknown>, timeout?: number): Promise<ToolResult | string> => {
        await front();
        const r = await osa(JXA_INPUT, JSON.stringify({ ...event, pid: win.pid }), timeout);
        return r === "not frontmost"
          ? { error: `Could not bring "${win.owner}" to the front, so nothing was sent. Ask the user to switch to it.` }
          : r;
      };
      const inside = (p: { x: number; y: number }) =>
        p.x >= win.x && p.y >= win.y && p.x < win.x + win.w && p.y < win.y + win.h;
      const outside: ToolResult = {
        error: `x/y are outside the "${win.owner}" window. Use pixel coordinates of the latest screen_screenshot.`,
      };

      if (tool === "screen_click" || tool === "screen_double_click") {
        const x = num(args.x), y = num(args.y);
        if (Number.isNaN(x) || Number.isNaN(y)) return { error: "x and y are required." };
        const p = toScreen(x, y);
        if (!inside(p)) return outside;
        const r = await input({ op: "click", ...p, count: tool === "screen_double_click" ? 2 : 1 });
        if (typeof r !== "string") return r;
        return { text: `Clicked (${x}, ${y}). Call screen_screenshot to see the result.` };
      }
      if (tool === "screen_drag") {
        const x = num(args.x), y = num(args.y), x2 = num(args.x2), y2 = num(args.y2);
        if ([x, y, x2, y2].some(Number.isNaN)) return { error: "x, y, x2, y2 are required." };
        const a = toScreen(x, y), b = toScreen(x2, y2);
        if (!inside(a) || !inside(b)) return outside;
        const r = await input({ op: "drag", x: a.x, y: a.y, x2: b.x, y2: b.y });
        if (typeof r !== "string") return r;
        return { text: "Dragged. Call screen_screenshot to see the result." };
      }
      if (tool === "screen_scroll") {
        const x = num(args.x), y = num(args.y);
        const p = Number.isNaN(x) || Number.isNaN(y) ? { x: win.x + win.w / 2, y: win.y + win.h / 2 } : toScreen(x, y);
        const dy = Number.isNaN(num(args.dy)) ? 0 : Math.round(num(args.dy));
        const dx = Number.isNaN(num(args.dx)) ? 0 : Math.round(num(args.dx));
        if (!inside(p)) return outside;
        const r = await input({ op: "scroll", ...p, dy, dx });
        if (typeof r !== "string") return r;
        return { text: "Scrolled. Call screen_screenshot to see the result." };
      }
      if (tool === "screen_type") {
        const text = typeof args.text === "string" ? args.text : "";
        if (!text) return { error: "text is required." };
        if (/password|passcode|암호|비밀번호/i.test(text)) {
          return { error: "Refusing to type what looks like a password. Ask the user to type it themselves." };
        }
        const r = await input({ op: "type", text }, 30000);
        if (typeof r !== "string") return r;
        return { text: "Typed. Call screen_screenshot to see the result." };
      }
      if (tool === "screen_key") {
        const key = typeof args.key === "string" ? args.key : "";
        if (!key) return { error: "key is required (return, tab, escape, up, down, left, right, space, delete, home, end)." };
        const mods = Array.isArray(args.modifiers) ? args.modifiers.filter((m) => typeof m === "string") : [];
        if (isSystemShortcut(key, mods)) {
          return { error: "System shortcuts (Spotlight, app switcher, force quit, ...) are not allowed." };
        }
        const r = await input({ op: "key", key: key.toLowerCase(), mods: mods.map((m) => m.toLowerCase()) });
        if (typeof r !== "string") return r;
        return r === "ok" ? { text: `Pressed ${key}.` } : { error: `Unknown key "${key}".` };
      }
      return { error: `Unknown tool: ${tool}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { error: `${msg}\n(Drift needs Screen Recording and Accessibility permission in System Settings → Privacy & Security.)` };
    }
  }

  return { handleTool };
}
