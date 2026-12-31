/** The only pages a phone may ask a picture of: ones this Mac serves to itself. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** "3000", "localhost:3000/a" or a full address. null: not a page on this Mac. */
export function loopbackUrl(input: string): string | null {
  const text = input.trim();
  if (!text || text.length > 2000) return null;
  const full = /^\d{2,5}(\/.*)?$/.test(text) ? `localhost:${text}` : text;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(full) ? full : `http://${full}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return LOOPBACK.has(url.hostname) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
