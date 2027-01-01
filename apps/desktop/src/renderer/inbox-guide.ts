// 수신함 첫 사용 안내: 소개 화면 · 3단계 연결 마법사 · 팀 사용법 창.
// 서버가 아직 없는 사람이 "수신함이 뭔지 → 어떻게 연결하는지 → 팀과 어떻게 쓰는지" 를 차례로 보게 한다.
import "./inbox-guide.css";
import { copyText } from "./clipboard.js";
import { icons } from "./icons.js";
import { showToast } from "./toast.js";

export type GuideConn = "unconfigured" | "connecting" | "online" | "offline" | "error" | "hidden";

/** 서버 관리자에게 보낼 문장 */
export const REQUEST_TEXT = "Drift 수신함에 연결하려고 합니다. 서버 주소와 토큰을 알려 주세요.";

export const SAMPLE_BRIEF = `# 주문 목록에 날짜 표시

## 할 일
주문 목록 화면에 주문 날짜를 보여 주세요.

## 참고
API 응답에 orderedAt이 추가됐습니다.

## 완료 기준
날짜가 2027.01.01 형식으로 보입니다.
`;

/** 팀원에게 그대로 보내는 안내. 토큰은 절대 넣지 않는다. */
export const TEAM_NOTE = `Drift 수신함 사용법

보낼 때: 할 일을 적은 .md 파일을 우클릭해 "수신함으로 보내기"를 누르고 채널이나 사람을 고릅니다.
받았을 때: 수신함에서 지시서를 읽고, 작업할 Claude 카드에 끌어 놓습니다.
물어볼 때: "질문·답" 탭에서 채널을 골라 묻습니다.

팀 규칙
- 이름은 "홍길동(AOS)"처럼 역할을 함께 적습니다.
- 각자 맡은 채널만 고릅니다.
- 채널마다 한 대는 "답할 폴더"를 정합니다.
- 지시서 하나에는 일 하나만 적습니다.
- 받은 지시서는 3일 뒤 사라지니, 남길 내용은 따로 저장합니다.`;

/** "연결하고 다음" 을 누른 뒤 지금 상태를 어떻게 볼지 */
export function connectOutcome(conn: GuideConn, connError: string | null): { kind: "wait" } | { kind: "ok" } | { kind: "error"; message: string } {
  // 숨김은 서버에 붙어 있지 않는 상태라 온라인이 되지 않는다. 저장됐으면 넘어간다.
  if (conn === "online" || conn === "hidden") return { kind: "ok" };
  if (conn === "connecting") return { kind: "wait" };
  if (connError === "토큰이 맞지 않습니다") return { kind: "error", message: "토큰이 맞지 않습니다. 받은 토큰을 다시 붙여 넣어 주세요." };
  return { kind: "error", message: "서버에 연결하지 못했습니다. 주소가 맞는지, 사내망이나 VPN이 켜져 있는지 확인해 주세요." };
}

const NO_SERVER = `<div class="ibg-nosrv"><span><b>팀에 서버가 아직 없나요?</b><small>한 사람만 만들면 팀 전체가 함께 씁니다.</small></span><button type="button" class="ghost" data-ibg-server>서버 만들기</button></div>`;

const flowHtml = () => `<ol class="ibg-flow">
    <li><span class="ibg-ico ibg-ico-send">${icons.paperPlane(18)}</span><b>팀원이 보냄</b><small>할 일을 적은 지시서(.md)</small></li>
    <li><span class="ibg-ico ibg-ico-inbox">${icons.inbox(18)}</span><b>수신함에 쌓임</b><small>내가 고른 채널의 것만</small></li>
    <li><span class="ibg-ico ibg-ico-claude">${icons.terminal(18)}</span><b>Claude가 작업</b><small>카드에 끌어 놓으면 전달</small></li>
  </ol>`;

/** 가운데 창: 수신함이 무엇인지 */
export function introHtml(): string {
  return `
    <div class="ib-stage-bar"><span class="ibg-bar-title">수신함 소개</span><button type="button" class="icon ghost ib-close" data-ib-close title="닫기 (Esc)" aria-label="닫기">${icons.close(14)}</button></div>
    <div class="ib-stage-scroll"><div class="ibg-intro">
      <div class="ibg-head"><h1>팀원이 보낸 일을 받아<br>Claude에게 바로 맡기세요</h1>
        <p>복사해서 붙여 넣을 필요 없이, 받은 지시서를 카드에 끌어 놓으면 됩니다.</p></div>
      ${flowHtml()}
      <section class="ibg-box"><h2>연결할 때 필요한 것</h2>
        <ul><li>팀 수신함 서버의 주소와 토큰 (서버 관리자에게 받습니다)</li><li>팀원에게 보일 내 이름과 받을 채널</li></ul></section>
      <div class="ibg-row"><button type="button" class="primary" data-ibg-start>연결 시작</button><button type="button" class="ghost" data-ibg-usage>팀 사용법 보기</button></div>
      ${NO_SERVER}
    </div></div>`;
}

