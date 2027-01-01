import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { startInboxServer } from "./server.ts";

const dataDir = path.resolve(process.env.DATA_DIR || "./data");
const tokenFile = path.join(dataDir, "token");

/** INBOX_TOKEN 이 없으면 처음 한 번 만들어 파일에 둔다. 로그에는 남기지 않는다 */
function loadToken(): string {
  const env = process.env.INBOX_TOKEN?.trim();
  if (env) {
    if (env.length < 16) throw new Error("INBOX_TOKEN 은 16자 이상이어야 합니다");
    return env;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  try {
    const saved = fs.readFileSync(tokenFile, "utf8").trim();
    if (saved) return saved;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const made = randomBytes(24).toString("base64url");
  fs.writeFileSync(tokenFile, `${made}\n`, { mode: 0o600 });
  return made;
}

try {
  const server = await startInboxServer({ dataDir, token: loadToken(), port: Number(process.env.PORT || 8787), host: process.env.HOST });
  console.log(`Drift 수신함 서버가 ${server.port} 포트에서 실행 중입니다.`);
  console.log(process.env.INBOX_TOKEN ? "토큰: INBOX_TOKEN 값을 씁니다." : `토큰은 ${tokenFile} 파일에 있습니다.`);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => void server.close().then(() => process.exit(0)));
} catch (err) {
  console.error(`서버를 시작하지 못했습니다: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
