/** Phone notifications: what state they are in, and switching them on and off. */
import { call } from "./api";

/**
 * ask: never answered. denied: blocked in the phone's settings. home: an iPhone
 * only notifies from the home-screen icon. mac: switched off on the Mac.
 */
export type PushState = "on" | "off" | "ask" | "denied" | "home" | "unsupported" | "mac";

/** Set when the user switches them off here: the permission itself stays granted. */
const OFF_KEY = "drift.pushOff";

const bytes = (base64url: string) =>
  Uint8Array.from(atob(base64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function macKey(): Promise<string | null> {
  const key = (await call("/api/push")).body.key;
  return typeof key === "string" ? key : null;
}

async function subscribe(key: string, tapped = false): Promise<boolean> {
  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }));
  return (await call("/api/push", { subscription: subscription.toJSON(), tapped })).status === 200;
}

export async function pushState(): Promise<PushState> {
  const key = await macKey();
  if (!key) return "mac";
  if (!supported()) return /iPhone|iPad/.test(navigator.userAgent) ? "home" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission === "default") return "ask";
  if (localStorage.getItem(OFF_KEY)) return "off";
  // Already allowed: tell the Mac again in case it forgot this phone.
  return (await subscribe(key).catch(() => false)) ? "on" : "off";
}

/** Must run from a tap. null: notifications are on. Otherwise what stopped it, for the screen. */
export async function enablePush(): Promise<string | null> {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return `permission: ${permission}`;
    const key = await macKey();
    if (!key) return "no key";
    localStorage.removeItem(OFF_KEY);
    return (await subscribe(key, true)) ? null : "refused by the Mac";
  } catch (err) {
    return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }
}

export async function disablePush(): Promise<void> {
  localStorage.setItem(OFF_KEY, "1");
  const registration = await navigator.serviceWorker.getRegistration();
  await (await registration?.pushManager.getSubscription())?.unsubscribe();
  await call("/api/push", { subscription: null });
}
