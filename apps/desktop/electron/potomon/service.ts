// PoTomon 서비스 (메인 프로세스). Patchbay 의 potomon/ipc.js 를 옮겼다.
//   - 성장: companion(알·파티·레벨) + usage(Claude 로그의 토큰 사용량 → 성장). Patchbay 와 같은 규칙.
//   - 대전: socket.io /patchbay 네임스페이스로 ptm:* 프로토콜 중계. 대전 팀은 성장한 파티(battleTeam).
//   - 서버 설정은 환경변수로 받는다(토큰을 코드에 넣지 않는다):
//       DRIFT_POTOMON_URL   예) https://dev-api.a-fin.ai/patchbay
//       DRIFT_POTOMON_PATH  기본 /wannassong/socket.io
//       DRIFT_POTOMON_TOKEN 서버 접속 토큰
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { safeStorage } from "electron";
import { io, type Socket } from "socket.io-client";
import * as battle from "./battle";
import * as mega from "./mega";
import { createPokeAPI } from "./pokeapi";
import { createCompanion, EGG_TIERS } from "./companion";
import { createUsageScanner, defaultRoots } from "./usage";
import { createRelay, PROTOCOL_VERSION } from "./relay";
import { createAssets } from "./assets";

export type PotomonConfig = { url: string | null; path: string; token: string | null };

export function readConfig(env = process.env): PotomonConfig {
  return {
    url: env.DRIFT_POTOMON_URL || null,
    path: env.DRIFT_POTOMON_PATH || "/wannassong/socket.io",
    token: env.DRIFT_POTOMON_TOKEN || null,
  };
}

const SCAN_INTERVAL_MS = 60_000;
const EGG_LABEL: Record<string, string> = { null: "보통 알", uncommon: "희귀 알", rare: "레어 알" };

type Status = "offline" | "connecting" | "checking" | "online" | "error";

