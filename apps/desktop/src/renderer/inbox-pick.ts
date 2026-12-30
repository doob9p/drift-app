// Claude 카드의 send_to_inbox 가 사람에게 보낼 때: 그 카드 위에 접속자 선택 창을 띄운다.
import { icons } from "./icons.js";

export type PickRequest = {
  reqId: string;
  cardId: string;
  title: string;
  channels: string[];
  preselected: string[];
  candidates: string[];
  missing: string[];
};
export type PickPerson = { id: string; name: string; mine: boolean; channels: string[]; state: "idle" | "working" | "away" };
export type PickChoice = { ids: string[]; channels: string[] } | null;

/** 고른 사람이 받는 채널을 따른다. 요청한 채널을 받으면 그것을, 아니면 그 사람의 첫 채널 */
export function pickChannels(requested: string[], picked: Array<{ channels: string[] }>): string[] {
  if (!picked.length) return [...requested];
  const out = new Set<string>();
  for (const p of picked) {
    const shared = requested.filter((c) => p.channels.includes(c));
    for (const c of shared.length ? shared : p.channels.slice(0, 1)) out.add(c);
  }
  // 채널을 하나도 안 받는 사람만 골랐으면 요청한 채널에 저장한다
  return out.size ? [...out] : [...requested];
}

const esc = (s: string) =>
  String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const STATE = { working: ["warn", "일하는 중"], away: ["off", "자리 비움"], idle: ["ok", "쉬는 중"] } as const;

export function createPickSheets(opts: {
  channels: readonly string[];
  people: () => PickPerson[];
  done: (reqId: string, choice: PickChoice) => void;
}) {
  const open = new Map<string, { el: HTMLElement; paint: () => void }>();

  function close(reqId: string) {
    open.get(reqId)?.el.remove();
    open.delete(reqId);
  }

  function show(req: PickRequest) {
    close(req.reqId);
    const picked = new Set(req.preselected);
    let chosenChs: Set<string> | null = null; // 손대기 전에는 고른 사람을 따라간다
    const el = document.createElement("section");
    el.className = "ib-pick";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "받는 사람 선택");

    const others = () => opts.people().filter((p) => !p.mine);
    const pickedLive = () => others().filter((p) => picked.has(p.id));
    const channels = () => (chosenChs ? [...chosenChs] : pickChannels(req.channels, pickedLive()));
    // 말한 사람이 없으면 채널에 남길 수 있다
    const canLeave = () => !pickedLive().length && req.missing.length > 0;
    const finish = (choice: PickChoice) => { close(req.reqId); opts.done(req.reqId, choice); };
    const send = () => {
      const chs = channels();
      const ids = pickedLive().map((p) => p.id);
      if (chs.length && (ids.length || canLeave())) finish({ ids, channels: chs });
    };

    function paint() {
      const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-k]");
      const focusKey = focused && el.contains(focused) ? focused.dataset.k : null;
      const scroll = el.querySelector("ul")?.scrollTop ?? 0;
      const first = (p: PickPerson) => (req.preselected.includes(p.id) || req.candidates.includes(p.id) ? 0 : 1);
      const people = others().sort((a, b) => first(a) - first(b) || a.name.localeCompare(b.name, "ko"));
      const chs = channels();
      const n = pickedLive().length;
      el.innerHTML = `
        <header><b>보내기</b><span title="${esc(req.title)}">${esc(req.title)}</span></header>
        ${req.missing.length ? `<p>${esc(req.missing.join(", "))} — 지금 접속해 있지 않아요</p>` : ""}
        <ul>${people.map((p) => `
          <li><button type="button" role="checkbox" aria-checked="${picked.has(p.id)}" class="ib-person${picked.has(p.id) ? " on" : ""}" data-p="${esc(p.id)}" data-k="p:${esc(p.id)}">
            <span class="ib-box">${picked.has(p.id) ? icons.check(11) : ""}</span>
            <span class="ib-person-name">${esc(p.name)}</span>${p.channels.map((c) => `<span class="ib-ch ib-ch-${esc(c)}">${esc(c)}</span>`).join("")}
            <span class="ib-person-state"><i class="ib-dot ib-dot-${STATE[p.state][0]}"></i>${STATE[p.state][1]}</span>
          </button></li>`).join("") || `<li class="ib-empty">접속자가 없습니다</li>`}</ul>
        <footer>
          <div class="ib-pick-chs">${opts.channels.map((c) => `<button type="button" aria-pressed="${chs.includes(c)}" data-c="${c}" data-k="c:${c}">${c}</button>`).join("")}</div>
          <button type="button" class="ghost" data-cancel data-k="cancel">취소</button>
          <button type="button" class="primary" data-send data-k="send"${chs.length && (n || canLeave()) ? "" : " disabled"}>${n ? `${n}명에게 보내기` : canLeave() ? "채널에 남기기" : "보내기"}</button>
        </footer>`;
      el.querySelector("ul")!.scrollTop = scroll;
      el.querySelectorAll<HTMLButtonElement>("[data-p]").forEach((b) => {
        b.onclick = () => { const id = b.dataset.p!; picked.has(id) ? picked.delete(id) : picked.add(id); paint(); };
      });
      el.querySelectorAll<HTMLButtonElement>("[data-c]").forEach((b) => {
        b.onclick = () => {
          chosenChs ??= new Set(channels());
          const c = b.dataset.c!;
          chosenChs.has(c) ? chosenChs.delete(c) : chosenChs.add(c);
          paint();
        };
      });
      el.querySelector<HTMLButtonElement>("[data-cancel]")!.onclick = () => finish(null);
      el.querySelector<HTMLButtonElement>("[data-send]")!.onclick = send;
      if (focusKey) el.querySelector<HTMLElement>(`[data-k="${CSS.escape(focusKey)}"]`)?.focus();
    }

    // 카드의 끌기·터미널 포커스·보드 단축키가 가로채지 않게
    for (const type of ["pointerdown", "dblclick", "wheel", "contextmenu"]) el.addEventListener(type, (ev) => ev.stopPropagation());
    el.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Escape") { ev.preventDefault(); finish(null); }
    });

    const card = document.querySelector<HTMLElement>(`.board-card-claude[data-card-id="${CSS.escape(req.cardId)}"]`);
    // 카드가 화면에 없으면(다른 탭·접힘) 창 오른쪽 아래에 띄운다
    const body = card?.querySelector<HTMLElement>(".board-card-body");
    if (card && body && body.clientHeight > 200) card.insertBefore(el, body);
    else { el.classList.add("is-floating"); document.body.append(el); }
    open.set(req.reqId, { el, paint });
    paint();
    // 다른 곳에 입력 중이면 포커스를 뺏지 않는다(치던 Enter 로 보내지 않게)
    const at = document.activeElement;
    if (!at || at === document.body || card?.contains(at)) el.querySelector<HTMLElement>("[data-send]:not([disabled]), [data-p]")?.focus();
  }

  return { show, close, repaint: () => open.forEach((s) => s.paint()) };
}
