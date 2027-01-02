<p align="center">
  <img src="docs/assets/readme-banner.png" alt="Drift" width="520" />
</p>

<p align="center">
  <strong>보드 위에 터미널과 Claude Code 세션을 펼쳐 두고 같이 일하세요.</strong>
</p>

<p align="center">
  <a href="https://github.com/doob9p/drift-app/releases/latest">Download</a>
  ·
  <a href="https://doob9p.github.io/drift-app/">Website</a>
  ·
  <a href="https://doob9p.github.io/drift-app/guide/">Guide</a>
  ·
  <a href="https://github.com/doob9p/drift-app/releases/latest">Releases</a>
</p>

---

**Drift**는 로컬·SSH 터미널, Claude Code·Codex·Gemini 세션, PDF, 웹 페이지를 카드로 펼쳐 두는 데스크톱 앱입니다. 여러 세션을 보드 하나에서 지켜보고, 팀 수신함·메모·회의 기록까지 한곳에서 다룹니다.

## Features

- **보드 터미널 · Claude Code 카드** — 세션을 카드로 펼치고 타일·정렬로 배치. 실행 상태, 컨텍스트·비용을 보여 주고, Claude의 질문과 권한 요청에 버튼으로 답합니다. 같은 파일을 여러 세션이 고치면 경고하고 나란히 비교합니다
- **서브 에이전트** — **+ 서브**로 일을 나눠 맡을 Claude 카드를 열고 결과를 돌려받습니다
- **Codex · Gemini 카드** — 다른 에이전트 CLI도 같은 보드에서 상태 표시, 알림, 이어하기까지. 같은 과제를 여럿에게 맡겨 결과를 고릅니다
- **파일 · 에디터 · 변경** — 파일과 내용 검색, 코드 편집, 마크다운 미리보기, 스테이지·커밋·머지 충돌 해결. 설치된 Cursor·VS Code 등에서 열기
- **PDF 카드** — PDF를 보드에 끌어 놓아 열고(200MB까지) Claude와 같이 읽습니다. 그리기와 메모, 본문 위치 찾기, 이미지 PDF 문자 인식, 이전 버전과 비교를 지원합니다
- **3D 카드** — 말로 부탁하면 Claude가 3D 모델을 만들고 고칩니다. 외부 AI 서비스 없이 동작하고 GLB로 내보냅니다
- **Git 서랍** — 커밋 그래프, 브랜치별 작업 중인 Claude 카드, Claude가 만든 커밋, PR·CI 상태, 커밋별 diff와 그 커밋을 만든 대화
- **Claude의 도구** — 웹 카드 제어, iPhone Mirroring 같은 다른 앱 조작(앱별 허용), 다른 세션과 메시지 주고받기
- **Flows** — 로컬·SSH 명령, 파일 전송, 승인을 단계로 저장해 실행. Claude와 대화로 만들고, 작업이 끝나면 다음 Flow를 제안합니다
- **자동화** — 정해진 요일·시각에 Claude 카드를 열어 프롬프트나 스킬을 실행. 놓친 실행은 자동으로 돌리지 않고 알림으로 알려 줍니다
- **로컬 · SSH 셸** — 로컬은 iTerm에 가까운 PATH·히스토리, SSH는 호스트 폴더로 묶어 두고 바로 전환
- **단축키** — **Help → Keyboard Shortcuts** (`⌘⇧/` / `Ctrl+Shift+/`)로 전체 단축키 확인
- **팀 수신함** — 작업 지시서를 주고받고 Claude 카드에 끌어 놓아 실행, 질문·답변 채널
- **메모** — 폴더로 정리하는 저널, 검색, Claude로 하루·한 주 요약
- **회의 기록** — 마이크와 시스템 소리 녹음, 이 컴퓨터에서 처리하는 받아쓰기, Claude 요약
- **왼쪽 탭 정리** — 탭을 꾹 눌러 끌어 순서를 바꾸고, 덜 쓰는 탭은 **…** 메뉴로 모읍니다
- **자동 업데이트** — GitHub Releases 기반. 설정에서 버전 확인·업데이트 가능 (패키지 빌드)

시즌 테마(눈·단풍·벚꽃·비·반딧불)를 보드에 켤 수 있습니다. 눈은 Option 드래그로 굴리고, 비 테마에서는 Option을 누르면 우산으로 빗줄기를 가릴 수 있습니다.

<p align="center">
  <img src="docs/assets/screenshot-board.png" alt="Drift board with local, SSH, and agent cards" width="720" />
</p>

