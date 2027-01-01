// 팀 수신함 서버 만들기(어디에 둘지 → 어떻게 접속할지 → 설치) 창과 팀원 초대 창.
// 이미지는 따로 배포하지 않는다. 사용자의 서버가 공개 저장소의 packages/inbox-server 로 직접 만든다.
import { copyText } from "./clipboard.js";
import { icons } from "./icons.js";
import { showToast } from "./toast.js";

export const SERVER_IMAGE = "drift-inbox-server";
export const BUILD_COMMAND = `docker build -t ${SERVER_IMAGE} "https://github.com/doob9p/drift-app.git#main:packages/inbox-server"`;
export const TOKEN_COMMAND = "docker exec drift-inbox cat /data/token";

export type Place = "linux" | "cloud" | "corp";
export type Access = "tailscale" | "domain" | "lan";

const PLACES: Array<{ id: Place; title: string; sub: string; needs: string[]; access: Access[] }> = [
  { id: "linux", title: "개인 리눅스 서버", sub: "집 서버, 미니 PC, 임대 서버", access: ["tailscale", "domain"],
    needs: ["SSH로 접속할 수 있고 늘 켜져 있는 리눅스 서버", "서버에 설치된 Docker와 git"] },
  { id: "cloud", title: "클라우드", sub: "AWS, Google Cloud, Oracle Cloud 등", access: ["domain", "tailscale"],
    needs: ["작은 리눅스 서버(VM)와 SSH 키", "서버에 설치된 Docker와 git"] },
  { id: "corp", title: "사내 서버", sub: "회사 안에서만 쓸 때", access: ["lan"],
    needs: ["Docker와 git이 있고 GitHub에 접속되는 사내 서버", "서버 담당자의 설치 승인"] },
];
const ACCESS: Record<Access, { title: string; sub: string; address: string }> = {
  tailscale: { title: "Tailscale", sub: "도메인이 없어도 되고 수신함을 인터넷에 열지 않습니다. 서버와 팀원 PC에 모두 Tailscale이 있어야 합니다.", address: "http://<서버의 Tailscale IP>:8787" },
  domain: { title: "도메인 + HTTPS", sub: "도메인을 서버 IP에 연결하고 방화벽에서 80, 443 포트를 엽니다. 인증서는 자동으로 받습니다.", address: "https://<도메인>" },
  lan: { title: "사내망 또는 VPN", sub: "회사 밖에서는 VPN을 켜야 연결됩니다. 인터넷에서 접속되는 서버에는 쓰지 마세요.", address: "http://<서버 주소>:8787" },
};

/** 붙여 넣은 주소에서 도메인만. 명령에 들어가므로 도메인 글자가 아니면 받지 않는다 */
export function cleanDomain(raw: string): string | null {
  const d = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return d.length <= 253 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(d) ? d : null;
}

/** 서버 터미널에 붙여 넣을 설치 명령 */
export function installCommand(access: Access, domain: string | null): string {
  const run = (net: string) => `docker run -d --name drift-inbox --restart unless-stopped ${net} -v drift-inbox:/data ${SERVER_IMAGE}`;
  if (access === "tailscale") return `${BUILD_COMMAND}\n${run(`-p "$(tailscale ip -4):8787:8787"`)}`;
  if (access === "lan") return `${BUILD_COMMAND}\n${run("-p 8787:8787")}`;
  return [
    BUILD_COMMAND,
    "docker network create drift-inbox",
    run("--network drift-inbox"),
    `docker run -d --name drift-inbox-https --restart unless-stopped --network drift-inbox -p 80:80 -p 443:443 -v drift-inbox-https:/data caddy:2-alpine caddy reverse-proxy --from ${domain ?? "내_도메인"} --to drift-inbox:8787`,
  ].join("\n");
}

/** Claude 카드에 넘길 부탁. 토큰은 대화에 남기지 않게 한다 */
export function setupPrompt(place: Place, access: Access, domain: string | null): string {
  const p = PLACES.find((x) => x.id === place)!;
  return [
    `Drift 팀 수신함 서버를 ${p.title}에 설치하려고 합니다. 접속 방법은 ${ACCESS[access].title}입니다.${domain ? ` 도메인은 ${domain}입니다.` : ""}`,
    "먼저 SSH 접속 주소를 저에게 물어보고, 서버를 바꾸는 명령은 실행하기 전에 매번 확인을 받으세요.",
    "1. 서버에 Docker와 git이 있는지, 쓸 포트가 비어 있는지 확인하고 없으면 설치 방법을 제안하세요.",
    `2. 다음 명령으로 설치하세요: ${installCommand(access, domain).replaceAll("\n", " && ")}`,
    `3. ${ACCESS[access].address.replace("<도메인>", domain ?? "<도메인>")}/healthz 가 이 컴퓨터에서 {"ok":true}로 응답하는지 확인하세요.`,
    `4. 끝나면 Drift에 넣을 서버 주소를 알려 주고, 토큰은 출력하지 말고 제가 서버에서 직접 볼 수 있게 이 명령만 알려 주세요: ${TOKEN_COMMAND}`,
  ].join("\n");
}

