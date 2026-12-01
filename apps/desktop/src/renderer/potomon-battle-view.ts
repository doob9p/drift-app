// Patchbay potomon-panel.js 배틀 UI 포팅.
// 프레임 재생 · 스프라이트 연출 · HP 상자 · 타이프라이터 · 기술 버튼 · 원격 채팅.

type Child = Node | string | null | false | undefined;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string | null,
  text?: string | Node | null,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.append(text instanceof Node ? text : String(text));
  return el;
}

function btn(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
  const b = h("button", `ptm-btn ${cls}`.trim(), label) as HTMLButtonElement;
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

const TYPE_KO: Record<string, string> = {
  normal: "노말", fire: "불꽃", water: "물", grass: "풀", electric: "전기", ice: "얼음",
  fighting: "격투", poison: "독", ground: "땅", flying: "비행", psychic: "에스퍼", bug: "벌레",
  rock: "바위", ghost: "고스트", dragon: "드래곤", dark: "악", steel: "강철", fairy: "페어리",
};
const AILMENT: Record<string, string> = {
  burn: "화상", poison: "독", paralysis: "마비", sleep: "잠듦", freeze: "얼음",
};
const CANT: Record<string, string> = {
  asleep: "잠들어 있다", frozen: "얼어 있다", paralyzed: "몸이 저려 움직일 수 없다", flinched: "풀이 죽었다",
};
const STAT: Record<string, string> = {
  attack: "공격", defense: "방어", "special-attack": "특공", "special-defense": "특방", speed: "스피드",
};
const DUR: Record<string, number> = { use: 800, damage: 950, faint: 1200, send: 1150, megaEvolve: 1400, miss: 800 };
const TYPE_MS = 26;

const josa = (word: string, a: string, b: string) => {
  const c = word.charCodeAt(word.length - 1);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? a : b;
};
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

export type BattleViewHost = {
  main: HTMLElement;
  side: HTMLElement;
  setHasChat(on: boolean): void;
  setPill?(text: string, mine: boolean): void;
};

export type MountedBattleView = {
  setBattle(b: any | null): void;
  destroy(): void;
  el(): HTMLElement;
};

export function mountBattleView(
  host: BattleViewHost,
  opts: {
    sprite: (id: number, shiny: boolean, back: boolean) => Promise<string | null>;
    speciesNames: (ids: number[]) => Promise<Record<string, string> | null>;
    moveKo: () => Record<string, string>;
    choose: (i: number) => void;
    surrender: () => void;
    leave: () => void;
    chat: (text: string) => void;
    onDismiss: () => void;
  },
): MountedBattleView {
  const spriteCache = new Map<string, string | null>();
  const speciesKo: Record<number, string> = {};
  let battle: any | null = null;
  let shown = 0;
  let playTimer: ReturnType<typeof setTimeout> | null = null;
  let typing: ReturnType<typeof setInterval> | null = null;
  let tailWait = false;

  const loadSprite = (img: HTMLImageElement, id: number, shiny: boolean, back = false) => {
    const key = `${id}:${shiny ? 1 : 0}:${back ? 1 : 0}`;
    img.dataset.sprite = key;
    const set = (url: string | null) => {
      if (url && img.dataset.sprite === key) img.src = url;
    };
    if (spriteCache.has(key)) set(spriteCache.get(key)!);
    else {
      void opts.sprite(id, !!shiny, !!back).then((url) => {
        spriteCache.set(key, url);
        set(url);
      });
    }
  };

  const mv = (name: string) => opts.moveKo()[name] ?? name;

  const chip = (text: string, cls: string) => h("span", `ptm-chip ${cls}`, text);
  const typeChips = (types: string[]) => {
    const w = h("span", "ptm-types");
    for (const t of types) w.append(chip(TYPE_KO[t] ?? t, `ptm-type t-${t}`));
    return w;
  };

  function moveInfo(m: any) {
    const attack = (m.power ?? 0) > 0 && m.damageClass !== "status";
    const meta = [attack ? `위력 ${m.power}` : null, m.accuracy == null ? "반드시 맞음" : `명중 ${m.accuracy}%`].filter(Boolean).join(" · ");
    const pct = (c: number) => (c ? `${c}% 확률로 ` : "");
    const parts: string[] = [];
    if (attack) {
      const lo = m.minHits ?? 1;
      const hi = m.maxHits ?? lo;
      parts.push(hi > 1 ? `상대에게 ${lo === hi ? lo : `${lo}~${hi}`}번 연속 데미지` : "상대에게 데미지");
      if (m.drain > 0) parts.push(`준 데미지의 ${m.drain}% 만큼 HP 회복`);
      if (m.drain < 0) parts.push(`반동: 준 데미지의 ${-m.drain}% 를 나도 받음`);
      if (m.critRate > 0) parts.push("급소에 잘 맞음");
      if (m.ailment) parts.push(`${pct(m.ailmentChance)}상대를 ${AILMENT[m.ailment] ?? m.ailment} 상태로`);
      if (m.flinchChance > 0) parts.push(`${m.flinchChance}% 확률로 상대가 다음 차례를 쉼(풀죽음)`);
    } else {
      if (m.healing > 0) parts.push(`내 HP 를 최대의 ${m.healing}% 회복`);
      if (m.ailment) parts.push(`${pct(m.ailmentChance)}상대를 ${AILMENT[m.ailment] ?? m.ailment} 상태로`);
    }
    let warn = false;
    if (m.statChanges?.length) {
      const onUser = m.statsOnUser === true;
      const txt = m.statChanges.map((c: any) => `${STAT[c.stat] ?? c.stat} ${signed(c.change)}`).join(", ");
      parts.push(`${attack ? pct(m.statChance) : ""}${onUser ? "내" : "상대의"} ${txt}`);
      warn = m.statChanges.some((c: any) => (onUser ? c.change < 0 : c.change > 0));
    }
    if (!parts.length) parts.push("효과 없음");
    return { attack, meta, text: parts.join(" · ") + (warn ? " ⚠ 내게 손해" : ""), warn };
  }

  function eventLine(e: any, names: Record<string, string>) {
    const who = names[e.side] ?? "";
    switch (e.type) {
      case "send": return `${who} 등장!`;
      case "first": return `⚡ ${who} 선공! ${e.by === "coin" ? "(스피드가 같아 동전 던지기)" : "(스피드가 더 빠르다)"}`;
      case "megaEvolve": return `${who} 메가진화!`;
      case "use": return `${who}의 ${mv(e.move)}!`;
      case "miss": return `${who}에게 빗나갔다`;
      case "noEffect": return `${who}에게는 효과가 없다`;
      case "failed": return "그러나 실패했다";
      case "damage": return `${who} -${e.amount}${e.critical ? " (급소!)" : ""}${e.effectiveness > 1 ? " 효과가 굉장했다!" : e.effectiveness > 0 && e.effectiveness < 1 ? " 효과가 별로다" : ""}`;
      case "hits": return `${e.count}번 맞았다`;
      case "heal": return `${who} +${e.amount}`;
      case "recoil": return `${who} 반동 -${e.amount}`;
      case "stat": return `${who}의 ${STAT[e.stat] ?? e.stat} ${e.delta > 0 ? "↑" : "↓"}${Math.abs(e.delta) > 1 ? Math.abs(e.delta) : ""}`;
      case "ailment": return `${who} ${AILMENT[e.ailment] ?? e.ailment} 상태가 됐다`;
      case "ailmentDamage": return `${who} ${AILMENT[e.ailment] ?? e.ailment} -${e.amount}`;
      case "cantMove": return `${who}은(는) ${CANT[e.reason] ?? e.reason}`;
      case "cured": return `${who} ${AILMENT[e.ailment] ?? e.ailment} 회복`;
      case "faint": return `${who} 쓰러졌다!`;
      default: return "";
    }
  }

  type SideUi = { wrap: HTMLElement; img: HTMLImageElement };
  type BoxUi = {
    box: HTMLElement; name: HTMLElement; lv: HTMLElement; types: HTMLElement;
    fill: HTMLElement; status: HTMLElement; balls: HTMLElement; nums: HTMLElement;
  };

  const root = h("div", "ptm-battle");
  const title = h("div", "ptm-battle-title");
  const arena = h("div", "ptm-arena");
  const mkSide = (cls: string): SideUi => {
    const wrap = h("div", `ptm-side ${cls}`);
    const slot = h("div", "ptm-slot");
    const img = h("img", "ptm-sprite") as HTMLImageElement;
    img.alt = "";
    slot.append(img);
    wrap.append(h("div", "ptm-plat"), slot, h("div", "ptm-flash"));
    arena.append(wrap);
    return { wrap, img };
  };
  const mkBox = (cls: string): BoxUi => {
    const box = h("div", `ptm-hpbox ${cls}`);
    const name = h("b");
    const lv = h("span", "ptm-lv");
    const top = h("div", "ptm-hp-top");
    top.append(name, lv);
    const fill = h("div", "ptm-hp-fill");
    const barEl = h("div", "ptm-hp-bar");
    barEl.append(fill);
    const row = h("div", "ptm-hp-row");
    row.append(h("span", "ptm-hp-label", "HP"), barEl);
    const status = h("span", "ptm-status");
    const balls = h("span", "ptm-balls");
    const nums = h("span", "ptm-hp-num");
    const sub = h("div", "ptm-hp-sub");
    sub.append(status, balls, nums);
    const types = h("div", "ptm-hp-types");
    box.append(top, types, row, sub);
    arena.append(box);
    return { box, name, lv, types, fill, status, balls, nums };
  };

  const foe = mkSide("foe");
  const me = mkSide("me");
  const foeBox = mkBox("foe");
  const meBox = mkBox("me");
  const text = h("div", "ptm-textbox");
  text.setAttribute("aria-live", "polite");
  const controls = h("div", "ptm-controls");
  root.append(title, arena, text, controls);

  let chatEl: HTMLElement | null = null;
  let chatLog: HTMLElement | null = null;
  let chatSig = "";
  const sig: Record<string, string> = {};

  const mineSide = () => battle?.side ?? "a";
  const foeSide = () => (mineSide() === "a" ? "b" : "a");
  const monName = (side: string, f: any) => speciesKo[f[side].speciesID] || "포켓몬";
  const who = (side: string, f: any) => {
    const n = monName(side, f);
    if (battle.watch) return `${battle.names[side]}의 ${n}`;
    if (side === mineSide()) return n;
    return `${battle.local && String(battle.foeName || "").startsWith("야생") ? "야생" : "상대"} ${n}`;
  };
  const line = (f: any) => {
    const e = f.event;
    if (e.type === "send") {
      const n = who(e.side, f);
      if (!battle.watch && e.side === mineSide()) return `가랏! ${n}!`;
      if (battle.local && String(battle.foeName || "").startsWith("야생")) return `앗! ${n}${josa(n, "이", "가")} 튀어나왔다!`;
      return `${battle.watch ? battle.names[e.side] : battle.foeName}${battle.watch ? "" : "은(는)"} ${monName(e.side, f)}${josa(monName(e.side, f), "을", "를")} 내보냈다!`;
    }
    return eventLine(e, { a: who("a", f), b: who("b", f) });
  };

  const turnLabel = () => (
    battle.over ? "끝남 — 결과 보기"
      : battle.watch ? "관전 중"
        : battle.waiting ? "상대 차례"
          : "🔥 내 차례!"
  );

  function ensureChat() {
    if (chatEl) return;
    chatLog = h("div", "ptm-chat-log");
    chatLog.setAttribute("aria-live", "polite");
    const chat = h("div", "ptm-chat");
    chat.append(chatLog);
    const form = h("form", "ptm-chat-form") as HTMLFormElement;
    const input = h("input", "ptm-input") as HTMLInputElement;
    input.maxLength = 120;
    input.placeholder = "채팅 (Enter)";
    input.setAttribute("aria-label", "채팅");
    const send = btn("보내기", () => {}, "");
    form.append(input, send);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (input.value.trim()) opts.chat(input.value);
      input.value = "";
      input.focus();
    });
    chat.append(form);
    chatEl = chat;
  }

  async function loadNames(b: any) {
    const ids = [...new Set([
      ...(b.species?.a ?? []),
      ...(b.species?.b ?? []),
      ...((b.frames ?? []).flatMap((f: any) => [f.a?.speciesID, f.b?.speciesID])),
    ])].filter((id): id is number => Number.isFinite(id) && !(id in speciesKo));
    if (!ids.length) return;
    for (const id of ids) speciesKo[id] = "";
    const m = await opts.speciesNames(ids).catch(() => null);
    if (m && typeof m === "object") {
      for (const [k, v] of Object.entries(m)) speciesKo[Number(k)] = String(v);
    }
    if (shown > 0 && battle?.frames?.[shown - 1]) applyFrame(battle.frames[shown - 1], false);
  }

  function applyFrame(f: any, animate: boolean) {
    const mine = mineSide();
    for (const [side, s, box, back] of [
      [foeSide(), foe, foeBox, false] as const,
      [mine, me, meBox, true] as const,
    ]) {
      const d = f[side];
      if (!d) continue;
      const key = `${d.spriteID}:${d.shiny}`;
      if (sig[side] !== key) {
        sig[side] = key;
        loadSprite(s.img, d.spriteID, d.shiny, back);
      }
      box.name.textContent = `${speciesKo[d.speciesID] || "…"}${d.shiny ? " ✨" : ""}`;
      box.lv.textContent = `Lv${d.level}`;
      box.types.replaceChildren(...(d.types?.length ? [typeChips(d.types)] : []));
      const r = d.maxHp ? Math.max(0, Math.min(1, d.hp / d.maxHp)) : 0;
      box.fill.style.width = `${r * 100}%`;
      box.fill.className = `ptm-hp-fill ${r <= 0.2 ? "low" : r <= 0.5 ? "mid" : "ok"}`;
      box.nums.textContent = `${d.hp} / ${d.maxHp}`;
      box.status.textContent = d.status ? AILMENT[d.status] ?? d.status : "";
      box.status.hidden = !d.status;
      box.balls.textContent = d.size > 1 ? "◓".repeat(d.left) + "◌".repeat(d.size - d.left) : "";
    }
    root.classList.toggle("instant", !animate);
    const e = f.event;
    if (e?.side == null) return;
    const s = e.side === mine ? me : foe;
    if (e.type === "faint") s.wrap.classList.add("down");
    if (e.type === "send") s.wrap.classList.remove("down");
    if (!animate) return;
    const fx = (node: HTMLElement, cls: string) => {
      node.classList.remove(cls);
      void node.offsetWidth;
      node.classList.add(cls);
    };
    switch (e.type) {
      case "use": fx(s.wrap, "lunge"); break;
      case "damage":
        fx(s.wrap, "blink");
        if (e.critical || e.effectiveness > 1) fx(arena, "shake");
        break;
      case "ailmentDamage":
      case "recoil": fx(s.wrap, "blink"); break;
      case "send": fx(s.wrap, "sendout"); break;
      case "megaEvolve": fx(s.wrap, "mega"); break;
      case "heal": fx(s.wrap, "heal"); break;
      case "stat": fx(s.wrap, e.delta > 0 ? "statup" : "statdown"); break;
      case "ailment": fx(s.wrap, "afflict"); break;
      default: break;
    }
  }

  function say(t: string) {
    if (typing) clearInterval(typing);
    let i = 0;
    text.textContent = "";
    if (reduceMotion()) {
      text.textContent = t;
      return;
    }
    typing = setInterval(() => {
      text.textContent = t.slice(0, ++i);
      if (i >= t.length && typing) clearInterval(typing);
    }, TYPE_MS);
  }

  function skip() {
    if (playTimer) { clearTimeout(playTimer); playTimer = null; }
    if (typing) clearInterval(typing);
    if (!battle) return;
    shown = battle.frames.length;
    const f = battle.frames[shown - 1];
    if (f) {
      applyFrame(f, false);
      text.textContent = line(f);
    }
    updateControls();
  }

  function syncHost() {
    if (!host.main.contains(root)) host.main.replaceChildren(root);
    const showChat = !!battle && !battle.local;
    if (showChat) {
      ensureChat();
      if (chatEl && host.side.firstChild !== chatEl) host.side.replaceChildren(chatEl);
    } else {
      host.side.replaceChildren();
    }
    host.setHasChat(showChat);
  }

  function updateControls() {
    if (!battle) return;
    const frames = battle.frames ?? [];
    title.textContent = battle.watch
      ? `👀 ${battle.names?.a ?? "a"} vs ${battle.names?.b ?? "b"} 관전`
      : battle.local
        ? `⚔️ ${battle.foeName ?? "대전"}`
        : `⚔️ ${battle.foeName ?? "상대"} 님과 대전`;

    const caughtUp = shown >= frames.length;
    const nodes: Child[] = [];

    if (caughtUp && battle.over) {
      const s = battle.surrendered;
      const resultText = s
        ? (battle.watch
          ? `🏳️ ${battle.names[s]} 님이 항복 — ${battle.names[battle.winner]} 승리!`
          : s === battle.side ? "🏳️ 항복했습니다 (패배)" : `🎉 ${battle.foeName} 님이 항복했습니다! 승리!`)
        : battle.dropped ? "연결이 끊겨 대전이 끝났습니다 (전적에 넣지 않음)"
          : battle.winner == null ? "무승부!"
            : battle.watch ? `${battle.names[battle.winner]} 승리!`
              : battle.winner === battle.side ? "🎉 승리!" : "눈앞이 캄캄해졌다…";
      nodes.push(h("div", "ptm-result", resultText));
      if (battle.note) nodes.push(h("div", "ptm-result gold", battle.note));
      nodes.push(btn("닫기", () => {
        if (!battle?.local) opts.leave();
        opts.onDismiss();
      }, "go wide"));
    } else if (caughtUp && battle.watch) {
      const t = battle.toMove
        ? `${battle.names[battle.toMove]} 님 차례 — 기술을 고르는 중…`
        : "두 사람이 기술을 고르는 중…";
      nodes.push(h("div", "ptm-prompt", t));
      nodes.push(btn("관전 그만", () => { opts.leave(); opts.onDismiss(); }, "quiet wide"));
    } else if (caughtUp) {
      const f = frames[frames.length - 1];
      const n = f ? monName(mineSide(), f) : "포켓몬";
      const waiting = !!battle.waiting;
      nodes.push(h(
        "div",
        `ptm-prompt ptm-turn${waiting ? "" : " mine"}`,
        waiting
          ? `⏳ 상대 차례 — ${battle.foeName} 님이 고르는 중…`
          : `🔥 내 차례! ${n}${josa(n, "은", "는")} 무엇을 할까?`,
      ));
      if (!battle.watch) {
        if (!battle.local) {
          const grid = h("div", "ptm-move-grid");
          (battle.moves ?? []).forEach((m: any, i: number) => {
            const b = h("button", `ptm-fight t-${m.type}`) as HTMLButtonElement;
            b.type = "button";
            const info = moveInfo(m);
            b.append(
              h("b", null, `${info.attack ? "⚔️" : "✨"} ${mv(m.name)}`),
              h("span", null, `${TYPE_KO[m.type] ?? m.type} · ${info.attack ? "공격" : "변화"}${info.meta ? ` · ${info.meta}` : ""}`),
              h("small", `ptm-move-desc${info.warn ? " warn" : ""}`, info.text),
            );
            b.title = `${mv(m.name)} — ${info.text}`;
            b.disabled = waiting;
            b.addEventListener("click", () => opts.choose(i));
            grid.append(b);
          });
          nodes.push(grid);
          nodes.push(btn("항복", () => {
            if (confirm("항복할까요? 패배로 기록되고 상대에게 알려요")) opts.surrender();
          }, "quiet"));
        } else {
          nodes.push(btn("닫기", () => opts.onDismiss(), "quiet wide"));
        }
      }
    } else {
      nodes.push(btn("건너뛰기 ⏭", skip, "quiet wide"));
    }

    controls.replaceChildren(...nodes.filter(Boolean) as Node[]);

    host.setPill?.(`⚔️ 대전 중 · ${turnLabel()}`, !battle.over && !battle.watch && !battle.waiting && caughtUp);

    const turnSide = caughtUp && !battle.over ? battle.toMove : null;
    meBox.box.classList.toggle("turn", !!turnSide && turnSide === mineSide());
    foeBox.box.classList.toggle("turn", !!turnSide && turnSide === foeSide());

    if (chatLog && !battle.local) {
      const lines = (battle.chat ?? []).map((m: any) => {
        const d = h("div", `ptm-chat-line${m.mine ? " mine" : ""}`);
        d.append(h("b", null, m.name), document.createTextNode(` ${m.text}`));
        return d;
      });
      const nextSig = `${lines.length}:${JSON.stringify((battle.chat ?? []).at(-1) ?? null)}`;
      if (chatSig !== nextSig) {
        chatSig = nextSig;
        const nearBottom = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 40;
        const last = (battle.chat ?? []).at(-1);
        chatLog.replaceChildren(...lines);
        if (nearBottom || last?.mine) chatLog.scrollTop = chatLog.scrollHeight;
      }
    }
  }

  function play() {
    if (playTimer) { clearTimeout(playTimer); playTimer = null; }
    if (!battle) return;
    if (shown >= battle.frames.length) {
      updateControls();
      return;
    }
    const f = battle.frames[shown++];
    const t = line(f);
    applyFrame(f, true);
    if (t) say(t);
    updateControls();
    const wait = t ? Math.max(DUR[f.event.type] ?? 750, t.length * TYPE_MS + 500) : 150;
    playTimer = setTimeout(play, reduceMotion() ? Math.min(wait, 700) : wait);
    tailWait = shown >= battle.frames.length;
  }

  host.main.replaceChildren(root);

  return {
    el: () => root,
    setBattle(b: any | null) {
      if (!b) {
        if (playTimer) { clearTimeout(playTimer); playTimer = null; }
        if (typing) clearInterval(typing);
        battle = null;
        shown = 0;
        host.setHasChat(false);
        host.side.replaceChildren();
        return;
      }
      const prevId = battle?.id;
      const same = prevId != null && prevId === b.id;
      battle = b;
      void loadNames(b);
      syncHost();
      if (!same) {
        shown = 0;
        sig.a = "";
        sig.b = "";
        foe.wrap.classList.remove("down");
        me.wrap.classList.remove("down");
        if (playTimer) { clearTimeout(playTimer); playTimer = null; }
        if (typing) clearInterval(typing);
        text.textContent = "";
        play();
      } else if (shown < (b.frames?.length ?? 0)) {
        if (tailWait && playTimer) {
          clearTimeout(playTimer);
          playTimer = null;
        }
        if (!playTimer) play();
      } else {
        updateControls();
      }
    },
    destroy() {
      if (playTimer) clearTimeout(playTimer);
      if (typing) clearInterval(typing);
      battle = null;
      host.setHasChat(false);
      host.side.replaceChildren();
    },
  };
}
