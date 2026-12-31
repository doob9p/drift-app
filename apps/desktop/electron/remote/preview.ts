/** A phone-sized picture of a local page, taken in a window nobody sees. */
import { BrowserWindow } from "electron";
import { loopbackUrl } from "./preview-url";

const WIDTH = 390;
const HEIGHT = 844;
const LOAD_MS = 10_000;
/** Dev servers draw after the load event. */
const SETTLE_MS = 800;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** JPEG, or null when the page did not load. */
export async function capturePage(url: string): Promise<Buffer | null> {
  const win = new BrowserWindow({
    show: false,
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true,
      // Its own cookies, gone when Drift quits.
      partition: "remote-preview",
    },
  });
  const page = win.webContents;
  page.setAudioMuted(true);
  page.setWindowOpenHandler(() => ({ action: "deny" }));
  page.session.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  page.session.removeAllListeners("will-download");
  page.session.on("will-download", (e) => e.preventDefault());
  // A redirect must not turn this into a picture of some other site.
  const stay = (e: { preventDefault: () => void }, next: string) => {
    if (!loopbackUrl(next)) e.preventDefault();
  };
  page.on("will-navigate", stay);
  page.on("will-redirect", stay);
  try {
    const loaded = await Promise.race([
      win.loadURL(url).then(
        () => true,
        () => false
      ),
      wait(LOAD_MS).then(() => false),
    ]);
    if (!loaded) return null;
    await wait(SETTLE_MS);
    const image = await page.capturePage();
    return image.isEmpty() ? null : image.resize({ width: WIDTH * 2 }).toJPEG(80);
  } catch {
    return null;
  } finally {
    win.destroy();
  }
}
