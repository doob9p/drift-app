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
        c1: claudeTui("Add validation to the login form", ["\x1b[90m● Read(src/components/LoginForm.tsx)\x1b[0m", "\x1b[90m● Update(src/components/LoginForm.tsx)\x1b[0m", "  \x1b[32m+ Validate email format and password length\x1b[0m"]),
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
scenes.settings = { file: "settings", arrange: true, clip: { x: 420, y: 365, width: 760, height: 235 }, steps: [clickRail("Settings")] };

// ---- Added for 0.4 – 0.17 features ----
const clickNav = (nav) => async (p) => {
  await p.evaluate((n) => document.querySelector(`.rail-btn[data-nav="${n}"]`)?.click(), nav);
  await new Promise((r) => setTimeout(r, 1200));
};
const wait = (ms) => async () => new Promise((r) => setTimeout(r, ms));

// PDF card linked to a Claude card, with Claude's notes boxed on the page.
scenes.pdf = {
  file: "pdf-card",
  arrange: true,
  scene: {
    board: {
      cards: [
        { id: "t0", kind: "terminal", tabId: "x", minimized: false, title: "local · ~/proj/report", cwd: "/Users/demo/proj/report", x: 100, y: 900, w: 400, h: 240, z: 0 },
        { id: "pk", kind: "claude", tabId: "x", title: "report-review", cwd: "/Users/demo/proj/report", sessionId: "s-pk", agentStatus: "running", x: 780, y: 160, w: 520, h: 420, z: 2 },
        {
          id: "pdf1", kind: "pdf", path: "/Users/demo/Documents/q4-report.pdf", title: "q4-report.pdf", sourceCardId: "pk", x: 100, y: 60, w: 600, h: 680, z: 1, sidebar: true,
          notes: [
            { id: "n1", page: 1, source: "claude", note: "전환율이 2.9% → 3.4%로 오른 핵심 근거입니다", box: { x: 0.08, y: 0.4, w: 0.84, h: 0.1 } },
            { id: "n2", page: 2, source: "claude", note: "일정 지연 리스크: 가장 먼저 확인할 항목", box: { x: 0.08, y: 0.2, w: 0.84, h: 0.08 } },
          ],
        },
      ],
      camera: { x: 0, y: 0, zoom: 1 },
    },
    termScripts: { c1: claudeTui("List only the risks in this report", ["\x1b[90m● pdf_view(page 2)\x1b[0m", "", "Found 3 risks and marked them on page 2.", "\x1b[90m● pdf_annotate(2 notes)\x1b[0m"]) },
  },
  after: [
    ["onClaudeUsage", { cardId: "pk", contextPercent: 34, costUsd: 0.22, linesAdded: 0, linesRemoved: 0, modelLabel: "Sonnet", updatedAt: Date.now() }],
    ["onClaudeHook", { cardId: "pk", event: "PreToolUse", status: "running" }],
  ],
  steps: [wait(2500)],
};

// Git drawer
const H = (n) => n.toString(16).padStart(40, "0");
const gc = (n, parents, minAgo, author, subject, refs = [], claude = false) => ({ hash: H(n), parents: parents.map(H), at: Date.now() - minAgo * 60000, author, subject, refs, claude });
const gitGraph = {
  root: "/Users/demo/proj/web-app", defaultBranch: "main", remotes: ["origin"], truncated: false,
  worktrees: [
    { path: "/Users/demo/proj/web-app", branch: "main", head: H(10), changes: 2, main: true },
    { path: "/Users/demo/proj/web-app-login", branch: "feat/login-validation", head: H(8), changes: 0, main: false },
  ],
  commits: [
    gc(10, [9], 6, "민지", "결제 재시도에 지수 백오프 적용", ["HEAD -> main", "origin/main"], true),
    gc(8, [7], 25, "민지", "로그인 폼 이메일 검증 추가", ["feat/login-validation"], true),
    gc(9, [6], 48, "지훈", "릴리스 노트 문구 수정"),
    gc(7, [5], 70, "민지", "비밀번호 길이 검사", [], true),
    gc(6, [4, 3], 200, "민지", "Merge branch 'fix/mobile-checkout'"),
    gc(5, [4], 260, "민지", "README 설치 섹션 정리", [], true),
    gc(3, [2], 300, "서연", "모바일 결제 버튼 잘림 수정", ["fix/mobile-checkout"]),
    gc(4, [2], 420, "지훈", "수신함 연동 테스트 추가"),
    gc(2, [1], 1500, "민지", "결제 모듈 리팩터링", [], true),
    gc(1, [], 2900, "민지", "초기 설정", ["tag: v1.3.0"]),
  ],
};
scenes.git = {
  file: "git-drawer",
  arrange: true,
  scene: {
    claudeProjects: [{ path: "/Users/demo/proj/web-app", branch: "main", ahead: 2, behind: 0, changes: 2, upstream: true, trusted: true, listedInClaude: true }],
    gitGraph,
    gitPrs: { "feat/login-validation": { number: 128, title: "로그인 폼 검증", url: "https://github.com/example/web-app/pull/128", state: "OPEN", ci: "success", draft: false } },
    board: { cards: [
      { id: "t0", kind: "terminal", tabId: "x", minimized: false, title: "local · ~/proj/web-app", cwd: "/Users/demo/proj/web-app", x: 100, y: 900, w: 400, h: 240, z: 0 },
      { id: "k1", kind: "claude", tabId: "x", title: "web-app", cwd: "/Users/demo/proj/web-app", sessionId: "s-k1", agentStatus: "running", x: 100, y: 120, w: 520, h: 330, z: 1 },
      { id: "k2", kind: "claude", tabId: "x", title: "login", cwd: "/Users/demo/proj/web-app-login", sessionId: "s-k2", agentStatus: "done", x: 100, y: 500, w: 520, h: 330, z: 2 },
    ], camera: { x: 0, y: 0, zoom: 1 } },
    termScripts: {
      c1: claudeTui("Add exponential backoff to payment retries", ["\x1b[90m● Update(src/payment/retry.ts)\x1b[0m", "\x1b[32m✓ Committed: exponential backoff for retries\x1b[0m"]),
      c2: claudeTui("Add email validation to the login form", ["\x1b[32m✓ Opened PR #128\x1b[0m"]),
    },
  },
  steps: [
    clickNav("projects"),
    async (p) => {
      await p.evaluate(() => (document.querySelector(".claude-proj-action[aria-label*='it']:not([aria-label*='MCP'])"))?.click());
      await new Promise((r) => setTimeout(r, 2000));
    },
  ],
};

