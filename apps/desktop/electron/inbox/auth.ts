/** 지시서를 읽을 때 보낼 토큰. 설정한 서버와 같은 곳(프로토콜·호스트·포트)에만 보낸다. */
export function readHeaders(url: string, server: { url: string | null; token: string | null }): Record<string, string> {
  if (!server.url || !server.token) return {};
  try {
    return new URL(url).origin === new URL(server.url).origin ? { Authorization: `Bearer ${server.token}` } : {};
  } catch {
    return {};
  }
}
