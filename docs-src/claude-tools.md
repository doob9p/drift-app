# Claude가 쓰는 도구

Claude 카드 안의 Claude는 Drift의 도구로 보드를 함께 다룹니다.

## 웹 카드

웹 카드의 봇 아이콘을 Claude 카드로 끌어 놓으면 연결됩니다. **AI 제어**를 켜면 Claude가 페이지를 보고 누르고 입력할 수 있고, 프롬프트에 웹 카드 참조가 들어갑니다.

## PDF 카드

[PDF 카드](/pdf)를 읽고, 페이지를 열고, 바뀐 곳을 메모로 표시합니다.

## Flows

Claude가 내 [Flow](/flows)를 만들고, 목록으로 보고, 실행하고, 상태를 확인하고, 중단할 수 있습니다. Claude가 시작한 Flow는 보드에 나타나 실시간 로그를 보여 줍니다. 승인 단계는 항상 내가 누릅니다.

## 3D 모델

말로 부탁하면 [3D 카드](/model3d)를 만들고 고칩니다.

## 새 세션과 다른 세션

Claude가 보드의 다른 세션에 메시지를 보내거나 새 Claude 세션을 열 수 있습니다. 새 세션의 첫 메시지는 입력만 해 두므로 직접 읽고 보냅니다.

## 다른 Mac 앱 (macOS)

iPhone Mirroring 같은 다른 앱의 화면을 Claude가 보고 클릭·스와이프·스크롤·입력·키 조작을 할 수 있습니다.
앱마다 처음에 허용을 묻습니다. 터미널, 키체인, 시스템 설정, 비밀번호 관리자는 막혀 있습니다.
**설정 → 권한**에서 화면 기록과 손쉬운 사용 권한을 확인하고, **허용** 버튼으로 시스템 설정의 해당 페이지를 엽니다.

![권한 설정](/img/permissions.png)

접근성 트리를 내려주는 앱(노트, 파인더, 브라우저 등)은 [agent-desktop](https://github.com/vercel-labs/agent-desktop) CLI로 더 정확하게 다룹니다.
`desktop_snapshot`이 접근성 트리(macOS AX / Windows UI Automation / Linux AT-SPI)를 `ref`로 읽고, `desktop_act`가 그 `ref`를 클릭·입력·선택·스크롤합니다. 기본은 포커스를 뺏지 않는 headless 동작이고, 사용자가 확인을 요청한 경우에만 `headed`로 물리 입력을 보냅니다.
`screen_*` 도구는 그대로 남아 있어 접근성 트리가 없는 화면(iPhone Mirroring)은 예전처럼 화면을 찍어 조작합니다. 앱 허용과 차단 목록은 두 도구가 함께 씁니다.

`agent-desktop`(Apache-2.0)은 Drift에 함께 들어 있어 따로 설치할 필요가 없습니다. 개발 중에는 `npm run fetch:agent-desktop:mac`(또는 `:win`)으로 받아 두면 됩니다. 직접 설치한 버전을 쓰려면 `DRIFT_AGENT_DESKTOP_BIN` 환경변수를 지정하세요.
macOS에서는 손쉬운 사용 권한이 필요합니다: 터미널에서 `agent-desktop permissions --guide`. 설치·권한 상태는 Claude의 `desktop_status` 도구로 확인합니다.

## 보드의 움직임

Claude가 PDF나 웹 카드를 읽을 때는 연결선을 따라 Claude 쪽으로, 조작할 때는 카드 쪽으로 주황색 입자가 흐릅니다.
작업 중인 카드는 테두리를 빛이 돌고, 다른 세션으로 작업을 넘기면 두 카드 사이로 빛이 날아가며 받은 카드가 반짝입니다.
