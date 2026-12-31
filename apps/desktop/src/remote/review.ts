/** Looking over an agent's work: what changed, a file it named, a picture of the local page. */
import type { RemoteChange, RemoteChanges, RemoteDiff, RemoteFile } from "../shared/remote-core";
import { call } from "./api";
import { el, icon } from "./dom";
import type { Photo } from "./photo";
import { t, type StringKey } from "./strings";

const URL_KEY = "drift.previewUrl";
/** Longer than the Mac gives a page to load. */
const SHOT_TIMEOUT_MS = 20_000;
const BACK = "M15 5l-7 7 7 7";

export type ReviewStart = { view: "changes" } | { view: "file"; path: string; line?: number };
export type ReviewActions = {
  /** Puts text in the message box and returns to the chat. */
  say: (text: string) => void;
  /** Attaches a picture to the message and returns to the chat. */
  attach: (photo: Photo) => void;
};

const message = (key: StringKey) => el("p", { className: "message", textContent: t(key) });

const FILE_ERRORS: Record<string, StringKey> = {
  private: "filePrivate",
  too_big: "fileTooBig",
  binary: "fileBinary",
  no_file: "fileMissing",
};

function diffBlock(diff: RemoteDiff): HTMLElement {
  const lines = diff.diff
    .replace(/\n$/, "")
    .split("\n")
    // The file is already named above.
    .filter((l) => !/^(diff --git|index |--- |\+\+\+ |new file|deleted file|similarity |rename )/.test(l));
  return el(
    "div",
    { className: "code" },
    ...lines.map((l) =>
      el("div", { className: l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : l.startsWith("@@") ? "hunk" : "", textContent: l || " " })
    ),
    diff.truncated && el("div", { className: "hunk", textContent: t("truncated") })
  );
}

