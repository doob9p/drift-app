// External code editors installed on this machine, for "Open in <editor>" on
// terminal cards. Detection only looks at fixed install paths and PATH; it
// never runs anything until the user picks an editor.
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

export type ExternalEditor = {
  id: string;
  name: string;
  /** App bundle / executable used for the icon. */
  appPath: string;
  /** How to open a folder. */
  launch: { cmd: string; args: string[]; shell?: boolean };
};

type MacSpec = {
  id: string;
  name: string;
  apps: string[];
  /** CLI inside the bundle; VS Code family needs `-n` to open a new window. */
  cli?: string;
};

const VSCODE_CLI = (bin: string) => `Contents/Resources/app/bin/${bin}`;

const MAC_EDITORS: MacSpec[] = [
  { id: "cursor", name: "Cursor", apps: ["Cursor.app"], cli: VSCODE_CLI("cursor") },
  { id: "vscode", name: "VS Code", apps: ["Visual Studio Code.app"], cli: VSCODE_CLI("code") },
  {
    id: "vscode-insiders",
    name: "VS Code Insiders",
    apps: ["Visual Studio Code - Insiders.app"],
    cli: VSCODE_CLI("code-insiders"),
  },
  { id: "windsurf", name: "Windsurf", apps: ["Windsurf.app"], cli: VSCODE_CLI("windsurf") },
  { id: "zed", name: "Zed", apps: ["Zed.app", "Zed Preview.app"] },
  { id: "sublime", name: "Sublime Text", apps: ["Sublime Text.app"] },
  { id: "idea", name: "IntelliJ IDEA", apps: ["IntelliJ IDEA.app", "IntelliJ IDEA Ultimate.app", "IntelliJ IDEA CE.app"] },
  { id: "webstorm", name: "WebStorm", apps: ["WebStorm.app"] },
  { id: "pycharm", name: "PyCharm", apps: ["PyCharm.app", "PyCharm Professional Edition.app", "PyCharm CE.app"] },
  { id: "goland", name: "GoLand", apps: ["GoLand.app"] },
  { id: "rustrover", name: "RustRover", apps: ["RustRover.app"] },
  { id: "android-studio", name: "Android Studio", apps: ["Android Studio.app"] },
  { id: "nova", name: "Nova", apps: ["Nova.app"] },
];

type WinSpec = {
  id: string;
  name: string;
  /** Relative to %LOCALAPPDATA%\Programs or %ProgramFiles%. */
  exes: string[];
  /** CLI shim on PATH as a fallback (needs a shell). */
  pathCli?: string;
  newWindow?: boolean;
};

const WIN_EDITORS: WinSpec[] = [
  { id: "cursor", name: "Cursor", exes: ["cursor\\Cursor.exe"], pathCli: "cursor.cmd", newWindow: true },
  { id: "vscode", name: "VS Code", exes: ["Microsoft VS Code\\Code.exe"], pathCli: "code.cmd", newWindow: true },
  { id: "windsurf", name: "Windsurf", exes: ["Windsurf\\Windsurf.exe"], pathCli: "windsurf.cmd", newWindow: true },
  { id: "zed", name: "Zed", exes: ["Zed\\Zed.exe"] },
  { id: "sublime", name: "Sublime Text", exes: ["Sublime Text\\sublime_text.exe", "Sublime Text 3\\sublime_text.exe"] },
];

type LinuxSpec = { id: string; name: string; bins: string[]; newWindow?: boolean };

const LINUX_EDITORS: LinuxSpec[] = [
  { id: "cursor", name: "Cursor", bins: ["cursor"], newWindow: true },
  { id: "vscode", name: "VS Code", bins: ["code"], newWindow: true },
  { id: "windsurf", name: "Windsurf", bins: ["windsurf"], newWindow: true },
  { id: "zed", name: "Zed", bins: ["zed", "zeditor"] },
  { id: "sublime", name: "Sublime Text", bins: ["subl"] },
  { id: "idea", name: "IntelliJ IDEA", bins: ["idea"] },
  { id: "webstorm", name: "WebStorm", bins: ["webstorm"] },
  { id: "pycharm", name: "PyCharm", bins: ["pycharm"] },
];

export type DetectEnv = {
  platform: NodeJS.Platform;
  home: string;
  env: NodeJS.ProcessEnv;
  exists: (p: string) => boolean;
};

