# Drift 팀 수신함 서버

Drift 수신함이 붙는 작은 서버입니다. 지시서, 처리 기록, 질문·답을 폴더 하나에 저장하고 3일이 지나면 지웁니다.

지시서를 읽을 때도 토큰을 확인합니다. 읽기에 토큰을 보내지 않는 Drift 0.72.0 이하에서는 연결은 되지만 목록을 읽지 못합니다.

## 실행

이 폴더에서 실행합니다. Docker가 필요합니다. 저장소를 받지 않고 설치하려면 Drift의 수신함 › 서버 만들기에 나오는 명령을 쓰세요.

**Tailscale 또는 사내망**: `BIND`에 팀원이 접속할 수 있는 이 서버의 IP를 넣습니다.

```bash
BIND=100.x.y.z docker compose up -d --build
```

Drift에 넣을 주소는 `http://100.x.y.z:8787`입니다. 이 방식은 서버 자체로는 암호화하지 않으므로 Tailscale이나 믿을 수 있는 사내망에서만 쓰고, 인터넷에 열지 마세요.

**도메인 + HTTPS**: 도메인을 서버 IP에 연결하고 80, 443 포트를 연 뒤 실행합니다. 인증서는 Caddy가 자동으로 받습니다.

```bash
DOMAIN=inbox.example.com docker compose --profile https up -d --build
```

Drift에 넣을 주소는 `https://inbox.example.com`입니다.

## 토큰

처음 켤 때 자동으로 만들어집니다.

```bash
docker compose exec inbox cat /data/token
```

토큰이 있으면 누구나 지시서를 읽고 보낼 수 있습니다. 토큰을 바꾸려면 파일을 지우고 다시 시작합니다.

```bash
docker compose exec inbox rm /data/token && docker compose restart inbox
```

## 설정

| 환경변수 | 기본값 | 내용 |
| --- | --- | --- |
| `INBOX_TOKEN` | 자동 생성 | 직접 정할 토큰 (16자 이상) |
| `DATA_DIR` | `./data` (Docker는 `/data`) | 저장 폴더 |
| `PORT` | `8787` | 포트 |
| `HOST` | `0.0.0.0` | 받을 주소 |

Docker 없이 실행하려면 Node.js 22.18 이상에서 `npm install && npm start`를 실행합니다.

채널은 Drift와 같은 `aos`, `ios`, `web`, `back`입니다.
