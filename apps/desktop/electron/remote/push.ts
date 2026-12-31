/**
 * Web Push to paired phones. The payload is encrypted for the phone; Apple's or
 * Google's push service only passes it on.
 */
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateVAPIDKeys, sendNotification } from "web-push";

export type PushSubscriptionData = { endpoint: string; keys: { p256dh: string; auth: string } };
export type PushMessage = { title: string; body: string; cardId: string };
export type PushSender = (
  subscription: PushSubscriptionData,
  payload: string,
  vapid: { subject: string; publicKey: string; privateKey: string }
) => Promise<unknown>;

/** The phone names the address this Mac will POST to, so only real push services pass. */
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

export function parseSubscription(value: unknown): PushSubscriptionData | null {
  const v = value as Partial<PushSubscriptionData> | null;
  if (!v || typeof v.endpoint !== "string" || v.endpoint.length > 2000) return null;
  const { p256dh, auth } = v.keys ?? {};
  if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 200 || auth.length > 100) return null;
  try {
    const url = new URL(v.endpoint);
    if (url.protocol !== "https:" || url.port || !PUSH_HOSTS.some((h) => h.test(url.hostname))) return null;
  } catch {
    return null;
  }
  return { endpoint: v.endpoint, keys: { p256dh, auth } };
}

const sendWithWebPush: PushSender = (subscription, payload, vapidDetails) =>
  sendNotification(subscription, payload, { vapidDetails, TTL: 3600, urgency: "high" });

type Stored = {
  vapid: { publicKey: string; privateKey: string };
  subscriptions: Record<string, PushSubscriptionData>;
};

export function createRemotePush(opts: { file: () => string; send?: PushSender }) {
  let data: Stored | null = null;

  function load(): Stored {
    if (data) return data;
    try {
      const parsed = JSON.parse(readFileSync(opts.file(), "utf8")) as Stored;
      if (parsed.vapid?.privateKey) return (data = { vapid: parsed.vapid, subscriptions: parsed.subscriptions ?? {} });
    } catch {
      /* first run */
    }
    data = { vapid: generateVAPIDKeys(), subscriptions: {} };
    save();
    return data;
  }

  function save(): void {
    mkdirSync(path.dirname(opts.file()), { recursive: true });
    writeFileSync(opts.file(), JSON.stringify(data), { encoding: "utf8", mode: 0o600 });
    chmodSync(opts.file(), 0o600);
  }

  return {
    publicKey: (): string => load().vapid.publicKey,

    /** One subscription per paired device. */
    subscribe(deviceId: string, value: unknown): boolean {
      const subscription = parseSubscription(value);
      if (!subscription) return false;
      load().subscriptions[deviceId] = subscription;
      save();
      return true;
    },

    remove(deviceId: string): void {
      if (!load().subscriptions[deviceId]) return;
      delete load().subscriptions[deviceId];
      save();
    },

    /** `subject`: this server's https address. `skip`: devices with the page open right now. */
    async notify(message: PushMessage, subject: string, skip: Set<string>): Promise<void> {
      const { vapid, subscriptions } = load();
      await Promise.all(
        Object.entries(subscriptions).map(async ([deviceId, subscription]) => {
          if (skip.has(deviceId)) return;
          try {
            await (opts.send ?? sendWithWebPush)(subscription, JSON.stringify(message), { subject, ...vapid });
          } catch (err) {
            const status = (err as { statusCode?: number }).statusCode;
            // The phone dropped the subscription (app removed, permission off).
            if (status === 404 || status === 410) this.remove(deviceId);
            else console.warn("[remote] push failed", status ?? (err as Error).message);
          }
        })
      );
    },
  };
}

export type RemotePush = ReturnType<typeof createRemotePush>;