const defaultEnv = (): DetectEnv => ({
  platform: process.platform,
  home: os.homedir(),
  env: process.env,
  exists: existsSync,
});

function findOnPath(
  name: string,
  e: DetectEnv,
  join: (...p: string[]) => string
): string | null {
  const sep = e.platform === "win32" ? ";" : ":";
  const dirs = (e.env.PATH || e.env.Path || "").split(sep).filter(Boolean);
  for (const d of dirs) {
    const full = join(d, name);
    if (e.exists(full)) return full;
  }
  return null;
}

/** Editors installed here, in menu order. */
export function detectExternalEditors(e: DetectEnv = defaultEnv()): ExternalEditor[] {
  const out: ExternalEditor[] = [];
  if (e.platform === "darwin") {
    const join = path.posix.join;
    const roots = ["/Applications", join(e.home, "Applications")];
    for (const spec of MAC_EDITORS) {
      let appPath: string | null = null;
      for (const app of spec.apps) {
        for (const root of roots) {
          const p = join(root, app);
          if (e.exists(p)) {
            appPath = p;
            break;
          }
        }
        if (appPath) break;
      }
      if (!appPath) continue;
      const cli = spec.cli ? join(appPath, spec.cli) : null;
      const launch =
        cli && e.exists(cli)
          ? { cmd: cli, args: ["-n"] }
          : { cmd: "open", args: ["-a", appPath] };
      out.push({ id: spec.id, name: spec.name, appPath, launch });
    }
  } else if (e.platform === "win32") {
    const join = path.win32.join;
    const roots = [
      e.env.LOCALAPPDATA ? join(e.env.LOCALAPPDATA, "Programs") : "",
      e.env.ProgramFiles || "",
      e.env["ProgramFiles(x86)"] || "",
    ].filter(Boolean);
    for (const spec of WIN_EDITORS) {
      let exe: string | null = null;
      for (const rel of spec.exes) {
        for (const root of roots) {
          const p = join(root, rel);
          if (e.exists(p)) {
            exe = p;
            break;
          }
        }
        if (exe) break;
      }
      const nArgs = spec.newWindow ? ["-n"] : [];
      if (exe) {
        out.push({ id: spec.id, name: spec.name, appPath: exe, launch: { cmd: exe, args: nArgs } });
        continue;
      }
      const shim = spec.pathCli ? findOnPath(spec.pathCli, e, join) : null;
      if (shim) {
        out.push({
          id: spec.id,
          name: spec.name,
          appPath: shim,
          launch: { cmd: shim, args: nArgs, shell: true },
        });
      }
    }
  } else {
    const join = path.posix.join;
    for (const spec of LINUX_EDITORS) {
      let bin: string | null = null;
      for (const b of spec.bins) {
        bin = findOnPath(b, e, join);
        if (bin) break;
      }
      if (!bin) continue;
      out.push({
        id: spec.id,
        name: spec.name,
        appPath: bin,
        launch: { cmd: bin, args: spec.newWindow ? ["-n"] : [] },
      });
    }
  }
  return out;
}

/** Open `dir` in the editor; resolves once the launcher has handed off. */
export function launchExternalEditor(
  editor: ExternalEditor,
  dir: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { cmd, args, shell } = editor.launch;
  // A shell is only used for Windows .cmd shims; paths there can't hold `"`.
  const target = shell ? `"${dir}"` : dir;
  const finalCmd = shell ? `"${cmd}"` : cmd;
  return new Promise((resolve) => {
    let settled = false;
    const done = (r: { ok: true } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    try {
      const child = spawn(finalCmd, [...args, target], {
        stdio: "ignore",
        windowsHide: true,
        shell: shell ?? false,
        detached: true,
        env: process.env,
      });
      child.once("error", (err) => done({ ok: false, error: err.message }));
      child.once("exit", (code) => {
        // Launchers exit 0 after handing off; a GUI exe may keep running.
        if (code === 0 || code === null) done({ ok: true });
        else done({ ok: false, error: `exit ${code}` });
      });
      child.unref();
      // A GUI exe launched directly never exits; treat "still running" as opened.
      setTimeout(() => done({ ok: true }), 1500);
    } catch (err) {
      done({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}
