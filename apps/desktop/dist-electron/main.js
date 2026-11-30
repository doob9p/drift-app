"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
const electron = require("electron");
const path = require("node:path");
const node_child_process = require("node:child_process");
const node_fs = require("node:fs");
const promises = require("node:fs/promises");
const promises$1 = require("node:stream/promises");
const os = require("node:os");
const node_crypto = require("node:crypto");
const nodePty = require("node-pty");
const electronUpdater = require("electron-updater");
const node_stream = require("node:stream");
const node_http = require("node:http");
const DESTRUCTIVE = /\b(rm\s+-rf|rm\s+-r|dd\s+|mkfs|shutdown|reboot|git\s+push\s+--force|git\s+push\s+-f|drop\s+table|truncate\s+)\b/i;
const WRITE = /\b(rm\s+|mv\s+|cp\s+|mkdir\s+|touch\s+|chmod\s+|chown\s+|npm\s+i|npm\s+install|pnpm\s+i|yarn\s+add|pip\s+install|brew\s+install|apt\s+|docker\s+|kubectl\s+apply|git\s+commit|git\s+push|tee\s+|sed\s+-i|>\s*|>>\s*)\b/i;
const NETWORK = /\b(curl\s+|wget\s+|nc\s+|ssh\s+|scp\s+|rsync\s+|npm\s+publish|pip\s+upload)\b/i;
const READ = /^(ls|pwd|whoami|date|uname|cat|head|tail|less|more|echo|which|type|file|stat|df|du|ps|top|htop|git\s+status|git\s+diff|git\s+log|git\s+branch)\b/i;
function classifyCommand(command) {
  const trimmed = command.trim();
  if (!trimmed) return "unknown";
  if (DESTRUCTIVE.test(trimmed)) return "destructive";
  if (NETWORK.test(trimmed)) return "network";
  if (WRITE.test(trimmed)) return "write";
  if (READ.test(trimmed)) return "read";
  return "unknown";
}
class ApprovalPolicy {
  constructor(mode = "ask") {
    __publicField(this, "mode");
    __publicField(this, "sessionRules");
    this.mode = mode;
    this.sessionRules = [];
  }
  classify(command) {
    return classifyCommand(command);
  }
  needsApproval(action) {
    if (this.mode === "read-only") {
      return action.effect !== "read";
    }
    if (action.effect === "read") return false;
    if (this.mode === "session-allow") {
      return !this.matchesRule(action);
    }
    if (this.matchesRule(action)) return false;
    return true;
  }
  remember(action, decision) {
    var _a;
    if (decision.type !== "allow-session") return;
    const sessionId = action.target.kind === "ssh" ? action.target.sessionId : void 0;
    this.sessionRules.push({
      sessionId,
      effect: action.effect,
      commandPrefix: (_a = action.command) == null ? void 0 : _a.trim().split(/\s+/)[0]
    });
  }
  matchesRule(action) {
    const sessionId = action.target.kind === "ssh" ? action.target.sessionId : void 0;
    return this.sessionRules.some((rule) => {
      if (rule.sessionId && rule.sessionId !== sessionId) return false;
      if (rule.effect !== action.effect && rule.effect !== "unknown") ;
      if (rule.commandPrefix && action.command) {
        return action.command.trim().startsWith(rule.commandPrefix);
      }
      return rule.effect === action.effect;
    });
  }
}
class SessionStore {
  constructor(dataDir2) {
    __publicField(this, "filePath");
    __publicField(this, "sessions", []);
    this.filePath = path.join(dataDir2, "sessions.json");
  }
  async load() {
    try {
      const raw = await promises.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      this.sessions = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.sessions = [];
    }
    return this.list();
  }
  list() {
    return [...this.sessions].sort(
      (a, b) => a.name.localeCompare(b.name, "en")
    );
  }
  async upsert(input) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (input.id) {
      const idx = this.sessions.findIndex((s) => s.id === input.id);
      if (idx >= 0) {
        const prev = this.sessions[idx];
        const next = {
          ...prev,
          ...input,
          id: input.id,
          // Allow clearing optional fields on edit (empty form → undefined).
          port: input.port,
          identityFile: input.identityFile,
          authorizedKeyIdentity: input.authorizedKeyIdentity,
          proxyJump: input.proxyJump,
          startDir: input.startDir,
          folder: input.folder,
          updatedAt: now,
          createdAt: prev.createdAt
        };
        this.sessions[idx] = next;
        await this.persist();
        return next;
      }
    }
    const created = {
      id: input.id ?? node_crypto.randomUUID(),
      name: input.name,
      folder: input.folder,
      host: input.host,
      user: input.user,
      port: input.port,
      identityFile: input.identityFile,
      authorizedKeyIdentity: input.authorizedKeyIdentity,
      proxyJump: input.proxyJump,
      startDir: input.startDir,
      sshConfigHost: input.sshConfigHost,
      createdAt: now,
      updatedAt: now
    };
    this.sessions.push(created);
    await this.persist();
    return created;
  }
  async remove(id) {
    const before = this.sessions.length;
    this.sessions = this.sessions.filter((s) => s.id !== id);
    if (this.sessions.length === before) return false;
    await this.persist();
    return true;
  }
  get(id) {
    return this.sessions.find((s) => s.id === id);
  }
  async persist() {
    await promises.mkdir(path.dirname(this.filePath), { recursive: true });
    await promises.writeFile(
      this.filePath,
      JSON.stringify(this.sessions, null, 2),
      "utf8"
    );
  }
}
function parseSshConfig(content) {
  const lines = content.split(/\r?\n/);
  const results = [];
  let current = null;
  const flush = () => {
    if (current && current.sshConfigHost && !/[?*]/.test(current.sshConfigHost)) {
      results.push(current);
    }
    current = null;
  };
  for (const raw of lines) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const [key, ...rest] = line.split(/\s+/);
    const value = rest.join(" ").trim();
    const k = key.toLowerCase();
    if (k === "host") {
      flush();
      const name = value.split(/\s+/)[0];
      current = {
        sshConfigHost: name,
        host: name
      };
      continue;
    }
    if (!current) continue;
    if (k === "hostname") current.host = value;
    if (k === "user") current.user = value;
    if (k === "port") current.port = Number(value) || void 0;
    if (k === "identityfile") current.identityFile = value;
    if (k === "proxyjump") current.proxyJump = value;
  }
  flush();
  return results;
}
function newId() {
  return node_crypto.randomUUID();
}
const SANDBOX_ENV_RE = /cursor-sandbox-cache/i;
const STRIP_ENV_KEYS = /* @__PURE__ */ new Set([
  "CURSOR_AGENT",
  "CURSOR_AGENT_STORE_FILES_DIR",
  "CURSOR_AGENT_STORE_SHARED_PATHS",
  "CURSOR_CONVERSATION_ID",
  "CURSOR_REQUEST_ID",
  "CURSOR_SPAWNED_BY_EXTENSION_ID",
  "CURSOR_SPAWN_CHAIN",
  "CI",
  // Electron/Vite set this for Drift itself; Next.js then warns and prerender
  // diverges from iTerm ("non-standard NODE_ENV"). Leave unset like a normal shell.
  "NODE_ENV",
  "ELECTRON_RUN_AS_NODE",
  "ELECTRON_NO_ASAR",
  "ELECTRON_NO_ATTACH_CONSOLE",
  "VITE_DEV_SERVER_URL",
  "VITE_CJS_IGNORE_WARNING",
  // npm/pnpm lifecycle — otherwise interactive PATH picks up this repo's bins.
  "INIT_CWD",
  "NODE_PATH",
  "npm_config_prefix",
  "npm_config_globalconfig",
  "npm_config_userconfig",
  "npm_config_cache",
  "npm_config_node_gyp",
  "npm_lifecycle_event",
  "npm_lifecycle_script",
  "npm_package_name",
  "npm_package_version",
  "npm_package_json",
  "PNPM_SCRIPT_SRC_DIR",
  "PNPM_PACKAGE_NAME",
  "npm_command",
  "npm_execpath",
  "npm_node_execpath"
]);
const STRIP_ENV_PREFIXES = ["npm_package_", "npm_config_", "npm_node_", "ELECTRON_"];
const PATH_POLLUTION_RE = /(?:^|[/\\])node_modules[/\\]\.bin(?:$|[/\\])|(?:^|[/\\])node-gyp-bin(?:$|[/\\])/i;
function isWin() {
  return process.platform === "win32";
}
function pathSep() {
  return isWin() ? ";" : ":";
}
function scrubPathValue(raw) {
  const sep = pathSep();
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const part of raw.split(sep)) {
    if (!part) continue;
    if (PATH_POLLUTION_RE.test(part)) continue;
    const key = isWin() ? part.toLowerCase() : part;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out.join(sep);
}
let cachedLoginPath;
function resolveLoginPath() {
  if (cachedLoginPath !== void 0) return cachedLoginPath;
  if (isWin()) {
    cachedLoginPath = null;
    return null;
  }
  const shell = process.env.SHELL || "/bin/zsh";
  try {
    const home = os.homedir();
    const user = os.userInfo().username;
    const result = node_child_process.spawnSync(shell, ["-il", "-c", "printenv PATH"], {
      encoding: "utf8",
      timeout: 12e3,
      env: {
        HOME: home,
        USER: user,
        LOGNAME: user,
        SHELL: shell,
        TERM: "xterm-256color",
        // Minimal PATH so the login scripts rebuild like Terminal/iTerm.
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin"
      }
    });
    const pathOut = (result.stdout || "").trim();
    cachedLoginPath = result.status === 0 && pathOut ? scrubPathValue(pathOut) : null;
  } catch {
    cachedLoginPath = null;
  }
  return cachedLoginPath;
}
function cleanEnv$1() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value !== "string") continue;
    if (STRIP_ENV_KEYS.has(key) || SANDBOX_ENV_RE.test(value)) continue;
    if (STRIP_ENV_PREFIXES.some((p) => key.startsWith(p))) continue;
    env[key] = value;
  }
  isWin() && env.Path && !env.PATH ? "Path" : "PATH";
  const inherited = scrubPathValue(env.PATH || env.Path || "");
  const loginPath = resolveLoginPath();
  if (loginPath || inherited) {
    const sep = pathSep();
    const merged = [];
    const seen = /* @__PURE__ */ new Set();
    for (const part of [...(loginPath || "").split(sep), ...inherited.split(sep)]) {
      if (!part) continue;
      const key = isWin() ? part.toLowerCase() : part;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(part);
    }
    env.PATH = merged.join(sep);
    if (isWin() && env.Path) delete env.Path;
  } else {
    env.PATH = isWin() ? [
      process.env.SystemRoot ? path.join(process.env.SystemRoot, "System32") : "",
      process.env.SystemRoot ?? "",
      process.env.SystemRoot ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0") : ""
    ].filter(Boolean).join(";") : "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
  }
  if (!env.TERM || env.TERM === "dumb") env.TERM = "xterm-256color";
  if (!env.HOME) env.HOME = os.homedir();
  if (isWin() && !env.USERPROFILE) env.USERPROFILE = os.homedir();
  if (!isWin()) {
    const lang = env.LC_ALL || env.LANG || "";
    if (!/utf-?8/i.test(lang)) {
      env.LANG = "en_US.UTF-8";
      if (env.LC_ALL) env.LC_ALL = "en_US.UTF-8";
    }
  }
  return env;
}
function localShellEnv() {
  return cleanEnv$1();
}
function firstExisting(paths) {
  for (const p of paths) {
    if (p && node_fs.existsSync(p)) return p;
  }
  return null;
}
function powershellPath() {
  const systemRoot = process.env.SystemRoot || "C:\\Windows";
  return firstExisting([
    path.join(
      systemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe"
    ),
    path.join(
      systemRoot,
      "SysWOW64",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe"
    )
  ]) || "powershell.exe";
}
function cmdPath() {
  const systemRoot = process.env.SystemRoot || "C:\\Windows";
  return firstExisting([
    path.join(systemRoot, "System32", "cmd.exe"),
    path.join(systemRoot, "SysWOW64", "cmd.exe")
  ]) || "cmd.exe";
}
function gitBashPath() {
  const pf = process.env.ProgramFiles || "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = process.env.LOCALAPPDATA || "";
  return firstExisting([
    path.join(pf, "Git", "bin", "bash.exe"),
    path.join(pf, "Git", "usr", "bin", "bash.exe"),
    path.join(pf86, "Git", "bin", "bash.exe"),
    path.join(pf86, "Git", "usr", "bin", "bash.exe"),
    local ? path.join(local, "Programs", "Git", "bin", "bash.exe") : ""
  ]);
}
function resolveWindowsShell(kind) {
  if (kind === "cmd") return cmdPath();
  if (kind === "gitbash") {
    return gitBashPath() || powershellPath();
  }
  return powershellPath();
}
function detectWindowsShells() {
  const bash = gitBashPath();
  return [
    { id: "powershell", available: true, path: powershellPath() },
    { id: "cmd", available: true, path: cmdPath() },
    { id: "gitbash", available: Boolean(bash), path: bash }
  ];
}
function defaultShell(kind) {
  if (isWin()) {
    const override = process.env.DRIFT_SHELL;
    if (override) return override;
    return resolveWindowsShell(kind ?? "powershell");
  }
  const candidates = [process.env.SHELL, "/bin/zsh", "/bin/bash", "/bin/sh"];
  for (const c of candidates) {
    if (c && c.startsWith("/")) return c;
  }
  return "/bin/zsh";
}
function shellBaseName(shell) {
  return path.basename(shell).toLowerCase().replace(/\.exe$/, "");
}
function shellArgs(shell, kind) {
  if (!isWin()) return ["-l"];
  if (kind === "gitbash" || shellBaseName(shell) === "bash") {
    return ["--login", "-i"];
  }
  const base = shellBaseName(shell);
  if (base === "powershell" || base === "pwsh") {
    return ["-NoLogo"];
  }
  if (base === "cmd") {
    return [];
  }
  return [];
}
function prepareUnixShellEnv(shell, id, env) {
  const osc = 'printf "\\033]7;file://%s%s\\033\\\\" "localhost" "$PWD"';
  if (!env.PROMPT_COMMAND) {
    env.PROMPT_COMMAND = osc;
  } else if (!env.PROMPT_COMMAND.includes("]7;")) {
    env.PROMPT_COMMAND = `${osc}; ${env.PROMPT_COMMAND}`;
  }
  if (shellBaseName(shell) !== "zsh") return;
  const zdot = path.join(os.tmpdir(), `drift-zsh-${id}`);
  node_fs.mkdirSync(zdot, { recursive: true });
  node_fs.writeFileSync(
    path.join(zdot, ".zshrc"),
    [
      // Prefer the usual home history before user config runs.
      'if [[ -f "$HOME/.zsh_history" ]]; then',
      '  HISTFILE="$HOME/.zsh_history"',
      'elif [[ -f "$HOME/.zhistory" ]]; then',
      '  HISTFILE="$HOME/.zhistory"',
      "else",
      '  HISTFILE="$HOME/.zsh_history"',
      "fi",
      // Source user config (oh-my-zsh may reset precmd hooks / HISTFILE).
      '[[ -f "$HOME/.zshrc" ]] && source "$HOME/.zshrc"',
      // If user config left HISTFILE under our temp ZDOTDIR, put it back.
      'if [[ -z "$HISTFILE" || "$HISTFILE" == "$ZDOTDIR"* ]]; then',
      '  if [[ -f "$HOME/.zsh_history" ]]; then',
      '    HISTFILE="$HOME/.zsh_history"',
      '  elif [[ -f "$HOME/.zhistory" ]]; then',
      '    HISTFILE="$HOME/.zhistory"',
      "  else",
      '    HISTFILE="$HOME/.zsh_history"',
      "  fi",
      "fi",
      // Reload global history into this interactive shell.
      '[[ -f "$HISTFILE" ]] && fc -R "$HISTFILE" 2>/dev/null || true',
      // Powerline prompts (agnoster) glitch on wrap if RPROMPT indent is off.
      "ZLE_RPROMPT_INDENT=${ZLE_RPROMPT_INDENT:-0}",
      // Emit OSC 7 after omz so cwd tracking survives theme init.
      'pwd_report(){ printf "\\033]7;file://localhost%s\\033\\\\" "$PWD"; }',
      "typeset -ga precmd_functions",
      'precmd_functions=("${(@)precmd_functions:#pwd_report}")',
      "precmd_functions+=(pwd_report)",
      ""
    ].join("\n"),
    "utf8"
  );
  node_fs.writeFileSync(
    path.join(zdot, ".zprofile"),
    '[[ -f "$HOME/.zprofile" ]] && source "$HOME/.zprofile"\n',
    "utf8"
  );
  node_fs.writeFileSync(
    path.join(zdot, ".zshenv"),
    '[[ -f "$HOME/.zshenv" ]] && source "$HOME/.zshenv"\n',
    "utf8"
  );
  env.ZDOTDIR = zdot;
}
function prepareWindowsPowerShellEnv(shell, id, env) {
  const base = shellBaseName(shell);
  if (base !== "powershell" && base !== "pwsh") return;
  const dir = path.join(os.tmpdir(), `drift-ps-${id}`);
  node_fs.mkdirSync(dir, { recursive: true });
  const profilePath = path.join(dir, "profile.ps1");
  node_fs.writeFileSync(
    profilePath,
    [
      "function prompt {",
      "  $cwd = (Get-Location).Path",
      "  $unix = ($cwd -replace '\\\\','/')",
      "  if ($unix -notmatch '^/') { $unix = '/' + $unix }",
      '  [Console]::Write(([char]27 + "]7;file://localhost" + $unix + [char]7))',
      '  "PS $cwd> "',
      "}",
      ""
    ].join("\n"),
    "utf8"
  );
  env.DRIFT_PS_PROFILE = profilePath;
}
function createLocalPty(opts) {
  var _a;
  const shellKind = (opts == null ? void 0 : opts.shellKind) ?? "powershell";
  const shell = defaultShell(shellKind);
  const cwd = (opts == null ? void 0 : opts.cwd) ?? (isWin() ? process.env.USERPROFILE || os.homedir() : process.env.HOME || os.homedir());
  const id = newId();
  const env = cleanEnv$1();
  for (const k of (opts == null ? void 0 : opts.stripEnvKeys) ?? []) delete env[k];
  if (opts == null ? void 0 : opts.env) Object.assign(env, opts.env);
  const base = shellBaseName(shell);
  const isPowerShell = base === "powershell" || base === "pwsh";
  const command = ((_a = opts == null ? void 0 : opts.command) == null ? void 0 : _a.trim()) || "";
  if (isWin() && isPowerShell) {
    prepareWindowsPowerShellEnv(shell, id, env);
  } else if (!isWin()) {
    prepareUnixShellEnv(shell, id, env);
  }
  let args = shellArgs(shell, isWin() ? shellKind : void 0);
  if (command) {
    if (isWin() && isPowerShell) {
      const profileBoot = env.DRIFT_PS_PROFILE ? `if (Test-Path $env:DRIFT_PS_PROFILE) { . $env:DRIFT_PS_PROFILE }; ` : "";
      args = ["-NoLogo", "-NoExit", "-Command", `${profileBoot}${command}`];
    } else if (!isWin()) {
      args = ["-ilc", `${command}; exec ${shell} -il`];
    }
  } else if (isWin() && isPowerShell && env.DRIFT_PS_PROFILE) {
    args = [
      "-NoLogo",
      "-NoExit",
      "-Command",
      `if (Test-Path $env:DRIFT_PS_PROFILE) { . $env:DRIFT_PS_PROFILE }`
    ];
  }
  const pty = nodePty.spawn(shell, args, {
    name: "xterm-256color",
    cols: (opts == null ? void 0 : opts.cols) ?? 120,
    rows: (opts == null ? void 0 : opts.rows) ?? 30,
    cwd,
    env
  });
  let disposed = false;
  let cwdGuess = cwd;
  const listeners = /* @__PURE__ */ new Set();
  const exitListeners = /* @__PURE__ */ new Set();
  pty.onData((data) => {
    for (const cb of listeners) cb(data);
  });
  pty.onExit(({ exitCode, signal }) => {
    for (const cb of exitListeners) {
      cb({ exitCode, signal: signal ?? void 0 });
    }
  });
  return {
    id,
    get pid() {
      return pty.pid;
    },
    get target() {
      return { kind: "local", cwd: cwdGuess };
    },
    onData(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onExit(cb) {
      exitListeners.add(cb);
      return () => exitListeners.delete(cb);
    },
    write(data) {
      if (!disposed) pty.write(data);
    },
    resize(cols, rows) {
      if (!disposed) pty.resize(cols, rows);
    },
    async exec(command2, execOpts) {
      const live = await readProcessCwd(pty.pid).catch(() => null);
      return runDetached(
        command2,
        (execOpts == null ? void 0 : execOpts.cwd) ?? live ?? cwdGuess,
        execOpts == null ? void 0 : execOpts.timeoutMs,
        execOpts == null ? void 0 : execOpts.onChunk,
        execOpts == null ? void 0 : execOpts.abortSignal,
        execOpts == null ? void 0 : execOpts.onStdin
      );
    },
    async getCwd() {
      const live = await readProcessCwd(pty.pid).catch(() => null);
      if (live) cwdGuess = live;
      return cwdGuess;
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      exitListeners.clear();
      try {
        pty.kill();
      } catch {
      }
    }
  };
}
function decodeLsofPath(raw) {
  const decoded = raw.replace(/(?:\\x[0-9a-fA-F]{2})+/g, (seq) => {
    const bytes = [...seq.matchAll(/\\x([0-9a-fA-F]{2})/g)].map(
      (m) => parseInt(m[1], 16)
    );
    return Buffer.from(bytes).toString("utf8");
  });
  try {
    return decoded.normalize("NFC");
  } catch {
    return decoded;
  }
}
async function readProcessCwd(pid) {
  if (!pid || pid < 1) return null;
  if (process.platform === "linux") {
    try {
      return await promises.readlink(`/proc/${pid}/cwd`);
    } catch {
      return null;
    }
  }
  if (process.platform === "darwin") {
    return await new Promise((resolve) => {
      const child = node_child_process.spawn("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
        env: process.env
      });
      let out = "";
      child.stdout.on("data", (d) => {
        out += d.toString("utf8");
      });
      child.on("close", () => {
        const line = out.split("\n").find((l) => l.startsWith("n"));
        resolve(line ? decodeLsofPath(line.slice(1)) : null);
      });
      child.on("error", () => resolve(null));
    });
  }
  return null;
}
function runDetached(command, cwd, timeoutMs = 6e4, onChunk, abortSignal, onStdin) {
  if (onChunk) {
    return runDetachedPty(
      command,
      cwd,
      timeoutMs,
      onChunk,
      abortSignal,
      onStdin
    );
  }
  return new Promise((resolve) => {
    const env = cleanEnv$1();
    if (isWin()) {
      const child2 = node_child_process.spawn(
        process.env.ComSpec || process.env.COMSPEC || "cmd.exe",
        ["/d", "/s", "/c", command],
        { cwd, env, windowsHide: true }
      );
      onStdin == null ? void 0 : onStdin((data) => {
        var _a;
        try {
          (_a = child2.stdin) == null ? void 0 : _a.write(data);
        } catch {
        }
      });
      return settleDetached(child2, timeoutMs, resolve, abortSignal);
    }
    const shell = defaultShell();
    const id = newId();
    prepareUnixShellEnv(shell, id, env);
    const base = shellBaseName(shell);
    const args = base === "zsh" || base === "bash" ? ["-ilc", command] : ["-lc", command];
    const child = node_child_process.spawn(shell, args, { cwd, env });
    onStdin == null ? void 0 : onStdin((data) => {
      var _a;
      try {
        (_a = child.stdin) == null ? void 0 : _a.write(data);
      } catch {
      }
    });
    return settleDetached(child, timeoutMs, resolve, abortSignal);
  });
}
function runDetachedPty(command, cwd, timeoutMs, onChunk, abortSignal, onStdin) {
  return new Promise((resolve) => {
    if (abortSignal == null ? void 0 : abortSignal.aborted) {
      resolve({ stdout: "", stderr: "Aborted", exitCode: null });
      return;
    }
    const env = cleanEnv$1();
    const shell = defaultShell();
    const id = newId();
    if (isWin()) prepareWindowsPowerShellEnv(shell, id, env);
    const base = shellBaseName(shell);
    let args;
    if (isWin() && (base === "powershell" || base === "pwsh")) {
      args = ["-NoLogo", "-Command", command];
    } else if (isWin() && base === "cmd") {
      args = ["/d", "/s", "/c", command];
    } else if (base === "zsh") {
      args = [
        "-lc",
        `source "$HOME/.zshrc" >/dev/null 2>&1 || true; ${command}`
      ];
    } else if (base === "bash") {
      args = [
        "-lc",
        `eval "$(bash -ic 'alias -p' 2>/dev/null)"; shopt -s expand_aliases 2>/dev/null || true; ${command}`
      ];
    } else {
      args = ["-lc", command];
    }
    let output = "";
    let settled = false;
    let pty;
    try {
      pty = nodePty.spawn(shell, args, {
        name: "xterm-256color",
        cols: 120,
        rows: 40,
        cwd,
        env
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      onChunk(message);
      resolve({ stdout: "", stderr: message, exitCode: 1 });
      return;
    }
    const finish = (exitCode, timedOut) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      abortSignal == null ? void 0 : abortSignal.removeEventListener("abort", onAbort);
      try {
        pty.kill();
      } catch {
      }
      resolve({
        stdout: output,
        stderr: "",
        exitCode,
        timedOut
      });
    };
    const onAbort = () => finish(null);
    abortSignal == null ? void 0 : abortSignal.addEventListener("abort", onAbort, { once: true });
    onStdin == null ? void 0 : onStdin((data) => {
      try {
        if (!settled) pty.write(data);
      } catch {
      }
    });
    const timer = setTimeout(() => finish(null, true), timeoutMs);
    pty.onData((chunk) => {
      output += chunk;
      if (output.length > 1e5) output = output.slice(-1e5);
      onChunk(chunk);
    });
    pty.onExit(({ exitCode }) => finish(exitCode ?? 0));
  });
}
function settleDetached(child, timeoutMs, resolve, abortSignal) {
  var _a, _b;
  let stdout = "";
  let stderr = "";
  let settled = false;
  const finish = (result, kill = false) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    abortSignal == null ? void 0 : abortSignal.removeEventListener("abort", onAbort);
    if (kill) {
      try {
        child.kill("SIGKILL");
      } catch {
      }
    }
    resolve(result);
  };
  const onAbort = () => finish({ stdout, stderr: stderr || "Aborted", exitCode: null }, true);
  if (abortSignal == null ? void 0 : abortSignal.aborted) {
    onAbort();
    return;
  }
  abortSignal == null ? void 0 : abortSignal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    finish({ stdout, stderr, exitCode: null, timedOut: true }, true);
  }, timeoutMs);
  (_a = child.stdout) == null ? void 0 : _a.on("data", (d) => {
    stdout += d.toString("utf8");
  });
  (_b = child.stderr) == null ? void 0 : _b.on("data", (d) => {
    stderr += d.toString("utf8");
  });
  child.on("close", (code) => {
    finish({ stdout, stderr, exitCode: code });
  });
  child.on("error", (err) => {
    finish({
      stdout,
      stderr: stderr || (err instanceof Error ? err.message : String(err)),
      exitCode: null
    });
  });
}
let winOpenSshDir = null;
function setWinOpenSshDir(dir) {
  winOpenSshDir = dir && dir.trim() ? dir : null;
  sshPathCache = void 0;
  scpPathCache = void 0;
}
function homeDir() {
  if (process.platform === "win32") {
    return process.env.USERPROFILE || process.env.HOME || os.homedir();
  }
  return process.env.HOME || os.homedir();
}
function cleanEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  if (process.platform === "win32") {
    const sysRoot = process.env.SystemRoot || "C:\\Windows";
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "Path";
    const current = env[pathKey] || env.PATH || env.Path || "";
    const extras = [
      winOpenSshDir,
      path.join(sysRoot, "System32", "OpenSSH"),
      path.join(sysRoot, "System32")
    ].filter((p) => Boolean(p));
    const parts = [
      ...extras,
      ...current.split(";").map((p) => p.trim()).filter(Boolean)
    ];
    env[pathKey] = [...new Set(parts)].join(";");
    if (!env.HOME) env.HOME = homeDir();
    if (!env.USERPROFILE) env.USERPROFILE = homeDir();
  } else if (!env.PATH) {
    env.PATH = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
  }
  if (!env.TERM) env.TERM = "xterm-256color";
  if (!env.HOME) env.HOME = homeDir();
  return env;
}
function createAskpassHandle(password) {
  const dir = node_fs.mkdtempSync(path.join(os.tmpdir(), "drift-askpass-"));
  const pwFile = path.join(dir, "pw");
  node_fs.writeFileSync(pwFile, password, { encoding: "utf8", mode: 384 });
  let script;
  if (process.platform === "win32") {
    script = path.join(dir, "askpass.cmd");
    node_fs.writeFileSync(
      script,
      `@echo off\r
type "${pwFile.replace(/"/g, "")}"\r
`,
      "utf8"
    );
  } else {
    script = path.join(dir, "askpass.sh");
    node_fs.writeFileSync(script, `#!/bin/sh
exec cat ${JSON.stringify(pwFile)}
`, {
      encoding: "utf8",
      mode: 448
    });
    try {
      node_fs.chmodSync(script, 448);
    } catch {
    }
  }
  return {
    env: {
      SSH_ASKPASS: script,
      SSH_ASKPASS_REQUIRE: "force",
      DISPLAY: process.env.DISPLAY || ":0"
    },
    cleanup: () => {
      try {
        node_fs.rmSync(dir, { recursive: true, force: true });
      } catch {
      }
    }
  };
}
function systemOpenSshDir() {
  if (process.platform !== "win32") return null;
  const sysRoot = process.env.SystemRoot || "C:\\Windows";
  const dir = path.join(sysRoot, "System32", "OpenSSH");
  return node_fs.existsSync(path.join(dir, "ssh.exe")) ? dir : null;
}
function whichOnPath(exe) {
  if (process.platform !== "win32") {
    const probe2 = node_child_process.spawnSync("which", [exe], { encoding: "utf8" });
    const line2 = (probe2.stdout || "").trim().split("\n")[0];
    return line2 && node_fs.existsSync(line2) ? line2 : null;
  }
  const probe = node_child_process.spawnSync("where.exe", [exe], {
    encoding: "utf8",
    env: cleanEnv(),
    windowsHide: true
  });
  const line = (probe.stdout || "").split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0 && node_fs.existsSync(s));
  return line || null;
}
let sshPathCache;
let scpPathCache;
function resolveWinClient(kind) {
  const cached = kind === "ssh" ? sshPathCache : scpPathCache;
  if (cached) return cached;
  const exe = `${kind}.exe`;
  const candidates = [];
  const systemDir = systemOpenSshDir();
  if (systemDir) candidates.push(path.join(systemDir, exe));
  if (winOpenSshDir) candidates.push(path.join(winOpenSshDir, exe));
  const resourcesPath = process.resourcesPath;
  if (typeof resourcesPath === "string") {
    candidates.push(path.join(resourcesPath, "win-openssh", exe));
  }
  let resolved;
  for (const candidate of candidates) {
    if (node_fs.existsSync(candidate)) {
      resolved = candidate;
      break;
    }
  }
  if (!resolved) {
    resolved = whichOnPath(exe) || whichOnPath(kind) || exe;
  }
  if (kind === "ssh") sshPathCache = resolved;
  else scpPathCache = resolved;
  return resolved;
}
function sshMuxSupported() {
  return process.platform !== "win32";
}
function createNonMuxAskpass(password) {
  const pw = password == null ? void 0 : password.trim();
  if (!pw) return null;
  return createAskpassHandle(pw);
}
function pushPasswordAuthOptions(args, opts) {
  args.push("-o", "NumberOfPasswordPrompts=1");
  args.push(
    "-o",
    (opts == null ? void 0 : opts.allowPublicKey) ? "PreferredAuthentications=publickey,password,keyboard-interactive" : "PreferredAuthentications=password,keyboard-interactive"
  );
}
function sshDriftDir() {
  const dir = path.join(homeDir(), ".ssh", "drift");
  node_fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function toOpenSshPath(p) {
  return process.platform === "win32" ? p.replace(/\\/g, "/") : p;
}
function sshControlPath(session) {
  return toOpenSshPath(path.join(sshDriftDir(), "cm-%C"));
}
function sshKnownHostsPath() {
  return toOpenSshPath(path.join(sshDriftDir(), "known_hosts"));
}
function pushHostKeyOptions(args) {
  args.push("-o", "StrictHostKeyChecking=accept-new");
  args.push("-o", `UserKnownHostsFile=${sshKnownHostsPath()}`);
}
function pushMuxOptions(args, session) {
  if (sshMuxSupported()) {
    args.push("-o", "ControlMaster=auto");
    args.push("-o", `ControlPath=${sshControlPath()}`);
    args.push("-o", "ControlPersist=600");
    return;
  }
  args.push("-o", "ControlMaster=no");
}
function buildSshArgs(session, opts) {
  const args = [];
  if ((opts == null ? void 0 : opts.tty) !== false) args.push("-tt");
  if (session.port) args.push("-p", String(session.port));
  if (session.identityFile) args.push("-i", expandHome(session.identityFile));
  if (session.proxyJump) args.push("-J", session.proxyJump);
  pushHostKeyOptions(args);
  pushMuxOptions(args);
  if (opts == null ? void 0 : opts.batch) args.push("-o", "BatchMode=yes");
  args.push(`${session.user}@${session.host}`);
  return args;
}
function expandHome(p) {
  if (p === "~") return homeDir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(homeDir(), p.slice(2));
  }
  return p;
}
function sshBinary() {
  if (process.platform === "win32") return resolveWinClient("ssh");
  return "/usr/bin/ssh";
}
function buildRemoteShellCommand(startDir) {
  const cd = startDir ? `cd ${shellQuote(startDir)} 2>/dev/null || true; ` : "";
  return cd + `shell=\${SHELL:-/bin/bash}; base=\${shell##*/}; if [ "$base" = zsh ]; then exec "$shell" -i -c "pwd_report(){ printf '\\033]7;file://%s%s\\033\\\\' \\"\\\${HOST:-localhost}\\" \\"\\$PWD\\"; }; precmd_functions+=(pwd_report); [[ -f ~/.zshrc ]] && source ~/.zshrc; exec zsh -i"; else export PROMPT_COMMAND='printf "\\033]7;file://%s%s\\033\\\\" "\${HOSTNAME:-\${HOST:-localhost}}" "$PWD"'; exec "$shell" -i; fi`;
}
function createSshPty(session, opts) {
  var _a, _b;
  const id = newId();
  const args = buildSshArgs(session, { tty: true });
  const storedPassword = ((_a = opts == null ? void 0 : opts.password) == null ? void 0 : _a.trim()) || "";
  const ptyPassword = !((_b = session.identityFile) == null ? void 0 : _b.trim()) && storedPassword ? storedPassword : "";
  if (ptyPassword) {
    args.push("-o", "NumberOfPasswordPrompts=1");
  }
  args.push(buildRemoteShellCommand(session.startDir));
  const bin = sshBinary();
  const askpass = ptyPassword ? createAskpassHandle(ptyPassword) : null;
  const env = { ...cleanEnv(), ...(askpass == null ? void 0 : askpass.env) ?? {} };
  let pty;
  try {
    pty = nodePty.spawn(bin, args, {
      name: "xterm-256color",
      cols: (opts == null ? void 0 : opts.cols) ?? 120,
      rows: (opts == null ? void 0 : opts.rows) ?? 30,
      cwd: homeDir(),
      env
    });
  } catch (err) {
    askpass == null ? void 0 : askpass.cleanup();
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not start SSH client (${bin}): ${detail}` + (process.platform === "win32" ? ". Reinstall Drift so the bundled OpenSSH client is present." : "")
    );
  }
  let disposed = false;
  let cwdGuess = session.startDir || "~";
  const listeners = /* @__PURE__ */ new Set();
  const exitListeners = /* @__PURE__ */ new Set();
  pty.onData((data) => {
    for (const cb of listeners) cb(data);
  });
  pty.onExit(({ exitCode, signal }) => {
    askpass == null ? void 0 : askpass.cleanup();
    for (const cb of exitListeners) {
      cb({ exitCode, signal: signal ?? void 0 });
    }
  });
  return {
    id,
    session,
    authPassword: storedPassword || void 0,
    get target() {
      return {
        kind: "ssh",
        sessionId: session.id,
        hostLabel: session.name || `${session.user}@${session.host}`,
        cwd: cwdGuess
      };
    },
    onData(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onExit(cb) {
      exitListeners.add(cb);
      return () => exitListeners.delete(cb);
    },
    write(data) {
      if (!disposed) pty.write(data);
    },
    resize(cols, rows) {
      if (!disposed) pty.resize(cols, rows);
    },
    async exec(command, execOpts) {
      return runSshExec(
        session,
        command,
        (execOpts == null ? void 0 : execOpts.cwd) ?? cwdGuess,
        execOpts == null ? void 0 : execOpts.timeoutMs,
        storedPassword || void 0,
        execOpts == null ? void 0 : execOpts.stdin,
        execOpts == null ? void 0 : execOpts.onChunk,
        execOpts == null ? void 0 : execOpts.abortSignal,
        execOpts == null ? void 0 : execOpts.onStdin
      );
    },
    async getCwd() {
      return cwdGuess;
    },
    setCwd(cwd) {
      if (cwd.trim()) cwdGuess = cwd.trim();
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      exitListeners.clear();
      askpass == null ? void 0 : askpass.cleanup();
      try {
        pty.kill();
      } catch {
      }
    }
  };
}
async function installAuthorizedKey(session, publicKeyLine, password) {
  const key = publicKeyLine.trim();
  const pw = password.trim();
  if (!key) return { ok: false, message: "empty_key" };
  if (!pw) return { ok: false, message: "empty_password" };
  const remote = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && KEY=${shellQuote(key)}; grep -qxF "$KEY" ~/.ssh/authorized_keys 2>/dev/null || printf '%s\\n' "$KEY" >> ~/.ssh/authorized_keys`;
  const args = buildSshArgs(
    { ...session, identityFile: void 0 },
    { tty: false, batch: false }
  );
  args.push("-o", "NumberOfPasswordPrompts=1");
  args.push("-o", "PreferredAuthentications=password,keyboard-interactive");
  args.push(remote);
  const askpass = createAskpassHandle(pw);
  const env = { ...cleanEnv(), ...askpass.env };
  try {
    const result = await new Promise((resolve) => {
      const child = node_child_process.spawn(sshBinary(), args, {
        env,
        windowsHide: true
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill("SIGKILL");
        resolve({ stdout, stderr, exitCode: null, timedOut: true });
      }, 45e3);
      child.stdout.on("data", (d) => {
        stdout += d.toString("utf8");
      });
      child.stderr.on("data", (d) => {
        stderr += d.toString("utf8");
      });
      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          stdout,
          stderr: stderr || err.message,
          exitCode: 1
        });
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ stdout, stderr, exitCode: code });
      });
    });
    if (result.timedOut) {
      return { ok: false, message: "timed_out" };
    }
    if (result.exitCode === 0) return { ok: true };
    const detail = (result.stderr || result.stdout || "").trim();
    return {
      ok: false,
      message: detail.slice(0, 400) || `exit_${result.exitCode ?? "null"}`
    };
  } finally {
    askpass.cleanup();
  }
}
function shellQuote(s) {
  return `'${s.replace(/'/g, `'"'"'`)}'`;
}
function scpBinary() {
  if (process.platform === "win32") return resolveWinClient("scp");
  return "/usr/bin/scp";
}
function buildScpArgs(session, opts) {
  var _a;
  const args = ["-r"];
  if (session.port) args.push("-P", String(session.port));
  if (session.identityFile) args.push("-i", expandHome(session.identityFile));
  if (session.proxyJump) args.push("-o", `ProxyJump=${session.proxyJump}`);
  pushHostKeyOptions(args);
  pushMuxOptions(args);
  if (opts == null ? void 0 : opts.passwordAuth) {
    pushPasswordAuthOptions(args, {
      allowPublicKey: Boolean((_a = session.identityFile) == null ? void 0 : _a.trim())
    });
  } else if ((opts == null ? void 0 : opts.batch) !== false) {
    args.push("-o", "BatchMode=yes");
  }
  return args;
}
function rsyncBinary() {
  if (process.platform === "win32") return "rsync";
  for (const candidate of [
    "/opt/homebrew/bin/rsync",
    "/usr/local/bin/rsync",
    "/usr/bin/rsync"
  ]) {
    if (node_fs.existsSync(candidate)) return candidate;
  }
  return "rsync";
}
let progress2Support = null;
function rsyncSupportsProgress2(bin) {
  var _a;
  if (progress2Support != null) return progress2Support;
  const probe = node_child_process.spawnSync(bin, ["--info=progress2"], {
    encoding: "utf8",
    timeout: 3e3
  });
  const err = `${probe.stderr || ""}${probe.stdout || ""}${((_a = probe.error) == null ? void 0 : _a.message) || ""}`;
  progress2Support = !/unrecognized option|--info/i.test(err);
  return progress2Support;
}
function buildRsyncShell(session, opts) {
  var _a;
  const parts = [sshBinary()];
  if (session.port) parts.push("-p", String(session.port));
  if (session.identityFile) parts.push("-i", expandHome(session.identityFile));
  if (session.proxyJump) parts.push("-o", `ProxyJump=${session.proxyJump}`);
  pushHostKeyOptions(parts);
  pushMuxOptions(parts);
  if (opts == null ? void 0 : opts.passwordAuth) {
    pushPasswordAuthOptions(parts, {
      allowPublicKey: Boolean((_a = session.identityFile) == null ? void 0 : _a.trim())
    });
  } else {
    parts.push("-o", "BatchMode=yes");
  }
  return parts.map((p) => /\s/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p).join(" ");
}
function parseProgress2(chunk) {
  const text = chunk.replace(/\r/g, "\n");
  let best = null;
  for (const line of text.split("\n")) {
    const m = line.match(/([\d,]+)\s+(\d+)%/);
    if (!m) continue;
    best = {
      transferred: Number(m[1].replace(/,/g, "")),
      percent: Math.min(100, Number(m[2]))
    };
  }
  return best;
}
function applyClassicProgress(state, chunk, total) {
  const text = chunk.replace(/\r/g, "\n");
  let latest = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const prog = line.match(/^([\d,]+)\s+(\d+)%/);
    if (prog) {
      const fileBytes = Number(prog[1].replace(/,/g, ""));
      const filePct = Math.min(100, Number(prog[2]));
      const transferred = Math.min(
        total || Number.POSITIVE_INFINITY,
        state.currentFileStart + fileBytes
      );
      const percent = total > 0 ? Math.min(99, Math.round(transferred / total * 100)) : filePct;
      latest = {
        transferred: Number.isFinite(transferred) ? transferred : fileBytes,
        total: total || fileBytes || 1,
        percent,
        currentName: state.currentName
      };
      if (filePct >= 100 || /\(xfer#\d+/i.test(line)) {
        state.completedBytes = Math.max(
          state.completedBytes,
          state.currentFileStart + fileBytes
        );
        state.currentFileStart = state.completedBytes;
      }
      continue;
    }
    if (!line.includes("%") && !line.startsWith("rsync:") && !line.startsWith("building") && !line.startsWith("sent ") && !line.startsWith("total ") && !/^opening /i.test(line)) {
      state.currentName = path.basename(line.replace(/\/$/, ""));
      state.currentFileStart = state.completedBytes;
    }
  }
  return latest;
}
async function totalLocalBytes(paths) {
  let total = 0;
  async function walk(p) {
    let st;
    try {
      st = await promises.stat(p);
    } catch {
      return;
    }
    if (st.isFile()) {
      total += st.size;
      return;
    }
    if (!st.isDirectory()) return;
    let entries;
    try {
      entries = await promises.readdir(p);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      await walk(path.join(p, name));
    }
  }
  for (const p of paths) await walk(p);
  return total;
}
const TRANSFER_IDLE_MS = 10 * 60 * 1e3;
const TRANSFER_MAX_MS = 24 * 60 * 60 * 1e3;
function createIdleWatch(onTimeout, opts) {
  const idleMs = (opts == null ? void 0 : opts.idleMs) ?? TRANSFER_IDLE_MS;
  const maxMs = (opts == null ? void 0 : opts.maxMs) ?? TRANSFER_MAX_MS;
  let lastActivity = Date.now();
  const started2 = Date.now();
  let fired = false;
  const tick = setInterval(() => {
    if (fired) return;
    const now = Date.now();
    if (now - started2 >= maxMs) {
      fired = true;
      onTimeout("max");
      return;
    }
    if (now - lastActivity >= idleMs) {
      fired = true;
      onTimeout("idle");
    }
  }, 5e3);
  return {
    touch: () => {
      lastActivity = Date.now();
    },
    clear: () => clearInterval(tick)
  };
}
function resolveTransferIdleMs(optsTimeoutMs) {
  if (optsTimeoutMs != null && optsTimeoutMs > TRANSFER_IDLE_MS) {
    return optsTimeoutMs;
  }
  return TRANSFER_IDLE_MS;
}
function probeRemoteFileSize(session, remotePath, env, passwordAuth) {
  var _a;
  const cmd = `stat -c%s -- ${shellQuote(remotePath)} 2>/dev/null || wc -c < ${shellQuote(remotePath)} 2>/dev/null`;
  const args = buildSshArgs(
    { ...session },
    { tty: false, batch: !passwordAuth }
  );
  if (passwordAuth) {
    pushPasswordAuthOptions(args, {
      allowPublicKey: Boolean((_a = session.identityFile) == null ? void 0 : _a.trim())
    });
  }
  args.push(cmd);
  return new Promise((resolve) => {
    const child = node_child_process.spawn(sshBinary(), args, {
      env,
      windowsHide: true
    });
    let stdout = "";
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done(null);
    }, 8e3);
    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.on("error", () => done(null));
    child.on("close", (code) => {
      if (code !== 0) {
        done(null);
        return;
      }
      const n = Number((stdout.trim().split(/\s+/).pop() || "").replace(/,/g, ""));
      done(Number.isFinite(n) && n >= 0 ? n : null);
    });
  });
}
function joinRemoteDir(remoteDir, name) {
  const base = remoteDir.trim() || "~";
  if (base === "~") return `~/${name}`;
  return `${base.replace(/\/?$/, "/")}${name}`;
}
async function uploadFilesViaScp(session, localPaths, remoteDir, opts) {
  var _a;
  const cleaned = localPaths.map((p) => p.trim()).filter(Boolean);
  if (!cleaned.length) return { error: "No files" };
  if ((_a = opts == null ? void 0 : opts.abortSignal) == null ? void 0 : _a.aborted) return { error: "Aborted" };
  const idleMs = resolveTransferIdleMs(opts == null ? void 0 : opts.timeoutMs);
  const onProgress = opts == null ? void 0 : opts.onProgress;
  const abortSignal = opts == null ? void 0 : opts.abortSignal;
  const askpass = createNonMuxAskpass(opts == null ? void 0 : opts.password);
  const passwordAuth = Boolean(askpass);
  const transferEnv = askpass ? { ...cleanEnv(), ...askpass.env } : process.env;
  const remote = remoteDir.trim() || "~";
  const dest = `${session.user}@${session.host}:${remote.replace(/\/?$/, "/")}`;
  const total = await totalLocalBytes(cleaned);
  onProgress == null ? void 0 : onProgress({
    transferred: 0,
    total: total || 1,
    percent: 0,
    currentName: path.basename(cleaned[0] || "")
  });
  try {
    const tryRsync = (progressMode) => new Promise((resolve) => {
      const args = [
        "-a",
        ...progressMode === "progress2" ? ["--info=progress2"] : ["--progress"],
        "-e",
        buildRsyncShell(session, { passwordAuth }),
        ...cleaned,
        dest
      ];
      const child = node_child_process.spawn(rsyncBinary(), args, {
        env: transferEnv,
        windowsHide: true
      });
      let stderr = "";
      let settled = false;
      const classicState = {
        completedBytes: 0,
        currentFileStart: 0,
        currentName: path.basename(cleaned[0] || "")
      };
      let watch;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        watch == null ? void 0 : watch.clear();
        abortSignal == null ? void 0 : abortSignal.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const onAbort = () => {
        try {
          child.kill("SIGKILL");
        } catch {
        }
        finish({ error: "Aborted" });
      };
      if (abortSignal == null ? void 0 : abortSignal.aborted) {
        onAbort();
        return;
      }
      abortSignal == null ? void 0 : abortSignal.addEventListener("abort", onAbort, { once: true });
      watch = createIdleWatch(
        (reason) => {
          child.kill("SIGKILL");
          finish({
            error: reason === "max" ? "Upload exceeded maximum duration" : "Upload timed out (no progress)"
          });
        },
        { idleMs }
      );
      const onChunk = (d) => {
        watch == null ? void 0 : watch.touch();
        const text = d.toString("utf8");
        stderr += text;
        if (!onProgress) return;
        if (progressMode === "progress2") {
          const parsed = parseProgress2(text);
          if (!parsed) return;
          const transferred = parsed.transferred;
          const percent = total > 0 ? Math.min(99, Math.round(transferred / total * 100)) : parsed.percent;
          onProgress({
            transferred: total > 0 ? Math.min(transferred, total) : transferred,
            total: total || transferred || 1,
            percent,
            currentName: classicState.currentName
          });
          return;
        }
        const latest = applyClassicProgress(classicState, text, total);
        if (latest) onProgress(latest);
      };
      child.stdout.on("data", onChunk);
      child.stderr.on("data", onChunk);
      child.on("error", (err) => {
        if (err.code === "ENOENT") finish("missing");
        else finish({ error: err.message });
      });
      child.on("close", (code) => {
        if (code === 0) {
          onProgress == null ? void 0 : onProgress({
            transferred: total,
            total: total || 1,
            percent: 100
          });
          finish({ ok: true });
          return;
        }
        const errText = (stderr || `rsync exit ${code}`).trim();
        if (progressMode === "progress2" && /unrecognized option|--info/i.test(errText)) {
          finish("unsupported");
          return;
        }
        finish({ error: errText.slice(0, 400) });
      });
    });
    const bin = rsyncBinary();
    const preferClassic = !rsyncSupportsProgress2(bin);
    let rsyncResult = await tryRsync(preferClassic ? "classic" : "progress2");
    if (rsyncResult === "unsupported") {
      rsyncResult = await tryRsync("classic");
    }
    if (rsyncResult !== "missing" && rsyncResult !== "unsupported") {
      return rsyncResult;
    }
    let doneBytes = 0;
    for (const src of cleaned) {
      let size = 0;
      try {
        size = await totalLocalBytes([src]);
      } catch {
        size = 0;
      }
      const name = path.basename(src);
      const remoteFile = joinRemoteDir(remote, name);
      onProgress == null ? void 0 : onProgress({
        transferred: doneBytes,
        total: total || 1,
        percent: total > 0 ? Math.min(99, Math.round(doneBytes / total * 100)) : 0,
        currentName: name
      });
      const args = [
        ...buildScpArgs(session, {
          batch: !passwordAuth,
          passwordAuth
        }),
        src,
        dest
      ];
      if (abortSignal == null ? void 0 : abortSignal.aborted) return { error: "Aborted" };
      const one = await new Promise((resolve) => {
        var _a2;
        const child = node_child_process.spawn(scpBinary(), args, {
          env: transferEnv,
          windowsHide: true
        });
        let stderr = "";
        let settled = false;
        let lastRemoteBytes = 0;
        let watch;
        let poll;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          if (poll) clearInterval(poll);
          watch == null ? void 0 : watch.clear();
          abortSignal == null ? void 0 : abortSignal.removeEventListener("abort", onAbort);
          resolve(result);
        };
        const onAbort = () => {
          try {
            child.kill("SIGKILL");
          } catch {
          }
          finish({ error: "Aborted" });
        };
        if (abortSignal == null ? void 0 : abortSignal.aborted) {
          onAbort();
          return;
        }
        abortSignal == null ? void 0 : abortSignal.addEventListener("abort", onAbort, { once: true });
        watch = createIdleWatch(
          (reason) => {
            child.kill("SIGKILL");
            finish({
              error: reason === "max" ? "Upload exceeded maximum duration" : "Upload timed out (no progress)"
            });
          },
          { idleMs }
        );
        const emitPartial = (fileBytes, heartbeat) => {
          const transferred = Math.min(doneBytes + fileBytes, total || doneBytes + fileBytes);
          onProgress == null ? void 0 : onProgress({
            transferred: Math.max(transferred, 0),
            total: total || 1,
            percent: total > 0 ? Math.min(99, Math.round(transferred / total * 100)) : 0,
            currentName: name
          });
          if (!heartbeat && fileBytes > lastRemoteBytes) {
            lastRemoteBytes = fileBytes;
            watch == null ? void 0 : watch.touch();
          }
        };
        poll = setInterval(() => {
          void probeRemoteFileSize(
            session,
            remoteFile,
            transferEnv,
            passwordAuth
          ).then((n) => {
            if (settled) return;
            if (n != null) emitPartial(n, false);
            else emitPartial(lastRemoteBytes, true);
          });
        }, 1e3);
        child.stderr.on("data", (d) => {
          watch == null ? void 0 : watch.touch();
          stderr += d.toString("utf8");
        });
        (_a2 = child.stdout) == null ? void 0 : _a2.on("data", () => watch == null ? void 0 : watch.touch());
        child.on("error", (err) => finish({ error: err.message }));
        child.on("close", (code) => {
          if (code === 0) finish({ ok: true });
          else
            finish({
              error: (stderr || `scp exit ${code}`).trim().slice(0, 400)
            });
        });
      });
      if ("error" in one) return one;
      doneBytes += size;
      onProgress == null ? void 0 : onProgress({
        transferred: Math.min(doneBytes, total || doneBytes),
        total: total || doneBytes || 1,
        percent: total > 0 ? Math.min(100, Math.round(doneBytes / total * 100)) : 100,
        currentName: name
      });
    }
    return { ok: true };
  } finally {
    askpass == null ? void 0 : askpass.cleanup();
  }
}
async function downloadFilesViaScp(session, remotePaths, localDir, opts) {
  const cleaned = remotePaths.map((p) => p.trim()).filter(Boolean);
  if (!cleaned.length) return { error: "No files" };
  const destDir = localDir.trim();
  if (!destDir) return { error: "No destination" };
  const idleMs = resolveTransferIdleMs(opts == null ? void 0 : opts.timeoutMs);
  const onProgress = opts == null ? void 0 : opts.onProgress;
  const askpass = createNonMuxAskpass(opts == null ? void 0 : opts.password);
  const passwordAuth = Boolean(askpass);
  const transferEnv = askpass ? { ...cleanEnv(), ...askpass.env } : process.env;
  const remotes = cleaned.map(
    (p) => `${session.user}@${session.host}:${p}`
  );
  const dest = destDir.replace(/\/?$/, "/");
  let totalBytes = 0;
  const remoteSizes = [];
  for (const p of cleaned) {
    const n = await probeRemoteFileSize(
      session,
      p,
      transferEnv,
      passwordAuth
    );
    remoteSizes.push(n ?? 0);
    totalBytes += n ?? 0;
  }
  onProgress == null ? void 0 : onProgress({
    transferred: 0,
    total: totalBytes || 1,
    percent: 0,
    currentName: path.basename(cleaned[0] || "")
  });
  try {
    const tryRsync = (progressMode) => new Promise((resolve) => {
      const args = [
        "-a",
        ...progressMode === "progress2" ? ["--info=progress2"] : ["--progress"],
        "-e",
        buildRsyncShell(session, { passwordAuth }),
        ...remotes,
        dest
      ];
      const child = node_child_process.spawn(rsyncBinary(), args, {
        env: transferEnv,
        windowsHide: true
      });
      let stderr = "";
      let settled = false;
      const classicState = {
        completedBytes: 0,
        currentFileStart: 0,
        currentName: path.basename(cleaned[0] || "")
      };
      const finish = (result) => {
        if (settled) return;
        settled = true;
        watch.clear();
        resolve(result);
      };
      const watch = createIdleWatch(
        (reason) => {
          child.kill("SIGKILL");
          finish({
            error: reason === "max" ? "Download exceeded maximum duration" : "Download timed out (no progress)"
          });
        },
        { idleMs }
      );
      const onChunk = (d) => {
        watch.touch();
        const text = d.toString("utf8");
        stderr += text;
        if (!onProgress) return;
        if (progressMode === "progress2") {
          const parsed = parseProgress2(text);
          if (!parsed) return;
          const transferred = parsed.transferred;
          const knownTotal = totalBytes > 0 ? totalBytes : Math.max(transferred, 1);
          onProgress({
            transferred: Math.min(transferred, knownTotal),
            total: knownTotal,
            percent: totalBytes > 0 ? Math.min(99, Math.round(transferred / totalBytes * 100)) : Math.min(99, parsed.percent),
            currentName: classicState.currentName
          });
          return;
        }
        const latest = applyClassicProgress(
          classicState,
          text,
          totalBytes
        );
        if (latest) onProgress(latest);
      };
      child.stdout.on("data", onChunk);
      child.stderr.on("data", onChunk);
      child.on("error", (err) => {
        if (err.code === "ENOENT") finish("missing");
        else finish({ error: err.message });
      });
      child.on("close", (code) => {
        if (code === 0) {
          onProgress == null ? void 0 : onProgress({
            transferred: totalBytes || 1,
            total: totalBytes || 1,
            percent: 100
          });
          finish({ ok: true });
          return;
        }
        const errText = (stderr || `rsync exit ${code}`).trim();
        if (progressMode === "progress2" && /unrecognized option|--info/i.test(errText)) {
          finish("unsupported");
          return;
        }
        finish({ error: errText.slice(0, 400) });
      });
    });
    const bin = rsyncBinary();
    const preferClassic = !rsyncSupportsProgress2(bin);
    let rsyncResult = await tryRsync(preferClassic ? "classic" : "progress2");
    if (rsyncResult === "unsupported") {
      rsyncResult = await tryRsync("classic");
    }
    if (rsyncResult !== "missing" && rsyncResult !== "unsupported") {
      return rsyncResult;
    }
    let doneBytes = 0;
    for (let i = 0; i < remotes.length; i++) {
      const remote = remotes[i];
      const remotePath = cleaned[i];
      const name = path.basename(remotePath);
      const expected = remoteSizes[i] ?? 0;
      const localPath = path.join(destDir, name);
      onProgress == null ? void 0 : onProgress({
        transferred: doneBytes,
        total: totalBytes || 1,
        percent: totalBytes > 0 ? Math.min(99, Math.round(doneBytes / totalBytes * 100)) : 0,
        currentName: name
      });
      const args = [
        ...buildScpArgs(session, {
          batch: !passwordAuth,
          passwordAuth
        }),
        remote,
        dest
      ];
      const one = await new Promise((resolve) => {
        var _a;
        const child = node_child_process.spawn(scpBinary(), args, {
          env: transferEnv,
          windowsHide: true
        });
        let stderr = "";
        let settled = false;
        let lastLocalBytes = 0;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          clearInterval(poll);
          watch.clear();
          resolve(result);
        };
        const watch = createIdleWatch(
          (reason) => {
            child.kill("SIGKILL");
            finish({
              error: reason === "max" ? "Download exceeded maximum duration" : "Download timed out (no progress)"
            });
          },
          { idleMs }
        );
        const emitPartial = (fileBytes, heartbeat) => {
          const transferred = doneBytes + fileBytes;
          const knownTotal = totalBytes > 0 ? totalBytes : Math.max(transferred, expected, 1);
          onProgress == null ? void 0 : onProgress({
            transferred: Math.min(transferred, knownTotal),
            total: knownTotal,
            percent: knownTotal > 0 ? Math.min(99, Math.round(transferred / knownTotal * 100)) : 0,
            currentName: name
          });
          if (!heartbeat && fileBytes > lastLocalBytes) {
            lastLocalBytes = fileBytes;
            watch.touch();
          }
        };
        const poll = setInterval(() => {
          void promises.stat(localPath).then((st) => {
            if (settled) return;
            if (st.isFile()) emitPartial(st.size, false);
            else emitPartial(lastLocalBytes, true);
          }).catch(() => {
            if (!settled) emitPartial(lastLocalBytes, true);
          });
        }, 500);
        child.stderr.on("data", (d) => {
          watch.touch();
          stderr += d.toString("utf8");
        });
        (_a = child.stdout) == null ? void 0 : _a.on("data", () => watch.touch());
        child.on("error", (err) => finish({ error: err.message }));
        child.on("close", (code) => {
          if (code === 0) finish({ ok: true });
          else
            finish({
              error: (stderr || `scp exit ${code}`).trim().slice(0, 400)
            });
        });
      });
      if ("error" in one) return one;
      let finalSize = expected;
      try {
        finalSize = (await promises.stat(localPath)).size;
      } catch {
      }
      doneBytes += finalSize;
      onProgress == null ? void 0 : onProgress({
        transferred: Math.min(doneBytes, totalBytes || doneBytes),
        total: totalBytes || doneBytes || 1,
        percent: totalBytes > 0 ? Math.min(100, Math.round(doneBytes / totalBytes * 100)) : 100,
        currentName: name
      });
    }
    return { ok: true };
  } finally {
    askpass == null ? void 0 : askpass.cleanup();
  }
}
function wrapRemoteLoginCommand(cwd, command) {
  const body = [
    `cd ${shellQuote(cwd)} 2>/dev/null || true`,
    command
  ].join("; ");
  const quoted = shellQuote(body);
  return `if [ -n "\${SHELL:-}" ] && [ -x "$SHELL" ]; then exec "$SHELL" -lic ${quoted}; elif [ -x /bin/zsh ]; then exec /bin/zsh -lic ${quoted}; else exec /bin/bash -lic ${quoted}; fi`;
}
function runSshExec(session, command, cwd, timeoutMs = 6e4, password, stdin, onChunk, abortSignal, onStdin) {
  var _a;
  const remote = wrapRemoteLoginCommand(cwd || "~", command);
  const askpass = createNonMuxAskpass(password);
  const passwordAuth = Boolean(askpass);
  const base = buildSshArgs(
    { ...session },
    { tty: true, batch: !passwordAuth }
  );
  if (passwordAuth) {
    pushPasswordAuthOptions(base, {
      allowPublicKey: Boolean((_a = session.identityFile) == null ? void 0 : _a.trim())
    });
  }
  base.push(remote);
  const env = askpass ? { ...cleanEnv(), ...askpass.env } : process.env;
  return new Promise((resolve) => {
    if (abortSignal == null ? void 0 : abortSignal.aborted) {
      askpass == null ? void 0 : askpass.cleanup();
      resolve({ stdout: "", stderr: "Aborted", exitCode: null });
      return;
    }
    const child = node_child_process.spawn(sshBinary(), base, {
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const push = (chunk, sink) => {
      if (sink === "stdout") stdout += chunk;
      else stderr += chunk;
      onChunk == null ? void 0 : onChunk(chunk);
    };
    const finish = (result, kill = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      abortSignal == null ? void 0 : abortSignal.removeEventListener("abort", onAbort);
      if (kill) {
        try {
          child.kill("SIGKILL");
        } catch {
        }
      }
      askpass == null ? void 0 : askpass.cleanup();
      resolve(result);
    };
    const onAbort = () => finish({ stdout, stderr: stderr || "Aborted", exitCode: null }, true);
    abortSignal == null ? void 0 : abortSignal.addEventListener("abort", onAbort, { once: true });
    onStdin == null ? void 0 : onStdin((data) => {
      try {
        if (!settled) child.stdin.write(data);
      } catch {
      }
    });
    const timer = setTimeout(() => {
      finish({ stdout, stderr, exitCode: null, timedOut: true }, true);
    }, timeoutMs);
    child.stdout.on("data", (d) => {
      push(d.toString("utf8"), "stdout");
    });
    child.stderr.on("data", (d) => {
      push(d.toString("utf8"), "stderr");
    });
    child.on("error", (err) => {
      finish({
        stdout,
        stderr: stderr || err.message,
        exitCode: 1
      });
    });
    child.on("close", (code) => {
      finish({ stdout, stderr, exitCode: code });
    });
    const payload = stdin == null ? null : typeof stdin === "string" ? Buffer.from(stdin, "utf8") : stdin;
    if (onStdin && (!payload || payload.length === 0)) {
      return;
    }
    if (!payload || payload.length === 0) {
      child.stdin.end();
      return;
    }
    child.stdin.on("error", () => {
    });
    child.stdin.end(payload);
  });
}
function isAborted(signal) {
  return Boolean(signal == null ? void 0 : signal.aborted);
}
const DEFAULT_MODEL = "composer-2.5";
async function listModels(apiKey) {
  if (!apiKey.trim()) return fallbackModels();
  try {
    const { Cursor } = await import("@cursor/sdk");
    const models = await Cursor.models.list({ apiKey });
    return models.map((m) => ({
      id: m.id,
      displayName: m.displayName || m.id,
      description: m.description
    }));
  } catch {
    return fallbackModels();
  }
}
function fallbackModels() {
  return [
    { id: "auto", displayName: "Auto" },
    { id: DEFAULT_MODEL, displayName: "Composer 2.5" }
  ];
}
async function* sendAgent(input) {
  if (isAborted(input.signal)) {
    yield { type: "status", status: "cancelled", detail: "Stopped" };
    return;
  }
  yield { type: "status", status: "running" };
  if (!input.apiKey.trim()) {
    yield {
      type: "status",
      status: "error",
      detail: "Cursor API key is not set. Open Settings and paste your key."
    };
    return;
  }
  try {
    const sdk = await import("@cursor/sdk");
    if (sdk == null ? void 0 : sdk.Agent) {
      yield* runWithCursorSdk(sdk, input);
      return;
    }
    yield {
      type: "status",
      status: "error",
      detail: "Cursor SDK loaded without Agent export. Reinstall Drift or check @cursor/sdk packaging."
    };
    return;
  } catch (err) {
    if (isAborted(input.signal) || err instanceof Error && err.name === "AbortError") {
      yield { type: "status", status: "cancelled", detail: "Stopped" };
      return;
    }
    yield {
      type: "status",
      status: "error",
      detail: `Cursor SDK unavailable: ${err instanceof Error ? err.message : String(err)}`
    };
    return;
  }
}
function buildPrompt(input) {
  var _a, _b;
  const mode = input.chatMode ?? "agent";
  const modeBlock = mode === "ask" ? [
    "Mode: Ask.",
    "Answer questions only. Explain and advise.",
    "Do NOT propose shell commands to run. Do NOT use propose blocks."
  ] : mode === "plan" ? [
    "Mode: Plan.",
    "Produce a clear numbered plan (3–8 steps) for the request.",
    "Do NOT run or propose executable shell commands. Do NOT use propose blocks.",
    "Optionally end with a short ```plan block listing one step per line."
  ] : [
    "Mode: Agent.",
    "If you need a shell command run on the user's active host, reply with a single fenced block:",
    "```propose",
    "summary: short reason",
    "command: exact shell command",
    "```",
    "To split work into parallel subagent prompt cards on the Drift board, emit one or more:",
    "```spawn",
    "title: short card title",
    "task: full instructions for the subagent",
    "```",
    "Use spawn when the user asks to divide work, run parallel checks, or hand off a subtask.",
    "Do not spawn from inside a subagent task unless the user explicitly asks.",
    "Otherwise answer briefly in plain text."
  ];
  const locale = input.locale === "en" ? "en" : "ko";
  const languageLine = locale === "ko" ? "Respond in Korean (한국어). Keep shell commands and code in their original form." : "Respond in English. Keep shell commands and code in their original form.";
  return [
    "You are assisting inside Drift, a terminal app.",
    languageLine,
    ...modeBlock,
    `Active target: ${JSON.stringify(input.target)}`,
    ((_a = input.context) == null ? void 0 : _a.notes) ? `Context notes: ${input.context.notes}` : "",
    ((_b = input.context) == null ? void 0 : _b.terminalTail) ? `Recent terminal output (scrollback tail):
\`\`\`
${input.context.terminalTail}
\`\`\`` : "",
    "",
    `User: ${input.message}`
  ].filter(Boolean).join("\n");
}
function buildFollowUpPrompt(input) {
  var _a, _b;
  return [
    `Active target: ${JSON.stringify(input.target)}`,
    ((_a = input.context) == null ? void 0 : _a.notes) ? `Context notes: ${input.context.notes}` : "",
    ((_b = input.context) == null ? void 0 : _b.terminalTail) ? `Recent terminal output (scrollback tail):
\`\`\`
${input.context.terminalTail}
\`\`\`` : "",
    "",
    input.message
  ].filter(Boolean).join("\n");
}
function resolveAgentStoreCwd(input) {
  var _a;
  if ((_a = input.agentStoreCwd) == null ? void 0 : _a.trim()) return input.agentStoreCwd.trim();
  if (input.target.kind === "local" && input.target.cwd.startsWith("/")) {
    return input.target.cwd;
  }
  return process.cwd();
}
function extractPlanSteps(text) {
  const fenced = text.match(/```plan\s*([\s\S]*?)```/i);
  const body = (fenced == null ? void 0 : fenced[1]) ?? text;
  const lines = body.split(/\r?\n/).map((l) => l.replace(/^\s*(?:\d+[.)]\s+|[-*]\s+)/, "").trim()).filter((l) => l.length > 0 && l.length < 200);
  if (fenced && lines.length >= 2) return lines.slice(0, 10);
  const numbered = text.split(/\r?\n/).map((l) => {
    var _a, _b;
    return (_b = (_a = l.match(/^\s*\d+[.)]\s+(.+)$/)) == null ? void 0 : _a[1]) == null ? void 0 : _b.trim();
  }).filter((x) => Boolean(x));
  return numbered.length >= 2 ? numbered.slice(0, 10) : null;
}
async function* runWithCursorSdk(sdk, input) {
  var _a, _b, _c, _d, _e, _f;
  const storeCwd = resolveAgentStoreCwd(input);
  const modelId = ((_a = input.modelId) == null ? void 0 : _a.trim()) || DEFAULT_MODEL;
  const chatMode = input.chatMode ?? "agent";
  const images = (input.images || []).filter((img) => {
    var _a2, _b2;
    return ((_a2 = img.data) == null ? void 0 : _a2.trim()) && ((_b2 = img.mimeType) == null ? void 0 : _b2.trim());
  }).slice(0, 5).map((img) => ({
    data: img.data,
    mimeType: img.mimeType
  }));
  if (isAborted(input.signal)) {
    yield { type: "status", status: "cancelled", detail: "Stopped" };
    return;
  }
  const agentOpts = {
    apiKey: input.apiKey,
    model: { id: modelId },
    mode: chatMode === "plan" ? "plan" : "agent",
    local: { cwd: storeCwd }
  };
  let agent;
  let followUp = false;
  const resumeId = (_b = input.agentId) == null ? void 0 : _b.trim();
  if (resumeId) {
    try {
      agent = await sdk.Agent.resume(resumeId, agentOpts);
      followUp = true;
    } catch {
      agent = await sdk.Agent.create(agentOpts);
    }
  } else {
    agent = await sdk.Agent.create(agentOpts);
  }
  yield {
    type: "session",
    agentId: agent.agentId,
    storeCwd
  };
  const prompt = followUp ? buildFollowUpPrompt(input) : buildPrompt(input);
  let run = null;
  const cancelRun = () => {
    if (!run) return;
    void run.cancel().catch(() => {
    });
  };
  try {
    if (isAborted(input.signal)) {
      yield { type: "status", status: "cancelled", detail: "Stopped" };
      return;
    }
    run = await agent.send(
      images.length ? { text: prompt, images } : prompt
    );
    (_c = input.signal) == null ? void 0 : _c.addEventListener("abort", cancelRun, { once: true });
    if (isAborted(input.signal)) {
      cancelRun();
      yield { type: "status", status: "cancelled", detail: "Stopped" };
      return;
    }
    let text = "";
    let lastUsage;
    let toolRuns = 0;
    let toolDone = 0;
    let searches = 0;
    let edits = 0;
    let commands = 0;
    const summaryLine = () => {
      const bits = [];
      if (toolDone > 0) bits.push(`${toolDone} tools`);
      if (searches > 0) bits.push(`${searches} searches`);
      if (edits > 0) bits.push(`${edits} edits`);
      if (commands > 0) bits.push(`${commands} commands`);
      return bits.length ? bits.join(" · ") : void 0;
    };
    yield {
      type: "progress",
      phase: "status",
      title: "Working",
      detail: "Starting…"
    };
    for await (const event of run.stream()) {
      if (isAborted(input.signal)) break;
      if (event.type === "thinking") {
        const snippet = event.text.trim().replace(/\s+/g, " ").slice(0, 140);
        yield {
          type: "progress",
          phase: "thinking",
          title: "Thinking",
          detail: snippet || void 0,
          summary: summaryLine(),
          done: Boolean(event.thinking_duration_ms)
        };
      }
      if (event.type === "task" && (event.text || event.status)) {
        yield {
          type: "progress",
          phase: "task",
          title: ((_d = event.status) == null ? void 0 : _d.trim()) || "Working",
          detail: ((_e = event.text) == null ? void 0 : _e.trim().slice(0, 160)) || void 0,
          summary: summaryLine()
        };
      }
      if (event.type === "tool_call") {
        if (event.status === "running") toolRuns += 1;
        if (event.status === "completed" || event.status === "error") {
          toolDone += 1;
        }
        const kind = classifyToolName(event.name);
        if (event.status === "running") {
          if (kind === "search") searches += 1;
          if (kind === "edit") edits += 1;
          if (kind === "command") commands += 1;
        }
        yield {
          type: "progress",
          phase: "tool",
          title: toolTitle(kind, event.name, event.status),
          detail: toolDetail(event.args) || event.name,
          summary: summaryLine(),
          done: event.status !== "running"
        };
      }
      if (event.type === "status" && event.message) {
        yield {
          type: "progress",
          phase: "status",
          title: event.status.toLowerCase(),
          detail: event.message.slice(0, 160),
          summary: summaryLine()
        };
      }
      if (event.type === "assistant") {
        for (const block of event.message.content) {
          if (block.type === "text" && "text" in block) {
            if (!text) {
              yield {
                type: "progress",
                phase: "replying",
                title: "Replying",
                summary: summaryLine()
              };
            }
            text += block.text;
            yield { type: "text", text: block.text };
          }
          if (block.type === "tool_use") {
            const kind = classifyToolName(block.name);
            yield {
              type: "progress",
              phase: "tool",
              title: toolTitle(kind, block.name, "running"),
              detail: toolDetail(block.input) || block.name,
              summary: summaryLine()
            };
          }
        }
      }
      if (event.type === "usage") {
        const usage2 = normalizeUsage$1(event.usage);
        if (usage2) {
          lastUsage = usage2;
          yield { type: "usage", usage: usage2, modelId };
        }
      }
    }
    if (isAborted(input.signal) || run.status === "cancelled") {
      yield { type: "status", status: "cancelled", detail: "Stopped" };
      return;
    }
    const result = await run.wait();
    if (isAborted(input.signal) || result.status === "cancelled") {
      yield { type: "status", status: "cancelled", detail: "Stopped" };
      return;
    }
    const usageFromResult = normalizeUsage$1(result.usage ?? run.usage ?? lastUsage);
    let cost;
    try {
      const billed = await agent.getUsage();
      if (billed.usage) {
        if (!usageFromResult && billed.usage) {
          lastUsage = normalizeUsage$1(billed.usage);
        }
        if (billed.cost) {
          cost = {
            rawCostCents: billed.cost.rawCostCents,
            chargedCents: billed.cost.chargedCents
          };
        }
        const latest = billed.runs.at(-1);
        if (latest == null ? void 0 : latest.cost) {
          cost = {
            rawCostCents: latest.cost.rawCostCents,
            chargedCents: latest.cost.chargedCents
          };
        }
        if (latest == null ? void 0 : latest.usage) {
          lastUsage = normalizeUsage$1(latest.usage);
        }
      }
    } catch {
    }
    const usage = usageFromResult ?? lastUsage;
    if (usage) {
      yield { type: "usage", usage, cost, modelId };
    }
    if (chatMode === "plan") {
      const steps = extractPlanSteps(text);
      if (steps) yield { type: "plan", steps };
    } else if (chatMode === "agent") {
      const spawns = extractSpawns(text);
      for (const spawn of spawns) {
        if (isAborted(input.signal)) {
          yield { type: "status", status: "cancelled", detail: "Stopped" };
          return;
        }
        yield { type: "spawn", title: spawn.title, task: spawn.task };
      }
      const proposed = extractPropose(text, input.target);
      if (proposed) {
        if (isAborted(input.signal)) {
          yield { type: "status", status: "cancelled", detail: "Stopped" };
          return;
        }
        yield { type: "status", status: "waiting-approval" };
        yield { type: "propose", action: proposed };
      }
    }
    yield { type: "status", status: "done" };
  } finally {
    (_f = input.signal) == null ? void 0 : _f.removeEventListener("abort", cancelRun);
    agent.close();
  }
}
function normalizeUsage$1(usage) {
  if (!usage) return void 0;
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    cacheReadTokens: usage.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.cacheWriteTokens ?? 0,
    totalTokens: usage.totalTokens ?? 0,
    reasoningTokens: usage.reasoningTokens
  };
}
function extractPropose(text, target) {
  var _a, _b, _c, _d;
  const match = text.match(/```propose\s*([\s\S]*?)```/i);
  if (!match) return null;
  const body = match[1];
  const summary = ((_b = (_a = body.match(/summary:\s*(.+)/i)) == null ? void 0 : _a[1]) == null ? void 0 : _b.trim()) || "Proposed command";
  const command = (_d = (_c = body.match(/command:\s*(.+)/i)) == null ? void 0 : _c[1]) == null ? void 0 : _d.trim();
  if (!command) return null;
  return {
    id: newId(),
    target,
    effect: classifyCommand(command),
    summary,
    command
  };
}
function extractSpawns(text) {
  var _a, _b, _c, _d, _e;
  const out = [];
  const re = /```spawn\s*([\s\S]*?)```/gi;
  let match;
  while ((match = re.exec(text)) != null) {
    const body = match[1] ?? "";
    const title = ((_b = (_a = body.match(/title:\s*(.+)/i)) == null ? void 0 : _a[1]) == null ? void 0 : _b.trim()) || ((_d = (_c = body.match(/summary:\s*(.+)/i)) == null ? void 0 : _c[1]) == null ? void 0 : _d.trim()) || "Subagent";
    const taskMatch = body.match(/task:\s*([\s\S]+)/i);
    let task = ((_e = taskMatch == null ? void 0 : taskMatch[1]) == null ? void 0 : _e.trim()) || "";
    task = task.replace(/\n(?:title|summary|command)\s*:[\s\S]*$/i, "").trim();
    if (!task) continue;
    out.push({ title: title.slice(0, 80), task });
  }
  return out;
}
function classifyToolName(name) {
  const n = name.toLowerCase();
  if (n.includes("grep") || n.includes("search") || n.includes("find") || n.includes("glob")) {
    return "search";
  }
  if (n.includes("edit") || n.includes("write") || n.includes("apply") || n.includes("patch") || n.includes("strreplace")) {
    return "edit";
  }
  if (n.includes("shell") || n.includes("bash") || n.includes("exec") || n.includes("terminal") || n.includes("command")) {
    return "command";
  }
  if (n.includes("read") || n.includes("cat") || n.includes("open")) {
    return "read";
  }
  return "other";
}
function toolTitle(kind, name, status) {
  const running = status === "running";
  switch (kind) {
    case "search":
      return running ? "Searching" : "Searched";
    case "edit":
      return running ? "Editing" : "Edited";
    case "command":
      return running ? "Running command" : "Ran command";
    case "read":
      return running ? "Reading" : "Read";
    default:
      return running ? name : `${name} done`;
  }
}
function toolDetail(args) {
  if (!args || typeof args !== "object") return void 0;
  const o = args;
  for (const key of [
    "command",
    "cmd",
    "query",
    "pattern",
    "path",
    "file_path",
    "filePath",
    "target_file",
    "relative_workspace_path"
  ]) {
    const v = o[key];
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 140);
  }
  return void 0;
}
const SAFE_STORAGE_PREFIX = "cursor-safe-storage:v1:";
let cachedMacMasterPassword;
function cursorStateDbPath() {
  if (process.platform === "darwin") {
    return path.join(
      os.homedir(),
      "Library/Application Support/Cursor/User/globalStorage/state.vscdb"
    );
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA;
    if (!appData) return null;
    return path.join(appData, "Cursor/User/globalStorage/state.vscdb");
  }
  return path.join(
    os.homedir(),
    ".config/Cursor/User/globalStorage/state.vscdb"
  );
}
function cursorLocalStatePath() {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA;
    if (!appData) return null;
    return path.join(appData, "Cursor/Local State");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library/Application Support/Cursor/Local State");
  }
  return path.join(os.homedir(), ".config/Cursor/Local State");
}
async function readSqliteValueNative(dbPath, key) {
  try {
    const mod = await import("node:sqlite");
    const db = new mod.DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get(key);
      const value = row == null ? void 0 : row.value;
      if (typeof value === "string" && value.trim()) return value.trim();
      if (value != null && typeof value !== "string") {
        const asText = String(value).trim();
        return asText || null;
      }
      return null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}
function readSqliteValueViaCli(dbPath, key) {
  return new Promise((resolve) => {
    const sql = `SELECT value FROM ItemTable WHERE key = '${key.replace(/'/g, "''")}';`;
    const child = node_child_process.spawn("sqlite3", [dbPath, sql], {
      env: process.env,
      windowsHide: true
    });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d.toString("utf8");
    });
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      const value = out.trim();
      resolve(value || null);
    });
  });
}
async function readSqliteValue(dbPath, key) {
  if (!node_fs.existsSync(dbPath)) return null;
  const native = await readSqliteValueNative(dbPath, key);
  if (native != null) return native;
  return readSqliteValueViaCli(dbPath, key);
}
function looksLikeJwt(token) {
  const parts = token.split(".");
  return parts.length === 3 && parts.every((p) => p.length > 0);
}
function readMacSafeStoragePassword() {
  if (cachedMacMasterPassword !== void 0) return cachedMacMasterPassword;
  for (const account of ["Cursor Key", "Cursor"]) {
    const result = node_child_process.spawnSync(
      "security",
      ["find-generic-password", "-s", "Cursor Safe Storage", "-a", account, "-w"],
      { encoding: "utf8", timeout: 15e3, windowsHide: true }
    );
    if (result.status === 0) {
      const pw = (result.stdout || "").replace(/\r?\n$/, "");
      if (pw) {
        cachedMacMasterPassword = pw;
        return pw;
      }
    }
  }
  cachedMacMasterPassword = null;
  return null;
}
function decryptMacSafeStorageBlob(blob) {
  if (blob.length < 19 || blob.subarray(0, 3).toString("utf8") !== "v10") {
    return null;
  }
  const password = readMacSafeStoragePassword();
  if (!password) return null;
  try {
    const key = node_crypto.pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
    const iv = Buffer.alloc(16, 32);
    const decipher = node_crypto.createDecipheriv("aes-128-cbc", key, iv);
    const plain = Buffer.concat([
      decipher.update(blob.subarray(3)),
      decipher.final()
    ]);
    const text = plain.toString("utf8").replace(/\0+$/g, "").trim();
    return text || null;
  } catch {
    return null;
  }
}
function readWindowsOsCryptKey() {
  var _a;
  const localStatePath = cursorLocalStatePath();
  if (!localStatePath || !node_fs.existsSync(localStatePath)) return null;
  try {
    const localState = JSON.parse(node_fs.readFileSync(localStatePath, "utf8"));
    const encryptedKeyB64 = (_a = localState.os_crypt) == null ? void 0 : _a.encrypted_key;
    if (!encryptedKeyB64) return null;
    const encryptedKey = Buffer.from(encryptedKeyB64, "base64");
    if (encryptedKey.length < 6) return null;
    if (encryptedKey.subarray(0, 5).toString("utf8") !== "DPAPI") return null;
    const protectedB64 = encryptedKey.subarray(5).toString("base64");
    const script = [
      "Add-Type -AssemblyName System.Security",
      `$p = [Convert]::FromBase64String('${protectedB64}')`,
      "$b = [System.Security.Cryptography.ProtectedData]::Unprotect($p, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
      "[Convert]::ToBase64String($b)"
    ].join("; ");
    const result = node_child_process.spawnSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", timeout: 15e3, windowsHide: true }
    );
    if (result.status !== 0) return null;
    const out = (result.stdout || "").trim().split(/\r?\n/).filter(Boolean).pop();
    if (!out) return null;
    const key = Buffer.from(out, "base64");
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}
function decryptWindowsSafeStorageBlob(blob) {
  if (blob.length < 3 + 12 + 16 || blob.subarray(0, 3).toString("utf8") !== "v10") {
    return null;
  }
  const key = readWindowsOsCryptKey();
  if (!key) return null;
  try {
    const nonce = blob.subarray(3, 15);
    const tag = blob.subarray(blob.length - 16);
    const ciphertext = blob.subarray(15, blob.length - 16);
    const decipher = node_crypto.createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ]);
    const text = plain.toString("utf8").replace(/\0+$/g, "").trim();
    return text || null;
  } catch {
    return null;
  }
}
function unwrapCursorToken(raw) {
  const value = raw.trim();
  if (!value) return null;
  if (!value.startsWith(SAFE_STORAGE_PREFIX)) {
    return value;
  }
  let blob;
  try {
    blob = Buffer.from(value.slice(SAFE_STORAGE_PREFIX.length), "base64");
  } catch {
    return null;
  }
  if (process.platform === "darwin") {
    return decryptMacSafeStorageBlob(blob);
  }
  if (process.platform === "win32") {
    return decryptWindowsSafeStorageBlob(blob);
  }
  try {
    const key = node_crypto.pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
    const iv = Buffer.alloc(16, 32);
    if (blob.subarray(0, 3).toString("utf8") !== "v10") return null;
    const decipher = node_crypto.createDecipheriv("aes-128-cbc", key, iv);
    const plain = Buffer.concat([
      decipher.update(blob.subarray(3)),
      decipher.final()
    ]);
    const text = plain.toString("utf8").replace(/\0+$/g, "").trim();
    return text || null;
  } catch {
    return null;
  }
}
async function readCursorAccessToken() {
  const db = cursorStateDbPath();
  if (!db) return null;
  const raw = await readSqliteValue(db, "cursorAuth/accessToken");
  if (!raw) return null;
  const token = unwrapCursorToken(raw);
  if (!token) return null;
  if (token.startsWith(SAFE_STORAGE_PREFIX)) return null;
  return token;
}
function jwtPayload(token) {
  if (!looksLikeJwt(token)) return null;
  try {
    const json = Buffer.from(token.split(".")[1], "base64url").toString(
      "utf8"
    );
    const data = JSON.parse(json);
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}
function asNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}
function msToIso(value) {
  const n = asNumber(value);
  if (n != null && n > 0) return new Date(n).toISOString();
  if (typeof value === "string" && value.includes("T")) return value;
  return null;
}
function normalizeUsage(raw) {
  var _a, _b, _c;
  const planUsage = raw.planUsage ?? ((_a = raw.individualUsage) == null ? void 0 : _a.plan) ?? null;
  const apiPercentUsed = asNumber(planUsage == null ? void 0 : planUsage.apiPercentUsed);
  const totalPercentUsed = asNumber(planUsage == null ? void 0 : planUsage.totalPercentUsed);
  const used = totalPercentUsed ?? apiPercentUsed ?? (() => {
    const usedAmt = asNumber(planUsage == null ? void 0 : planUsage.used);
    const limit = asNumber(planUsage == null ? void 0 : planUsage.limit);
    if (usedAmt != null && limit != null && limit > 0) {
      return usedAmt / limit * 100;
    }
    const remaining = asNumber(planUsage == null ? void 0 : planUsage.remaining);
    if (remaining != null && limit != null && limit > 0) {
      return (limit - remaining) / limit * 100;
    }
    const includedSpend = asNumber(planUsage == null ? void 0 : planUsage.includedSpend);
    const spendLimit = asNumber(planUsage == null ? void 0 : planUsage.limit);
    if (includedSpend != null && spendLimit != null && spendLimit > 0) {
      return includedSpend / spendLimit * 100;
    }
    return null;
  })();
  if (used == null || !Number.isFinite(used)) return null;
  const remainingPercent = Math.max(0, Math.min(100, Math.round(100 - used)));
  const membershipType = typeof raw.membershipType === "string" && raw.membershipType || typeof ((_b = raw.planInfo) == null ? void 0 : _b.planName) === "string" && raw.planInfo.planName || null;
  return {
    usedPercent: Math.max(0, used),
    remainingPercent,
    apiPercentUsed,
    totalPercentUsed,
    membershipType,
    resetAt: msToIso(raw.billingCycleEnd) || msToIso((_c = raw.planInfo) == null ? void 0 : _c.billingCycleEnd),
    displayMessage: typeof raw.displayMessage === "string" && raw.displayMessage || typeof raw.namedModelSelectedDisplayMessage === "string" && raw.namedModelSelectedDisplayMessage || null
  };
}
async function fetchJson(url, init) {
  try {
    const res = await fetch(url, init);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data !== "object") return null;
    return data;
  } catch {
    return null;
  }
}
async function fetchWithToken(token) {
  const connect = await fetchJson(
    "https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1"
      },
      body: "{}"
    }
  );
  if (connect) {
    const normalized = normalizeUsage(connect);
    if (normalized) return normalized;
  }
  const summaryBearer = await fetchJson("https://cursor.com/api/usage-summary", {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json"
    }
  });
  if (summaryBearer) {
    const normalized = normalizeUsage(summaryBearer);
    if (normalized) return normalized;
  }
  const payload = jwtPayload(token);
  const sub = typeof (payload == null ? void 0 : payload.sub) === "string" ? payload.sub : null;
  if (sub) {
    const cookie = `WorkosCursorSessionToken=${encodeURIComponent(`${sub}::${token}`)}`;
    const summaryCookie = await fetchJson(
      "https://cursor.com/api/usage-summary",
      {
        method: "GET",
        headers: {
          Cookie: cookie,
          Accept: "application/json"
        }
      }
    );
    if (summaryCookie) {
      const normalized = normalizeUsage(summaryCookie);
      if (normalized) return normalized;
    }
  }
  return null;
}
async function fetchCursorAccountUsage(apiKey) {
  const tokens = [];
  const desktopToken = await readCursorAccessToken();
  if (desktopToken) tokens.push(desktopToken);
  const key = apiKey == null ? void 0 : apiKey.trim();
  if (key && !tokens.includes(key)) tokens.push(key);
  for (const token of tokens) {
    const usage = await fetchWithToken(token);
    if (usage) return usage;
  }
  return null;
}
function meetingsRoot() {
  return path.join(electron.app.getPath("userData"), "drift", "meetings");
}
function meetingDir(id) {
  return path.join(meetingsRoot(), id);
}
async function ensureRoot() {
  await promises.mkdir(meetingsRoot(), { recursive: true });
}
async function readJson(file) {
  try {
    return JSON.parse(await promises.readFile(file, "utf8"));
  } catch {
    return null;
  }
}
async function writeText(file, content) {
  await promises.writeFile(file, content, "utf8");
}
async function readText(file) {
  try {
    return await promises.readFile(file, "utf8");
  } catch {
    return "";
  }
}
function defaultTitle(when = /* @__PURE__ */ new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `Meeting ${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`;
}
async function refreshFlags(meta) {
  const dir = meetingDir(meta.id);
  const next = {
    ...meta,
    hasAudio: false,
    hasTranscript: false,
    hasNotes: false,
    hasSummary: false
  };
  try {
    const files = await promises.readdir(dir);
    next.hasAudio = files.includes("audio.webm");
    next.hasTranscript = files.includes("transcript.txt");
    next.hasNotes = files.includes("notes.md");
    next.hasSummary = files.includes("summary.md");
  } catch {
  }
  return next;
}
async function listMeetings() {
  await ensureRoot();
  const ids = await promises.readdir(meetingsRoot()).catch(() => []);
  const items = [];
  for (const id of ids) {
    const meta = await readJson(path.join(meetingDir(id), "meta.json"));
    if (meta) items.push(await refreshFlags(meta));
  }
  items.sort((a, b) => {
    const byUpdated = b.updatedAt.localeCompare(a.updatedAt);
    if (byUpdated !== 0) return byUpdated;
    return b.createdAt.localeCompare(a.createdAt);
  });
  return items;
}
async function createMeeting(title) {
  await ensureRoot();
  const id = newId();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const dir = meetingDir(id);
  await promises.mkdir(dir, { recursive: true });
  const meta = {
    id,
    title: (title == null ? void 0 : title.trim()) || defaultTitle(),
    createdAt: now,
    updatedAt: now,
    durationMs: 0,
    status: "idle",
    hasAudio: false,
    hasTranscript: false,
    hasNotes: false,
    hasSummary: false
  };
  await writeText(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  await writeText(path.join(dir, "transcript.txt"), "");
  await writeText(path.join(dir, "notes.md"), "");
  await writeText(path.join(dir, "summary.md"), "");
  return {
    meta,
    transcript: "",
    notes: "",
    summary: "",
    audioPath: null
  };
}
async function getMeeting(id) {
  const dir = meetingDir(id);
  const meta = await readJson(path.join(dir, "meta.json"));
  if (!meta) return null;
  const refreshed = await refreshFlags(meta);
  return {
    meta: refreshed,
    transcript: await readText(path.join(dir, "transcript.txt")),
    notes: await readText(path.join(dir, "notes.md")),
    summary: await readText(path.join(dir, "summary.md")),
    audioPath: refreshed.hasAudio ? path.join(dir, "audio.webm") : null
  };
}
async function saveMeeting(id, patch) {
  var _a;
  const current = await getMeeting(id);
  if (!current) return null;
  const dir = meetingDir(id);
  const meta = {
    ...current.meta,
    title: ((_a = patch.title) == null ? void 0 : _a.trim()) || current.meta.title,
    durationMs: patch.durationMs != null ? patch.durationMs : current.meta.durationMs,
    status: patch.status ?? current.meta.status,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  if (patch.transcript != null) {
    await writeText(path.join(dir, "transcript.txt"), patch.transcript);
  }
  if (patch.notes != null) {
    await writeText(path.join(dir, "notes.md"), patch.notes);
  }
  if (patch.summary != null) {
    await writeText(path.join(dir, "summary.md"), patch.summary);
  }
  const refreshed = await refreshFlags(meta);
  await writeText(path.join(dir, "meta.json"), JSON.stringify(refreshed, null, 2));
  return getMeeting(id);
}
async function saveMeetingAudio(id, data) {
  const current = await getMeeting(id);
  if (!current) return null;
  const dir = meetingDir(id);
  await promises.writeFile(path.join(dir, "audio.webm"), Buffer.from(data));
  return saveMeeting(id, { status: "done" });
}
async function deleteMeeting(id) {
  await promises.rm(meetingDir(id), { recursive: true, force: true });
  return { ok: true };
}
async function exportMeeting(id, parentWindow) {
  const meeting = await getMeeting(id);
  if (!meeting) return { ok: false, error: "Meeting not found" };
  const safeTitle = meeting.meta.title.replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 80);
  const result = parentWindow ? await electron.dialog.showSaveDialog(parentWindow, {
    title: "Export meeting",
    defaultPath: safeTitle || `meeting-${id.slice(0, 8)}`,
    buttonLabel: "Export",
    properties: ["createDirectory", "showOverwriteConfirmation"]
  }) : await electron.dialog.showSaveDialog({
    title: "Export meeting",
    defaultPath: safeTitle || `meeting-${id.slice(0, 8)}`,
    buttonLabel: "Export",
    properties: ["createDirectory", "showOverwriteConfirmation"]
  });
  if (result.canceled || !result.filePath) {
    return { ok: false, canceled: true };
  }
  const dest = result.filePath;
  await promises.mkdir(dest, { recursive: true });
  const dir = meetingDir(id);
  const copies = [
    ["meta.json", "meta.json"],
    ["transcript.txt", "transcript.txt"],
    ["notes.md", "notes.md"],
    ["summary.md", "summary.md"]
  ];
  if (meeting.meta.hasAudio) {
    copies.push(["audio.webm", "audio.webm"]);
  }
  for (const [srcName, destName] of copies) {
    try {
      await promises.copyFile(path.join(dir, srcName), path.join(dest, destName));
    } catch {
    }
  }
  const bundle = [
    `# ${meeting.meta.title}`,
    "",
    `Created: ${meeting.meta.createdAt}`,
    `Duration: ${Math.round(meeting.meta.durationMs / 1e3)}s`,
    "",
    "## Summary",
    "",
    meeting.summary.trim() || "_(no summary)_",
    "",
    "## Notes",
    "",
    meeting.notes.trim() || "_(no notes)_",
    "",
    "## Transcript",
    "",
    meeting.transcript.trim() || "_(no transcript)_",
    ""
  ].join("\n");
  await writeText(path.join(dest, "meeting.md"), bundle);
  return { ok: true, path: dest };
}
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1e3;
const GITHUB_OWNER = "doob9p";
const GITHUB_REPO = "drift-app";
let started = false;
let downloadedVersion = null;
let pendingInfo = null;
let downloadedZipPath = null;
function dismissedPath() {
  return path.join(electron.app.getPath("userData"), "drift", "update-dismissed.json");
}
function readDismissed() {
  try {
    const file = dismissedPath();
    if (!node_fs.existsSync(file)) return {};
    return JSON.parse(node_fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}
function writeDismissed(version) {
  const file = dismissedPath();
  node_fs.mkdirSync(path.dirname(file), { recursive: true });
  node_fs.writeFileSync(file, JSON.stringify({ version }), "utf8");
}
function toPlainReleaseNotes(raw) {
  const parts = [];
  if (typeof raw === "string") {
    parts.push(raw);
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") parts.push(item);
      else if (item && typeof item === "object" && "note" in item) {
        const note = item.note;
        if (typeof note === "string") parts.push(note);
      }
    }
  }
  const joined = parts.join("\n").trim();
  if (!joined) return null;
  const text = joined.replace(/<\s*br\s*\/?\s*>/gi, "\n").replace(/<\/\s*p\s*>/gi, "\n").replace(/<\/\s*div\s*>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").split("\n").filter((line) => !/^\s*Co-authored-by:/i.test(line)).join("\n").trim();
  return text || null;
}
function clearDismissed() {
  const file = dismissedPath();
  node_fs.mkdirSync(path.dirname(file), { recursive: true });
  node_fs.writeFileSync(file, JSON.stringify({}), "utf8");
}
function send(win, channel, payload) {
  if (!win || win.isDestroyed()) return;
  win.webContents.send(channel, payload);
}
function appBundlePath() {
  return path.resolve(process.execPath, "../../..");
}
function pickMacZip(info) {
  const files = info.files ?? [];
  const zip = files.find((f) => /\.zip$/i.test(f.url)) ?? (/\.zip$/i.test(info.path ?? "") ? { url: info.path, sha512: info.sha512, size: void 0 } : void 0);
  if (!(zip == null ? void 0 : zip.url) || !zip.sha512) {
    throw new Error("No macOS zip asset found in update feed");
  }
  const fileName = path.basename(zip.url);
  return { fileName, sha512: zip.sha512, size: zip.size };
}
function releaseAssetUrl(version, fileName) {
  return `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/v${version}/${fileName}`;
}
async function sha512File(filePath) {
  const hash = node_crypto.createHash("sha512");
  const { createReadStream } = await import("node:fs");
  await promises$1.pipeline(createReadStream(filePath), hash);
  return hash.digest("base64");
}
async function downloadToFile(url, dest, onProgress) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (${res.status})`);
  }
  const total = Number(res.headers.get("content-length") || 0);
  let transferred = 0;
  let lastTs = Date.now();
  let lastBytes = 0;
  await promises.mkdir(path.dirname(dest), { recursive: true });
  const partial = `${dest}.partial`;
  const nodeStream = node_stream.Readable.fromWeb(res.body);
  nodeStream.on("data", (chunk) => {
    transferred += chunk.length;
    const now = Date.now();
    const dt = Math.max(1, now - lastTs);
    const bytesPerSecond = (transferred - lastBytes) * 1e3 / dt;
    if (now - lastTs >= 200 || transferred === total) {
      lastTs = now;
      lastBytes = transferred;
      onProgress({
        percent: total > 0 ? transferred / total * 100 : 0,
        bytesPerSecond,
        transferred,
        total
      });
    }
  });
  await promises$1.pipeline(nodeStream, node_fs.createWriteStream(partial));
  node_fs.renameSync(partial, dest);
}
async function downloadMacUpdate(getWindow) {
  if (!pendingInfo) {
    throw new Error("No pending update");
  }
  const version = pendingInfo.version;
  const { fileName, sha512 } = pickMacZip(pendingInfo);
  const url = releaseAssetUrl(version, fileName);
  const dest = path.join(
    electron.app.getPath("temp"),
    "drift-updates",
    `Drift-${version}-mac-arm64.zip`
  );
  if (node_fs.existsSync(dest)) {
    node_fs.rmSync(dest, { force: true });
  }
  await downloadToFile(url, dest, (progress) => {
    send(getWindow(), "updater:progress", progress);
  });
  const actual = await sha512File(dest);
  if (actual !== sha512) {
    node_fs.rmSync(dest, { force: true });
    throw new Error("Update archive checksum mismatch");
  }
  downloadedZipPath = dest;
  downloadedVersion = version;
  clearDismissed();
  send(getWindow(), "updater:downloaded", {
    version,
    currentVersion: electron.app.getVersion()
  });
}
async function installMacUpdate() {
  if (!downloadedZipPath || !node_fs.existsSync(downloadedZipPath)) {
    throw new Error("Update archive missing — download again");
  }
  const appPath = appBundlePath();
  if (!appPath.endsWith(".app") || !node_fs.existsSync(appPath)) {
    throw new Error(`Cannot locate Drift.app (${appPath})`);
  }
  const work = await promises.mkdtemp(path.join(os.tmpdir(), "drift-install-"));
  const scriptPath = path.join(work, "install.sh");
  const logPath = path.join(electron.app.getPath("logs"), "drift-update.log");
  const script = `#!/bin/bash
set -euo pipefail
APP_PATH=${JSON.stringify(appPath)}
ZIP_PATH=${JSON.stringify(downloadedZipPath)}
LOG=${JSON.stringify(logPath)}
mkdir -p "$(dirname "$LOG")"
exec >>"$LOG" 2>&1
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) install start"

# Wait until this Drift process exits (and release file locks).
for i in $(seq 1 60); do
  if ! pgrep -f "$APP_PATH/Contents/MacOS/" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
sleep 1

TMP=$(mktemp -d)
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

# ditto preserves macOS metadata / symlinks better than unzip.
ditto -x -k "$ZIP_PATH" "$TMP"
NEW_APP=$(find "$TMP" -maxdepth 2 -name "*.app" -print | head -n 1)
if [ -z "$NEW_APP" ] || [ ! -d "$NEW_APP" ]; then
  echo "no .app in zip"
  exit 1
fi

BACKUP="\${APP_PATH}.drift-bak"
rm -rf "$BACKUP"
mv "$APP_PATH" "$BACKUP"
if ! mv "$NEW_APP" "$APP_PATH"; then
  mv "$BACKUP" "$APP_PATH"
  echo "replace failed; restored backup"
  exit 1
fi

# Unsigned builds: clear quarantine so Gatekeeper does not block relaunch.
xattr -cr "$APP_PATH" || true
rm -rf "$BACKUP"
rm -f "$ZIP_PATH"
open "$APP_PATH"
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) install done"
`;
  await promises.writeFile(scriptPath, script, { mode: 493 });
  await promises.chmod(scriptPath, 493);
  const child = node_child_process.spawn("/bin/bash", [scriptPath], {
    detached: true,
    stdio: "ignore"
  });
  child.unref();
  setTimeout(() => electron.app.quit(), 300);
}
function initAutoUpdater(getWindow) {
  if (started) return;
  started = true;
  electron.ipcMain.handle("updater:get-version", () => ({
    version: electron.app.getVersion(),
    packaged: electron.app.isPackaged
  }));
  electron.ipcMain.handle("updater:check", async () => {
    if (!electron.app.isPackaged) return { ok: false, reason: "dev" };
    try {
      const result = await electronUpdater.autoUpdater.checkForUpdates();
      const info = (result == null ? void 0 : result.updateInfo) ?? null;
      const version = (info == null ? void 0 : info.version) ?? null;
      const dismissed = readDismissed();
      const available = !!version && version !== electron.app.getVersion() && dismissed.version !== version;
      const update = available && info ? {
        version: info.version,
        currentVersion: electron.app.getVersion(),
        releaseName: info.releaseName,
        releaseNotes: toPlainReleaseNotes(info.releaseNotes)
      } : null;
      return {
        ok: true,
        versionInfo: version,
        available,
        update
      };
    } catch (err) {
      return {
        ok: false,
        reason: "error",
        message: err instanceof Error ? err.message : String(err)
      };
    }
  });
  electron.ipcMain.handle("updater:download", async () => {
    if (!electron.app.isPackaged) return { ok: false, reason: "dev" };
    try {
      if (process.platform === "darwin") {
        await downloadMacUpdate(getWindow);
      } else {
        await electronUpdater.autoUpdater.downloadUpdate();
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        reason: "error",
        message: err instanceof Error ? err.message : String(err)
      };
    }
  });
  electron.ipcMain.handle("updater:install", async () => {
    if (!electron.app.isPackaged) return { ok: false, reason: "dev" };
    try {
      if (process.platform === "darwin") {
        await installMacUpdate();
        return { ok: true, version: downloadedVersion };
      }
      electronUpdater.autoUpdater.quitAndInstall(false, true);
      return { ok: true, version: downloadedVersion };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      send(getWindow(), "updater:error", { message });
      return {
        ok: false,
        reason: "error",
        message
      };
    }
  });
  electron.ipcMain.handle("updater:dismiss", (_e, version) => {
    if (typeof version === "string" && version.length > 0) {
      writeDismissed(version);
    }
    return { ok: true };
  });
  if (!electron.app.isPackaged) return;
  electronUpdater.autoUpdater.autoDownload = false;
  electronUpdater.autoUpdater.autoInstallOnAppQuit = process.platform !== "darwin";
  electronUpdater.autoUpdater.allowPrerelease = false;
  electronUpdater.autoUpdater.on("update-available", (info) => {
    pendingInfo = info;
    const dismissed = readDismissed();
    if (dismissed.version && dismissed.version === info.version) {
      return;
    }
    const payload = {
      version: info.version,
      currentVersion: electron.app.getVersion(),
      releaseName: info.releaseName,
      releaseNotes: toPlainReleaseNotes(info.releaseNotes)
    };
    send(getWindow(), "updater:available", payload);
  });
  electronUpdater.autoUpdater.on("download-progress", (progress) => {
    if (process.platform === "darwin") return;
    const payload = {
      percent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total
    };
    send(getWindow(), "updater:progress", payload);
  });
  electronUpdater.autoUpdater.on("update-downloaded", (info) => {
    if (process.platform === "darwin") return;
    downloadedVersion = info.version;
    clearDismissed();
    send(getWindow(), "updater:downloaded", {
      version: info.version,
      currentVersion: electron.app.getVersion()
    });
  });
  electronUpdater.autoUpdater.on("error", (err) => {
    send(getWindow(), "updater:error", {
      message: (err == null ? void 0 : err.message) || String(err)
    });
  });
  const runCheck = () => {
    void electronUpdater.autoUpdater.checkForUpdates().catch(() => {
    });
  };
  setInterval(runCheck, CHECK_INTERVAL_MS);
}
const PREFERRED = [
  "id_ed25519",
  "id_ecdsa",
  "id_rsa",
  "id_ed25519_sk",
  "id_ecdsa_sk"
];
const SKIP_NAMES = /* @__PURE__ */ new Set([
  "config",
  "known_hosts",
  "known_hosts.old",
  "authorized_keys",
  "authorized_keys2"
]);
function sshDir() {
  return path.join(os.homedir(), ".ssh");
}
function toSshDisplayPath(absPath) {
  const home = os.homedir();
  const normalized = path.resolve(absPath);
  if (normalized === home) return "~";
  if (normalized.startsWith(home + path.sep)) {
    return `~/${normalized.slice(home.length + 1).split(path.sep).join("/")}`;
  }
  return normalized;
}
function expandSshPath(p) {
  const trimmed = p.trim();
  if (!trimmed) return trimmed;
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}
function preferredRank(name) {
  const idx = PREFERRED.indexOf(name);
  return idx === -1 ? PREFERRED.length + 1 : idx;
}
async function looksLikePrivateKey(filePath, name) {
  if (PREFERRED.includes(name) || name.startsWith("id_")) {
    return true;
  }
  try {
    const head = (await promises.readFile(filePath, { encoding: "utf8" })).slice(0, 120);
    return /BEGIN .*PRIVATE KEY|BEGIN OPENSSH PRIVATE KEY/i.test(head);
  } catch {
    return false;
  }
}
async function listSshIdentities() {
  const dir = sshDir();
  if (!node_fs.existsSync(dir)) return [];
  let names;
  try {
    names = await promises.readdir(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (name.endsWith(".pub") || name.startsWith(".")) continue;
    if (SKIP_NAMES.has(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = await promises.stat(full);
      if (!st.isFile()) continue;
      if (!await looksLikePrivateKey(full, name)) continue;
    } catch {
      continue;
    }
    out.push({
      path: toSshDisplayPath(full),
      label: `~/.ssh/${name}`,
      hasPublicKey: node_fs.existsSync(`${full}.pub`)
    });
  }
  out.sort((a, b) => {
    const an = path.basename(expandSshPath(a.path));
    const bn = path.basename(expandSshPath(b.path));
    const rank = preferredRank(an) - preferredRank(bn);
    if (rank !== 0) return rank;
    return an.localeCompare(bn);
  });
  return out;
}
async function defaultSshIdentity() {
  var _a;
  const list = await listSshIdentities();
  return ((_a = list[0]) == null ? void 0 : _a.path) ?? null;
}
async function pickSshIdentity(parent) {
  const dir = sshDir();
  const opts = {
    title: "Select SSH private key",
    defaultPath: node_fs.existsSync(dir) ? dir : os.homedir(),
    properties: ["openFile", "treatPackageAsDirectory"]
  };
  const result = parent ? await electron.dialog.showOpenDialog(parent, opts) : await electron.dialog.showOpenDialog(opts);
  if (result.canceled || !result.filePaths[0]) return null;
  return toSshDisplayPath(result.filePaths[0]);
}
async function readSshPublicKey(identityPath) {
  const privatePath = expandSshPath(identityPath);
  if (!privatePath) return { ok: false, reason: "empty" };
  const pubPath = privatePath.endsWith(".pub") ? privatePath : `${privatePath}.pub`;
  if (!node_fs.existsSync(pubPath)) return { ok: false, reason: "missing" };
  try {
    const content = (await promises.readFile(pubPath, "utf8")).trim();
    if (!content) return { ok: false, reason: "empty" };
    return { ok: true, content, path: toSshDisplayPath(pubPath) };
  } catch {
    return { ok: false, reason: "read_failed" };
  }
}
function sshKeygenBinary() {
  if (process.platform === "win32") {
    const sysRoot = process.env.SystemRoot || "C:\\Windows";
    const system = path.join(sysRoot, "System32", "OpenSSH", "ssh-keygen.exe");
    if (node_fs.existsSync(system)) return system;
    return "ssh-keygen";
  }
  return "/usr/bin/ssh-keygen";
}
function safeKeyStem(nameHint) {
  const raw = (nameHint || "drift").trim().toLowerCase() || "drift";
  const cleaned = raw.replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return (cleaned || "drift").slice(0, 32);
}
async function generateSshIdentity(nameHint) {
  var _a;
  const dir = sshDir();
  try {
    node_fs.mkdirSync(dir, { recursive: true, mode: 448 });
  } catch (err) {
    return {
      ok: false,
      reason: "mkdir_failed",
      detail: err instanceof Error ? err.message : String(err)
    };
  }
  const stem = safeKeyStem(nameHint);
  let base = path.join(dir, `drift_${stem}_ed25519`);
  let n = 0;
  while (node_fs.existsSync(base) || node_fs.existsSync(`${base}.pub`)) {
    n += 1;
    base = path.join(dir, `drift_${stem}_ed25519_${n}`);
  }
  const bin = sshKeygenBinary();
  const result = node_child_process.spawnSync(
    bin,
    ["-t", "ed25519", "-N", "", "-f", base, "-C", `drift@${os.hostname()}`],
    { encoding: "utf8", windowsHide: true }
  );
  if (result.status !== 0 || !node_fs.existsSync(base) || !node_fs.existsSync(`${base}.pub`)) {
    return {
      ok: false,
      reason: "keygen_failed",
      detail: (result.stderr || result.stdout || ((_a = result.error) == null ? void 0 : _a.message) || "").trim()
    };
  }
  return {
    ok: true,
    path: toSshDisplayPath(base),
    publicKeyPath: toSshDisplayPath(`${base}.pub`)
  };
}
async function installSshPublicKey(input) {
  const pub = await readSshPublicKey(input.identityPath);
  if (!pub.ok) return { ok: false, reason: pub.reason };
  const result = await installAuthorizedKey(
    input.session,
    pub.content,
    input.password
  );
  if (result.ok) return { ok: true };
  return { ok: false, reason: "install_failed", detail: result.message };
}
function secretsDir() {
  return path.join(electron.app.getPath("userData"), "drift", "ssh-secrets");
}
function passwordPath(sessionId) {
  const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(secretsDir(), `${safe}.bin`);
}
async function hasSshPassword(sessionId) {
  if (!sessionId.trim()) return false;
  return node_fs.existsSync(passwordPath(sessionId));
}
async function loadSshPassword(sessionId) {
  if (!sessionId.trim()) return "";
  try {
    const buf = await promises.readFile(passwordPath(sessionId));
    if (electron.safeStorage.isEncryptionAvailable()) {
      return electron.safeStorage.decryptString(buf);
    }
    return buf.toString("utf8");
  } catch {
    return "";
  }
}
async function saveSshPassword(sessionId, password) {
  const id = sessionId.trim();
  if (!id) throw new Error("Missing session id");
  const value = password.trim();
  if (!value) {
    await clearSshPassword(id);
    return;
  }
  await promises.mkdir(secretsDir(), { recursive: true });
  const file = passwordPath(id);
  if (electron.safeStorage.isEncryptionAvailable()) {
    await promises.writeFile(file, electron.safeStorage.encryptString(value));
  } else {
    await promises.writeFile(file, value, { encoding: "utf8", mode: 384 });
  }
}
async function clearSshPassword(sessionId) {
  if (!sessionId.trim()) return;
  try {
    await promises.unlink(passwordPath(sessionId));
  } catch {
  }
}
function normalizeStep(raw) {
  if (!raw || typeof raw !== "object") return null;
  const s = raw;
  const kind = s.kind;
  if (kind !== "local" && kind !== "ssh" && kind !== "approve" && kind !== "upload") {
    return null;
  }
  const id = typeof s.id === "string" && s.id ? s.id : newId();
  const label = typeof s.label === "string" && s.label.trim() ? s.label.trim() : kind === "approve" ? "Approve" : kind === "upload" ? "Upload" : "Command";
  const step = { id, kind, label };
  if (typeof s.command === "string") step.command = s.command;
  if (typeof s.cwd === "string" && s.cwd.trim()) step.cwd = s.cwd.trim();
  if (typeof s.sessionId === "string" && s.sessionId) {
    step.sessionId = s.sessionId;
  }
  if (typeof s.remoteDir === "string" && s.remoteDir.trim()) {
    step.remoteDir = s.remoteDir.trim();
  }
  if (Array.isArray(s.paths)) {
    step.paths = s.paths.filter((p) => typeof p === "string").map((p) => p.trim()).filter(Boolean);
  }
  if (Array.isArray(s.autoInputs)) {
    step.autoInputs = s.autoInputs.filter((p) => typeof p === "string").map((p) => p.replace(/\r$/, "")).filter((p) => p.length > 0);
  } else if (typeof s.autoInputs === "string" && s.autoInputs.trim()) {
    step.autoInputs = s.autoInputs.split("\n").map((p) => p.replace(/\r$/, "")).filter((p) => p.length > 0);
  }
  if (typeof s.timeoutMs === "number" && Number.isFinite(s.timeoutMs)) {
    step.timeoutMs = Math.max(1e3, Math.min(36e5, s.timeoutMs));
  }
  return step;
}
function normalizeFlow(raw) {
  if (!raw || typeof raw !== "object") return null;
  const f = raw;
  const id = typeof f.id === "string" && f.id ? f.id : newId();
  const name = typeof f.name === "string" && f.name.trim() ? f.name.trim() : "Untitled flow";
  const stepsIn = Array.isArray(f.steps) ? f.steps : [];
  const steps = stepsIn.map(normalizeStep).filter((s) => Boolean(s));
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const folder = typeof f.folder === "string" && f.folder.trim() ? f.folder.trim() : void 0;
  return {
    id,
    name,
    steps,
    ...folder ? { folder } : {},
    createdAt: typeof f.createdAt === "string" ? f.createdAt : now,
    updatedAt: typeof f.updatedAt === "string" ? f.updatedAt : now
  };
}
function createFlowsStore(getDir) {
  const filePath = () => path.join(getDir(), "flows.json");
  async function loadAll() {
    try {
      const raw = await promises.readFile(filePath(), "utf8");
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.flows) ? parsed.flows : [];
      return list.map(normalizeFlow).filter((f) => Boolean(f));
    } catch {
      return [];
    }
  }
  async function saveAll(flows) {
    await promises.mkdir(getDir(), { recursive: true });
    await promises.writeFile(
      filePath(),
      JSON.stringify({ flows }, null, 2),
      "utf8"
    );
  }
  return {
    list: loadAll,
    async get(id) {
      const all = await loadAll();
      return all.find((f) => f.id === id) ?? null;
    },
    async upsert(input) {
      const all = await loadAll();
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const existing = input.id ? all.find((f) => f.id === input.id) : void 0;
      let folder = existing == null ? void 0 : existing.folder;
      if ("folder" in input) {
        folder = typeof input.folder === "string" && input.folder.trim() ? input.folder.trim() : void 0;
      }
      const flow = {
        id: (existing == null ? void 0 : existing.id) ?? input.id ?? newId(),
        name: input.name.trim() || "Untitled flow",
        steps: input.steps.map(normalizeStep).filter((s) => Boolean(s)),
        ...folder ? { folder } : {},
        createdAt: (existing == null ? void 0 : existing.createdAt) ?? now,
        updatedAt: now
      };
      const next = existing ? all.map((f) => f.id === flow.id ? flow : f) : [...all, flow];
      await saveAll(next);
      return flow;
    },
    async remove(id) {
      const all = await loadAll();
      const next = all.filter((f) => f.id !== id);
      if (next.length === all.length) return false;
      await saveAll(next);
      return true;
    }
  };
}
function parseAutoInputs(step) {
  return (step.autoInputs || []).map((line) => line.replace(/\r$/, "")).filter((line) => line.length > 0);
}
function looksLikePrompt(text) {
  const cleaned = text.replace(/\r/g, "");
  const lines = cleaned.split("\n");
  let last = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.trim()) {
      last = line;
      break;
    }
  }
  if (!last) return false;
  if (/password\s*:\s*$/i.test(last)) return true;
  if (/yes\s*\/\s*no/i.test(last)) return true;
  if (/계정명/i.test(last)) return true;
  if (/fingerprint/i.test(last) && /continue connecting/i.test(cleaned.slice(-500))) {
    return true;
  }
  if (/[$#]\s*$/.test(last)) return false;
  if (/%\s*$/.test(last) || /\bETA\b/i.test(last)) return false;
  if (last.length > 160) return false;
  return /[?？]\s*$/.test(last) || /[:：]\s*$/.test(last);
}
function wrapWithAutoInputs(run, answers, onChunk) {
  if (!answers.length) return onChunk;
  const queue = [...answers];
  let buf = "";
  let afterSend = "";
  let busy = false;
  let retryTimer = null;
  let settleTimer = null;
  const scheduleRetry = (ms) => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      trySend();
    }, ms);
  };
  const trySend = () => {
    if (!queue.length || busy) return;
    if (!looksLikePrompt(buf)) return;
    if (!run.stdinWrite) {
      scheduleRetry(120);
      return;
    }
    busy = true;
    afterSend = "";
    const next = queue.shift();
    const payload = next.endsWith("\n") ? next : `${next}
`;
    setTimeout(() => {
      var _a;
      try {
        (_a = run.stdinWrite) == null ? void 0 : _a.call(run, payload);
      } finally {
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          settleTimer = null;
          busy = false;
          buf = afterSend;
          afterSend = "";
          trySend();
          if (queue.length) scheduleRetry(300);
        }, 300);
      }
    }, 60);
  };
  return (chunk) => {
    onChunk == null ? void 0 : onChunk(chunk);
    if (!queue.length) return;
    if (busy) {
      afterSend = (afterSend + chunk).slice(-6e3);
      return;
    }
    buf = (buf + chunk).slice(-6e3);
    trySend();
  };
}
function createFlowRunner(deps) {
  const active = /* @__PURE__ */ new Map();
  function emit(event) {
    deps.emit(event);
  }
  function wrapLocalScript(command) {
    if (process.platform === "win32") return command;
    const trimmed = command.trim();
    if (!trimmed.includes("\n")) return trimmed;
    return `set -e
${trimmed}`;
  }
  function sanitizeFlowChunk(chunk) {
    let s = chunk.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "").replace(/\u001b[()][0-9A-Za-z]/g, "").replace(/\u001b./g, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const noise = /cannot set terminal process group|no job control|Inappropriate ioctl|^\s*\[oh-my-zsh\]|^\s*Using Node|^\s*npm warn Unknown env config|^\$ cd /i;
    return s.split("\n").filter((line) => {
      if (noise.test(line)) return false;
      if (/^\$\s+\S+$/.test(line.trim())) return false;
      return true;
    }).join("\n");
  }
  function makeChunkEmitter(base) {
    let pending = "";
    let timer = null;
    const flush = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!pending) return;
      const chunk = sanitizeFlowChunk(pending);
      pending = "";
      if (!chunk) return;
      emit({ type: "output", ...base, chunk });
    };
    const onChunk = (chunk) => {
      if (!chunk) return;
      pending += chunk;
      if (pending.length > 4e3) {
        flush();
        return;
      }
      if (!timer) {
        timer = setTimeout(flush, 40);
      }
    };
    return { onChunk, flush };
  }
  async function execLocal(run, command, timeoutMs, cwd, onChunk, abortSignal) {
    const script = wrapLocalScript(command);
    const execOpts = {
      timeoutMs,
      cwd: cwd || void 0,
      onChunk,
      abortSignal,
      onStdin: (write) => {
        run.stdinWrite = write;
      }
    };
    const existing = deps.findBackend((b) => b.target.kind === "local");
    try {
      if (existing) {
        const result = await existing.exec(script, execOpts);
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
        return { exitCode: result.exitCode, output };
      }
      const backend = createLocalPty(deps.localPtyOpts({ cols: 80, rows: 24 }));
      try {
        const result = await backend.exec(script, execOpts);
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
        return { exitCode: result.exitCode, output };
      } finally {
        await backend.dispose();
      }
    } finally {
      run.stdinWrite = null;
    }
  }
  async function execSsh(run, sessionId, command, timeoutMs, cwd, onChunk, abortSignal) {
    const execOpts = {
      timeoutMs,
      cwd: cwd || void 0,
      onChunk,
      abortSignal,
      onStdin: (write) => {
        run.stdinWrite = write;
      }
    };
    const existing = deps.findBackend(
      (b) => b.target.kind === "ssh" && b.target.sessionId === sessionId
    );
    try {
      if (existing) {
        const result = await existing.exec(command, execOpts);
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
        return { exitCode: result.exitCode, output };
      }
      const session = deps.getSession(sessionId);
      if (!session) {
        throw new Error(`SSH session not found: ${sessionId}`);
      }
      const password = await deps.loadSshPassword(session.id);
      const backend = createSshPty(session, {
        cols: 80,
        rows: 24,
        password: password || void 0
      });
      try {
        const result = await backend.exec(command, execOpts);
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
        return { exitCode: result.exitCode, output };
      } finally {
        await backend.dispose();
      }
    } finally {
      run.stdinWrite = null;
    }
  }
  async function runStep(run, step) {
    var _a, _b, _c, _d;
    if (run.abort.signal.aborted) return "aborted";
    const base = {
      runId: run.runId,
      flowId: run.flowId,
      cardId: run.cardId,
      stepId: step.id
    };
    if (step.kind === "approve") {
      emit({
        type: "step",
        ...base,
        status: "waiting"
      });
      emit({
        type: "waiting",
        ...base,
        label: step.label
      });
      const ok = await new Promise((resolve) => {
        run.approveWaiters.set(step.id, { resolve });
        run.abort.signal.addEventListener(
          "abort",
          () => {
            run.approveWaiters.delete(step.id);
            resolve(false);
          },
          { once: true }
        );
      });
      if (!ok || run.abort.signal.aborted) {
        emit({ type: "step", ...base, status: "fail", error: "Cancelled" });
        return "aborted";
      }
      emit({ type: "step", ...base, status: "ok" });
      return "ok";
    }
    if (step.kind === "upload") {
      const sessionId = (step.sessionId || "").trim();
      if (!sessionId) {
        emit({
          type: "step",
          ...base,
          status: "fail",
          error: "SSH session not selected"
        });
        return "fail";
      }
      const session = deps.getSession(sessionId);
      if (!session) {
        emit({
          type: "step",
          ...base,
          status: "fail",
          error: `SSH session not found: ${sessionId}`
        });
        return "fail";
      }
      const paths = (step.paths || []).map((p) => p.trim()).filter(Boolean);
      if (!paths.length) {
        emit({
          type: "step",
          ...base,
          status: "fail",
          error: "No files to upload"
        });
        return "fail";
      }
      emit({ type: "step", ...base, status: "running" });
      const timeoutMs2 = step.timeoutMs ?? 6e5;
      const baseDir = ((_a = step.cwd) == null ? void 0 : _a.trim()) || os.homedir();
      const remoteDir = ((_b = step.remoteDir) == null ? void 0 : _b.trim()) || "~";
      const localPaths = paths.map(
        (p) => path.isAbsolute(p) ? p : path.resolve(baseDir, p)
      );
      const missing = localPaths.filter((p) => !node_fs.existsSync(p));
      if (missing.length) {
        const msg = `Local file not found:
${missing.map((p) => `  ${p}`).join("\n")}`;
        emit({ type: "output", ...base, chunk: `${msg}
` });
        emit({ type: "step", ...base, status: "fail", error: "Local file not found" });
        return "fail";
      }
      try {
        const password = await deps.loadSshPassword(session.id);
        if (!(password == null ? void 0 : password.trim()) && !((_c = session.identityFile) == null ? void 0 : _c.trim())) {
          const msg = "No SSH password or key for this session. Save the password on the SSH host (or set an identity file), then retry.";
          emit({ type: "step", ...base, status: "fail", error: msg });
          return "fail";
        }
        const result = await uploadFilesViaScp(
          session,
          localPaths,
          remoteDir,
          {
            timeoutMs: timeoutMs2,
            password: password || void 0,
            abortSignal: run.abort.signal
          }
        );
        if (run.abort.signal.aborted || "error" in result && result.error === "Aborted") {
          emit({ type: "step", ...base, status: "fail", error: "Stopped" });
          return "aborted";
        }
        if ("error" in result) {
          emit({
            type: "output",
            ...base,
            chunk: `${sanitizeFlowChunk(result.error)}
`
          });
          emit({
            type: "step",
            ...base,
            status: "fail",
            error: result.error
          });
          return "fail";
        }
        emit({
          type: "step",
          ...base,
          status: "ok"
        });
        return "ok";
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        emit({ type: "output", ...base, chunk: `${message}
` });
        emit({ type: "step", ...base, status: "fail", error: message });
        return "fail";
      }
    }
    const command = (step.command || "").trim();
    if (!command) {
      emit({
        type: "step",
        ...base,
        status: "fail",
        error: "Empty command"
      });
      return "fail";
    }
    if (step.kind === "ssh" && !(step.sessionId || "").trim()) {
      emit({
        type: "step",
        ...base,
        status: "fail",
        error: "SSH session not selected"
      });
      return "fail";
    }
    emit({ type: "step", ...base, status: "running" });
    const cwd = ((_d = step.cwd) == null ? void 0 : _d.trim()) || void 0;
    const stream = makeChunkEmitter(base);
    const onChunk = wrapWithAutoInputs(
      run,
      parseAutoInputs(step),
      stream.onChunk
    );
    const timeoutMs = step.timeoutMs ?? 6e5;
    try {
      const result = step.kind === "local" ? await execLocal(
        run,
        command,
        timeoutMs,
        cwd,
        onChunk,
        run.abort.signal
      ) : await execSsh(
        run,
        step.sessionId,
        command,
        timeoutMs,
        cwd,
        onChunk,
        run.abort.signal
      );
      stream.flush();
      if (run.abort.signal.aborted) {
        emit({ type: "step", ...base, status: "fail", error: "Stopped" });
        return "aborted";
      }
      const code = result.exitCode ?? 1;
      const ok = code === 0;
      emit({
        type: "step",
        ...base,
        status: ok ? "ok" : "fail",
        exitCode: result.exitCode,
        error: ok ? void 0 : `Exit ${code}`
      });
      return ok ? "ok" : "fail";
    } catch (err) {
      stream.flush();
      if (run.abort.signal.aborted) {
        emit({ type: "step", ...base, status: "fail", error: "Stopped" });
        return "aborted";
      }
      const message = err instanceof Error ? err.message : String(err);
      emit({
        type: "output",
        ...base,
        chunk: `${message}
`
      });
      emit({
        type: "step",
        ...base,
        status: "fail",
        error: message
      });
      return "fail";
    }
  }
  return {
    async start(input) {
      const flow = await deps.getFlow(input.flowId);
      if (!flow) return { error: "Flow not found" };
      if (flow.steps.length === 0) return { error: "Flow has no steps" };
      const runId = newId();
      const run = {
        runId,
        flowId: flow.id,
        cardId: input.cardId,
        abort: new AbortController(),
        approveWaiters: /* @__PURE__ */ new Map(),
        stdinWrite: null,
        terminalEmitted: false
      };
      active.set(runId, run);
      emit({
        type: "started",
        runId,
        flowId: flow.id,
        cardId: input.cardId
      });
      void (async () => {
        let failed = false;
        let aborted = false;
        try {
          for (const step of flow.steps) {
            if (run.abort.signal.aborted) {
              aborted = true;
              break;
            }
            if (failed) {
              emit({
                type: "step",
                runId,
                flowId: flow.id,
                cardId: input.cardId,
                stepId: step.id,
                status: "skipped"
              });
              continue;
            }
            const result = await runStep(run, step);
            if (result === "aborted") {
              aborted = true;
              break;
            }
            if (result === "fail") failed = true;
          }
        } finally {
          active.delete(runId);
          run.stdinWrite = null;
          if (run.terminalEmitted) return;
          run.terminalEmitted = true;
          if (aborted || run.abort.signal.aborted) {
            emit({
              type: "aborted",
              runId,
              flowId: flow.id,
              cardId: input.cardId
            });
            return;
          }
          emit({
            type: "finished",
            runId,
            flowId: flow.id,
            cardId: input.cardId,
            status: failed ? "error" : "done",
            error: failed ? "A step failed" : void 0
          });
        }
      })();
      return { runId };
    },
    approve(runId, stepId) {
      const run = active.get(runId);
      if (!run) return { error: "Run not found" };
      if (run.terminalEmitted || run.abort.signal.aborted) {
        return { error: "Run is stopping" };
      }
      const waiter = run.approveWaiters.get(stepId);
      if (!waiter) return { error: "Step is not waiting" };
      run.approveWaiters.delete(stepId);
      waiter.resolve(true);
      return { ok: true };
    },
    writeStdin(runId, data) {
      const run = active.get(runId);
      if (!run) return { error: "Run not found" };
      if (run.terminalEmitted || run.abort.signal.aborted) {
        return { error: "Run is stopping" };
      }
      if (!run.stdinWrite) return { error: "Step is not accepting input" };
      const text = data.endsWith("\n") ? data : `${data}
`;
      try {
        run.stdinWrite(text);
        return { ok: true };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err)
        };
      }
    },
    abort(runId) {
      const stopped = [];
      for (const [id, run] of [...active.entries()]) {
        if (runId && id !== runId) continue;
        for (const [, w] of run.approveWaiters) w.resolve(false);
        run.approveWaiters.clear();
        run.stdinWrite = null;
        run.abort.abort();
        if (!run.terminalEmitted) {
          run.terminalEmitted = true;
          stopped.push(id);
          emit({
            type: "aborted",
            runId: id,
            flowId: run.flowId,
            cardId: run.cardId
          });
        }
      }
      return { stopped };
    }
  };
}
const MCP_SESSIONS_SOURCE = `/**
 * Drift MCP (stdio) — list_sessions / send_to_session
 * Env: DRIFT_HOOK_PORT, DRIFT_CARD_ID
 */
const http = require("node:http");
const PORT = process.env.DRIFT_HOOK_PORT;
const CARD = encodeURIComponent(process.env.DRIFT_CARD_ID || "");
function call(method, route, body) {
  return new Promise((resolve) => {
    if (!PORT) { resolve({ error: "DRIFT_HOOK_PORT is not set" }); return; }
    const data = body ? JSON.stringify(body) : "";
    const req = http.request({
      host: "127.0.0.1", port: PORT,
      path: "/mcp/" + CARD + "/" + route, method,
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) },
    }, (res) => {
      let out = "";
      res.on("data", (c) => { out += c; });
      res.on("end", () => { try { resolve(JSON.parse(out)); } catch { resolve({ error: "Could not parse Drift response" }); } });
    });
    req.on("error", () => resolve({ error: "Could not reach Drift. Is the app still open?" }));
    req.end(data);
  });
}
const TOOLS = [
  { name: "list_sessions", description: "List other Claude sessions on the Drift board.", inputSchema: { type: "object", properties: {} } },
  { name: "send_to_session", description: "Send a message into another Claude session on the Drift board.", inputSchema: { type: "object", properties: { session: { type: "string" }, message: { type: "string" }, wait_for_reply: { type: "boolean" } }, required: ["session", "message"] } },
];
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
const text = (t, isError) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });
async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return;
  if (method === "initialize") return reply(id, { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "drift", version: "0.1.0" } });
  if (method === "tools/list") return reply(id, { tools: TOOLS });
  if (method === "tools/call") {
    const args = params?.arguments || {};
    if (params?.name === "list_sessions") {
      const r = await call("GET", "sessions");
      if (r.error) return reply(id, text(r.error, true));
      const sessions = Array.isArray(r.sessions) ? r.sessions : [];
      if (!sessions.length) return reply(id, text("No other Claude sessions on the Drift board."));
      return reply(id, text(sessions.map((s) => "- " + s.name + ": folder " + (s.folder || "?") + ", status " + (s.state || "?")).join("\\n")));
    }
    if (params?.name === "send_to_session") {
      const r = await call("POST", "send", { session: args.session, message: args.message, wait: args.wait_for_reply === true });
      if (r.error) return reply(id, text(r.error, true));
      return reply(id, text(r.reply ?? r.result ?? "sent"));
    }
    return process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unknown tool: " + params?.name } }) + "\\n");
  }
  if (method === "ping") return reply(id, {});
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unsupported method: " + method } }) + "\\n");
}
let buf = "";
process.stdin.on("data", (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    try { void handle(JSON.parse(line)); } catch { /* ignore */ }
  }
});
`;
const PARENT_SESSION_VARS = [
  "CLAUDECODE",
  "CLAUDE_PID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_SESSION_ATTENDED"
];
const STATUSLINE_RELAY_SOURCE = `const http = require("node:http");
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { buf += c; });
process.stdin.on("end", () => {
  const port = process.env.DRIFT_HOOK_PORT;
  const card = encodeURIComponent(process.env.DRIFT_CARD_ID || "");
  if (!port || !card) { process.exit(0); return; }
  const req = http.request({
    host: "127.0.0.1",
    port,
    path: "/hook/" + card + "/statusline",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(buf),
    },
  }, (res) => { res.resume(); res.on("end", () => process.exit(0)); });
  req.on("error", () => process.exit(0));
  req.end(buf || "{}");
});
`;
function parseRateWindow(raw) {
  if (!raw || typeof raw !== "object") return void 0;
  const o = raw;
  const used = typeof o.used_percentage === "number" ? o.used_percentage : typeof o.usedPercent === "number" ? o.usedPercent : null;
  if (used == null || !Number.isFinite(used)) return void 0;
  const resets = typeof o.resets_at === "number" ? o.resets_at : typeof o.resetsAt === "number" ? o.resetsAt : void 0;
  return {
    usedPercent: Math.max(0, Math.min(100, used)),
    resetsAt: resets && Number.isFinite(resets) ? resets : void 0
  };
}
function parseStatuslineUsage(cardId, raw) {
  if (!raw || typeof raw !== "object") return null;
  const root = raw;
  const limits = root.rate_limits && typeof root.rate_limits === "object" ? root.rate_limits : root.rateLimits && typeof root.rateLimits === "object" ? root.rateLimits : null;
  const fiveHour = limits ? parseRateWindow(limits.five_hour ?? limits.fiveHour) : void 0;
  const sevenDay = limits ? parseRateWindow(limits.seven_day ?? limits.sevenDay) : void 0;
  const ctx = root.context_window && typeof root.context_window === "object" ? root.context_window : root.contextWindow && typeof root.contextWindow === "object" ? root.contextWindow : null;
  let contextPercent;
  if (ctx) {
    const v = ctx.used_percentage ?? ctx.usedPercent;
    if (typeof v === "number" && Number.isFinite(v)) {
      contextPercent = Math.max(0, Math.min(100, v));
    } else if (v === null) {
      contextPercent = null;
    }
  }
  const model = root.model && typeof root.model === "object" ? root.model : null;
  const modelId = typeof (model == null ? void 0 : model.id) === "string" && model.id.trim() ? model.id.trim() : void 0;
  const modelLabel = typeof (model == null ? void 0 : model.display_name) === "string" && model.display_name.trim() ? model.display_name.trim() : typeof (model == null ? void 0 : model.displayName) === "string" && model.displayName.trim() ? model.displayName.trim() : void 0;
  const effortObj = root.effort && typeof root.effort === "object" ? root.effort : null;
  const effortLevel = typeof (effortObj == null ? void 0 : effortObj.level) === "string" && effortObj.level.trim() ? effortObj.level.trim() : typeof root.effortLevel === "string" && root.effortLevel.trim() ? root.effortLevel.trim() : void 0;
  if (!fiveHour && !sevenDay && contextPercent === void 0 && !modelId && !modelLabel && !effortLevel) {
    return null;
  }
  return {
    cardId,
    fiveHour,
    sevenDay,
    contextPercent,
    modelId,
    modelLabel,
    effortLevel,
    updatedAt: Date.now()
  };
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(data)
  });
  res.end(data);
}
function claudeProjectsDir$1() {
  return path.join(os.homedir(), ".claude", "projects");
}
function hasClaudeTranscript(sessionId) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return false;
  try {
    const root = claudeProjectsDir$1();
    if (!node_fs.existsSync(root)) return false;
    return node_fs.readdirSync(root).some(
      (dir) => node_fs.existsSync(path.join(root, dir, `${sessionId}.jsonl`))
    );
  } catch {
    return false;
  }
}
function isExecutableFile(p, env) {
  try {
    if (!node_fs.existsSync(p)) return false;
    if (process.platform === "darwin" && p.includes(`${path.sep}claude-code-vm${path.sep}`)) {
      return false;
    }
    node_child_process.execFileSync(p, ["--version"], {
      encoding: "utf8",
      timeout: 8e3,
      stdio: ["ignore", "pipe", "ignore"],
      env: env ?? localShellEnv()
    });
    return true;
  } catch {
    return false;
  }
}
function knownClaudeCliPaths() {
  const home = os.homedir();
  const out = [];
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    out.push(
      path.join(local, "claude", "claude.exe"),
      path.join(home, ".local", "bin", "claude.exe")
    );
  } else {
    out.push(path.join(home, ".local", "bin", "claude"));
    const nvmDir = process.env.NVM_DIR || path.join(home, ".nvm");
    const nvmCurrent = path.join(nvmDir, "current", "bin", "claude");
    out.push(nvmCurrent);
    try {
      const versionsRoot = path.join(nvmDir, "versions", "node");
      if (node_fs.existsSync(versionsRoot)) {
        const versions = node_fs.readdirSync(versionsRoot).sort(
          (a, b) => b.localeCompare(a, void 0, { numeric: true })
        );
        for (const ver of versions.slice(0, 3)) {
          out.push(path.join(versionsRoot, ver, "bin", "claude"));
        }
      }
    } catch {
    }
  }
  return out;
}
function findBundledClaudeCli() {
  if (process.platform === "darwin") {
    const root = path.join(
      os.homedir(),
      "Library",
      "Application Support",
      "Claude",
      "claude-code"
    );
    if (!node_fs.existsSync(root)) return null;
    try {
      const versions = node_fs.readdirSync(root).filter((name) => /^\d/.test(name)).sort((a, b) => b.localeCompare(a, void 0, { numeric: true }));
      for (const ver of versions) {
        const verDir = path.join(root, ver);
        let hashes = [];
        try {
          hashes = node_fs.readdirSync(verDir);
        } catch {
          continue;
        }
        for (const hash of hashes) {
          const candidate = path.join(
            verDir,
            hash,
            "claude.app",
            "Contents",
            "MacOS",
            "claude"
          );
          if (isExecutableFile(candidate, process.env)) return candidate;
        }
      }
    } catch {
      return null;
    }
  }
  if (process.platform === "win32") {
    const root = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
      "AnthropicClaude"
    );
    const candidates = [
      path.join(root, "claude.exe"),
      path.join(root, "claude-code", "claude.exe")
    ];
    for (const c of candidates) {
      if (isExecutableFile(c, process.env)) return c;
    }
  }
  return null;
}
let cachedClaudeCli;
function detectClaudeCli() {
  if (cachedClaudeCli) return cachedClaudeCli;
  for (const candidate of knownClaudeCliPaths()) {
    if (isExecutableFile(candidate, process.env)) {
      cachedClaudeCli = { ok: true, path: candidate, source: "path" };
      return cachedClaudeCli;
    }
  }
  const env = localShellEnv();
  try {
    const which = process.platform === "win32" ? "where" : "which";
    const out = node_child_process.execFileSync(which, ["claude"], {
      encoding: "utf8",
      timeout: 5e3,
      env
    }).split(/\r?\n/).map((l) => l.trim()).find(Boolean);
    if (out && isExecutableFile(out, env)) {
      cachedClaudeCli = { ok: true, path: out, source: "path" };
      return cachedClaudeCli;
    }
  } catch {
  }
  for (const candidate of knownClaudeCliPaths()) {
    if (isExecutableFile(candidate, env)) {
      cachedClaudeCli = { ok: true, path: candidate, source: "path" };
      return cachedClaudeCli;
    }
  }
  const bundled = findBundledClaudeCli();
  if (bundled) {
    cachedClaudeCli = { ok: true, path: bundled, source: "bundled" };
    return cachedClaudeCli;
  }
  cachedClaudeCli = { ok: false, error: "not_found" };
  return cachedClaudeCli;
}
function mapHookToStatus(eventName) {
  const e = eventName.toLowerCase();
  if (e.includes("notification") || e.includes("permission") || e.includes("elicitation") || e.includes("needs_input")) {
    return "waiting";
  }
  if (e === "stop" || e === "sessionend") return "done";
  if (e === "subagentstart" || e === "userpromptsubmit" || e === "sessionstart" || e === "pretooluse") {
    return "running";
  }
  if (e === "subagentstop" || e === "posttooluse") return "running";
  return "running";
}
function extractHookEvent(raw) {
  if (!raw || typeof raw !== "object") return "unknown";
  const o = raw;
  if (typeof o.hook_event_name === "string") return o.hook_event_name;
  if (typeof o.event === "string") return o.event;
  if (typeof o.type === "string") return o.type;
  return "unknown";
}
function createClaudeHost(deps) {
  let server = null;
  let hookPort = 0;
  function ensureHooksDir() {
    const dir = deps.hooksDir();
    node_fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  function mcpScriptPath() {
    const dest = path.join(deps.userDataDir(), "claude-mcp-sessions.cjs");
    node_fs.mkdirSync(path.dirname(dest), { recursive: true });
    node_fs.writeFileSync(dest, MCP_SESSIONS_SOURCE, "utf8");
    return dest;
  }
  function statuslineScriptPath() {
    const dest = path.join(deps.userDataDir(), "claude-statusline-relay.cjs");
    node_fs.mkdirSync(path.dirname(dest), { recursive: true });
    node_fs.writeFileSync(dest, STATUSLINE_RELAY_SOURCE, "utf8");
    return dest;
  }
  function writeMcpConfig(cardId) {
    const dir = ensureHooksDir();
    const script = mcpScriptPath();
    const file = path.join(dir, `${cardId}.mcp.json`);
    node_fs.writeFileSync(
      file,
      JSON.stringify({
        mcpServers: {
          drift: {
            type: "stdio",
            command: process.execPath,
            args: [script],
            env: {
              ELECTRON_RUN_AS_NODE: "1",
              DRIFT_HOOK_PORT: String(hookPort),
              DRIFT_CARD_ID: cardId
            }
          }
        }
      }),
      "utf8"
    );
    return file;
  }
  function quoteForShell(p) {
    if (process.platform === "win32") {
      return `'${p.replace(/'/g, "''")}'`;
    }
    return `'${p.replace(/'/g, `'\\''`)}'`;
  }
  function writeHookSettings(cardId) {
    const dir = ensureHooksDir();
    const hook = [
      {
        type: "http",
        url: `http://127.0.0.1:${hookPort}/hook/${encodeURIComponent(cardId)}`,
        timeout: 3
      }
    ];
    const statusline = statuslineScriptPath();
    const statusCmd = process.platform === "win32" ? `set ELECTRON_RUN_AS_NODE=1&& set DRIFT_HOOK_PORT=${hookPort}&& set DRIFT_CARD_ID=${cardId}&& "${process.execPath}" "${statusline}"` : `ELECTRON_RUN_AS_NODE=1 DRIFT_HOOK_PORT=${hookPort} DRIFT_CARD_ID=${quoteForShell(cardId)} ${quoteForShell(process.execPath)} ${quoteForShell(statusline)}`;
    const file = path.join(dir, `${cardId}.json`);
    node_fs.writeFileSync(
      file,
      JSON.stringify({
        permissions: {
          allow: [
            "mcp__drift",
            "mcp__drift__*",
            "mcp__drift__list_sessions",
            "mcp__drift__send_to_session"
          ]
        },
        statusLine: {
          type: "command",
          command: statusCmd
        },
        hooks: {
          PreToolUse: [{ matcher: "*", hooks: hook }],
          PostToolUse: [{ matcher: "Agent", hooks: hook }],
          PostToolUseFailure: [{ matcher: "Agent", hooks: hook }],
          SubagentStart: [{ hooks: hook }],
          SubagentStop: [{ hooks: hook }],
          SessionStart: [{ hooks: hook }],
          UserPromptSubmit: [{ hooks: hook }],
          Stop: [{ hooks: hook }],
          Notification: [
            {
              matcher: "permission_prompt|elicitation_dialog|agent_needs_input",
              hooks: hook
            }
          ]
        }
      }),
      "utf8"
    );
    return file;
  }
  function buildClaudeCommand(cardId, sessionId, claudePath) {
    const settings = writeHookSettings(cardId);
    const mcp = writeMcpConfig(cardId);
    const sid = /^[0-9a-f-]{36}$/i.test(sessionId) ? sessionId : node_crypto.randomUUID();
    const sessionFlag = hasClaudeTranscript(sid) ? `--resume ${sid}` : `--session-id ${sid}`;
    return `${quoteForShell(claudePath)} ${sessionFlag} --settings ${quoteForShell(settings)} --mcp-config ${quoteForShell(mcp)}`;
  }
  async function handleHookPost(cardId, req, res) {
    try {
      const rawText = await readBody(req);
      let raw = rawText;
      try {
        raw = JSON.parse(rawText);
      } catch {
      }
      const event = extractHookEvent(raw);
      const status = mapHookToStatus(event);
      deps.onHook({ cardId, event, status, raw });
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }
  async function handleStatuslinePost(cardId, req, res) {
    try {
      const rawText = await readBody(req);
      let raw = {};
      try {
        raw = JSON.parse(rawText || "{}");
      } catch {
        raw = {};
      }
      const usage = parseStatuslineUsage(cardId, raw);
      if (usage) deps.onUsage(usage);
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("");
    } catch {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("");
    }
  }
  async function handleMcp(cardId, route, req, res) {
    try {
      if (route === "sessions" && req.method === "GET") {
        const sessions = deps.listOtherSessions(cardId).map((s) => ({
          name: s.title,
          folder: s.cwd,
          state: s.status,
          cardId: s.cardId
        }));
        sendJson(res, 200, { sessions });
        return;
      }
      if (route === "send" && req.method === "POST") {
        const rawText = await readBody(req);
        const body = JSON.parse(rawText || "{}");
        const targetName = (body.session || "").trim();
        const message = body.message ?? "";
        if (!targetName || !message) {
          sendJson(res, 400, { error: "session and message are required" });
          return;
        }
        const peers = deps.listOtherSessions(cardId);
        const hit = peers.find((p) => p.title === targetName) || peers.find((p) => p.cardId === targetName);
        if (!hit) {
          sendJson(res, 404, { error: `Session not found: ${targetName}` });
          return;
        }
        const paste = `\x1B[200~${message}\x1B[201~\r`;
        const ok = deps.writeToTab(hit.tabId, paste);
        if (!ok) {
          sendJson(res, 500, { error: "Target session PTY is not available" });
          return;
        }
        sendJson(res, 200, { result: "sent" });
        return;
      }
      sendJson(res, 404, { error: "unknown route" });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }
  function startServer() {
    if (server && hookPort) return Promise.resolve(hookPort);
    return new Promise((resolve, reject) => {
      server = node_http.createServer((req, res) => {
        const url = new URL(req.url || "/", "http://127.0.0.1");
        const statusMatch = url.pathname.match(
          /^\/hook\/([^/]+)\/statusline$/
        );
        if (statusMatch && req.method === "POST") {
          void handleStatuslinePost(
            decodeURIComponent(statusMatch[1]),
            req,
            res
          );
          return;
        }
        const hookMatch = url.pathname.match(/^\/hook\/([^/]+)$/);
        if (hookMatch && req.method === "POST") {
          void handleHookPost(decodeURIComponent(hookMatch[1]), req, res);
          return;
        }
        const mcpMatch = url.pathname.match(/^\/mcp\/([^/]+)\/([^/]+)$/);
        if (mcpMatch) {
          void handleMcp(
            decodeURIComponent(mcpMatch[1]),
            mcpMatch[2],
            req,
            res
          );
          return;
        }
        sendJson(res, 404, { error: "not found" });
      });
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (!addr || typeof addr === "string") {
          reject(new Error("hook server failed to bind"));
          return;
        }
        hookPort = addr.port;
        resolve(hookPort);
      });
      server.on("error", reject);
    });
  }
  async function openSession(input) {
    var _a;
    const cli = detectClaudeCli();
    if (!cli.ok) {
      return {
        ok: false,
        error: "Claude Code CLI (`claude`) was not found. Install with: npm install -g @anthropic-ai/claude-code"
      };
    }
    const cwd = path.resolve(input.cwd);
    if (!node_fs.existsSync(cwd)) {
      return { ok: false, error: `Working folder not found: ${input.cwd}` };
    }
    await startServer();
    const sessionId = input.sessionId && /^[0-9a-f-]{36}$/i.test(input.sessionId) ? input.sessionId : node_crypto.randomUUID();
    const command = buildClaudeCommand(input.cardId, sessionId, cli.path);
    try {
      const backend = createLocalPty({
        cwd,
        cols: input.cols,
        rows: input.rows,
        shellKind: process.platform === "win32" ? ((_a = deps.localShellKind) == null ? void 0 : _a.call(deps)) ?? "powershell" : void 0,
        command,
        stripEnvKeys: PARENT_SESSION_VARS,
        env: {
          DRIFT_HOOK_PORT: String(hookPort),
          DRIFT_CARD_ID: input.cardId
        }
      });
      return {
        ok: true,
        tabId: backend.id,
        sessionId,
        backend
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
  function stop() {
    try {
      server == null ? void 0 : server.close();
    } catch {
    }
    server = null;
    hookPort = 0;
  }
  return {
    startServer,
    openSession,
    detectClaudeCli,
    hasClaudeTranscript,
    getHookPort: () => hookPort,
    stop
  };
}
const SESSION_LIMIT = 150;
const HEAD_BYTES = 256 * 1024;
function claudeJsonPath() {
  return path.join(os.homedir(), ".claude.json");
}
function claudeProjectsDir() {
  return path.join(os.homedir(), ".claude", "projects");
}
function normPath(p) {
  return path.resolve(p).toLowerCase();
}
function git(cwd, args) {
  return new Promise((resolve) => {
    node_child_process.execFile(
      "git",
      ["-C", cwd, ...args],
      { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, out) => {
        resolve(err ? null : String(out ?? ""));
      }
    );
  });
}
function parsePorcelainWorktrees(out, rootPath) {
  var _a, _b;
  const results = [];
  for (const block of out.split(/\r?\n\r?\n/)) {
    const wt = (_a = block.match(/^worktree (.+)$/m)) == null ? void 0 : _a[1];
    if (!wt) continue;
    const branch = ((_b = block.match(/^branch refs\/heads\/(.+)$/m)) == null ? void 0 : _b[1]) ?? "(detached)";
    const resolved = path.resolve(wt);
    const isRoot = normPath(resolved) === normPath(rootPath);
    results.push({
      path: resolved,
      branch,
      worktreeOf: isRoot ? void 0 : rootPath
    });
  }
  return results;
}
async function attachGitMeta(folder) {
  var _a;
  const out = await git(folder.path, [
    "status",
    "--porcelain=v2",
    "--branch"
  ]);
  if (out == null) return;
  const ab = out.match(/^# branch\.ab \+(\d+) -(\d+)$/m);
  folder.changes = out.split("\n").filter((l) => l && !l.startsWith("#")).length;
  if (ab) {
    folder.ahead = Number(ab[1]);
    folder.behind = Number(ab[2]);
  }
  const head = (_a = out.match(/^# branch\.head (.+)$/m)) == null ? void 0 : _a[1];
  if (head && head !== "(detached)" && !folder.branch) {
    folder.branch = head;
  } else if (head === "(detached)") {
    folder.branch = folder.branch ?? "(detached)";
  }
}
function readClaudeJsonProjects() {
  try {
    const raw = JSON.parse(node_fs.readFileSync(claudeJsonPath(), "utf8"));
    const projects = raw.projects || {};
    return Object.entries(projects).filter(([p]) => node_fs.existsSync(p)).map(([p, v]) => ({
      path: path.resolve(p),
      trusted: !!v.hasTrustDialogAccepted,
      lastStartTime: v.lastStartTime || 0
    })).sort((a, b) => b.lastStartTime - a.lastStartTime);
  } catch {
    return [];
  }
}
async function resolveGitRoot(cwd) {
  const out = await git(cwd, ["rev-parse", "--show-toplevel"]);
  if (!out) return null;
  const root = out.trim();
  return root && node_fs.existsSync(root) ? path.resolve(root) : null;
}
function worktreeTargetDir(repo, branch) {
  const safe = branch.replace(/[\\/]/g, "-");
  return path.join(
    path.dirname(repo),
    `${path.basename(repo)}.worktrees`,
    safe
  );
}
async function listClaudeProjectFolders(extraCwds = []) {
  const fromJson = readClaudeJsonProjects();
  const seen = /* @__PURE__ */ new Map();
  for (const e of fromJson) {
    seen.set(normPath(e.path), {
      path: e.path,
      trusted: e.trusted
    });
  }
  for (const raw of extraCwds) {
    if (!raw || typeof raw !== "string") continue;
    const p = path.resolve(raw);
    if (!node_fs.existsSync(p)) continue;
    const key = normPath(p);
    if (!seen.has(key)) {
      seen.set(key, { path: p });
    }
  }
  const roots = /* @__PURE__ */ new Set();
  for (const folder of [...seen.values()]) {
    const root = await resolveGitRoot(folder.path);
    if (root) roots.add(normPath(root));
  }
  const rootPaths = [];
  for (const folder of [...seen.values()]) {
    const root = await resolveGitRoot(folder.path);
    if (root && !rootPaths.some((r) => normPath(r) === normPath(root))) {
      rootPaths.push(root);
    }
  }
  for (const root of rootPaths) {
    const out = await git(root, ["worktree", "list", "--porcelain"]);
    if (!out) {
      const key = normPath(root);
      if (!seen.has(key)) seen.set(key, { path: root });
      continue;
    }
    for (const wt of parsePorcelainWorktrees(out, root)) {
      const key = normPath(wt.path);
      const existing = seen.get(key);
      if (existing) {
        existing.branch = wt.branch;
        if (wt.worktreeOf) existing.worktreeOf = wt.worktreeOf;
      } else {
        seen.set(key, {
          path: wt.path,
          branch: wt.branch,
          worktreeOf: wt.worktreeOf
        });
      }
    }
    const rootEntry = seen.get(normPath(root));
    if (rootEntry && !rootEntry.branch) {
      const head = await git(root, ["branch", "--show-current"]);
      if (head == null ? void 0 : head.trim()) rootEntry.branch = head.trim();
    }
  }
  const all = [...seen.values()];
  await Promise.all(all.map((f) => attachGitMeta(f)));
  return all;
}
async function listLocalBranches(repo) {
  const root = await resolveGitRoot(repo) || repo;
  const out = await git(root, [
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname:short)%09%(HEAD)",
    "refs/heads"
  ]);
  if (out == null) return { branches: [], current: null };
  const branches = [];
  let current = null;
  for (const line of out.split("\n")) {
    const [name, head] = line.split("	");
    if (!(name == null ? void 0 : name.trim())) continue;
    branches.push(name.trim());
    if ((head == null ? void 0 : head.trim()) === "*") current = name.trim();
  }
  if (!current) {
    const show = await git(root, ["branch", "--show-current"]);
    current = (show == null ? void 0 : show.trim()) || null;
  }
  return { branches, current };
}
function previewWorktreePath(repo, branch) {
  const b = String(branch || "").trim();
  if (!b) return { error: "Branch name is required" };
  if (b.startsWith("-")) {
    return { error: `Invalid branch name: ${b}` };
  }
  const dir = worktreeTargetDir(repo, b);
  return { path: dir };
}
async function addWorktree(repo, branch, baseRef) {
  const b = String(branch || "").trim();
  if (!b) return { error: "Branch name is required" };
  if (b.startsWith("-")) {
    return { error: `Invalid branch name: ${b}` };
  }
  const root = await resolveGitRoot(repo) || path.resolve(repo);
  const check = await git(root, ["check-ref-format", "--branch", b]);
  if (check == null) {
    return { error: `Invalid branch name: ${b}` };
  }
  const dir = worktreeTargetDir(root, b);
  if (node_fs.existsSync(dir)) {
    return { error: `Folder already exists: ${dir}` };
  }
  const exists = await git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`]) != null;
  const base = (baseRef || "HEAD").trim() || "HEAD";
  return new Promise((resolve) => {
    const args = exists ? ["worktree", "add", dir, b] : ["worktree", "add", "-b", b, dir, base];
    node_child_process.execFile(
      "git",
      ["-C", root, ...args],
      { windowsHide: true },
      (err, _out, stderr) => {
        if (err) {
          resolve({
            error: String(stderr || err.message || "worktree add failed").trim()
          });
          return;
        }
        resolve({ path: dir });
      }
    );
  });
}
async function removeWorktree(worktreePath) {
  const wt = path.resolve(worktreePath);
  if (!node_fs.existsSync(wt)) {
    return { error: `Path not found: ${wt}` };
  }
  const root = await resolveGitRoot(wt);
  if (!root) return { error: "Not a git worktree" };
  if (normPath(root) === normPath(wt)) {
    return { error: "Cannot remove the main worktree" };
  }
  const dirty = await git(wt, ["status", "--porcelain"]);
  if (dirty == null) {
    return { error: "Could not read worktree status" };
  }
  if (dirty.trim()) {
    return {
      error: "Worktree has uncommitted changes. Commit or stash them first, then remove."
    };
  }
  return new Promise((resolve) => {
    node_child_process.execFile(
      "git",
      ["-C", root, "worktree", "remove", wt],
      { windowsHide: true },
      (err, _out, stderr) => {
        if (err) {
          resolve({
            error: String(
              stderr || err.message || "worktree remove failed"
            ).trim()
          });
          return;
        }
        resolve({ ok: true });
      }
    );
  });
}
function headLines(file, bytes = HEAD_BYTES) {
  const fd = node_fs.openSync(file, "r");
  try {
    const size = node_fs.statSync(file).size;
    const buf = Buffer.alloc(Math.min(bytes, size));
    node_fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.toString("utf8").split("\n").slice(0, -1);
  } finally {
    node_fs.closeSync(fd);
  }
}
function parseJsonLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
function realPrompt(t) {
  if (typeof t !== "string") return null;
  const s = t.trim();
  if (!s || s.startsWith("<")) return null;
  return s.replace(/\s+/g, " ").slice(0, 120);
}
function newestTranscriptFiles(root, match, depth) {
  const out = [];
  const walk = (dir, d) => {
    let ents = [];
    try {
      ents = node_fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      const name = String(ent.name);
      const p = path.join(dir, name);
      if (ent.isDirectory() && d > 0) walk(p, d - 1);
      else if (ent.isFile() && match(name)) {
        try {
          out.push({ p, at: node_fs.statSync(p).mtimeMs });
        } catch {
        }
      }
    }
  };
  walk(root, depth);
  return out.sort((a, b) => b.at - a.at).slice(0, SESSION_LIMIT);
}
function listClaudeTranscripts() {
  const root = claudeProjectsDir();
  if (!node_fs.existsSync(root)) return [];
  return newestTranscriptFiles(
    root,
    (n) => /^[0-9a-f-]{36}\.jsonl$/i.test(n),
    1
  ).map(({ p, at }) => {
    let cwd = "";
    let title = null;
    for (const j of headLines(p).map(parseJsonLine)) {
      if (!j) continue;
      if (!cwd && typeof j.cwd === "string") cwd = j.cwd;
      if (!title && j.type === "user" && !j.isMeta) {
        const message = j.message;
        const c = message == null ? void 0 : message.content;
        if (typeof c === "string") title = realPrompt(c);
        else if (Array.isArray(c)) {
          const textPart = c.find(
            (x) => !!x && typeof x === "object" && x.type === "text"
          );
          title = realPrompt(textPart == null ? void 0 : textPart.text);
        }
      }
      if (cwd && title) break;
    }
    if (!title) return null;
    return {
      id: path.basename(p, ".jsonl"),
      cwd,
      title,
      at
    };
  }).filter((s) => !!s);
}
function findClaudeTranscriptPath(sessionId) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return null;
  const root = claudeProjectsDir();
  if (!node_fs.existsSync(root)) return null;
  try {
    for (const dir of node_fs.readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const p = path.join(root, String(dir.name), `${sessionId}.jsonl`);
      if (node_fs.existsSync(p)) return p;
    }
  } catch {
    return null;
  }
  return null;
}
function deleteClaudeTranscript(sessionId) {
  const id = String(sessionId || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return { error: "Invalid session id" };
  }
  const file = findClaudeTranscriptPath(id);
  if (!file) return { error: "Transcript not found" };
  try {
    node_fs.unlinkSync(file);
    return { ok: true, path: file };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
const SCROLLBACK_MAX_CHARS = 48e3;
const AGENT_TAIL_MAX_CHARS = 8e3;
function stripAnsi(s) {
  return s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b[PX^_][\s\S]*?\x1b\\/g, "").replace(/\x1b./g, "");
}
function appendScrollback(tab, data) {
  tab.scrollback += data;
  if (tab.scrollback.length > SCROLLBACK_MAX_CHARS) {
    tab.scrollback = tab.scrollback.slice(-SCROLLBACK_MAX_CHARS);
  }
}
function terminalTailForAgent(tab) {
  const plain = stripAnsi(tab.scrollback).replace(/\r/g, "");
  if (plain.length <= AGENT_TAIL_MAX_CHARS) return plain.trimEnd();
  return plain.slice(-AGENT_TAIL_MAX_CHARS).replace(/^[^\n]*\n/, "").trimEnd();
}
let cwdPollTimer = null;
let mainWindow = null;
let sessionStore;
let flowsStore;
let flowRunner;
const tabs = /* @__PURE__ */ new Map();
const claudeSessions = /* @__PURE__ */ new Map();
const claudeTabToCard = /* @__PURE__ */ new Map();
let claudeHost = null;
const policy = new ApprovalPolicy("ask");
function ensureClaudeHost() {
  if (claudeHost) return claudeHost;
  claudeHost = createClaudeHost({
    hooksDir: () => path.join(dataDir(), "claude-hooks"),
    userDataDir: dataDir,
    localShellKind: () => process.platform === "win32" ? appSettings.localShell : void 0,
    onHook: (payload) => {
      const rec = claudeSessions.get(payload.cardId);
      if (rec) rec.status = payload.status;
      mainWindow == null ? void 0 : mainWindow.webContents.send("claude:hook", payload);
    },
    onUsage: (payload) => {
      mainWindow == null ? void 0 : mainWindow.webContents.send("claude:usage", payload);
    },
    writeToTab: (tabId, data) => {
      const tab = tabs.get(tabId);
      if (!(tab == null ? void 0 : tab.backend)) return false;
      tab.backend.write(data);
      return true;
    },
    listOtherSessions: (fromCardId) => [...claudeSessions.values()].filter((s) => s.cardId !== fromCardId)
  });
  return claudeHost;
}
function unregisterClaudeByTab(tabId) {
  const cardId = claudeTabToCard.get(tabId);
  if (!cardId) return;
  claudeTabToCard.delete(tabId);
  claudeSessions.delete(cardId);
}
const pendingApprovals = /* @__PURE__ */ new Map();
const activeAgentRuns = /* @__PURE__ */ new Map();
function clampUnit(value, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}
let appSettings = {
  modelId: "composer-2.5",
  chatMode: "agent",
  locale: "ko",
  localShell: "powershell",
  christmasTheme: false,
  christmasSnowAmount: 0.55,
  christmasSnowSpeed: 0.5,
  christmasSnowSmooth: false,
  autumnTheme: false,
  autumnLeafAmount: 0.55,
  autumnLeafSpeed: 0.5,
  sakuraTheme: false,
  sakuraPetalAmount: 0.55,
  sakuraPetalSpeed: 0.5,
  rainTheme: false,
  rainAmount: 0.55,
  rainSpeed: 0.5,
  firefliesTheme: false,
  firefliesAmount: 0.55,
  firefliesSpeed: 0.5
};
function normalizeLocalShell(value) {
  if (value === "cmd" || value === "gitbash" || value === "powershell") {
    return value;
  }
  return "powershell";
}
function localPtyOpts(size) {
  return {
    cols: size == null ? void 0 : size.cols,
    rows: size == null ? void 0 : size.rows,
    shellKind: process.platform === "win32" ? appSettings.localShell : void 0
  };
}
function stopAgentRuns(runId) {
  const stopped = [];
  for (const [id, pending] of [...pendingApprovals.entries()]) {
    if (runId && id !== runId) continue;
    pendingApprovals.delete(id);
    pending.resolve({ type: "deny", feedback: "Stopped by user" });
    if (!stopped.includes(id)) stopped.push(id);
  }
  for (const [id, controller] of [...activeAgentRuns.entries()]) {
    if (runId && id !== runId) continue;
    if (!controller.signal.aborted) controller.abort();
    if (!stopped.includes(id)) stopped.push(id);
  }
  return { stopped };
}
function openPathInCursorApp(targetPath) {
  const raw = typeof targetPath === "string" ? targetPath.trim() : "";
  if (!raw) return Promise.resolve({ ok: false, error: "empty" });
  const dir = path.resolve(raw);
  if (!node_fs.existsSync(dir)) return Promise.resolve({ ok: false, error: "not_found" });
  const candidates = [];
  if (process.platform === "darwin") {
    const appBin = "/Applications/Cursor.app/Contents/Resources/app/bin/cursor";
    if (node_fs.existsSync(appBin)) candidates.push({ cmd: appBin, args: ["-n", dir] });
    candidates.push({ cmd: "cursor", args: ["-n", dir] });
    candidates.push({
      cmd: "open",
      args: ["-na", "Cursor", "--args", dir]
    });
  } else if (process.platform === "win32") {
    candidates.push({ cmd: "cursor.cmd", args: ["-n", dir], shell: true });
    candidates.push({ cmd: "cursor", args: ["-n", dir], shell: true });
  } else {
    const appBin = "/usr/share/cursor/bin/cursor";
    if (node_fs.existsSync(appBin)) candidates.push({ cmd: appBin, args: ["-n", dir] });
    candidates.push({ cmd: "cursor", args: ["-n", dir] });
  }
  const tryOne = (c) => new Promise((resolve, reject) => {
    const child = node_child_process.spawn(c.cmd, c.args, {
      stdio: "ignore",
      windowsHide: true,
      shell: c.shell ?? false,
      env: process.env
    });
    let settled = false;
    const done = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };
    child.once("error", (err) => done(err));
    child.once("exit", (code) => {
      if (code === 0 || code === null) done();
      else done(new Error(`exit ${code}`));
    });
  });
  return (async () => {
    let last = "cursor_not_found";
    for (const c of candidates) {
      try {
        await tryOne(c);
        return { ok: true };
      } catch (err) {
        last = err instanceof Error ? err.message : String(err);
      }
    }
    return { ok: false, error: last };
  })();
}
function applyChatModeToPolicy(mode) {
  policy.mode = mode === "ask" ? "read-only" : "ask";
  if (mode !== "agent") {
    policy.sessionRules = [];
  }
}
let sessionUsage = emptySessionUsage();
function emptySessionUsage() {
  return {
    turns: 0,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalTokens: 0
    },
    cost: { rawCostCents: 0, chargedCents: 0 }
  };
}
function dataDir() {
  return path.join(electron.app.getPath("userData"), "drift");
}
function brandAsset(...parts) {
  return path.join(__dirname, "../resources/brand", ...parts);
}
function loadAppIcon() {
  const candidates = process.platform === "win32" ? [brandAsset("icon.ico"), brandAsset("icon.png")] : [brandAsset("icon.icns"), brandAsset("icon.png"), brandAsset("icon.ico")];
  for (const file of candidates) {
    if (!node_fs.existsSync(file)) continue;
    const image = electron.nativeImage.createFromPath(file);
    if (!image.isEmpty()) return image;
  }
  return void 0;
}
function apiKeyPath() {
  return path.join(dataDir(), "api-key.bin");
}
function settingsPath() {
  return path.join(dataDir(), "settings.json");
}
function boardPath() {
  return path.join(dataDir(), "board.json");
}
async function loadApiKey() {
  try {
    const { readFile: rf } = await import("node:fs/promises");
    const buf = await rf(apiKeyPath());
    if (electron.safeStorage.isEncryptionAvailable()) {
      return electron.safeStorage.decryptString(buf);
    }
    return buf.toString("utf8");
  } catch {
    return "";
  }
}
async function saveApiKey(key) {
  const { mkdir: mkdir2, writeFile: writeFile2 } = await import("node:fs/promises");
  await mkdir2(dataDir(), { recursive: true });
  if (electron.safeStorage.isEncryptionAvailable()) {
    await writeFile2(apiKeyPath(), electron.safeStorage.encryptString(key));
  } else {
    await writeFile2(apiKeyPath(), key, "utf8");
  }
}
async function clearApiKey() {
  const { unlink } = await import("node:fs/promises");
  try {
    await unlink(apiKeyPath());
  } catch {
  }
}
function normalizeChatMode(value) {
  return value === "ask" || value === "plan" || value === "agent" ? value : "agent";
}
function normalizeLocale(value) {
  return value === "en" ? "en" : "ko";
}
async function loadSettings() {
  var _a;
  try {
    const raw = await promises.readFile(settingsPath(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      modelId: ((_a = parsed.modelId) == null ? void 0 : _a.trim()) || "composer-2.5",
      chatMode: normalizeChatMode(parsed.chatMode),
      locale: normalizeLocale(parsed.locale),
      localShell: normalizeLocalShell(parsed.localShell),
      christmasTheme: parsed.christmasTheme === true,
      christmasSnowAmount: clampUnit(parsed.christmasSnowAmount, 0.55),
      christmasSnowSpeed: clampUnit(parsed.christmasSnowSpeed, 0.5),
      christmasSnowSmooth: parsed.christmasSnowSmooth === true,
      autumnTheme: parsed.autumnTheme === true,
      autumnLeafAmount: clampUnit(parsed.autumnLeafAmount, 0.55),
      autumnLeafSpeed: clampUnit(parsed.autumnLeafSpeed, 0.5),
      sakuraTheme: parsed.sakuraTheme === true,
      sakuraPetalAmount: clampUnit(parsed.sakuraPetalAmount, 0.55),
      sakuraPetalSpeed: clampUnit(parsed.sakuraPetalSpeed, 0.5),
      rainTheme: parsed.rainTheme === true,
      rainAmount: clampUnit(parsed.rainAmount, 0.55),
      rainSpeed: clampUnit(parsed.rainSpeed, 0.5),
      firefliesTheme: parsed.firefliesTheme === true,
      firefliesAmount: clampUnit(parsed.firefliesAmount, 0.55),
      firefliesSpeed: clampUnit(parsed.firefliesSpeed, 0.5)
    };
  } catch {
    return {
      modelId: "composer-2.5",
      chatMode: "agent",
      locale: "ko",
      localShell: "powershell",
      christmasTheme: false,
      christmasSnowAmount: 0.55,
      christmasSnowSpeed: 0.5,
      christmasSnowSmooth: false,
      autumnTheme: false,
      autumnLeafAmount: 0.55,
      autumnLeafSpeed: 0.5,
      sakuraTheme: false,
      sakuraPetalAmount: 0.55,
      sakuraPetalSpeed: 0.5,
      rainTheme: false,
      rainAmount: 0.55,
      rainSpeed: 0.5,
      firefliesTheme: false,
      firefliesAmount: 0.55,
      firefliesSpeed: 0.5
    };
  }
}
async function saveSettings(next) {
  const { mkdir: mkdir2, writeFile: writeFile2 } = await import("node:fs/promises");
  await mkdir2(dataDir(), { recursive: true });
  appSettings = next;
  await writeFile2(settingsPath(), JSON.stringify(next, null, 2), "utf8");
}
function addUsage(usage, cost) {
  sessionUsage = {
    turns: sessionUsage.turns + 1,
    usage: {
      inputTokens: sessionUsage.usage.inputTokens + usage.inputTokens,
      outputTokens: sessionUsage.usage.outputTokens + usage.outputTokens,
      cacheReadTokens: sessionUsage.usage.cacheReadTokens + usage.cacheReadTokens,
      cacheWriteTokens: sessionUsage.usage.cacheWriteTokens + usage.cacheWriteTokens,
      totalTokens: sessionUsage.usage.totalTokens + usage.totalTokens,
      reasoningTokens: (sessionUsage.usage.reasoningTokens ?? 0) + (usage.reasoningTokens ?? 0)
    },
    cost: {
      rawCostCents: sessionUsage.cost.rawCostCents + ((cost == null ? void 0 : cost.rawCostCents) ?? 0),
      chargedCents: sessionUsage.cost.chargedCents + ((cost == null ? void 0 : cost.chargedCents) ?? 0)
    }
  };
  return sessionUsage;
}
function sendShortcut(action, payload) {
  mainWindow == null ? void 0 : mainWindow.webContents.send("app:shortcut", { action, ...payload });
}
function setWindowZoom(factor) {
  const wc = mainWindow == null ? void 0 : mainWindow.webContents;
  if (!wc) return;
  const next = Math.min(2, Math.max(0.5, factor));
  wc.setZoomFactor(next);
  sendShortcut("refit-terminals");
}
function nudgeWindowZoom(delta) {
  const wc = mainWindow == null ? void 0 : mainWindow.webContents;
  if (!wc) return;
  setWindowZoom(wc.getZoomFactor() + delta);
}
function buildApplicationMenu() {
  const isMac = process.platform === "darwin";
  const tabItems = [];
  for (let i = 1; i <= 9; i++) {
    tabItems.push({
      label: `Tab ${i}`,
      accelerator: `CmdOrCtrl+${i}`,
      click: () => sendShortcut("focus-tab", { index: i - 1 })
    });
  }
  const fileMenu = {
    label: "File",
    submenu: [
      {
        label: "Save",
        accelerator: "CmdOrCtrl+S",
        click: () => sendShortcut("save")
      },
      {
        label: "Find",
        accelerator: "CmdOrCtrl+F",
        click: () => sendShortcut("find")
      },
      { type: "separator" },
      {
        label: "Close Tab",
        accelerator: "CmdOrCtrl+W",
        click: () => sendShortcut("close-tab")
      }
    ]
  };
  const editMenu = {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      ...isMac ? [{ role: "pasteAndMatchStyle" }] : [],
      { role: "delete" },
      { role: "selectAll" },
      { type: "separator" },
      {
        label: "Toggle Line Comment",
        accelerator: "CmdOrCtrl+/",
        click: () => sendShortcut("toggle-comment")
      }
    ]
  };
  const shellMenu = {
    label: "Shell",
    submenu: [
      {
        label: "New Local Terminal",
        accelerator: "CmdOrCtrl+T",
        click: () => sendShortcut("new-local")
      },
      { type: "separator" },
      {
        label: "Clear Scrollback",
        accelerator: "CmdOrCtrl+K",
        click: () => sendShortcut("clear")
      },
      { type: "separator" },
      {
        label: "Previous Tab",
        accelerator: "CmdOrCtrl+Shift+[",
        click: () => sendShortcut("prev-tab")
      },
      {
        label: "Next Tab",
        accelerator: "CmdOrCtrl+Shift+]",
        click: () => sendShortcut("next-tab")
      },
      { type: "separator" },
      ...tabItems
    ]
  };
  const viewMenu = {
    label: "View",
    submenu: [
      {
        label: "Actual Size",
        accelerator: "CmdOrCtrl+0",
        click: () => setWindowZoom(1)
      },
      {
        label: "Zoom In",
        accelerator: "CmdOrCtrl+=",
        click: () => nudgeWindowZoom(0.1)
      },
      {
        label: "Zoom Out",
        accelerator: "CmdOrCtrl+-",
        click: () => nudgeWindowZoom(-0.1)
      },
      { type: "separator" },
      {
        label: "Arrange Cards by Session",
        // mac ⌥⌘A; Windows avoids Ctrl+Alt (AltGr) → Ctrl+Shift+A
        accelerator: isMac ? "Alt+CmdOrCtrl+A" : "Ctrl+Shift+A",
        click: () => sendShortcut("arrange-cards")
      },
      {
        label: "Fill Terminals Edge to Edge",
        // mac ⌥⌘S; Win Ctrl+Shift+E (avoid Save As on Ctrl+Shift+S)
        accelerator: isMac ? "Alt+CmdOrCtrl+S" : "Ctrl+Shift+E",
        click: () => sendShortcut("tile-terminals")
      },
      {
        label: "Fit Terminals with Gaps",
        // mac ⌥⌘F; Win Ctrl+Shift+G (avoid Find-in-files on Ctrl+Shift+F)
        accelerator: isMac ? "Alt+CmdOrCtrl+F" : "Ctrl+Shift+G",
        click: () => sendShortcut("fit-terminals")
      },
      {
        label: "Broadcast Input",
        accelerator: isMac ? "Alt+CmdOrCtrl+B" : "Ctrl+Shift+B",
        click: () => sendShortcut("broadcast-input")
      },
      { type: "separator" },
      { role: "reload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "togglefullscreen" }
    ]
  };
  const template = [
    ...isMac ? [
      {
        label: "Drift",
        submenu: [
          { role: "about" },
          { type: "separator" },
          {
            label: "Settings…",
            accelerator: "CmdOrCtrl+,",
            click: () => sendShortcut("settings")
          },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" }
        ]
      }
    ] : [
      {
        label: "Drift",
        submenu: [
          {
            label: "Settings…",
            accelerator: "CmdOrCtrl+,",
            click: () => sendShortcut("settings")
          },
          { type: "separator" },
          { role: "quit" }
        ]
      }
    ],
    fileMenu,
    editMenu,
    shellMenu,
    viewMenu,
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...isMac ? [{ type: "separator" }, { role: "front" }] : [{ role: "close" }]
      ]
    },
    {
      label: "Help",
      submenu: [
        {
          label: "Keyboard Shortcuts",
          accelerator: "CmdOrCtrl+Shift+/",
          click: () => sendShortcut("keyboard-shortcuts")
        }
      ]
    }
  ];
  electron.Menu.setApplicationMenu(electron.Menu.buildFromTemplate(template));
}
function createWindow() {
  const icon = loadAppIcon();
  const chromeBg = "#0b0d11";
  const chromeFg = "#8b95a1";
  mainWindow = new electron.BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    title: "Drift",
    backgroundColor: chromeBg,
    show: false,
    ...icon ? { icon } : {},
    ...process.platform === "darwin" ? {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 14 }
    } : process.platform === "win32" ? {
      // Frameless chrome like Cursor/VS Code: content paints into the
      // titlebar; Windows still draws min/max/close via the overlay.
      titleBarStyle: "hidden",
      titleBarOverlay: {
        color: chromeBg,
        symbolColor: chromeFg,
        height: 40
      },
      autoHideMenuBar: true
    } : {
      autoHideMenuBar: true
    },
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow.once("ready-to-show", () => {
    mainWindow == null ? void 0 : mainWindow.show();
  });
  electron.session.defaultSession.setPermissionRequestHandler(
    (_wc, permission, callback) => {
      callback(permission === "media");
    }
  );
  electron.session.defaultSession.setPermissionCheckHandler(
    (_wc, permission) => permission === "media"
  );
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}
function emitTabCwd(tabId, cwd) {
  const tab = tabs.get(tabId);
  if (!tab || !cwd) return;
  if (tab.lastCwd === cwd) return;
  tab.lastCwd = cwd;
  if (tab.backend && tab.backend.target.kind === "ssh" && "setCwd" in tab.backend) {
    tab.backend.setCwd(cwd);
  }
  mainWindow == null ? void 0 : mainWindow.webContents.send("term:cwd", { tabId, cwd });
}
function localShellHasChildren(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    if (process.platform === "win32") {
      const ps = node_child_process.spawnSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}").Count -gt 0`
        ],
        { encoding: "utf8", windowsHide: true, timeout: 1500 }
      );
      return (ps.stdout || "").trim().toLowerCase() === "true";
    }
    const out = node_child_process.spawnSync("pgrep", ["-P", String(pid)], {
      encoding: "utf8",
      timeout: 800
    });
    return out.status === 0 && (out.stdout || "").trim().length > 0;
  } catch {
    return false;
  }
}
function consumeOsc7(tab, chunk) {
  const merged = (tab.oscBuf ?? "") + chunk;
  tab.oscBuf = merged.length > 4e3 ? merged.slice(-2e3) : merged;
  const re = /\x1b\]7;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
  let match;
  let lastPath = null;
  while (match = re.exec(tab.oscBuf)) {
    const path2 = osc7ToPath(match[1] ?? "");
    if (path2) lastPath = path2;
  }
  const lastBell = Math.max(
    tab.oscBuf.lastIndexOf("\x07"),
    tab.oscBuf.lastIndexOf("\x1B\\")
  );
  if (lastBell >= 0) {
    tab.oscBuf = tab.oscBuf.slice(lastBell + 1);
  }
  if (lastPath) emitTabCwd(tab.id, lastPath);
}
function normalizeFsPath(p) {
  try {
    return p.normalize("NFC");
  } catch {
    return p;
  }
}
function osc7ToPath(uri) {
  const raw = uri.trim();
  if (!raw) return null;
  try {
    if (raw.startsWith("file://")) {
      const u = new URL(raw);
      const decoded = decodeURIComponent(u.pathname || "");
      return decoded ? normalizeFsPath(decoded) : null;
    }
  } catch {
  }
  const withoutScheme = raw.replace(/^file:\/\//, "");
  const idx = withoutScheme.indexOf("/");
  if (idx >= 0) return normalizeFsPath(withoutScheme.slice(idx));
  return withoutScheme.startsWith("/") ? normalizeFsPath(withoutScheme) : null;
}
function attachBackend(tabId, backend) {
  const tab = tabs.get(tabId);
  if (!tab) return;
  const unsub = backend.onData((data) => {
    consumeOsc7(tab, data);
    appendScrollback(tab, data);
    if (!tab.ready) {
      tab.buffer.push(data);
      if (tab.buffer.length > 200) {
        tab.buffer = tab.buffer.slice(-100);
      }
      return;
    }
    mainWindow == null ? void 0 : mainWindow.webContents.send("term:data", { tabId, data });
  });
  const unsubExit = backend.onExit(({ exitCode, signal }) => {
    const msg = `\r
\x1B[90m[session ended: exit ${exitCode}` + (signal != null ? `, signal ${signal}` : "") + `]\x1B[0m\r
`;
    appendScrollback(tab, msg);
    if (!tab.ready) {
      tab.buffer.push(msg);
      return;
    }
    mainWindow == null ? void 0 : mainWindow.webContents.send("term:data", { tabId, data: msg });
  });
  tab.unsub = unsub;
  tab.unsubExit = unsubExit;
  void pollTabCwd(tabId);
  ensureCwdPolling();
}
async function pollTabCwd(tabId) {
  const tab = tabs.get(tabId);
  if (!(tab == null ? void 0 : tab.backend) || tab.backend.target.kind !== "local") return;
  try {
    const cwd = await tab.backend.getCwd();
    if (cwd) emitTabCwd(tabId, cwd);
  } catch {
  }
}
function ensureCwdPolling() {
  if (cwdPollTimer) return;
  cwdPollTimer = setInterval(() => {
    if (tabs.size === 0) {
      if (cwdPollTimer) clearInterval(cwdPollTimer);
      cwdPollTimer = null;
      return;
    }
    for (const id of tabs.keys()) {
      void pollTabCwd(id);
    }
  }, 600);
}
function emitTransferProgress(payload) {
  mainWindow == null ? void 0 : mainWindow.webContents.send("fs:transfer-progress", payload);
}
async function collectLocalCopyItems(sources, destDir) {
  const items = [];
  let total = 0;
  async function walkFile(src, dest, name) {
    const st = await promises.stat(src);
    if (st.isFile()) {
      items.push({ src, dest, size: st.size, name });
      total += st.size;
      return;
    }
    if (!st.isDirectory()) return;
    await promises.mkdir(dest, { recursive: true });
    const names = await promises.readdir(src);
    for (const child of names) {
      if (child === "." || child === "..") continue;
      await walkFile(path.join(src, child), path.join(dest, child), child);
    }
  }
  const destReal = path.resolve(destDir);
  for (const src of sources) {
    const base = path.basename(src);
    if (!base || base === "." || base === "..") continue;
    const dest = path.join(destReal, base);
    const srcResolved = path.resolve(src);
    const destResolved = path.resolve(dest);
    if (srcResolved === destReal || destResolved === srcResolved || destResolved.startsWith(srcResolved + path.sep)) {
      continue;
    }
    await walkFile(src, dest, base);
  }
  return { items, total };
}
async function copyLocalWithProgress(sources, destDir, transferId) {
  var _a;
  try {
    await promises.mkdir(destDir, { recursive: true });
    const destStat = await promises.stat(destDir);
    if (!destStat.isDirectory()) return { error: "Not a directory" };
    const destReal = path.resolve(destDir);
    const { items, total } = await collectLocalCopyItems(sources, destDir);
    if (!items.length) return { error: "No files" };
    emitTransferProgress({
      transferId,
      percent: 0,
      transferred: 0,
      total: total || 1,
      currentName: (_a = items[0]) == null ? void 0 : _a.name
    });
    let transferred = 0;
    let lastEmitAt = 0;
    const emit = (force = false, currentName) => {
      const now = Date.now();
      if (!force && now - lastEmitAt < 80) return;
      lastEmitAt = now;
      emitTransferProgress({
        transferId,
        percent: total > 0 ? Math.min(99, Math.round(transferred / total * 100)) : 0,
        transferred: Math.min(transferred, total),
        total: total || 1,
        currentName
      });
    };
    for (const item of items) {
      await promises.mkdir(path.dirname(item.dest), { recursive: true });
      if (item.size === 0) {
        await promises$1.pipeline(node_fs.createReadStream(item.src), node_fs.createWriteStream(item.dest));
        emit(true, item.name);
      } else {
        await new Promise((resolve, reject) => {
          const read = node_fs.createReadStream(item.src);
          const write = node_fs.createWriteStream(item.dest);
          read.on("data", (chunk) => {
            const n = typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
            transferred += n;
            emit(false, item.name);
          });
          read.on("error", reject);
          write.on("error", reject);
          write.on("finish", () => {
            emit(true, item.name);
            resolve();
          });
          read.pipe(write);
        });
      }
    }
    emitTransferProgress({
      transferId,
      percent: 100,
      transferred: total || transferred,
      total: total || Math.max(transferred, 1)
    });
    const copied = sources.map((s) => path.join(destReal, path.basename(s))).filter(
      (dest) => items.some((i) => i.dest === dest || i.dest.startsWith(dest + path.sep))
    );
    return { ok: true, copied };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
async function readLocalDisk(mount = "/") {
  try {
    const s = await promises.statfs(mount);
    const bsize = Number(s.bsize) || 0;
    const total = Number(s.blocks) * bsize;
    const free = Number(s.bavail) * bsize;
    const used = Math.max(0, total - free);
    const diskUsedPct = total > 0 ? Math.min(100, Math.round(used / total * 100)) : 0;
    return {
      diskUsedPct,
      diskUsedBytes: used,
      diskTotalBytes: total,
      diskMount: mount
    };
  } catch {
    return {
      diskUsedPct: 0,
      diskUsedBytes: 0,
      diskTotalBytes: 0,
      diskMount: mount
    };
  }
}
async function collectLocalMetrics() {
  const cpus = os.cpus();
  const load1 = os.loadavg()[0] ?? 0;
  const cores = cpus.length || 1;
  const cpuPct = Math.min(100, Math.round(load1 / cores * 100));
  const memTotalBytes = os.totalmem();
  const memFreeBytes = os.freemem();
  const memUsedBytes = Math.max(0, memTotalBytes - memFreeBytes);
  const disk = await readLocalDisk("/");
  return {
    source: "local",
    cpuPct,
    load1,
    memUsedBytes,
    memFreeBytes,
    memTotalBytes,
    cores,
    ...disk,
    gpuPct: null,
    gpuMemPct: null,
    gpuName: null
  };
}
const REMOTE_METRICS_SCRIPT = [
  "set +e",
  "LOAD=$(awk '{print $1}' /proc/loadavg 2>/dev/null)",
  "CORES=$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1)",
  "MEM_TOTAL=$(awk '/^MemTotal:/ {print $2*1024}' /proc/meminfo 2>/dev/null)",
  "MEM_AVAIL=$(awk '/^MemAvailable:/ {print $2*1024}' /proc/meminfo 2>/dev/null)",
  `if [ -z "$MEM_AVAIL" ]; then MEM_AVAIL=$(awk '/^MemFree:/ {print $2*1024}' /proc/meminfo 2>/dev/null); fi`,
  `DISK=$(df -PB1 / 2>/dev/null | awk 'NR==2 {gsub(/%/,"",$5); print $2" "$3" "$5}')`,
  "GPU=$(nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,name --format=csv,noheader,nounits 2>/dev/null | head -n 1)",
  'printf "load=%s\\n" "${LOAD:-0}"',
  'printf "cores=%s\\n" "${CORES:-1}"',
  'printf "mem_total=%s\\n" "${MEM_TOTAL:-0}"',
  'printf "mem_avail=%s\\n" "${MEM_AVAIL:-0}"',
  'printf "disk=%s\\n" "${DISK:-}"',
  'printf "gpu=%s\\n" "${GPU:-}"'
].join("; ");
function parseRemoteMetrics(stdout, hostLabel) {
  const map = /* @__PURE__ */ new Map();
  for (const line of stdout.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i <= 0) continue;
    map.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  const load1 = Number(map.get("load") || 0) || 0;
  const cores = Math.max(1, Number(map.get("cores") || 1) || 1);
  const memTotalBytes = Math.max(0, Number(map.get("mem_total") || 0) || 0);
  const memFreeBytes = Math.max(0, Number(map.get("mem_avail") || 0) || 0);
  const memUsedBytes = Math.max(0, memTotalBytes - memFreeBytes);
  const cpuPct = Math.min(100, Math.round(load1 / cores * 100));
  let diskTotalBytes = 0;
  let diskUsedBytes = 0;
  let diskUsedPct = 0;
  const diskRaw = map.get("disk") || "";
  if (diskRaw) {
    const [t, u, p] = diskRaw.split(/\s+/);
    diskTotalBytes = Math.max(0, Number(t) || 0);
    diskUsedBytes = Math.max(0, Number(u) || 0);
    diskUsedPct = Math.min(100, Math.max(0, Number(p) || 0));
    if (!diskUsedPct && diskTotalBytes > 0) {
      diskUsedPct = Math.min(
        100,
        Math.round(diskUsedBytes / diskTotalBytes * 100)
      );
    }
  }
  let gpuPct = null;
  let gpuMemPct = null;
  let gpuName = null;
  const gpuRaw = map.get("gpu") || "";
  if (gpuRaw && !/error|not found|failed/i.test(gpuRaw)) {
    const parts = gpuRaw.split(",").map((s) => s.trim());
    if (parts.length >= 3) {
      const util = Number(parts[0]);
      const memUsed = Number(parts[1]);
      const memTotal = Number(parts[2]);
      if (Number.isFinite(util)) gpuPct = Math.min(100, Math.max(0, Math.round(util)));
      if (Number.isFinite(memUsed) && Number.isFinite(memTotal) && memTotal > 0) {
        gpuMemPct = Math.min(100, Math.round(memUsed / memTotal * 100));
      }
      if (parts[3]) gpuName = parts.slice(3).join(", ").trim() || null;
    }
  }
  return {
    source: "ssh",
    cpuPct,
    load1,
    memUsedBytes,
    memFreeBytes,
    memTotalBytes,
    cores,
    diskUsedPct,
    diskUsedBytes,
    diskTotalBytes,
    diskMount: "/",
    gpuPct,
    gpuMemPct,
    gpuName,
    hostLabel
  };
}
async function collectRemoteMetrics(backend) {
  const hostLabel = backend.session.name || `${backend.session.user}@${backend.session.host}`;
  try {
    const res = await backend.exec(REMOTE_METRICS_SCRIPT, {
      cwd: "~",
      timeoutMs: 8e3
    });
    if ((res.timedOut || res.exitCode !== 0) && !res.stdout.trim()) {
      return {
        source: "ssh",
        cpuPct: 0,
        load1: 0,
        memUsedBytes: 0,
        memFreeBytes: 0,
        memTotalBytes: 0,
        cores: 1,
        diskUsedPct: 0,
        diskUsedBytes: 0,
        diskTotalBytes: 0,
        diskMount: "/",
        gpuPct: null,
        gpuMemPct: null,
        gpuName: null,
        hostLabel,
        error: (res.timedOut ? "Metrics timed out" : res.stderr || `exit ${res.exitCode}`).trim().slice(0, 200)
      };
    }
    return parseRemoteMetrics(res.stdout || "", hostLabel);
  } catch (err) {
    return {
      source: "ssh",
      cpuPct: 0,
      load1: 0,
      memUsedBytes: 0,
      memFreeBytes: 0,
      memTotalBytes: 0,
      cores: 1,
      diskUsedPct: 0,
      diskUsedBytes: 0,
      diskTotalBytes: 0,
      diskMount: "/",
      gpuPct: null,
      gpuMemPct: null,
      gpuName: null,
      hostLabel,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
const EDITOR_MAX_BYTES = 16e6;
const IMAGE_MAX_BYTES = 12e6;
const IMAGE_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".avif": "image/avif",
  ".svg": "image/svg+xml"
};
function shellSingleQuote(value) {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}
function imageMimeFromPath(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return IMAGE_MIME_BY_EXT[ext] ?? null;
}
function looksBinary(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, 8e3));
  if (sample.includes(0)) return true;
  let weird = 0;
  for (const b of sample) {
    if (b === 9 || b === 10 || b === 13) continue;
    if (b < 32) weird += 1;
  }
  return weird > sample.length * 0.05;
}
function toImageResult(target, mime, buf) {
  return {
    path: target,
    kind: "image",
    mime,
    dataUrl: `data:${mime};base64,${buf.toString("base64")}`
  };
}
async function readLocalTextFile(filePath) {
  const target = path.resolve((filePath || "").trim());
  if (!target) return { error: "No path" };
  try {
    const st = await promises.stat(target);
    if (!st.isFile()) return { error: "Not a file" };
    const mime = imageMimeFromPath(target);
    const maxBytes = mime ? IMAGE_MAX_BYTES : EDITOR_MAX_BYTES;
    if (st.size > maxBytes) return { error: "too_large" };
    const buf = await promises.readFile(target);
    if (mime) return toImageResult(target, mime, buf);
    if (looksBinary(buf)) return { error: "binary" };
    return { path: target, kind: "text", content: buf.toString("utf8") };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
async function writeLocalTextFile(filePath, content) {
  const target = path.resolve((filePath || "").trim());
  if (!target) return { error: "No path" };
  try {
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > EDITOR_MAX_BYTES) return { error: "too_large" };
    await promises.writeFile(target, content, "utf8");
    return { ok: true, path: target };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
async function readRemoteTextFile(backend, filePath) {
  const target = (filePath || "").trim();
  if (!target) return { error: "No path" };
  const q = shellSingleQuote(target);
  const mime = imageMimeFromPath(target);
  const maxBytes = mime ? IMAGE_MAX_BYTES : EDITOR_MAX_BYTES;
  try {
    const probe = await backend.exec(
      `if [ -f ${q} ]; then wc -c < ${q}; else exit 41; fi`,
      { timeoutMs: 12e3 }
    );
    if (probe.exitCode === 41) return { error: "Not a file" };
    const size = Number((probe.stdout || "").trim());
    if (Number.isFinite(size) && size > maxBytes) {
      return { error: "too_large" };
    }
    const result = await backend.exec(`base64 < ${q}`, { timeoutMs: 3e4 });
    if (result.timedOut) return { error: "Read timed out" };
    if (result.exitCode != null && result.exitCode !== 0) {
      return {
        error: (result.stderr || "").trim() || "Read failed"
      };
    }
    const buf = Buffer.from((result.stdout || "").replace(/\s+/g, ""), "base64");
    if (mime) return toImageResult(target, mime, buf);
    if (looksBinary(buf)) return { error: "binary" };
    return { path: target, kind: "text", content: buf.toString("utf8") };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
async function writeRemoteTextFile(backend, filePath, content) {
  const target = (filePath || "").trim();
  if (!target) return { error: "No path" };
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > EDITOR_MAX_BYTES) return { error: "too_large" };
  const q = shellSingleQuote(target);
  const b64 = Buffer.from(content, "utf8").toString("base64");
  try {
    const result = await backend.exec(
      `(base64 -d 2>/dev/null || base64 -D) > ${q}`,
      { timeoutMs: 3e4, stdin: b64 }
    );
    if (result.timedOut) return { error: "Write timed out" };
    if (result.exitCode != null && result.exitCode !== 0) {
      return {
        error: (result.stderr || "").trim() || "Write failed"
      };
    }
    return { ok: true, path: target };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
async function listLocalDir(dirPath) {
  const home = os.homedir();
  const target = path.resolve((dirPath == null ? void 0 : dirPath.trim()) || home);
  try {
    const info = await promises.stat(target);
    if (!info.isDirectory()) {
      return { error: "Not a directory", path: target, entries: [] };
    }
    const names = await promises.readdir(target);
    const entries = [];
    for (const name of names) {
      if (name === "." || name === "..") continue;
      const full = path.join(target, name);
      try {
        const st = await promises.stat(full);
        entries.push({
          name,
          path: full,
          kind: st.isDirectory() ? "dir" : "file",
          size: st.isDirectory() ? void 0 : st.size
        });
      } catch {
      }
    }
    entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, void 0, { sensitivity: "base" });
    });
    return { path: target, home, entries };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
      path: target,
      home,
      entries: []
    };
  }
}
async function listRemoteDir(backend, dirPath) {
  var _a;
  const target = ((dirPath == null ? void 0 : dirPath.trim()) || "~").replace(/\n/g, "") || "~";
  const quoted = `'${target.replace(/'/g, `'"'"'`)}'`;
  const command = `cd -- ${quoted} 2>/dev/null || exit 41; printf 'CTPWD:%s\\n' "$(pwd -P 2>/dev/null || pwd)"; printf 'CTHOME:%s\\n' "$HOME"; ls -1AF 2>/dev/null || ls -1Ap 2>/dev/null || ls -1A`;
  try {
    const result = await backend.exec(command, {
      cwd: "~",
      timeoutMs: 12e3
    });
    const text = result.stdout || "";
    const errText = (result.stderr || "").trim();
    if (result.timedOut) {
      return { error: "Listing timed out", path: target, entries: [] };
    }
    if (result.exitCode === 41 || /exit 41/.test(errText)) {
      return { error: `Cannot open ${target}`, path: target, entries: [] };
    }
    const listingBody = text.split(/\r?\n/).filter((l) => l && !l.startsWith("CTPWD:") && !l.startsWith("CTHOME:")).join("\n").trim();
    if (!listingBody && (result.exitCode == null || result.exitCode !== 0 || /Permission denied|Connection refused|Connection reset|Broken pipe|No such file/i.test(
      errText
    ))) {
      let error = errText || (process.platform === "win32" ? "SSH listing failed — save the host password in Drift (Windows cannot reuse the terminal login)" : "SSH listing failed — keep the session connected (password sessions need the live tab)");
      if (process.platform === "win32" && /Permission denied/i.test(error) && backend.target.kind === "ssh" && !("authPassword" in backend && backend.authPassword) && !((_a = backend.session.identityFile) == null ? void 0 : _a.trim())) {
        error += " — save the SSH password for this host in Drift (Edit → Password)";
      }
      return { error, path: target, entries: [] };
    }
    return parseRemoteLs(text, target);
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err),
      path: target,
      entries: []
    };
  }
}
function parseRemoteLs(text, fallbackPath) {
  const lines = text.split(/\r?\n/);
  let abs = fallbackPath;
  let home;
  const names = [];
  for (const line of lines) {
    if (line.startsWith("CTPWD:")) {
      abs = line.slice(6).trim() || abs;
      continue;
    }
    if (line.startsWith("CTHOME:")) {
      home = line.slice(7).trim() || void 0;
      continue;
    }
    if (!line || line === "." || line === "..") continue;
    if (line.startsWith("CTPWD:") || line.startsWith("CTHOME:")) continue;
    if (/^\S+@\S+[:#]/.test(line)) continue;
    names.push(line);
  }
  const entries = [];
  for (const raw of names) {
    const isDir = raw.endsWith("/");
    const name = (isDir ? raw.slice(0, -1) : raw).replace(/[*@=|]$/, "");
    if (!name || name === "." || name === "..") continue;
    const full = abs.endsWith("/") ? `${abs}${name}` : `${abs}/${name}`;
    entries.push({
      name,
      path: full,
      kind: isDir ? "dir" : "file"
    });
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name, void 0, { sensitivity: "base" });
  });
  return { path: abs, home, entries };
}
function registerIpc() {
  electron.ipcMain.handle("sessions:list", async () => sessionStore.list());
  electron.ipcMain.handle(
    "sessions:save",
    async (_e, input) => sessionStore.upsert(input)
  );
  electron.ipcMain.handle("sessions:delete", async (_e, id) => {
    const ok = await sessionStore.remove(id);
    if (ok && typeof id === "string") await clearSshPassword(id);
    return ok;
  });
  electron.ipcMain.handle("sessions:import-ssh-config", async () => {
    const configPath = path.join(os.homedir(), ".ssh", "config");
    let content = "";
    try {
      content = await promises.readFile(configPath, "utf8");
    } catch {
      return {
        sessions: sessionStore.list(),
        created: 0,
        updated: 0,
        found: 0,
        missingConfig: true
      };
    }
    const parsed = parseSshConfig(content);
    let created = 0;
    let updated = 0;
    for (const item of parsed) {
      const name = item.sshConfigHost;
      const existing = sessionStore.list().find((s) => s.sshConfigHost === name);
      await sessionStore.upsert({
        id: existing == null ? void 0 : existing.id,
        name,
        host: item.host,
        user: item.user || os.userInfo().username,
        port: item.port,
        identityFile: item.identityFile,
        proxyJump: item.proxyJump,
        sshConfigHost: item.sshConfigHost,
        // Keep Drift-only fields — refresh syncs config, not board grouping.
        folder: existing == null ? void 0 : existing.folder,
        startDir: existing == null ? void 0 : existing.startDir,
        authorizedKeyIdentity: existing == null ? void 0 : existing.authorizedKeyIdentity
      });
      if (existing) updated += 1;
      else created += 1;
    }
    return {
      sessions: sessionStore.list(),
      created,
      updated,
      found: parsed.length,
      missingConfig: false
    };
  });
  electron.ipcMain.handle("term:create-local-tab", async () => {
    const tabId = newId();
    const title = "Local";
    tabs.set(tabId, {
      id: tabId,
      title,
      backend: null,
      ready: false,
      buffer: [],
      scrollback: ""
    });
    return { tabId, title };
  });
  electron.ipcMain.handle(
    "term:start-local",
    async (_e, payload) => {
      const tab = tabs.get(payload.tabId);
      if (!tab) return { error: "Tab not found" };
      if (tab.backend) return { ok: true };
      try {
        const cols = Math.max(2, Math.floor(payload.cols));
        const rows = Math.max(1, Math.floor(payload.rows));
        const backend = createLocalPty(localPtyOpts({ cols, rows }));
        tab.backend = backend;
        tab.lastCols = cols;
        tab.lastRows = rows;
        attachBackend(tab.id, backend);
        return { ok: true };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err)
        };
      }
    }
  );
  electron.ipcMain.handle(
    "term:open-local",
    async (_e, size) => {
      try {
        const cols = Math.max(2, Math.floor((size == null ? void 0 : size.cols) ?? 120));
        const rows = Math.max(1, Math.floor((size == null ? void 0 : size.rows) ?? 30));
        const backend = createLocalPty(localPtyOpts({ cols, rows }));
        const tabId = newId();
        const title = "Local";
        tabs.set(tabId, {
          id: tabId,
          title,
          backend,
          ready: false,
          buffer: [],
          scrollback: "",
          lastCols: cols,
          lastRows: rows
        });
        attachBackend(tabId, backend);
        return { tabId, title };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err)
        };
      }
    }
  );
  electron.ipcMain.handle(
    "term:open-ssh",
    async (_e, sessionId, size) => {
      const session2 = sessionStore.get(sessionId);
      if (!session2) return { error: "Session not found" };
      try {
        const cols = Math.max(2, Math.floor((size == null ? void 0 : size.cols) ?? 120));
        const rows = Math.max(1, Math.floor((size == null ? void 0 : size.rows) ?? 30));
        const password = await loadSshPassword(session2.id);
        const backend = createSshPty(session2, {
          cols,
          rows,
          password: password || void 0
        });
        const tabId = newId();
        const title = session2.name;
        tabs.set(tabId, {
          id: tabId,
          title,
          backend,
          ready: false,
          buffer: [],
          scrollback: "",
          lastCols: cols,
          lastRows: rows
        });
        attachBackend(tabId, backend);
        return {
          tabId,
          title,
          kind: "ssh",
          label: `${session2.user}@${session2.host}`
        };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err)
        };
      }
    }
  );
  electron.ipcMain.handle("term:close", async (_e, tabId) => {
    var _a, _b, _c;
    const tab = tabs.get(tabId);
    if (!tab) return;
    (_a = tab.unsub) == null ? void 0 : _a.call(tab);
    (_b = tab.unsubExit) == null ? void 0 : _b.call(tab);
    await ((_c = tab.backend) == null ? void 0 : _c.dispose());
    tabs.delete(tabId);
    unregisterClaudeByTab(tabId);
  });
  electron.ipcMain.handle("claude:detect", async () => ensureClaudeHost().detectClaudeCli());
  electron.ipcMain.handle(
    "claude:open",
    async (_e, payload) => {
      const host = ensureClaudeHost();
      await host.startServer();
      const cardId = typeof payload.cardId === "string" && payload.cardId.trim() ? payload.cardId.trim() : newId();
      const cols = Math.max(2, Math.floor(payload.cols ?? 120));
      const rows = Math.max(1, Math.floor(payload.rows ?? 30));
      const opened = await host.openSession({
        cardId,
        cwd: payload.cwd,
        sessionId: payload.sessionId,
        cols,
        rows
      });
      if (!opened.ok) return { error: opened.error };
      const title = typeof payload.title === "string" && payload.title.trim() || path.basename(payload.cwd) || "Claude";
      tabs.set(opened.tabId, {
        id: opened.tabId,
        title,
        backend: opened.backend,
        ready: false,
        buffer: [],
        scrollback: "",
        lastCols: cols,
        lastRows: rows,
        lastCwd: path.resolve(payload.cwd)
      });
      attachBackend(opened.tabId, opened.backend);
      const record = {
        cardId,
        tabId: opened.tabId,
        title,
        cwd: path.resolve(payload.cwd),
        sessionId: opened.sessionId,
        status: "idle"
      };
      claudeSessions.set(cardId, record);
      claudeTabToCard.set(opened.tabId, cardId);
      return {
        tabId: opened.tabId,
        cardId,
        sessionId: opened.sessionId,
        title,
        cwd: record.cwd
      };
    }
  );
  electron.ipcMain.handle(
    "claude:update-session",
    async (_e, payload) => {
      const rec = claudeSessions.get(payload.cardId);
      if (!rec) return { ok: false };
      if (typeof payload.title === "string" && payload.title.trim()) {
        rec.title = payload.title.trim();
      }
      if (payload.status) rec.status = payload.status;
      return { ok: true };
    }
  );
  electron.ipcMain.handle("claude:list-sessions", async () => {
    return {
      sessions: [...claudeSessions.values()].map((s) => ({
        cardId: s.cardId,
        tabId: s.tabId,
        title: s.title,
        cwd: s.cwd,
        sessionId: s.sessionId,
        status: s.status
      }))
    };
  });
  electron.ipcMain.handle(
    "claude:list-projects",
    async (_e, payload) => {
      const extra = Array.isArray(payload == null ? void 0 : payload.extraCwds) ? payload.extraCwds.filter((p) => typeof p === "string") : [...claudeSessions.values()].map((s) => s.cwd);
      const folders = await listClaudeProjectFolders(extra);
      return { folders };
    }
  );
  electron.ipcMain.handle("claude:list-transcripts", async () => {
    const onBoard = new Set(
      [...claudeSessions.values()].map((s) => s.sessionId.toLowerCase())
    );
    const sessions = listClaudeTranscripts().map((s) => ({
      ...s,
      onBoard: onBoard.has(s.id.toLowerCase())
    }));
    return { sessions };
  });
  electron.ipcMain.handle(
    "claude:delete-transcript",
    async (_e, sessionId) => {
      if (typeof sessionId !== "string" || !sessionId.trim()) {
        return { error: "Session id is required" };
      }
      const id = sessionId.trim();
      const onBoard = [...claudeSessions.values()].some(
        (s) => s.sessionId.toLowerCase() === id.toLowerCase()
      );
      if (onBoard) {
        return {
          error: "This session is open on the board. Close the Claude card first."
        };
      }
      return deleteClaudeTranscript(id);
    }
  );
  electron.ipcMain.handle(
    "git:resolve-root",
    async (_e, cwd) => {
      if (typeof cwd !== "string" || !cwd.trim()) {
        return { root: null };
      }
      return { root: await resolveGitRoot(cwd.trim()) };
    }
  );
  electron.ipcMain.handle(
    "git:branches",
    async (_e, repo) => {
      if (typeof repo !== "string" || !repo.trim()) {
        return { branches: [], current: null };
      }
      return listLocalBranches(repo.trim());
    }
  );
  electron.ipcMain.handle(
    "git:worktree-preview",
    async (_e, payload) => {
      const repo = typeof (payload == null ? void 0 : payload.repo) === "string" ? payload.repo.trim() : "";
      const branch = typeof (payload == null ? void 0 : payload.branch) === "string" ? payload.branch : "";
      if (!repo) return { error: "Repository path is required" };
      const root = await resolveGitRoot(repo) || repo;
      return previewWorktreePath(root, branch);
    }
  );
  electron.ipcMain.handle(
    "git:worktree-add",
    async (_e, payload) => {
      const repo = typeof (payload == null ? void 0 : payload.repo) === "string" ? payload.repo.trim() : "";
      const branch = typeof (payload == null ? void 0 : payload.branch) === "string" ? payload.branch : "";
      const baseRef = typeof (payload == null ? void 0 : payload.baseRef) === "string" ? payload.baseRef : void 0;
      if (!repo) return { error: "Repository path is required" };
      return addWorktree(repo, branch, baseRef);
    }
  );
  electron.ipcMain.handle(
    "git:worktree-remove",
    async (_e, worktreePath) => {
      if (typeof worktreePath !== "string" || !worktreePath.trim()) {
        return { error: "Path is required" };
      }
      return removeWorktree(worktreePath.trim());
    }
  );
  electron.ipcMain.handle(
    "claude:send-to-session",
    async (_e, payload) => {
      const message = typeof payload.message === "string" ? payload.message : "";
      if (!message.trim()) return { error: "empty message" };
      const target = claudeSessions.get(payload.toCardId);
      if (!target) return { error: "Session not found" };
      if (payload.fromCardId && payload.fromCardId === target.cardId) {
        return { error: "Cannot send to the same session" };
      }
      const paste = `\x1B[200~${message}\x1B[201~\r`;
      const tab = tabs.get(target.tabId);
      if (!(tab == null ? void 0 : tab.backend)) return { error: "Target session PTY is not available" };
      tab.backend.write(paste);
      return { ok: true };
    }
  );
  electron.ipcMain.handle("term:is-busy", async (_e, tabId) => {
    const tab = tabs.get(tabId);
    if (!(tab == null ? void 0 : tab.backend)) return false;
    const backend = tab.backend;
    if (!("pid" in backend) || typeof backend.pid !== "number") return false;
    return localShellHasChildren(backend.pid);
  });
  electron.ipcMain.handle("term:ready", async (_e, tabId) => {
    const tab = tabs.get(tabId);
    if (!tab) return;
    tab.ready = true;
    const pending = tab.buffer.splice(0);
    for (const data of pending) {
      consumeOsc7(tab, data);
      mainWindow == null ? void 0 : mainWindow.webContents.send("term:data", { tabId, data });
    }
    void pollTabCwd(tabId);
  });
  electron.ipcMain.handle(
    "term:write",
    async (_e, payload) => {
      const tab = tabs.get(payload.tabId);
      if (!(tab == null ? void 0 : tab.backend)) return;
      tab.backend.write(payload.data);
      if (payload.data.includes("\n") || payload.data.includes("\r")) {
        setTimeout(() => void pollTabCwd(payload.tabId), 120);
        setTimeout(() => void pollTabCwd(payload.tabId), 400);
      }
    }
  );
  electron.ipcMain.handle("term:get-cwd", async (_e, tabId) => {
    const tab = tabs.get(tabId);
    if (!tab) return { cwd: null };
    if (!tab.backend) return { cwd: tab.lastCwd ?? null };
    if (tab.backend.target.kind === "local") {
      try {
        const cwd = await tab.backend.getCwd();
        if (cwd) {
          emitTabCwd(tabId, cwd);
          return { cwd };
        }
      } catch {
      }
    }
    if (tab.lastCwd) return { cwd: tab.lastCwd };
    try {
      const cwd = await tab.backend.getCwd();
      if (cwd) emitTabCwd(tabId, cwd);
      return { cwd };
    } catch {
      return { cwd: null };
    }
  });
  electron.ipcMain.handle(
    "term:resize",
    async (_e, payload) => {
      const tab = tabs.get(payload.tabId);
      if (!(tab == null ? void 0 : tab.backend)) return;
      const cols = Math.max(2, Math.floor(payload.cols));
      const rows = Math.max(1, Math.floor(payload.rows));
      if (tab.lastCols === cols && tab.lastRows === rows) return;
      tab.lastCols = cols;
      tab.lastRows = rows;
      tab.backend.resize(cols, rows);
    }
  );
  electron.ipcMain.handle("settings:api-key-status", async () => {
    const key = await loadApiKey();
    return { hasKey: Boolean(key.trim()) };
  });
  electron.ipcMain.handle("settings:set-api-key", async (_e, key) => {
    await saveApiKey(key.trim());
    return { ok: true };
  });
  electron.ipcMain.handle("settings:clear-api-key", async () => {
    await clearApiKey();
    return { ok: true };
  });
  electron.ipcMain.handle("settings:get", async () => appSettings);
  electron.ipcMain.handle("board:get", async () => {
    try {
      const raw = await promises.readFile(boardPath(), "utf8");
      return JSON.parse(raw);
    } catch {
      return { cards: [], camera: { x: 0, y: 0, zoom: 1 } };
    }
  });
  electron.ipcMain.handle("board:save", async (_e, state) => {
    await promises.mkdir(dataDir(), { recursive: true });
    await promises.writeFile(boardPath(), JSON.stringify(state, null, 2), "utf8");
    return { ok: true };
  });
  electron.ipcMain.handle("flows:list", async () => flowsStore.list());
  electron.ipcMain.handle("flows:get", async (_e, id) => flowsStore.get(id));
  electron.ipcMain.handle(
    "flows:upsert",
    async (_e, input) => flowsStore.upsert(input)
  );
  electron.ipcMain.handle("flows:delete", async (_e, id) => {
    const ok = await flowsStore.remove(id);
    return { ok };
  });
  electron.ipcMain.handle(
    "flows:run",
    async (_e, input) => flowRunner.start(input)
  );
  electron.ipcMain.handle(
    "flows:approve",
    async (_e, input) => flowRunner.approve(input.runId, input.stepId)
  );
  electron.ipcMain.handle(
    "flows:abort",
    async (_e, runId) => flowRunner.abort(runId)
  );
  electron.ipcMain.handle(
    "flows:stdin",
    async (_e, input) => flowRunner.writeStdin(input.runId, input.data ?? "")
  );
  electron.ipcMain.handle(
    "settings:set-model",
    async (_e, modelId) => {
      await saveSettings({
        ...appSettings,
        modelId: modelId.trim() || "composer-2.5"
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle("settings:set-chat-mode", async (_e, chatMode) => {
    const mode = normalizeChatMode(chatMode);
    await saveSettings({ ...appSettings, chatMode: mode });
    applyChatModeToPolicy(mode);
    return appSettings;
  });
  electron.ipcMain.handle("settings:set-locale", async (_e, locale) => {
    await saveSettings({
      ...appSettings,
      locale: normalizeLocale(locale)
    });
    return appSettings;
  });
  electron.ipcMain.handle(
    "settings:set-local-shell",
    async (_e, shell2) => {
      await saveSettings({
        ...appSettings,
        localShell: normalizeLocalShell(shell2)
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-christmas-theme",
    async (_e, enabled) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        christmasTheme: on,
        autumnTheme: on ? false : appSettings.autumnTheme,
        sakuraTheme: on ? false : appSettings.sakuraTheme,
        rainTheme: on ? false : appSettings.rainTheme,
        firefliesTheme: on ? false : appSettings.firefliesTheme
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-christmas-snow",
    async (_e, patch) => {
      await saveSettings({
        ...appSettings,
        christmasSnowAmount: (patch == null ? void 0 : patch.amount) === void 0 ? appSettings.christmasSnowAmount : clampUnit(patch.amount, appSettings.christmasSnowAmount),
        christmasSnowSpeed: (patch == null ? void 0 : patch.speed) === void 0 ? appSettings.christmasSnowSpeed : clampUnit(patch.speed, appSettings.christmasSnowSpeed),
        christmasSnowSmooth: (patch == null ? void 0 : patch.smooth) === void 0 ? appSettings.christmasSnowSmooth : patch.smooth === true
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-autumn-theme",
    async (_e, enabled) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        autumnTheme: on,
        christmasTheme: on ? false : appSettings.christmasTheme,
        sakuraTheme: on ? false : appSettings.sakuraTheme,
        rainTheme: on ? false : appSettings.rainTheme,
        firefliesTheme: on ? false : appSettings.firefliesTheme
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-autumn-leaves",
    async (_e, patch) => {
      await saveSettings({
        ...appSettings,
        autumnLeafAmount: (patch == null ? void 0 : patch.amount) === void 0 ? appSettings.autumnLeafAmount : clampUnit(patch.amount, appSettings.autumnLeafAmount),
        autumnLeafSpeed: (patch == null ? void 0 : patch.speed) === void 0 ? appSettings.autumnLeafSpeed : clampUnit(patch.speed, appSettings.autumnLeafSpeed)
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-sakura-theme",
    async (_e, enabled) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        sakuraTheme: on,
        christmasTheme: on ? false : appSettings.christmasTheme,
        autumnTheme: on ? false : appSettings.autumnTheme,
        rainTheme: on ? false : appSettings.rainTheme,
        firefliesTheme: on ? false : appSettings.firefliesTheme
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-sakura-petals",
    async (_e, patch) => {
      await saveSettings({
        ...appSettings,
        sakuraPetalAmount: (patch == null ? void 0 : patch.amount) === void 0 ? appSettings.sakuraPetalAmount : clampUnit(patch.amount, appSettings.sakuraPetalAmount),
        sakuraPetalSpeed: (patch == null ? void 0 : patch.speed) === void 0 ? appSettings.sakuraPetalSpeed : clampUnit(patch.speed, appSettings.sakuraPetalSpeed)
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-rain-theme",
    async (_e, enabled) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        rainTheme: on,
        christmasTheme: on ? false : appSettings.christmasTheme,
        autumnTheme: on ? false : appSettings.autumnTheme,
        sakuraTheme: on ? false : appSettings.sakuraTheme,
        firefliesTheme: on ? false : appSettings.firefliesTheme
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-rain",
    async (_e, patch) => {
      await saveSettings({
        ...appSettings,
        rainAmount: (patch == null ? void 0 : patch.amount) === void 0 ? appSettings.rainAmount : clampUnit(patch.amount, appSettings.rainAmount),
        rainSpeed: (patch == null ? void 0 : patch.speed) === void 0 ? appSettings.rainSpeed : clampUnit(patch.speed, appSettings.rainSpeed)
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-fireflies-theme",
    async (_e, enabled) => {
      const on = enabled === true;
      await saveSettings({
        ...appSettings,
        firefliesTheme: on,
        christmasTheme: on ? false : appSettings.christmasTheme,
        autumnTheme: on ? false : appSettings.autumnTheme,
        sakuraTheme: on ? false : appSettings.sakuraTheme,
        rainTheme: on ? false : appSettings.rainTheme
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle(
    "settings:set-fireflies",
    async (_e, patch) => {
      await saveSettings({
        ...appSettings,
        firefliesAmount: (patch == null ? void 0 : patch.amount) === void 0 ? appSettings.firefliesAmount : clampUnit(patch.amount, appSettings.firefliesAmount),
        firefliesSpeed: (patch == null ? void 0 : patch.speed) === void 0 ? appSettings.firefliesSpeed : clampUnit(patch.speed, appSettings.firefliesSpeed)
      });
      return appSettings;
    }
  );
  electron.ipcMain.handle("settings:list-local-shells", async () => {
    if (process.platform === "win32") {
      return {
        platform: "win32",
        current: appSettings.localShell,
        shells: detectWindowsShells()
      };
    }
    return {
      platform: process.platform,
      current: appSettings.localShell,
      shells: []
    };
  });
  electron.ipcMain.handle("settings:list-models", async () => {
    const apiKey = await loadApiKey();
    return listModels(apiKey);
  });
  electron.ipcMain.handle("usage:get-session", async () => sessionUsage);
  electron.ipcMain.handle("usage:reset-session", async () => {
    sessionUsage = emptySessionUsage();
    return sessionUsage;
  });
  electron.ipcMain.handle("usage:get-account", async () => {
    const apiKey = await loadApiKey();
    const usage = await fetchCursorAccountUsage(apiKey);
    return usage ? { ok: true, usage } : { ok: false };
  });
  electron.ipcMain.handle("shell:open-external", async (_e, url) => {
    if (!/^https?:\/\//i.test(url)) return { ok: false };
    await electron.shell.openExternal(url);
    return { ok: true };
  });
  electron.ipcMain.handle("shell:open-path", async (_e, targetPath) => {
    if (typeof targetPath !== "string" || !targetPath.trim()) {
      return { ok: false, error: "empty" };
    }
    const err = await electron.shell.openPath(targetPath.trim());
    if (err) return { ok: false, error: err };
    return { ok: true };
  });
  electron.ipcMain.handle(
    "shell:open-in-cursor",
    async (_e, targetPath) => openPathInCursorApp(targetPath)
  );
  electron.ipcMain.handle("fs:home", async () => os.homedir());
  electron.ipcMain.handle(
    "fs:pick-directory",
    async (_e, opts) => {
      const dialogOpts = {
        title: typeof (opts == null ? void 0 : opts.title) === "string" && opts.title.trim() ? opts.title.trim() : "Choose folder",
        defaultPath: typeof (opts == null ? void 0 : opts.defaultPath) === "string" && opts.defaultPath.trim() ? opts.defaultPath.trim() : os.homedir(),
        properties: ["openDirectory", "createDirectory"]
      };
      const result = mainWindow ? await electron.dialog.showOpenDialog(mainWindow, dialogOpts) : await electron.dialog.showOpenDialog(dialogOpts);
      if (result.canceled || !result.filePaths[0]) return null;
      return result.filePaths[0];
    }
  );
  electron.ipcMain.handle("ssh:list-identities", async () => listSshIdentities());
  electron.ipcMain.handle("ssh:default-identity", async () => defaultSshIdentity());
  electron.ipcMain.handle(
    "ssh:pick-identity",
    async () => pickSshIdentity(mainWindow)
  );
  electron.ipcMain.handle("ssh:read-public-key", async (_e, identityPath) => {
    if (typeof identityPath !== "string") {
      return { ok: false, reason: "empty" };
    }
    return readSshPublicKey(identityPath);
  });
  electron.ipcMain.handle("ssh:copy-public-key", async (_e, identityPath) => {
    if (typeof identityPath !== "string") {
      return { ok: false, reason: "empty" };
    }
    const pub = await readSshPublicKey(identityPath);
    if (!pub.ok) return pub;
    try {
      electron.clipboard.writeText(pub.content);
      return { ok: true, path: pub.path };
    } catch {
      return { ok: false, reason: "clipboard_failed" };
    }
  });
  electron.ipcMain.handle("clipboard:write-text", async (_e, text) => {
    if (typeof text !== "string" || !text) {
      return { ok: false };
    }
    try {
      electron.clipboard.writeText(text);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });
  electron.ipcMain.handle(
    "ssh:generate-identity",
    async (_e, nameHint) => generateSshIdentity(typeof nameHint === "string" ? nameHint : void 0)
  );
  electron.ipcMain.handle(
    "ssh:password-status",
    async (_e, sessionId) => {
      if (typeof sessionId !== "string" || !sessionId.trim()) {
        return { hasPassword: false };
      }
      return { hasPassword: await hasSshPassword(sessionId) };
    }
  );
  electron.ipcMain.handle(
    "ssh:set-password",
    async (_e, input) => {
      const sessionId = typeof (input == null ? void 0 : input.sessionId) === "string" ? input.sessionId.trim() : "";
      if (!sessionId) return { ok: false, reason: "missing_session" };
      const password = typeof (input == null ? void 0 : input.password) === "string" ? input.password : "";
      await saveSshPassword(sessionId, password);
      return { ok: true };
    }
  );
  electron.ipcMain.handle("ssh:clear-password", async (_e, sessionId) => {
    if (typeof sessionId === "string") await clearSshPassword(sessionId);
    return { ok: true };
  });
  electron.ipcMain.handle(
    "ssh:install-public-key",
    async (_e, input) => {
      var _a;
      const identityPath = typeof (input == null ? void 0 : input.identityPath) === "string" ? input.identityPath.trim() : "";
      if (!identityPath) {
        return { ok: false, reason: "empty" };
      }
      let password = typeof (input == null ? void 0 : input.password) === "string" ? input.password.trim() : "";
      const sessionId = typeof (input == null ? void 0 : input.sessionId) === "string" ? input.sessionId.trim() : "";
      let session2 = sessionId ? sessionStore.get(sessionId) : void 0;
      if (!session2 && ((_a = input == null ? void 0 : input.session) == null ? void 0 : _a.host) && input.session.user) {
        session2 = {
          id: sessionId || "draft",
          name: input.session.name || input.session.host,
          host: input.session.host,
          user: input.session.user,
          port: input.session.port,
          proxyJump: input.session.proxyJump,
          identityFile: void 0,
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
      }
      if (!session2) {
        return { ok: false, reason: "missing_session" };
      }
      if (!password && sessionId) {
        password = await loadSshPassword(sessionId);
      }
      if (!password) {
        return { ok: false, reason: "empty_password" };
      }
      return installSshPublicKey({ session: session2, identityPath, password });
    }
  );
  electron.ipcMain.handle("metrics:local", async () => collectLocalMetrics());
  electron.ipcMain.handle("metrics:tab", async (_e, tabId) => {
    const id = typeof tabId === "string" ? tabId.trim() : "";
    if (!id) return collectLocalMetrics();
    const tab = tabs.get(id);
    if (!(tab == null ? void 0 : tab.backend)) return collectLocalMetrics();
    if (tab.backend.target.kind === "ssh" && "session" in tab.backend) {
      return collectRemoteMetrics(tab.backend);
    }
    return collectLocalMetrics();
  });
  electron.ipcMain.handle("fs:list", async (_e, dirPath) => {
    return listLocalDir(dirPath);
  });
  electron.ipcMain.handle(
    "fs:list-tab",
    async (_e, input) => {
      const tab = tabs.get(input.tabId);
      if (!(tab == null ? void 0 : tab.backend)) {
        return { error: "No tab", path: "", entries: [] };
      }
      if (tab.backend.target.kind === "local") {
        return listLocalDir(input.dirPath);
      }
      return listRemoteDir(tab.backend, input.dirPath);
    }
  );
  electron.ipcMain.handle("fs:read-file", async (_e, filePath) => {
    return readLocalTextFile(filePath);
  });
  electron.ipcMain.handle(
    "fs:write-file",
    async (_e, input) => {
      return writeLocalTextFile(input == null ? void 0 : input.path, (input == null ? void 0 : input.content) ?? "");
    }
  );
  electron.ipcMain.handle(
    "fs:read-tab-file",
    async (_e, input) => {
      const tab = tabs.get(input.tabId);
      if (!(tab == null ? void 0 : tab.backend)) return { error: "No tab" };
      if (tab.backend.target.kind === "local") {
        return readLocalTextFile(input.path);
      }
      return readRemoteTextFile(tab.backend, input.path);
    }
  );
  electron.ipcMain.handle(
    "fs:write-tab-file",
    async (_e, input) => {
      const tab = tabs.get(input.tabId);
      if (!(tab == null ? void 0 : tab.backend)) return { error: "No tab" };
      if (tab.backend.target.kind === "local") {
        return writeLocalTextFile(input.path, input.content ?? "");
      }
      return writeRemoteTextFile(tab.backend, input.path, input.content ?? "");
    }
  );
  electron.ipcMain.handle(
    "fs:copy-into",
    async (_e, input) => {
      const destDir = (input.destDir || "").trim();
      const sources = (input.sources || []).map((s) => s.trim()).filter(Boolean);
      const transferId = (input.transferId || "").trim() || newId();
      if (!destDir) return { error: "No destination" };
      if (!sources.length) return { error: "No files" };
      return copyLocalWithProgress(sources, destDir, transferId);
    }
  );
  electron.ipcMain.handle(
    "fs:upload-tab",
    async (_e, input) => {
      const tab = tabs.get(input.tabId);
      const backend = tab == null ? void 0 : tab.backend;
      if (!backend || backend.target.kind !== "ssh" || !("session" in backend)) {
        return { error: "No SSH tab" };
      }
      const destDir = (input.destDir || "").trim() || "~";
      const sources = (input.sources || []).map((s) => s.trim()).filter(Boolean);
      const transferId = (input.transferId || "").trim() || newId();
      if (!sources.length) return { error: "No files" };
      {
        const ssh = backend;
        return uploadFilesViaScp(ssh.session, sources, destDir, {
          password: ssh.authPassword,
          onProgress: (p) => emitTransferProgress({
            transferId,
            percent: p.percent,
            transferred: p.transferred,
            total: p.total,
            currentName: p.currentName
          })
        });
      }
    }
  );
  electron.ipcMain.handle(
    "fs:download-tab",
    async (_e, input) => {
      const tab = tabs.get(input.tabId);
      const backend = tab == null ? void 0 : tab.backend;
      if (!backend || backend.target.kind !== "ssh" || !("session" in backend)) {
        return { error: "No SSH tab" };
      }
      const destDir = (input.destDir || "").trim();
      const sources = (input.sources || []).map((s) => s.trim()).filter(Boolean);
      const transferId = (input.transferId || "").trim() || newId();
      if (!destDir) return { error: "No destination" };
      if (!sources.length) return { error: "No files" };
      try {
        await promises.mkdir(destDir, { recursive: true });
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err)
        };
      }
      {
        const ssh = backend;
        return downloadFilesViaScp(ssh.session, sources, destDir, {
          password: ssh.authPassword,
          onProgress: (p) => emitTransferProgress({
            transferId,
            percent: p.percent,
            transferred: p.transferred,
            total: p.total,
            currentName: p.currentName
          })
        });
      }
    }
  );
  electron.ipcMain.handle(
    "fs:rename",
    async (_e, input) => {
      const fromPath = (input.fromPath || "").trim();
      const toPath = (input.toPath || "").trim();
      if (!fromPath || !toPath) return { error: "Missing path" };
      if (fromPath.includes("\0") || toPath.includes("\0")) {
        return { error: "Invalid path" };
      }
      try {
        await promises.rename(fromPath, toPath);
        return { ok: true };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err)
        };
      }
    }
  );
  electron.ipcMain.handle(
    "fs:delete",
    async (_e, input) => {
      const targetPath = (input.targetPath || "").trim();
      if (!targetPath) return { error: "Missing path" };
      if (targetPath.includes("\0")) return { error: "Invalid path" };
      try {
        await promises.rm(targetPath, { recursive: true, force: false });
        return { ok: true };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err)
        };
      }
    }
  );
  electron.ipcMain.handle(
    "fs:rename-tab",
    async (_e, input) => {
      const tab = tabs.get(input.tabId);
      if (!(tab == null ? void 0 : tab.backend)) return { error: "No tab" };
      const fromPath = (input.fromPath || "").trim();
      const toPath = (input.toPath || "").trim();
      if (!fromPath || !toPath) return { error: "Missing path" };
      if (fromPath.includes("\0") || toPath.includes("\0")) {
        return { error: "Invalid path" };
      }
      if (tab.backend.target.kind === "local") {
        try {
          await promises.rename(fromPath, toPath);
          return { ok: true };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : String(err)
          };
        }
      }
      const q = (p) => `'${p.replace(/'/g, `'"'"'`)}'`;
      const result = await tab.backend.exec(
        `mv -- ${q(fromPath)} ${q(toPath)}`,
        { cwd: "~", timeoutMs: 3e4 }
      );
      if (result.timedOut) return { error: "Rename timed out" };
      if (result.exitCode !== 0) {
        return {
          error: (result.stderr || result.stdout || "Rename failed").trim().slice(0, 400)
        };
      }
      return { ok: true };
    }
  );
  electron.ipcMain.handle(
    "fs:delete-tab",
    async (_e, input) => {
      const tab = tabs.get(input.tabId);
      if (!(tab == null ? void 0 : tab.backend)) return { error: "No tab" };
      const targetPath = (input.targetPath || "").trim();
      if (!targetPath) return { error: "Missing path" };
      if (targetPath.includes("\0")) return { error: "Invalid path" };
      if (targetPath === "/" || targetPath === "~" || targetPath === ".") {
        return { error: "Refusing to delete that path" };
      }
      if (tab.backend.target.kind === "local") {
        try {
          await promises.rm(targetPath, { recursive: true, force: false });
          return { ok: true };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : String(err)
          };
        }
      }
      const q = (p) => `'${p.replace(/'/g, `'"'"'`)}'`;
      const result = await tab.backend.exec(`rm -rf -- ${q(targetPath)}`, {
        cwd: "~",
        timeoutMs: 6e4
      });
      if (result.timedOut) return { error: "Delete timed out" };
      if (result.exitCode !== 0) {
        return {
          error: (result.stderr || result.stdout || "Delete failed").trim().slice(0, 400)
        };
      }
      return { ok: true };
    }
  );
  electron.ipcMain.handle(
    "agent:send",
    async (_e, input) => {
      const tab = tabs.get(input.tabId);
      if (!(tab == null ? void 0 : tab.backend)) return { error: "No active terminal tab" };
      const backend = tab.backend;
      const apiKey = await loadApiKey();
      const runId = newId();
      const abort = new AbortController();
      activeAgentRuns.set(runId, abort);
      let countedUsage = false;
      let sawTerminalStatus = false;
      const images = Array.isArray(input.images) ? input.images.filter(
        (img) => img && typeof img.data === "string" && img.data.trim() && typeof img.mimeType === "string" && img.mimeType.trim()
      ).slice(0, 5).map((img) => ({
        data: img.data.trim(),
        mimeType: img.mimeType.trim()
      })) : [];
      void (async () => {
        var _a, _b;
        try {
          if (backend.target.kind === "local") {
            await pollTabCwd(input.tabId);
          } else if (tab.lastCwd && backend.target.kind === "ssh" && "setCwd" in backend) {
            backend.setCwd(tab.lastCwd);
          }
          const target = backend.target;
          const terminalTail = terminalTailForAgent(tab);
          const notes = target.kind === "ssh" ? `Active session is SSH (${target.hostLabel}). Remote working directory: ${target.cwd}. Shell proposes run on that remote host.` : `Active session is local. Working directory: ${target.cwd}.`;
          for await (const event of sendAgent({
            message: input.message,
            target,
            apiKey,
            modelId: appSettings.modelId,
            chatMode: appSettings.chatMode,
            locale: appSettings.locale,
            signal: abort.signal,
            images: images.length ? images : void 0,
            agentId: ((_a = input.agentId) == null ? void 0 : _a.trim()) || void 0,
            agentStoreCwd: ((_b = input.agentStoreCwd) == null ? void 0 : _b.trim()) || void 0,
            context: {
              notes,
              ...terminalTail ? { terminalTail } : {}
            }
          })) {
            if (abort.signal.aborted) break;
            if (event.type === "status" && (event.status === "done" || event.status === "error" || event.status === "cancelled")) {
              sawTerminalStatus = true;
            }
            if (event.type === "usage" && !countedUsage) {
              countedUsage = true;
              const totals = addUsage(event.usage, event.cost);
              mainWindow == null ? void 0 : mainWindow.webContents.send("usage:updated", {
                last: event,
                session: totals
              });
            }
            mainWindow == null ? void 0 : mainWindow.webContents.send("agent:event", {
              runId,
              tabId: input.tabId,
              event
            });
            if (event.type === "propose") {
              if (appSettings.chatMode !== "agent") {
                continue;
              }
              if (abort.signal.aborted) break;
              const decision = await requestApproval(
                runId,
                input.tabId,
                event.action
              );
              if (abort.signal.aborted) break;
              policy.remember(event.action, decision);
              if (decision.type === "deny") {
                mainWindow == null ? void 0 : mainWindow.webContents.send("agent:event", {
                  runId,
                  tabId: input.tabId,
                  event: {
                    type: "text",
                    text: `
Denied.${decision.feedback ? ` Feedback: ${decision.feedback}` : ""}
`
                  }
                });
                continue;
              }
              if (!event.action.command) continue;
              if (policy.mode === "read-only" && event.action.effect !== "read") {
                continue;
              }
              if (abort.signal.aborted) break;
              backend.write(`
# agent: ${event.action.command}
`);
              const result = await backend.exec(event.action.command);
              if (abort.signal.aborted) break;
              const out = [
                result.stdout,
                result.stderr,
                result.timedOut ? "[timed out]" : `[exit ${result.exitCode}]`
              ].filter(Boolean).join("");
              mainWindow == null ? void 0 : mainWindow.webContents.send("agent:event", {
                runId,
                tabId: input.tabId,
                event: { type: "text", text: `
${out}
` }
              });
            }
          }
          if (abort.signal.aborted && !sawTerminalStatus) {
            mainWindow == null ? void 0 : mainWindow.webContents.send("agent:event", {
              runId,
              tabId: input.tabId,
              event: {
                type: "status",
                status: "cancelled",
                detail: "Stopped"
              }
            });
          }
        } catch (err) {
          const cancelled = abort.signal.aborted || err instanceof Error && err.name === "AbortError";
          mainWindow == null ? void 0 : mainWindow.webContents.send("agent:event", {
            runId,
            tabId: input.tabId,
            event: cancelled ? {
              type: "status",
              status: "cancelled",
              detail: "Stopped"
            } : {
              type: "status",
              status: "error",
              detail: err instanceof Error ? err.message : String(err)
            }
          });
        } finally {
          activeAgentRuns.delete(runId);
        }
      })();
      return { runId };
    }
  );
  electron.ipcMain.handle(
    "agent:stop",
    async (_e, input) => {
      const result = stopAgentRuns(input == null ? void 0 : input.runId);
      return { ok: true, ...result };
    }
  );
  electron.ipcMain.handle(
    "agent:resolve-approval",
    async (_e, input) => {
      const pending = pendingApprovals.get(input.runId);
      if (!pending) return;
      pendingApprovals.delete(input.runId);
      pending.resolve(input.decision);
    }
  );
  electron.ipcMain.handle("meeting:list", async () => listMeetings());
  electron.ipcMain.handle(
    "meeting:create",
    async (_e, title) => createMeeting(title)
  );
  electron.ipcMain.handle("meeting:get", async (_e, id) => getMeeting(id));
  electron.ipcMain.handle(
    "meeting:save",
    async (_e, input) => {
      const { id, ...patch } = input;
      return saveMeeting(id, patch);
    }
  );
  electron.ipcMain.handle(
    "meeting:save-audio",
    async (_e, input) => {
      const bytes = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data);
      return saveMeetingAudio(input.id, bytes);
    }
  );
  electron.ipcMain.handle(
    "meeting:delete",
    async (_e, id) => deleteMeeting(id)
  );
  electron.ipcMain.handle(
    "meeting:export",
    async (_e, id) => exportMeeting(id, mainWindow)
  );
  electron.ipcMain.handle("meeting:summarize", async (_e, id) => {
    const meeting = await getMeeting(id);
    if (!meeting) return { error: "not_found" };
    const apiKey = await loadApiKey();
    if (!apiKey.trim()) {
      return { error: "no_api_key" };
    }
    const transcript = meeting.transcript.trim();
    const notes = meeting.notes.trim();
    if (!transcript && !notes) {
      return { error: "no_content" };
    }
    const locale = appSettings.locale;
    const prompt = locale === "ko" ? [
      "아래 회의 받아쓰기와 메모를 한국어로 요약하세요.",
      "마크다운만 출력하세요. 셸 명령은 실행하지 마세요.",
      "",
      "## 받아쓰기",
      transcript || "(없음)",
      "",
      "## 메모",
      notes || "(없음)",
      "",
      "포함할 내용:",
      "- 한 줄 개요",
      "- 핵심 결정",
      "- 액션 아이템 (담당/기한 있으면 포함)",
      "- 미결 질문"
    ].join("\n") : [
      "Summarize the meeting transcript and notes below.",
      "Reply with markdown only. Do not run shell commands.",
      "",
      "## Transcript",
      transcript || "(none)",
      "",
      "## Notes",
      notes || "(none)",
      "",
      "Include:",
      "- One-line overview",
      "- Key decisions",
      "- Action items (owner/due if present)",
      "- Open questions"
    ].join("\n");
    const runId = newId();
    const abort = new AbortController();
    activeAgentRuns.set(runId, abort);
    const parts = [];
    let countedUsage = false;
    let errorDetail = null;
    try {
      for await (const event of sendAgent({
        message: prompt,
        target: { kind: "local", cwd: os.homedir() },
        apiKey,
        modelId: appSettings.modelId,
        chatMode: "ask",
        locale: appSettings.locale,
        signal: abort.signal,
        context: {
          notes: "Meeting summarization only. Do not propose or run shell commands."
        }
      })) {
        if (abort.signal.aborted) break;
        if (event.type === "text") parts.push(event.text);
        if (event.type === "usage" && !countedUsage) {
          countedUsage = true;
          const totals = addUsage(event.usage, event.cost);
          mainWindow == null ? void 0 : mainWindow.webContents.send("usage:updated", {
            last: event,
            session: totals
          });
        }
        if (event.type === "status" && event.status === "error") {
          errorDetail = event.detail || "failed";
        }
        if (event.type === "status" && event.status === "cancelled") {
          return { error: "cancelled", runId };
        }
      }
    } catch (err) {
      activeAgentRuns.delete(runId);
      return {
        error: err instanceof Error ? err.message : String(err),
        runId
      };
    } finally {
      activeAgentRuns.delete(runId);
    }
    if (errorDetail) {
      const keyMissing = /api key is not set|api key/i.test(errorDetail) && /not set|settings/i.test(errorDetail);
      return {
        error: keyMissing ? "no_api_key" : errorDetail,
        runId
      };
    }
    const summary = parts.join("").trim();
    if (!summary) return { error: "empty", runId };
    const saved = await saveMeeting(id, { summary, status: "done" });
    return { ok: true, summary, meeting: saved, runId };
  });
}
function requestApproval(runId, tabId, action) {
  if (!policy.needsApproval(action)) {
    return Promise.resolve({ type: "allow-once" });
  }
  return new Promise((resolve) => {
    pendingApprovals.set(runId, { resolve, action, tabId });
    mainWindow == null ? void 0 : mainWindow.webContents.send("agent:approval", { runId, tabId, action });
  });
}
electron.app.setName("Drift");
if (process.platform === "win32") {
  electron.app.setAppUserModelId("app.drift.desktop");
}
function configureWinOpenSsh() {
  if (process.platform !== "win32") return;
  const dir = electron.app.isPackaged ? path.join(process.resourcesPath, "win-openssh") : path.join(__dirname, "../resources/win-openssh");
  setWinOpenSshDir(dir);
}
electron.app.whenReady().then(async () => {
  var _a;
  const icon = loadAppIcon();
  const iconPath = node_fs.existsSync(brandAsset("icon.png")) ? brandAsset("icon.png") : void 0;
  electron.app.setAboutPanelOptions({
    applicationName: "Drift",
    applicationVersion: electron.app.getVersion(),
    copyright: "Drift",
    ...iconPath ? { iconPath } : {}
  });
  if (process.platform === "darwin" && icon) {
    (_a = electron.app.dock) == null ? void 0 : _a.setIcon(icon);
  }
  configureWinOpenSsh();
  sessionStore = new SessionStore(dataDir());
  await sessionStore.load();
  appSettings = await loadSettings();
  applyChatModeToPolicy(appSettings.chatMode);
  flowsStore = createFlowsStore(dataDir);
  flowRunner = createFlowRunner({
    getFlow: (id) => flowsStore.get(id),
    findBackend: (pred) => {
      for (const tab of tabs.values()) {
        if (tab.backend && pred(tab.backend)) return tab.backend;
      }
      return null;
    },
    getSession: (id) => sessionStore.get(id),
    loadSshPassword,
    localPtyOpts,
    emit: (event) => {
      mainWindow == null ? void 0 : mainWindow.webContents.send("flows:event", event);
    }
  });
  registerIpc();
  try {
    await ensureClaudeHost().startServer();
  } catch (err) {
    console.warn("[claude-host] hook server failed to start", err);
  }
  buildApplicationMenu();
  createWindow();
  initAutoUpdater(() => mainWindow);
  electron.app.on("activate", () => {
    if (electron.BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
electron.app.on("window-all-closed", () => {
  var _a, _b;
  for (const tab of tabs.values()) {
    (_a = tab.unsub) == null ? void 0 : _a.call(tab);
    void ((_b = tab.backend) == null ? void 0 : _b.dispose());
  }
  tabs.clear();
  claudeSessions.clear();
  claudeTabToCard.clear();
  claudeHost == null ? void 0 : claudeHost.stop();
  claudeHost = null;
  if (process.platform !== "darwin") electron.app.quit();
});
process.on("uncaughtException", (err) => {
  electron.dialog.showErrorBox("Drift error", err.message);
});