export function inviteText(url: string | null): string {
  return `Drift 수신함으로 작업 지시서를 주고받아요.

1. Drift에서 수신함을 열고 "연결 시작"을 누르세요.
2. 서버 주소: ${url || "(서버 주소)"}
3. 토큰은 따로 보낼게요.
4. 이름과 받을 채널을 고르면 끝입니다.`;
}

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

async function copy(text: string): Promise<void> {
  const ok = await copyText(text);
  showToast(ok ? "복사했습니다" : "복사하지 못했습니다", ok ? "ok" : "error");
}

/** 제목·본문·아래 버튼이 있는 창. 닫으면 열기 전 자리로 포커스를 돌린다 */
function openDialog(key: string, title: string): { body: HTMLElement; foot: HTMLElement; close: () => void } | null {
  if (document.querySelector(`[data-ibg-dialog="${key}"]`)) return null;
  const back = document.createElement("div");
  back.className = "ib-modal";
  back.dataset.ibgDialog = key;
  back.innerHTML = `<section class="ib-dialog ibg-dialog" role="dialog" aria-modal="true" aria-label="${title}">
      <header class="ib-dialog-head"><h2>${title}</h2><button type="button" class="icon ghost ibg-x" data-x aria-label="닫기">${icons.close(14)}</button></header>
      <div class="ib-dialog-body ibg-form"></div><footer class="ib-dialog-foot"></footer></section>`;
  const before = document.activeElement as HTMLElement | null;
  const close = () => { back.remove(); document.removeEventListener("keydown", onKey, true); before?.focus?.(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
  const x = back.querySelector("[data-x]") as HTMLButtonElement;
  x.onclick = close;
  document.body.append(back);
  x.focus();
  return { body: back.querySelector(".ib-dialog-body") as HTMLElement, foot: back.querySelector("footer") as HTMLElement, close };
}

/** startClaude: 부탁을 넣은 Claude 카드를 연다. done: 연결 화면으로 (도메인을 적었으면 주소도) */
export function openServerSetup(opts: { startClaude: (prompt: string) => void; done: (url: string | null) => void }): void {
  const d = openDialog("server", "팀 수신함 서버 만들기");
  if (!d) return;
  let place: Place = "linux";
  let access: Access = "tailscale";
  let domain: string | null = null;
  const pick = (attr: string, id: string, on: boolean, title: string, sub: string) =>
    `<button type="button" role="radio" aria-checked="${on}" class="ibg-pick${on ? " on" : ""}" ${attr}="${id}"><b>${title}</b><small>${sub}</small></button>`;

  const paintCommand = () => { (d.body.querySelector("[data-cmd]") as HTMLElement).textContent = installCommand(access, domain); };
  function render() {
    const p = PLACES.find((x) => x.id === place)!;
    d!.body.innerHTML = `
      <p class="ibg-lead">지시서를 모아 두고 팀원에게 전달하는 작은 서버입니다. 팀에서 한 명만, 늘 켜져 있는 곳에 만들면 됩니다.</p>
      <section class="ibg-sec"><h3>1. 어디에 둘까요?</h3><div class="ibg-picks" role="radiogroup" aria-label="서버를 둘 곳">${PLACES.map((x) => pick("data-place", x.id, x.id === place, x.title, x.sub)).join("")}</div>
        <p>준비할 것</p>
        <ul>${p.needs.map((n) => `<li>${n}</li>`).join("")}</ul></section>
      <section class="ibg-sec"><h3>2. 팀원은 어떻게 접속하나요?</h3><div class="ibg-picks" role="radiogroup" aria-label="접속 방법">${p.access.map((a) => pick("data-access", a, a === access, ACCESS[a].title, ACCESS[a].sub)).join("")}</div>
        ${access === "domain" ? `<label class="ibg-domain"><span>도메인</span><input type="text" data-domain placeholder="예: inbox.example.com" autocomplete="off" spellcheck="false" value="${esc(domain ?? "")}" /></label>` : ""}</section>
      <section class="ibg-sec"><h3>3. 설치</h3><p>Claude가 SSH로 접속해 설치하고 연결까지 확인합니다. 서버를 바꾸는 명령은 실행하기 전에 먼저 묻습니다.</p>
        <div><button type="button" class="primary" data-claude>${icons.bot(14)}Claude에게 설치 맡기기</button></div>
        <details><summary>직접 설치하기</summary><p>서버 터미널에 붙여 넣으세요. 공개된 Drift 소스를 받아 서버를 만들고 실행합니다.</p>
          <div class="ibg-cmd"><pre data-cmd></pre><button type="button" class="ghost" data-copy-cmd>${icons.copy(12)}복사</button></div>
          <p>토큰은 처음 켤 때 만들어집니다. 아래 명령으로 확인합니다.</p>
          <div class="ibg-cmd"><pre>${TOKEN_COMMAND}</pre><button type="button" class="ghost" data-copy-token>${icons.copy(12)}복사</button></div>
          <p>Drift에 넣을 주소: <code>${esc(ACCESS[access].address)}</code></p></details></section>`;
    paintCommand();
    d!.body.querySelectorAll<HTMLButtonElement>("[data-place]").forEach((b) => {
      b.onclick = () => { place = b.dataset.place as Place; access = PLACES.find((x) => x.id === place)!.access[0]; render(); focus(`[data-place="${place}"]`); };
    });
    d!.body.querySelectorAll<HTMLButtonElement>("[data-access]").forEach((b) => {
      b.onclick = () => { access = b.dataset.access as Access; render(); focus(`[data-access="${access}"]`); };
    });
    const input = d!.body.querySelector<HTMLInputElement>("[data-domain]");
    if (input) input.oninput = () => { domain = cleanDomain(input.value); paintCommand(); };
    const need = () => {
      if (access !== "domain" || domain) return true;
      showToast("도메인을 먼저 적어 주세요", "info", { detail: "예: inbox.example.com" });
      input?.focus();
      return false;
    };
    const used = () => (access === "domain" ? domain : null);
    (d!.body.querySelector("[data-claude]") as HTMLButtonElement).onclick = () => { if (need()) { d!.close(); opts.startClaude(setupPrompt(place, access, used())); } };
    (d!.body.querySelector("[data-copy-cmd]") as HTMLButtonElement).onclick = () => { if (need()) void copy(installCommand(access, used())); };
    (d!.body.querySelector("[data-copy-token]") as HTMLButtonElement).onclick = () => void copy(TOKEN_COMMAND);
  }
  const focus = (sel: string) => d.body.querySelector<HTMLElement>(sel)?.focus();
  d.foot.innerHTML = `<span>설치가 끝나면 주소와 토큰을 넣어 연결하세요.</span><button type="button" class="ghost" data-done>주소와 토큰 넣기</button>`;
  (d.foot.querySelector("[data-done]") as HTMLButtonElement).onclick = () => { d.close(); opts.done(access === "domain" && domain ? `https://${domain}` : null); };
  render();
}

export function openInvite(url: string | null): void {
  const d = openDialog("invite", "팀원 초대");
  if (!d) return;
  const text = inviteText(url);
  d.body.innerHTML = `
    <section class="ibg-sec"><h3>초대 문장</h3><div class="ibg-cmd"><pre class="ibg-plain">${esc(text)}</pre><button type="button" class="ghost" data-a>${icons.copy(12)}복사</button></div></section>
    <section class="ibg-sec"><h3>토큰</h3><p>토큰이 있으면 누구나 지시서를 읽고 보낼 수 있습니다. 팀원에게 직접 보내고 공개 채널에는 올리지 마세요.</p>
      <p>Drift로 만든 서버라면 서버 터미널에서 이 명령으로 확인합니다.</p>
      <div class="ibg-cmd"><pre>${TOKEN_COMMAND}</pre><button type="button" class="ghost" data-b>${icons.copy(12)}복사</button></div></section>`;
  (d.body.querySelector("[data-a]") as HTMLButtonElement).onclick = () => void copy(text);
  (d.body.querySelector("[data-b]") as HTMLButtonElement).onclick = () => void copy(TOKEN_COMMAND);
  d.foot.innerHTML = `<span></span><button type="button" class="primary">확인</button>`;
  (d.foot.querySelector("button") as HTMLButtonElement).onclick = d.close;
}