/** 왼쪽 목록: 연결 전에 보이는 예시. 누를 수 없고 "예시" 라고 밝힌다. */
export function sampleListHtml(): string {
  const rows: Array<[string, string, string]> = [
    ["web", "로그인 화면 문구 수정", "웹 담당에게 온 지시서"],
    ["back", "주문 목록 API에 날짜 추가", "백엔드 담당에게 온 지시서"],
    ["aos", "알림 권한 안내 추가", "Android 담당에게 온 지시서"],
  ];
  return rows.map(([ch, title, who]) => `
    <li class="ibg-sample"><span class="ibg-sample-top"><span class="ib-ch ib-ch-${ch}">${ch}</span><em>예시</em></span><b>${title}</b><small>${who}</small></li>`).join("")
    + `<li class="ibg-sample-note">연결하면 예시는 사라지고 실제 지시서가 보입니다.</li>`;
}

/** 팀 사용법 창 */
export function openUsage(): void {
  if (document.querySelector("[data-ibg-usage-modal]")) return;
  const back = document.createElement("div");
  back.className = "ib-modal";
  back.dataset.ibgUsageModal = "";
  const use = (icon: string, title: string, steps: string[]) =>
    `<section class="ibg-box"><h3>${icon}${title}</h3><ol>${steps.map((s) => `<li>${s}</li>`).join("")}</ol></section>`;
  back.innerHTML = `
    <section class="ib-dialog ibg-usage" role="dialog" aria-modal="true" aria-labelledby="ibg-usage-title">
      <header class="ib-dialog-head"><h2 id="ibg-usage-title">팀과 이렇게 쓰세요</h2>
        <button type="button" class="icon ghost ibg-x" data-x aria-label="닫기">${icons.close(14)}</button></header>
      <div class="ib-dialog-body">
        <p class="ibg-lead">예: 백엔드 담당이 API를 바꾸고, 웹 담당에게 화면 수정을 맡길 때</p>
        <div class="ibg-cols3">
          ${use(icons.paperPlane(15), "일을 보낼 때", ["할 일을 적은 .md 파일을 우클릭해 ‘수신함으로 보내기’를 누릅니다.", "채널 전체나 특정 사람을 고릅니다.", "Claude에게 “이 내용을 web에 보내 줘”라고 해도 됩니다."])}
          ${use(icons.inbox(15), "일을 받았을 때", ["수신함에서 지시서를 읽습니다.", "작업할 Claude 카드에 끌어 놓으면 입력칸에 들어갑니다. ⌘(Windows는 Ctrl)를 누른 채 놓으면 바로 실행합니다.", "누가 처리했는지 팀원에게도 보입니다."])}
          ${use(icons.message(15), "물어볼 때", ["‘질문·답’ 탭에서 채널을 골라 묻습니다.", "그 채널의 ‘답할 폴더’를 정한 PC가 코드를 읽고 답합니다.", "답할 PC가 꺼져 있으면 질문이 24시간 기다립니다."])}
        </div>
        <div class="ibg-cols2">
          <section class="ibg-box"><h3>지시서 예시<button type="button" class="ghost ibg-copy" data-copy-brief>${icons.copy(12)}복사</button></h3><pre>${SAMPLE_BRIEF.trim()}</pre></section>
          <section class="ibg-box"><h3>팀에서 먼저 정하세요</h3><ul>
            <li><b>이름</b>: ‘홍길동(AOS)’처럼 역할을 함께 적습니다.</li>
            <li><b>채널</b>: 각자 맡은 분야만 고릅니다.</li>
            <li><b>답할 PC</b>: 채널마다 한 대는 ‘답할 폴더’를 정합니다.</li>
            <li><b>지시서</b>: 하나에 일 하나만 적습니다.</li>
            <li><b>보관</b>: 받은 지시서는 3일 뒤 사라지니, 남길 내용은 따로 저장합니다.</li></ul></section>
        </div>
      </div>
      <footer class="ib-dialog-foot"><span>수신함 위쪽의 물음표 버튼에서 다시 볼 수 있습니다.</span>
        <button type="button" class="ghost" data-copy-note>팀원에게 보낼 안내 복사</button>
        <button type="button" class="primary" data-x>확인</button></footer>
    </section>`;
  const before = document.activeElement as HTMLElement | null;
  const close = () => { back.remove(); document.removeEventListener("keydown", onKey, true); before?.focus?.(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
  back.querySelectorAll<HTMLButtonElement>("[data-x]").forEach((b) => { b.onclick = close; });
  (back.querySelector("[data-copy-brief]") as HTMLButtonElement).onclick = () => void copy(SAMPLE_BRIEF);
  (back.querySelector("[data-copy-note]") as HTMLButtonElement).onclick = () => void copy(TEAM_NOTE);
  document.body.append(back);
  (back.querySelector("footer [data-x]") as HTMLButtonElement).focus();
}

async function copy(text: string): Promise<void> {
  const ok = await copyText(text);
  showToast(ok ? "복사했습니다" : "복사하지 못했습니다", ok ? "ok" : "error");
}

export type WizardState<C extends string> = { conn: GuideConn; connError: string | null; name: string; channels: readonly C[] };

/** 설정 › 수신함: 서버 연결 → 이름과 채널 → 완료 */
export function mountInboxWizard<C extends string>(host: HTMLElement, opts: {
  channels: ReadonlyArray<{ id: C; label: string }>;
  state: () => WizardState<C> | null;
  saveServer: (url: string, token: string) => Promise<{ error?: string } | undefined>;
  savePrefs: (p: { name: string; channels: C[] }) => Promise<unknown>;
  addFolder: () => void;
  makeServer: () => void;
  invite: () => void;
  /** 마법사를 닫고 전체 설정을 보여 준다 */
  showAll: () => void;
  openInbox: () => void;
}): { update: () => void; setUrl: (url: string) => void } {
  let step: 1 | 2 | 3 = 1;
  /** saving = 저장 응답 대기(아직 예전 상태가 보일 수 있다), connecting = 연결 결과 대기, failed = 실패. VPN 을 켜 저절로 붙으면 넘어간다 */
  let phase: "idle" | "saving" | "connecting" | "failed" = "idle";

  const $ = <T extends HTMLElement>(s: string) => host.querySelector(s) as T;
  const head = () => `
    <div class="ibg-head"><h1>수신함 연결하기</h1><p>팀원이 보낸 작업 지시서를 받아 내 Claude 카드에 넘기는 곳입니다.</p></div>
    <ol class="ibg-steps">${["서버 연결", "이름과 채널", "완료"].map((t, i) =>
      `<li class="${i + 1 <= step ? "on" : ""}"${i + 1 === step ? ` aria-current="step"` : ""}><i>${i + 1 < step ? icons.check(12) : i + 1}</i>${t}</li>`).join("")}</ol>`;

  function go(n: 1 | 2 | 3) { step = n; phase = "idle"; render(); }

  function showError(message: string) {
    const el = $("[data-w-err]");
    el.textContent = message;
    el.hidden = !message;
  }
  function paintButton() {
    const busy = phase === "saving" || phase === "connecting";
    const b = $<HTMLButtonElement>("[data-w-connect]");
    b.disabled = busy;
    b.textContent = busy ? "연결하는 중…" : "연결하고 다음";
  }

  async function connect() {
    if (phase === "saving" || phase === "connecting") return;
    phase = "saving";
    showError("");
    paintButton();
    const r = await opts.saveServer($<HTMLInputElement>("[data-w-url]").value, $<HTMLInputElement>("[data-w-token]").value)
      .catch(() => ({ error: "서버 설정을 저장하지 못했습니다" }));
    if (r?.error) { phase = "idle"; showError(r.error); paintButton(); return; }
    phase = "connecting";
    update();
  }

  function update() {
    if (step !== 1 || (phase !== "connecting" && phase !== "failed")) return;
    const s = opts.state();
    if (!s) return;
    const r = connectOutcome(s.conn, s.connError);
    if (r.kind === "ok") return go(2);
    if (r.kind === "wait") return;
    phase = "failed";
    showError(r.message);
    paintButton();
  }

  function render() {
    if (step === 1) {
      host.innerHTML = `${head()}
        <form class="ibg-form settings-form" data-w-form>
          <label><span>서버 주소</span><input type="url" data-w-url placeholder="https://…" autocomplete="off" /></label>
          <label><span>토큰</span><input type="password" data-w-token placeholder="받은 토큰을 붙여 넣으세요" autocomplete="off" /></label>
          <p class="ibg-err" role="alert" data-w-err hidden></p>
          <section class="ibg-box"><h2>주소와 토큰이 없나요?</h2><p>팀에서 수신함 서버를 관리하는 사람에게 받습니다. 아래 문장을 복사해 보내세요.</p>
            <div class="ibg-quote"><span>${REQUEST_TEXT}</span><button type="button" class="ghost" data-w-copy>${icons.copy(12)}복사</button></div></section>
          ${NO_SERVER}
          <div class="ibg-row ibg-row-end"><small>사내 서버라면 사내망이나 VPN을 먼저 켜세요.</small>
            <button type="button" class="ghost" data-w-all>전체 설정 보기</button><button type="submit" class="primary" data-w-connect>연결하고 다음</button></div>
        </form>`;
      $<HTMLFormElement>("[data-w-form]").onsubmit = (e) => { e.preventDefault(); void connect(); };
      // 주소는 서버 쪽에서 확인하고 한국어로 알려 준다(브라우저 기본 말풍선을 쓰지 않는다)
      $<HTMLFormElement>("[data-w-form]").noValidate = true;
      $("[data-w-copy]").onclick = () => void copy(REQUEST_TEXT);
      $("[data-w-all]").onclick = opts.showAll;
      $("[data-ibg-server]").onclick = opts.makeServer;
      return;
    }
    if (step === 2) {
      const s = opts.state();
      const picked = new Set<C>(s?.channels ?? []);
      host.innerHTML = `${head()}
        <div class="ibg-form settings-form">
          <p class="ibg-ok" role="status">${icons.check(14)}${s?.conn === "hidden" ? "서버 설정을 저장했습니다" : "서버에 연결됐습니다"}</p>
          <label><span>내 이름 <small>— 팀원에게 보이는 이름</small></span><input type="text" data-w-name maxlength="30" placeholder="예: 홍길동(AOS)" /></label>
          <fieldset class="ib-field"><legend>어떤 작업을 받을까요? <small>— 여러 개 고를 수 있습니다</small></legend><div class="ib-set-chs">${opts.channels.map((c) =>
            `<button type="button" class="ib-send-ch ib-send-ch-${c.id}" data-w-ch="${c.id}"><b><i class="ib-dot ib-dot-${c.id}"></i>${c.id}</b><small>${c.label}</small></button>`).join("")}</div></fieldset>
          <div class="ibg-row ibg-row-end"><small data-w-need></small><button type="button" class="primary" data-w-next>다음</button></div>
        </div>`;
      const name = $<HTMLInputElement>("[data-w-name]");
      name.value = s?.name ?? "";
      const paint = () => {
        host.querySelectorAll<HTMLButtonElement>("[data-w-ch]").forEach((b) => {
          const on = picked.has(b.dataset.wCh as C);
          b.classList.toggle("on", on);
          b.setAttribute("aria-pressed", String(on));
        });
        const need = !name.value.trim() ? "이름을 적어 주세요" : !picked.size ? "채널을 하나 이상 골라 주세요" : "";
        $("[data-w-need]").textContent = need;
        $<HTMLButtonElement>("[data-w-next]").disabled = !!need;
      };
      name.oninput = paint;
      host.querySelectorAll<HTMLButtonElement>("[data-w-ch]").forEach((b) => {
        b.onclick = () => { const c = b.dataset.wCh as C; picked.has(c) ? picked.delete(c) : picked.add(c); paint(); };
      });
      $("[data-w-next]").onclick = () => {
        // 저장 응답은 목록을 다 읽은 뒤에 온다. 기다리지 않고 넘어간다.
        opts.savePrefs({ name: name.value.trim(), channels: opts.channels.map((c) => c.id).filter((c) => picked.has(c)) })
          .catch(() => showToast("이름과 채널을 저장하지 못했습니다", "error"));
        go(3);
      };
      paint();
      name.focus();
      return;
    }
    host.innerHTML = `${head()}
      <div class="ibg-form">
        <div class="ibg-head"><h2>이제 지시서를 받을 수 있습니다</h2><p>지시서가 오면 아래 순서로 처리합니다.</p></div>
        ${flowHtml()}
        <section class="ibg-box ibg-later"><h2>필요하면 나중에 설정하세요</h2>
          <div><span><b>팀원 초대</b><small>서버 주소가 담긴 초대 문장을 보냅니다</small></span><button type="button" class="ghost" data-w-invite>초대하기</button></div>
          <div><span><b>답할 폴더</b><small>다른 팀의 질문에 이 PC가 폴더 코드를 읽고 답합니다</small></span><button type="button" class="ghost" data-w-folder>${icons.folderPlus(13)}폴더 추가</button></div>
          <div><span><b>알림, 숨김, 앞에 붙일 문장</b><small>이 화면에서 언제든 바꿀 수 있습니다</small></span><button type="button" class="ghost" data-w-all>전체 설정 보기</button></div></section>
        <div class="ibg-row ibg-row-end"><button type="button" class="ghost" data-w-usage>팀 사용법 보기</button><button type="button" class="primary" data-w-open>수신함 열기</button></div>
      </div>`;
    $("[data-w-invite]").onclick = opts.invite;
    $("[data-w-folder]").onclick = opts.addFolder;
    $("[data-w-all]").onclick = opts.showAll;
    $("[data-w-usage]").onclick = openUsage;
    $("[data-w-open]").onclick = opts.openInbox;
  }

  render();
  return {
    update,
    setUrl(url) {
      const el = host.querySelector<HTMLInputElement>("[data-w-url]");
      if (el) el.value = url;
    },
  };
}
