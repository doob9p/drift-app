/**
 * The app window holds the preload API (terminals, files), so it must never show
 * another page: links open in the system browser instead.
 */
import type { WebContents } from "electron";

export function guardAppWindowNavigation(
  contents: Pick<WebContents, "on" | "setWindowOpenHandler" | "getURL">,
  openExternal: (url: string) => void,
): void {
  const outside = (url: string): void => {
    if (/^(https?:|mailto:)/i.test(url)) openExternal(url);
  };
  const withoutHash = (url: string): string => url.split("#")[0];
  contents.on("will-navigate", (event, url) => {
    // Reloading the app itself (dev HMR) stays allowed.
    if (withoutHash(url) === withoutHash(contents.getURL())) return;
    event.preventDefault();
    outside(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: "deny" };
  });
}
