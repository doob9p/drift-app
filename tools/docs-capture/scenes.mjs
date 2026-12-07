// Scenes: dummy data + UI steps → one PNG each. Keep all values fictional.
const claudeTui = (task, lines) =>
  `\x1b[38;5;173m✻\x1b[0m \x1b[1mClaude Code\x1b[0m\r\n\r\n\x1b[36m>\x1b[0m ${task}\r\n\r\n` + lines.join("\r\n") + "\r\n";
const cc = (id, title, cwd, x, y, w, h, z, status) => ({ id, kind: "claude", tabId: "x", title, cwd, sessionId: "s-" + id, agentStatus: status, x, y, w, h, z });

export const scenes = {
  board: { file: "board", arrange: true },
  claude: {
    file: "claude-cards",
    arrange: true,
    scene: {
      board: { cards: [
        { id: "t0", kind: "terminal", tabId: "x", minimized: false, title: "local · ~/proj/web-app", cwd: "/Users/demo/proj/web-app", x: 100, y: 900, w: 400, h: 240, z: 0 },
        cc("k1", "web-app", "/Users/demo/proj/web-app", 100, 100, 520, 330, 1, "running"),
        cc("k2", "api-server", "/Users/demo/proj/api-server", 700, 100, 520, 330, 2, "waiting"),
        cc("k3", "docs", "/Users/demo/proj/docs", 100, 480, 520, 330, 3, "done"),
      ], camera: { x: 0, y: 0, zoom: 1 } },
      termScripts: {
        c1: claudeTui("Add validation to the login form", ["\x1b[90m● Read(src/components/LoginForm.tsx)\x1b[0m", "\x1b[90m● Update(src/components/LoginForm.tsx)\x1b[0m", "  \x1b[32m+ 이메일 형식과 비밀번호 길이를 검사합니다\x1b[0m"]),
        c2: claudeTui("Find why the payment API times out", ["\x1b[90m● Grep(\"timeout\" in src/)\x1b[0m", "", "The retry interval is fixed, so bursts pile up.", "\x1b[33m? Switch to exponential backoff? (y/n)\x1b[0m"]),
        c3: claudeTui("Tidy the README install section", ["\x1b[32m✓ README.md updated\x1b[0m", "\x1b[90m  3 files changed, +24 −9\x1b[0m"]),
      },
    },
    after: [
      ["onClaudeUsage", { cardId: "k1", contextPercent: 42, costUsd: 0.31, linesAdded: 38, linesRemoved: 4, modelLabel: "Sonnet", updatedAt: Date.now() }],
      ["onClaudeUsage", { cardId: "k2", contextPercent: 71, costUsd: 1.12, linesAdded: 12, linesRemoved: 3, modelLabel: "Opus", updatedAt: Date.now() }],
      ["onClaudeUsage", { cardId: "k3", contextPercent: 18, costUsd: 0.08, linesAdded: 24, linesRemoved: 9, modelLabel: "Sonnet", updatedAt: Date.now() }],
      ["onClaudeHook", { cardId: "k1", event: "PreToolUse", status: "running" }],
      ["onClaudeHook", { cardId: "k2", event: "Notification", status: "waiting" }],
      ["onClaudeHook", { cardId: "k3", event: "Stop", status: "done" }],
    ],
  },
};

const clickRail = (label) => async (p) => {
  await p.evaluate((l) => [...document.querySelectorAll(".rail-btn")].find((b) => (b.title || b.getAttribute("aria-label") || "").trim() === l)?.click(), label);
  await new Promise((r) => setTimeout(r, 1200));
};
const now = Date.now();
const ago = (m) => now - m * 60000;
const E = (id, title, from, m, chs, text, unread = true, handled = null) => ({ id, title, from, bundle: null, direct: true, at: ago(m), chs, unread, handled, parts: chs.map((ch) => ({ ch, name: id + ".md", mtime: new Date(ago(m)).toISOString(), title, text })) });
scenes.inbox = {
  file: "inbox",
  arrange: true,
  scene: { inbox: {
    conn: "online", connError: null, server: { source: "saved", url: "https://inbox.example.com", tokenSaved: true, version: "1.0" },
    prefs: { name: "민지", channels: ["web", "back"], prefix: "", notify: true, badge: true, hidden: false, answerFolders: [], lastCwdByChannel: {} },
    entries: [
      E("e1", "로그인 API 응답에 refreshToken 필드 추가", "지훈", 12, ["back"], "## 요청\n`POST /auth/login` 응답에 `refreshToken`을 포함해 주세요.\n\n- 만료: 14일\n- 기존 필드는 유지"),
      E("e2", "결제 화면 모바일 레이아웃 깨짐", "서연", 55, ["web"], "## 증상\n360px 이하에서 결제 버튼이 잘립니다.", true),
      E("e3", "릴리스 노트 문구 검토", "지훈", 240, ["web", "back"], "v1.4.0 릴리스 노트 초안입니다.", false, { by: "민지", how: "Claude 카드", at: ago(200) }),
    ],
    presence: [
      { id: "p1", name: "민지", mine: true, version: "0.2.1", channels: ["web", "back"], answers: [], state: "idle" },
      { id: "p2", name: "지훈", mine: false, version: "0.2.1", channels: ["back"], answers: ["back"], state: "working" },
      { id: "p3", name: "서연", mine: false, version: "0.2.0", channels: ["web"], answers: [], state: "idle" },
    ],
    loading: false, listError: null, checkedAt: now, qa: [], qaError: null, sent: [],
  } },
  steps: [clickRail("수신함")],
};
const note = (id, title, date, kind, body, folderId = null) => ({ meta: { id, title, date, kind, folderId, createdAt: date + "T09:00:00Z", updatedAt: date + "T18:00:00Z" }, body });
scenes.memo = {
  file: "memo",
  arrange: true,
  scene: {
    folders: [{ id: "f1", name: "일일보고", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }, { id: "f2", name: "주간보고", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }],
    notes: [
      note("n1", "2026-12-07 일일보고", "2026-12-07", "summary", "## 오늘 한 일\n- 결제 API 타임아웃 원인 분석 및 수정\n- 로그인 폼 검증 로직 추가\n- 소개 페이지 문구 정리\n\n## 이슈\n- 스테이징 배포 지연 (인프라 확인 중)", "f1"),
      note("n2", "2026-12-04 일일보고", "2026-12-04", "summary", "## 오늘 한 일\n- 메모 검색 기능 테스트", "f1"),
      note("n3", "12월 1주차 주간보고", "2026-12-05", "summary", "## 이번 주\n- 결제 모듈 리팩터링\n- 수신함 연동", "f2"),
      note("n4", "아이디어 메모", "2026-12-03", "memo", "카드 단축키 정리해서 문서에 추가하기"),
    ],
  },
  steps: [clickRail("저널"), async (p) => { await p.evaluate(() => [...document.querySelectorAll("#journal-list *, .journal-list *, [class*=journal] *")].find((e) => e.children.length === 0 && e.textContent.trim() === "2026-12-07 일일보고")?.click()); await new Promise((r) => setTimeout(r, 1200)); }],
};

scenes.shortcuts = {
  file: "shortcuts",
  arrange: true,
  steps: [async (p) => { await p.evaluate(() => window.__emit("onShortcut", { action: "keyboard-shortcuts" })); await new Promise((r) => setTimeout(r, 800)); }],
};
scenes.settings = { file: "settings", arrange: true, steps: [clickRail("Settings")] };