// Agents tab
const AT = Date.now();
scenes.agents = {
  file: "agents",
  arrange: true,
  scene: {
    agents: {
      configured: true, url: "https://drift-relay.example.workers.dev", intervals: { a1: 5, a2: 5, a3: 10 },
      roles: { a1: "메일·일정 정리", a2: "리서치와 요약", a3: "결제·구독 확인" },
      agents: [
        { id: "a1", name: "Pickle", createdAt: AT - 9e8, lastSeenAt: AT - 60000 },
        { id: "a2", name: "Vooy", createdAt: AT - 9e8, lastSeenAt: AT - 120000 },
        { id: "a3", name: "Cue", createdAt: AT - 9e8, lastSeenAt: AT - 400000 },
      ],
      rooms: [
        { id: "r1", title: "이번 주 구독 결제 정리", team: true, createdAt: AT - 3e6, updatedAt: AT - 120000 },
        { id: "r2", title: "경쟁사 가격표 요약", team: false, createdAt: AT - 9e6, updatedAt: AT - 3e6 },
      ],
      jobs: [], error: null, lastSyncAt: AT,
    },
    agentRooms: {
      r1: {
        room: { id: "r1", title: "이번 주 구독 결제 정리", team: true, createdAt: AT - 3e6, updatedAt: AT - 120000 },
        jobs: [],
        messages: [
          { id: "m1", roomId: "r1", author: "me", kind: "text", text: "이번 주 구독 결제 내역을 모아서 정리해줘", targets: ["lead"], jobId: null, attach: null, createdAt: AT - 3e6 },
          { id: "m2", roomId: "r1", author: "lead", kind: "text", text: "Cue가 결제 내역을 모으고, Vooy가 요약하도록 나눴어요.", targets: [], jobId: null, attach: null, createdAt: AT - 2.9e6 },
          { id: "m3", roomId: "r1", author: "a3", kind: "text", text: "구독 4건, 합계 48,500원이에요. 다음 달 갱신은 2건입니다.", targets: [], jobId: null, attach: null, createdAt: AT - 2e6 },
          { id: "m4", roomId: "r1", author: "a2", kind: "text", text: "정리했어요. 사용 빈도가 낮은 구독 1건은 해지를 고려해 볼 만합니다.", targets: [], jobId: null, attach: null, createdAt: AT - 120000 },
        ],
      },
    },
  },
  steps: [clickNav("agents"), async (p) => { await p.evaluate(() => document.querySelector("#ag-rooms li .au-main")?.click()); await new Promise((r) => setTimeout(r, 1500)); }],
};

scenes.permissions = {
  file: "permissions",
  arrange: true,
  clip: { x: 420, y: 365, width: 760, height: 235 },
  scene: { permissions: { supported: true, screen: true, accessibility: false } },
  steps: [clickRail("Settings"), async (p) => { await p.evaluate(() => [...document.querySelectorAll("button, [role=tab], li")].find((e) => e.textContent.trim() === "권한")?.click()); await new Promise((r) => setTimeout(r, 1000)); }],
};

// Landing / README hero images (2560x1600 = 1280x800 @2x).
const heroBoard = {
  cards: [
    { id: "t0", kind: "terminal", tabId: "x", minimized: false, title: "local · ~/proj/web-app", cwd: "/Users/demo/proj/web-app", x: 60, y: 560, w: 360, h: 220, z: 0 },
    cc("k1", "web-app", "/Users/demo/proj/web-app", 60, 60, 440, 280, 1, "running"),
    cc("k2", "api-server", "/Users/demo/proj/api-server", 540, 60, 440, 280, 2, "waiting"),
    cc("k3", "docs", "/Users/demo/proj/docs", 540, 400, 440, 280, 3, "done"),
  ],
  camera: { x: 0, y: 0, zoom: 1 },
};
const heroTerm = { termScripts: scenes.claude.scene.termScripts };
const heroAfter = scenes.claude.after;
scenes.heroBoard = { file: "screenshot-board", viewport: { width: 1280, height: 800 }, arrange: true, scene: { board: heroBoard, ...heroTerm }, after: heroAfter };
scenes.heroSnow = { file: "screenshot-snow", viewport: { width: 1280, height: 800 }, arrange: true, scene: { board: heroBoard, ...heroTerm, settings: { christmasTheme: true } }, after: heroAfter, steps: [wait(9000)] };
