// 지시서·묶음 기록·처리 기록·질문을 폴더 하나(DATA_DIR)에 둔다. DB 는 쓰지 않는다.
//   inbox/<채널>/<이름>.md   지시서
//   bundles/<해시>.json      누가 무엇을 함께 보냈는지
//   handled.json, qa.json    처리 기록, 질문·답
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export const CHANNELS = ["aos", "ios", "web", "back"] as const;
export type Channel = (typeof CHANNELS)[number];
export const isChannel = (c: unknown): c is Channel => CHANNELS.includes(c as Channel);

const DAY = 24 * 3600 * 1000;
export const KEEP_MS = 3 * DAY;
/** 답이 없는 질문을 새로 켜진 PC 에 넘겨주는 시간 */
export const ASK_MS = DAY;
const MAX_TEXT = 1024 * 1024;

export type Item = { channel: Channel; name: string };
export type Bundle = { bundle: string; from: string; updatedAt: number; single?: boolean; toWho?: boolean; items: Item[] };
export type Handled = Item & { by: string; how: string; at: number };
export type Question = {
  id: string; to: Channel; question: string; from: string; at: number;
  answer: string | null; by: string | null; answeredAt: number | null;
  /** 물은 PC (user@host). 답이 왔을 때 꺼져 있었으면 다시 켜질 때 전한다 */
  asker: string; told: boolean;
};
export type Listed = { name: string; type: "file"; mtime: string; size: number };

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

/** 폴더를 벗어나거나 숨김 파일이 될 이름은 받지 않는다 */
export function safeName(raw: unknown): string | null {
  const name = String(raw ?? "").normalize("NFC");
  if (!/\.md$/i.test(name) || name.startsWith(".") || Buffer.byteLength(name) > 200) return null;
  // eslint-disable-next-line no-control-regex
  return /[\\/\u0000-\u001f\u007f]/.test(name) ? null : name;
}

/** 쓰는 도중 꺼져도 예전 내용이 남게 */
function writeAtomic(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function readJSON<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch { return fallback; }
}

export type Store = ReturnType<typeof openStore>;

export function openStore(dir: string, now: () => number = Date.now) {
  const inbox = path.join(dir, "inbox");
  const bundles = path.join(dir, "bundles");
  for (const d of [...CHANNELS.map((c) => path.join(inbox, c)), bundles]) fs.mkdirSync(d, { recursive: true });
  const handledFile = path.join(dir, "handled.json");
  const qaFile = path.join(dir, "qa.json");
  let handled = readJSON<Handled[]>(handledFile, []);
  let qa = readJSON<Question[]>(qaFile, []);

  const list = (folder: string): Listed[] =>
    fs.readdirSync(folder, { withFileTypes: true })
      .filter((f) => f.isFile() && !f.name.endsWith(".tmp"))
      .flatMap((f) => {
        try {
          const s = fs.statSync(path.join(folder, f.name));
          return [{ name: f.name, type: "file" as const, mtime: s.mtime.toISOString(), size: s.size }];
        } catch { return []; } // 그사이 지워짐
      });
  const readFile = (file: string): string | null => {
    try { return fs.readFileSync(file, "utf8"); } catch { return null; }
  };

  function checkItem(x: any): { item: Item; text: string } | { error: string } {
    if (!isChannel(x?.channel)) return { error: `없는 채널입니다: ${String(x?.channel).slice(0, 40)}` };
    const name = safeName(x?.name);
    if (!name) return { error: "파일 이름이 올바르지 않습니다" };
    if (typeof x?.text !== "string" || !x.text.trim()) return { error: `빈 지시서는 보낼 수 없습니다: ${name}` };
    if (Buffer.byteLength(x.text) > MAX_TEXT) return { error: `1MB 보다 큰 지시서는 보낼 수 없습니다: ${name}` };
    return { item: { channel: x.channel, name }, text: x.text };
  }

  return {
    checkItem,
    listChannel: (c: Channel) => list(path.join(inbox, c)),
    readBrief: (c: Channel, name: string) => (safeName(name) ? readFile(path.join(inbox, c, name)) : null),
    listBundles: () => list(bundles),
    readBundle: (name: string) => (/^[0-9a-f]{32}\.json$/.test(name) ? readFile(path.join(bundles, name)) : null),

    /** 기록을 먼저 남긴다: 골라 보낸 지시서가 기록 없이 잠깐이라도 채널 전체에 보이지 않게 */
    saveSingle(item: Item, text: string, from: string, toWho: boolean) {
      const rec: Bundle = { bundle: item.name, from, updatedAt: now(), single: true, ...(toWho ? { toWho: true } : {}), items: [item] };
      writeAtomic(path.join(bundles, `${hash(`f:${item.channel}/${item.name}`)}.json`), JSON.stringify(rec));
      writeAtomic(path.join(inbox, item.channel, item.name), text);
    },
    /** 같은 이름의 묶음을 하루 안에 다시 보내면 덧붙인다 */
    saveBundle(bundle: string, items: Array<{ item: Item; text: string }>, from: string): { appended: boolean; total: number } {
      const file = path.join(bundles, `${hash(`b:${bundle}`)}.json`);
      const old = readJSON<Bundle | null>(file, null);
      const appended = !!old && now() - old.updatedAt < DAY;
      const all = new Map<string, Item>();
      for (const i of [...(appended ? old.items : []), ...items.map((x) => x.item)]) all.set(`${i.channel}/${i.name}`, i);
      const rec: Bundle = { bundle, from, updatedAt: now(), items: [...all.values()] };
      writeAtomic(file, JSON.stringify(rec));
      for (const { item, text } of items) writeAtomic(path.join(inbox, item.channel, item.name), text);
      return { appended, total: all.size };
    },

    handled: () => handled,
    addHandled(h: Handled): boolean {
      if (!safeName(h.name) || !fs.existsSync(path.join(inbox, h.channel, h.name))) return false;
      handled = [...handled.filter((x) => !(x.channel === h.channel && x.name === h.name)), h];
      writeAtomic(handledFile, JSON.stringify(handled));
      return true;
    },

    questions: () => qa,
    saveQuestion(q: Question) {
      qa = [q, ...qa.filter((x) => x.id !== q.id)].slice(0, 500);
      writeAtomic(qaFile, JSON.stringify(qa));
    },

    /** 3일 지난 것을 지운다 */
    sweep() {
      const old = (f: Listed) => now() - Date.parse(f.mtime) > KEEP_MS;
      for (const c of CHANNELS) for (const f of list(path.join(inbox, c))) if (old(f)) fs.rmSync(path.join(inbox, c, f.name), { force: true });
      for (const f of list(bundles)) if (old(f)) fs.rmSync(path.join(bundles, f.name), { force: true });
      const h = handled.filter((x) => now() - x.at < KEEP_MS);
      if (h.length !== handled.length) { handled = h; writeAtomic(handledFile, JSON.stringify(handled)); }
      const q = qa.filter((x) => now() - x.at < KEEP_MS);
      if (q.length !== qa.length) { qa = q; writeAtomic(qaFile, JSON.stringify(qa)); }
    },
  };
}