export function createPotomonService(opts: {
  dataDir: string;
  appVersion: string;
  send: (channel: string, payload: unknown) => void;
  config?: PotomonConfig;
}) {
  const { appVersion, send } = opts;
  const config = opts.config ?? readConfig();
  const dir = path.join(opts.dataDir, "potomon");
  fs.mkdirSync(dir, { recursive: true });

  // ── 데이터 ──
  const api = createPokeAPI({ fetch: globalThis.fetch, cacheDir: path.join(dir, "pokeapi"), isMega: mega.isMega } as any);
  const assets = createAssets(api);
  const companion: any = createCompanion({ provider: api, path: path.join(dir, "companion-state.json"), keepsGraduate: true, mega } as any);
  const scanner = createUsageScanner({
    roots: defaultRoots({ env: process.env, homedir: os.homedir(), platform: process.platform }),
    cachePath: path.join(dir, "usage-cache.json"),
  } as any);

  // ── 사용량 → 성장 (Patchbay 와 같은 규칙: 처음 켠 순간을 기준선으로 두고 그 뒤 늘어난 만큼만 쓴다) ──
  const cursorPath = path.join(dir, "usage-cursor.json");
  const readCursor = (): number | null => {
    try { return JSON.parse(fs.readFileSync(cursorPath, "utf8")).lastGrowth ?? null; } catch { return null; }
  };
  const writeCursor = (lastGrowth: number) => {
    const tmp = `${cursorPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ lastGrowth }));
    fs.renameSync(tmp, cursorPath);
  };
  let scanning = false;
  async function scanOnce() {
    if (scanning) return;
    scanning = true;
    try {
      const { growthTokens: total } = await scanner.scan();
      const last = readCursor();
      if (last != null && total > last) await companion.applyUsage(total - last);
      else await companion.tick();
      if (last !== total) writeCursor(total);
    } catch (e) {
      console.error("potomon scan:", (e as Error).message);
    } finally {
      scanning = false;
    }
  }
  const scanTimer = setInterval(scanOnce, SCAN_INTERVAL_MS);
  scanTimer.unref?.();
  void scanOnce();

  // ── 성장 화면 상태 ──
  function fighterView(f: any) {
    return {
      id: f.id,
      name: companion.speciesName(f.megaID ?? f.speciesID),
      speciesID: f.speciesID,
      spriteID: f.megaID ?? f.speciesID,
      shiny: !!f.shiny,
      level: f.profile.level,
      moves: f.profile.moves.map((m: any) => m.name),
    };
  }
  function companionView() {
    const a = companion.state.active;
    const party = companion.party
      .filter((p: any) => p.fighter)
      .map((p: any) => ({ key: p.key, ...fighterView(p.fighter), main: p.key === "main", inTeam: companion.isShown(p.key, "battle") }));
    return {
      balance: companion.balance,
      rareCandy: companion.itemCount("rareCandy"),
      active: a
        ? {
          name: companion.speciesName(companion.currentSpeciesID),
          speciesID: companion.currentSpeciesID,
          spriteID: companion.currentMegaID ?? companion.currentSpeciesID,
          shiny: !!a.isShiny,
          level: a.profile?.level ?? null,
          graduated: !!a.graduated,
          stageLabel: a.graduated ? "졸업 · 계속 함께해요" : `${a.stageIndex + 1} / ${a.totalForms}단계`,
          progress: companion.progress,
        }
        : null,
      egg: a ? null : {
        tier: EGG_LABEL[String(companion.state.eggTier)] ?? "보통 알",
        progress: companion.eggProgress,
      },
      eggs: EGG_TIERS.map((tier: any) => ({
        tier,
        label: EGG_LABEL[String(tier)],
        price: companion.eggPrice(tier),
        canBuy: companion.canBuyEgg(tier),
      })),
      party,
    };
  }

  // ── 연결 상태 ──
  let sock: Socket | null = null;
  let relay: ReturnType<typeof createRelay> | null = null;
  let status: Status = "offline";
  let error: string | null = null;
  let me: { name: string; id: string; admin: boolean } | null = null;
  let presence: any[] = [];
  let lives: any[] = [];
  // 기기 키는 비동기로 읽는다(safeStorage 의 동기 API 는 Electron 45 에서 폐기됨). 인증할 때 기다린다.
  const deviceKeyP = loadDeviceKey();
  let deviceKey: { pub: string; priv: crypto.KeyObject } | null = null;

  const emit = (ev: string, data: unknown) => send("potomon:event", { ev, data });
  const setStatus = (next: Status, err: string | null = null) => {
    status = next;
    error = err;
    emit("potomon:status", { status, error, me, protocol: PROTOCOL_VERSION });
  };
  const pushCompanion = () => emit("potomon:companion", companionView());
  companion.on("change", pushCompanion);
  companion.on("hatched", (e: any) => emit("potomon:toast", `${e.name} 알이 부화했어요!`));
  companion.on("evolved", (e: any) => emit("potomon:toast", `${e.fromName} → ${e.toName} 진화!`));
  companion.on("graduated", (e: any) => emit("potomon:toast", `${e.name} 졸업! 계속 함께해요.`));

  // 기기 키 (Patchbay 와 같은 형식: 개인키는 0600 파일)
  // 개인키는 safeStorage(macOS 키체인 등)로 암호화해 저장한다(v2). 예전 평문 파일(v1)은 같은 기기 ID 를 유지한 채 옮긴다.
  // 암호화를 쓸 수 없는 환경에서는 0600 평문으로 둔다. 읽을 수 없는 키 파일은 지우지 않고 옆으로 옮긴 뒤 새로 만든다.
  async function loadDeviceKey(): Promise<{ pub: string; priv: crypto.KeyObject }> {
    const keyPath = path.join(dir, "device-key.json");
    const encAvailable = await safeStorage.isAsyncEncryptionAvailable();
    const saveKey = async (pub: string, privPem: string) => {
      const body = encAvailable
        ? { v: 2, pub, privEnc: (await safeStorage.encryptStringAsync(privPem)).toString("base64") }
        : { v: 1, pub, priv: privPem };
      const tmp = `${keyPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
      fs.renameSync(tmp, keyPath);
    };
    if (fs.existsSync(keyPath)) {
      try {
        const j = JSON.parse(fs.readFileSync(keyPath, "utf8"));
        const pub = typeof j.pub === "string" ? j.pub : null;
        let privPem: string | null = null;
        if (typeof j.privEnc === "string") {
          // 암호화를 쓸 수 없는 환경이면 읽을 수 없으니 아래에서 새로 만든다
          if (encAvailable) {
            const r = await safeStorage.decryptStringAsync(Buffer.from(j.privEnc, "base64"));
            const plain: string = r.result;
            privPem = plain;
            if (r.shouldReEncrypt && pub) await saveKey(pub, plain); // 키가 바뀌어 다시 암호화해야 할 때
          }
        } else if (typeof j.priv === "string") {
          const plain: string = j.priv;
          privPem = plain;
          if (encAvailable && pub) await saveKey(pub, plain); // 평문 → 암호화 (기기 ID 는 그대로)
        }
        if (pub && privPem) return { pub, priv: crypto.createPrivateKey(privPem) };
      } catch (e) {
        console.warn("potomon: 기기 키를 읽지 못해 새로 만듭니다", (e as Error).message);
      }
      fs.renameSync(keyPath, `${keyPath}.bad-${Date.now()}`);
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    await saveKey(pub, privPem);
    return { pub, priv: crypto.createPrivateKey(privPem) };
  }

  // 기기 키의 해시 앞 4글자로 만든 익명 이름 (개인 정보가 들어가지 않는다)
  function anonymousName(pub: string): string {
    const id = crypto.createHash("sha256").update(Buffer.from(pub, "base64")).digest("hex").slice(0, 4);
    return `트레이너-${id}`;
  }

  // 서버 응답을 8초까지 기다리는 요청
  const ask = (ev: string, data: unknown): Promise<any> =>
    new Promise((resolve) => {
      if (!sock?.connected) return resolve({ error: "서버에 연결되어 있지 않습니다" });
      sock.timeout(8000).emit(ev, data, (err: unknown, r: any) => resolve(err ? { error: "서버가 답하지 않습니다" } : r ?? { ok: true }));
    });

  async function authenticate(rawName: string): Promise<boolean> {
    setStatus("checking");
    const key = deviceKey ?? (deviceKey = await deviceKeyP);
    // 이름을 안 정했으면 OS 계정명 대신 기기 키에서 만든 익명 이름을 쓴다
    const name = rawName.trim().slice(0, 30) || anonymousName(key.pub);
    const k = await ask("ptm:key", { pub: key.pub });
    if (k.error || typeof k.nonce !== "string") { setStatus("error", k.error ?? "인증 키를 받지 못했습니다"); return false; }
    const sig = crypto.sign(null, Buffer.from(k.nonce, "base64"), key.priv).toString("base64");
    const r = await ask("ptm:prove", { sig });
    if (r.error) { setStatus("error", r.error); return false; }
    me = { id: String(r.id), name: String(r.name ?? name), admin: r.admin === true };
    // 이름과 앱 버전만 보낸다. PC 계정명·호스트명은 대전에 필요 없고 공개 접속자 목록에 노출되므로 보내지 않는다
    sock?.emit("hello", { name, version: appVersion });
    return true;
  }

  function connect(name: string): { ok: true } | { error: string } {
    if (!config.url || !config.token) return { error: "대전 서버 설정이 없습니다 (DRIFT_POTOMON_URL / DRIFT_POTOMON_TOKEN)" };
    if (sock) return { ok: true };
    setStatus("connecting");
    sock = io(config.url, {
      path: config.path,
      transports: ["websocket"],
      extraHeaders: { Authorization: `Bearer ${config.token}` },
      reconnectionDelayMax: 60_000,
    });
    relay = createRelay(sock, { ...battle } as any, (ev: string, data: unknown) => emit(ev, data));

    sock.on("connect", async () => {
      const ok = await authenticate(name);
      if (ok) {
        setStatus("online");
        const lv = await ask("ptm:lives", {});
        if (Array.isArray(lv?.matches)) { lives = lv.matches; emit("potomon:live", lives); }
      }
    });
    sock.on("presence", (list: any[]) => {
      presence = (Array.isArray(list) ? list : []).map((p) => ({ ...p, mine: p.id === sock?.id }));
      emit("potomon:presence", presence);
    });
    sock.on("connect_error", (e: Error) => setStatus("error", e.message));
    sock.on("disconnect", () => { presence = []; emit("potomon:presence", presence); setStatus("offline"); });
    return { ok: true };
  }

  function disconnect() {
    if (!sock) return { ok: true };
    sock.close();
    sock = null;
    relay = null;
    me = null;
    presence = [];
    setStatus("offline");
    return { ok: true };
  }

  function snapshot() {
    return {
      status, error, me, presence, lives,
      battle: relay?.state() ?? null,
      configured: !!(config.url && config.token),
      companion: companionView(),
    };
  }

  // 대전 팀 = 파티에서 배틀 표시를 켠 개체(최대 3, 앞이 선봉)
  const myTeam = () => companion.battleTeam();

  return {
    snapshot,
    connect,
    disconnect,
    companion: () => companionView(),
    buyEgg(tier: string | null) {
      if (!EGG_TIERS.includes(tier as any)) return { error: "없는 알입니다" };
      return companion.buyEgg(tier) ? { ok: true } : { error: "토큰이 부족하거나 지금은 살 수 없습니다" };
    },
    setInTeam(key: string, on: boolean) {
      // 지금 꺼져 있는 개체를 켜려는데 이미 3마리면 막는다
      if (on && !companion.isShown(key, "battle") && companion.battleFighters.length >= 3) {
        return { error: "대전 팀은 최대 3마리입니다" };
      }
      companion.setShown(String(key), "battle", !!on);
      return { ok: true };
    },
    makeMain(id: string) { return companion.makeMain(String(id)) ? { ok: true } : { error: "메인으로 바꿀 수 없습니다" }; },
    setPartners(ids: string[]) { companion.setTeam(Array.isArray(ids) ? ids.map(String) : []); return { ok: true }; },
    useRareCandy() {
      if (companion.itemCount("rareCandy") < 1) return { error: "이상한 사탕이 없어요" };
      companion.useRareCandy(1);
      return { ok: true };
    },
    sprite: (id: number, shiny: boolean, back: boolean) => assets.sprite(Number(id), !!shiny, !!back),
    speciesName: (id: number) => assets.speciesName(Number(id)),
    async challenge(to: string, foeName: string) {
      if (!relay) return { error: "서버에 연결되어 있지 않습니다" };
      try {
        const team = await myTeam();
        if (!team.length) return { error: "출전할 포켓몬이 없습니다(파티에서 배틀 표시를 켜세요)" };
        return await relay.challenge(String(to), String(foeName ?? ""), team);
      } catch { return { error: "내 포켓몬 정보를 불러오지 못했습니다(네트워크)" }; }
    },
    async respond(accept: boolean) {
      if (!relay) return { error: "서버에 연결되어 있지 않습니다" };
      try {
        const team = accept ? await myTeam() : null;
        if (accept && !team?.length) return relay.respond(false, null);
        return await relay.respond(!!accept, team);
      } catch { return relay.respond(false, null); }
    },
    watch: (id: string) => (relay ? relay.watch(String(id)) : { error: "서버에 연결되어 있지 않습니다" }),
    choose: (move: number) => relay?.choose(move),
    chat: (text: string) => relay?.chat(text, me?.name || "나"),
    surrender: () => relay?.surrender(),
    leave: () => relay?.leave(),
  };
}

export type PotomonService = ReturnType<typeof createPotomonService>;

// 렌더러 요청을 서비스에 연결한다 (main.ts 에서 한 번 부른다)
export function registerPotomonIpc(ipcMain: { handle: Function; on: Function }, svc: PotomonService) {
  ipcMain.handle("potomon:state", () => svc.snapshot());
  ipcMain.handle("potomon:connect", (_e: unknown, name: string) => svc.connect(String(name ?? "")));
  ipcMain.handle("potomon:disconnect", () => svc.disconnect());
  ipcMain.handle("potomon:sprite", (_e: unknown, id: number, shiny: boolean, back: boolean) => svc.sprite(id, shiny, back));
  ipcMain.handle("potomon:species-name", (_e: unknown, id: number) => svc.speciesName(id));
  ipcMain.handle("potomon:buy-egg", (_e: unknown, tier: string | null) => svc.buyEgg(tier));
  ipcMain.handle("potomon:set-in-team", (_e: unknown, key: string, on: boolean) => svc.setInTeam(key, on));
  ipcMain.handle("potomon:make-main", (_e: unknown, id: string) => svc.makeMain(id));
  ipcMain.handle("potomon:set-partners", (_e: unknown, ids: string[]) => svc.setPartners(ids));
  ipcMain.handle("potomon:use-candy", () => svc.useRareCandy());
  ipcMain.handle("potomon:challenge", (_e: unknown, to: string, foeName: string) => svc.challenge(to, foeName));
  ipcMain.handle("potomon:respond", (_e: unknown, accept: boolean) => svc.respond(accept));
  ipcMain.handle("potomon:watch", (_e: unknown, id: string) => svc.watch(id));
  ipcMain.on("potomon:choose", (_e: unknown, move: number) => svc.choose(move));
  ipcMain.on("potomon:chat", (_e: unknown, text: string) => svc.chat(text));
  ipcMain.on("potomon:surrender", () => svc.surrender());
  ipcMain.on("potomon:leave", () => svc.leave());
}
