/**
 * Right-click menu and developer tools for board web cards (<webview> guests).
 */
import type { ContextMenuParams, Input, MenuItemConstructorOptions, WebContents } from "electron";

export function isDevToolsKey(input: Input, isMac: boolean): boolean {
  // `code`, not `key`: Option changes the typed character on macOS.
  if (input.type !== "keyDown" || input.code !== "KeyI") return false;
  return isMac ? input.meta && input.alt : input.control && input.shift && !input.alt;
}

function openDevTools(contents: WebContents): void {
  if (contents.isDevToolsOpened()) return;
  contents.openDevTools({ mode: "detach", title: `DevTools — ${contents.getTitle() || contents.getURL()}` });
}

export function toggleDevTools(contents: WebContents): void {
  if (contents.isDevToolsOpened()) contents.closeDevTools();
  else openDevTools(contents);
}

export function webCardMenuTemplate(
  contents: WebContents,
  params: ContextMenuParams,
  opts: { ko: boolean; openInCard: (url: string) => void; copyText: (text: string) => void },
): MenuItemConstructorOptions[] {
  const t = (ko: string, en: string): string => (opts.ko ? ko : en);
  const history = contents.navigationHistory;
  const groups: MenuItemConstructorOptions[][] = [];

  if (params.linkURL) {
    const link: MenuItemConstructorOptions[] = [];
    if (/^https?:\/\//i.test(params.linkURL)) {
      link.push({ label: t("새 카드로 열기", "Open in New Card"), click: () => opts.openInCard(params.linkURL) });
    }
    link.push({ label: t("링크 복사", "Copy Link"), click: () => opts.copyText(params.linkURL) });
    groups.push(link);
  }

  if (params.isEditable) {
    groups.push([
      { label: t("잘라내기", "Cut"), enabled: params.editFlags.canCut, click: () => contents.cut() },
      { label: t("복사", "Copy"), enabled: params.editFlags.canCopy, click: () => contents.copy() },
      { label: t("붙여넣기", "Paste"), enabled: params.editFlags.canPaste, click: () => contents.paste() },
    ]);
  } else if (params.selectionText) {
    groups.push([{ label: t("복사", "Copy"), click: () => contents.copy() }]);
  }

  groups.push([
    { label: t("뒤로", "Back"), enabled: history.canGoBack(), click: () => history.goBack() },
    { label: t("앞으로", "Forward"), enabled: history.canGoForward(), click: () => history.goForward() },
    { label: t("새로고침", "Reload"), click: () => contents.reload() },
  ]);
  groups.push([
    {
      label: t("검사", "Inspect"),
      click: () => {
        openDevTools(contents);
        contents.inspectElement(params.x, params.y);
      },
    },
  ]);

  return groups.flatMap((g, i) => (i ? [{ type: "separator" as const }, ...g] : g));
}