export function openReview(host: HTMLElement, cardId: string, start: ReviewStart, actions: ReviewActions): () => void {
  const node = el("div", { className: "review" });
  host.append(node);
  const close = () => node.remove();
  const card = `card=${encodeURIComponent(cardId)}`;
  const then = <T>(run: (value: T) => void) => (value: T) => {
    close();
    run(value);
  };
  const say = then(actions.say);
  const attach = then(actions.attach);

  const screen = (title: string, sub: string, back: () => void, ...rest: (Node | null | false)[]) => {
    node.replaceChildren(
      el(
        "header",
        {},
        el("button", { type: "button", className: "icon", ariaLabel: "Back", onclick: back }, icon(BACK)),
        el("div", { className: "title" }, el("h1", { textContent: title }), sub && el("small", { className: "status", textContent: sub }))
      ),
      ...rest.filter((n): n is Node => !!n)
    );
  };

  const tabs = (on: "changes" | "page") =>
    el(
      "div",
      { className: "review-tabs" },
      el("button", { type: "button", className: on === "changes" ? "on" : "", textContent: t("changes"), onclick: () => void showChanges() }),
      el("button", { type: "button", className: on === "page" ? "on" : "", textContent: t("page"), onclick: showPage })
    );

  /** Only the screen asked for last may draw, however slow the answers are. */
  let asked = 0;

  async function showChanges(): Promise<void> {
    const mine = ++asked;
    const list = el("div", { className: "scroll files" }, message("loading"));
    screen(t("changes"), "", close, tabs("changes"), list);
    const res = await call(`/api/changes?${card}`);
    if (mine !== asked) return;
    const changes = res.body as unknown as RemoteChanges;
    if (res.status !== 200) return list.replaceChildren(message("sendFailed"));
    if (!changes.repo) return list.replaceChildren(message("noRepo"));
    screen(t("changesCount").replace("{n}", String(changes.files.length)), changes.branch ?? "", close, tabs("changes"), list);
    if (!changes.files.length) return list.replaceChildren(message("noChanges"));
    list.replaceChildren(...changes.files.map(changeRow));
  }

  function changeRow(file: RemoteChange): HTMLElement {
    const slash = file.path.lastIndexOf("/");
    const body = el("div", { className: "change-body" });
    const row = el(
      "details",
      { className: "change" },
      el(
        "summary",
        {},
        el("span", {}, el("b", { textContent: file.path.slice(slash + 1) }), el("small", { textContent: file.path.slice(0, Math.max(slash, 0)) })),
        // Git counts no lines for a file it does not track yet.
        file.status === "U" && el("i", { textContent: t("newFile") }),
        file.status !== "U" && el("i", { className: "plus", textContent: `+${file.add}` }),
        file.status !== "U" && el("i", { className: "minus", textContent: `−${file.del}` })
      ),
      body
    );
    row.ontoggle = async () => {
      if (!row.open || body.childElementCount) return;
      body.replaceChildren(message("loading"));
      const res = await call(`/api/diff?${card}&path=${encodeURIComponent(file.path)}`);
      if (res.status !== 200) {
        body.replaceChildren(message(res.body.error === "private" ? "filePrivate" : "sendFailed"));
        return;
      }
      body.replaceChildren(
        diffBlock(res.body as unknown as RemoteDiff),
        el("button", { type: "button", textContent: t("sayAboutFile"), onclick: () => say(`${file.path} `) })
      );
    };
    return row;
  }

  async function showFile(ref: string, line?: number): Promise<void> {
    const mine = ++asked;
    const body = el("div", { className: "scroll file-view" }, message("loading"));
    screen(ref.split("/").pop()!, "", close, body);
    const res = await call(`/api/file?${card}&path=${encodeURIComponent(ref)}`);
    if (mine !== asked) return;
    if (res.status !== 200) return body.replaceChildren(message(FILE_ERRORS[String(res.body.error)] ?? "sendFailed"));
    const file = res.body as unknown as RemoteFile;
    let picked = line;
    const about = el("button", { type: "button", className: "say" });
    const label = () => {
      about.textContent = picked ? t("sayAboutLine").replace("{n}", String(picked)) : t("sayAboutFile");
    };
    about.onclick = () => say(`${file.path}${picked ? `:${picked}` : ""} `);
    const rows = file.text.replace(/\n$/, "").split("\n").map((text, i) => {
      const row = el("div", { className: i + 1 === line ? "on" : "" }, el("i", { textContent: String(i + 1) }), text || " ");
      row.onclick = () => {
        for (const other of rows) other.classList.remove("on");
        row.classList.add("on");
        picked = i + 1;
        label();
      };
      return row;
    });
    label();
    screen(file.path.split("/").pop()!, file.path.split("/").slice(0, -1).join("/"), close, body, about);
    body.replaceChildren(el("div", { className: "code lines" }, ...rows));
    if (line) rows[line - 1]?.scrollIntoView({ block: "center" });
  }

  function showPage(): void {
    asked++;
    const input = el("input", { type: "url", inputMode: "url", placeholder: "localhost:3000", value: localStorage.getItem(URL_KEY) ?? "", autocapitalize: "off" });
    const shoot = el("button", { type: "submit", className: "primary", textContent: t("shoot") });
    const form = el("form", { className: "shot-bar", noValidate: true }, input, shoot);
    const stage = el("div", { className: "scroll shot" }, message("shotHelp"));
    const about = el("button", { type: "button", className: "say", textContent: t("sayAboutPage"), hidden: true });
    let picture: HTMLImageElement | null = null;
    /** Where the person tapped, as fractions of the picture. */
    let marks: { x: number; y: number }[] = [];
    screen(t("page"), t("shotOn"), close, tabs("page"), form, stage, about);

    form.onsubmit = async (e) => {
      e.preventDefault();
      const mine = ++asked;
      const url = input.value.trim();
      if (!url) return;
      input.blur();
      shoot.disabled = true;
      stage.classList.add("waiting");
      const res = await call("/api/preview", { url }, SHOT_TIMEOUT_MS);
      shoot.disabled = false;
      stage.classList.remove("waiting");
      if (mine !== asked) return;
      marks = [];
      about.hidden = res.status !== 200;
      if (res.status !== 200) {
        stage.replaceChildren(message(res.body.error === "bad_url" ? "shotBadUrl" : "shotFailed"));
        return;
      }
      localStorage.setItem(URL_KEY, url);
      picture = el("img", { src: `data:image/jpeg;base64,${res.body.image as string}`, alt: url });
      const frame = el("div", { className: "frame" }, picture);
      frame.onclick = (tap) => {
        const box = frame.getBoundingClientRect();
        const mark = { x: (tap.clientX - box.left) / box.width, y: (tap.clientY - box.top) / box.height };
        marks.push(mark);
        const dot = el("i", { className: "mark" });
        dot.style.left = `${mark.x * 100}%`;
        dot.style.top = `${mark.y * 100}%`;
        frame.append(dot);
      };
      stage.replaceChildren(frame);
    };

    about.onclick = async () => {
      if (!picture) return;
      await picture.decode();
      const canvas = el("canvas", { width: picture.naturalWidth, height: picture.naturalHeight });
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(picture, 0, 0);
      ctx.strokeStyle = "#f0b429";
      ctx.lineWidth = canvas.width / 130;
      for (const m of marks) {
        ctx.beginPath();
        ctx.arc(m.x * canvas.width, m.y * canvas.height, canvas.width / 14, 0, Math.PI * 2);
        ctx.stroke();
      }
      const url = canvas.toDataURL("image/jpeg", 0.85);
      attach({ url, data: url.slice(url.indexOf(",") + 1) });
    };
  }

  if (start.view === "file") void showFile(start.path, start.line);
  else void showChanges();
  return close;
}