<p align="center">
  <img src="docs/assets/screenshot-snow.png" alt="Christmas theme snow pile and roll on the board" width="720" />
</p>

> 스크린샷은 문서용 데모 UI입니다. 호스트·IP·경로는 예시 값입니다.

## Download

| Platform | 파일 |
| --- | --- |
| macOS (Apple Silicon) | `Drift-*-mac-arm64.dmg` |
| Windows x64 | `Drift-*-win-x64.exe` |

최신 빌드: [Releases](https://github.com/doob9p/drift-app/releases/latest)

> 서명되지 않은 빌드라 macOS Gatekeeper / Windows SmartScreen 안내가 보일 수 있습니다. 시스템 설정에서 허용하면 실행됩니다.

## Guide

사용법은 [가이드](https://doob9p.github.io/drift-app/guide/)에 있습니다. 소스는 `docs-src/`(VitePress)이고, 빌드 결과는 `docs/guide/`에 커밋합니다.

```bash
cd docs-src && npm install && npm run build   # → docs/guide
```

가이드 스크린샷은 실제 렌더러를 가짜 데이터로 띄워 찍습니다 (`tools/docs-capture`).

```bash
cd tools/docs-capture && npm install
../../node_modules/.bin/vite --config vite.config.mjs   # 다른 터미널에서
node capture.mjs all ../../docs-src/public/img
```

## Develop

```bash
cd drift-app
npm install          # also rebuilds node-pty for Electron
npm run dev
```

로컬 터미널이 `posix_spawnp`(macOS) 또는 native module 오류로 실패하면:

```bash
npm run rebuild:native
```

> Repo folder: `drift-app`. npm packages: `@drift/*`.

## Release

`electron-builder` + `electron-updater` → **GitHub Releases**. `scripts/release.mjs`가 macOS와 Windows를 한 번에 올립니다.

1. [`apps/desktop/package.json`](apps/desktop/package.json) 과 루트 `package.json`의 `"version"` 올리기 (기능 추가는 `0.x.0`, 수정은 `0.x.y`)
2. 커밋하고 `main`에 push
3. `GH_TOKEN=... npm run release` (한 플랫폼만: `npm run release -- mac` / `-- win`)

스크립트는 먼저 **초안** 릴리스를 만들고, 플랫폼별로 빌드·업로드한 뒤, 필요한 파일이 모두 있는지 확인하고 공개합니다. 공개 후 `latest-mac.yml` / `latest.yml`이 새 버전을 가리키는지도 확인합니다. 중간에 실패하면 초안이 남으니 같은 명령을 다시 실행하면 이어서 진행합니다. 커밋하지 않은 변경이 있거나 HEAD가 `origin/main`이 아니면 실행되지 않습니다.

포함되어야 하는 산출물:

- `Drift-*-mac-*.dmg` (설치), `Drift-*-mac-*.zip` (자동 업데이트), `latest-mac.yml`
- `Drift-*-win-*.exe`, `Drift-*-win-*.zip`, `latest.yml`

macOS는 Apple Developer ID 서명·공증 없이 배포됩니다 (`identity: null`).

Windows만 따로 올려야 하면 태그 `v*` push 또는 Actions → **Release Windows** → Run workflow ([`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml))를 쓸 수도 있습니다. Windows 로컬 빌드는 `npm ci && npm run dist:win` 입니다 (`node-pty` 때문에 Windows에서 빌드).

패키지 앱은 실행 시(및 주기적으로) 업데이트를 확인합니다. 새 버전이 있으면 스플래시에서 **나중에** / **업데이트** → 다운로드 → **다시 시작하여 설치** 흐름으로 이어집니다. **설정 → 버전**에서도 현재 버전을 보고 업데이트를 확인할 수 있습니다.

## Notes

- SSH는 암호화된 비밀번호 및/또는 키를 저장할 수 있습니다. 호스트 폴더로 묶을 수 있고, 비밀번호는 `sessions.json`에 들어가지 않습니다. Windows 빌드는 portable OpenSSH를 포함합니다.
- Dev 모드 (`npm run dev`)에서는 업데이트 확인을 하지 않습니다.

## License

Drift는 [GPL-3.0](LICENSE)으로 공개된 오픈소스입니다. 누구나 쓰고 고칠 수 있고, 수정한 버전을 배포할 때는 소스도 같은 라이선스로 공개해야 합니다. 함께 들어가는 외부 구성 요소의 라이선스는 [third-party/NOTICES.md](third-party/NOTICES.md)에 있습니다.
