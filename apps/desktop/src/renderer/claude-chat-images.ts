/**
 * Pictures and videos in the chat view: shown as thumbnails, typed into the CLI as paths.
 * A "token" is a path as it is typed (shell-quoted when it needs to be).
 */
import { t } from "./i18n.js";

const KEY = "drift.claudeImages.";
const VIDEO_EXT = "(?:mp4|m4v|mov|webm)";
const EXT = `(?:png|jpe?g|gif|webp|${VIDEO_EXT.slice(3)}`;
const QUOTED = `'(?:[^']|'\\\\''|'')+\\.${EXT}'`;
const BARE = `(?:\\/|[A-Za-z]:\\\\)[^\\s'"]+\\.${EXT}`;
const TOKEN = `(?:${QUOTED}|${BARE})`;

const isVideo = (path: string) => new RegExp(`\\.${VIDEO_EXT}$`, "i").test(path);

export function unquotePath(token: string): string {
  if (!token.startsWith("'")) return token;
  return token.slice(1, -1).replace(/'\\''|''/g, "'");
}

/**
 * Takes the pictures out of text headed for the message box: ones pasted on
 * their own, or a text that is nothing but paths (attach, drop). A path inside
 * a sentence stays where it is.
 */
export function splitImages(text: string): { text: string; images: string[] } {
  const images: string[] = [];
  let rest = text.replace(new RegExp(`\\x1b\\[200~(${TOKEN})\\x1b\\[201~ ?`, "gi"), (_m, token: string) => {
    images.push(token);
    return "";
  });
  // Quoted, or absolute: a plain word means this is a sentence.
  const anyPath = `(?:'(?:[^']|'\\\\''|'')*'|(?:\\/|[A-Za-z]:)[^\\s']*)`;
  if (new RegExp(`^\\s*${anyPath}(?:\\s+${anyPath})*\\s*$`).test(rest)) {
    const paths = rest.match(new RegExp(anyPath, "g")) ?? [];
    const isImage = new RegExp(`^${TOKEN}$`, "i");
    if (paths.some((p) => isImage.test(p))) {
      images.push(...paths.filter((p) => isImage.test(p)));
      const others = paths.filter((p) => !isImage.test(p));
      rest = others.length ? `${others.join(" ")} ` : "";
    }
  }
  return { text: rest.replace(/\x1b\[20[01]~/g, ""), images };
}

/**
 * The CLI attaches pictures but keeps a video's path in the message: takes the
 * ones it was sent with (at its start) back out. "[Image #n]" marks stay.
 */
export function leadingVideos(text: string): { text: string; videos: string[] } {
  const lead = new RegExp(`^((?:\\[Image #\\d+\\]\\s*)*)(${TOKEN})(?=\\s|$)\\s*`, "i");
  const videos: string[] = [];
  let marks = "";
  let rest = text;
  for (let m = lead.exec(rest); m && isVideo(unquotePath(m[2]!)); m = lead.exec(rest)) {
    marks += m[1];
    videos.push(m[2]!);
    rest = rest.slice(m[0].length);
  }
  return { text: marks + rest, videos };
}

export const mediaUrl = (path: string) => `drift-media://file/?p=${encodeURIComponent(path)}`;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function videoElement(path: string): HTMLVideoElement {
  const video = document.createElement("video");
  video.preload = "metadata";
  video.playsInline = true;
  // Without a time the first frame is left blank until play.
  video.src = `${mediaUrl(path)}#t=0.1`;
  return video;
}

/** The video over the whole window. Esc, the × or the backdrop closes it. */
function openVideo(path: string): void {
  const dialog = document.createElement("dialog");
  dialog.className = "claude-chat-video-full";
  const video = videoElement(path);
  video.controls = true;
  video.autoplay = true;
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", t("chat.view.videoClose"));
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  // Keys and presses here are not the board's.
  for (const type of ["keydown", "pointerdown", "wheel"]) dialog.addEventListener(type, (e) => e.stopPropagation());
  dialog.addEventListener("close", () => {
    video.pause();
    dialog.remove();
  });
  dialog.append(video, close);
  document.body.append(dialog);
  dialog.showModal();
}

/**
 * A video: a player in a sent message, a first frame in the message box. The
 * file name stands in when it can't be played.
 */
function videoBox(path: string, player: boolean): HTMLElement {
  const name = path.split(/[\\/]/).pop()!;
  const box = document.createElement("span");
  box.className = `claude-chat-video ${player ? "is-player" : "claude-chat-thumb"}`;
  box.title = name;
  const video = videoElement(path);
  video.setAttribute("aria-label", name);
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", t("chat.view.videoExpand"));
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    video.pause();
    openVideo(path);
  });
  box.addEventListener("pointerdown", (e) => e.stopPropagation());
  const fail = () => {
    box.className = "claude-chat-thumb";
    box.textContent = name;
  };
  video.addEventListener("error", fail);
  video.addEventListener("loadedmetadata", () => {
    // A codec Chromium can't draw leaves the sound only.
    if (!video.videoWidth) fail();
    else if (!player && Number.isFinite(video.duration)) button.dataset.time = clock(video.duration);
  });
  if (player) {
    video.controls = true;
    video.setAttribute("controlslist", "nofullscreen nodownload noremoteplayback");
    button.className = "claude-chat-video-expand";
    button.textContent = "⤢";
  } else {
    video.muted = true;
    button.className = "claude-chat-video-open";
  }
  box.append(video, button);
  return box;
}

export function loadImages(cardId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY + cardId) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function saveImages(cardId: string, images: string[]): void {
  if (images.length) localStorage.setItem(KEY + cardId, JSON.stringify(images));
  else localStorage.removeItem(KEY + cardId);
}

/** A thumbnail; the file name stands in when the file can't be read. */
export function thumbnail(
  token: string,
  preview: (path: string) => Promise<string | null>,
  player = false
): HTMLElement {
  const path = unquotePath(token);
  if (isVideo(path)) return videoBox(path, player);
  const name = path.split(/[\\/]/).pop()!;
  const box = document.createElement("span");
  box.className = "claude-chat-thumb";
  box.title = name;
  const img = document.createElement("img");
  img.alt = name;
  box.append(img);
  void preview(path)
    .catch(() => null)
    .then((url) => {
      if (url) img.src = url;
      else box.textContent = name;
    });
  return box;
}

const REFS_KEY = "drift.claudeRefs.";

/** References waiting in the message box, as the text they are sent as. */
export function loadRefs(cardId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(REFS_KEY + cardId) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function saveRefs(cardId: string, refs: string[]): void {
  if (refs.length) localStorage.setItem(REFS_KEY + cardId, JSON.stringify(refs));
  else localStorage.removeItem(REFS_KEY + cardId);
}
