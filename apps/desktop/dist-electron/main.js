"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __defNormalProp = (obj, key, value2) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value: value2 }) : obj[key] = value2;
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
var __publicField = (obj, key, value2) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value2);
const electron = require("electron");
const path = require("node:path");
const node_child_process = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const promises = require("node:stream/promises");
const os = require("node:os");
const crypto = require("node:crypto");
const nodePty = require("node-pty");
const electronUpdater = require("electron-updater");
const node_stream = require("node:stream");
const node_http = require("node:http");
const require$$0 = require("fs");
const require$$1 = require("url");
const require$$2 = require("child_process");
const require$$3 = require("http");
const require$$4 = require("https");
const require$$1$1 = require("tty");
const require$$1$2 = require("util");
const require$$0$1 = require("os");
const require$$0$5 = require("events");
const require$$3$1 = require("net");
const require$$4$1 = require("tls");
const require$$1$3 = require("crypto");
const require$$0$4 = require("stream");
const require$$0$2 = require("zlib");
const require$$0$3 = require("buffer");
const node_events = require("node:events");
function _interopNamespaceDefault(e) {
  const n = Object.create(null, { [Symbol.toStringTag]: { value: "Module" } });
  if (e) {
    for (const k in e) {
      if (k !== "default") {
        const d = Object.getOwnPropertyDescriptor(e, k);
        Object.defineProperty(n, k, d.get ? d : {
          enumerable: true,
          get: () => e[k]
        });
      }
    }
  }
  n.default = e;
  return Object.freeze(n);
}
function _mergeNamespaces(n, m) {
  for (var i = 0; i < m.length; i++) {
    const e = m[i];
    if (typeof e !== "string" && !Array.isArray(e)) {
      for (const k in e) {
        if (k !== "default" && !(k in n)) {
          const d = Object.getOwnPropertyDescriptor(e, k);
          if (d) {
            Object.defineProperty(n, k, d.get ? d : {
              enumerable: true,
              get: () => e[k]
            });
          }
        }
      }
    }
  }
  return Object.freeze(Object.defineProperty(n, Symbol.toStringTag, { value: "Module" }));
}
const path__namespace = /* @__PURE__ */ _interopNamespaceDefault(path);
const fs__namespace = /* @__PURE__ */ _interopNamespaceDefault(fs);
const fsp__namespace = /* @__PURE__ */ _interopNamespaceDefault(fsp);
const os__namespace = /* @__PURE__ */ _interopNamespaceDefault(os);
const crypto__namespace = /* @__PURE__ */ _interopNamespaceDefault(crypto);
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
      const raw = await fsp.readFile(this.filePath, "utf8");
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
      const idx2 = this.sessions.findIndex((s) => s.id === input.id);
      if (idx2 >= 0) {
        const prev = this.sessions[idx2];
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
        this.sessions[idx2] = next;
        await this.persist();
        return next;
      }
    }
    const created = {
      id: input.id ?? crypto.randomUUID(),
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
    await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
    await fsp.writeFile(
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
    const value2 = rest.join(" ").trim();
    const k = key.toLowerCase();
    if (k === "host") {
      flush();
      const name = value2.split(/\s+/)[0];
      current = {
        sshConfigHost: name,
        host: name
      };
      continue;
    }
    if (!current) continue;
    if (k === "hostname") current.host = value2;
    if (k === "user") current.user = value2;
    if (k === "port") current.port = Number(value2) || void 0;
    if (k === "identityfile") current.identityFile = value2;
    if (k === "proxyjump") current.proxyJump = value2;
  }
  flush();
  return results;
}
function newId() {
  return crypto.randomUUID();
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
  for (const [key, value2] of Object.entries(process.env)) {
    if (typeof value2 !== "string") continue;
    if (STRIP_ENV_KEYS.has(key) || SANDBOX_ENV_RE.test(value2)) continue;
    if (STRIP_ENV_PREFIXES.some((p) => key.startsWith(p))) continue;
    env[key] = value2;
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
    if (p && fs.existsSync(p)) return p;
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
  fs.mkdirSync(zdot, { recursive: true });
  fs.writeFileSync(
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
  fs.writeFileSync(
    path.join(zdot, ".zprofile"),
    '[[ -f "$HOME/.zprofile" ]] && source "$HOME/.zprofile"\n',
    "utf8"
  );
  fs.writeFileSync(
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
  fs.mkdirSync(dir, { recursive: true });
  const profilePath = path.join(dir, "profile.ps1");
  fs.writeFileSync(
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
      return await fsp.readlink(`/proc/${pid}/cwd`);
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
  for (const [key, value2] of Object.entries(process.env)) {
    if (typeof value2 === "string") env[key] = value2;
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
    const parts2 = [
      ...extras,
      ...current.split(";").map((p) => p.trim()).filter(Boolean)
    ];
    env[pathKey] = [...new Set(parts2)].join(";");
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drift-askpass-"));
  const pwFile = path.join(dir, "pw");
  fs.writeFileSync(pwFile, password, { encoding: "utf8", mode: 384 });
  let script;
  if (process.platform === "win32") {
    script = path.join(dir, "askpass.cmd");
    fs.writeFileSync(
      script,
      `@echo off\r
type "${pwFile.replace(/"/g, "")}"\r
`,
      "utf8"
    );
  } else {
    script = path.join(dir, "askpass.sh");
    fs.writeFileSync(script, `#!/bin/sh
exec cat ${JSON.stringify(pwFile)}
`, {
      encoding: "utf8",
      mode: 448
    });
    try {
      fs.chmodSync(script, 448);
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
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
      }
    }
  };
}
function systemOpenSshDir() {
  if (process.platform !== "win32") return null;
  const sysRoot = process.env.SystemRoot || "C:\\Windows";
  const dir = path.join(sysRoot, "System32", "OpenSSH");
  return fs.existsSync(path.join(dir, "ssh.exe")) ? dir : null;
}
function whichOnPath(exe) {
  if (process.platform !== "win32") {
    const probe2 = node_child_process.spawnSync("which", [exe], { encoding: "utf8" });
    const line2 = (probe2.stdout || "").trim().split("\n")[0];
    return line2 && fs.existsSync(line2) ? line2 : null;
  }
  const probe = node_child_process.spawnSync("where.exe", [exe], {
    encoding: "utf8",
    env: cleanEnv(),
    windowsHide: true
  });
  const line = (probe.stdout || "").split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0 && fs.existsSync(s));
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
    if (fs.existsSync(candidate)) {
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
  fs.mkdirSync(dir, { recursive: true });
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
        execOpts == null ? void 0 : execOpts.onStdin,
        execOpts == null ? void 0 : execOpts.shell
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
    if (fs.existsSync(candidate)) return candidate;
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
  const parts2 = [sshBinary()];
  if (session.port) parts2.push("-p", String(session.port));
  if (session.identityFile) parts2.push("-i", expandHome(session.identityFile));
  if (session.proxyJump) parts2.push("-o", `ProxyJump=${session.proxyJump}`);
  pushHostKeyOptions(parts2);
  pushMuxOptions(parts2);
  if (opts == null ? void 0 : opts.passwordAuth) {
    pushPasswordAuthOptions(parts2, {
      allowPublicKey: Boolean((_a = session.identityFile) == null ? void 0 : _a.trim())
    });
  } else {
    parts2.push("-o", "BatchMode=yes");
  }
  return parts2.map((p) => /\s/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p).join(" ");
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
      st = await fsp.stat(p);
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
      entries = await fsp.readdir(p);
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
    const done = (value2) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value2);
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
    for (const src2 of cleaned) {
      let size = 0;
      try {
        size = await totalLocalBytes([src2]);
      } catch {
        size = 0;
      }
      const name = path.basename(src2);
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
        src2,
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
          void fsp.stat(localPath).then((st) => {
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
        finalSize = (await fsp.stat(localPath)).size;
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
function runSshExec(session, command, cwd, timeoutMs = 6e4, password, stdin, onChunk, abortSignal, onStdin, shell = "login") {
  var _a;
  const useLogin = shell !== "plain";
  const remote = useLogin ? wrapRemoteLoginCommand(cwd || "~", command) : `cd ${shellQuote(cwd || "~")} 2>/dev/null; ${command}`;
  const askpass = createNonMuxAskpass(password);
  const passwordAuth = Boolean(askpass);
  const base = buildSshArgs(
    { ...session },
    { tty: useLogin, batch: !passwordAuth }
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
  const re2 = /```spawn\s*([\s\S]*?)```/gi;
  let match;
  while ((match = re2.exec(text)) != null) {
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
      const value2 = row == null ? void 0 : row.value;
      if (typeof value2 === "string" && value2.trim()) return value2.trim();
      if (value2 != null && typeof value2 !== "string") {
        const asText = String(value2).trim();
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
      const value2 = out.trim();
      resolve(value2 || null);
    });
  });
}
async function readSqliteValue(dbPath, key) {
  if (!fs.existsSync(dbPath)) return null;
  const native = await readSqliteValueNative(dbPath, key);
  if (native != null) return native;
  return readSqliteValueViaCli(dbPath, key);
}
function looksLikeJwt(token) {
  const parts2 = token.split(".");
  return parts2.length === 3 && parts2.every((p) => p.length > 0);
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
    const key = crypto.pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
    const iv = Buffer.alloc(16, 32);
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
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
  if (!localStatePath || !fs.existsSync(localStatePath)) return null;
  try {
    const localState = JSON.parse(fs.readFileSync(localStatePath, "utf8"));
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
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce);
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
  const value2 = raw.trim();
  if (!value2) return null;
  if (!value2.startsWith(SAFE_STORAGE_PREFIX)) {
    return value2;
  }
  let blob;
  try {
    blob = Buffer.from(value2.slice(SAFE_STORAGE_PREFIX.length), "base64");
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
    const key = crypto.pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
    const iv = Buffer.alloc(16, 32);
    if (blob.subarray(0, 3).toString("utf8") !== "v10") return null;
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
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
function asNumber(value2) {
  if (typeof value2 === "number" && Number.isFinite(value2)) return value2;
  if (typeof value2 === "string" && value2.trim() && Number.isFinite(Number(value2))) {
    return Number(value2);
  }
  return null;
}
function msToIso(value2) {
  const n = asNumber(value2);
  if (n != null && n > 0) return new Date(n).toISOString();
  if (typeof value2 === "string" && value2.includes("T")) return value2;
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
async function fetchJson(url2, init) {
  try {
    const res = await fetch(url2, init);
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
  await fsp.mkdir(meetingsRoot(), { recursive: true });
}
async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, "utf8"));
  } catch {
    return null;
  }
}
async function writeText(file, content) {
  await fsp.writeFile(file, content, "utf8");
}
async function readText(file) {
  try {
    return await fsp.readFile(file, "utf8");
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
    const files = await fsp.readdir(dir);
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
  const ids = await fsp.readdir(meetingsRoot()).catch(() => []);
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
  await fsp.mkdir(dir, { recursive: true });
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
  await fsp.writeFile(path.join(dir, "audio.webm"), Buffer.from(data));
  return saveMeeting(id, { status: "done" });
}
async function deleteMeeting(id) {
  await fsp.rm(meetingDir(id), { recursive: true, force: true });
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
  await fsp.mkdir(dest, { recursive: true });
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
      await fsp.copyFile(path.join(dir, srcName), path.join(dest, destName));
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
    if (!fs.existsSync(file)) return {};
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}
function writeDismissed(version) {
  const file = dismissedPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version }), "utf8");
}
function toPlainReleaseNotes(raw) {
  const parts2 = [];
  if (typeof raw === "string") {
    parts2.push(raw);
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") parts2.push(item);
      else if (item && typeof item === "object" && "note" in item) {
        const note = item.note;
        if (typeof note === "string") parts2.push(note);
      }
    }
  }
  const joined = parts2.join("\n").trim();
  if (!joined) return null;
  const text = joined.replace(/<\s*br\s*\/?\s*>/gi, "\n").replace(/<\/\s*p\s*>/gi, "\n").replace(/<\/\s*div\s*>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").split("\n").filter((line) => !/^\s*Co-authored-by:/i.test(line)).join("\n").trim();
  return text || null;
}
function clearDismissed() {
  const file = dismissedPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({}), "utf8");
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
  const hash = crypto.createHash("sha512");
  const { createReadStream } = await import("node:fs");
  await promises.pipeline(createReadStream(filePath), hash);
  return hash.digest("base64");
}
async function downloadToFile(url2, dest, onProgress) {
  const res = await fetch(url2, { redirect: "follow" });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (${res.status})`);
  }
  const total = Number(res.headers.get("content-length") || 0);
  let transferred = 0;
  let lastTs = Date.now();
  let lastBytes = 0;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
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
  await promises.pipeline(nodeStream, fs.createWriteStream(partial));
  fs.renameSync(partial, dest);
}
async function downloadMacUpdate(getWindow) {
  if (!pendingInfo) {
    throw new Error("No pending update");
  }
  const version = pendingInfo.version;
  const { fileName, sha512 } = pickMacZip(pendingInfo);
  const url2 = releaseAssetUrl(version, fileName);
  const dest = path.join(
    electron.app.getPath("temp"),
    "drift-updates",
    `Drift-${version}-mac-arm64.zip`
  );
  if (fs.existsSync(dest)) {
    fs.rmSync(dest, { force: true });
  }
  await downloadToFile(url2, dest, (progress) => {
    send(getWindow(), "updater:progress", progress);
  });
  const actual = await sha512File(dest);
  if (actual !== sha512) {
    fs.rmSync(dest, { force: true });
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
  if (!downloadedZipPath || !fs.existsSync(downloadedZipPath)) {
    throw new Error("Update archive missing — download again");
  }
  const appPath = appBundlePath();
  if (!appPath.endsWith(".app") || !fs.existsSync(appPath)) {
    throw new Error(`Cannot locate Drift.app (${appPath})`);
  }
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), "drift-install-"));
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
  await fsp.writeFile(scriptPath, script, { mode: 493 });
  await fsp.chmod(scriptPath, 493);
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
  const idx2 = PREFERRED.indexOf(name);
  return idx2 === -1 ? PREFERRED.length + 1 : idx2;
}
async function looksLikePrivateKey(filePath, name) {
  if (PREFERRED.includes(name) || name.startsWith("id_")) {
    return true;
  }
  try {
    const head = (await fsp.readFile(filePath, { encoding: "utf8" })).slice(0, 120);
    return /BEGIN .*PRIVATE KEY|BEGIN OPENSSH PRIVATE KEY/i.test(head);
  } catch {
    return false;
  }
}
async function listSshIdentities() {
  const dir = sshDir();
  if (!fs.existsSync(dir)) return [];
  let names;
  try {
    names = await fsp.readdir(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (name.endsWith(".pub") || name.startsWith(".")) continue;
    if (SKIP_NAMES.has(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = await fsp.stat(full);
      if (!st.isFile()) continue;
      if (!await looksLikePrivateKey(full, name)) continue;
    } catch {
      continue;
    }
    out.push({
      path: toSshDisplayPath(full),
      label: `~/.ssh/${name}`,
      hasPublicKey: fs.existsSync(`${full}.pub`)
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
    defaultPath: fs.existsSync(dir) ? dir : os.homedir(),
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
  if (!fs.existsSync(pubPath)) return { ok: false, reason: "missing" };
  try {
    const content = (await fsp.readFile(pubPath, "utf8")).trim();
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
    if (fs.existsSync(system)) return system;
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
    fs.mkdirSync(dir, { recursive: true, mode: 448 });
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
  while (fs.existsSync(base) || fs.existsSync(`${base}.pub`)) {
    n += 1;
    base = path.join(dir, `drift_${stem}_ed25519_${n}`);
  }
  const bin = sshKeygenBinary();
  const result = node_child_process.spawnSync(
    bin,
    ["-t", "ed25519", "-N", "", "-f", base, "-C", `drift@${os.hostname()}`],
    { encoding: "utf8", windowsHide: true }
  );
  if (result.status !== 0 || !fs.existsSync(base) || !fs.existsSync(`${base}.pub`)) {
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
  return fs.existsSync(passwordPath(sessionId));
}
async function loadSshPassword(sessionId) {
  if (!sessionId.trim()) return "";
  try {
    const buf = await fsp.readFile(passwordPath(sessionId));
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
  const value2 = password.trim();
  if (!value2) {
    await clearSshPassword(id);
    return;
  }
  await fsp.mkdir(secretsDir(), { recursive: true });
  const file = passwordPath(id);
  if (electron.safeStorage.isEncryptionAvailable()) {
    await fsp.writeFile(file, electron.safeStorage.encryptString(value2));
  } else {
    await fsp.writeFile(file, value2, { encoding: "utf8", mode: 384 });
  }
}
async function clearSshPassword(sessionId) {
  if (!sessionId.trim()) return;
  try {
    await fsp.unlink(passwordPath(sessionId));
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
      const raw = await fsp.readFile(filePath(), "utf8");
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === "object" && Array.isArray(parsed.flows) ? parsed.flows : [];
      return list.map(normalizeFlow).filter((f) => Boolean(f));
    } catch {
      return [];
    }
  }
  async function saveAll(flows) {
    await fsp.mkdir(getDir(), { recursive: true });
    await fsp.writeFile(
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
  const scheduleRetry = (ms2) => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      trySend();
    }, ms2);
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
      const missing = localPaths.filter((p) => !fs.existsSync(p));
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
    const stream2 = makeChunkEmitter(base);
    const onChunk = wrapWithAutoInputs(
      run,
      parseAutoInputs(step),
      stream2.onChunk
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
      stream2.flush();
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
      stream2.flush();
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
    if (!fs.existsSync(root)) return false;
    return fs.readdirSync(root).some(
      (dir) => fs.existsSync(path.join(root, dir, `${sessionId}.jsonl`))
    );
  } catch {
    return false;
  }
}
function isExecutableFile(p, env) {
  try {
    if (!fs.existsSync(p)) return false;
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
      if (fs.existsSync(versionsRoot)) {
        const versions = fs.readdirSync(versionsRoot).sort(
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
    if (!fs.existsSync(root)) return null;
    try {
      const versions = fs.readdirSync(root).filter((name) => /^\d/.test(name)).sort((a, b) => b.localeCompare(a, void 0, { numeric: true }));
      for (const ver of versions) {
        const verDir = path.join(root, ver);
        let hashes = [];
        try {
          hashes = fs.readdirSync(verDir);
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
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  function mcpScriptPath() {
    const dest = path.join(deps.userDataDir(), "claude-mcp-sessions.cjs");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, MCP_SESSIONS_SOURCE, "utf8");
    return dest;
  }
  function statuslineScriptPath() {
    const dest = path.join(deps.userDataDir(), "claude-statusline-relay.cjs");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, STATUSLINE_RELAY_SOURCE, "utf8");
    return dest;
  }
  function writeMcpConfig(cardId) {
    const dir = ensureHooksDir();
    const script = mcpScriptPath();
    const file = path.join(dir, `${cardId}.mcp.json`);
    fs.writeFileSync(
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
    fs.writeFileSync(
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
    const sid = /^[0-9a-f-]{36}$/i.test(sessionId) ? sessionId : crypto.randomUUID();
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
        const url2 = new URL(req.url || "/", "http://127.0.0.1");
        const statusMatch = url2.pathname.match(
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
        const hookMatch = url2.pathname.match(/^\/hook\/([^/]+)$/);
        if (hookMatch && req.method === "POST") {
          void handleHookPost(decodeURIComponent(hookMatch[1]), req, res);
          return;
        }
        const mcpMatch = url2.pathname.match(/^\/mcp\/([^/]+)\/([^/]+)$/);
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
    if (!fs.existsSync(cwd)) {
      return { ok: false, error: `Working folder not found: ${input.cwd}` };
    }
    await startServer();
    const sessionId = input.sessionId && /^[0-9a-f-]{36}$/i.test(input.sessionId) ? input.sessionId : crypto.randomUUID();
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
    const raw = JSON.parse(fs.readFileSync(claudeJsonPath(), "utf8"));
    const projects = raw.projects || {};
    return Object.entries(projects).filter(([p]) => fs.existsSync(p)).map(([p, v]) => ({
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
  return root && fs.existsSync(root) ? path.resolve(root) : null;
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
      trusted: e.trusted,
      listedInClaude: true
    });
  }
  for (const raw of extraCwds) {
    if (!raw || typeof raw !== "string") continue;
    const p = path.resolve(raw);
    if (!fs.existsSync(p)) continue;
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
          worktreeOf: wt.worktreeOf,
          listedInClaude: false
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
function forgetClaudeProject(folderPath) {
  const target = path.resolve(folderPath.trim());
  if (!target) return { error: "Folder path is required" };
  const file = claudeJsonPath();
  if (!fs.existsSync(file)) {
    return { error: "Claude project list not found (~/.claude.json)" };
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { error: "Could not read ~/.claude.json" };
  }
  const projects = raw.projects;
  if (!projects || typeof projects !== "object") {
    return { error: "No projects in ~/.claude.json" };
  }
  const removed = [];
  for (const key of Object.keys(projects)) {
    try {
      if (normPath(key) === normPath(target)) {
        delete projects[key];
        removed.push(key);
      }
    } catch {
    }
  }
  if (!removed.length) {
    return {
      error: "This folder is not in Claude’s project list (it may only be on the board or a git worktree)."
    };
  }
  try {
    fs.writeFileSync(file, `${JSON.stringify(raw, null, 2)}
`, "utf8");
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err)
    };
  }
  return { ok: true, removed };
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
  if (fs.existsSync(dir)) {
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
  if (!fs.existsSync(wt)) {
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
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.statSync(file).size;
    const buf = Buffer.alloc(Math.min(bytes, size));
    fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.toString("utf8").split("\n").slice(0, -1);
  } finally {
    fs.closeSync(fd);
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
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      const name = String(ent.name);
      const p = path.join(dir, name);
      if (ent.isDirectory() && d > 0) walk(p, d - 1);
      else if (ent.isFile() && match(name)) {
        try {
          out.push({ p, at: fs.statSync(p).mtimeMs });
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
  if (!fs.existsSync(root)) return [];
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
  if (!fs.existsSync(root)) return null;
  try {
    for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const p = path.join(root, String(dir.name), `${sessionId}.jsonl`);
      if (fs.existsSync(p)) return p;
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
    fs.unlinkSync(file);
    return { ok: true, path: file };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : String(err)
    };
  }
}
function getDefaultExportFromCjs(x) {
  return x && x.__esModule && Object.prototype.hasOwnProperty.call(x, "default") ? x["default"] : x;
}
/**
 * Wrapper for built-in http.js to emulate the browser XMLHttpRequest object.
 *
 * This can be used with JS designed for browsers to improve reuse of code and
 * allow the use of existing libraries.
 *
 * Usage: include("XMLHttpRequest.js") and use XMLHttpRequest per W3C specs.
 *
 * @author Dan DeFelippi <dan@driverdan.com>
 * @contributor David Ellis <d.f.ellis@ieee.org>
 * @license MIT
 */
var XMLHttpRequest_1;
var hasRequiredXMLHttpRequest;
function requireXMLHttpRequest() {
  if (hasRequiredXMLHttpRequest) return XMLHttpRequest_1;
  hasRequiredXMLHttpRequest = 1;
  var fs2 = require$$0;
  var Url = require$$1;
  var spawn = require$$2.spawn;
  XMLHttpRequest_1 = XMLHttpRequest2;
  XMLHttpRequest2.XMLHttpRequest = XMLHttpRequest2;
  function XMLHttpRequest2(opts) {
    opts = opts || {};
    var self = this;
    var http = require$$3;
    var https = require$$4;
    var request;
    var response;
    var settings = {};
    var disableHeaderCheck = false;
    var defaultHeaders = {
      "User-Agent": "node-XMLHttpRequest",
      "Accept": "*/*"
    };
    var headers = Object.assign({}, defaultHeaders);
    var forbiddenRequestHeaders = [
      "accept-charset",
      "accept-encoding",
      "access-control-request-headers",
      "access-control-request-method",
      "connection",
      "content-length",
      "content-transfer-encoding",
      "cookie",
      "cookie2",
      "date",
      "expect",
      "host",
      "keep-alive",
      "origin",
      "referer",
      "te",
      "trailer",
      "transfer-encoding",
      "upgrade",
      "via"
    ];
    var forbiddenRequestMethods = [
      "TRACE",
      "TRACK",
      "CONNECT"
    ];
    var sendFlag = false;
    var errorFlag = false;
    var abortedFlag = false;
    var listeners = {};
    this.UNSENT = 0;
    this.OPENED = 1;
    this.HEADERS_RECEIVED = 2;
    this.LOADING = 3;
    this.DONE = 4;
    this.readyState = this.UNSENT;
    this.onreadystatechange = null;
    this.responseText = "";
    this.responseXML = "";
    this.response = Buffer.alloc(0);
    this.status = null;
    this.statusText = null;
    var isAllowedHttpHeader = function(header) {
      return disableHeaderCheck || header && forbiddenRequestHeaders.indexOf(header.toLowerCase()) === -1;
    };
    var isAllowedHttpMethod = function(method) {
      return method && forbiddenRequestMethods.indexOf(method) === -1;
    };
    this.open = function(method, url2, async, user, password) {
      this.abort();
      errorFlag = false;
      abortedFlag = false;
      if (!isAllowedHttpMethod(method)) {
        throw new Error("SecurityError: Request method not allowed");
      }
      settings = {
        "method": method,
        "url": url2.toString(),
        "async": typeof async !== "boolean" ? true : async,
        "user": user || null,
        "password": password || null
      };
      setState(this.OPENED);
    };
    this.setDisableHeaderCheck = function(state) {
      disableHeaderCheck = state;
    };
    this.setRequestHeader = function(header, value2) {
      if (this.readyState != this.OPENED) {
        throw new Error("INVALID_STATE_ERR: setRequestHeader can only be called when state is OPEN");
      }
      if (!isAllowedHttpHeader(header)) {
        console.warn('Refused to set unsafe header "' + header + '"');
        return false;
      }
      if (sendFlag) {
        throw new Error("INVALID_STATE_ERR: send flag is true");
      }
      headers[header] = value2;
      return true;
    };
    this.getResponseHeader = function(header) {
      if (typeof header === "string" && this.readyState > this.OPENED && response.headers[header.toLowerCase()] && !errorFlag) {
        return response.headers[header.toLowerCase()];
      }
      return null;
    };
    this.getAllResponseHeaders = function() {
      if (this.readyState < this.HEADERS_RECEIVED || errorFlag) {
        return "";
      }
      var result = "";
      for (var i in response.headers) {
        if (i !== "set-cookie" && i !== "set-cookie2") {
          result += i + ": " + response.headers[i] + "\r\n";
        }
      }
      return result.substr(0, result.length - 2);
    };
    this.getRequestHeader = function(name) {
      if (typeof name === "string" && headers[name]) {
        return headers[name];
      }
      return "";
    };
    this.send = function(data) {
      if (this.readyState != this.OPENED) {
        throw new Error("INVALID_STATE_ERR: connection must be opened before send() is called");
      }
      if (sendFlag) {
        throw new Error("INVALID_STATE_ERR: send has already been called");
      }
      var ssl = false, local = false;
      var url2 = Url.parse(settings.url);
      var host;
      switch (url2.protocol) {
        case "https:":
          ssl = true;
        // SSL & non-SSL both need host, no break here.
        case "http:":
          host = url2.hostname;
          break;
        case "file:":
          local = true;
          break;
        case void 0:
        case "":
          host = "localhost";
          break;
        default:
          throw new Error("Protocol not supported.");
      }
      if (local) {
        if (settings.method !== "GET") {
          throw new Error("XMLHttpRequest: Only GET method is supported");
        }
        if (settings.async) {
          fs2.readFile(unescape(url2.pathname), function(error, data2) {
            if (error) {
              self.handleError(error, error.errno || -1);
            } else {
              self.status = 200;
              self.responseText = data2.toString("utf8");
              self.response = data2;
              setState(self.DONE);
            }
          });
        } else {
          try {
            this.response = fs2.readFileSync(unescape(url2.pathname));
            this.responseText = this.response.toString("utf8");
            this.status = 200;
            setState(self.DONE);
          } catch (e) {
            this.handleError(e, e.errno || -1);
          }
        }
        return;
      }
      var port = url2.port || (ssl ? 443 : 80);
      var uri = url2.pathname + (url2.search ? url2.search : "");
      headers["Host"] = host;
      if (!(ssl && port === 443 || port === 80)) {
        headers["Host"] += ":" + url2.port;
      }
      if (settings.user) {
        if (typeof settings.password == "undefined") {
          settings.password = "";
        }
        var authBuf = new Buffer(settings.user + ":" + settings.password);
        headers["Authorization"] = "Basic " + authBuf.toString("base64");
      }
      if (settings.method === "GET" || settings.method === "HEAD") {
        data = null;
      } else if (data) {
        headers["Content-Length"] = Buffer.isBuffer(data) ? data.length : Buffer.byteLength(data);
        var headersKeys = Object.keys(headers);
        if (!headersKeys.some(function(h) {
          return h.toLowerCase() === "content-type";
        })) {
          headers["Content-Type"] = "text/plain;charset=UTF-8";
        }
      } else if (settings.method === "POST") {
        headers["Content-Length"] = 0;
      }
      var agent = opts.agent || false;
      var options = {
        host,
        port,
        path: uri,
        method: settings.method,
        headers,
        agent
      };
      if (ssl) {
        options.pfx = opts.pfx;
        options.key = opts.key;
        options.passphrase = opts.passphrase;
        options.cert = opts.cert;
        options.ca = opts.ca;
        options.ciphers = opts.ciphers;
        options.rejectUnauthorized = opts.rejectUnauthorized === false ? false : true;
      }
      errorFlag = false;
      if (settings.async) {
        var doRequest = ssl ? https.request : http.request;
        sendFlag = true;
        self.dispatchEvent("readystatechange");
        var responseHandler = function(resp2) {
          response = resp2;
          if (response.statusCode === 302 || response.statusCode === 303 || response.statusCode === 307) {
            settings.url = response.headers.location;
            var url3 = Url.parse(settings.url);
            host = url3.hostname;
            var newOptions = {
              hostname: url3.hostname,
              port: url3.port,
              path: url3.path,
              method: response.statusCode === 303 ? "GET" : settings.method,
              headers
            };
            if (ssl) {
              newOptions.pfx = opts.pfx;
              newOptions.key = opts.key;
              newOptions.passphrase = opts.passphrase;
              newOptions.cert = opts.cert;
              newOptions.ca = opts.ca;
              newOptions.ciphers = opts.ciphers;
              newOptions.rejectUnauthorized = opts.rejectUnauthorized === false ? false : true;
            }
            request = doRequest(newOptions, responseHandler).on("error", errorHandler);
            request.end();
            return;
          }
          setState(self.HEADERS_RECEIVED);
          self.status = response.statusCode;
          response.on("data", function(chunk) {
            if (chunk) {
              var data2 = Buffer.from(chunk);
              self.response = Buffer.concat([self.response, data2]);
            }
            if (sendFlag) {
              setState(self.LOADING);
            }
          });
          response.on("end", function() {
            if (sendFlag) {
              sendFlag = false;
              setState(self.DONE);
              self.responseText = self.response.toString("utf8");
            }
          });
          response.on("error", function(error) {
            self.handleError(error);
          });
        };
        var errorHandler = function(error) {
          if (request.reusedSocket && error.code === "ECONNRESET")
            return doRequest(options, responseHandler).on("error", errorHandler);
          self.handleError(error);
        };
        request = doRequest(options, responseHandler).on("error", errorHandler);
        if (opts.autoUnref) {
          request.on("socket", (socket) => {
            socket.unref();
          });
        }
        if (data) {
          request.write(data);
        }
        request.end();
        self.dispatchEvent("loadstart");
      } else {
        var contentFile = ".node-xmlhttprequest-content-" + process.pid;
        var syncFile = ".node-xmlhttprequest-sync-" + process.pid;
        fs2.writeFileSync(syncFile, "", "utf8");
        var execString = "var http = require('http'), https = require('https'), fs = require('fs');var doRequest = http" + (ssl ? "s" : "") + ".request;var options = " + JSON.stringify(options) + ";var responseText = '';var responseData = Buffer.alloc(0);var req = doRequest(options, function(response) {response.on('data', function(chunk) {  var data = Buffer.from(chunk);  responseText += data.toString('utf8');  responseData = Buffer.concat([responseData, data]);});response.on('end', function() {fs.writeFileSync('" + contentFile + "', JSON.stringify({err: null, data: {statusCode: response.statusCode, headers: response.headers, text: responseText, data: responseData.toString('base64')}}), 'utf8');fs.unlinkSync('" + syncFile + "');});response.on('error', function(error) {fs.writeFileSync('" + contentFile + "', 'NODE-XMLHTTPREQUEST-ERROR:' + JSON.stringify(error), 'utf8');fs.unlinkSync('" + syncFile + "');});}).on('error', function(error) {fs.writeFileSync('" + contentFile + "', 'NODE-XMLHTTPREQUEST-ERROR:' + JSON.stringify(error), 'utf8');fs.unlinkSync('" + syncFile + "');});" + (data ? "req.write('" + JSON.stringify(data).slice(1, -1).replace(/'/g, "\\'") + "');" : "") + "req.end();";
        var syncProc = spawn(process.argv[0], ["-e", execString]);
        while (fs2.existsSync(syncFile)) {
        }
        self.responseText = fs2.readFileSync(contentFile, "utf8");
        syncProc.stdin.end();
        fs2.unlinkSync(contentFile);
        if (self.responseText.match(/^NODE-XMLHTTPREQUEST-ERROR:/)) {
          var errorObj = JSON.parse(self.responseText.replace(/^NODE-XMLHTTPREQUEST-ERROR:/, ""));
          self.handleError(errorObj, 503);
        } else {
          self.status = self.responseText.replace(/^NODE-XMLHTTPREQUEST-STATUS:([0-9]*),.*/, "$1");
          var resp = JSON.parse(self.responseText.replace(/^NODE-XMLHTTPREQUEST-STATUS:[0-9]*,(.*)/, "$1"));
          response = {
            statusCode: self.status,
            headers: resp.data.headers
          };
          self.responseText = resp.data.text;
          self.response = Buffer.from(resp.data.data, "base64");
          setState(self.DONE);
        }
      }
    };
    this.handleError = function(error, status) {
      this.status = status || 0;
      this.statusText = error;
      this.responseText = error.stack;
      errorFlag = true;
      setState(this.DONE);
    };
    this.abort = function() {
      if (request) {
        request.abort();
        request = null;
      }
      headers = Object.assign({}, defaultHeaders);
      this.responseText = "";
      this.responseXML = "";
      this.response = Buffer.alloc(0);
      errorFlag = abortedFlag = true;
      if (this.readyState !== this.UNSENT && (this.readyState !== this.OPENED || sendFlag) && this.readyState !== this.DONE) {
        sendFlag = false;
        setState(this.DONE);
      }
      this.readyState = this.UNSENT;
    };
    this.addEventListener = function(event, callback) {
      if (!(event in listeners)) {
        listeners[event] = [];
      }
      listeners[event].push(callback);
    };
    this.removeEventListener = function(event, callback) {
      if (event in listeners) {
        listeners[event] = listeners[event].filter(function(ev) {
          return ev !== callback;
        });
      }
    };
    this.dispatchEvent = function(event) {
      if (typeof self["on" + event] === "function") {
        if (this.readyState === this.DONE && settings.async)
          setTimeout(function() {
            self["on" + event]();
          }, 0);
        else
          self["on" + event]();
      }
      if (event in listeners) {
        for (let i = 0, len = listeners[event].length; i < len; i++) {
          if (this.readyState === this.DONE)
            setTimeout(function() {
              listeners[event][i].call(self);
            }, 0);
          else
            listeners[event][i].call(self);
        }
      }
    };
    var setState = function(state) {
      if (self.readyState === state || self.readyState === self.UNSENT && abortedFlag)
        return;
      self.readyState = state;
      if (settings.async || self.readyState < self.OPENED || self.readyState === self.DONE) {
        self.dispatchEvent("readystatechange");
      }
      if (self.readyState === self.DONE) {
        let fire;
        if (abortedFlag)
          fire = "abort";
        else if (errorFlag)
          fire = "error";
        else
          fire = "load";
        self.dispatchEvent(fire);
        self.dispatchEvent("loadend");
      }
    };
  }
  return XMLHttpRequest_1;
}
var XMLHttpRequestExports = requireXMLHttpRequest();
const XMLHttpRequest$2 = /* @__PURE__ */ getDefaultExportFromCjs(XMLHttpRequestExports);
const XMLHttpRequestModule = /* @__PURE__ */ _mergeNamespaces({
  __proto__: null,
  default: XMLHttpRequest$2
}, [XMLHttpRequestExports]);
const PACKET_TYPES = /* @__PURE__ */ Object.create(null);
PACKET_TYPES["open"] = "0";
PACKET_TYPES["close"] = "1";
PACKET_TYPES["ping"] = "2";
PACKET_TYPES["pong"] = "3";
PACKET_TYPES["message"] = "4";
PACKET_TYPES["upgrade"] = "5";
PACKET_TYPES["noop"] = "6";
const PACKET_TYPES_REVERSE = /* @__PURE__ */ Object.create(null);
Object.keys(PACKET_TYPES).forEach((key) => {
  PACKET_TYPES_REVERSE[PACKET_TYPES[key]] = key;
});
const ERROR_PACKET = { type: "error", data: "parser error" };
const encodePacket = ({ type, data }, supportsBinary, callback) => {
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    return callback(supportsBinary ? data : "b" + toBuffer(data, true).toString("base64"));
  }
  return callback(PACKET_TYPES[type] + (data || ""));
};
const toBuffer = (data, forceBufferConversion) => {
  if (Buffer.isBuffer(data) || data instanceof Uint8Array && !forceBufferConversion) {
    return data;
  } else if (data instanceof ArrayBuffer) {
    return Buffer.from(data);
  } else {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
};
let TEXT_ENCODER;
function encodePacketToBinary(packet, callback) {
  if (packet.data instanceof ArrayBuffer || ArrayBuffer.isView(packet.data)) {
    return callback(toBuffer(packet.data, false));
  }
  encodePacket(packet, true, (encoded) => {
    if (!TEXT_ENCODER) {
      TEXT_ENCODER = new TextEncoder();
    }
    callback(TEXT_ENCODER.encode(encoded));
  });
}
const decodePacket = (encodedPacket, binaryType) => {
  if (typeof encodedPacket !== "string") {
    return {
      type: "message",
      data: mapBinary(encodedPacket, binaryType)
    };
  }
  const type = encodedPacket.charAt(0);
  if (type === "b") {
    const buffer = Buffer.from(encodedPacket.substring(1), "base64");
    return {
      type: "message",
      data: mapBinary(buffer, binaryType)
    };
  }
  if (!PACKET_TYPES_REVERSE[type]) {
    return ERROR_PACKET;
  }
  return encodedPacket.length > 1 ? {
    type: PACKET_TYPES_REVERSE[type],
    data: encodedPacket.substring(1)
  } : {
    type: PACKET_TYPES_REVERSE[type]
  };
};
const mapBinary = (data, binaryType) => {
  switch (binaryType) {
    case "arraybuffer":
      if (data instanceof ArrayBuffer) {
        return data;
      } else if (Buffer.isBuffer(data)) {
        return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      } else {
        return data.buffer;
      }
    case "nodebuffer":
    default:
      if (Buffer.isBuffer(data)) {
        return data;
      } else {
        return Buffer.from(data);
      }
  }
};
const SEPARATOR = String.fromCharCode(30);
const encodePayload = (packets, callback) => {
  const length = packets.length;
  const encodedPackets = new Array(length);
  let count = 0;
  packets.forEach((packet, i) => {
    encodePacket(packet, false, (encodedPacket) => {
      encodedPackets[i] = encodedPacket;
      if (++count === length) {
        callback(encodedPackets.join(SEPARATOR));
      }
    });
  });
};
const decodePayload = (encodedPayload, binaryType) => {
  const encodedPackets = encodedPayload.split(SEPARATOR);
  const packets = [];
  for (let i = 0; i < encodedPackets.length; i++) {
    const decodedPacket = decodePacket(encodedPackets[i], binaryType);
    packets.push(decodedPacket);
    if (decodedPacket.type === "error") {
      break;
    }
  }
  return packets;
};
function createPacketEncoderStream() {
  return new TransformStream({
    transform(packet, controller) {
      encodePacketToBinary(packet, (encodedPacket) => {
        const payloadLength = encodedPacket.length;
        let header;
        if (payloadLength < 126) {
          header = new Uint8Array(1);
          new DataView(header.buffer).setUint8(0, payloadLength);
        } else if (payloadLength < 65536) {
          header = new Uint8Array(3);
          const view = new DataView(header.buffer);
          view.setUint8(0, 126);
          view.setUint16(1, payloadLength);
        } else {
          header = new Uint8Array(9);
          const view = new DataView(header.buffer);
          view.setUint8(0, 127);
          view.setBigUint64(1, BigInt(payloadLength));
        }
        if (packet.data && typeof packet.data !== "string") {
          header[0] |= 128;
        }
        controller.enqueue(header);
        controller.enqueue(encodedPacket);
      });
    }
  });
}
let TEXT_DECODER;
function totalLength(chunks) {
  return chunks.reduce((acc, chunk) => acc + chunk.length, 0);
}
function concatChunks(chunks, size) {
  if (chunks[0].length === size) {
    return chunks.shift();
  }
  const buffer = new Uint8Array(size);
  let j = 0;
  for (let i = 0; i < size; i++) {
    buffer[i] = chunks[0][j++];
    if (j === chunks[0].length) {
      chunks.shift();
      j = 0;
    }
  }
  if (chunks.length && j < chunks[0].length) {
    chunks[0] = chunks[0].slice(j);
  }
  return buffer;
}
function createPacketDecoderStream(maxPayload, binaryType) {
  if (!TEXT_DECODER) {
    TEXT_DECODER = new TextDecoder();
  }
  const chunks = [];
  let state = 0;
  let expectedLength = -1;
  let isBinary2 = false;
  return new TransformStream({
    transform(chunk, controller) {
      chunks.push(chunk);
      while (true) {
        if (state === 0) {
          if (totalLength(chunks) < 1) {
            break;
          }
          const header = concatChunks(chunks, 1);
          isBinary2 = (header[0] & 128) === 128;
          expectedLength = header[0] & 127;
          if (expectedLength < 126) {
            state = 3;
          } else if (expectedLength === 126) {
            state = 1;
          } else {
            state = 2;
          }
        } else if (state === 1) {
          if (totalLength(chunks) < 2) {
            break;
          }
          const headerArray = concatChunks(chunks, 2);
          expectedLength = new DataView(headerArray.buffer, headerArray.byteOffset, headerArray.length).getUint16(0);
          state = 3;
        } else if (state === 2) {
          if (totalLength(chunks) < 8) {
            break;
          }
          const headerArray = concatChunks(chunks, 8);
          const view = new DataView(headerArray.buffer, headerArray.byteOffset, headerArray.length);
          const n = view.getUint32(0);
          if (n > Math.pow(2, 53 - 32) - 1) {
            controller.enqueue(ERROR_PACKET);
            break;
          }
          expectedLength = n * Math.pow(2, 32) + view.getUint32(4);
          state = 3;
        } else {
          if (totalLength(chunks) < expectedLength) {
            break;
          }
          const data = concatChunks(chunks, expectedLength);
          controller.enqueue(decodePacket(isBinary2 ? data : TEXT_DECODER.decode(data), binaryType));
          state = 0;
        }
        if (expectedLength === 0 || expectedLength > maxPayload) {
          controller.enqueue(ERROR_PACKET);
          break;
        }
      }
    }
  });
}
const protocol = 4;
function Emitter(obj) {
  if (obj) return mixin(obj);
}
function mixin(obj) {
  for (var key in Emitter.prototype) {
    obj[key] = Emitter.prototype[key];
  }
  return obj;
}
Emitter.prototype.on = Emitter.prototype.addEventListener = function(event, fn) {
  this._callbacks = this._callbacks || {};
  (this._callbacks["$" + event] = this._callbacks["$" + event] || []).push(fn);
  return this;
};
Emitter.prototype.once = function(event, fn) {
  function on2() {
    this.off(event, on2);
    fn.apply(this, arguments);
  }
  on2.fn = fn;
  this.on(event, on2);
  return this;
};
Emitter.prototype.off = Emitter.prototype.removeListener = Emitter.prototype.removeAllListeners = Emitter.prototype.removeEventListener = function(event, fn) {
  this._callbacks = this._callbacks || {};
  if (0 == arguments.length) {
    this._callbacks = {};
    return this;
  }
  var callbacks = this._callbacks["$" + event];
  if (!callbacks) return this;
  if (1 == arguments.length) {
    delete this._callbacks["$" + event];
    return this;
  }
  var cb;
  for (var i = 0; i < callbacks.length; i++) {
    cb = callbacks[i];
    if (cb === fn || cb.fn === fn) {
      callbacks.splice(i, 1);
      break;
    }
  }
  if (callbacks.length === 0) {
    delete this._callbacks["$" + event];
  }
  return this;
};
Emitter.prototype.emit = function(event) {
  this._callbacks = this._callbacks || {};
  var args = new Array(arguments.length - 1), callbacks = this._callbacks["$" + event];
  for (var i = 1; i < arguments.length; i++) {
    args[i - 1] = arguments[i];
  }
  if (callbacks) {
    callbacks = callbacks.slice(0);
    for (var i = 0, len = callbacks.length; i < len; ++i) {
      callbacks[i].apply(this, args);
    }
  }
  return this;
};
Emitter.prototype.emitReserved = Emitter.prototype.emit;
Emitter.prototype.listeners = function(event) {
  this._callbacks = this._callbacks || {};
  return this._callbacks["$" + event] || [];
};
Emitter.prototype.hasListeners = function(event) {
  return !!this.listeners(event).length;
};
const nextTick = process.nextTick;
const globalThisShim = global;
const defaultBinaryType = "nodebuffer";
function createCookieJar() {
  return new CookieJar();
}
function parse$1(setCookieString) {
  const parts2 = setCookieString.split("; ");
  const i = parts2[0].indexOf("=");
  if (i === -1) {
    return;
  }
  const name = parts2[0].substring(0, i).trim();
  if (!name.length) {
    return;
  }
  let value2 = parts2[0].substring(i + 1).trim();
  if (value2.charCodeAt(0) === 34) {
    value2 = value2.slice(1, -1);
  }
  const cookie = {
    name,
    value: value2
  };
  for (let j = 1; j < parts2.length; j++) {
    const subParts = parts2[j].split("=");
    if (subParts.length !== 2) {
      continue;
    }
    const key = subParts[0].trim().toLowerCase();
    const value3 = subParts[1].trim();
    switch (key) {
      case "expires": {
        const expires = new Date(value3);
        cookie.expires = isNaN(expires.getTime()) ? /* @__PURE__ */ new Date(0) : expires;
        break;
      }
      case "max-age": {
        const delta = parseInt(value3, 10);
        cookie.expires = isNaN(delta) || delta <= 0 ? /* @__PURE__ */ new Date(0) : new Date(Date.now() + delta * 1e3);
        break;
      }
    }
  }
  return cookie;
}
class CookieJar {
  constructor() {
    this._cookies = /* @__PURE__ */ new Map();
  }
  parseCookies(values) {
    if (!values) {
      return;
    }
    values.forEach((value2) => {
      const parsed = parse$1(value2);
      if (parsed) {
        this._cookies.set(parsed.name, parsed);
      }
    });
  }
  get cookies() {
    const now = Date.now();
    this._cookies.forEach((cookie, name) => {
      if (cookie.expires !== void 0 && cookie.expires.getTime() <= now) {
        this._cookies.delete(name);
      }
    });
    return this._cookies.entries();
  }
  addCookies(xhr) {
    const cookies = [];
    for (const [name, cookie] of this.cookies) {
      cookies.push(`${name}=${cookie.value}`);
    }
    if (cookies.length) {
      xhr.setDisableHeaderCheck(true);
      xhr.setRequestHeader("cookie", cookies.join("; "));
    }
  }
  appendCookies(headers) {
    for (const [name, cookie] of this.cookies) {
      headers.append("cookie", `${name}=${cookie.value}`);
    }
  }
}
function pick(obj, ...attr) {
  return attr.reduce((acc, k) => {
    if (obj.hasOwnProperty(k)) {
      acc[k] = obj[k];
    }
    return acc;
  }, {});
}
const NATIVE_SET_TIMEOUT = globalThisShim.setTimeout;
const NATIVE_CLEAR_TIMEOUT = globalThisShim.clearTimeout;
function installTimerFunctions(obj, opts) {
  if (opts.useNativeTimers) {
    obj.setTimeoutFn = NATIVE_SET_TIMEOUT.bind(globalThisShim);
    obj.clearTimeoutFn = NATIVE_CLEAR_TIMEOUT.bind(globalThisShim);
  } else {
    obj.setTimeoutFn = globalThisShim.setTimeout.bind(globalThisShim);
    obj.clearTimeoutFn = globalThisShim.clearTimeout.bind(globalThisShim);
  }
}
const BASE64_OVERHEAD = 1.33;
function byteLength(obj) {
  if (typeof obj === "string") {
    return utf8Length(obj);
  }
  return Math.ceil((obj.byteLength || obj.size) * BASE64_OVERHEAD);
}
function utf8Length(str2) {
  let c = 0, length = 0;
  for (let i = 0, l = str2.length; i < l; i++) {
    c = str2.charCodeAt(i);
    if (c < 128) {
      length += 1;
    } else if (c < 2048) {
      length += 2;
    } else if (c < 55296 || c >= 57344) {
      length += 3;
    } else {
      i++;
      length += 4;
    }
  }
  return length;
}
function randomString() {
  return Date.now().toString(36).substring(3) + Math.random().toString(36).substring(2, 5);
}
function encode(obj) {
  let str2 = "";
  for (let i in obj) {
    if (obj.hasOwnProperty(i)) {
      if (str2.length)
        str2 += "&";
      str2 += encodeURIComponent(i) + "=" + encodeURIComponent(obj[i]);
    }
  }
  return str2;
}
function decode(qs) {
  let qry = {};
  let pairs = qs.split("&");
  for (let i = 0, l = pairs.length; i < l; i++) {
    let pair = pairs[i].split("=");
    qry[decodeURIComponent(pair[0])] = decodeURIComponent(pair.slice(1).join("="));
  }
  return qry;
}
var src = { exports: {} };
var browser = { exports: {} };
var ms;
var hasRequiredMs;
function requireMs() {
  if (hasRequiredMs) return ms;
  hasRequiredMs = 1;
  var s = 1e3;
  var m = s * 60;
  var h = m * 60;
  var d = h * 24;
  var w = d * 7;
  var y = d * 365.25;
  ms = function(val, options) {
    options = options || {};
    var type = typeof val;
    if (type === "string" && val.length > 0) {
      return parse2(val);
    } else if (type === "number" && isFinite(val)) {
      return options.long ? fmtLong(val) : fmtShort(val);
    }
    throw new Error(
      "val is not a non-empty string or a valid number. val=" + JSON.stringify(val)
    );
  };
  function parse2(str2) {
    str2 = String(str2);
    if (str2.length > 100) {
      return;
    }
    var match = /^(-?(?:\d+)?\.?\d+) *(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)?$/i.exec(
      str2
    );
    if (!match) {
      return;
    }
    var n = parseFloat(match[1]);
    var type = (match[2] || "ms").toLowerCase();
    switch (type) {
      case "years":
      case "year":
      case "yrs":
      case "yr":
      case "y":
        return n * y;
      case "weeks":
      case "week":
      case "w":
        return n * w;
      case "days":
      case "day":
      case "d":
        return n * d;
      case "hours":
      case "hour":
      case "hrs":
      case "hr":
      case "h":
        return n * h;
      case "minutes":
      case "minute":
      case "mins":
      case "min":
      case "m":
        return n * m;
      case "seconds":
      case "second":
      case "secs":
      case "sec":
      case "s":
        return n * s;
      case "milliseconds":
      case "millisecond":
      case "msecs":
      case "msec":
      case "ms":
        return n;
      default:
        return void 0;
    }
  }
  function fmtShort(ms2) {
    var msAbs = Math.abs(ms2);
    if (msAbs >= d) {
      return Math.round(ms2 / d) + "d";
    }
    if (msAbs >= h) {
      return Math.round(ms2 / h) + "h";
    }
    if (msAbs >= m) {
      return Math.round(ms2 / m) + "m";
    }
    if (msAbs >= s) {
      return Math.round(ms2 / s) + "s";
    }
    return ms2 + "ms";
  }
  function fmtLong(ms2) {
    var msAbs = Math.abs(ms2);
    if (msAbs >= d) {
      return plural(ms2, msAbs, d, "day");
    }
    if (msAbs >= h) {
      return plural(ms2, msAbs, h, "hour");
    }
    if (msAbs >= m) {
      return plural(ms2, msAbs, m, "minute");
    }
    if (msAbs >= s) {
      return plural(ms2, msAbs, s, "second");
    }
    return ms2 + " ms";
  }
  function plural(ms2, msAbs, n, name) {
    var isPlural = msAbs >= n * 1.5;
    return Math.round(ms2 / n) + " " + name + (isPlural ? "s" : "");
  }
  return ms;
}
var common;
var hasRequiredCommon;
function requireCommon() {
  if (hasRequiredCommon) return common;
  hasRequiredCommon = 1;
  function setup(env) {
    createDebug.debug = createDebug;
    createDebug.default = createDebug;
    createDebug.coerce = coerce;
    createDebug.disable = disable;
    createDebug.enable = enable;
    createDebug.enabled = enabled;
    createDebug.humanize = requireMs();
    createDebug.destroy = destroy;
    Object.keys(env).forEach((key) => {
      createDebug[key] = env[key];
    });
    createDebug.names = [];
    createDebug.skips = [];
    createDebug.formatters = {};
    function selectColor(namespace) {
      let hash = 0;
      for (let i = 0; i < namespace.length; i++) {
        hash = (hash << 5) - hash + namespace.charCodeAt(i);
        hash |= 0;
      }
      return createDebug.colors[Math.abs(hash) % createDebug.colors.length];
    }
    createDebug.selectColor = selectColor;
    function createDebug(namespace) {
      let prevTime;
      let enableOverride = null;
      let namespacesCache;
      let enabledCache;
      function debug2(...args) {
        if (!debug2.enabled) {
          return;
        }
        const self = debug2;
        const curr = Number(/* @__PURE__ */ new Date());
        const ms2 = curr - (prevTime || curr);
        self.diff = ms2;
        self.prev = prevTime;
        self.curr = curr;
        prevTime = curr;
        args[0] = createDebug.coerce(args[0]);
        if (typeof args[0] !== "string") {
          args.unshift("%O");
        }
        let index = 0;
        args[0] = args[0].replace(/%([a-zA-Z%])/g, (match, format) => {
          if (match === "%%") {
            return "%";
          }
          index++;
          const formatter = createDebug.formatters[format];
          if (typeof formatter === "function") {
            const val = args[index];
            match = formatter.call(self, val);
            args.splice(index, 1);
            index--;
          }
          return match;
        });
        createDebug.formatArgs.call(self, args);
        const logFn = self.log || createDebug.log;
        logFn.apply(self, args);
      }
      debug2.namespace = namespace;
      debug2.useColors = createDebug.useColors();
      debug2.color = createDebug.selectColor(namespace);
      debug2.extend = extend;
      debug2.destroy = createDebug.destroy;
      Object.defineProperty(debug2, "enabled", {
        enumerable: true,
        configurable: false,
        get: () => {
          if (enableOverride !== null) {
            return enableOverride;
          }
          if (namespacesCache !== createDebug.namespaces) {
            namespacesCache = createDebug.namespaces;
            enabledCache = createDebug.enabled(namespace);
          }
          return enabledCache;
        },
        set: (v) => {
          enableOverride = v;
        }
      });
      if (typeof createDebug.init === "function") {
        createDebug.init(debug2);
      }
      return debug2;
    }
    function extend(namespace, delimiter) {
      const newDebug = createDebug(this.namespace + (typeof delimiter === "undefined" ? ":" : delimiter) + namespace);
      newDebug.log = this.log;
      return newDebug;
    }
    function enable(namespaces) {
      createDebug.save(namespaces);
      createDebug.namespaces = namespaces;
      createDebug.names = [];
      createDebug.skips = [];
      const split = (typeof namespaces === "string" ? namespaces : "").trim().replace(/\s+/g, ",").split(",").filter(Boolean);
      for (const ns of split) {
        if (ns[0] === "-") {
          createDebug.skips.push(ns.slice(1));
        } else {
          createDebug.names.push(ns);
        }
      }
    }
    function matchesTemplate(search, template) {
      let searchIndex = 0;
      let templateIndex = 0;
      let starIndex = -1;
      let matchIndex = 0;
      while (searchIndex < search.length) {
        if (templateIndex < template.length && (template[templateIndex] === search[searchIndex] || template[templateIndex] === "*")) {
          if (template[templateIndex] === "*") {
            starIndex = templateIndex;
            matchIndex = searchIndex;
            templateIndex++;
          } else {
            searchIndex++;
            templateIndex++;
          }
        } else if (starIndex !== -1) {
          templateIndex = starIndex + 1;
          matchIndex++;
          searchIndex = matchIndex;
        } else {
          return false;
        }
      }
      while (templateIndex < template.length && template[templateIndex] === "*") {
        templateIndex++;
      }
      return templateIndex === template.length;
    }
    function disable() {
      const namespaces = [
        ...createDebug.names,
        ...createDebug.skips.map((namespace) => "-" + namespace)
      ].join(",");
      createDebug.enable("");
      return namespaces;
    }
    function enabled(name) {
      for (const skip of createDebug.skips) {
        if (matchesTemplate(name, skip)) {
          return false;
        }
      }
      for (const ns of createDebug.names) {
        if (matchesTemplate(name, ns)) {
          return true;
        }
      }
      return false;
    }
    function coerce(val) {
      if (val instanceof Error) {
        return val.stack || val.message;
      }
      return val;
    }
    function destroy() {
      console.warn("Instance method `debug.destroy()` is deprecated and no longer does anything. It will be removed in the next major version of `debug`.");
    }
    createDebug.enable(createDebug.load());
    return createDebug;
  }
  common = setup;
  return common;
}
var hasRequiredBrowser;
function requireBrowser() {
  if (hasRequiredBrowser) return browser.exports;
  hasRequiredBrowser = 1;
  (function(module2, exports) {
    exports.formatArgs = formatArgs;
    exports.save = save;
    exports.load = load;
    exports.useColors = useColors;
    exports.storage = localstorage();
    exports.destroy = /* @__PURE__ */ (() => {
      let warned = false;
      return () => {
        if (!warned) {
          warned = true;
          console.warn("Instance method `debug.destroy()` is deprecated and no longer does anything. It will be removed in the next major version of `debug`.");
        }
      };
    })();
    exports.colors = [
      "#0000CC",
      "#0000FF",
      "#0033CC",
      "#0033FF",
      "#0066CC",
      "#0066FF",
      "#0099CC",
      "#0099FF",
      "#00CC00",
      "#00CC33",
      "#00CC66",
      "#00CC99",
      "#00CCCC",
      "#00CCFF",
      "#3300CC",
      "#3300FF",
      "#3333CC",
      "#3333FF",
      "#3366CC",
      "#3366FF",
      "#3399CC",
      "#3399FF",
      "#33CC00",
      "#33CC33",
      "#33CC66",
      "#33CC99",
      "#33CCCC",
      "#33CCFF",
      "#6600CC",
      "#6600FF",
      "#6633CC",
      "#6633FF",
      "#66CC00",
      "#66CC33",
      "#9900CC",
      "#9900FF",
      "#9933CC",
      "#9933FF",
      "#99CC00",
      "#99CC33",
      "#CC0000",
      "#CC0033",
      "#CC0066",
      "#CC0099",
      "#CC00CC",
      "#CC00FF",
      "#CC3300",
      "#CC3333",
      "#CC3366",
      "#CC3399",
      "#CC33CC",
      "#CC33FF",
      "#CC6600",
      "#CC6633",
      "#CC9900",
      "#CC9933",
      "#CCCC00",
      "#CCCC33",
      "#FF0000",
      "#FF0033",
      "#FF0066",
      "#FF0099",
      "#FF00CC",
      "#FF00FF",
      "#FF3300",
      "#FF3333",
      "#FF3366",
      "#FF3399",
      "#FF33CC",
      "#FF33FF",
      "#FF6600",
      "#FF6633",
      "#FF9900",
      "#FF9933",
      "#FFCC00",
      "#FFCC33"
    ];
    function useColors() {
      if (typeof window !== "undefined" && window.process && (window.process.type === "renderer" || window.process.__nwjs)) {
        return true;
      }
      if (typeof navigator !== "undefined" && navigator.userAgent && navigator.userAgent.toLowerCase().match(/(edge|trident)\/(\d+)/)) {
        return false;
      }
      let m;
      return typeof document !== "undefined" && document.documentElement && document.documentElement.style && document.documentElement.style.WebkitAppearance || // Is firebug? http://stackoverflow.com/a/398120/376773
      typeof window !== "undefined" && window.console && (window.console.firebug || window.console.exception && window.console.table) || // Is firefox >= v31?
      // https://developer.mozilla.org/en-US/docs/Tools/Web_Console#Styling_messages
      typeof navigator !== "undefined" && navigator.userAgent && (m = navigator.userAgent.toLowerCase().match(/firefox\/(\d+)/)) && parseInt(m[1], 10) >= 31 || // Double check webkit in userAgent just in case we are in a worker
      typeof navigator !== "undefined" && navigator.userAgent && navigator.userAgent.toLowerCase().match(/applewebkit\/(\d+)/);
    }
    function formatArgs(args) {
      args[0] = (this.useColors ? "%c" : "") + this.namespace + (this.useColors ? " %c" : " ") + args[0] + (this.useColors ? "%c " : " ") + "+" + module2.exports.humanize(this.diff);
      if (!this.useColors) {
        return;
      }
      const c = "color: " + this.color;
      args.splice(1, 0, c, "color: inherit");
      let index = 0;
      let lastC = 0;
      args[0].replace(/%[a-zA-Z%]/g, (match) => {
        if (match === "%%") {
          return;
        }
        index++;
        if (match === "%c") {
          lastC = index;
        }
      });
      args.splice(lastC, 0, c);
    }
    exports.log = console.debug || console.log || (() => {
    });
    function save(namespaces) {
      try {
        if (namespaces) {
          exports.storage.setItem("debug", namespaces);
        } else {
          exports.storage.removeItem("debug");
        }
      } catch (error) {
      }
    }
    function load() {
      let r;
      try {
        r = exports.storage.getItem("debug") || exports.storage.getItem("DEBUG");
      } catch (error) {
      }
      if (!r && typeof process !== "undefined" && "env" in process) {
        r = process.env.DEBUG;
      }
      return r;
    }
    function localstorage() {
      try {
        return localStorage;
      } catch (error) {
      }
    }
    module2.exports = requireCommon()(exports);
    const { formatters } = module2.exports;
    formatters.j = function(v) {
      try {
        return JSON.stringify(v);
      } catch (error) {
        return "[UnexpectedJSONParseError]: " + error.message;
      }
    };
  })(browser, browser.exports);
  return browser.exports;
}
var node = { exports: {} };
var hasFlag;
var hasRequiredHasFlag;
function requireHasFlag() {
  if (hasRequiredHasFlag) return hasFlag;
  hasRequiredHasFlag = 1;
  hasFlag = (flag, argv = process.argv) => {
    const prefix = flag.startsWith("-") ? "" : flag.length === 1 ? "-" : "--";
    const position = argv.indexOf(prefix + flag);
    const terminatorPosition = argv.indexOf("--");
    return position !== -1 && (terminatorPosition === -1 || position < terminatorPosition);
  };
  return hasFlag;
}
var supportsColor_1;
var hasRequiredSupportsColor;
function requireSupportsColor() {
  if (hasRequiredSupportsColor) return supportsColor_1;
  hasRequiredSupportsColor = 1;
  const os2 = require$$0$1;
  const tty = require$$1$1;
  const hasFlag2 = requireHasFlag();
  const { env } = process;
  let forceColor;
  if (hasFlag2("no-color") || hasFlag2("no-colors") || hasFlag2("color=false") || hasFlag2("color=never")) {
    forceColor = 0;
  } else if (hasFlag2("color") || hasFlag2("colors") || hasFlag2("color=true") || hasFlag2("color=always")) {
    forceColor = 1;
  }
  if ("FORCE_COLOR" in env) {
    if (env.FORCE_COLOR === "true") {
      forceColor = 1;
    } else if (env.FORCE_COLOR === "false") {
      forceColor = 0;
    } else {
      forceColor = env.FORCE_COLOR.length === 0 ? 1 : Math.min(parseInt(env.FORCE_COLOR, 10), 3);
    }
  }
  function translateLevel(level) {
    if (level === 0) {
      return false;
    }
    return {
      level,
      hasBasic: true,
      has256: level >= 2,
      has16m: level >= 3
    };
  }
  function supportsColor(haveStream, streamIsTTY) {
    if (forceColor === 0) {
      return 0;
    }
    if (hasFlag2("color=16m") || hasFlag2("color=full") || hasFlag2("color=truecolor")) {
      return 3;
    }
    if (hasFlag2("color=256")) {
      return 2;
    }
    if (haveStream && !streamIsTTY && forceColor === void 0) {
      return 0;
    }
    const min = forceColor || 0;
    if (env.TERM === "dumb") {
      return min;
    }
    if (process.platform === "win32") {
      const osRelease = os2.release().split(".");
      if (Number(osRelease[0]) >= 10 && Number(osRelease[2]) >= 10586) {
        return Number(osRelease[2]) >= 14931 ? 3 : 2;
      }
      return 1;
    }
    if ("CI" in env) {
      if (["TRAVIS", "CIRCLECI", "APPVEYOR", "GITLAB_CI", "GITHUB_ACTIONS", "BUILDKITE"].some((sign) => sign in env) || env.CI_NAME === "codeship") {
        return 1;
      }
      return min;
    }
    if ("TEAMCITY_VERSION" in env) {
      return /^(9\.(0*[1-9]\d*)\.|\d{2,}\.)/.test(env.TEAMCITY_VERSION) ? 1 : 0;
    }
    if (env.COLORTERM === "truecolor") {
      return 3;
    }
    if ("TERM_PROGRAM" in env) {
      const version = parseInt((env.TERM_PROGRAM_VERSION || "").split(".")[0], 10);
      switch (env.TERM_PROGRAM) {
        case "iTerm.app":
          return version >= 3 ? 3 : 2;
        case "Apple_Terminal":
          return 2;
      }
    }
    if (/-256(color)?$/i.test(env.TERM)) {
      return 2;
    }
    if (/^screen|^xterm|^vt100|^vt220|^rxvt|color|ansi|cygwin|linux/i.test(env.TERM)) {
      return 1;
    }
    if ("COLORTERM" in env) {
      return 1;
    }
    return min;
  }
  function getSupportLevel(stream2) {
    const level = supportsColor(stream2, stream2 && stream2.isTTY);
    return translateLevel(level);
  }
  supportsColor_1 = {
    supportsColor: getSupportLevel,
    stdout: translateLevel(supportsColor(true, tty.isatty(1))),
    stderr: translateLevel(supportsColor(true, tty.isatty(2)))
  };
  return supportsColor_1;
}
var hasRequiredNode;
function requireNode() {
  if (hasRequiredNode) return node.exports;
  hasRequiredNode = 1;
  (function(module2, exports) {
    const tty = require$$1$1;
    const util = require$$1$2;
    exports.init = init;
    exports.log = log;
    exports.formatArgs = formatArgs;
    exports.save = save;
    exports.load = load;
    exports.useColors = useColors;
    exports.destroy = util.deprecate(
      () => {
      },
      "Instance method `debug.destroy()` is deprecated and no longer does anything. It will be removed in the next major version of `debug`."
    );
    exports.colors = [6, 2, 3, 4, 5, 1];
    try {
      const supportsColor = requireSupportsColor();
      if (supportsColor && (supportsColor.stderr || supportsColor).level >= 2) {
        exports.colors = [
          20,
          21,
          26,
          27,
          32,
          33,
          38,
          39,
          40,
          41,
          42,
          43,
          44,
          45,
          56,
          57,
          62,
          63,
          68,
          69,
          74,
          75,
          76,
          77,
          78,
          79,
          80,
          81,
          92,
          93,
          98,
          99,
          112,
          113,
          128,
          129,
          134,
          135,
          148,
          149,
          160,
          161,
          162,
          163,
          164,
          165,
          166,
          167,
          168,
          169,
          170,
          171,
          172,
          173,
          178,
          179,
          184,
          185,
          196,
          197,
          198,
          199,
          200,
          201,
          202,
          203,
          204,
          205,
          206,
          207,
          208,
          209,
          214,
          215,
          220,
          221
        ];
      }
    } catch (error) {
    }
    exports.inspectOpts = Object.keys(process.env).filter((key) => {
      return /^debug_/i.test(key);
    }).reduce((obj, key) => {
      const prop = key.substring(6).toLowerCase().replace(/_([a-z])/g, (_, k) => {
        return k.toUpperCase();
      });
      let val = process.env[key];
      if (/^(yes|on|true|enabled)$/i.test(val)) {
        val = true;
      } else if (/^(no|off|false|disabled)$/i.test(val)) {
        val = false;
      } else if (val === "null") {
        val = null;
      } else {
        val = Number(val);
      }
      obj[prop] = val;
      return obj;
    }, {});
    function useColors() {
      return "colors" in exports.inspectOpts ? Boolean(exports.inspectOpts.colors) : tty.isatty(process.stderr.fd);
    }
    function formatArgs(args) {
      const { namespace: name, useColors: useColors2 } = this;
      if (useColors2) {
        const c = this.color;
        const colorCode = "\x1B[3" + (c < 8 ? c : "8;5;" + c);
        const prefix = `  ${colorCode};1m${name} \x1B[0m`;
        args[0] = prefix + args[0].split("\n").join("\n" + prefix);
        args.push(colorCode + "m+" + module2.exports.humanize(this.diff) + "\x1B[0m");
      } else {
        args[0] = getDate() + name + " " + args[0];
      }
    }
    function getDate() {
      if (exports.inspectOpts.hideDate) {
        return "";
      }
      return (/* @__PURE__ */ new Date()).toISOString() + " ";
    }
    function log(...args) {
      return process.stderr.write(util.formatWithOptions(exports.inspectOpts, ...args) + "\n");
    }
    function save(namespaces) {
      if (namespaces) {
        process.env.DEBUG = namespaces;
      } else {
        delete process.env.DEBUG;
      }
    }
    function load() {
      return process.env.DEBUG;
    }
    function init(debug2) {
      debug2.inspectOpts = {};
      const keys = Object.keys(exports.inspectOpts);
      for (let i = 0; i < keys.length; i++) {
        debug2.inspectOpts[keys[i]] = exports.inspectOpts[keys[i]];
      }
    }
    module2.exports = requireCommon()(exports);
    const { formatters } = module2.exports;
    formatters.o = function(v) {
      this.inspectOpts.colors = this.useColors;
      return util.inspect(v, this.inspectOpts).split("\n").map((str2) => str2.trim()).join(" ");
    };
    formatters.O = function(v) {
      this.inspectOpts.colors = this.useColors;
      return util.inspect(v, this.inspectOpts);
    };
  })(node, node.exports);
  return node.exports;
}
var hasRequiredSrc;
function requireSrc() {
  if (hasRequiredSrc) return src.exports;
  hasRequiredSrc = 1;
  if (typeof process === "undefined" || process.type === "renderer" || process.browser === true || process.__nwjs) {
    src.exports = requireBrowser();
  } else {
    src.exports = requireNode();
  }
  return src.exports;
}
var srcExports = requireSrc();
const debugModule = /* @__PURE__ */ getDefaultExportFromCjs(srcExports);
const debug$a = debugModule("engine.io-client:transport");
class TransportError extends Error {
  constructor(reason, description, context) {
    super(reason);
    this.description = description;
    this.context = context;
    this.type = "TransportError";
  }
}
class Transport extends Emitter {
  /**
   * Transport abstract constructor.
   *
   * @param {Object} opts - options
   * @protected
   */
  constructor(opts) {
    super();
    this.writable = false;
    installTimerFunctions(this, opts);
    this.opts = opts;
    this.query = opts.query;
    this.socket = opts.socket;
    this.supportsBinary = !opts.forceBase64;
  }
  /**
   * Emits an error.
   *
   * @param {String} reason
   * @param description
   * @param context - the error context
   * @return {Transport} for chaining
   * @protected
   */
  onError(reason, description, context) {
    super.emitReserved("error", new TransportError(reason, description, context));
    return this;
  }
  /**
   * Opens the transport.
   */
  open() {
    this.readyState = "opening";
    this.doOpen();
    return this;
  }
  /**
   * Closes the transport.
   */
  close() {
    if (this.readyState === "opening" || this.readyState === "open") {
      this.doClose();
      this.onClose();
    }
    return this;
  }
  /**
   * Sends multiple packets.
   *
   * @param {Array} packets
   */
  send(packets) {
    if (this.readyState === "open") {
      this.write(packets);
    } else {
      debug$a("transport is not open, discarding packets");
    }
  }
  /**
   * Called upon open
   *
   * @protected
   */
  onOpen() {
    this.readyState = "open";
    this.writable = true;
    super.emitReserved("open");
  }
  /**
   * Called with data.
   *
   * @param {String} data
   * @protected
   */
  onData(data) {
    const packet = decodePacket(data, this.socket.binaryType);
    this.onPacket(packet);
  }
  /**
   * Called with a decoded packet.
   *
   * @protected
   */
  onPacket(packet) {
    super.emitReserved("packet", packet);
  }
  /**
   * Called upon close.
   *
   * @protected
   */
  onClose(details) {
    this.readyState = "closed";
    super.emitReserved("close", details);
  }
  /**
   * Pauses the transport, in order not to lose packets during an upgrade.
   *
   * @param onPause
   */
  pause(onPause) {
  }
  createUri(schema, query = {}) {
    return schema + "://" + this._hostname() + this._port() + this.opts.path + this._query(query);
  }
  _hostname() {
    const hostname = this.opts.hostname;
    return hostname.indexOf(":") === -1 ? hostname : "[" + hostname + "]";
  }
  _port() {
    if (this.opts.port && (this.opts.secure && Number(this.opts.port) !== 443 || !this.opts.secure && Number(this.opts.port) !== 80)) {
      return ":" + this.opts.port;
    } else {
      return "";
    }
  }
  _query(query) {
    const encodedQuery = encode(query);
    return encodedQuery.length ? "?" + encodedQuery : "";
  }
}
const debug$9 = debugModule("engine.io-client:polling");
class Polling extends Transport {
  constructor() {
    super(...arguments);
    this._polling = false;
  }
  get name() {
    return "polling";
  }
  /**
   * Opens the socket (triggers polling). We write a PING message to determine
   * when the transport is open.
   *
   * @protected
   */
  doOpen() {
    this._poll();
  }
  /**
   * Pauses polling.
   *
   * @param {Function} onPause - callback upon buffers are flushed and transport is paused
   * @package
   */
  pause(onPause) {
    this.readyState = "pausing";
    const pause = () => {
      debug$9("paused");
      this.readyState = "paused";
      onPause();
    };
    if (this._polling || !this.writable) {
      let total = 0;
      if (this._polling) {
        debug$9("we are currently polling - waiting to pause");
        total++;
        this.once("pollComplete", function() {
          debug$9("pre-pause polling complete");
          --total || pause();
        });
      }
      if (!this.writable) {
        debug$9("we are currently writing - waiting to pause");
        total++;
        this.once("drain", function() {
          debug$9("pre-pause writing complete");
          --total || pause();
        });
      }
    } else {
      pause();
    }
  }
  /**
   * Starts polling cycle.
   *
   * @private
   */
  _poll() {
    debug$9("polling");
    this._polling = true;
    this.doPoll();
    this.emitReserved("poll");
  }
  /**
   * Overloads onData to detect payloads.
   *
   * @protected
   */
  onData(data) {
    debug$9("polling got data %s", data);
    const callback = (packet) => {
      if ("opening" === this.readyState && packet.type === "open") {
        this.onOpen();
      }
      if ("close" === packet.type) {
        this.onClose({ description: "transport closed by the server" });
        return false;
      }
      this.onPacket(packet);
    };
    decodePayload(data, this.socket.binaryType).forEach(callback);
    if ("closed" !== this.readyState) {
      this._polling = false;
      this.emitReserved("pollComplete");
      if ("open" === this.readyState) {
        this._poll();
      } else {
        debug$9('ignoring poll - transport state "%s"', this.readyState);
      }
    }
  }
  /**
   * For polling, send a close packet.
   *
   * @protected
   */
  doClose() {
    const close = () => {
      debug$9("writing close packet");
      this.write([{ type: "close" }]);
    };
    if ("open" === this.readyState) {
      debug$9("transport open - closing");
      close();
    } else {
      debug$9("transport not open - deferring close");
      this.once("open", close);
    }
  }
  /**
   * Writes a packets payload.
   *
   * @param {Array} packets - data packets
   * @protected
   */
  write(packets) {
    this.writable = false;
    encodePayload(packets, (data) => {
      this.doWrite(data, () => {
        this.writable = true;
        this.emitReserved("drain");
      });
    });
  }
  /**
   * Generates uri for connection.
   *
   * @private
   */
  uri() {
    const schema = this.opts.secure ? "https" : "http";
    const query = this.query || {};
    if (false !== this.opts.timestampRequests) {
      query[this.opts.timestampParam] = randomString();
    }
    if (!this.supportsBinary && !query.sid) {
      query.b64 = 1;
    }
    return this.createUri(schema, query);
  }
}
let value = false;
try {
  value = typeof XMLHttpRequest !== "undefined" && "withCredentials" in new XMLHttpRequest();
} catch (err) {
}
const hasCORS = value;
const debug$8 = debugModule("engine.io-client:polling");
function empty() {
}
class BaseXHR extends Polling {
  /**
   * XHR Polling constructor.
   *
   * @param {Object} opts
   * @package
   */
  constructor(opts) {
    super(opts);
    if (typeof location !== "undefined") {
      const isSSL = "https:" === location.protocol;
      let port = location.port;
      if (!port) {
        port = isSSL ? "443" : "80";
      }
      this.xd = typeof location !== "undefined" && opts.hostname !== location.hostname || port !== opts.port;
    }
  }
  /**
   * Sends data.
   *
   * @param {String} data - data to send.
   * @param {Function} fn - called upon flush.
   * @private
   */
  doWrite(data, fn) {
    const req = this.request({
      method: "POST",
      data
    });
    req.on("success", fn);
    req.on("error", (xhrStatus, context) => {
      this.onError("xhr post error", xhrStatus, context);
    });
  }
  /**
   * Starts a poll cycle.
   *
   * @private
   */
  doPoll() {
    debug$8("xhr poll");
    const req = this.request();
    req.on("data", this.onData.bind(this));
    req.on("error", (xhrStatus, context) => {
      this.onError("xhr poll error", xhrStatus, context);
    });
    this.pollXhr = req;
  }
}
class Request extends Emitter {
  /**
   * Request constructor
   *
   * @param {Object} options
   * @package
   */
  constructor(createRequest, uri, opts) {
    super();
    this.createRequest = createRequest;
    installTimerFunctions(this, opts);
    this._opts = opts;
    this._method = opts.method || "GET";
    this._uri = uri;
    this._data = void 0 !== opts.data ? opts.data : null;
    this._create();
  }
  /**
   * Creates the XHR object and sends the request.
   *
   * @private
   */
  _create() {
    var _a;
    const opts = pick(this._opts, "agent", "pfx", "key", "passphrase", "cert", "ca", "ciphers", "rejectUnauthorized", "autoUnref");
    opts.xdomain = !!this._opts.xd;
    const xhr = this._xhr = this.createRequest(opts);
    try {
      debug$8("xhr open %s: %s", this._method, this._uri);
      xhr.open(this._method, this._uri, true);
      try {
        if (this._opts.extraHeaders) {
          xhr.setDisableHeaderCheck && xhr.setDisableHeaderCheck(true);
          for (let i in this._opts.extraHeaders) {
            if (this._opts.extraHeaders.hasOwnProperty(i)) {
              xhr.setRequestHeader(i, this._opts.extraHeaders[i]);
            }
          }
        }
      } catch (e) {
      }
      if ("POST" === this._method) {
        try {
          xhr.setRequestHeader("Content-type", "text/plain;charset=UTF-8");
        } catch (e) {
        }
      }
      try {
        xhr.setRequestHeader("Accept", "*/*");
      } catch (e) {
      }
      (_a = this._opts.cookieJar) === null || _a === void 0 ? void 0 : _a.addCookies(xhr);
      if ("withCredentials" in xhr) {
        xhr.withCredentials = this._opts.withCredentials;
      }
      if (this._opts.requestTimeout) {
        xhr.timeout = this._opts.requestTimeout;
      }
      xhr.onreadystatechange = () => {
        var _a2;
        if (xhr.readyState === 3) {
          (_a2 = this._opts.cookieJar) === null || _a2 === void 0 ? void 0 : _a2.parseCookies(
            // @ts-ignore
            xhr.getResponseHeader("set-cookie")
          );
        }
        if (4 !== xhr.readyState)
          return;
        if (200 === xhr.status || 1223 === xhr.status) {
          this._onLoad();
        } else {
          this.setTimeoutFn(() => {
            this._onError(typeof xhr.status === "number" ? xhr.status : 0);
          }, 0);
        }
      };
      debug$8("xhr data %s", this._data);
      xhr.send(this._data);
    } catch (e) {
      this.setTimeoutFn(() => {
        this._onError(e);
      }, 0);
      return;
    }
    if (typeof document !== "undefined") {
      this._index = Request.requestsCount++;
      Request.requests[this._index] = this;
    }
  }
  /**
   * Called upon error.
   *
   * @private
   */
  _onError(err) {
    this.emitReserved("error", err, this._xhr);
    this._cleanup(true);
  }
  /**
   * Cleans up house.
   *
   * @private
   */
  _cleanup(fromError) {
    if ("undefined" === typeof this._xhr || null === this._xhr) {
      return;
    }
    this._xhr.onreadystatechange = empty;
    if (fromError) {
      try {
        this._xhr.abort();
      } catch (e) {
      }
    }
    if (typeof document !== "undefined") {
      delete Request.requests[this._index];
    }
    this._xhr = null;
  }
  /**
   * Called upon load.
   *
   * @private
   */
  _onLoad() {
    const data = this._xhr.responseText;
    if (data !== null) {
      this.emitReserved("data", data);
      this.emitReserved("success");
      this._cleanup();
    }
  }
  /**
   * Aborts the request.
   *
   * @package
   */
  abort() {
    this._cleanup();
  }
}
Request.requestsCount = 0;
Request.requests = {};
if (typeof document !== "undefined") {
  if (typeof attachEvent === "function") {
    attachEvent("onunload", unloadHandler);
  } else if (typeof addEventListener === "function") {
    const terminationEvent = "onpagehide" in globalThisShim ? "pagehide" : "unload";
    addEventListener(terminationEvent, unloadHandler, false);
  }
}
function unloadHandler() {
  for (let i in Request.requests) {
    if (Request.requests.hasOwnProperty(i)) {
      Request.requests[i].abort();
    }
  }
}
(function() {
  const xhr = newRequest({
    xdomain: false
  });
  return xhr && xhr.responseType !== null;
})();
function newRequest(opts) {
  const xdomain = opts.xdomain;
  try {
    if ("undefined" !== typeof XMLHttpRequest && (!xdomain || hasCORS)) {
      return new XMLHttpRequest();
    }
  } catch (e) {
  }
  {
    try {
      return new globalThisShim[["Active"].concat("Object").join("X")]("Microsoft.XMLHTTP");
    } catch (e) {
    }
  }
}
const XMLHttpRequest$1 = XMLHttpRequest$2 || XMLHttpRequestModule;
class XHR extends BaseXHR {
  request(opts = {}) {
    var _a;
    Object.assign(opts, { xd: this.xd, cookieJar: (_a = this.socket) === null || _a === void 0 ? void 0 : _a._cookieJar }, this.opts);
    return new Request((opts2) => new XMLHttpRequest$1(opts2), this.uri(), opts);
  }
}
var bufferUtil = { exports: {} };
var constants;
var hasRequiredConstants;
function requireConstants() {
  if (hasRequiredConstants) return constants;
  hasRequiredConstants = 1;
  const BINARY_TYPES = ["nodebuffer", "arraybuffer", "fragments"];
  const hasBlob = typeof Blob !== "undefined";
  if (hasBlob) BINARY_TYPES.push("blob");
  constants = {
    BINARY_TYPES,
    CLOSE_TIMEOUT: 3e4,
    EMPTY_BUFFER: Buffer.alloc(0),
    GUID: "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
    hasBlob,
    kForOnEventAttribute: Symbol("kIsForOnEventAttribute"),
    kListener: Symbol("kListener"),
    kStatusCode: Symbol("status-code"),
    kWebSocket: Symbol("websocket"),
    NOOP: () => {
    }
  };
  return constants;
}
var hasRequiredBufferUtil;
function requireBufferUtil() {
  if (hasRequiredBufferUtil) return bufferUtil.exports;
  hasRequiredBufferUtil = 1;
  const { EMPTY_BUFFER } = requireConstants();
  const FastBuffer = Buffer[Symbol.species];
  function concat(list, totalLength2) {
    if (list.length === 0) return EMPTY_BUFFER;
    if (list.length === 1) return list[0];
    const target = Buffer.allocUnsafe(totalLength2);
    let offset = 0;
    for (let i = 0; i < list.length; i++) {
      const buf = list[i];
      target.set(buf, offset);
      offset += buf.length;
    }
    if (offset < totalLength2) {
      return new FastBuffer(target.buffer, target.byteOffset, offset);
    }
    return target;
  }
  function _mask(source, mask, output, offset, length) {
    for (let i = 0; i < length; i++) {
      output[offset + i] = source[i] ^ mask[i & 3];
    }
  }
  function _unmask(buffer, mask) {
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] ^= mask[i & 3];
    }
  }
  function toArrayBuffer(buf) {
    if (buf.length === buf.buffer.byteLength) {
      return buf.buffer;
    }
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  }
  function toBuffer2(data) {
    toBuffer2.readOnly = true;
    if (Buffer.isBuffer(data)) return data;
    let buf;
    if (data instanceof ArrayBuffer) {
      buf = new FastBuffer(data);
    } else if (ArrayBuffer.isView(data)) {
      buf = new FastBuffer(data.buffer, data.byteOffset, data.byteLength);
    } else {
      buf = Buffer.from(data);
      toBuffer2.readOnly = false;
    }
    return buf;
  }
  bufferUtil.exports = {
    concat,
    mask: _mask,
    toArrayBuffer,
    toBuffer: toBuffer2,
    unmask: _unmask
  };
  if (!process.env.WS_NO_BUFFER_UTIL) {
    try {
      const bufferUtil$1 = require("bufferutil");
      bufferUtil.exports.mask = function(source, mask, output, offset, length) {
        if (length < 48) _mask(source, mask, output, offset, length);
        else bufferUtil$1.mask(source, mask, output, offset, length);
      };
      bufferUtil.exports.unmask = function(buffer, mask) {
        if (buffer.length < 32) _unmask(buffer, mask);
        else bufferUtil$1.unmask(buffer, mask);
      };
    } catch (e) {
    }
  }
  return bufferUtil.exports;
}
var limiter;
var hasRequiredLimiter;
function requireLimiter() {
  if (hasRequiredLimiter) return limiter;
  hasRequiredLimiter = 1;
  const kDone = Symbol("kDone");
  const kRun = Symbol("kRun");
  class Limiter {
    /**
     * Creates a new `Limiter`.
     *
     * @param {Number} [concurrency=Infinity] The maximum number of jobs allowed
     *     to run concurrently
     */
    constructor(concurrency) {
      this[kDone] = () => {
        this.pending--;
        this[kRun]();
      };
      this.concurrency = concurrency || Infinity;
      this.jobs = [];
      this.pending = 0;
    }
    /**
     * Adds a job to the queue.
     *
     * @param {Function} job The job to run
     * @public
     */
    add(job) {
      this.jobs.push(job);
      this[kRun]();
    }
    /**
     * Removes a job from the queue and runs it if possible.
     *
     * @private
     */
    [kRun]() {
      if (this.pending === this.concurrency) return;
      if (this.jobs.length) {
        const job = this.jobs.shift();
        this.pending++;
        job(this[kDone]);
      }
    }
  }
  limiter = Limiter;
  return limiter;
}
var permessageDeflate;
var hasRequiredPermessageDeflate;
function requirePermessageDeflate() {
  if (hasRequiredPermessageDeflate) return permessageDeflate;
  hasRequiredPermessageDeflate = 1;
  const zlib = require$$0$2;
  const bufferUtil2 = requireBufferUtil();
  const Limiter = requireLimiter();
  const { kStatusCode } = requireConstants();
  const FastBuffer = Buffer[Symbol.species];
  const TRAILER = Buffer.from([0, 0, 255, 255]);
  const kPerMessageDeflate = Symbol("permessage-deflate");
  const kTotalLength = Symbol("total-length");
  const kCallback = Symbol("callback");
  const kBuffers = Symbol("buffers");
  const kError = Symbol("error");
  let zlibLimiter;
  class PerMessageDeflate {
    /**
     * Creates a PerMessageDeflate instance.
     *
     * @param {Object} [options] Configuration options
     * @param {(Boolean|Number)} [options.clientMaxWindowBits] Advertise support
     *     for, or request, a custom client window size
     * @param {Boolean} [options.clientNoContextTakeover=false] Advertise/
     *     acknowledge disabling of client context takeover
     * @param {Number} [options.concurrencyLimit=10] The number of concurrent
     *     calls to zlib
     * @param {Boolean} [options.isServer=false] Create the instance in either
     *     server or client mode
     * @param {Number} [options.maxPayload=0] The maximum allowed message length
     * @param {(Boolean|Number)} [options.serverMaxWindowBits] Request/confirm the
     *     use of a custom server window size
     * @param {Boolean} [options.serverNoContextTakeover=false] Request/accept
     *     disabling of server context takeover
     * @param {Number} [options.threshold=1024] Size (in bytes) below which
     *     messages should not be compressed if context takeover is disabled
     * @param {Object} [options.zlibDeflateOptions] Options to pass to zlib on
     *     deflate
     * @param {Object} [options.zlibInflateOptions] Options to pass to zlib on
     *     inflate
     */
    constructor(options) {
      this._options = options || {};
      this._threshold = this._options.threshold !== void 0 ? this._options.threshold : 1024;
      this._maxPayload = this._options.maxPayload | 0;
      this._isServer = !!this._options.isServer;
      this._deflate = null;
      this._inflate = null;
      this.params = null;
      if (!zlibLimiter) {
        const concurrency = this._options.concurrencyLimit !== void 0 ? this._options.concurrencyLimit : 10;
        zlibLimiter = new Limiter(concurrency);
      }
    }
    /**
     * @type {String}
     */
    static get extensionName() {
      return "permessage-deflate";
    }
    /**
     * Create an extension negotiation offer.
     *
     * @return {Object} Extension parameters
     * @public
     */
    offer() {
      const params = {};
      if (this._options.serverNoContextTakeover) {
        params.server_no_context_takeover = true;
      }
      if (this._options.clientNoContextTakeover) {
        params.client_no_context_takeover = true;
      }
      if (this._options.serverMaxWindowBits) {
        params.server_max_window_bits = this._options.serverMaxWindowBits;
      }
      if (this._options.clientMaxWindowBits) {
        params.client_max_window_bits = this._options.clientMaxWindowBits;
      } else if (this._options.clientMaxWindowBits == null) {
        params.client_max_window_bits = true;
      }
      return params;
    }
    /**
     * Accept an extension negotiation offer/response.
     *
     * @param {Array} configurations The extension negotiation offers/reponse
     * @return {Object} Accepted configuration
     * @public
     */
    accept(configurations) {
      configurations = this.normalizeParams(configurations);
      this.params = this._isServer ? this.acceptAsServer(configurations) : this.acceptAsClient(configurations);
      return this.params;
    }
    /**
     * Releases all resources used by the extension.
     *
     * @public
     */
    cleanup() {
      if (this._inflate) {
        this._inflate.close();
        this._inflate = null;
      }
      if (this._deflate) {
        const callback = this._deflate[kCallback];
        this._deflate.close();
        this._deflate = null;
        if (callback) {
          callback(
            new Error(
              "The deflate stream was closed while data was being processed"
            )
          );
        }
      }
    }
    /**
     *  Accept an extension negotiation offer.
     *
     * @param {Array} offers The extension negotiation offers
     * @return {Object} Accepted configuration
     * @private
     */
    acceptAsServer(offers) {
      const opts = this._options;
      const accepted = offers.find((params) => {
        if (opts.serverNoContextTakeover === false && params.server_no_context_takeover || params.server_max_window_bits && (opts.serverMaxWindowBits === false || typeof opts.serverMaxWindowBits === "number" && opts.serverMaxWindowBits > params.server_max_window_bits) || typeof opts.clientMaxWindowBits === "number" && (typeof params.client_max_window_bits === "number" ? opts.clientMaxWindowBits > params.client_max_window_bits : !params.client_max_window_bits)) {
          return false;
        }
        return true;
      });
      if (!accepted) {
        throw new Error("None of the extension offers can be accepted");
      }
      if (opts.serverNoContextTakeover) {
        accepted.server_no_context_takeover = true;
      }
      if (opts.clientNoContextTakeover) {
        accepted.client_no_context_takeover = true;
      }
      if (typeof opts.serverMaxWindowBits === "number") {
        accepted.server_max_window_bits = opts.serverMaxWindowBits;
      }
      if (typeof opts.clientMaxWindowBits === "number") {
        accepted.client_max_window_bits = opts.clientMaxWindowBits;
      } else if (accepted.client_max_window_bits === true || opts.clientMaxWindowBits === false) {
        delete accepted.client_max_window_bits;
      }
      return accepted;
    }
    /**
     * Accept the extension negotiation response.
     *
     * @param {Array} response The extension negotiation response
     * @return {Object} Accepted configuration
     * @private
     */
    acceptAsClient(response) {
      const params = response[0];
      if (this._options.clientNoContextTakeover === false && params.client_no_context_takeover) {
        throw new Error('Unexpected parameter "client_no_context_takeover"');
      }
      if (!params.client_max_window_bits) {
        if (typeof this._options.clientMaxWindowBits === "number") {
          params.client_max_window_bits = this._options.clientMaxWindowBits;
        }
      } else if (this._options.clientMaxWindowBits === false || typeof this._options.clientMaxWindowBits === "number" && params.client_max_window_bits > this._options.clientMaxWindowBits) {
        throw new Error(
          'Unexpected or invalid parameter "client_max_window_bits"'
        );
      }
      return params;
    }
    /**
     * Normalize parameters.
     *
     * @param {Array} configurations The extension negotiation offers/reponse
     * @return {Array} The offers/response with normalized parameters
     * @private
     */
    normalizeParams(configurations) {
      configurations.forEach((params) => {
        Object.keys(params).forEach((key) => {
          let value2 = params[key];
          if (value2.length > 1) {
            throw new Error(`Parameter "${key}" must have only a single value`);
          }
          value2 = value2[0];
          if (key === "client_max_window_bits") {
            if (value2 !== true) {
              const num2 = +value2;
              if (!Number.isInteger(num2) || num2 < 8 || num2 > 15) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value2}`
                );
              }
              value2 = num2;
            } else if (!this._isServer) {
              throw new TypeError(
                `Invalid value for parameter "${key}": ${value2}`
              );
            }
          } else if (key === "server_max_window_bits") {
            const num2 = +value2;
            if (!Number.isInteger(num2) || num2 < 8 || num2 > 15) {
              throw new TypeError(
                `Invalid value for parameter "${key}": ${value2}`
              );
            }
            value2 = num2;
          } else if (key === "client_no_context_takeover" || key === "server_no_context_takeover") {
            if (value2 !== true) {
              throw new TypeError(
                `Invalid value for parameter "${key}": ${value2}`
              );
            }
          } else {
            throw new Error(`Unknown parameter "${key}"`);
          }
          params[key] = value2;
        });
      });
      return configurations;
    }
    /**
     * Decompress data. Concurrency limited.
     *
     * @param {Buffer} data Compressed data
     * @param {Boolean} fin Specifies whether or not this is the last fragment
     * @param {Function} callback Callback
     * @public
     */
    decompress(data, fin, callback) {
      zlibLimiter.add((done) => {
        this._decompress(data, fin, (err, result) => {
          done();
          callback(err, result);
        });
      });
    }
    /**
     * Compress data. Concurrency limited.
     *
     * @param {(Buffer|String)} data Data to compress
     * @param {Boolean} fin Specifies whether or not this is the last fragment
     * @param {Function} callback Callback
     * @public
     */
    compress(data, fin, callback) {
      zlibLimiter.add((done) => {
        this._compress(data, fin, (err, result) => {
          done();
          callback(err, result);
        });
      });
    }
    /**
     * Decompress data.
     *
     * @param {Buffer} data Compressed data
     * @param {Boolean} fin Specifies whether or not this is the last fragment
     * @param {Function} callback Callback
     * @private
     */
    _decompress(data, fin, callback) {
      const endpoint = this._isServer ? "client" : "server";
      if (!this._inflate) {
        const key = `${endpoint}_max_window_bits`;
        const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
        this._inflate = zlib.createInflateRaw({
          ...this._options.zlibInflateOptions,
          windowBits
        });
        this._inflate[kPerMessageDeflate] = this;
        this._inflate[kTotalLength] = 0;
        this._inflate[kBuffers] = [];
        this._inflate.on("error", inflateOnError);
        this._inflate.on("data", inflateOnData);
      }
      this._inflate[kCallback] = callback;
      this._inflate.write(data);
      if (fin) this._inflate.write(TRAILER);
      this._inflate.flush(() => {
        const err = this._inflate[kError];
        if (err) {
          this._inflate.close();
          this._inflate = null;
          callback(err);
          return;
        }
        const data2 = bufferUtil2.concat(
          this._inflate[kBuffers],
          this._inflate[kTotalLength]
        );
        if (this._inflate._readableState.endEmitted) {
          this._inflate.close();
          this._inflate = null;
        } else {
          this._inflate[kTotalLength] = 0;
          this._inflate[kBuffers] = [];
          if (fin && this.params[`${endpoint}_no_context_takeover`]) {
            this._inflate.reset();
          }
        }
        callback(null, data2);
      });
    }
    /**
     * Compress data.
     *
     * @param {(Buffer|String)} data Data to compress
     * @param {Boolean} fin Specifies whether or not this is the last fragment
     * @param {Function} callback Callback
     * @private
     */
    _compress(data, fin, callback) {
      const endpoint = this._isServer ? "server" : "client";
      if (!this._deflate) {
        const key = `${endpoint}_max_window_bits`;
        const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
        this._deflate = zlib.createDeflateRaw({
          ...this._options.zlibDeflateOptions,
          windowBits
        });
        this._deflate[kTotalLength] = 0;
        this._deflate[kBuffers] = [];
        this._deflate.on("data", deflateOnData);
      }
      this._deflate[kCallback] = callback;
      this._deflate.write(data);
      this._deflate.flush(zlib.Z_SYNC_FLUSH, () => {
        if (!this._deflate) {
          return;
        }
        let data2 = bufferUtil2.concat(
          this._deflate[kBuffers],
          this._deflate[kTotalLength]
        );
        if (fin) {
          data2 = new FastBuffer(data2.buffer, data2.byteOffset, data2.length - 4);
        }
        this._deflate[kCallback] = null;
        this._deflate[kTotalLength] = 0;
        this._deflate[kBuffers] = [];
        if (fin && this.params[`${endpoint}_no_context_takeover`]) {
          this._deflate.reset();
        }
        callback(null, data2);
      });
    }
  }
  permessageDeflate = PerMessageDeflate;
  function deflateOnData(chunk) {
    this[kBuffers].push(chunk);
    this[kTotalLength] += chunk.length;
  }
  function inflateOnData(chunk) {
    this[kTotalLength] += chunk.length;
    if (this[kPerMessageDeflate]._maxPayload < 1 || this[kTotalLength] <= this[kPerMessageDeflate]._maxPayload) {
      this[kBuffers].push(chunk);
      return;
    }
    this[kError] = new RangeError("Max payload size exceeded");
    this[kError].code = "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH";
    this[kError][kStatusCode] = 1009;
    this.removeListener("data", inflateOnData);
    this.reset();
  }
  function inflateOnError(err) {
    this[kPerMessageDeflate]._inflate = null;
    if (this[kError]) {
      this[kCallback](this[kError]);
      return;
    }
    err[kStatusCode] = 1007;
    this[kCallback](err);
  }
  return permessageDeflate;
}
var validation = { exports: {} };
var hasRequiredValidation;
function requireValidation() {
  if (hasRequiredValidation) return validation.exports;
  hasRequiredValidation = 1;
  const { isUtf8 } = require$$0$3;
  const { hasBlob } = requireConstants();
  const tokenChars = [
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    // 0 - 15
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    // 16 - 31
    0,
    1,
    0,
    1,
    1,
    1,
    1,
    1,
    0,
    0,
    1,
    1,
    0,
    1,
    1,
    0,
    // 32 - 47
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    0,
    0,
    0,
    0,
    0,
    0,
    // 48 - 63
    0,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    // 64 - 79
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    0,
    0,
    0,
    1,
    1,
    // 80 - 95
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    // 96 - 111
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    1,
    0,
    1,
    0,
    1,
    0
    // 112 - 127
  ];
  function isValidStatusCode(code) {
    return code >= 1e3 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006 || code >= 3e3 && code <= 4999;
  }
  function _isValidUTF8(buf) {
    const len = buf.length;
    let i = 0;
    while (i < len) {
      if ((buf[i] & 128) === 0) {
        i++;
      } else if ((buf[i] & 224) === 192) {
        if (i + 1 === len || (buf[i + 1] & 192) !== 128 || (buf[i] & 254) === 192) {
          return false;
        }
        i += 2;
      } else if ((buf[i] & 240) === 224) {
        if (i + 2 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || buf[i] === 224 && (buf[i + 1] & 224) === 128 || // Overlong
        buf[i] === 237 && (buf[i + 1] & 224) === 160) {
          return false;
        }
        i += 3;
      } else if ((buf[i] & 248) === 240) {
        if (i + 3 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || (buf[i + 3] & 192) !== 128 || buf[i] === 240 && (buf[i + 1] & 240) === 128 || // Overlong
        buf[i] === 244 && buf[i + 1] > 143 || buf[i] > 244) {
          return false;
        }
        i += 4;
      } else {
        return false;
      }
    }
    return true;
  }
  function isBlob(value2) {
    return hasBlob && typeof value2 === "object" && typeof value2.arrayBuffer === "function" && typeof value2.type === "string" && typeof value2.stream === "function" && (value2[Symbol.toStringTag] === "Blob" || value2[Symbol.toStringTag] === "File");
  }
  validation.exports = {
    isBlob,
    isValidStatusCode,
    isValidUTF8: _isValidUTF8,
    tokenChars
  };
  if (isUtf8) {
    validation.exports.isValidUTF8 = function(buf) {
      return buf.length < 24 ? _isValidUTF8(buf) : isUtf8(buf);
    };
  } else if (!process.env.WS_NO_UTF_8_VALIDATE) {
    try {
      const isValidUTF8 = require("utf-8-validate");
      validation.exports.isValidUTF8 = function(buf) {
        return buf.length < 32 ? _isValidUTF8(buf) : isValidUTF8(buf);
      };
    } catch (e) {
    }
  }
  return validation.exports;
}
var receiver;
var hasRequiredReceiver;
function requireReceiver() {
  if (hasRequiredReceiver) return receiver;
  hasRequiredReceiver = 1;
  const { Writable } = require$$0$4;
  const PerMessageDeflate = requirePermessageDeflate();
  const {
    BINARY_TYPES,
    EMPTY_BUFFER,
    kStatusCode,
    kWebSocket
  } = requireConstants();
  const { concat, toArrayBuffer, unmask } = requireBufferUtil();
  const { isValidStatusCode, isValidUTF8 } = requireValidation();
  const FastBuffer = Buffer[Symbol.species];
  const GET_INFO = 0;
  const GET_PAYLOAD_LENGTH_16 = 1;
  const GET_PAYLOAD_LENGTH_64 = 2;
  const GET_MASK = 3;
  const GET_DATA = 4;
  const INFLATING = 5;
  const DEFER_EVENT = 6;
  class Receiver extends Writable {
    /**
     * Creates a Receiver instance.
     *
     * @param {Object} [options] Options object
     * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
     *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
     *     multiple times in the same tick
     * @param {String} [options.binaryType=nodebuffer] The type for binary data
     * @param {Object} [options.extensions] An object containing the negotiated
     *     extensions
     * @param {Boolean} [options.isServer=false] Specifies whether to operate in
     *     client or server mode
     * @param {Number} [options.maxBufferedChunks=0] The maximum number of
     *     buffered data chunks
     * @param {Number} [options.maxFragments=0] The maximum number of message
     *     fragments
     * @param {Number} [options.maxPayload=0] The maximum allowed message length
     * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
     *     not to skip UTF-8 validation for text and close messages
     */
    constructor(options = {}) {
      super();
      this._allowSynchronousEvents = options.allowSynchronousEvents !== void 0 ? options.allowSynchronousEvents : true;
      this._binaryType = options.binaryType || BINARY_TYPES[0];
      this._extensions = options.extensions || {};
      this._isServer = !!options.isServer;
      this._maxBufferedChunks = options.maxBufferedChunks | 0;
      this._maxFragments = options.maxFragments | 0;
      this._maxPayload = options.maxPayload | 0;
      this._skipUTF8Validation = !!options.skipUTF8Validation;
      this[kWebSocket] = void 0;
      this._bufferedBytes = 0;
      this._buffers = [];
      this._compressed = false;
      this._payloadLength = 0;
      this._mask = void 0;
      this._fragmented = 0;
      this._masked = false;
      this._fin = false;
      this._opcode = 0;
      this._totalPayloadLength = 0;
      this._messageLength = 0;
      this._numFragments = 0;
      this._fragments = [];
      this._errored = false;
      this._loop = false;
      this._state = GET_INFO;
    }
    /**
     * Implements `Writable.prototype._write()`.
     *
     * @param {Buffer} chunk The chunk of data to write
     * @param {String} encoding The character encoding of `chunk`
     * @param {Function} cb Callback
     * @private
     */
    _write(chunk, encoding, cb) {
      if (this._opcode === 8 && this._state == GET_INFO) return cb();
      if (this._maxBufferedChunks > 0 && this._buffers.length >= this._maxBufferedChunks) {
        cb(
          this.createError(
            RangeError,
            "Too many buffered chunks",
            false,
            1008,
            "WS_ERR_TOO_MANY_BUFFERED_PARTS"
          )
        );
        return;
      }
      this._bufferedBytes += chunk.length;
      this._buffers.push(chunk);
      this.startLoop(cb);
    }
    /**
     * Consumes `n` bytes from the buffered data.
     *
     * @param {Number} n The number of bytes to consume
     * @return {Buffer} The consumed bytes
     * @private
     */
    consume(n) {
      this._bufferedBytes -= n;
      if (n === this._buffers[0].length) return this._buffers.shift();
      if (n < this._buffers[0].length) {
        const buf = this._buffers[0];
        this._buffers[0] = new FastBuffer(
          buf.buffer,
          buf.byteOffset + n,
          buf.length - n
        );
        return new FastBuffer(buf.buffer, buf.byteOffset, n);
      }
      const dst = Buffer.allocUnsafe(n);
      do {
        const buf = this._buffers[0];
        const offset = dst.length - n;
        if (n >= buf.length) {
          dst.set(this._buffers.shift(), offset);
        } else {
          dst.set(new Uint8Array(buf.buffer, buf.byteOffset, n), offset);
          this._buffers[0] = new FastBuffer(
            buf.buffer,
            buf.byteOffset + n,
            buf.length - n
          );
        }
        n -= buf.length;
      } while (n > 0);
      return dst;
    }
    /**
     * Starts the parsing loop.
     *
     * @param {Function} cb Callback
     * @private
     */
    startLoop(cb) {
      this._loop = true;
      do {
        switch (this._state) {
          case GET_INFO:
            this.getInfo(cb);
            break;
          case GET_PAYLOAD_LENGTH_16:
            this.getPayloadLength16(cb);
            break;
          case GET_PAYLOAD_LENGTH_64:
            this.getPayloadLength64(cb);
            break;
          case GET_MASK:
            this.getMask();
            break;
          case GET_DATA:
            this.getData(cb);
            break;
          case INFLATING:
          case DEFER_EVENT:
            this._loop = false;
            return;
        }
      } while (this._loop);
      if (!this._errored) cb();
    }
    /**
     * Reads the first two bytes of a frame.
     *
     * @param {Function} cb Callback
     * @private
     */
    getInfo(cb) {
      if (this._bufferedBytes < 2) {
        this._loop = false;
        return;
      }
      const buf = this.consume(2);
      if ((buf[0] & 48) !== 0) {
        const error = this.createError(
          RangeError,
          "RSV2 and RSV3 must be clear",
          true,
          1002,
          "WS_ERR_UNEXPECTED_RSV_2_3"
        );
        cb(error);
        return;
      }
      const compressed = (buf[0] & 64) === 64;
      if (compressed && !this._extensions[PerMessageDeflate.extensionName]) {
        const error = this.createError(
          RangeError,
          "RSV1 must be clear",
          true,
          1002,
          "WS_ERR_UNEXPECTED_RSV_1"
        );
        cb(error);
        return;
      }
      this._fin = (buf[0] & 128) === 128;
      this._opcode = buf[0] & 15;
      this._payloadLength = buf[1] & 127;
      if (this._opcode === 0) {
        if (compressed) {
          const error = this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1"
          );
          cb(error);
          return;
        }
        if (!this._fragmented) {
          const error = this.createError(
            RangeError,
            "invalid opcode 0",
            true,
            1002,
            "WS_ERR_INVALID_OPCODE"
          );
          cb(error);
          return;
        }
        this._opcode = this._fragmented;
      } else if (this._opcode === 1 || this._opcode === 2) {
        if (this._fragmented) {
          const error = this.createError(
            RangeError,
            `invalid opcode ${this._opcode}`,
            true,
            1002,
            "WS_ERR_INVALID_OPCODE"
          );
          cb(error);
          return;
        }
        this._compressed = compressed;
      } else if (this._opcode > 7 && this._opcode < 11) {
        if (!this._fin) {
          const error = this.createError(
            RangeError,
            "FIN must be set",
            true,
            1002,
            "WS_ERR_EXPECTED_FIN"
          );
          cb(error);
          return;
        }
        if (compressed) {
          const error = this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1"
          );
          cb(error);
          return;
        }
        if (this._payloadLength > 125 || this._opcode === 8 && this._payloadLength === 1) {
          const error = this.createError(
            RangeError,
            `invalid payload length ${this._payloadLength}`,
            true,
            1002,
            "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH"
          );
          cb(error);
          return;
        }
      } else {
        const error = this.createError(
          RangeError,
          `invalid opcode ${this._opcode}`,
          true,
          1002,
          "WS_ERR_INVALID_OPCODE"
        );
        cb(error);
        return;
      }
      if (!this._fin && !this._fragmented) this._fragmented = this._opcode;
      this._masked = (buf[1] & 128) === 128;
      if (this._isServer) {
        if (!this._masked) {
          const error = this.createError(
            RangeError,
            "MASK must be set",
            true,
            1002,
            "WS_ERR_EXPECTED_MASK"
          );
          cb(error);
          return;
        }
      } else if (this._masked) {
        const error = this.createError(
          RangeError,
          "MASK must be clear",
          true,
          1002,
          "WS_ERR_UNEXPECTED_MASK"
        );
        cb(error);
        return;
      }
      if (this._payloadLength === 126) this._state = GET_PAYLOAD_LENGTH_16;
      else if (this._payloadLength === 127) this._state = GET_PAYLOAD_LENGTH_64;
      else this.haveLength(cb);
    }
    /**
     * Gets extended payload length (7+16).
     *
     * @param {Function} cb Callback
     * @private
     */
    getPayloadLength16(cb) {
      if (this._bufferedBytes < 2) {
        this._loop = false;
        return;
      }
      this._payloadLength = this.consume(2).readUInt16BE(0);
      this.haveLength(cb);
    }
    /**
     * Gets extended payload length (7+64).
     *
     * @param {Function} cb Callback
     * @private
     */
    getPayloadLength64(cb) {
      if (this._bufferedBytes < 8) {
        this._loop = false;
        return;
      }
      const buf = this.consume(8);
      const num2 = buf.readUInt32BE(0);
      if (num2 > Math.pow(2, 53 - 32) - 1) {
        const error = this.createError(
          RangeError,
          "Unsupported WebSocket frame: payload length > 2^53 - 1",
          false,
          1009,
          "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH"
        );
        cb(error);
        return;
      }
      this._payloadLength = num2 * Math.pow(2, 32) + buf.readUInt32BE(4);
      this.haveLength(cb);
    }
    /**
     * Payload length has been read.
     *
     * @param {Function} cb Callback
     * @private
     */
    haveLength(cb) {
      if (this._payloadLength && this._opcode < 8) {
        this._totalPayloadLength += this._payloadLength;
        if (this._totalPayloadLength > this._maxPayload && this._maxPayload > 0) {
          const error = this.createError(
            RangeError,
            "Max payload size exceeded",
            false,
            1009,
            "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
          );
          cb(error);
          return;
        }
      }
      if (this._masked) this._state = GET_MASK;
      else this._state = GET_DATA;
    }
    /**
     * Reads mask bytes.
     *
     * @private
     */
    getMask() {
      if (this._bufferedBytes < 4) {
        this._loop = false;
        return;
      }
      this._mask = this.consume(4);
      this._state = GET_DATA;
    }
    /**
     * Reads data bytes.
     *
     * @param {Function} cb Callback
     * @private
     */
    getData(cb) {
      let data = EMPTY_BUFFER;
      if (this._payloadLength) {
        if (this._bufferedBytes < this._payloadLength) {
          this._loop = false;
          return;
        }
        data = this.consume(this._payloadLength);
        if (this._masked && (this._mask[0] | this._mask[1] | this._mask[2] | this._mask[3]) !== 0) {
          unmask(data, this._mask);
        }
      }
      if (this._opcode > 7) {
        this.controlMessage(data, cb);
        return;
      }
      if (this._maxFragments > 0 && ++this._numFragments > this._maxFragments) {
        const error = this.createError(
          RangeError,
          "Too many message fragments",
          false,
          1008,
          "WS_ERR_TOO_MANY_BUFFERED_PARTS"
        );
        cb(error);
        return;
      }
      if (this._compressed) {
        this._state = INFLATING;
        this.decompress(data, cb);
        return;
      }
      if (data.length) {
        this._messageLength = this._totalPayloadLength;
        this._fragments.push(data);
      }
      this.dataMessage(cb);
    }
    /**
     * Decompresses data.
     *
     * @param {Buffer} data Compressed data
     * @param {Function} cb Callback
     * @private
     */
    decompress(data, cb) {
      const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
      perMessageDeflate.decompress(data, this._fin, (err, buf) => {
        if (err) return cb(err);
        if (buf.length) {
          this._messageLength += buf.length;
          if (this._messageLength > this._maxPayload && this._maxPayload > 0) {
            const error = this.createError(
              RangeError,
              "Max payload size exceeded",
              false,
              1009,
              "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
            );
            cb(error);
            return;
          }
          this._fragments.push(buf);
        }
        this.dataMessage(cb);
        if (this._state === GET_INFO) this.startLoop(cb);
      });
    }
    /**
     * Handles a data message.
     *
     * @param {Function} cb Callback
     * @private
     */
    dataMessage(cb) {
      if (!this._fin) {
        this._state = GET_INFO;
        return;
      }
      const messageLength = this._messageLength;
      const fragments = this._fragments;
      this._totalPayloadLength = 0;
      this._messageLength = 0;
      this._fragmented = 0;
      this._numFragments = 0;
      this._fragments = [];
      if (this._opcode === 2) {
        let data;
        if (this._binaryType === "nodebuffer") {
          data = concat(fragments, messageLength);
        } else if (this._binaryType === "arraybuffer") {
          data = toArrayBuffer(concat(fragments, messageLength));
        } else if (this._binaryType === "blob") {
          data = new Blob(fragments);
        } else {
          data = fragments;
        }
        if (this._allowSynchronousEvents) {
          this.emit("message", data, true);
          this._state = GET_INFO;
        } else {
          this._state = DEFER_EVENT;
          setImmediate(() => {
            this.emit("message", data, true);
            this._state = GET_INFO;
            this.startLoop(cb);
          });
        }
      } else {
        const buf = concat(fragments, messageLength);
        if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
          const error = this.createError(
            Error,
            "invalid UTF-8 sequence",
            true,
            1007,
            "WS_ERR_INVALID_UTF8"
          );
          cb(error);
          return;
        }
        if (this._state === INFLATING || this._allowSynchronousEvents) {
          this.emit("message", buf, false);
          this._state = GET_INFO;
        } else {
          this._state = DEFER_EVENT;
          setImmediate(() => {
            this.emit("message", buf, false);
            this._state = GET_INFO;
            this.startLoop(cb);
          });
        }
      }
    }
    /**
     * Handles a control message.
     *
     * @param {Buffer} data Data to handle
     * @return {(Error|RangeError|undefined)} A possible error
     * @private
     */
    controlMessage(data, cb) {
      if (this._opcode === 8) {
        if (data.length === 0) {
          this._loop = false;
          this.emit("conclude", 1005, EMPTY_BUFFER);
          this.end();
        } else {
          const code = data.readUInt16BE(0);
          if (!isValidStatusCode(code)) {
            const error = this.createError(
              RangeError,
              `invalid status code ${code}`,
              true,
              1002,
              "WS_ERR_INVALID_CLOSE_CODE"
            );
            cb(error);
            return;
          }
          const buf = new FastBuffer(
            data.buffer,
            data.byteOffset + 2,
            data.length - 2
          );
          if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
            const error = this.createError(
              Error,
              "invalid UTF-8 sequence",
              true,
              1007,
              "WS_ERR_INVALID_UTF8"
            );
            cb(error);
            return;
          }
          this._loop = false;
          this.emit("conclude", code, buf);
          this.end();
        }
        this._state = GET_INFO;
        return;
      }
      if (this._allowSynchronousEvents) {
        this.emit(this._opcode === 9 ? "ping" : "pong", data);
        this._state = GET_INFO;
      } else {
        this._state = DEFER_EVENT;
        setImmediate(() => {
          this.emit(this._opcode === 9 ? "ping" : "pong", data);
          this._state = GET_INFO;
          this.startLoop(cb);
        });
      }
    }
    /**
     * Builds an error object.
     *
     * @param {function(new:Error|RangeError)} ErrorCtor The error constructor
     * @param {String} message The error message
     * @param {Boolean} prefix Specifies whether or not to add a default prefix to
     *     `message`
     * @param {Number} statusCode The status code
     * @param {String} errorCode The exposed error code
     * @return {(Error|RangeError)} The error
     * @private
     */
    createError(ErrorCtor, message, prefix, statusCode, errorCode) {
      this._loop = false;
      this._errored = true;
      const err = new ErrorCtor(
        prefix ? `Invalid WebSocket frame: ${message}` : message
      );
      Error.captureStackTrace(err, this.createError);
      err.code = errorCode;
      err[kStatusCode] = statusCode;
      return err;
    }
  }
  receiver = Receiver;
  return receiver;
}
var sender;
var hasRequiredSender;
function requireSender() {
  if (hasRequiredSender) return sender;
  hasRequiredSender = 1;
  const { Duplex } = require$$0$4;
  const { randomFillSync } = require$$1$3;
  const {
    types: { isUint8Array }
  } = require$$1$2;
  const PerMessageDeflate = requirePermessageDeflate();
  const { EMPTY_BUFFER, kWebSocket, NOOP } = requireConstants();
  const { isBlob, isValidStatusCode } = requireValidation();
  const { mask: applyMask, toBuffer: toBuffer2 } = requireBufferUtil();
  const kByteLength = Symbol("kByteLength");
  const maskBuffer = Buffer.alloc(4);
  const RANDOM_POOL_SIZE = 8 * 1024;
  let randomPool;
  let randomPoolPointer = RANDOM_POOL_SIZE;
  const DEFAULT = 0;
  const DEFLATING = 1;
  const GET_BLOB_DATA = 2;
  class Sender {
    /**
     * Creates a Sender instance.
     *
     * @param {Duplex} socket The connection socket
     * @param {Object} [extensions] An object containing the negotiated extensions
     * @param {Function} [generateMask] The function used to generate the masking
     *     key
     */
    constructor(socket, extensions, generateMask) {
      this._extensions = extensions || {};
      if (generateMask) {
        this._generateMask = generateMask;
        this._maskBuffer = Buffer.alloc(4);
      }
      this._socket = socket;
      this._firstFragment = true;
      this._compress = false;
      this._bufferedBytes = 0;
      this._queue = [];
      this._state = DEFAULT;
      this.onerror = NOOP;
      this[kWebSocket] = void 0;
    }
    /**
     * Frames a piece of data according to the HyBi WebSocket protocol.
     *
     * @param {(Buffer|String)} data The data to frame
     * @param {Object} options Options object
     * @param {Boolean} [options.fin=false] Specifies whether or not to set the
     *     FIN bit
     * @param {Function} [options.generateMask] The function used to generate the
     *     masking key
     * @param {Boolean} [options.mask=false] Specifies whether or not to mask
     *     `data`
     * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
     *     key
     * @param {Number} options.opcode The opcode
     * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
     *     modified
     * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
     *     RSV1 bit
     * @return {(Buffer|String)[]} The framed data
     * @public
     */
    static frame(data, options) {
      let mask;
      let merge = false;
      let offset = 2;
      let skipMasking = false;
      if (options.mask) {
        mask = options.maskBuffer || maskBuffer;
        if (options.generateMask) {
          options.generateMask(mask);
        } else {
          if (randomPoolPointer === RANDOM_POOL_SIZE) {
            if (randomPool === void 0) {
              randomPool = Buffer.alloc(RANDOM_POOL_SIZE);
            }
            randomFillSync(randomPool, 0, RANDOM_POOL_SIZE);
            randomPoolPointer = 0;
          }
          mask[0] = randomPool[randomPoolPointer++];
          mask[1] = randomPool[randomPoolPointer++];
          mask[2] = randomPool[randomPoolPointer++];
          mask[3] = randomPool[randomPoolPointer++];
        }
        skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
        offset = 6;
      }
      let dataLength;
      if (typeof data === "string") {
        if ((!options.mask || skipMasking) && options[kByteLength] !== void 0) {
          dataLength = options[kByteLength];
        } else {
          data = Buffer.from(data);
          dataLength = data.length;
        }
      } else {
        dataLength = data.length;
        merge = options.mask && options.readOnly && !skipMasking;
      }
      let payloadLength = dataLength;
      if (dataLength >= 65536) {
        offset += 8;
        payloadLength = 127;
      } else if (dataLength > 125) {
        offset += 2;
        payloadLength = 126;
      }
      const target = Buffer.allocUnsafe(merge ? dataLength + offset : offset);
      target[0] = options.fin ? options.opcode | 128 : options.opcode;
      if (options.rsv1) target[0] |= 64;
      target[1] = payloadLength;
      if (payloadLength === 126) {
        target.writeUInt16BE(dataLength, 2);
      } else if (payloadLength === 127) {
        target[2] = target[3] = 0;
        target.writeUIntBE(dataLength, 4, 6);
      }
      if (!options.mask) return [target, data];
      target[1] |= 128;
      target[offset - 4] = mask[0];
      target[offset - 3] = mask[1];
      target[offset - 2] = mask[2];
      target[offset - 1] = mask[3];
      if (skipMasking) return [target, data];
      if (merge) {
        applyMask(data, mask, target, offset, dataLength);
        return [target];
      }
      applyMask(data, mask, data, 0, dataLength);
      return [target, data];
    }
    /**
     * Sends a close message to the other peer.
     *
     * @param {Number} [code] The status code component of the body
     * @param {(String|Buffer)} [data] The message component of the body
     * @param {Boolean} [mask=false] Specifies whether or not to mask the message
     * @param {Function} [cb] Callback
     * @public
     */
    close(code, data, mask, cb) {
      let buf;
      if (code === void 0) {
        buf = EMPTY_BUFFER;
      } else if (typeof code !== "number" || !isValidStatusCode(code)) {
        throw new TypeError("First argument must be a valid error code number");
      } else if (data === void 0 || !data.length) {
        buf = Buffer.allocUnsafe(2);
        buf.writeUInt16BE(code, 0);
      } else {
        const length = Buffer.byteLength(data);
        if (length > 123) {
          throw new RangeError("The message must not be greater than 123 bytes");
        }
        buf = Buffer.allocUnsafe(2 + length);
        buf.writeUInt16BE(code, 0);
        if (typeof data === "string") {
          buf.write(data, 2);
        } else if (isUint8Array(data)) {
          buf.set(data, 2);
        } else {
          throw new TypeError("Second argument must be a string or a Uint8Array");
        }
      }
      const options = {
        [kByteLength]: buf.length,
        fin: true,
        generateMask: this._generateMask,
        mask,
        maskBuffer: this._maskBuffer,
        opcode: 8,
        readOnly: false,
        rsv1: false
      };
      if (this._state !== DEFAULT) {
        this.enqueue([this.dispatch, buf, false, options, cb]);
      } else {
        this.sendFrame(Sender.frame(buf, options), cb);
      }
    }
    /**
     * Sends a ping message to the other peer.
     *
     * @param {*} data The message to send
     * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
     * @param {Function} [cb] Callback
     * @public
     */
    ping(data, mask, cb) {
      let byteLength2;
      let readOnly;
      if (typeof data === "string") {
        byteLength2 = Buffer.byteLength(data);
        readOnly = false;
      } else if (isBlob(data)) {
        byteLength2 = data.size;
        readOnly = false;
      } else {
        data = toBuffer2(data);
        byteLength2 = data.length;
        readOnly = toBuffer2.readOnly;
      }
      if (byteLength2 > 125) {
        throw new RangeError("The data size must not be greater than 125 bytes");
      }
      const options = {
        [kByteLength]: byteLength2,
        fin: true,
        generateMask: this._generateMask,
        mask,
        maskBuffer: this._maskBuffer,
        opcode: 9,
        readOnly,
        rsv1: false
      };
      if (isBlob(data)) {
        if (this._state !== DEFAULT) {
          this.enqueue([this.getBlobData, data, false, options, cb]);
        } else {
          this.getBlobData(data, false, options, cb);
        }
      } else if (this._state !== DEFAULT) {
        this.enqueue([this.dispatch, data, false, options, cb]);
      } else {
        this.sendFrame(Sender.frame(data, options), cb);
      }
    }
    /**
     * Sends a pong message to the other peer.
     *
     * @param {*} data The message to send
     * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
     * @param {Function} [cb] Callback
     * @public
     */
    pong(data, mask, cb) {
      let byteLength2;
      let readOnly;
      if (typeof data === "string") {
        byteLength2 = Buffer.byteLength(data);
        readOnly = false;
      } else if (isBlob(data)) {
        byteLength2 = data.size;
        readOnly = false;
      } else {
        data = toBuffer2(data);
        byteLength2 = data.length;
        readOnly = toBuffer2.readOnly;
      }
      if (byteLength2 > 125) {
        throw new RangeError("The data size must not be greater than 125 bytes");
      }
      const options = {
        [kByteLength]: byteLength2,
        fin: true,
        generateMask: this._generateMask,
        mask,
        maskBuffer: this._maskBuffer,
        opcode: 10,
        readOnly,
        rsv1: false
      };
      if (isBlob(data)) {
        if (this._state !== DEFAULT) {
          this.enqueue([this.getBlobData, data, false, options, cb]);
        } else {
          this.getBlobData(data, false, options, cb);
        }
      } else if (this._state !== DEFAULT) {
        this.enqueue([this.dispatch, data, false, options, cb]);
      } else {
        this.sendFrame(Sender.frame(data, options), cb);
      }
    }
    /**
     * Sends a data message to the other peer.
     *
     * @param {*} data The message to send
     * @param {Object} options Options object
     * @param {Boolean} [options.binary=false] Specifies whether `data` is binary
     *     or text
     * @param {Boolean} [options.compress=false] Specifies whether or not to
     *     compress `data`
     * @param {Boolean} [options.fin=false] Specifies whether the fragment is the
     *     last one
     * @param {Boolean} [options.mask=false] Specifies whether or not to mask
     *     `data`
     * @param {Function} [cb] Callback
     * @public
     */
    send(data, options, cb) {
      const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
      let opcode = options.binary ? 2 : 1;
      let rsv1 = options.compress;
      let byteLength2;
      let readOnly;
      if (typeof data === "string") {
        byteLength2 = Buffer.byteLength(data);
        readOnly = false;
      } else if (isBlob(data)) {
        byteLength2 = data.size;
        readOnly = false;
      } else {
        data = toBuffer2(data);
        byteLength2 = data.length;
        readOnly = toBuffer2.readOnly;
      }
      if (this._firstFragment) {
        this._firstFragment = false;
        if (rsv1 && perMessageDeflate && perMessageDeflate.params[perMessageDeflate._isServer ? "server_no_context_takeover" : "client_no_context_takeover"]) {
          rsv1 = byteLength2 >= perMessageDeflate._threshold;
        }
        this._compress = rsv1;
      } else {
        rsv1 = false;
        opcode = 0;
      }
      if (options.fin) this._firstFragment = true;
      const opts = {
        [kByteLength]: byteLength2,
        fin: options.fin,
        generateMask: this._generateMask,
        mask: options.mask,
        maskBuffer: this._maskBuffer,
        opcode,
        readOnly,
        rsv1
      };
      if (isBlob(data)) {
        if (this._state !== DEFAULT) {
          this.enqueue([this.getBlobData, data, this._compress, opts, cb]);
        } else {
          this.getBlobData(data, this._compress, opts, cb);
        }
      } else if (this._state !== DEFAULT) {
        this.enqueue([this.dispatch, data, this._compress, opts, cb]);
      } else {
        this.dispatch(data, this._compress, opts, cb);
      }
    }
    /**
     * Gets the contents of a blob as binary data.
     *
     * @param {Blob} blob The blob
     * @param {Boolean} [compress=false] Specifies whether or not to compress
     *     the data
     * @param {Object} options Options object
     * @param {Boolean} [options.fin=false] Specifies whether or not to set the
     *     FIN bit
     * @param {Function} [options.generateMask] The function used to generate the
     *     masking key
     * @param {Boolean} [options.mask=false] Specifies whether or not to mask
     *     `data`
     * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
     *     key
     * @param {Number} options.opcode The opcode
     * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
     *     modified
     * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
     *     RSV1 bit
     * @param {Function} [cb] Callback
     * @private
     */
    getBlobData(blob, compress, options, cb) {
      this._bufferedBytes += options[kByteLength];
      this._state = GET_BLOB_DATA;
      blob.arrayBuffer().then((arrayBuffer) => {
        if (this._socket.destroyed) {
          const err = new Error(
            "The socket was closed while the blob was being read"
          );
          process.nextTick(callCallbacks, this, err, cb);
          return;
        }
        this._bufferedBytes -= options[kByteLength];
        const data = toBuffer2(arrayBuffer);
        if (!compress) {
          this._state = DEFAULT;
          this.sendFrame(Sender.frame(data, options), cb);
          this.dequeue();
        } else {
          this.dispatch(data, compress, options, cb);
        }
      }).catch((err) => {
        process.nextTick(onError, this, err, cb);
      });
    }
    /**
     * Dispatches a message.
     *
     * @param {(Buffer|String)} data The message to send
     * @param {Boolean} [compress=false] Specifies whether or not to compress
     *     `data`
     * @param {Object} options Options object
     * @param {Boolean} [options.fin=false] Specifies whether or not to set the
     *     FIN bit
     * @param {Function} [options.generateMask] The function used to generate the
     *     masking key
     * @param {Boolean} [options.mask=false] Specifies whether or not to mask
     *     `data`
     * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
     *     key
     * @param {Number} options.opcode The opcode
     * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
     *     modified
     * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
     *     RSV1 bit
     * @param {Function} [cb] Callback
     * @private
     */
    dispatch(data, compress, options, cb) {
      if (!compress) {
        this.sendFrame(Sender.frame(data, options), cb);
        return;
      }
      const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
      this._bufferedBytes += options[kByteLength];
      this._state = DEFLATING;
      perMessageDeflate.compress(data, options.fin, (_, buf) => {
        if (this._socket.destroyed) {
          const err = new Error(
            "The socket was closed while data was being compressed"
          );
          callCallbacks(this, err, cb);
          return;
        }
        this._bufferedBytes -= options[kByteLength];
        this._state = DEFAULT;
        options.readOnly = false;
        this.sendFrame(Sender.frame(buf, options), cb);
        this.dequeue();
      });
    }
    /**
     * Executes queued send operations.
     *
     * @private
     */
    dequeue() {
      while (this._state === DEFAULT && this._queue.length) {
        const params = this._queue.shift();
        this._bufferedBytes -= params[3][kByteLength];
        Reflect.apply(params[0], this, params.slice(1));
      }
    }
    /**
     * Enqueues a send operation.
     *
     * @param {Array} params Send operation parameters.
     * @private
     */
    enqueue(params) {
      this._bufferedBytes += params[3][kByteLength];
      this._queue.push(params);
    }
    /**
     * Sends a frame.
     *
     * @param {(Buffer | String)[]} list The frame to send
     * @param {Function} [cb] Callback
     * @private
     */
    sendFrame(list, cb) {
      if (list.length === 2) {
        this._socket.cork();
        this._socket.write(list[0]);
        this._socket.write(list[1], cb);
        this._socket.uncork();
      } else {
        this._socket.write(list[0], cb);
      }
    }
  }
  sender = Sender;
  function callCallbacks(sender2, err, cb) {
    if (typeof cb === "function") cb(err);
    for (let i = 0; i < sender2._queue.length; i++) {
      const params = sender2._queue[i];
      const callback = params[params.length - 1];
      if (typeof callback === "function") callback(err);
    }
  }
  function onError(sender2, err, cb) {
    callCallbacks(sender2, err, cb);
    sender2.onerror(err);
  }
  return sender;
}
var eventTarget;
var hasRequiredEventTarget;
function requireEventTarget() {
  if (hasRequiredEventTarget) return eventTarget;
  hasRequiredEventTarget = 1;
  const { kForOnEventAttribute, kListener } = requireConstants();
  const kCode = Symbol("kCode");
  const kData = Symbol("kData");
  const kError = Symbol("kError");
  const kMessage = Symbol("kMessage");
  const kReason = Symbol("kReason");
  const kTarget = Symbol("kTarget");
  const kType = Symbol("kType");
  const kWasClean = Symbol("kWasClean");
  class Event {
    /**
     * Create a new `Event`.
     *
     * @param {String} type The name of the event
     * @throws {TypeError} If the `type` argument is not specified
     */
    constructor(type) {
      this[kTarget] = null;
      this[kType] = type;
    }
    /**
     * @type {*}
     */
    get target() {
      return this[kTarget];
    }
    /**
     * @type {String}
     */
    get type() {
      return this[kType];
    }
  }
  Object.defineProperty(Event.prototype, "target", { enumerable: true });
  Object.defineProperty(Event.prototype, "type", { enumerable: true });
  class CloseEvent extends Event {
    /**
     * Create a new `CloseEvent`.
     *
     * @param {String} type The name of the event
     * @param {Object} [options] A dictionary object that allows for setting
     *     attributes via object members of the same name
     * @param {Number} [options.code=0] The status code explaining why the
     *     connection was closed
     * @param {String} [options.reason=''] A human-readable string explaining why
     *     the connection was closed
     * @param {Boolean} [options.wasClean=false] Indicates whether or not the
     *     connection was cleanly closed
     */
    constructor(type, options = {}) {
      super(type);
      this[kCode] = options.code === void 0 ? 0 : options.code;
      this[kReason] = options.reason === void 0 ? "" : options.reason;
      this[kWasClean] = options.wasClean === void 0 ? false : options.wasClean;
    }
    /**
     * @type {Number}
     */
    get code() {
      return this[kCode];
    }
    /**
     * @type {String}
     */
    get reason() {
      return this[kReason];
    }
    /**
     * @type {Boolean}
     */
    get wasClean() {
      return this[kWasClean];
    }
  }
  Object.defineProperty(CloseEvent.prototype, "code", { enumerable: true });
  Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: true });
  Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: true });
  class ErrorEvent extends Event {
    /**
     * Create a new `ErrorEvent`.
     *
     * @param {String} type The name of the event
     * @param {Object} [options] A dictionary object that allows for setting
     *     attributes via object members of the same name
     * @param {*} [options.error=null] The error that generated this event
     * @param {String} [options.message=''] The error message
     */
    constructor(type, options = {}) {
      super(type);
      this[kError] = options.error === void 0 ? null : options.error;
      this[kMessage] = options.message === void 0 ? "" : options.message;
    }
    /**
     * @type {*}
     */
    get error() {
      return this[kError];
    }
    /**
     * @type {String}
     */
    get message() {
      return this[kMessage];
    }
  }
  Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: true });
  Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: true });
  class MessageEvent extends Event {
    /**
     * Create a new `MessageEvent`.
     *
     * @param {String} type The name of the event
     * @param {Object} [options] A dictionary object that allows for setting
     *     attributes via object members of the same name
     * @param {*} [options.data=null] The message content
     */
    constructor(type, options = {}) {
      super(type);
      this[kData] = options.data === void 0 ? null : options.data;
    }
    /**
     * @type {*}
     */
    get data() {
      return this[kData];
    }
  }
  Object.defineProperty(MessageEvent.prototype, "data", { enumerable: true });
  const EventTarget = {
    /**
     * Register an event listener.
     *
     * @param {String} type A string representing the event type to listen for
     * @param {(Function|Object)} handler The listener to add
     * @param {Object} [options] An options object specifies characteristics about
     *     the event listener
     * @param {Boolean} [options.once=false] A `Boolean` indicating that the
     *     listener should be invoked at most once after being added. If `true`,
     *     the listener would be automatically removed when invoked.
     * @public
     */
    addEventListener(type, handler, options = {}) {
      for (const listener of this.listeners(type)) {
        if (!options[kForOnEventAttribute] && listener[kListener] === handler && !listener[kForOnEventAttribute]) {
          return;
        }
      }
      let wrapper;
      if (type === "message") {
        wrapper = function onMessage(data, isBinary2) {
          const event = new MessageEvent("message", {
            data: isBinary2 ? data : data.toString()
          });
          event[kTarget] = this;
          callListener(handler, this, event);
        };
      } else if (type === "close") {
        wrapper = function onClose(code, message) {
          const event = new CloseEvent("close", {
            code,
            reason: message.toString(),
            wasClean: this._closeFrameReceived && this._closeFrameSent
          });
          event[kTarget] = this;
          callListener(handler, this, event);
        };
      } else if (type === "error") {
        wrapper = function onError(error) {
          const event = new ErrorEvent("error", {
            error,
            message: error.message
          });
          event[kTarget] = this;
          callListener(handler, this, event);
        };
      } else if (type === "open") {
        wrapper = function onOpen() {
          const event = new Event("open");
          event[kTarget] = this;
          callListener(handler, this, event);
        };
      } else {
        return;
      }
      wrapper[kForOnEventAttribute] = !!options[kForOnEventAttribute];
      wrapper[kListener] = handler;
      if (options.once) {
        this.once(type, wrapper);
      } else {
        this.on(type, wrapper);
      }
    },
    /**
     * Remove an event listener.
     *
     * @param {String} type A string representing the event type to remove
     * @param {(Function|Object)} handler The listener to remove
     * @public
     */
    removeEventListener(type, handler) {
      for (const listener of this.listeners(type)) {
        if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
          this.removeListener(type, listener);
          break;
        }
      }
    }
  };
  eventTarget = {
    CloseEvent,
    ErrorEvent,
    Event,
    EventTarget,
    MessageEvent
  };
  function callListener(listener, thisArg, event) {
    if (typeof listener === "object" && listener.handleEvent) {
      listener.handleEvent.call(listener, event);
    } else {
      listener.call(thisArg, event);
    }
  }
  return eventTarget;
}
var extension;
var hasRequiredExtension;
function requireExtension() {
  if (hasRequiredExtension) return extension;
  hasRequiredExtension = 1;
  const { tokenChars } = requireValidation();
  function push(dest, name, elem) {
    if (dest[name] === void 0) dest[name] = [elem];
    else dest[name].push(elem);
  }
  function parse2(header) {
    const offers = /* @__PURE__ */ Object.create(null);
    let params = /* @__PURE__ */ Object.create(null);
    let mustUnescape = false;
    let isEscaping = false;
    let inQuotes = false;
    let extensionName;
    let paramName;
    let start2 = -1;
    let code = -1;
    let end = -1;
    let i = 0;
    for (; i < header.length; i++) {
      code = header.charCodeAt(i);
      if (extensionName === void 0) {
        if (end === -1 && tokenChars[code] === 1) {
          if (start2 === -1) start2 = i;
        } else if (i !== 0 && (code === 32 || code === 9)) {
          if (end === -1 && start2 !== -1) end = i;
        } else if (code === 59 || code === 44) {
          if (start2 === -1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (end === -1) end = i;
          const name = header.slice(start2, end);
          if (code === 44) {
            push(offers, name, params);
            params = /* @__PURE__ */ Object.create(null);
          } else {
            extensionName = name;
          }
          start2 = end = -1;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      } else if (paramName === void 0) {
        if (end === -1 && tokenChars[code] === 1) {
          if (start2 === -1) start2 = i;
        } else if (code === 32 || code === 9) {
          if (end === -1 && start2 !== -1) end = i;
        } else if (code === 59 || code === 44) {
          if (start2 === -1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (end === -1) end = i;
          push(params, header.slice(start2, end), true);
          if (code === 44) {
            push(offers, extensionName, params);
            params = /* @__PURE__ */ Object.create(null);
            extensionName = void 0;
          }
          start2 = end = -1;
        } else if (code === 61 && start2 !== -1 && end === -1) {
          paramName = header.slice(start2, i);
          start2 = end = -1;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      } else {
        if (isEscaping) {
          if (tokenChars[code] !== 1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (start2 === -1) start2 = i;
          else if (!mustUnescape) mustUnescape = true;
          isEscaping = false;
        } else if (inQuotes) {
          if (tokenChars[code] === 1) {
            if (start2 === -1) start2 = i;
          } else if (code === 34 && start2 !== -1) {
            inQuotes = false;
            end = i;
          } else if (code === 92) {
            isEscaping = true;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else if (code === 34 && header.charCodeAt(i - 1) === 61) {
          inQuotes = true;
        } else if (end === -1 && tokenChars[code] === 1) {
          if (start2 === -1) start2 = i;
        } else if (start2 !== -1 && (code === 32 || code === 9)) {
          if (end === -1) end = i;
        } else if (code === 59 || code === 44) {
          if (start2 === -1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (end === -1) end = i;
          let value2 = header.slice(start2, end);
          if (mustUnescape) {
            value2 = value2.replace(/\\/g, "");
            mustUnescape = false;
          }
          push(params, paramName, value2);
          if (code === 44) {
            push(offers, extensionName, params);
            params = /* @__PURE__ */ Object.create(null);
            extensionName = void 0;
          }
          paramName = void 0;
          start2 = end = -1;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      }
    }
    if (start2 === -1 || inQuotes || code === 32 || code === 9) {
      throw new SyntaxError("Unexpected end of input");
    }
    if (end === -1) end = i;
    const token = header.slice(start2, end);
    if (extensionName === void 0) {
      push(offers, token, params);
    } else {
      if (paramName === void 0) {
        push(params, token, true);
      } else if (mustUnescape) {
        push(params, paramName, token.replace(/\\/g, ""));
      } else {
        push(params, paramName, token);
      }
      push(offers, extensionName, params);
    }
    return offers;
  }
  function format(extensions) {
    return Object.keys(extensions).map((extension2) => {
      let configurations = extensions[extension2];
      if (!Array.isArray(configurations)) configurations = [configurations];
      return configurations.map((params) => {
        return [extension2].concat(
          Object.keys(params).map((k) => {
            let values = params[k];
            if (!Array.isArray(values)) values = [values];
            return values.map((v) => v === true ? k : `${k}=${v}`).join("; ");
          })
        ).join("; ");
      }).join(", ");
    }).join(", ");
  }
  extension = { format, parse: parse2 };
  return extension;
}
var websocket;
var hasRequiredWebsocket;
function requireWebsocket() {
  if (hasRequiredWebsocket) return websocket;
  hasRequiredWebsocket = 1;
  const EventEmitter = require$$0$5;
  const https = require$$4;
  const http = require$$3;
  const net = require$$3$1;
  const tls = require$$4$1;
  const { randomBytes, createHash } = require$$1$3;
  const { Duplex, Readable } = require$$0$4;
  const { URL: URL2 } = require$$1;
  const PerMessageDeflate = requirePermessageDeflate();
  const Receiver = requireReceiver();
  const Sender = requireSender();
  const { isBlob } = requireValidation();
  const {
    BINARY_TYPES,
    CLOSE_TIMEOUT,
    EMPTY_BUFFER,
    GUID,
    kForOnEventAttribute,
    kListener,
    kStatusCode,
    kWebSocket,
    NOOP
  } = requireConstants();
  const {
    EventTarget: { addEventListener: addEventListener2, removeEventListener: removeEventListener2 }
  } = requireEventTarget();
  const { format, parse: parse2 } = requireExtension();
  const { toBuffer: toBuffer2 } = requireBufferUtil();
  const kAborted = Symbol("kAborted");
  const protocolVersions = [8, 13];
  const readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
  const subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/;
  class WebSocket2 extends EventEmitter {
    /**
     * Create a new `WebSocket`.
     *
     * @param {(String|URL)} address The URL to which to connect
     * @param {(String|String[])} [protocols] The subprotocols
     * @param {Object} [options] Connection options
     */
    constructor(address, protocols, options) {
      super();
      this._binaryType = BINARY_TYPES[0];
      this._closeCode = 1006;
      this._closeFrameReceived = false;
      this._closeFrameSent = false;
      this._closeMessage = EMPTY_BUFFER;
      this._closeTimer = null;
      this._errorEmitted = false;
      this._extensions = {};
      this._paused = false;
      this._protocol = "";
      this._readyState = WebSocket2.CONNECTING;
      this._receiver = null;
      this._sender = null;
      this._socket = null;
      if (address !== null) {
        this._bufferedAmount = 0;
        this._isServer = false;
        this._redirects = 0;
        if (protocols === void 0) {
          protocols = [];
        } else if (!Array.isArray(protocols)) {
          if (typeof protocols === "object" && protocols !== null) {
            options = protocols;
            protocols = [];
          } else {
            protocols = [protocols];
          }
        }
        initAsClient(this, address, protocols, options);
      } else {
        this._autoPong = options.autoPong;
        this._closeTimeout = options.closeTimeout;
        this._isServer = true;
      }
    }
    /**
     * For historical reasons, the custom "nodebuffer" type is used by the default
     * instead of "blob".
     *
     * @type {String}
     */
    get binaryType() {
      return this._binaryType;
    }
    set binaryType(type) {
      if (!BINARY_TYPES.includes(type)) return;
      this._binaryType = type;
      if (this._receiver) this._receiver._binaryType = type;
    }
    /**
     * @type {Number}
     */
    get bufferedAmount() {
      if (!this._socket) return this._bufferedAmount;
      return this._socket._writableState.length + this._sender._bufferedBytes;
    }
    /**
     * @type {String}
     */
    get extensions() {
      return Object.keys(this._extensions).join();
    }
    /**
     * @type {Boolean}
     */
    get isPaused() {
      return this._paused;
    }
    /**
     * @type {Function}
     */
    /* istanbul ignore next */
    get onclose() {
      return null;
    }
    /**
     * @type {Function}
     */
    /* istanbul ignore next */
    get onerror() {
      return null;
    }
    /**
     * @type {Function}
     */
    /* istanbul ignore next */
    get onopen() {
      return null;
    }
    /**
     * @type {Function}
     */
    /* istanbul ignore next */
    get onmessage() {
      return null;
    }
    /**
     * @type {String}
     */
    get protocol() {
      return this._protocol;
    }
    /**
     * @type {Number}
     */
    get readyState() {
      return this._readyState;
    }
    /**
     * @type {String}
     */
    get url() {
      return this._url;
    }
    /**
     * Set up the socket and the internal resources.
     *
     * @param {Duplex} socket The network socket between the server and client
     * @param {Buffer} head The first packet of the upgraded stream
     * @param {Object} options Options object
     * @param {Boolean} [options.allowSynchronousEvents=false] Specifies whether
     *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
     *     multiple times in the same tick
     * @param {Function} [options.generateMask] The function used to generate the
     *     masking key
     * @param {Number} [options.maxBufferedChunks=0] The maximum number of
     *     buffered data chunks
     * @param {Number} [options.maxFragments=0] The maximum number of message
     *     fragments
     * @param {Number} [options.maxPayload=0] The maximum allowed message size
     * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
     *     not to skip UTF-8 validation for text and close messages
     * @private
     */
    setSocket(socket, head, options) {
      const receiver2 = new Receiver({
        allowSynchronousEvents: options.allowSynchronousEvents,
        binaryType: this.binaryType,
        extensions: this._extensions,
        isServer: this._isServer,
        maxBufferedChunks: options.maxBufferedChunks,
        maxFragments: options.maxFragments,
        maxPayload: options.maxPayload,
        skipUTF8Validation: options.skipUTF8Validation
      });
      const sender2 = new Sender(socket, this._extensions, options.generateMask);
      this._receiver = receiver2;
      this._sender = sender2;
      this._socket = socket;
      receiver2[kWebSocket] = this;
      sender2[kWebSocket] = this;
      socket[kWebSocket] = this;
      receiver2.on("conclude", receiverOnConclude);
      receiver2.on("drain", receiverOnDrain);
      receiver2.on("error", receiverOnError);
      receiver2.on("message", receiverOnMessage);
      receiver2.on("ping", receiverOnPing);
      receiver2.on("pong", receiverOnPong);
      sender2.onerror = senderOnError;
      if (socket.setTimeout) socket.setTimeout(0);
      if (socket.setNoDelay) socket.setNoDelay();
      if (head.length > 0) socket.unshift(head);
      socket.on("close", socketOnClose);
      socket.on("data", socketOnData);
      socket.on("end", socketOnEnd);
      socket.on("error", socketOnError);
      this._readyState = WebSocket2.OPEN;
      this.emit("open");
    }
    /**
     * Emit the `'close'` event.
     *
     * @private
     */
    emitClose() {
      if (!this._socket) {
        this._readyState = WebSocket2.CLOSED;
        this.emit("close", this._closeCode, this._closeMessage);
        return;
      }
      if (this._extensions[PerMessageDeflate.extensionName]) {
        this._extensions[PerMessageDeflate.extensionName].cleanup();
      }
      this._receiver.removeAllListeners();
      this._readyState = WebSocket2.CLOSED;
      this.emit("close", this._closeCode, this._closeMessage);
    }
    /**
     * Start a closing handshake.
     *
     *          +----------+   +-----------+   +----------+
     *     - - -|ws.close()|-->|close frame|-->|ws.close()|- - -
     *    |     +----------+   +-----------+   +----------+     |
     *          +----------+   +-----------+         |
     * CLOSING  |ws.close()|<--|close frame|<--+-----+       CLOSING
     *          +----------+   +-----------+   |
     *    |           |                        |   +---+        |
     *                +------------------------+-->|fin| - - - -
     *    |         +---+                      |   +---+
     *     - - - - -|fin|<---------------------+
     *              +---+
     *
     * @param {Number} [code] Status code explaining why the connection is closing
     * @param {(String|Buffer)} [data] The reason why the connection is
     *     closing
     * @public
     */
    close(code, data) {
      if (this.readyState === WebSocket2.CLOSED) return;
      if (this.readyState === WebSocket2.CONNECTING) {
        const msg = "WebSocket was closed before the connection was established";
        abortHandshake(this, this._req, msg);
        return;
      }
      if (this.readyState === WebSocket2.CLOSING) {
        if (this._closeFrameSent && (this._closeFrameReceived || this._receiver._writableState.errorEmitted)) {
          this._socket.end();
        }
        return;
      }
      this._readyState = WebSocket2.CLOSING;
      this._sender.close(code, data, !this._isServer, (err) => {
        if (err) return;
        this._closeFrameSent = true;
        if (this._closeFrameReceived || this._receiver._writableState.errorEmitted) {
          this._socket.end();
        }
      });
      setCloseTimer(this);
    }
    /**
     * Pause the socket.
     *
     * @public
     */
    pause() {
      if (this.readyState === WebSocket2.CONNECTING || this.readyState === WebSocket2.CLOSED) {
        return;
      }
      this._paused = true;
      this._socket.pause();
    }
    /**
     * Send a ping.
     *
     * @param {*} [data] The data to send
     * @param {Boolean} [mask] Indicates whether or not to mask `data`
     * @param {Function} [cb] Callback which is executed when the ping is sent
     * @public
     */
    ping(data, mask, cb) {
      if (this.readyState === WebSocket2.CONNECTING) {
        throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
      }
      if (typeof data === "function") {
        cb = data;
        data = mask = void 0;
      } else if (typeof mask === "function") {
        cb = mask;
        mask = void 0;
      }
      if (typeof data === "number") data = data.toString();
      if (this.readyState !== WebSocket2.OPEN) {
        sendAfterClose(this, data, cb);
        return;
      }
      if (mask === void 0) mask = !this._isServer;
      this._sender.ping(data || EMPTY_BUFFER, mask, cb);
    }
    /**
     * Send a pong.
     *
     * @param {*} [data] The data to send
     * @param {Boolean} [mask] Indicates whether or not to mask `data`
     * @param {Function} [cb] Callback which is executed when the pong is sent
     * @public
     */
    pong(data, mask, cb) {
      if (this.readyState === WebSocket2.CONNECTING) {
        throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
      }
      if (typeof data === "function") {
        cb = data;
        data = mask = void 0;
      } else if (typeof mask === "function") {
        cb = mask;
        mask = void 0;
      }
      if (typeof data === "number") data = data.toString();
      if (this.readyState !== WebSocket2.OPEN) {
        sendAfterClose(this, data, cb);
        return;
      }
      if (mask === void 0) mask = !this._isServer;
      this._sender.pong(data || EMPTY_BUFFER, mask, cb);
    }
    /**
     * Resume the socket.
     *
     * @public
     */
    resume() {
      if (this.readyState === WebSocket2.CONNECTING || this.readyState === WebSocket2.CLOSED) {
        return;
      }
      this._paused = false;
      if (!this._receiver._writableState.needDrain) this._socket.resume();
    }
    /**
     * Send a data message.
     *
     * @param {*} data The message to send
     * @param {Object} [options] Options object
     * @param {Boolean} [options.binary] Specifies whether `data` is binary or
     *     text
     * @param {Boolean} [options.compress] Specifies whether or not to compress
     *     `data`
     * @param {Boolean} [options.fin=true] Specifies whether the fragment is the
     *     last one
     * @param {Boolean} [options.mask] Specifies whether or not to mask `data`
     * @param {Function} [cb] Callback which is executed when data is written out
     * @public
     */
    send(data, options, cb) {
      if (this.readyState === WebSocket2.CONNECTING) {
        throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
      }
      if (typeof options === "function") {
        cb = options;
        options = {};
      }
      if (typeof data === "number") data = data.toString();
      if (this.readyState !== WebSocket2.OPEN) {
        sendAfterClose(this, data, cb);
        return;
      }
      const opts = {
        binary: typeof data !== "string",
        mask: !this._isServer,
        compress: true,
        fin: true,
        ...options
      };
      if (!this._extensions[PerMessageDeflate.extensionName]) {
        opts.compress = false;
      }
      this._sender.send(data || EMPTY_BUFFER, opts, cb);
    }
    /**
     * Forcibly close the connection.
     *
     * @public
     */
    terminate() {
      if (this.readyState === WebSocket2.CLOSED) return;
      if (this.readyState === WebSocket2.CONNECTING) {
        const msg = "WebSocket was closed before the connection was established";
        abortHandshake(this, this._req, msg);
        return;
      }
      if (this._socket) {
        this._readyState = WebSocket2.CLOSING;
        this._socket.destroy();
      }
    }
  }
  Object.defineProperty(WebSocket2, "CONNECTING", {
    enumerable: true,
    value: readyStates.indexOf("CONNECTING")
  });
  Object.defineProperty(WebSocket2.prototype, "CONNECTING", {
    enumerable: true,
    value: readyStates.indexOf("CONNECTING")
  });
  Object.defineProperty(WebSocket2, "OPEN", {
    enumerable: true,
    value: readyStates.indexOf("OPEN")
  });
  Object.defineProperty(WebSocket2.prototype, "OPEN", {
    enumerable: true,
    value: readyStates.indexOf("OPEN")
  });
  Object.defineProperty(WebSocket2, "CLOSING", {
    enumerable: true,
    value: readyStates.indexOf("CLOSING")
  });
  Object.defineProperty(WebSocket2.prototype, "CLOSING", {
    enumerable: true,
    value: readyStates.indexOf("CLOSING")
  });
  Object.defineProperty(WebSocket2, "CLOSED", {
    enumerable: true,
    value: readyStates.indexOf("CLOSED")
  });
  Object.defineProperty(WebSocket2.prototype, "CLOSED", {
    enumerable: true,
    value: readyStates.indexOf("CLOSED")
  });
  [
    "binaryType",
    "bufferedAmount",
    "extensions",
    "isPaused",
    "protocol",
    "readyState",
    "url"
  ].forEach((property) => {
    Object.defineProperty(WebSocket2.prototype, property, { enumerable: true });
  });
  ["open", "error", "close", "message"].forEach((method) => {
    Object.defineProperty(WebSocket2.prototype, `on${method}`, {
      enumerable: true,
      get() {
        for (const listener of this.listeners(method)) {
          if (listener[kForOnEventAttribute]) return listener[kListener];
        }
        return null;
      },
      set(handler) {
        for (const listener of this.listeners(method)) {
          if (listener[kForOnEventAttribute]) {
            this.removeListener(method, listener);
            break;
          }
        }
        if (typeof handler !== "function") return;
        this.addEventListener(method, handler, {
          [kForOnEventAttribute]: true
        });
      }
    });
  });
  WebSocket2.prototype.addEventListener = addEventListener2;
  WebSocket2.prototype.removeEventListener = removeEventListener2;
  websocket = WebSocket2;
  function initAsClient(websocket2, address, protocols, options) {
    const opts = {
      allowSynchronousEvents: true,
      autoPong: true,
      closeTimeout: CLOSE_TIMEOUT,
      protocolVersion: protocolVersions[1],
      maxBufferedChunks: 256 * 1024,
      maxFragments: 16 * 1024,
      maxPayload: 100 * 1024 * 1024,
      skipUTF8Validation: false,
      perMessageDeflate: true,
      followRedirects: false,
      maxRedirects: 10,
      ...options,
      socketPath: void 0,
      hostname: void 0,
      protocol: void 0,
      timeout: void 0,
      method: "GET",
      host: void 0,
      path: void 0,
      port: void 0
    };
    websocket2._autoPong = opts.autoPong;
    websocket2._closeTimeout = opts.closeTimeout;
    if (!protocolVersions.includes(opts.protocolVersion)) {
      throw new RangeError(
        `Unsupported protocol version: ${opts.protocolVersion} (supported versions: ${protocolVersions.join(", ")})`
      );
    }
    let parsedUrl;
    if (address instanceof URL2) {
      parsedUrl = address;
    } else {
      try {
        parsedUrl = new URL2(address);
      } catch {
        throw new SyntaxError(`Invalid URL: ${address}`);
      }
    }
    if (parsedUrl.protocol === "http:") {
      parsedUrl.protocol = "ws:";
    } else if (parsedUrl.protocol === "https:") {
      parsedUrl.protocol = "wss:";
    }
    websocket2._url = parsedUrl.href;
    const isSecure = parsedUrl.protocol === "wss:";
    const isIpcUrl = parsedUrl.protocol === "ws+unix:";
    let invalidUrlMessage;
    if (parsedUrl.protocol !== "ws:" && !isSecure && !isIpcUrl) {
      invalidUrlMessage = `The URL's protocol must be one of "ws:", "wss:", "http:", "https:", or "ws+unix:"`;
    } else if (isIpcUrl && !parsedUrl.pathname) {
      invalidUrlMessage = "The URL's pathname is empty";
    } else if (parsedUrl.hash) {
      invalidUrlMessage = "The URL contains a fragment identifier";
    }
    if (invalidUrlMessage) {
      const err = new SyntaxError(invalidUrlMessage);
      if (websocket2._redirects === 0) {
        throw err;
      } else {
        emitErrorAndClose(websocket2, err);
        return;
      }
    }
    const defaultPort = isSecure ? 443 : 80;
    const key = randomBytes(16).toString("base64");
    const request = isSecure ? https.request : http.request;
    const protocolSet = /* @__PURE__ */ new Set();
    let perMessageDeflate;
    opts.createConnection = opts.createConnection || (isSecure ? tlsConnect : netConnect);
    opts.defaultPort = opts.defaultPort || defaultPort;
    opts.port = parsedUrl.port || defaultPort;
    opts.host = parsedUrl.hostname.startsWith("[") ? parsedUrl.hostname.slice(1, -1) : parsedUrl.hostname;
    opts.headers = {
      ...opts.headers,
      "Sec-WebSocket-Version": opts.protocolVersion,
      "Sec-WebSocket-Key": key,
      Connection: "Upgrade",
      Upgrade: "websocket"
    };
    opts.path = parsedUrl.pathname + parsedUrl.search;
    opts.timeout = opts.handshakeTimeout;
    if (opts.perMessageDeflate) {
      perMessageDeflate = new PerMessageDeflate({
        ...opts.perMessageDeflate,
        isServer: false,
        maxPayload: opts.maxPayload
      });
      opts.headers["Sec-WebSocket-Extensions"] = format({
        [PerMessageDeflate.extensionName]: perMessageDeflate.offer()
      });
    }
    if (protocols.length) {
      for (const protocol2 of protocols) {
        if (typeof protocol2 !== "string" || !subprotocolRegex.test(protocol2) || protocolSet.has(protocol2)) {
          throw new SyntaxError(
            "An invalid or duplicated subprotocol was specified"
          );
        }
        protocolSet.add(protocol2);
      }
      opts.headers["Sec-WebSocket-Protocol"] = protocols.join(",");
    }
    if (opts.origin) {
      if (opts.protocolVersion < 13) {
        opts.headers["Sec-WebSocket-Origin"] = opts.origin;
      } else {
        opts.headers.Origin = opts.origin;
      }
    }
    if (parsedUrl.username || parsedUrl.password) {
      opts.auth = `${parsedUrl.username}:${parsedUrl.password}`;
    }
    if (isIpcUrl) {
      const parts2 = opts.path.split(":");
      opts.socketPath = parts2[0];
      opts.path = parts2[1];
    }
    let req;
    if (opts.followRedirects) {
      if (websocket2._redirects === 0) {
        websocket2._originalIpc = isIpcUrl;
        websocket2._originalSecure = isSecure;
        websocket2._originalHostOrSocketPath = isIpcUrl ? opts.socketPath : parsedUrl.host;
        const headers = options && options.headers;
        options = { ...options, headers: {} };
        if (headers) {
          for (const [key2, value2] of Object.entries(headers)) {
            options.headers[key2.toLowerCase()] = value2;
          }
        }
      } else if (websocket2.listenerCount("redirect") === 0) {
        const isSameHost = isIpcUrl ? websocket2._originalIpc ? opts.socketPath === websocket2._originalHostOrSocketPath : false : websocket2._originalIpc ? false : parsedUrl.host === websocket2._originalHostOrSocketPath;
        if (!isSameHost || websocket2._originalSecure && !isSecure) {
          delete opts.headers.authorization;
          delete opts.headers.cookie;
          if (!isSameHost) delete opts.headers.host;
          opts.auth = void 0;
        }
      }
      if (opts.auth && !options.headers.authorization) {
        options.headers.authorization = "Basic " + Buffer.from(opts.auth).toString("base64");
      }
      req = websocket2._req = request(opts);
      if (websocket2._redirects) {
        websocket2.emit("redirect", websocket2.url, req);
      }
    } else {
      req = websocket2._req = request(opts);
    }
    if (opts.timeout) {
      req.on("timeout", () => {
        abortHandshake(websocket2, req, "Opening handshake has timed out");
      });
    }
    req.on("error", (err) => {
      if (req === null || req[kAborted]) return;
      req = websocket2._req = null;
      emitErrorAndClose(websocket2, err);
    });
    req.on("response", (res) => {
      const location2 = res.headers.location;
      const statusCode = res.statusCode;
      if (location2 && opts.followRedirects && statusCode >= 300 && statusCode < 400) {
        if (++websocket2._redirects > opts.maxRedirects) {
          abortHandshake(websocket2, req, "Maximum redirects exceeded");
          return;
        }
        req.abort();
        let addr;
        try {
          addr = new URL2(location2, address);
        } catch (e) {
          const err = new SyntaxError(`Invalid URL: ${location2}`);
          emitErrorAndClose(websocket2, err);
          return;
        }
        initAsClient(websocket2, addr, protocols, options);
      } else if (!websocket2.emit("unexpected-response", req, res)) {
        abortHandshake(
          websocket2,
          req,
          `Unexpected server response: ${res.statusCode}`
        );
      }
    });
    req.on("upgrade", (res, socket, head) => {
      websocket2.emit("upgrade", res);
      if (websocket2.readyState !== WebSocket2.CONNECTING) return;
      req = websocket2._req = null;
      const upgrade = res.headers.upgrade;
      if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
        abortHandshake(websocket2, socket, "Invalid Upgrade header");
        return;
      }
      const digest = createHash("sha1").update(key + GUID).digest("base64");
      if (res.headers["sec-websocket-accept"] !== digest) {
        abortHandshake(websocket2, socket, "Invalid Sec-WebSocket-Accept header");
        return;
      }
      const serverProt = res.headers["sec-websocket-protocol"];
      let protError;
      if (serverProt !== void 0) {
        if (!protocolSet.size) {
          protError = "Server sent a subprotocol but none was requested";
        } else if (!protocolSet.has(serverProt)) {
          protError = "Server sent an invalid subprotocol";
        }
      } else if (protocolSet.size) {
        protError = "Server sent no subprotocol";
      }
      if (protError) {
        abortHandshake(websocket2, socket, protError);
        return;
      }
      if (serverProt) websocket2._protocol = serverProt;
      const secWebSocketExtensions = res.headers["sec-websocket-extensions"];
      if (secWebSocketExtensions !== void 0) {
        if (!perMessageDeflate) {
          const message = "Server sent a Sec-WebSocket-Extensions header but no extension was requested";
          abortHandshake(websocket2, socket, message);
          return;
        }
        let extensions;
        try {
          extensions = parse2(secWebSocketExtensions);
        } catch (err) {
          const message = "Invalid Sec-WebSocket-Extensions header";
          abortHandshake(websocket2, socket, message);
          return;
        }
        const extensionNames = Object.keys(extensions);
        if (extensionNames.length !== 1 || extensionNames[0] !== PerMessageDeflate.extensionName) {
          const message = "Server indicated an extension that was not requested";
          abortHandshake(websocket2, socket, message);
          return;
        }
        try {
          perMessageDeflate.accept(extensions[PerMessageDeflate.extensionName]);
        } catch (err) {
          const message = "Invalid Sec-WebSocket-Extensions header";
          abortHandshake(websocket2, socket, message);
          return;
        }
        websocket2._extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
      }
      websocket2.setSocket(socket, head, {
        allowSynchronousEvents: opts.allowSynchronousEvents,
        generateMask: opts.generateMask,
        maxBufferedChunks: opts.maxBufferedChunks,
        maxFragments: opts.maxFragments,
        maxPayload: opts.maxPayload,
        skipUTF8Validation: opts.skipUTF8Validation
      });
    });
    if (opts.finishRequest) {
      opts.finishRequest(req, websocket2);
    } else {
      req.end();
    }
  }
  function emitErrorAndClose(websocket2, err) {
    websocket2._readyState = WebSocket2.CLOSING;
    websocket2._errorEmitted = true;
    websocket2.emit("error", err);
    websocket2.emitClose();
  }
  function netConnect(options) {
    options.path = options.socketPath;
    return net.connect(options);
  }
  function tlsConnect(options) {
    options.path = void 0;
    if (!options.servername && options.servername !== "") {
      options.servername = net.isIP(options.host) ? "" : options.host;
    }
    return tls.connect(options);
  }
  function abortHandshake(websocket2, stream2, message) {
    websocket2._readyState = WebSocket2.CLOSING;
    const err = new Error(message);
    Error.captureStackTrace(err, abortHandshake);
    if (stream2.setHeader) {
      stream2[kAborted] = true;
      stream2.abort();
      if (stream2.socket && !stream2.socket.destroyed) {
        stream2.socket.destroy();
      }
      process.nextTick(emitErrorAndClose, websocket2, err);
    } else {
      stream2.destroy(err);
      stream2.once("error", websocket2.emit.bind(websocket2, "error"));
      stream2.once("close", websocket2.emitClose.bind(websocket2));
    }
  }
  function sendAfterClose(websocket2, data, cb) {
    if (data) {
      const length = isBlob(data) ? data.size : toBuffer2(data).length;
      if (websocket2._socket) websocket2._sender._bufferedBytes += length;
      else websocket2._bufferedAmount += length;
    }
    if (cb) {
      const err = new Error(
        `WebSocket is not open: readyState ${websocket2.readyState} (${readyStates[websocket2.readyState]})`
      );
      process.nextTick(cb, err);
    }
  }
  function receiverOnConclude(code, reason) {
    const websocket2 = this[kWebSocket];
    websocket2._closeFrameReceived = true;
    websocket2._closeMessage = reason;
    websocket2._closeCode = code;
    if (websocket2._socket[kWebSocket] === void 0) return;
    websocket2._socket.removeListener("data", socketOnData);
    process.nextTick(resume, websocket2._socket);
    if (code === 1005) websocket2.close();
    else websocket2.close(code, reason);
  }
  function receiverOnDrain() {
    const websocket2 = this[kWebSocket];
    if (!websocket2.isPaused) websocket2._socket.resume();
  }
  function receiverOnError(err) {
    const websocket2 = this[kWebSocket];
    if (websocket2._socket[kWebSocket] !== void 0) {
      websocket2._socket.removeListener("data", socketOnData);
      process.nextTick(resume, websocket2._socket);
      websocket2.close(err[kStatusCode]);
    }
    if (!websocket2._errorEmitted) {
      websocket2._errorEmitted = true;
      websocket2.emit("error", err);
    }
  }
  function receiverOnFinish() {
    this[kWebSocket].emitClose();
  }
  function receiverOnMessage(data, isBinary2) {
    this[kWebSocket].emit("message", data, isBinary2);
  }
  function receiverOnPing(data) {
    const websocket2 = this[kWebSocket];
    if (websocket2._autoPong) websocket2.pong(data, !this._isServer, NOOP);
    websocket2.emit("ping", data);
  }
  function receiverOnPong(data) {
    this[kWebSocket].emit("pong", data);
  }
  function resume(stream2) {
    stream2.resume();
  }
  function senderOnError(err) {
    const websocket2 = this[kWebSocket];
    if (websocket2.readyState === WebSocket2.CLOSED) return;
    if (websocket2.readyState === WebSocket2.OPEN) {
      websocket2._readyState = WebSocket2.CLOSING;
      setCloseTimer(websocket2);
    }
    this._socket.end();
    if (!websocket2._errorEmitted) {
      websocket2._errorEmitted = true;
      websocket2.emit("error", err);
    }
  }
  function setCloseTimer(websocket2) {
    websocket2._closeTimer = setTimeout(
      websocket2._socket.destroy.bind(websocket2._socket),
      websocket2._closeTimeout
    );
  }
  function socketOnClose() {
    const websocket2 = this[kWebSocket];
    this.removeListener("close", socketOnClose);
    this.removeListener("data", socketOnData);
    this.removeListener("end", socketOnEnd);
    websocket2._readyState = WebSocket2.CLOSING;
    if (!this._readableState.endEmitted && !websocket2._closeFrameReceived && !websocket2._receiver._writableState.errorEmitted && this._readableState.length !== 0) {
      const chunk = this.read(this._readableState.length);
      websocket2._receiver.write(chunk);
    }
    websocket2._receiver.end();
    this[kWebSocket] = void 0;
    clearTimeout(websocket2._closeTimer);
    if (websocket2._receiver._writableState.finished || websocket2._receiver._writableState.errorEmitted) {
      websocket2.emitClose();
    } else {
      websocket2._receiver.on("error", receiverOnFinish);
      websocket2._receiver.on("finish", receiverOnFinish);
    }
  }
  function socketOnData(chunk) {
    if (!this[kWebSocket]._receiver.write(chunk)) {
      this.pause();
    }
  }
  function socketOnEnd() {
    const websocket2 = this[kWebSocket];
    websocket2._readyState = WebSocket2.CLOSING;
    websocket2._receiver.end();
    this.end();
  }
  function socketOnError() {
    const websocket2 = this[kWebSocket];
    this.removeListener("error", socketOnError);
    this.on("error", NOOP);
    if (websocket2) {
      websocket2._readyState = WebSocket2.CLOSING;
      this.destroy();
    }
  }
  return websocket;
}
var stream;
var hasRequiredStream;
function requireStream() {
  if (hasRequiredStream) return stream;
  hasRequiredStream = 1;
  requireWebsocket();
  const { Duplex } = require$$0$4;
  function emitClose(stream2) {
    stream2.emit("close");
  }
  function duplexOnEnd() {
    if (!this.destroyed && this._writableState.finished) {
      this.destroy();
    }
  }
  function duplexOnError(err) {
    this.removeListener("error", duplexOnError);
    this.destroy();
    if (this.listenerCount("error") === 0) {
      this.emit("error", err);
    }
  }
  function createWebSocketStream(ws, options) {
    let terminateOnDestroy = true;
    const duplex = new Duplex({
      ...options,
      autoDestroy: false,
      emitClose: false,
      objectMode: false,
      writableObjectMode: false
    });
    ws.on("message", function message(msg, isBinary2) {
      const data = !isBinary2 && duplex._readableState.objectMode ? msg.toString() : msg;
      if (!duplex.push(data)) ws.pause();
    });
    ws.once("error", function error(err) {
      if (duplex.destroyed) return;
      terminateOnDestroy = false;
      duplex.destroy(err);
    });
    ws.once("close", function close() {
      if (duplex.destroyed) return;
      duplex.push(null);
    });
    duplex._destroy = function(err, callback) {
      if (ws.readyState === ws.CLOSED) {
        callback(err);
        process.nextTick(emitClose, duplex);
        return;
      }
      let called = false;
      ws.once("error", function error(err2) {
        called = true;
        callback(err2);
      });
      ws.once("close", function close() {
        if (!called) callback(err);
        process.nextTick(emitClose, duplex);
      });
      if (terminateOnDestroy) ws.terminate();
    };
    duplex._final = function(callback) {
      if (ws.readyState === ws.CONNECTING) {
        ws.once("open", function open() {
          duplex._final(callback);
        });
        return;
      }
      if (ws._socket === null) return;
      if (ws._socket._writableState.finished) {
        callback();
        if (duplex._readableState.endEmitted) duplex.destroy();
      } else {
        ws._socket.once("finish", function finish() {
          callback();
        });
        ws.close();
      }
    };
    duplex._read = function() {
      if (ws.isPaused) ws.resume();
    };
    duplex._write = function(chunk, encoding, callback) {
      if (ws.readyState === ws.CONNECTING) {
        ws.once("open", function open() {
          duplex._write(chunk, encoding, callback);
        });
        return;
      }
      ws.send(chunk, callback);
    };
    duplex.on("end", duplexOnEnd);
    duplex.on("error", duplexOnError);
    return duplex;
  }
  stream = createWebSocketStream;
  return stream;
}
requireStream();
requireExtension();
requirePermessageDeflate();
requireReceiver();
requireSender();
var subprotocol;
var hasRequiredSubprotocol;
function requireSubprotocol() {
  if (hasRequiredSubprotocol) return subprotocol;
  hasRequiredSubprotocol = 1;
  const { tokenChars } = requireValidation();
  function parse2(header) {
    const protocols = /* @__PURE__ */ new Set();
    let start2 = -1;
    let end = -1;
    let i = 0;
    for (i; i < header.length; i++) {
      const code = header.charCodeAt(i);
      if (end === -1 && tokenChars[code] === 1) {
        if (start2 === -1) start2 = i;
      } else if (i !== 0 && (code === 32 || code === 9)) {
        if (end === -1 && start2 !== -1) end = i;
      } else if (code === 44) {
        if (start2 === -1) {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
        if (end === -1) end = i;
        const protocol3 = header.slice(start2, end);
        if (protocols.has(protocol3)) {
          throw new SyntaxError(`The "${protocol3}" subprotocol is duplicated`);
        }
        protocols.add(protocol3);
        start2 = end = -1;
      } else {
        throw new SyntaxError(`Unexpected character at index ${i}`);
      }
    }
    if (start2 === -1 || end !== -1) {
      throw new SyntaxError("Unexpected end of input");
    }
    const protocol2 = header.slice(start2, i);
    if (protocols.has(protocol2)) {
      throw new SyntaxError(`The "${protocol2}" subprotocol is duplicated`);
    }
    protocols.add(protocol2);
    return protocols;
  }
  subprotocol = { parse: parse2 };
  return subprotocol;
}
requireSubprotocol();
var websocketExports = requireWebsocket();
const WebSocket = /* @__PURE__ */ getDefaultExportFromCjs(websocketExports);
var websocketServer;
var hasRequiredWebsocketServer;
function requireWebsocketServer() {
  if (hasRequiredWebsocketServer) return websocketServer;
  hasRequiredWebsocketServer = 1;
  const EventEmitter = require$$0$5;
  const http = require$$3;
  const { Duplex } = require$$0$4;
  const { createHash } = require$$1$3;
  const extension2 = requireExtension();
  const PerMessageDeflate = requirePermessageDeflate();
  const subprotocol2 = requireSubprotocol();
  const WebSocket2 = requireWebsocket();
  const { CLOSE_TIMEOUT, GUID, kWebSocket } = requireConstants();
  const keyRegex = /^[+/0-9A-Za-z]{22}==$/;
  const RUNNING = 0;
  const CLOSING = 1;
  const CLOSED = 2;
  class WebSocketServer extends EventEmitter {
    /**
     * Create a `WebSocketServer` instance.
     *
     * @param {Object} options Configuration options
     * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
     *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
     *     multiple times in the same tick
     * @param {Boolean} [options.autoPong=true] Specifies whether or not to
     *     automatically send a pong in response to a ping
     * @param {Number} [options.backlog=511] The maximum length of the queue of
     *     pending connections
     * @param {Boolean} [options.clientTracking=true] Specifies whether or not to
     *     track clients
     * @param {Number} [options.closeTimeout=30000] Duration in milliseconds to
     *     wait for the closing handshake to finish after `websocket.close()` is
     *     called
     * @param {Function} [options.handleProtocols] A hook to handle protocols
     * @param {String} [options.host] The hostname where to bind the server
     * @param {Number} [options.maxBufferedChunks=262144] The maximum number of
     *     buffered data chunks
     * @param {Number} [options.maxFragments=16384] The maximum number of message
     *     fragments
     * @param {Number} [options.maxPayload=104857600] The maximum allowed message
     *     size
     * @param {Boolean} [options.noServer=false] Enable no server mode
     * @param {String} [options.path] Accept only connections matching this path
     * @param {(Boolean|Object)} [options.perMessageDeflate=false] Enable/disable
     *     permessage-deflate
     * @param {Number} [options.port] The port where to bind the server
     * @param {(http.Server|https.Server)} [options.server] A pre-created HTTP/S
     *     server to use
     * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
     *     not to skip UTF-8 validation for text and close messages
     * @param {Function} [options.verifyClient] A hook to reject connections
     * @param {Function} [options.WebSocket=WebSocket] Specifies the `WebSocket`
     *     class to use. It must be the `WebSocket` class or class that extends it
     * @param {Function} [callback] A listener for the `listening` event
     */
    constructor(options, callback) {
      super();
      options = {
        allowSynchronousEvents: true,
        autoPong: true,
        maxBufferedChunks: 256 * 1024,
        maxFragments: 16 * 1024,
        maxPayload: 100 * 1024 * 1024,
        skipUTF8Validation: false,
        perMessageDeflate: false,
        handleProtocols: null,
        clientTracking: true,
        closeTimeout: CLOSE_TIMEOUT,
        verifyClient: null,
        noServer: false,
        backlog: null,
        // use default (511 as implemented in net.js)
        server: null,
        host: null,
        path: null,
        port: null,
        WebSocket: WebSocket2,
        ...options
      };
      if (options.port == null && !options.server && !options.noServer || options.port != null && (options.server || options.noServer) || options.server && options.noServer) {
        throw new TypeError(
          'One and only one of the "port", "server", or "noServer" options must be specified'
        );
      }
      if (options.port != null) {
        this._server = http.createServer((req, res) => {
          const body = http.STATUS_CODES[426];
          res.writeHead(426, {
            "Content-Length": body.length,
            "Content-Type": "text/plain"
          });
          res.end(body);
        });
        this._server.listen(
          options.port,
          options.host,
          options.backlog,
          callback
        );
      } else if (options.server) {
        this._server = options.server;
      }
      if (this._server) {
        const emitConnection = this.emit.bind(this, "connection");
        this._removeListeners = addListeners(this._server, {
          listening: this.emit.bind(this, "listening"),
          error: this.emit.bind(this, "error"),
          upgrade: (req, socket, head) => {
            this.handleUpgrade(req, socket, head, emitConnection);
          }
        });
      }
      if (options.perMessageDeflate === true) options.perMessageDeflate = {};
      if (options.clientTracking) {
        this.clients = /* @__PURE__ */ new Set();
        this._shouldEmitClose = false;
      }
      this.options = options;
      this._state = RUNNING;
    }
    /**
     * Returns the bound address, the address family name, and port of the server
     * as reported by the operating system if listening on an IP socket.
     * If the server is listening on a pipe or UNIX domain socket, the name is
     * returned as a string.
     *
     * @return {(Object|String|null)} The address of the server
     * @public
     */
    address() {
      if (this.options.noServer) {
        throw new Error('The server is operating in "noServer" mode');
      }
      if (!this._server) return null;
      return this._server.address();
    }
    /**
     * Stop the server from accepting new connections and emit the `'close'` event
     * when all existing connections are closed.
     *
     * @param {Function} [cb] A one-time listener for the `'close'` event
     * @public
     */
    close(cb) {
      if (this._state === CLOSED) {
        if (cb) {
          this.once("close", () => {
            cb(new Error("The server is not running"));
          });
        }
        process.nextTick(emitClose, this);
        return;
      }
      if (cb) this.once("close", cb);
      if (this._state === CLOSING) return;
      this._state = CLOSING;
      if (this.options.noServer || this.options.server) {
        if (this._server) {
          this._removeListeners();
          this._removeListeners = this._server = null;
        }
        if (this.clients) {
          if (!this.clients.size) {
            process.nextTick(emitClose, this);
          } else {
            this._shouldEmitClose = true;
          }
        } else {
          process.nextTick(emitClose, this);
        }
      } else {
        const server = this._server;
        this._removeListeners();
        this._removeListeners = this._server = null;
        server.close(() => {
          emitClose(this);
        });
      }
    }
    /**
     * See if a given request should be handled by this server instance.
     *
     * @param {http.IncomingMessage} req Request object to inspect
     * @return {Boolean} `true` if the request is valid, else `false`
     * @public
     */
    shouldHandle(req) {
      if (this.options.path) {
        const index = req.url.indexOf("?");
        const pathname = index !== -1 ? req.url.slice(0, index) : req.url;
        if (pathname !== this.options.path) return false;
      }
      return true;
    }
    /**
     * Handle a HTTP Upgrade request.
     *
     * @param {http.IncomingMessage} req The request object
     * @param {Duplex} socket The network socket between the server and client
     * @param {Buffer} head The first packet of the upgraded stream
     * @param {Function} cb Callback
     * @public
     */
    handleUpgrade(req, socket, head, cb) {
      socket.on("error", socketOnError);
      const key = req.headers["sec-websocket-key"];
      const upgrade = req.headers.upgrade;
      const version = +req.headers["sec-websocket-version"];
      if (req.method !== "GET") {
        const message = "Invalid HTTP method";
        abortHandshakeOrEmitwsClientError(this, req, socket, 405, message);
        return;
      }
      if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
        const message = "Invalid Upgrade header";
        abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
        return;
      }
      if (key === void 0 || !keyRegex.test(key)) {
        const message = "Missing or invalid Sec-WebSocket-Key header";
        abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
        return;
      }
      if (version !== 13 && version !== 8) {
        const message = "Missing or invalid Sec-WebSocket-Version header";
        abortHandshakeOrEmitwsClientError(this, req, socket, 400, message, {
          "Sec-WebSocket-Version": "13, 8"
        });
        return;
      }
      if (!this.shouldHandle(req)) {
        abortHandshake(socket, 400);
        return;
      }
      const secWebSocketProtocol = req.headers["sec-websocket-protocol"];
      let protocols = /* @__PURE__ */ new Set();
      if (secWebSocketProtocol !== void 0) {
        try {
          protocols = subprotocol2.parse(secWebSocketProtocol);
        } catch (err) {
          const message = "Invalid Sec-WebSocket-Protocol header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
      }
      const secWebSocketExtensions = req.headers["sec-websocket-extensions"];
      const extensions = {};
      if (this.options.perMessageDeflate && secWebSocketExtensions !== void 0) {
        const perMessageDeflate = new PerMessageDeflate({
          ...this.options.perMessageDeflate,
          isServer: true,
          maxPayload: this.options.maxPayload
        });
        try {
          const offers = extension2.parse(secWebSocketExtensions);
          if (offers[PerMessageDeflate.extensionName]) {
            perMessageDeflate.accept(offers[PerMessageDeflate.extensionName]);
            extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
          }
        } catch (err) {
          const message = "Invalid or unacceptable Sec-WebSocket-Extensions header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
      }
      if (this.options.verifyClient) {
        const info = {
          origin: req.headers[`${version === 8 ? "sec-websocket-origin" : "origin"}`],
          secure: !!(req.socket.authorized || req.socket.encrypted),
          req
        };
        if (this.options.verifyClient.length === 2) {
          this.options.verifyClient(info, (verified, code, message, headers) => {
            if (!verified) {
              return abortHandshake(socket, code || 401, message, headers);
            }
            this.completeUpgrade(
              extensions,
              key,
              protocols,
              req,
              socket,
              head,
              cb
            );
          });
          return;
        }
        if (!this.options.verifyClient(info)) return abortHandshake(socket, 401);
      }
      this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
    }
    /**
     * Upgrade the connection to WebSocket.
     *
     * @param {Object} extensions The accepted extensions
     * @param {String} key The value of the `Sec-WebSocket-Key` header
     * @param {Set} protocols The subprotocols
     * @param {http.IncomingMessage} req The request object
     * @param {Duplex} socket The network socket between the server and client
     * @param {Buffer} head The first packet of the upgraded stream
     * @param {Function} cb Callback
     * @throws {Error} If called more than once with the same socket
     * @private
     */
    completeUpgrade(extensions, key, protocols, req, socket, head, cb) {
      if (!socket.readable || !socket.writable) return socket.destroy();
      if (socket[kWebSocket]) {
        throw new Error(
          "server.handleUpgrade() was called more than once with the same socket, possibly due to a misconfiguration"
        );
      }
      if (this._state > RUNNING) return abortHandshake(socket, 503);
      const digest = createHash("sha1").update(key + GUID).digest("base64");
      const headers = [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${digest}`
      ];
      const ws = new this.options.WebSocket(null, void 0, this.options);
      if (protocols.size) {
        const protocol2 = this.options.handleProtocols ? this.options.handleProtocols(protocols, req) : protocols.values().next().value;
        if (protocol2) {
          headers.push(`Sec-WebSocket-Protocol: ${protocol2}`);
          ws._protocol = protocol2;
        }
      }
      if (extensions[PerMessageDeflate.extensionName]) {
        const params = extensions[PerMessageDeflate.extensionName].params;
        const value2 = extension2.format({
          [PerMessageDeflate.extensionName]: [params]
        });
        headers.push(`Sec-WebSocket-Extensions: ${value2}`);
        ws._extensions = extensions;
      }
      this.emit("headers", headers, req);
      socket.write(headers.concat("\r\n").join("\r\n"));
      socket.removeListener("error", socketOnError);
      ws.setSocket(socket, head, {
        allowSynchronousEvents: this.options.allowSynchronousEvents,
        maxBufferedChunks: this.options.maxBufferedChunks,
        maxFragments: this.options.maxFragments,
        maxPayload: this.options.maxPayload,
        skipUTF8Validation: this.options.skipUTF8Validation
      });
      if (this.clients) {
        this.clients.add(ws);
        ws.on("close", () => {
          this.clients.delete(ws);
          if (this._shouldEmitClose && !this.clients.size) {
            process.nextTick(emitClose, this);
          }
        });
      }
      cb(ws, req);
    }
  }
  websocketServer = WebSocketServer;
  function addListeners(server, map) {
    for (const event of Object.keys(map)) server.on(event, map[event]);
    return function removeListeners() {
      for (const event of Object.keys(map)) {
        server.removeListener(event, map[event]);
      }
    };
  }
  function emitClose(server) {
    server._state = CLOSED;
    server.emit("close");
  }
  function socketOnError() {
    this.destroy();
  }
  function abortHandshake(socket, code, message, headers) {
    message = message || http.STATUS_CODES[code];
    headers = {
      Connection: "close",
      "Content-Type": "text/html",
      "Content-Length": Buffer.byteLength(message),
      ...headers
    };
    socket.once("finish", socket.destroy);
    socket.end(
      `HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r
` + Object.keys(headers).map((h) => `${h}: ${headers[h]}`).join("\r\n") + "\r\n\r\n" + message
    );
  }
  function abortHandshakeOrEmitwsClientError(server, req, socket, code, message, headers) {
    if (server.listenerCount("wsClientError")) {
      const err = new Error(message);
      Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError);
      server.emit("wsClientError", err, socket, req);
    } else {
      abortHandshake(socket, code, message, headers);
    }
  }
  return websocketServer;
}
requireWebsocketServer();
const debug$7 = debugModule("engine.io-client:websocket");
const isReactNative = typeof navigator !== "undefined" && typeof navigator.product === "string" && navigator.product.toLowerCase() === "reactnative";
class BaseWS extends Transport {
  get name() {
    return "websocket";
  }
  doOpen() {
    const uri = this.uri();
    const protocols = this.opts.protocols;
    const opts = isReactNative ? {} : pick(this.opts, "agent", "perMessageDeflate", "pfx", "key", "passphrase", "cert", "ca", "ciphers", "rejectUnauthorized", "localAddress", "protocolVersion", "origin", "maxPayload", "family", "checkServerIdentity");
    if (this.opts.extraHeaders) {
      opts.headers = this.opts.extraHeaders;
    }
    try {
      this.ws = this.createSocket(uri, protocols, opts);
    } catch (err) {
      return this.emitReserved("error", err);
    }
    this.ws.binaryType = this.socket.binaryType;
    this.addEventListeners();
  }
  /**
   * Adds event listeners to the socket
   *
   * @private
   */
  addEventListeners() {
    this.ws.onopen = () => {
      if (this.opts.autoUnref) {
        this.ws._socket.unref();
      }
      this.onOpen();
    };
    this.ws.onclose = (closeEvent) => this.onClose({
      description: "websocket connection closed",
      context: closeEvent
    });
    this.ws.onmessage = (ev) => this.onData(ev.data);
    this.ws.onerror = (e) => this.onError("websocket error", e);
  }
  write(packets) {
    this.writable = false;
    for (let i = 0; i < packets.length; i++) {
      const packet = packets[i];
      const lastPacket = i === packets.length - 1;
      encodePacket(packet, this.supportsBinary, (data) => {
        try {
          this.doWrite(packet, data);
        } catch (e) {
          debug$7("websocket closed before onclose event");
        }
        if (lastPacket) {
          nextTick(() => {
            this.writable = true;
            this.emitReserved("drain");
          }, this.setTimeoutFn);
        }
      });
    }
  }
  doClose() {
    if (typeof this.ws !== "undefined") {
      this.ws.onerror = () => {
      };
      this.ws.close();
      this.ws = null;
    }
  }
  /**
   * Generates uri for connection.
   *
   * @private
   */
  uri() {
    const schema = this.opts.secure ? "wss" : "ws";
    const query = this.query || {};
    if (this.opts.timestampRequests) {
      query[this.opts.timestampParam] = randomString();
    }
    if (!this.supportsBinary) {
      query.b64 = 1;
    }
    return this.createUri(schema, query);
  }
}
class WS extends BaseWS {
  createSocket(uri, protocols, opts) {
    var _a;
    if ((_a = this.socket) === null || _a === void 0 ? void 0 : _a._cookieJar) {
      opts.headers = opts.headers || {};
      opts.headers.cookie = typeof opts.headers.cookie === "string" ? [opts.headers.cookie] : opts.headers.cookie || [];
      for (const [name, cookie] of this.socket._cookieJar.cookies) {
        opts.headers.cookie.push(`${name}=${cookie.value}`);
      }
    }
    return new WebSocket(uri, protocols, opts);
  }
  doWrite(packet, data) {
    const opts = {};
    if (packet.options) {
      opts.compress = packet.options.compress;
    }
    if (this.opts.perMessageDeflate) {
      const len = (
        // @ts-ignore
        "string" === typeof data ? Buffer.byteLength(data) : data.length
      );
      if (len < this.opts.perMessageDeflate.threshold) {
        opts.compress = false;
      }
    }
    this.ws.send(data, opts);
  }
}
const debug$6 = debugModule("engine.io-client:webtransport");
class WT extends Transport {
  get name() {
    return "webtransport";
  }
  doOpen() {
    try {
      this._transport = new WebTransport(this.createUri("https"), this.opts.transportOptions[this.name]);
    } catch (err) {
      return this.emitReserved("error", err);
    }
    this._transport.closed.then(() => {
      debug$6("transport closed gracefully");
      this.onClose();
    }).catch((err) => {
      debug$6("transport closed due to %s", err);
      this.onError("webtransport error", err);
    });
    this._transport.ready.then(() => {
      this._transport.createBidirectionalStream().then((stream2) => {
        const decoderStream = createPacketDecoderStream(Number.MAX_SAFE_INTEGER, this.socket.binaryType);
        const reader = stream2.readable.pipeThrough(decoderStream).getReader();
        const encoderStream = createPacketEncoderStream();
        encoderStream.readable.pipeTo(stream2.writable);
        this._writer = encoderStream.writable.getWriter();
        const read = () => {
          reader.read().then(({ done, value: value2 }) => {
            if (done) {
              debug$6("session is closed");
              return;
            }
            debug$6("received chunk: %o", value2);
            this.onPacket(value2);
            read();
          }).catch((err) => {
            debug$6("an error occurred while reading: %s", err);
          });
        };
        read();
        const packet = { type: "open" };
        if (this.query.sid) {
          packet.data = `{"sid":"${this.query.sid}"}`;
        }
        this._writer.write(packet).then(() => this.onOpen());
      });
    });
  }
  write(packets) {
    this.writable = false;
    for (let i = 0; i < packets.length; i++) {
      const packet = packets[i];
      const lastPacket = i === packets.length - 1;
      this._writer.write(packet).then(() => {
        if (lastPacket) {
          nextTick(() => {
            this.writable = true;
            this.emitReserved("drain");
          }, this.setTimeoutFn);
        }
      });
    }
  }
  doClose() {
    var _a;
    (_a = this._transport) === null || _a === void 0 ? void 0 : _a.close();
  }
}
const transports = {
  websocket: WS,
  webtransport: WT,
  polling: XHR
};
const re = /^(?:(?![^:@\/?#]+:[^:@\/]*@)(http|https|ws|wss):\/\/)?((?:(([^:@\/?#]*)(?::([^:@\/?#]*))?)?@)?((?:[a-f0-9]{0,4}:){2,7}[a-f0-9]{0,4}|[^:\/?#]*)(?::(\d*))?)(((\/(?:[^?#](?![^?#\/]*\.[^?#\/.]+(?:[?#]|$)))*\/?)?([^?#\/]*))(?:\?([^#]*))?(?:#(.*))?)/;
const parts = [
  "source",
  "protocol",
  "authority",
  "userInfo",
  "user",
  "password",
  "host",
  "port",
  "relative",
  "path",
  "directory",
  "file",
  "query",
  "anchor"
];
function parse(str2) {
  if (str2.length > 8e3) {
    throw "URI too long";
  }
  const src2 = str2, b = str2.indexOf("["), e = str2.indexOf("]");
  if (b != -1 && e != -1) {
    str2 = str2.substring(0, b) + str2.substring(b, e).replace(/:/g, ";") + str2.substring(e, str2.length);
  }
  let m = re.exec(str2 || ""), uri = {}, i = 14;
  while (i--) {
    uri[parts[i]] = m[i] || "";
  }
  if (b != -1 && e != -1) {
    uri.source = src2;
    uri.host = uri.host.substring(1, uri.host.length - 1).replace(/;/g, ":");
    uri.authority = uri.authority.replace("[", "").replace("]", "").replace(/;/g, ":");
    uri.ipv6uri = true;
  }
  uri.pathNames = pathNames(uri, uri["path"]);
  uri.queryKey = queryKey(uri, uri["query"]);
  return uri;
}
function pathNames(obj, path2) {
  const regx = /\/{2,9}/g, names = path2.replace(regx, "/").split("/");
  if (path2.slice(0, 1) == "/" || path2.length === 0) {
    names.splice(0, 1);
  }
  if (path2.slice(-1) == "/") {
    names.splice(names.length - 1, 1);
  }
  return names;
}
function queryKey(uri, query) {
  const data = {};
  query.replace(/(?:^|&)([^&=]*)=?([^&]*)/g, function($0, $1, $2) {
    if ($1) {
      data[$1] = $2;
    }
  });
  return data;
}
const debug$5 = debugModule("engine.io-client:socket");
const withEventListeners = typeof addEventListener === "function" && typeof removeEventListener === "function";
const OFFLINE_EVENT_LISTENERS = [];
if (withEventListeners) {
  addEventListener("offline", () => {
    debug$5("closing %d connection(s) because the network was lost", OFFLINE_EVENT_LISTENERS.length);
    OFFLINE_EVENT_LISTENERS.forEach((listener) => listener());
  }, false);
}
let Socket$1 = class Socket extends Emitter {
  constructor(uri, opts = {}) {
    var _a, _b;
    super();
    this.binaryType = defaultBinaryType;
    this.writeBuffer = [];
    this._prevBufferLen = 0;
    this._upgrades = [];
    this._pingInterval = -1;
    this._pingTimeout = -1;
    this._maxPayload = -1;
    this._pingTimeoutTime = Infinity;
    if (uri && "object" === typeof uri) {
      opts = uri;
      uri = null;
    }
    if (uri) {
      const parsedUri = parse(uri);
      opts.hostname = parsedUri.host;
      opts.secure = parsedUri.protocol === "https" || parsedUri.protocol === "wss";
      opts.port = parsedUri.port;
      if (parsedUri.query)
        opts.query = parsedUri.query;
    } else if (opts.host) {
      opts.hostname = parse(opts.host).host;
    }
    installTimerFunctions(this, opts);
    this.secure = null != opts.secure ? opts.secure : typeof location !== "undefined" && "https:" === location.protocol;
    if (opts.hostname && !opts.port) {
      opts.port = this.secure ? "443" : "80";
    }
    this.hostname = opts.hostname || (typeof location !== "undefined" ? location.hostname : "localhost");
    this.port = opts.port || (typeof location !== "undefined" && location.port ? location.port : this.secure ? "443" : "80");
    if (opts.transportImplementations && opts.transports) {
      throw new Error("specifying both 'transportImplementations' and 'transports' options is not supported");
    }
    if (opts.transportImplementations || ((_a = opts.transports) === null || _a === void 0 ? void 0 : _a.length) && typeof opts.transports[0] === "function") {
      this.transports = [];
      this._transportsByName = /* @__PURE__ */ Object.create(null);
      ((_b = opts.transportImplementations) !== null && _b !== void 0 ? _b : opts.transports).forEach((t) => {
        const transportName = t.prototype.name;
        this.transports.push(transportName);
        this._transportsByName[transportName] = t;
      });
    } else {
      this.transports = opts.transports ? [...opts.transports] : ["polling", "websocket", "webtransport"];
      this._transportsByName = transports;
    }
    this.opts = Object.assign({
      path: "/engine.io",
      agent: false,
      withCredentials: false,
      upgrade: true,
      timestampParam: "t",
      rememberUpgrade: false,
      addTrailingSlash: true,
      rejectUnauthorized: true,
      perMessageDeflate: {
        threshold: 1024
      },
      transportOptions: {},
      closeOnBeforeunload: false
    }, opts);
    this.opts.path = this.opts.path.replace(/\/$/, "") + (this.opts.addTrailingSlash ? "/" : "");
    if (typeof this.opts.query === "string") {
      this.opts.query = decode(this.opts.query);
    }
    if (withEventListeners) {
      if (this.opts.closeOnBeforeunload) {
        this._beforeunloadEventListener = () => {
          if (this.transport) {
            this.transport.removeAllListeners();
            this.transport.close();
          }
        };
        addEventListener("beforeunload", this._beforeunloadEventListener, false);
      }
      if (this.hostname !== "localhost") {
        debug$5("adding listener for the 'offline' event");
        this._offlineEventListener = () => {
          this._onClose("transport close", {
            description: "network connection lost"
          });
        };
        OFFLINE_EVENT_LISTENERS.push(this._offlineEventListener);
      }
    }
    if (this.opts.withCredentials) {
      this._cookieJar = createCookieJar();
    }
    this._open();
  }
  /**
   * Creates transport of the given type.
   *
   * @param {String} name - transport name
   * @return {Transport}
   * @private
   */
  createTransport(name) {
    debug$5('creating transport "%s"', name);
    const query = Object.assign({}, this.opts.query);
    query.EIO = protocol;
    query.transport = name;
    if (this.id)
      query.sid = this.id;
    const opts = Object.assign({}, this.opts, {
      query,
      socket: this,
      hostname: this.hostname,
      secure: this.secure,
      port: this.port
    }, this.opts.transportOptions[name]);
    debug$5("options: %j", opts);
    return new this._transportsByName[name](opts);
  }
  /**
   * Initializes transport to use and starts probe.
   *
   * @private
   */
  _open() {
    if (this.transports.length === 0) {
      this.setTimeoutFn(() => {
        this.emitReserved("error", "No transports available");
      }, 0);
      return;
    }
    const transportName = this.opts.rememberUpgrade && Socket.priorWebsocketSuccess && this.transports.indexOf("websocket") !== -1 ? "websocket" : this.transports[0];
    this.readyState = "opening";
    const transport = this.createTransport(transportName);
    transport.open();
    this.setTransport(transport);
  }
  /**
   * Sets the current transport. Disables the existing one (if any).
   *
   * @private
   */
  setTransport(transport) {
    debug$5("setting transport %s", transport.name);
    if (this.transport) {
      debug$5("clearing existing transport %s", this.transport.name);
      this.transport.removeAllListeners();
    }
    this.transport = transport;
    transport.on("drain", this._onDrain.bind(this)).on("packet", this._onPacket.bind(this)).on("error", this._onError.bind(this)).on("close", (reason) => this._onClose("transport close", reason));
  }
  /**
   * Probes a transport.
   *
   * @param {String} name - transport name
   * @private
   */
  _probe(name) {
    debug$5('probing transport "%s"', name);
    let transport = this.createTransport(name);
    let failed = false;
    Socket.priorWebsocketSuccess = false;
    const onTransportOpen = () => {
      if (failed)
        return;
      debug$5('probe transport "%s" opened', name);
      transport.send([{ type: "ping", data: "probe" }]);
      transport.once("packet", (msg) => {
        if (failed)
          return;
        if ("pong" === msg.type && "probe" === msg.data) {
          debug$5('probe transport "%s" pong', name);
          this.upgrading = true;
          this.emitReserved("upgrading", transport);
          if (!transport)
            return;
          Socket.priorWebsocketSuccess = "websocket" === transport.name;
          debug$5('pausing current transport "%s"', this.transport.name);
          this.transport.pause(() => {
            if (failed)
              return;
            if ("closed" === this.readyState)
              return;
            debug$5("changing transport and sending upgrade packet");
            cleanup();
            this.setTransport(transport);
            transport.send([{ type: "upgrade" }]);
            this.emitReserved("upgrade", transport);
            transport = null;
            this.upgrading = false;
            this.flush();
          });
        } else {
          debug$5('probe transport "%s" failed', name);
          const err = new Error("probe error");
          err.transport = transport.name;
          this.emitReserved("upgradeError", err);
        }
      });
    };
    function freezeTransport() {
      if (failed)
        return;
      failed = true;
      cleanup();
      transport.close();
      transport = null;
    }
    const onerror = (err) => {
      const error = new Error("probe error: " + err);
      error.transport = transport.name;
      freezeTransport();
      debug$5('probe transport "%s" failed because of error: %s', name, err);
      this.emitReserved("upgradeError", error);
    };
    function onTransportClose() {
      onerror("transport closed");
    }
    function onclose() {
      onerror("socket closed");
    }
    function onupgrade(to) {
      if (transport && to.name !== transport.name) {
        debug$5('"%s" works - aborting "%s"', to.name, transport.name);
        freezeTransport();
      }
    }
    const cleanup = () => {
      transport.removeListener("open", onTransportOpen);
      transport.removeListener("error", onerror);
      transport.removeListener("close", onTransportClose);
      this.off("close", onclose);
      this.off("upgrading", onupgrade);
    };
    transport.once("open", onTransportOpen);
    transport.once("error", onerror);
    transport.once("close", onTransportClose);
    this.once("close", onclose);
    this.once("upgrading", onupgrade);
    if (this._upgrades.indexOf("webtransport") !== -1 && name !== "webtransport") {
      this.setTimeoutFn(() => {
        if (!failed) {
          transport.open();
        }
      }, 200);
    } else {
      transport.open();
    }
  }
  /**
   * Called when connection is deemed open.
   *
   * @private
   */
  onOpen() {
    debug$5("socket open");
    this.readyState = "open";
    Socket.priorWebsocketSuccess = "websocket" === this.transport.name;
    this.emitReserved("open");
    this.flush();
    if ("open" === this.readyState && this.opts.upgrade) {
      debug$5("starting upgrade probes");
      for (let i = 0; i < this._upgrades.length; i++) {
        this._probe(this._upgrades[i]);
      }
    }
  }
  /**
   * Handles a packet.
   *
   * @private
   */
  _onPacket(packet) {
    if ("opening" === this.readyState || "open" === this.readyState || "closing" === this.readyState) {
      debug$5('socket receive: type "%s", data "%s"', packet.type, packet.data);
      this.emitReserved("packet", packet);
      this.emitReserved("heartbeat");
      switch (packet.type) {
        case "open":
          this.onHandshake(JSON.parse(packet.data));
          break;
        case "ping":
          this._sendPacket("pong");
          this.emitReserved("ping");
          this.emitReserved("pong");
          this._resetPingTimeout();
          break;
        case "error":
          const err = new Error("server error");
          err.code = packet.data;
          this._onError(err);
          break;
        case "message":
          this.emitReserved("data", packet.data);
          this.emitReserved("message", packet.data);
          break;
      }
    } else {
      debug$5('packet received with socket readyState "%s"', this.readyState);
    }
  }
  /**
   * Called upon handshake completion.
   *
   * @param {Object} data - handshake obj
   * @private
   */
  onHandshake(data) {
    this.emitReserved("handshake", data);
    this.id = data.sid;
    this.transport.query.sid = data.sid;
    this._upgrades = this._filterUpgrades(data.upgrades);
    this._pingInterval = data.pingInterval;
    this._pingTimeout = data.pingTimeout;
    this._maxPayload = data.maxPayload;
    this.onOpen();
    if ("closed" === this.readyState)
      return;
    this._resetPingTimeout();
  }
  /**
   * Sets and resets ping timeout timer based on server pings.
   *
   * @private
   */
  _resetPingTimeout() {
    this.clearTimeoutFn(this._pingTimeoutTimer);
    const delay = this._pingInterval + this._pingTimeout;
    this._pingTimeoutTime = Date.now() + delay;
    this._pingTimeoutTimer = this.setTimeoutFn(() => {
      this._onClose("ping timeout");
    }, delay);
    if (this.opts.autoUnref) {
      this._pingTimeoutTimer.unref();
    }
  }
  /**
   * Called on `drain` event
   *
   * @private
   */
  _onDrain() {
    this.writeBuffer.splice(0, this._prevBufferLen);
    this._prevBufferLen = 0;
    if (0 === this.writeBuffer.length) {
      this.emitReserved("drain");
    } else {
      this.flush();
    }
  }
  /**
   * Flush write buffers.
   *
   * @private
   */
  flush() {
    if ("closed" !== this.readyState && this.transport.writable && !this.upgrading && this.writeBuffer.length) {
      const packets = this._getWritablePackets();
      debug$5("flushing %d packets in socket", packets.length);
      this.transport.send(packets);
      this._prevBufferLen = packets.length;
      this.emitReserved("flush");
    }
  }
  /**
   * Ensure the encoded size of the writeBuffer is below the maxPayload value sent by the server (only for HTTP
   * long-polling)
   *
   * @private
   */
  _getWritablePackets() {
    const shouldCheckPayloadSize = this._maxPayload && this.transport.name === "polling" && this.writeBuffer.length > 1;
    if (!shouldCheckPayloadSize) {
      return this.writeBuffer;
    }
    let payloadSize = 1;
    for (let i = 0; i < this.writeBuffer.length; i++) {
      const data = this.writeBuffer[i].data;
      if (data) {
        payloadSize += byteLength(data);
      }
      if (i > 0 && payloadSize > this._maxPayload) {
        debug$5("only send %d out of %d packets", i, this.writeBuffer.length);
        return this.writeBuffer.slice(0, i);
      }
      payloadSize += 2;
    }
    debug$5("payload size is %d (max: %d)", payloadSize, this._maxPayload);
    return this.writeBuffer;
  }
  /**
   * Checks whether the heartbeat timer has expired but the socket has not yet been notified.
   *
   * Note: this method is private for now because it does not really fit the WebSocket API, but if we put it in the
   * `write()` method then the message would not be buffered by the Socket.IO client.
   *
   * @return {boolean}
   * @private
   */
  /* private */
  _hasPingExpired() {
    if (!this._pingTimeoutTime)
      return true;
    const hasExpired = Date.now() > this._pingTimeoutTime;
    if (hasExpired) {
      debug$5("throttled timer detected, scheduling connection close");
      this._pingTimeoutTime = 0;
      nextTick(() => {
        this._onClose("ping timeout");
      }, this.setTimeoutFn);
    }
    return hasExpired;
  }
  /**
   * Sends a message.
   *
   * @param {String} msg - message.
   * @param {Object} options.
   * @param {Function} fn - callback function.
   * @return {Socket} for chaining.
   */
  write(msg, options, fn) {
    this._sendPacket("message", msg, options, fn);
    return this;
  }
  /**
   * Sends a message. Alias of {@link Socket#write}.
   *
   * @param {String} msg - message.
   * @param {Object} options.
   * @param {Function} fn - callback function.
   * @return {Socket} for chaining.
   */
  send(msg, options, fn) {
    this._sendPacket("message", msg, options, fn);
    return this;
  }
  /**
   * Sends a packet.
   *
   * @param {String} type - packet type.
   * @param {String} data.
   * @param {Object} options.
   * @param {Function} fn - callback function.
   * @private
   */
  _sendPacket(type, data, options, fn) {
    if ("function" === typeof data) {
      fn = data;
      data = void 0;
    }
    if ("function" === typeof options) {
      fn = options;
      options = null;
    }
    if ("closing" === this.readyState || "closed" === this.readyState) {
      return;
    }
    options = options || {};
    options.compress = false !== options.compress;
    const packet = {
      type,
      data,
      options
    };
    this.emitReserved("packetCreate", packet);
    this.writeBuffer.push(packet);
    if (fn)
      this.once("flush", fn);
    this.flush();
  }
  /**
   * Closes the connection.
   */
  close() {
    const close = () => {
      this._onClose("forced close");
      debug$5("socket closing - telling transport to close");
      this.transport.close();
    };
    const cleanupAndClose = () => {
      this.off("upgrade", cleanupAndClose);
      this.off("upgradeError", cleanupAndClose);
      close();
    };
    const waitForUpgrade = () => {
      this.once("upgrade", cleanupAndClose);
      this.once("upgradeError", cleanupAndClose);
    };
    if ("opening" === this.readyState || "open" === this.readyState) {
      this.readyState = "closing";
      if (this.writeBuffer.length) {
        this.once("drain", () => {
          if (this.upgrading) {
            waitForUpgrade();
          } else {
            close();
          }
        });
      } else if (this.upgrading) {
        waitForUpgrade();
      } else {
        close();
      }
    }
    return this;
  }
  /**
   * Called upon transport error
   *
   * @private
   */
  _onError(err) {
    debug$5("socket error %j", err);
    Socket.priorWebsocketSuccess = false;
    if (this.opts.tryAllTransports && this.transports.length > 1 && this.readyState === "opening") {
      debug$5("trying next transport");
      this.transports.shift();
      return this._open();
    }
    this.emitReserved("error", err);
    this._onClose("transport error", err);
  }
  /**
   * Called upon transport close.
   *
   * @private
   */
  _onClose(reason, description) {
    if ("opening" === this.readyState || "open" === this.readyState || "closing" === this.readyState) {
      debug$5('socket close with reason: "%s"', reason);
      this.clearTimeoutFn(this._pingTimeoutTimer);
      this.transport.removeAllListeners("close");
      this.transport.close();
      this.transport.removeAllListeners();
      if (withEventListeners) {
        if (this._beforeunloadEventListener) {
          removeEventListener("beforeunload", this._beforeunloadEventListener, false);
        }
        if (this._offlineEventListener) {
          const i = OFFLINE_EVENT_LISTENERS.indexOf(this._offlineEventListener);
          if (i !== -1) {
            debug$5("removing listener for the 'offline' event");
            OFFLINE_EVENT_LISTENERS.splice(i, 1);
          }
        }
      }
      this.readyState = "closed";
      this.id = null;
      this.emitReserved("close", reason, description);
      this.writeBuffer = [];
      this._prevBufferLen = 0;
    }
  }
  /**
   * Filters upgrades, returning only those matching client transports.
   *
   * @param {Array} upgrades - server upgrades
   * @private
   */
  _filterUpgrades(upgrades) {
    const filteredUpgrades = [];
    for (let i = 0; i < upgrades.length; i++) {
      if (~this.transports.indexOf(upgrades[i]))
        filteredUpgrades.push(upgrades[i]);
    }
    return filteredUpgrades;
  }
};
Socket$1.protocol = protocol;
const debug$4 = debugModule("socket.io-client:url");
function url(uri, path2 = "", loc) {
  let obj = uri;
  loc = loc || typeof location !== "undefined" && location;
  if (null == uri)
    uri = loc.protocol + "//" + loc.host;
  if (typeof uri === "string") {
    if ("/" === uri.charAt(0)) {
      if ("/" === uri.charAt(1)) {
        uri = loc.protocol + uri;
      } else {
        uri = loc.host + uri;
      }
    }
    if (!/^(https?|wss?):\/\//.test(uri)) {
      debug$4("protocol-less url %s", uri);
      if ("undefined" !== typeof loc) {
        uri = loc.protocol + "//" + uri;
      } else {
        uri = "https://" + uri;
      }
    }
    debug$4("parse %s", uri);
    obj = parse(uri);
  }
  if (!obj.port) {
    if (/^(http|ws)$/.test(obj.protocol)) {
      obj.port = "80";
    } else if (/^(http|ws)s$/.test(obj.protocol)) {
      obj.port = "443";
    }
  }
  obj.path = obj.path || "/";
  const ipv6 = obj.host.indexOf(":") !== -1;
  const host = ipv6 ? "[" + obj.host + "]" : obj.host;
  obj.id = obj.protocol + "://" + host + ":" + obj.port + path2;
  obj.href = obj.protocol + "://" + host + (loc && loc.port === obj.port ? "" : ":" + obj.port);
  return obj;
}
const withNativeArrayBuffer = typeof ArrayBuffer === "function";
const isView = (obj) => {
  return typeof ArrayBuffer.isView === "function" ? ArrayBuffer.isView(obj) : obj.buffer instanceof ArrayBuffer;
};
const toString = Object.prototype.toString;
const withNativeBlob = typeof Blob === "function" || typeof Blob !== "undefined" && toString.call(Blob) === "[object BlobConstructor]";
const withNativeFile = typeof File === "function" || typeof File !== "undefined" && toString.call(File) === "[object FileConstructor]";
function isBinary(obj) {
  return withNativeArrayBuffer && (obj instanceof ArrayBuffer || isView(obj)) || withNativeBlob && obj instanceof Blob || withNativeFile && obj instanceof File;
}
function hasBinary(obj, toJSON) {
  if (!obj || typeof obj !== "object") {
    return false;
  }
  if (Array.isArray(obj)) {
    for (let i = 0, l = obj.length; i < l; i++) {
      if (hasBinary(obj[i])) {
        return true;
      }
    }
    return false;
  }
  if (isBinary(obj)) {
    return true;
  }
  if (obj.toJSON && typeof obj.toJSON === "function" && arguments.length === 1) {
    return hasBinary(obj.toJSON(), true);
  }
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && hasBinary(obj[key])) {
      return true;
    }
  }
  return false;
}
function deconstructPacket(packet) {
  const buffers = [];
  const packetData = packet.data;
  const pack = packet;
  pack.data = _deconstructPacket(packetData, buffers);
  pack.attachments = buffers.length;
  return { packet: pack, buffers };
}
function _deconstructPacket(data, buffers, toJSON) {
  if (!data)
    return data;
  if (isBinary(data)) {
    const placeholder = { _placeholder: true, num: buffers.length };
    buffers.push(data);
    return placeholder;
  } else if (Array.isArray(data)) {
    const newData = new Array(data.length);
    for (let i = 0; i < data.length; i++) {
      newData[i] = _deconstructPacket(data[i], buffers);
    }
    return newData;
  } else if (typeof data === "object" && !(data instanceof Date)) {
    if (data.toJSON && typeof data.toJSON === "function" && !toJSON) {
      return _deconstructPacket(data.toJSON(), buffers, true);
    }
    const newData = {};
    for (const key in data) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        newData[key] = _deconstructPacket(data[key], buffers);
      }
    }
    return newData;
  }
  return data;
}
function reconstructPacket(packet, buffers) {
  packet.data = _reconstructPacket(packet.data, buffers);
  delete packet.attachments;
  return packet;
}
function _reconstructPacket(data, buffers) {
  if (!data)
    return data;
  if (data && data._placeholder === true) {
    const isIndexValid = typeof data.num === "number" && data.num >= 0 && data.num < buffers.length;
    if (isIndexValid) {
      return buffers[data.num];
    } else {
      throw new Error("illegal attachments");
    }
  } else if (Array.isArray(data)) {
    for (let i = 0; i < data.length; i++) {
      data[i] = _reconstructPacket(data[i], buffers);
    }
  } else if (typeof data === "object") {
    for (const key in data) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        data[key] = _reconstructPacket(data[key], buffers);
      }
    }
  }
  return data;
}
const debug$3 = debugModule("socket.io-parser");
const RESERVED_EVENTS$1 = [
  "connect",
  // used on the client side
  "connect_error",
  // used on the client side
  "disconnect",
  // used on both sides
  "disconnecting",
  // used on the server side
  "newListener",
  // used by the Node.js EventEmitter
  "removeListener"
  // used by the Node.js EventEmitter
];
var PacketType;
(function(PacketType2) {
  PacketType2[PacketType2["CONNECT"] = 0] = "CONNECT";
  PacketType2[PacketType2["DISCONNECT"] = 1] = "DISCONNECT";
  PacketType2[PacketType2["EVENT"] = 2] = "EVENT";
  PacketType2[PacketType2["ACK"] = 3] = "ACK";
  PacketType2[PacketType2["CONNECT_ERROR"] = 4] = "CONNECT_ERROR";
  PacketType2[PacketType2["BINARY_EVENT"] = 5] = "BINARY_EVENT";
  PacketType2[PacketType2["BINARY_ACK"] = 6] = "BINARY_ACK";
})(PacketType || (PacketType = {}));
class Encoder {
  /**
   * Encoder constructor
   *
   * @param {function} replacer - custom replacer to pass down to JSON.parse
   */
  constructor(replacer) {
    this.replacer = replacer;
  }
  /**
   * Encode a packet as a single string if non-binary, or as a
   * buffer sequence, depending on packet type.
   *
   * @param {Object} obj - packet object
   */
  encode(obj) {
    debug$3("encoding packet %j", obj);
    if (obj.type === PacketType.EVENT || obj.type === PacketType.ACK) {
      if (hasBinary(obj)) {
        return this.encodeAsBinary({
          type: obj.type === PacketType.EVENT ? PacketType.BINARY_EVENT : PacketType.BINARY_ACK,
          nsp: obj.nsp,
          data: obj.data,
          id: obj.id
        });
      }
    }
    return [this.encodeAsString(obj)];
  }
  /**
   * Encode packet as string.
   */
  encodeAsString(obj) {
    let str2 = "" + obj.type;
    if (obj.type === PacketType.BINARY_EVENT || obj.type === PacketType.BINARY_ACK) {
      str2 += obj.attachments + "-";
    }
    if (obj.nsp && "/" !== obj.nsp) {
      str2 += obj.nsp + ",";
    }
    if (null != obj.id) {
      str2 += obj.id;
    }
    if (null != obj.data) {
      str2 += JSON.stringify(obj.data, this.replacer);
    }
    debug$3("encoded %j as %s", obj, str2);
    return str2;
  }
  /**
   * Encode packet as 'buffer sequence' by removing blobs, and
   * deconstructing packet into object with placeholders and
   * a list of buffers.
   */
  encodeAsBinary(obj) {
    const deconstruction = deconstructPacket(obj);
    const pack = this.encodeAsString(deconstruction.packet);
    const buffers = deconstruction.buffers;
    buffers.unshift(pack);
    return buffers;
  }
}
class Decoder extends Emitter {
  /**
   * Decoder constructor
   */
  constructor(opts) {
    super();
    this.opts = Object.assign({
      reviver: void 0,
      maxAttachments: 10
    }, typeof opts === "function" ? { reviver: opts } : opts);
  }
  /**
   * Decodes an encoded packet string into packet JSON.
   *
   * @param {String} obj - encoded packet
   */
  add(obj) {
    let packet;
    if (typeof obj === "string") {
      if (this.reconstructor) {
        throw new Error("got plaintext data when reconstructing a packet");
      }
      packet = this.decodeString(obj);
      const isBinaryEvent = packet.type === PacketType.BINARY_EVENT;
      if (isBinaryEvent || packet.type === PacketType.BINARY_ACK) {
        packet.type = isBinaryEvent ? PacketType.EVENT : PacketType.ACK;
        this.reconstructor = new BinaryReconstructor(packet);
      } else {
        super.emitReserved("decoded", packet);
      }
    } else if (isBinary(obj) || obj.base64) {
      if (!this.reconstructor) {
        throw new Error("got binary data when not reconstructing a packet");
      } else {
        packet = this.reconstructor.takeBinaryData(obj);
        if (packet) {
          this.reconstructor = null;
          super.emitReserved("decoded", packet);
        }
      }
    } else {
      throw new Error("Unknown type: " + obj);
    }
  }
  /**
   * Decode a packet String (JSON data)
   *
   * @param {String} str
   * @return {Object} packet
   */
  decodeString(str2) {
    let i = 0;
    const p = {
      type: Number(str2.charAt(0))
    };
    if (PacketType[p.type] === void 0) {
      throw new Error("unknown packet type " + p.type);
    }
    if (p.type === PacketType.BINARY_EVENT || p.type === PacketType.BINARY_ACK) {
      const start2 = i + 1;
      while (str2.charAt(++i) !== "-" && i != str2.length) {
      }
      const buf = str2.substring(start2, i);
      if (buf != Number(buf) || str2.charAt(i) !== "-") {
        throw new Error("Illegal attachments");
      }
      const n = Number(buf);
      if (!isInteger(n) || n < 1) {
        throw new Error("Illegal attachments");
      } else if (n > this.opts.maxAttachments) {
        throw new Error("too many attachments");
      }
      p.attachments = n;
    }
    if ("/" === str2.charAt(i + 1)) {
      const start2 = i + 1;
      while (++i) {
        const c = str2.charAt(i);
        if ("," === c)
          break;
        if (i === str2.length)
          break;
      }
      p.nsp = str2.substring(start2, i);
    } else {
      p.nsp = "/";
    }
    const next = str2.charAt(i + 1);
    if ("" !== next && Number(next) == next) {
      const start2 = i + 1;
      while (++i) {
        const c = str2.charAt(i);
        if (null == c || Number(c) != c) {
          --i;
          break;
        }
        if (i === str2.length)
          break;
      }
      p.id = Number(str2.substring(start2, i + 1));
    }
    if (str2.charAt(++i)) {
      const payload = this.tryParse(str2.substr(i));
      if (Decoder.isPayloadValid(p.type, payload)) {
        p.data = payload;
      } else {
        throw new Error("invalid payload");
      }
    }
    debug$3("decoded %s as %j", str2, p);
    return p;
  }
  tryParse(str2) {
    try {
      return JSON.parse(str2, this.opts.reviver);
    } catch (e) {
      return false;
    }
  }
  static isPayloadValid(type, payload) {
    switch (type) {
      case PacketType.CONNECT:
        return isObject(payload);
      case PacketType.DISCONNECT:
        return payload === void 0;
      case PacketType.CONNECT_ERROR:
        return typeof payload === "string" || isObject(payload);
      case PacketType.EVENT:
      case PacketType.BINARY_EVENT:
        return Array.isArray(payload) && (typeof payload[0] === "number" || typeof payload[0] === "string" && RESERVED_EVENTS$1.indexOf(payload[0]) === -1);
      case PacketType.ACK:
      case PacketType.BINARY_ACK:
        return Array.isArray(payload);
    }
  }
  /**
   * Deallocates a parser's resources
   */
  destroy() {
    if (this.reconstructor) {
      this.reconstructor.finishedReconstruction();
      this.reconstructor = null;
    }
  }
}
class BinaryReconstructor {
  constructor(packet) {
    this.packet = packet;
    this.buffers = [];
    this.reconPack = packet;
  }
  /**
   * Method to be called when binary data received from connection
   * after a BINARY_EVENT packet.
   *
   * @param {Buffer | ArrayBuffer} binData - the raw binary data received
   * @return {null | Object} returns null if more binary data is expected or
   *   a reconstructed packet object if all buffers have been received.
   */
  takeBinaryData(binData) {
    this.buffers.push(binData);
    if (this.buffers.length === this.reconPack.attachments) {
      const packet = reconstructPacket(this.reconPack, this.buffers);
      this.finishedReconstruction();
      return packet;
    }
    return null;
  }
  /**
   * Cleans up binary packet reconstruction variables.
   */
  finishedReconstruction() {
    this.reconPack = null;
    this.buffers = [];
  }
}
const isInteger = Number.isInteger || function(value2) {
  return typeof value2 === "number" && isFinite(value2) && Math.floor(value2) === value2;
};
function isObject(value2) {
  return Object.prototype.toString.call(value2) === "[object Object]";
}
const parser = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  Decoder,
  Encoder,
  get PacketType() {
    return PacketType;
  }
}, Symbol.toStringTag, { value: "Module" }));
function on(obj, ev, fn) {
  obj.on(ev, fn);
  return function subDestroy() {
    obj.off(ev, fn);
  };
}
const debug$2 = debugModule("socket.io-client:socket");
const RESERVED_EVENTS = Object.freeze({
  connect: 1,
  connect_error: 1,
  disconnect: 1,
  disconnecting: 1,
  // EventEmitter reserved events: https://nodejs.org/api/events.html#events_event_newlistener
  newListener: 1,
  removeListener: 1
});
class Socket2 extends Emitter {
  /**
   * `Socket` constructor.
   */
  constructor(io, nsp, opts) {
    super();
    this.connected = false;
    this.recovered = false;
    this.receiveBuffer = [];
    this.sendBuffer = [];
    this._queue = [];
    this._queueSeq = 0;
    this.ids = 0;
    this.acks = {};
    this.flags = {};
    this.io = io;
    this.nsp = nsp;
    if (opts && opts.auth) {
      this.auth = opts.auth;
    }
    this._opts = Object.assign({}, opts);
    if (this.io._autoConnect)
      this.open();
  }
  /**
   * Whether the socket is currently disconnected
   *
   * @example
   * const socket = io();
   *
   * socket.on("connect", () => {
   *   console.log(socket.disconnected); // false
   * });
   *
   * socket.on("disconnect", () => {
   *   console.log(socket.disconnected); // true
   * });
   */
  get disconnected() {
    return !this.connected;
  }
  /**
   * Subscribe to open, close and packet events
   *
   * @private
   */
  subEvents() {
    if (this.subs)
      return;
    const io = this.io;
    this.subs = [
      on(io, "open", this.onopen.bind(this)),
      on(io, "packet", this.onpacket.bind(this)),
      on(io, "error", this.onerror.bind(this)),
      on(io, "close", this.onclose.bind(this))
    ];
  }
  /**
   * Whether the Socket will try to reconnect when its Manager connects or reconnects.
   *
   * @example
   * const socket = io();
   *
   * console.log(socket.active); // true
   *
   * socket.on("disconnect", (reason) => {
   *   if (reason === "io server disconnect") {
   *     // the disconnection was initiated by the server, you need to manually reconnect
   *     console.log(socket.active); // false
   *   }
   *   // else the socket will automatically try to reconnect
   *   console.log(socket.active); // true
   * });
   */
  get active() {
    return !!this.subs;
  }
  /**
   * "Opens" the socket.
   *
   * @example
   * const socket = io({
   *   autoConnect: false
   * });
   *
   * socket.connect();
   */
  connect() {
    if (this.connected)
      return this;
    this.subEvents();
    if (!this.io["_reconnecting"])
      this.io.open();
    if ("open" === this.io._readyState)
      this.onopen();
    return this;
  }
  /**
   * Alias for {@link connect()}.
   */
  open() {
    return this.connect();
  }
  /**
   * Sends a `message` event.
   *
   * This method mimics the WebSocket.send() method.
   *
   * @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/send
   *
   * @example
   * socket.send("hello");
   *
   * // this is equivalent to
   * socket.emit("message", "hello");
   *
   * @return self
   */
  send(...args) {
    args.unshift("message");
    this.emit.apply(this, args);
    return this;
  }
  /**
   * Override `emit`.
   * If the event is in `events`, it's emitted normally.
   *
   * @example
   * socket.emit("hello", "world");
   *
   * // all serializable datastructures are supported (no need to call JSON.stringify)
   * socket.emit("hello", 1, "2", { 3: ["4"], 5: Uint8Array.from([6]) });
   *
   * // with an acknowledgement from the server
   * socket.emit("hello", "world", (val) => {
   *   // ...
   * });
   *
   * @return self
   */
  emit(ev, ...args) {
    var _a, _b, _c;
    if (RESERVED_EVENTS.hasOwnProperty(ev)) {
      throw new Error('"' + ev.toString() + '" is a reserved event name');
    }
    args.unshift(ev);
    if (this._opts.retries && !this.flags.fromQueue && !this.flags.volatile) {
      this._addToQueue(args);
      return this;
    }
    const packet = {
      type: PacketType.EVENT,
      data: args
    };
    packet.options = {};
    packet.options.compress = this.flags.compress !== false;
    if ("function" === typeof args[args.length - 1]) {
      const id = this.ids++;
      debug$2("emitting packet with ack id %d", id);
      const ack = args.pop();
      this._registerAckCallback(id, ack);
      packet.id = id;
    }
    const isTransportWritable = (_b = (_a = this.io.engine) === null || _a === void 0 ? void 0 : _a.transport) === null || _b === void 0 ? void 0 : _b.writable;
    const isConnected = this.connected && !((_c = this.io.engine) === null || _c === void 0 ? void 0 : _c._hasPingExpired());
    const discardPacket = this.flags.volatile && !isTransportWritable;
    if (discardPacket) {
      debug$2("discard packet as the transport is not currently writable");
    } else if (isConnected) {
      this.notifyOutgoingListeners(packet);
      this.packet(packet);
    } else {
      this.sendBuffer.push(packet);
    }
    this.flags = {};
    return this;
  }
  /**
   * @private
   */
  _registerAckCallback(id, ack) {
    var _a;
    const timeout = (_a = this.flags.timeout) !== null && _a !== void 0 ? _a : this._opts.ackTimeout;
    if (timeout === void 0) {
      this.acks[id] = ack;
      return;
    }
    const timer = this.io.setTimeoutFn(() => {
      delete this.acks[id];
      for (let i = 0; i < this.sendBuffer.length; i++) {
        if (this.sendBuffer[i].id === id) {
          debug$2("removing packet with ack id %d from the buffer", id);
          this.sendBuffer.splice(i, 1);
        }
      }
      debug$2("event with ack id %d has timed out after %d ms", id, timeout);
      ack.call(this, new Error("operation has timed out"));
    }, timeout);
    const fn = (...args) => {
      this.io.clearTimeoutFn(timer);
      ack.apply(this, args);
    };
    fn.withError = true;
    this.acks[id] = fn;
  }
  /**
   * Emits an event and waits for an acknowledgement
   *
   * @example
   * // without timeout
   * const response = await socket.emitWithAck("hello", "world");
   *
   * // with a specific timeout
   * try {
   *   const response = await socket.timeout(1000).emitWithAck("hello", "world");
   * } catch (err) {
   *   // the server did not acknowledge the event in the given delay
   * }
   *
   * @return a Promise that will be fulfilled when the server acknowledges the event
   */
  emitWithAck(ev, ...args) {
    return new Promise((resolve, reject) => {
      const fn = (arg1, arg2) => {
        return arg1 ? reject(arg1) : resolve(arg2);
      };
      fn.withError = true;
      args.push(fn);
      this.emit(ev, ...args);
    });
  }
  /**
   * Add the packet to the queue.
   * @param args
   * @private
   */
  _addToQueue(args) {
    let ack;
    if (typeof args[args.length - 1] === "function") {
      ack = args.pop();
    }
    const packet = {
      id: this._queueSeq++,
      tryCount: 0,
      pending: false,
      args,
      flags: Object.assign({ fromQueue: true }, this.flags)
    };
    args.push((err, ...responseArgs) => {
      if (packet !== this._queue[0]) {
        return debug$2("packet [%d] already acknowledged", packet.id);
      }
      const hasError = err !== null;
      if (hasError) {
        if (packet.tryCount > this._opts.retries) {
          debug$2("packet [%d] is discarded after %d tries", packet.id, packet.tryCount);
          this._queue.shift();
          if (ack) {
            ack(err);
          }
        }
      } else {
        debug$2("packet [%d] was successfully sent", packet.id);
        this._queue.shift();
        if (ack) {
          ack(null, ...responseArgs);
        }
      }
      packet.pending = false;
      return this._drainQueue();
    });
    this._queue.push(packet);
    this._drainQueue();
  }
  /**
   * Send the first packet of the queue, and wait for an acknowledgement from the server.
   * @param force - whether to resend a packet that has not been acknowledged yet
   *
   * @private
   */
  _drainQueue(force = false) {
    debug$2("draining queue");
    if (!this.connected || this._queue.length === 0) {
      return;
    }
    const packet = this._queue[0];
    if (packet.pending && !force) {
      debug$2("packet [%d] has already been sent and is waiting for an ack", packet.id);
      return;
    }
    packet.pending = true;
    packet.tryCount++;
    debug$2("sending packet [%d] (try n°%d)", packet.id, packet.tryCount);
    this.flags = packet.flags;
    this.emit.apply(this, packet.args);
  }
  /**
   * Sends a packet.
   *
   * @param packet
   * @private
   */
  packet(packet) {
    packet.nsp = this.nsp;
    this.io._packet(packet);
  }
  /**
   * Called upon engine `open`.
   *
   * @private
   */
  onopen() {
    debug$2("transport is open - connecting");
    if (typeof this.auth == "function") {
      this.auth((data) => {
        this._sendConnectPacket(data);
      });
    } else {
      this._sendConnectPacket(this.auth);
    }
  }
  /**
   * Sends a CONNECT packet to initiate the Socket.IO session.
   *
   * @param data
   * @private
   */
  _sendConnectPacket(data) {
    this.packet({
      type: PacketType.CONNECT,
      data: this._pid ? Object.assign({ pid: this._pid, offset: this._lastOffset }, data) : data
    });
  }
  /**
   * Called upon engine or manager `error`.
   *
   * @param err
   * @private
   */
  onerror(err) {
    if (!this.connected) {
      this.emitReserved("connect_error", err);
    }
  }
  /**
   * Called upon engine `close`.
   *
   * @param reason
   * @param description
   * @private
   */
  onclose(reason, description) {
    debug$2("close (%s)", reason);
    this.connected = false;
    delete this.id;
    this.emitReserved("disconnect", reason, description);
    this._clearAcks();
  }
  /**
   * Clears the acknowledgement handlers upon disconnection, since the client will never receive an acknowledgement from
   * the server.
   *
   * @private
   */
  _clearAcks() {
    Object.keys(this.acks).forEach((id) => {
      const isBuffered = this.sendBuffer.some((packet) => String(packet.id) === id);
      if (!isBuffered) {
        const ack = this.acks[id];
        delete this.acks[id];
        if (ack.withError) {
          ack.call(this, new Error("socket has been disconnected"));
        }
      }
    });
  }
  /**
   * Called with socket packet.
   *
   * @param packet
   * @private
   */
  onpacket(packet) {
    const sameNamespace = packet.nsp === this.nsp;
    if (!sameNamespace)
      return;
    switch (packet.type) {
      case PacketType.CONNECT:
        if (packet.data && packet.data.sid) {
          this.onconnect(packet.data.sid, packet.data.pid);
        } else {
          this.emitReserved("connect_error", new Error("It seems you are trying to reach a Socket.IO server in v2.x with a v3.x client, but they are not compatible (more information here: https://socket.io/docs/v3/migrating-from-2-x-to-3-0/)"));
        }
        break;
      case PacketType.EVENT:
      case PacketType.BINARY_EVENT:
        this.onevent(packet);
        break;
      case PacketType.ACK:
      case PacketType.BINARY_ACK:
        this.onack(packet);
        break;
      case PacketType.DISCONNECT:
        this.ondisconnect();
        break;
      case PacketType.CONNECT_ERROR:
        this.destroy();
        const err = new Error(packet.data.message);
        err.data = packet.data.data;
        this.emitReserved("connect_error", err);
        break;
    }
  }
  /**
   * Called upon a server event.
   *
   * @param packet
   * @private
   */
  onevent(packet) {
    const args = packet.data || [];
    debug$2("emitting event %j", args);
    if (null != packet.id) {
      debug$2("attaching ack callback to event");
      args.push(this.ack(packet.id));
    }
    if (this.connected) {
      this.emitEvent(args);
    } else {
      this.receiveBuffer.push(Object.freeze(args));
    }
  }
  emitEvent(args) {
    if (this._anyListeners && this._anyListeners.length) {
      const listeners = this._anyListeners.slice();
      for (const listener of listeners) {
        listener.apply(this, args);
      }
    }
    super.emit.apply(this, args);
    if (this._pid && args.length && typeof args[args.length - 1] === "string") {
      this._lastOffset = args[args.length - 1];
    }
  }
  /**
   * Produces an ack callback to emit with an event.
   *
   * @private
   */
  ack(id) {
    const self = this;
    let sent = false;
    return function(...args) {
      if (sent)
        return;
      sent = true;
      debug$2("sending ack %j", args);
      self.packet({
        type: PacketType.ACK,
        id,
        data: args
      });
    };
  }
  /**
   * Called upon a server acknowledgement.
   *
   * @param packet
   * @private
   */
  onack(packet) {
    const ack = this.acks[packet.id];
    if (typeof ack !== "function") {
      debug$2("bad ack %s", packet.id);
      return;
    }
    delete this.acks[packet.id];
    debug$2("calling ack %s with %j", packet.id, packet.data);
    if (ack.withError) {
      packet.data.unshift(null);
    }
    ack.apply(this, packet.data);
  }
  /**
   * Called upon server connect.
   *
   * @private
   */
  onconnect(id, pid) {
    debug$2("socket connected with id %s", id);
    this.id = id;
    this.recovered = pid && this._pid === pid;
    this._pid = pid;
    this.connected = true;
    this.emitBuffered();
    this._drainQueue(true);
    this.emitReserved("connect");
  }
  /**
   * Emit buffered events (received and emitted).
   *
   * @private
   */
  emitBuffered() {
    this.receiveBuffer.forEach((args) => this.emitEvent(args));
    this.receiveBuffer = [];
    this.sendBuffer.forEach((packet) => {
      this.notifyOutgoingListeners(packet);
      this.packet(packet);
    });
    this.sendBuffer = [];
  }
  /**
   * Called upon server disconnect.
   *
   * @private
   */
  ondisconnect() {
    debug$2("server disconnect (%s)", this.nsp);
    this.destroy();
    this.onclose("io server disconnect");
  }
  /**
   * Called upon forced client/server side disconnections,
   * this method ensures the manager stops tracking us and
   * that reconnections don't get triggered for this.
   *
   * @private
   */
  destroy() {
    if (this.subs) {
      this.subs.forEach((subDestroy) => subDestroy());
      this.subs = void 0;
    }
    this.io["_destroy"](this);
  }
  /**
   * Disconnects the socket manually. In that case, the socket will not try to reconnect.
   *
   * If this is the last active Socket instance of the {@link Manager}, the low-level connection will be closed.
   *
   * @example
   * const socket = io();
   *
   * socket.on("disconnect", (reason) => {
   *   // console.log(reason); prints "io client disconnect"
   * });
   *
   * socket.disconnect();
   *
   * @return self
   */
  disconnect() {
    if (this.connected) {
      debug$2("performing disconnect (%s)", this.nsp);
      this.packet({ type: PacketType.DISCONNECT });
    }
    this.destroy();
    if (this.connected) {
      this.onclose("io client disconnect");
    }
    return this;
  }
  /**
   * Alias for {@link disconnect()}.
   *
   * @return self
   */
  close() {
    return this.disconnect();
  }
  /**
   * Sets the compress flag.
   *
   * @example
   * socket.compress(false).emit("hello");
   *
   * @param compress - if `true`, compresses the sending data
   * @return self
   */
  compress(compress) {
    this.flags.compress = compress;
    return this;
  }
  /**
   * Sets a modifier for a subsequent event emission that the event message will be dropped when this socket is not
   * ready to send messages.
   *
   * @example
   * socket.volatile.emit("hello"); // the server may or may not receive it
   *
   * @returns self
   */
  get volatile() {
    this.flags.volatile = true;
    return this;
  }
  /**
   * Sets a modifier for a subsequent event emission that the callback will be called with an error when the
   * given number of milliseconds have elapsed without an acknowledgement from the server:
   *
   * @example
   * socket.timeout(5000).emit("my-event", (err) => {
   *   if (err) {
   *     // the server did not acknowledge the event in the given delay
   *   }
   * });
   *
   * @returns self
   */
  timeout(timeout) {
    this.flags.timeout = timeout;
    return this;
  }
  /**
   * Adds a listener that will be fired when any event is emitted. The event name is passed as the first argument to the
   * callback.
   *
   * @example
   * socket.onAny((event, ...args) => {
   *   console.log(`got ${event}`);
   * });
   *
   * @param listener
   */
  onAny(listener) {
    this._anyListeners = this._anyListeners || [];
    this._anyListeners.push(listener);
    return this;
  }
  /**
   * Adds a listener that will be fired when any event is emitted. The event name is passed as the first argument to the
   * callback. The listener is added to the beginning of the listeners array.
   *
   * @example
   * socket.prependAny((event, ...args) => {
   *   console.log(`got event ${event}`);
   * });
   *
   * @param listener
   */
  prependAny(listener) {
    this._anyListeners = this._anyListeners || [];
    this._anyListeners.unshift(listener);
    return this;
  }
  /**
   * Removes the listener that will be fired when any event is emitted.
   *
   * @example
   * const catchAllListener = (event, ...args) => {
   *   console.log(`got event ${event}`);
   * }
   *
   * socket.onAny(catchAllListener);
   *
   * // remove a specific listener
   * socket.offAny(catchAllListener);
   *
   * // or remove all listeners
   * socket.offAny();
   *
   * @param listener
   */
  offAny(listener) {
    if (!this._anyListeners) {
      return this;
    }
    if (listener) {
      const listeners = this._anyListeners;
      for (let i = 0; i < listeners.length; i++) {
        if (listener === listeners[i]) {
          listeners.splice(i, 1);
          return this;
        }
      }
    } else {
      this._anyListeners = [];
    }
    return this;
  }
  /**
   * Returns an array of listeners that are listening for any event that is specified. This array can be manipulated,
   * e.g. to remove listeners.
   */
  listenersAny() {
    return this._anyListeners || [];
  }
  /**
   * Adds a listener that will be fired when any event is emitted. The event name is passed as the first argument to the
   * callback.
   *
   * Note: acknowledgements sent to the server are not included.
   *
   * @example
   * socket.onAnyOutgoing((event, ...args) => {
   *   console.log(`sent event ${event}`);
   * });
   *
   * @param listener
   */
  onAnyOutgoing(listener) {
    this._anyOutgoingListeners = this._anyOutgoingListeners || [];
    this._anyOutgoingListeners.push(listener);
    return this;
  }
  /**
   * Adds a listener that will be fired when any event is emitted. The event name is passed as the first argument to the
   * callback. The listener is added to the beginning of the listeners array.
   *
   * Note: acknowledgements sent to the server are not included.
   *
   * @example
   * socket.prependAnyOutgoing((event, ...args) => {
   *   console.log(`sent event ${event}`);
   * });
   *
   * @param listener
   */
  prependAnyOutgoing(listener) {
    this._anyOutgoingListeners = this._anyOutgoingListeners || [];
    this._anyOutgoingListeners.unshift(listener);
    return this;
  }
  /**
   * Removes the listener that will be fired when any event is emitted.
   *
   * @example
   * const catchAllListener = (event, ...args) => {
   *   console.log(`sent event ${event}`);
   * }
   *
   * socket.onAnyOutgoing(catchAllListener);
   *
   * // remove a specific listener
   * socket.offAnyOutgoing(catchAllListener);
   *
   * // or remove all listeners
   * socket.offAnyOutgoing();
   *
   * @param [listener] - the catch-all listener (optional)
   */
  offAnyOutgoing(listener) {
    if (!this._anyOutgoingListeners) {
      return this;
    }
    if (listener) {
      const listeners = this._anyOutgoingListeners;
      for (let i = 0; i < listeners.length; i++) {
        if (listener === listeners[i]) {
          listeners.splice(i, 1);
          return this;
        }
      }
    } else {
      this._anyOutgoingListeners = [];
    }
    return this;
  }
  /**
   * Returns an array of listeners that are listening for any event that is specified. This array can be manipulated,
   * e.g. to remove listeners.
   */
  listenersAnyOutgoing() {
    return this._anyOutgoingListeners || [];
  }
  /**
   * Notify the listeners for each packet sent
   *
   * @param packet
   *
   * @private
   */
  notifyOutgoingListeners(packet) {
    if (this._anyOutgoingListeners && this._anyOutgoingListeners.length) {
      const listeners = this._anyOutgoingListeners.slice();
      for (const listener of listeners) {
        listener.apply(this, packet.data);
      }
    }
  }
}
function Backoff(opts) {
  opts = opts || {};
  this.ms = opts.min || 100;
  this.max = opts.max || 1e4;
  this.factor = opts.factor || 2;
  this.jitter = opts.jitter > 0 && opts.jitter <= 1 ? opts.jitter : 0;
  this.attempts = 0;
}
Backoff.prototype.duration = function() {
  var ms2 = this.ms * Math.pow(this.factor, this.attempts++);
  if (this.jitter) {
    var rand = Math.random();
    var deviation = Math.floor(rand * this.jitter * ms2);
    ms2 = (Math.floor(rand * 10) & 1) == 0 ? ms2 - deviation : ms2 + deviation;
  }
  return Math.min(ms2, this.max) | 0;
};
Backoff.prototype.reset = function() {
  this.attempts = 0;
};
Backoff.prototype.setMin = function(min) {
  this.ms = min;
};
Backoff.prototype.setMax = function(max) {
  this.max = max;
};
Backoff.prototype.setJitter = function(jitter) {
  this.jitter = jitter;
};
const debug$1 = debugModule("socket.io-client:manager");
class Manager extends Emitter {
  constructor(uri, opts) {
    var _a;
    super();
    this.nsps = {};
    this.subs = [];
    if (uri && "object" === typeof uri) {
      opts = uri;
      uri = void 0;
    }
    opts = opts || {};
    opts.path = opts.path || "/socket.io";
    this.opts = opts;
    installTimerFunctions(this, opts);
    this.reconnection(opts.reconnection !== false);
    this.reconnectionAttempts(opts.reconnectionAttempts || Infinity);
    this.reconnectionDelay(opts.reconnectionDelay || 1e3);
    this.reconnectionDelayMax(opts.reconnectionDelayMax || 5e3);
    this.randomizationFactor((_a = opts.randomizationFactor) !== null && _a !== void 0 ? _a : 0.5);
    this.backoff = new Backoff({
      min: this.reconnectionDelay(),
      max: this.reconnectionDelayMax(),
      jitter: this.randomizationFactor()
    });
    this.timeout(null == opts.timeout ? 2e4 : opts.timeout);
    this._readyState = "closed";
    this.uri = uri;
    const _parser = opts.parser || parser;
    this.encoder = new _parser.Encoder();
    this.decoder = new _parser.Decoder();
    this._autoConnect = opts.autoConnect !== false;
    if (this._autoConnect)
      this.open();
  }
  reconnection(v) {
    if (!arguments.length)
      return this._reconnection;
    this._reconnection = !!v;
    if (!v) {
      this.skipReconnect = true;
    }
    return this;
  }
  reconnectionAttempts(v) {
    if (v === void 0)
      return this._reconnectionAttempts;
    this._reconnectionAttempts = v;
    return this;
  }
  reconnectionDelay(v) {
    var _a;
    if (v === void 0)
      return this._reconnectionDelay;
    this._reconnectionDelay = v;
    (_a = this.backoff) === null || _a === void 0 ? void 0 : _a.setMin(v);
    return this;
  }
  randomizationFactor(v) {
    var _a;
    if (v === void 0)
      return this._randomizationFactor;
    this._randomizationFactor = v;
    (_a = this.backoff) === null || _a === void 0 ? void 0 : _a.setJitter(v);
    return this;
  }
  reconnectionDelayMax(v) {
    var _a;
    if (v === void 0)
      return this._reconnectionDelayMax;
    this._reconnectionDelayMax = v;
    (_a = this.backoff) === null || _a === void 0 ? void 0 : _a.setMax(v);
    return this;
  }
  timeout(v) {
    if (!arguments.length)
      return this._timeout;
    this._timeout = v;
    return this;
  }
  /**
   * Starts trying to reconnect if reconnection is enabled and we have not
   * started reconnecting yet
   *
   * @private
   */
  maybeReconnectOnOpen() {
    if (!this._reconnecting && this._reconnection && this.backoff.attempts === 0) {
      this.reconnect();
    }
  }
  /**
   * Sets the current transport `socket`.
   *
   * @param {Function} fn - optional, callback
   * @return self
   * @public
   */
  open(fn) {
    debug$1("readyState %s", this._readyState);
    if (~this._readyState.indexOf("open"))
      return this;
    debug$1("opening %s", this.uri);
    this.engine = new Socket$1(this.uri, this.opts);
    const socket = this.engine;
    const self = this;
    this._readyState = "opening";
    this.skipReconnect = false;
    const openSubDestroy = on(socket, "open", function() {
      self.onopen();
      fn && fn();
    });
    const onError = (err) => {
      debug$1("error");
      this.cleanup();
      this._readyState = "closed";
      this.emitReserved("error", err);
      if (fn) {
        fn(err);
      } else {
        this.maybeReconnectOnOpen();
      }
    };
    const errorSub = on(socket, "error", onError);
    if (false !== this._timeout) {
      const timeout = this._timeout;
      debug$1("connect attempt will timeout after %d", timeout);
      const timer = this.setTimeoutFn(() => {
        debug$1("connect attempt timed out after %d", timeout);
        openSubDestroy();
        onError(new Error("timeout"));
        socket.close();
      }, timeout);
      if (this.opts.autoUnref) {
        timer.unref();
      }
      this.subs.push(() => {
        this.clearTimeoutFn(timer);
      });
    }
    this.subs.push(openSubDestroy);
    this.subs.push(errorSub);
    return this;
  }
  /**
   * Alias for open()
   *
   * @return self
   * @public
   */
  connect(fn) {
    return this.open(fn);
  }
  /**
   * Called upon transport open.
   *
   * @private
   */
  onopen() {
    debug$1("open");
    this.cleanup();
    this._readyState = "open";
    this.emitReserved("open");
    const socket = this.engine;
    this.subs.push(
      on(socket, "ping", this.onping.bind(this)),
      on(socket, "data", this.ondata.bind(this)),
      on(socket, "error", this.onerror.bind(this)),
      on(socket, "close", this.onclose.bind(this)),
      // @ts-ignore
      on(this.decoder, "decoded", this.ondecoded.bind(this))
    );
  }
  /**
   * Called upon a ping.
   *
   * @private
   */
  onping() {
    this.emitReserved("ping");
  }
  /**
   * Called with data.
   *
   * @private
   */
  ondata(data) {
    try {
      this.decoder.add(data);
    } catch (e) {
      this.onclose("parse error", e);
    }
  }
  /**
   * Called when parser fully decodes a packet.
   *
   * @private
   */
  ondecoded(packet) {
    nextTick(() => {
      this.emitReserved("packet", packet);
    }, this.setTimeoutFn);
  }
  /**
   * Called upon socket error.
   *
   * @private
   */
  onerror(err) {
    debug$1("error", err);
    this.emitReserved("error", err);
  }
  /**
   * Creates a new socket for the given `nsp`.
   *
   * @return {Socket}
   * @public
   */
  socket(nsp, opts) {
    let socket = this.nsps[nsp];
    if (!socket) {
      socket = new Socket2(this, nsp, opts);
      this.nsps[nsp] = socket;
    } else if (this._autoConnect && !socket.active) {
      socket.connect();
    }
    return socket;
  }
  /**
   * Called upon a socket close.
   *
   * @param socket
   * @private
   */
  _destroy(socket) {
    const nsps = Object.keys(this.nsps);
    for (const nsp of nsps) {
      const socket2 = this.nsps[nsp];
      if (socket2.active) {
        debug$1("socket %s is still active, skipping close", nsp);
        return;
      }
    }
    this._close();
  }
  /**
   * Writes a packet.
   *
   * @param packet
   * @private
   */
  _packet(packet) {
    debug$1("writing packet %j", packet);
    const encodedPackets = this.encoder.encode(packet);
    for (let i = 0; i < encodedPackets.length; i++) {
      this.engine.write(encodedPackets[i], packet.options);
    }
  }
  /**
   * Clean up transport subscriptions and packet buffer.
   *
   * @private
   */
  cleanup() {
    debug$1("cleanup");
    this.subs.forEach((subDestroy) => subDestroy());
    this.subs.length = 0;
    this.decoder.destroy();
  }
  /**
   * Close the current socket.
   *
   * @private
   */
  _close() {
    debug$1("disconnect");
    this.skipReconnect = true;
    this._reconnecting = false;
    this.onclose("forced close");
  }
  /**
   * Alias for close()
   *
   * @private
   */
  disconnect() {
    return this._close();
  }
  /**
   * Called when:
   *
   * - the low-level engine is closed
   * - the parser encountered a badly formatted packet
   * - all sockets are disconnected
   *
   * @private
   */
  onclose(reason, description) {
    var _a;
    debug$1("closed due to %s", reason);
    this.cleanup();
    (_a = this.engine) === null || _a === void 0 ? void 0 : _a.close();
    this.backoff.reset();
    this._readyState = "closed";
    this.emitReserved("close", reason, description);
    if (this._reconnection && !this.skipReconnect) {
      this.reconnect();
    }
  }
  /**
   * Attempt a reconnection.
   *
   * @private
   */
  reconnect() {
    if (this._reconnecting || this.skipReconnect)
      return this;
    const self = this;
    if (this.backoff.attempts >= this._reconnectionAttempts) {
      debug$1("reconnect failed");
      this.backoff.reset();
      this.emitReserved("reconnect_failed");
      this._reconnecting = false;
    } else {
      const delay = this.backoff.duration();
      debug$1("will wait %dms before reconnect attempt", delay);
      this._reconnecting = true;
      const timer = this.setTimeoutFn(() => {
        if (self.skipReconnect)
          return;
        debug$1("attempting reconnect");
        this.emitReserved("reconnect_attempt", self.backoff.attempts);
        if (self.skipReconnect)
          return;
        self.open((err) => {
          if (err) {
            debug$1("reconnect attempt error");
            self._reconnecting = false;
            self.reconnect();
            this.emitReserved("reconnect_error", err);
          } else {
            debug$1("reconnect success");
            self.onreconnect();
          }
        });
      }, delay);
      if (this.opts.autoUnref) {
        timer.unref();
      }
      this.subs.push(() => {
        this.clearTimeoutFn(timer);
      });
    }
  }
  /**
   * Called upon successful reconnect.
   *
   * @private
   */
  onreconnect() {
    const attempt = this.backoff.attempts;
    this._reconnecting = false;
    this.backoff.reset();
    this.emitReserved("reconnect", attempt);
  }
}
const debug = debugModule("socket.io-client");
const cache = {};
function lookup(uri, opts) {
  if (typeof uri === "object") {
    opts = uri;
    uri = void 0;
  }
  opts = opts || {};
  const parsed = url(uri, opts.path || "/socket.io");
  const source = parsed.source;
  const id = parsed.id;
  const path2 = parsed.path;
  const sameNamespace = cache[id] && path2 in cache[id]["nsps"];
  const newConnection = opts.forceNew || opts["force new connection"] || false === opts.multiplex || sameNamespace;
  let io;
  if (newConnection) {
    debug("ignoring socket cache for %s", source);
    io = new Manager(source, opts);
  } else {
    if (!cache[id]) {
      debug("new io instance for %s", source);
      cache[id] = new Manager(source, opts);
    }
    io = cache[id];
  }
  if (parsed.query && !opts.query) {
    opts.query = parsed.queryKey;
  }
  return io.socket(parsed.path, opts);
}
Object.assign(lookup, {
  Manager,
  Socket: Socket2,
  io: lookup,
  connect: lookup
});
const table = {
  3: [10033],
  6: [10034, 10035],
  9: [10036],
  15: [10090],
  18: [10073],
  36: [10278],
  65: [10037],
  71: [10279],
  80: [10071],
  94: [10038],
  115: [10039],
  121: [10280],
  127: [10040],
  130: [10041],
  142: [10042],
  149: [10281],
  150: [10043, 10044],
  154: [10282],
  160: [10283],
  181: [10045],
  208: [10072],
  212: [10046],
  214: [10047],
  227: [10284],
  229: [10048],
  248: [10049],
  254: [10065],
  257: [10050],
  260: [10064],
  282: [10051],
  302: [10066],
  303: [10052],
  306: [10053],
  308: [10054],
  310: [10055],
  319: [10070],
  323: [10087],
  334: [10067],
  354: [10056],
  359: [10057],
  362: [10074],
  373: [10089],
  376: [10076],
  380: [10062],
  381: [10063],
  384: [10079],
  428: [10088],
  445: [10058],
  448: [10059],
  460: [10060],
  475: [10068],
  478: [10285],
  500: [10286],
  531: [10069]
};
const megaToSpecies = /* @__PURE__ */ new Map();
for (const [species, megas] of Object.entries(table)) for (const m of megas) megaToSpecies.set(m, Number(species));
const isMega = (pokemonID) => megaToSpecies.has(pokemonID);
const speciesIDOfMega = (pokemonID) => megaToSpecies.get(pokemonID) ?? null;
function megaID(speciesID, seed2) {
  const megas = table[speciesID];
  if (!megas || megas.length === 0) return null;
  const s = BigInt.asUintN(64, BigInt(seed2));
  return megas[Number(s % BigInt(megas.length))];
}
function suffix(pokemonID) {
  const species = megaToSpecies.get(pokemonID);
  const megas = species == null ? null : table[species];
  if (!megas) return "";
  if (megas.length <= 1) return " Mega";
  return megas.indexOf(pokemonID) === 0 ? " Mega X" : " Mega Y";
}
const mega = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  isMega,
  megaID,
  speciesIDOfMega,
  suffix,
  table
}, Symbol.toStringTag, { value: "Module" }));
const MAX_TURNS$1 = 100;
const MAX_STAGE = 6;
const STAGED$1 = /* @__PURE__ */ new Set(["attack", "defense", "special-attack", "special-defense", "speed"]);
const AILMENTS$1 = ["burn", "poison", "paralysis", "sleep", "freeze"];
const opp = (side) => side === "a" ? "b" : "a";
const idx = (side) => side === "a" ? 0 : 1;
const TYPES = /* @__PURE__ */ new Set([
  "normal",
  "fire",
  "water",
  "electric",
  "grass",
  "ice",
  "fighting",
  "poison",
  "ground",
  "flying",
  "psychic",
  "bug",
  "rock",
  "ghost",
  "dragon",
  "dark",
  "steel",
  "fairy"
]);
const CHART = {
  normal: { rock: 0.5, ghost: 0, steel: 0.5 },
  fire: { fire: 0.5, water: 0.5, grass: 2, ice: 2, bug: 2, rock: 0.5, dragon: 0.5, steel: 2 },
  water: { fire: 2, water: 0.5, grass: 0.5, ground: 2, rock: 2, dragon: 0.5 },
  electric: { water: 2, electric: 0.5, grass: 0.5, ground: 0, flying: 2, dragon: 0.5 },
  grass: { fire: 0.5, water: 2, grass: 0.5, poison: 0.5, ground: 2, flying: 0.5, bug: 0.5, rock: 2, dragon: 0.5, steel: 0.5 },
  ice: { fire: 0.5, water: 0.5, grass: 2, ice: 0.5, ground: 2, flying: 2, dragon: 2, steel: 0.5 },
  fighting: { normal: 2, ice: 2, poison: 0.5, flying: 0.5, psychic: 0.5, bug: 0.5, rock: 2, ghost: 0, dark: 2, steel: 2, fairy: 0.5 },
  poison: { grass: 2, poison: 0.5, ground: 0.5, rock: 0.5, ghost: 0.5, steel: 0, fairy: 2 },
  ground: { fire: 2, electric: 2, grass: 0.5, poison: 2, flying: 0, bug: 0.5, rock: 2, steel: 2 },
  flying: { electric: 0.5, grass: 2, fighting: 2, bug: 2, rock: 0.5, steel: 0.5 },
  psychic: { fighting: 2, poison: 2, psychic: 0.5, dark: 0, steel: 0.5 },
  bug: { fire: 0.5, grass: 2, fighting: 0.5, poison: 0.5, flying: 0.5, psychic: 2, ghost: 0.5, dark: 2, steel: 0.5, fairy: 0.5 },
  rock: { fire: 2, ice: 2, fighting: 0.5, ground: 0.5, flying: 2, bug: 2, steel: 0.5 },
  ghost: { normal: 0, psychic: 2, ghost: 2, dark: 0.5 },
  dragon: { dragon: 2, steel: 0.5, fairy: 0 },
  dark: { fighting: 0.5, psychic: 2, ghost: 2, dark: 0.5, fairy: 0.5 },
  steel: { fire: 0.5, water: 0.5, electric: 0.5, ice: 2, rock: 2, steel: 0.5, fairy: 2 },
  fairy: { fire: 0.5, fighting: 2, poison: 0.5, dragon: 2, dark: 2, steel: 0.5 }
};
function effectiveness(attackType, defenderTypes) {
  const row = Object.prototype.hasOwnProperty.call(CHART, attackType) ? CHART[attackType] : {};
  return defenderTypes.reduce((acc, t) => acc * (row[t] ?? 1), 1);
}
function isImmune(types, ailment) {
  switch (ailment) {
    case "burn":
      return types.includes("fire");
    case "poison":
      return types.includes("poison") || types.includes("steel");
    case "paralysis":
      return types.includes("electric");
    case "freeze":
      return types.includes("ice");
    default:
      return false;
  }
}
const TypeChart = { types: TYPES, effectiveness, isImmune };
const STRUGGLE = Object.freeze({ name: "struggle", type: "", power: 50, accuracy: null, damageClass: "physical", priority: 0 });
const isDamaging = (m) => (m.power ?? 0) > 0 && m.damageClass !== "status";
function isUsefulMove(m) {
  if (isDamaging(m) || (m.healing ?? 0) > 0 || m.ailment != null) return true;
  return (m.statChanges ?? []).some((c) => m.statsOnUser === true ? c.change > 0 : c.change < 0);
}
const inRange = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
function isValidMove(m) {
  if (m == null || typeof m !== "object") return false;
  const sc = m.statChanges ?? [];
  const minH = m.minHits ?? 1, maxH = m.maxHits ?? 1;
  return typeof m.name === "string" && /^[a-z0-9-]+$/.test(m.name) && typeof m.type === "string" && (m.type === "" || TYPES.has(m.type)) && inRange(m.power ?? 0, 0, 250) && inRange(m.accuracy ?? 100, 0, 100) && ["physical", "special", "status"].includes(m.damageClass) && inRange(m.priority, -7, 5) && (m.ailment == null || AILMENTS$1.includes(m.ailment)) && inRange(m.ailmentChance ?? 0, 0, 100) && Array.isArray(sc) && sc.length <= 5 && sc.every((c) => c != null && STAGED$1.has(c.stat) && inRange(c.change, -6, 6)) && inRange(m.statChance ?? 0, 0, 100) && inRange(m.drain ?? 0, -100, 100) && inRange(m.healing ?? 0, 0, 100) && inRange(m.critRate ?? 0, 0, 6) && inRange(m.flinchChance ?? 0, 0, 100) && inRange(minH, 1, 10) && inRange(maxH, 1, 10) && minH <= maxH;
}
function isValidCard(c) {
  if (c == null || typeof c !== "object") return false;
  return inRange(c.speciesID, 1, 1025) && (c.spriteID === c.speciesID || speciesIDOfMega(c.spriteID) === c.speciesID) && typeof c.shiny === "boolean" && inRange(c.level, 1, 100) && Array.isArray(c.types) && c.types.length >= 1 && c.types.length <= 2 && c.types.every((t) => TYPES.has(t)) && [c.hp, c.attack, c.defense, c.specialAttack, c.specialDefense, c.speed].every((v) => inRange(v, 1, 999)) && Array.isArray(c.moves) && c.moves.length <= 4 && c.moves.every(isValidMove);
}
function cardStat(card, name) {
  switch (name) {
    case "attack":
      return card.attack;
    case "defense":
      return card.defense;
    case "special-attack":
      return card.specialAttack;
    case "special-defense":
      return card.specialDefense;
    case "speed":
      return card.speed;
    default:
      return card.hp;
  }
}
const M64 = (1n << 64n) - 1n;
const toU64 = (seed2) => BigInt.asUintN(64, BigInt(seed2));
function createRNG(seed2) {
  let state = toU64(seed2);
  const next = () => {
    state = state + 0x9E3779B97F4A7C15n & M64;
    let z = state;
    z = (z ^ z >> 30n) * 0xBF58476D1CE4E5B9n & M64;
    z = (z ^ z >> 27n) * 0x94D049BB133111EBn & M64;
    return z ^ z >> 31n;
  };
  const below = (n) => Number(next() % BigInt(Math.max(1, n)));
  return { next, below, chance: (percent) => below(100) < percent };
}
function createFighter(card) {
  return { card, hp: card.hp, status: null, sleepTurns: 0, stages: {}, flinched: false };
}
function effective(f, stat, ignoreNegative = false, ignorePositive = false) {
  let stage = f.stages[stat] ?? 0;
  if (ignoreNegative) stage = Math.max(0, stage);
  if (ignorePositive) stage = Math.min(0, stage);
  const base = cardStat(f.card, stat);
  let value2 = stage >= 0 ? base * (2 + stage) / 2 : base * 2 / (2 - stage);
  if (stat === "speed" && f.status === "paralysis") value2 *= 0.5;
  return Math.max(1, Math.trunc(value2));
}
function damage(move, attacker, defender, critical, roll) {
  const eff = effectiveness(move.type, defender.card.types);
  const power = move.power;
  if (!(eff > 0) || power == null || power <= 0) return 0;
  const special = move.damageClass === "special";
  const atk = effective(attacker, special ? "special-attack" : "attack", critical);
  const def = effective(defender, special ? "special-defense" : "defense", false, critical);
  const base = Math.floor(Math.floor((Math.floor(2 * attacker.card.level / 5) + 2) * power * atk / Math.max(1, def)) / 50) + 2;
  const stab = attacker.card.types.includes(move.type) ? 1.5 : 1;
  const burn = !special && attacker.status === "burn" ? 0.5 : 1;
  const modifier = stab * eff * (critical ? 1.5 : 1) * burn * roll / 100;
  return Math.max(1, Math.trunc(base * modifier));
}
function critDenominator(stage) {
  if (stage <= 0) return 16;
  if (stage === 1) return 8;
  if (stage === 2) return 2;
  return 1;
}
function hashSeed(text) {
  let h = 0xcbf29ce484222325n;
  for (const byte of Buffer.from(text, "utf8")) h = (h ^ BigInt(byte)) * 0x100000001B3n & M64;
  return h;
}
const seed = (codeA, codeB) => hashSeed([codeA, codeB].sort().join("|"));
function createSim(teamA, teamB, rngSeed) {
  return {
    teams: [teamA.map(createFighter), teamB.map(createFighter)],
    active: [0, 0],
    rng: createRNG(rngSeed),
    events: [],
    decided: null
  };
}
const cur = (sim, side) => sim.teams[idx(side)][sim.active[idx(side)]];
function start(sim) {
  sendIn(sim, "a", 0);
  sendIn(sim, "b", 0);
}
function sendIn(sim, side, index) {
  sim.active[idx(side)] = index;
  sim.events.push({ type: "send", side, index });
  if (isMega(cur(sim, side).card.spriteID)) sim.events.push({ type: "megaEvolve", side });
}
function hpWinner(sim) {
  const [na, da] = hpRatio(sim, "a"), [nb, db] = hpRatio(sim, "b");
  const lhs = na * db, rhs = nb * da;
  return lhs === rhs ? null : lhs > rhs ? "a" : "b";
}
function hpRatio(sim, side) {
  const team = sim.teams[idx(side)];
  return [team.reduce((s, f) => s + f.hp, 0), Math.max(1, team.reduce((s, f) => s + f.card.hp, 0))];
}
function pickMove(sim, side, index) {
  const moves = cur(sim, side).card.moves;
  if (!moves.some(isDamaging)) return STRUGGLE;
  return Number.isInteger(index) && index >= 0 && index < moves.length ? moves[index] : moves[0];
}
function handleFaint(sim, side) {
  sim.events.push({ type: "faint", side });
  const team = sim.teams[idx(side)];
  const next = team.findIndex((f, i) => i > sim.active[idx(side)] && f.hp > 0);
  if (next >= 0) sendIn(sim, side, next);
  else sim.decided = opp(side);
}
function runTurn(sim, forced) {
  const picks = forced ?? [choose(sim, "a"), choose(sim, "b")];
  const starters = sim.active.slice();
  order(sim, picks).forEach((side, n) => {
    if (sim.decided != null) return;
    if (sim.active[0] !== starters[0] || sim.active[1] !== starters[1] || cur(sim, side).hp === 0) return;
    act(sim, side, picks[idx(side)], n === 0);
  });
  if (sim.decided != null) return;
  endOfTurn(sim);
  for (const team of sim.teams) for (const f of team) f.flinched = false;
}
function order(sim, picks) {
  if (picks[0].priority !== picks[1].priority) return picks[0].priority > picks[1].priority ? ["a", "b"] : ["b", "a"];
  const sa = effective(cur(sim, "a"), "speed"), sb = effective(cur(sim, "b"), "speed");
  if (sa !== sb) return sa > sb ? ["a", "b"] : ["b", "a"];
  return sim.rng.below(2) === 0 ? ["a", "b"] : ["b", "a"];
}
function act(sim, side, move, movedFirst) {
  const f = cur(sim, side), ev = sim.events, rng = sim.rng;
  if (f.status === "sleep") {
    if (f.sleepTurns > 0) {
      f.sleepTurns -= 1;
      ev.push({ type: "cantMove", side, reason: "asleep" });
      return;
    }
    f.status = null;
    ev.push({ type: "cured", side, ailment: "sleep" });
  } else if (f.status === "freeze") {
    if (!rng.chance(20)) {
      ev.push({ type: "cantMove", side, reason: "frozen" });
      return;
    }
    f.status = null;
    ev.push({ type: "cured", side, ailment: "freeze" });
  } else if (f.status === "paralysis") {
    if (rng.chance(25)) {
      ev.push({ type: "cantMove", side, reason: "paralyzed" });
      return;
    }
  }
  if (f.flinched) {
    ev.push({ type: "cantMove", side, reason: "flinched" });
    return;
  }
  ev.push({ type: "use", side, move: move.name });
  if (move.accuracy != null && !rng.chance(move.accuracy)) {
    ev.push({ type: "miss", side });
    return;
  }
  if (isDamaging(move)) attack(sim, side, move, movedFirst);
  else statusMove(sim, side, move);
}
const chanceOr100 = (v) => v == null ? 100 : v === 0 ? 100 : v;
function attack(sim, side, move, movedFirst) {
  const rng = sim.rng, ev = sim.events, target = opp(side);
  const me = cur(sim, side), foe = cur(sim, target);
  const eff = effectiveness(move.type, foe.card.types);
  if (!(eff > 0)) {
    ev.push({ type: "noEffect", side: target });
    return;
  }
  const lo = move.minHits ?? 1, hi = Math.max(lo, move.maxHits ?? lo);
  const hits = lo + rng.below(hi - lo + 1);
  let total = 0, landed = 0;
  for (let i = 0; i < hits; i++) {
    const critical = rng.below(critDenominator(move.critRate ?? 0)) === 0;
    const raw = damage(move, me, foe, critical, 85 + rng.below(16));
    const dealt = Math.min(foe.hp, raw);
    foe.hp -= dealt;
    total += dealt;
    landed += 1;
    ev.push({ type: "damage", side: target, amount: dealt, hp: foe.hp, effectiveness: eff, critical });
    if (foe.hp === 0) break;
  }
  if (hits > 1) ev.push({ type: "hits", count: landed });
  const targetFainted = foe.hp === 0;
  const drain = move.drain;
  if (drain != null && drain !== 0 && total > 0) {
    const amount = Math.max(1, Math.floor(total * Math.abs(drain) / 100));
    if (drain > 0) heal(sim, side, amount);
    else recoil(sim, side, amount);
  }
  if (move.name === STRUGGLE.name) recoil(sim, side, Math.max(1, Math.floor(me.card.hp / 4)));
  if (!targetFainted) {
    if (move.ailment != null && rng.chance(chanceOr100(move.ailmentChance))) inflict(sim, target, move.ailment);
    if (movedFirst && move.flinchChance != null && move.flinchChance > 0 && rng.chance(move.flinchChance)) foe.flinched = true;
  }
  if (move.statChanges != null && move.statChanges.length > 0 && rng.chance(chanceOr100(move.statChance))) {
    const onUser = move.statsOnUser === true;
    if (onUser ? me.hp !== 0 : !targetFainted) changeStats(sim, onUser ? side : target, move.statChanges);
  }
  if (targetFainted) {
    handleFaint(sim, target);
    if (sim.decided != null) return;
  }
  if (me.hp === 0) handleFaint(sim, side);
}
function statusMove(sim, side, move) {
  const rng = sim.rng, me = cur(sim, side);
  let worked = false;
  if (move.healing != null && move.healing > 0 && me.hp < me.card.hp) {
    heal(sim, side, Math.max(1, Math.floor(me.card.hp * move.healing / 100)));
    worked = true;
  }
  if (move.ailment != null && ((move.ailmentChance ?? 0) === 0 || rng.chance(move.ailmentChance ?? 0))) {
    worked = inflict(sim, opp(side), move.ailment) || worked;
  }
  if (move.statChanges != null && move.statChanges.length > 0 && ((move.statChance ?? 0) === 0 || rng.chance(move.statChance ?? 0))) {
    worked = changeStats(sim, move.statsOnUser === true ? side : opp(side), move.statChanges) || worked;
  }
  if (!worked) sim.events.push({ type: "failed", side });
}
function inflict(sim, side, ailment) {
  const f = cur(sim, side);
  if (f.status != null || isImmune(f.card.types, ailment)) return false;
  f.status = ailment;
  if (ailment === "sleep") f.sleepTurns = 1 + sim.rng.below(3);
  sim.events.push({ type: "ailment", side, ailment });
  return true;
}
function changeStats(sim, side, changes) {
  const f = cur(sim, side);
  let changed = false;
  for (const c of changes) {
    if (!STAGED$1.has(c.stat)) continue;
    const current = f.stages[c.stat] ?? 0;
    const next = Math.min(MAX_STAGE, Math.max(-MAX_STAGE, current + c.change));
    if (next === current) continue;
    f.stages[c.stat] = next;
    sim.events.push({ type: "stat", side, stat: c.stat, delta: next - current });
    changed = true;
  }
  return changed;
}
function heal(sim, side, amount) {
  const f = cur(sim, side), before = f.hp;
  f.hp = Math.min(f.card.hp, before + amount);
  if (f.hp > before) sim.events.push({ type: "heal", side, amount: f.hp - before, hp: f.hp });
}
function recoil(sim, side, amount) {
  const f = cur(sim, side), dealt = Math.min(f.hp, amount);
  f.hp -= dealt;
  sim.events.push({ type: "recoil", side, amount: dealt, hp: f.hp });
}
function endOfTurn(sim) {
  for (const side of ["a", "b"]) ailmentTick(sim, side);
}
function ailmentTick(sim, side) {
  const f = cur(sim, side), status = f.status;
  if (sim.decided != null || f.hp === 0 || status !== "burn" && status !== "poison") return;
  const amount = Math.min(f.hp, Math.max(1, Math.floor(f.card.hp / (status === "burn" ? 16 : 8))));
  f.hp -= amount;
  sim.events.push({ type: "ailmentDamage", side, ailment: status, amount, hp: f.hp });
  if (f.hp === 0) handleFaint(sim, side);
}
function choose(sim, side) {
  const me = cur(sim, side), foe = cur(sim, opp(side));
  if (!me.card.moves.some(isDamaging)) return STRUGGLE;
  let best = me.card.moves[0], bestScore = -Infinity;
  for (const move of me.card.moves) {
    const jitter = 0.85 + sim.rng.below(31) / 100;
    const value2 = score(move, me, foe) * jitter;
    if (value2 > bestScore) {
      best = move;
      bestScore = value2;
    }
  }
  return best;
}
function score(move, me, foe) {
  const foeMax = foe.card.hp;
  const accuracy = (move.accuracy ?? 100) / 100;
  if (isDamaging(move)) {
    const lo = move.minHits ?? 1, hi = move.maxHits ?? move.minHits ?? 1;
    let expected = damage(move, me, foe, false, 92) * ((lo + hi) / 2) * accuracy;
    if (expected >= foe.hp) expected += foeMax;
    if (move.drain != null && move.drain < 0) expected *= 0.85;
    return expected;
  }
  let value2 = 0;
  if (move.healing != null && move.healing > 0 && me.hp * 2 < me.card.hp) {
    value2 += Math.floor(me.card.hp * move.healing / 100) * foeMax / me.card.hp;
  }
  if (move.ailment != null && foe.status == null && !isImmune(foe.card.types, move.ailment) && foe.hp * 10 > foe.card.hp * 4) {
    value2 += foeMax * (move.ailment === "sleep" || move.ailment === "freeze" ? 0.5 : 0.3);
  }
  if (move.statChanges != null && move.statChanges.length > 0 && me.hp * 2 > me.card.hp) {
    const onUser = move.statsOnUser === true;
    const target = onUser ? me : foe;
    const useful = move.statChanges.some((c) => {
      const stage = target.stages[c.stat] ?? 0;
      return onUser ? c.change > 0 && stage < 2 : c.change < 0 && stage > -2;
    });
    if (useful) value2 += foeMax * (onUser ? 0.3 : 0.15);
  }
  return value2 * accuracy;
}
function simulate(teamA, teamB, rngSeed) {
  if (!teamA.length || !teamB.length) return { events: [], winner: null };
  const sim = createSim(teamA, teamB, rngSeed);
  start(sim);
  for (let i = 0; i < MAX_TURNS$1; i++) {
    runTurn(sim);
    if (sim.decided != null) return { events: sim.events, winner: sim.decided };
  }
  return { events: sim.events, winner: hpWinner(sim) };
}
class LiveSession {
  constructor(teamA, teamB, rngSeed) {
    this._sim = createSim(teamA, teamB, rngSeed);
    this.turns = 0;
    this.isOver = false;
    start(this._sim);
  }
  get events() {
    return this._sim.events;
  }
  get winner() {
    return this._sim.decided;
  }
  // 지금 나와 있는 포켓몬의 기술 — 선택 UI 용
  moves(side) {
    return cur(this._sim, side).card.moves;
  }
  // 기술 칸 번호로 한 턴 진행. 범위 밖 번호는 첫 기술, 공격기가 없으면 발버둥.
  play(pickA, pickB) {
    if (this.isOver) return;
    runTurn(this._sim, [pickMove(this._sim, "a", pickA), pickMove(this._sim, "b", pickB)]);
    this.turns += 1;
    if (this._sim.decided != null) this.isOver = true;
    else if (this.turns >= MAX_TURNS$1) {
      this._sim.decided = hpWinner(this._sim);
      this.isOver = true;
    }
  }
}
class TurnSession {
  constructor(teamA, teamB, rngSeed) {
    this._sim = createSim(teamA, teamB, rngSeed);
    this.turns = 0;
    this.isOver = false;
    start(this._sim);
    const tie = effective(cur(this._sim, "a"), "speed") === effective(cur(this._sim, "b"), "speed");
    this.first = order(this._sim, [{ priority: 0 }, { priority: 0 }])[0];
    this.toMove = this.first;
    this._sim.events.push({ type: "first", side: this.first, by: tie ? "coin" : "speed" });
  }
  get events() {
    return this._sim.events;
  }
  get winner() {
    return this._sim.decided;
  }
  moves(side) {
    return cur(this._sim, side).card.moves;
  }
  // 차례인 쪽이 기술 칸 번호로 한 번 행동. 범위 밖 번호는 첫 기술, 공격기가 없으면 발버둥.
  act(pick2) {
    if (this.isOver) return;
    const sim = this._sim, side = this.toMove, f = cur(sim, side);
    act(sim, side, pickMove(sim, side, pick2), true);
    f.flinched = false;
    if (sim.decided == null) ailmentTick(sim, side);
    this.turns += 1;
    this.toMove = opp(side);
    if (sim.decided != null) this.isOver = true;
    else if (this.turns >= MAX_TURNS$1 * 2) {
      sim.decided = hpWinner(sim);
      this.isOver = true;
    }
  }
}
function createReplayState(teamA, teamB) {
  const teams = [teamA, teamB];
  return {
    teams,
    active: [0, 0],
    hp: teams.map((t) => t.map((c) => c.hp)),
    status: teams.map((t) => t.map(() => null)),
    megaShown: [false, false],
    fainted: [false, false]
  };
}
const replayCard = (s, side) => s.teams[idx(side)][s.active[idx(side)]];
const replayHP = (s, side) => s.hp[idx(side)][s.active[idx(side)]];
const replayStatus = (s, side) => s.status[idx(side)][s.active[idx(side)]];
const replaySpriteID = (s, side) => s.megaShown[idx(side)] ? replayCard(s, side).spriteID : replayCard(s, side).speciesID;
const replayRemaining = (s, side) => s.hp[idx(side)].map((h) => h > 0);
function applyEvent(s, e) {
  const i = e.side == null ? -1 : idx(e.side);
  switch (e.type) {
    case "send":
      s.active[i] = e.index;
      s.megaShown[i] = false;
      s.fainted[i] = false;
      break;
    case "megaEvolve":
      s.megaShown[i] = true;
      break;
    case "damage":
    case "heal":
    case "recoil":
    case "ailmentDamage":
      s.hp[i][s.active[i]] = e.hp;
      break;
    case "ailment":
      s.status[i][s.active[i]] = e.ailment;
      break;
    case "cured":
      s.status[i][s.active[i]] = null;
      break;
    case "faint":
      s.hp[i][s.active[i]] = 0;
      s.fainted[i] = true;
      break;
  }
  return s;
}
const battle = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
  __proto__: null,
  LiveSession,
  MAX_STAGE,
  MAX_TURNS: MAX_TURNS$1,
  STRUGGLE,
  TurnSession,
  TypeChart,
  applyEvent,
  createFighter,
  createRNG,
  createReplayState,
  critDenominator,
  damage,
  effective,
  hashSeed,
  isDamaging,
  isUsefulMove,
  isValidCard,
  isValidMove,
  replayCard,
  replayHP,
  replayRemaining,
  replaySpriteID,
  replayStatus,
  seed,
  simulate
}, Symbol.toStringTag, { value: "Module" }));
const MASK = (1n << 64n) - 1n;
const MAX_TOKEN$1 = 1e15;
const RARITY_RANK = { common: 0, uncommon: 1, rare: 2, legendary: 3 };
const GRADUATION_TOTAL = { common: 75e7, uncommon: 1875e6, rare: 3e9, legendary: 6e9 };
const CAPTURE_RATE_CEILING = { rare: 45, uncommon: 120, common: 255, legendary: null };
const graduationTotal = (rarity) => GRADUATION_TOTAL[rarity];
const rarityIncludes = (rarity, captureRate) => {
  const c = CAPTURE_RATE_CEILING[rarity];
  return c != null && captureRate <= c;
};
function rarityFrom(captureRate, isLegendary, isMythical) {
  if (isLegendary || isMythical) return "legendary";
  if (rarityIncludes("rare", captureRate)) return "rare";
  if (rarityIncludes("uncommon", captureRate)) return "uncommon";
  return "common";
}
function phaseThreshold(rarity, totalForms, stageIndex, growthMultiplier = 1) {
  const kk = Math.max(1, totalForms);
  const i = stageIndex + 1;
  const std = Math.round(GRADUATION_TOTAL[rarity] * i / (kk * (kk + 1) / 2));
  return Math.max(1, Math.round(std / Math.max(1, growthMultiplier)));
}
const NATURES = [
  "hardy",
  "lonely",
  "brave",
  "adamant",
  "naughty",
  "bold",
  "docile",
  "relaxed",
  "impish",
  "lax",
  "timid",
  "hasty",
  "serious",
  "jolly",
  "naive",
  "modest",
  "mild",
  "quiet",
  "bashful",
  "rash",
  "calm",
  "gentle",
  "sassy",
  "careful",
  "quirky"
];
const NATURE_PAIRS = {
  lonely: ["attack", "defense"],
  brave: ["attack", "speed"],
  adamant: ["attack", "special-attack"],
  naughty: ["attack", "special-defense"],
  bold: ["defense", "attack"],
  relaxed: ["defense", "speed"],
  impish: ["defense", "special-attack"],
  lax: ["defense", "special-defense"],
  timid: ["speed", "attack"],
  hasty: ["speed", "defense"],
  jolly: ["speed", "special-attack"],
  naive: ["speed", "special-defense"],
  modest: ["special-attack", "attack"],
  mild: ["special-attack", "defense"],
  quiet: ["special-attack", "speed"],
  rash: ["special-attack", "special-defense"],
  calm: ["special-defense", "attack"],
  gentle: ["special-defense", "defense"],
  sassy: ["special-defense", "speed"],
  careful: ["special-defense", "special-attack"]
};
function natureModifier(nature, stat) {
  const p = NATURE_PAIRS[nature];
  if (!p) return 1;
  return stat === p[0] ? 1.1 : stat === p[1] ? 0.9 : 1;
}
function seedHash(text) {
  let h = 0xcbf29ce484222325n;
  for (const b of Buffer.from(String(text), "utf8")) h = (h ^ BigInt(b)) * 0x100000001b3n & MASK;
  return h;
}
function profileRng(seed2) {
  let s = BigInt(seed2) & MASK;
  let state = s === 0n ? 0x9e3779b97f4a7c15n : s;
  return () => {
    state = state + 0x9e3779b97f4a7c15n & MASK;
    let v = state;
    v = (v ^ v >> 30n) * 0xbf58476d1ce4e5b9n & MASK;
    v = (v ^ v >> 27n) * 0x94d049bb133111ebn & MASK;
    return v ^ v >> 31n;
  };
}
function generate(seed2, { growthTokens = 0, instanceID = crypto.randomUUID() } = {}) {
  const next = profileRng(seed2);
  const iv = () => Number(next() % 32n);
  const ivs = { hp: iv(), attack: iv(), defense: iv(), specialAttack: iv(), specialDefense: iv(), speed: iv() };
  return {
    instanceID,
    seed: (BigInt(seed2) & MASK).toString(),
    gender: null,
    ivs,
    abilitySlot: null,
    abilityName: null,
    abilityIsHidden: false,
    level: 5,
    growthTokens: Math.max(0, growthTokens),
    moves: []
  };
}
const UNUSABLE = /* @__PURE__ */ new Set();
function levelUpMoves(details, level) {
  const best = /* @__PURE__ */ new Map();
  for (const mv of details.moves || []) {
    if (UNUSABLE.has(mv.name)) continue;
    const ls = (mv.learnMethods || []).filter((m) => m.method === "level-up" && m.level <= level).map((m) => m.level);
    if (!ls.length) continue;
    const at = Math.min(...ls);
    best.set(mv.name, Math.min(best.get(mv.name) ?? at, at));
  }
  return [...best].map(([name, learnedAtLevel]) => ({ name, learnedAtLevel })).sort((a, b) => a.learnedAtLevel - b.learnedAtLevel || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
function enrich(profile, details) {
  const next = profileRng(BigInt(profile.seed) ^ 0xa11b1e5d9eedn);
  if (profile.gender == null) {
    if (details.genderRate < 0) profile.gender = "genderless";
    else profile.gender = Number(next() % 8n) < details.genderRate ? "female" : "male";
  }
  const bySlot = (a, b) => a.slot - b.slot;
  const abilities = details.abilities || [];
  const normal = abilities.filter((a) => !a.isHidden).sort(bySlot);
  const hidden = abilities.filter((a) => a.isHidden).sort(bySlot);
  if (profile.abilitySlot == null) {
    if (hidden.length && next() % 128n === 0n) {
      profile.abilitySlot = hidden[Number(next() % BigInt(hidden.length))].slot;
      profile.abilityIsHidden = true;
    } else if (normal.length) {
      profile.abilitySlot = normal[Number(next() % BigInt(normal.length))].slot;
      profile.abilityIsHidden = false;
    } else if (abilities.length) {
      const f = [...abilities].sort(bySlot)[0];
      profile.abilitySlot = f.slot;
      profile.abilityIsHidden = f.isHidden;
    }
  }
  const chosen = abilities.find((a) => a.slot === profile.abilitySlot && a.isHidden === profile.abilityIsHidden) || abilities.find((a) => a.slot === profile.abilitySlot) || normal[0] || hidden[0];
  profile.abilityName = chosen ? chosen.name : null;
  if (chosen) {
    profile.abilitySlot = chosen.slot;
    profile.abilityIsHidden = chosen.isHidden;
  }
  if (profile.movesCustomized !== true) profile.moves = levelUpMoves(details, profile.level).slice(-4);
  return profile;
}
function advanceGrowth(profile, candidate, rarity) {
  profile.growthTokens = Math.min(MAX_TOKEN$1, Math.max(profile.growthTokens, Math.max(0, candidate)));
  const total = Math.max(1, GRADUATION_TOTAL[rarity]);
  const progress = Math.min(1, profile.growthTokens / total);
  profile.level = Math.min(100, Math.max(profile.level, Math.max(5, 5 + Math.floor(progress * 95))));
  return profile;
}
const applyGrowth = (profile, delta, rarity) => advanceGrowth(profile, profile.growthTokens + Math.max(0, delta), rarity);
function sanitize(profile) {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
  profile.level = clamp(profile.level, 5, 100);
  profile.growthTokens = clamp(profile.growthTokens, 0, MAX_TOKEN$1);
  for (const k of ["hp", "attack", "defense", "specialAttack", "specialDefense", "speed"]) profile.ivs[k] = clamp(profile.ivs[k], 0, 31);
  profile.moves = (profile.moves || []).slice(0, 4).map((m) => ({ name: String(m.name).slice(0, 80), learnedAtLevel: clamp(m.learnedAtLevel, 0, 100) }));
  if (!profile.instanceID) profile.instanceID = crypto.randomUUID();
  return profile;
}
const STAT_ORDER = ["hp", "attack", "defense", "special-attack", "special-defense", "speed"];
const SHEDINJA = 292;
const IV_KEY = { hp: "hp", attack: "attack", defense: "defense", "special-attack": "specialAttack", "special-defense": "specialDefense", speed: "speed" };
function computeStats(details, profile, nature) {
  const out = [];
  for (const name of STAT_ORDER) {
    const base = details.baseStats[name];
    if (base == null) continue;
    const iv = profile.ivs[IV_KEY[name]] ?? 0;
    const lv = profile.level;
    let value2;
    if (name === "hp") value2 = details.speciesID === SHEDINJA ? 1 : Math.floor((2 * base + iv) * lv / 100) + lv + 10;
    else value2 = Math.floor((Math.floor((2 * base + iv) * lv / 100) + 5) * (nature ? natureModifier(nature, name) : 1));
    out.push({ name, base, iv, value: value2 });
  }
  return out;
}
function cardMoveNames(details, profile) {
  const names = profile.moves && profile.moves.length ? profile.moves.map((m) => m.name) : levelUpMoves(details, profile.level).slice(-4).map((m) => m.name);
  return names.slice(0, 4);
}
function battleCard(details, profile, moveData, { megaID: megaID2 = null, megaDetails = null, shiny = false, nature = null } = {}) {
  let src2 = details;
  if (megaID2 != null) {
    if (!megaDetails) throw new Error("battleCard: megaID requires megaDetails");
    src2 = megaDetails;
  }
  const names = cardMoveNames(details, profile);
  const moves = Array.isArray(moveData) ? moveData.slice(0, 4) : names.map((n) => moveData[n]).filter(Boolean);
  const stats = Object.fromEntries(computeStats(src2, profile, nature).map((s) => [s.name, s.value]));
  const stat = (k) => Math.min(999, Math.max(1, stats[k] ?? 1));
  return {
    speciesID: details.speciesID,
    spriteID: megaID2 ?? details.speciesID,
    shiny: !!shiny,
    level: profile.level,
    types: [...src2.types],
    hp: stat("hp"),
    attack: stat("attack"),
    defense: stat("defense"),
    specialAttack: stat("special-attack"),
    specialDefense: stat("special-defense"),
    speed: stat("speed"),
    moves
  };
}
const API = "https://pokeapi.co/api/v2";
const GRAPHQL = "https://graphql.pokeapi.co/v1beta2";
const SPRITES = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites";
const MAX_SPECIES = 649;
const DITTO = 132;
const TTL_MS = 30 * 86400 * 1e3;
const PREFERRED_VERSION_GROUP = "black-2-white-2";
const AILMENTS = /* @__PURE__ */ new Set(["burn", "poison", "paralysis", "sleep", "freeze"]);
const STAGED = /* @__PURE__ */ new Set(["attack", "defense", "special-attack", "special-defense", "speed"]);
const NAME_RE = /^[a-z0-9-]+$/;
const idFromURL = (url2) => Number(String(url2 || "").split("/").filter(Boolean).pop()) || 0;
function validatedChainURL(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.host === "pokeapi.co" ? u.href : null;
  } catch {
    return null;
  }
}
function spriteURL(id, { animated = false, shiny = false, back = false, isMega: isMega2 = false } = {}) {
  const dir = !animated ? "" : isMega2 ? "other/showdown/" : "versions/generation-v/black-white/animated/";
  return `${SPRITES}/pokemon/${dir}${back ? "back/" : ""}${shiny ? "shiny/" : ""}${id}.${animated ? "gif" : "png"}`;
}
const eggSpriteURL = () => `${SPRITES}/pokemon/egg.png`;
const itemSpriteURL = (name) => `${SPRITES}/items/${name}.png`;
function collectNames(entries) {
  const out = {};
  for (const e of entries || []) {
    const code = String(e.language.name).trim().toLowerCase().replace(/_/g, "-");
    const name = String(e.name).trim();
    if (code && name) out[code] = name;
  }
  return out;
}
const LANG_CODES = { ko: ["ko"], en: ["en"], ja: ["ja-hrkt", "ja"], es: ["es"], fr: ["fr"], pt: ["pt-br", "pt"], de: ["de"], ru: ["ru"] };
function resolveName(byLang, lang = "en") {
  const norm = {};
  for (const k of Object.keys(byLang || {}).sort()) {
    const v = String(byLang[k]).trim();
    if (v) norm[k.toLowerCase().replace(/_/g, "-")] = v;
  }
  for (const c of [...LANG_CODES[lang] || [lang], "en"]) if (norm[c]) return norm[c];
  return null;
}
const treeIDs = (n) => [n.speciesID, ...n.children.flatMap(treeIDs)];
function createPokeAPI({ fetch: fetchFn = globalThis.fetch, cacheDir = null, now = Date.now, isMega: isMega$1 = null, timeoutMs = 15e3 } = {}) {
  const mem = { species: /* @__PURE__ */ new Map(), lines: /* @__PURE__ */ new Map(), details: /* @__PURE__ */ new Map(), moves: /* @__PURE__ */ new Map(), baseIndex: null };
  const megaCheck = (id) => (isMega$1 || isMega)(id);
  const hasAnimated = (id) => id >= 1 && id <= MAX_SPECIES || megaCheck(id);
  const keepAnimated = (n) => hasAnimated(n.speciesID) ? { speciesID: n.speciesID, children: n.children.map(keepAnimated).filter(Boolean) } : null;
  async function http(url2, init) {
    const res = await fetchFn(url2, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url2}`);
    return res.json();
  }
  const file = (...p) => path__namespace.join(cacheDir, ...p);
  function readCache(rel) {
    if (!cacheDir) return null;
    try {
      return JSON.parse(fs__namespace.readFileSync(file(rel), "utf8"));
    } catch {
      return null;
    }
  }
  function writeCache(rel, value2) {
    if (!cacheDir) return;
    try {
      fs__namespace.mkdirSync(path__namespace.dirname(file(rel)), { recursive: true });
      const tmp = file(rel) + ".tmp";
      fs__namespace.writeFileSync(tmp, JSON.stringify(value2));
      fs__namespace.renameSync(tmp, file(rel));
    } catch {
    }
  }
  async function species(id) {
    if (mem.species.has(id)) return mem.species.get(id);
    const dto = await http(`${API}/pokemon-species/${id}`);
    mem.species.set(id, dto);
    return dto;
  }
  async function line(baseID) {
    if (mem.lines.has(baseID)) return mem.lines.get(baseID);
    const sp = await species(baseID);
    const chainURL = validatedChainURL(sp.evolution_chain && sp.evolution_chain.url);
    if (!chainURL) throw new Error("invalid evolution_chain url");
    const chain = await http(chainURL);
    const toNode = (l2) => ({ speciesID: idFromURL(l2.species.url), children: (l2.evolves_to || []).map(toNode) });
    const tree = toNode(chain.chain);
    const rarity = rarityFrom(sp.capture_rate, !!sp.is_legendary, !!sp.is_mythical);
    const names = {};
    for (const id of treeIDs(tree)) names[id] = collectNames((await species(id)).names);
    const l = { baseID, tree: keepAnimated(tree) || { speciesID: baseID, children: [] }, rarity, names };
    mem.lines.set(baseID, l);
    return l;
  }
  async function baseSpeciesIndex() {
    if (mem.baseIndex) return mem.baseIndex;
    const disk = readCache("base-index.json");
    if (disk && disk.entries && disk.entries.length && now() - disk.fetchedAt < TTL_MS) return mem.baseIndex = disk.entries;
    try {
      const query = `{ pokemonspecies(where: {evolves_from_species_id: {_is_null: true}, id: {_lte: ${MAX_SPECIES}, _neq: ${DITTO}}}, order_by: {id: asc}) { id capture_rate } }`;
      const r = await http(GRAPHQL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
      const entries = r.data.pokemonspecies.map((x) => ({ id: x.id, captureRate: x.capture_rate }));
      if (!entries.length) throw new Error("empty base index");
      writeCache("base-index.json", { fetchedAt: now(), entries });
      return mem.baseIndex = entries;
    } catch (e) {
      if (disk && disk.entries && disk.entries.length) return mem.baseIndex = disk.entries;
      throw e;
    }
  }
  async function baseSpecies(id) {
    if (id === DITTO) return null;
    const sp = await species(id);
    return sp.evolves_from_species ? null : { id, captureRate: sp.capture_rate };
  }
  const normalizedMoves = (moves) => moves.map((m) => {
    const learnMethods = (m.version_group_details || []).filter((r) => r.version_group.name === PREFERRED_VERSION_GROUP).map((r) => ({ method: r.move_learn_method.name, level: r.level_learned_at }));
    return learnMethods.length ? { name: m.move.name, learnMethods } : null;
  }).filter(Boolean).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  async function pokemonDetails(id) {
    if (mem.details.has(id)) return mem.details.get(id);
    const rel = `pokemon-details-v1/${id}.json`;
    const disk = readCache(rel);
    if (disk && now() - disk.fetchedAt < TTL_MS) {
      mem.details.set(id, disk.details);
      return disk.details;
    }
    try {
      const dto = await http(`${API}/pokemon/${id}`);
      const spID = dto.species && idFromURL(dto.species.url) || id;
      const sp = await species(spID > 0 ? spID : id);
      const details = {
        speciesID: id,
        name: dto.name,
        height: dto.height,
        weight: dto.weight,
        baseExperience: dto.base_experience ?? null,
        genderRate: sp.gender_rate ?? -1,
        types: [...dto.types].sort((a, b) => a.slot - b.slot).map((t) => t.type.name),
        baseStats: Object.fromEntries(dto.stats.map((s) => [s.stat.name, s.base_stat])),
        abilities: dto.abilities.map((a) => ({ name: a.ability.name, slot: a.slot, isHidden: a.is_hidden })).sort((a, b) => a.slot - b.slot),
        moves: normalizedMoves(dto.moves)
      };
      mem.details.set(id, details);
      writeCache(rel, { fetchedAt: now(), details });
      return details;
    } catch (e) {
      if (disk) {
        mem.details.set(id, disk.details);
        return disk.details;
      }
      throw e;
    }
  }
  function toMoveData(name, dto) {
    const mv = {
      name,
      type: dto.type.name,
      power: dto.power ?? null,
      accuracy: dto.accuracy ?? null,
      damageClass: dto.damage_class && dto.damage_class.name || "status",
      priority: dto.priority ?? 0
    };
    const meta = dto.meta;
    if (meta && meta.ailment && AILMENTS.has(meta.ailment.name)) {
      mv.ailment = meta.ailment.name;
      mv.ailmentChance = meta.ailment_chance ?? 0;
    }
    const changes = (dto.stat_changes || []).filter((r) => STAGED.has(r.stat.name)).map((r) => ({ stat: r.stat.name, change: r.change }));
    if (changes.length) {
      mv.statChanges = changes;
      mv.statChance = (meta && meta.stat_chance) ?? 0;
      const cat = meta && meta.category && meta.category.name;
      mv.statsOnUser = cat === "damage-raise" ? true : cat === "damage-lower" ? false : ["user", "user-and-allies", "users-field"].includes(dto.target && dto.target.name);
    }
    const nz = (v) => (v ?? 0) === 0 ? void 0 : v;
    const set = (k, v) => {
      if (v !== void 0 && v !== null) mv[k] = v;
    };
    set("drain", nz(meta && meta.drain));
    set("healing", nz(meta && meta.healing));
    set("critRate", nz(meta && meta.crit_rate));
    set("flinchChance", nz(meta && meta.flinch_chance));
    set("minHits", meta && meta.min_hits);
    set("maxHits", meta && meta.max_hits);
    return mv;
  }
  async function moveData(name) {
    if (mem.moves.has(name)) return mem.moves.get(name);
    if (!NAME_RE.test(name)) throw new Error(`invalid move name: ${name}`);
    const rel = `pokemon-moves-v2/${name}.json`;
    const disk = readCache(rel);
    if (disk) {
      mem.moves.set(name, disk);
      return disk;
    }
    const mv = toMoveData(name, await http(`${API}/move/${name}`));
    mem.moves.set(name, mv);
    writeCache(rel, mv);
    return mv;
  }
  async function moveNamesKo() {
    if (mem.moveKo) return mem.moveKo;
    const disk = readCache("move-names-ko.json");
    if (disk && Object.keys(disk).length) return mem.moveKo = disk;
    try {
      const query = '{ movename(where: {language: {name: {_eq: "ko"}}}) { name move { name } } }';
      const r = await http(GRAPHQL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
      const out = {};
      for (const x of r.data.movename) if (x.move && NAME_RE.test(x.move.name)) out[x.move.name] = String(x.name).slice(0, 40);
      if (!Object.keys(out).length) throw new Error("empty move names");
      writeCache("move-names-ko.json", out);
      return mem.moveKo = out;
    } catch {
      return {};
    }
  }
  return { species, line, baseSpeciesIndex, baseSpecies, pokemonDetails, moveData, moveNamesKo, hasAnimated, spriteURL, eggSpriteURL, itemSpriteURL };
}
const SWIFT_EPOCH = 978307200;
const EGG_HATCH_THRESHOLD = 5e6;
const REPEAT_GROWTH_MULTIPLIER = 2;
const SHINY_DENOM = 64;
const SHINY_CHARM_DENOM = 48;
const FRESH_EGG_PRICE = 25e7;
const EGG_TIERS = [null, "uncommon", "rare"];
const DIFFICULTY = { min: 0.1, max: 2 };
const RARE_CANDY_XP = 5e7;
const ITEMS = {
  // 재화 = 사용한 토큰. passive = 1회 구매·영구
  rareCandy: { price: 5e8 },
  mint: { price: 1e8 },
  shinyCharm: { price: 3e9, passive: true },
  technicalMachine: { price: 2e8 },
  // 기술 1개를 칸에 넣는다(민트의 2배)
  moveReset: { price: 5e7 }
  // 직접 넣은 기술을 레벨업 기본 기술로 되돌린다
};
const MAX_PARTNERS = 2;
const GYMS = [
  { id: 1, type: "bug", level: 15, team: [48, 267], megaAce: null, reward: { moveReset: 1 } },
  { id: 2, type: "rock", level: 25, team: [74, 299], megaAce: null, reward: { mint: 1 } },
  { id: 3, type: "water", level: 35, team: [118, 183, 279], megaAce: null, reward: { technicalMachine: 1 } },
  { id: 4, type: "electric", level: 45, team: [82, 125, 310], megaAce: null, reward: { rareCandy: 1 } },
  { id: 5, type: "ghost", level: 55, team: [93, 429, 354], megaAce: 10056, reward: { technicalMachine: 2 } },
  { id: 6, type: "steel", level: 65, team: [227, 208, 376], megaAce: null, reward: { rareCandy: 2 } },
  { id: 7, type: "ice", level: 75, team: [365, 461, 473], megaAce: null, reward: { technicalMachine: 2, rareCandy: 2 } },
  { id: 8, type: "dragon", level: 85, team: [334, 373, 445], megaAce: 10058, reward: { rareCandy: 3 } }
];
const CHAMPION = { id: 9, team: [249, 250, 384], level: 90, step: 2, megaAce: 10079, reward: { rareCandy: 1 } };
const WILD_REWARD = 5e6;
const WILD_DAILY = 10;
const nextGym = (badges) => GYMS[Math.min(Math.max(0, badges), GYMS.length - 1)];
const SPECIES_MAX = 649;
const clampDifficulty = (v) => Number.isFinite(v) ? Math.min(Math.max(v, DIFFICULTY.min), DIFFICULTY.max) : 1;
const scaled = (base, diff) => Math.round(base * clampDifficulty(diff));
const clampToken = (v) => Math.min(Math.max(0, Number.isFinite(v) ? Math.trunc(v) : 0), MAX_TOKEN$1);
const eggBasePrice = (tier) => tier ? Math.round(FRESH_EGG_PRICE * (graduationTotal(tier) / graduationTotal("common"))) : FRESH_EGG_PRICE;
function hatchCandidates(index, { tier = null, isCollected = () => false } = {}) {
  const pool = tier ? index.filter((e) => rarityIncludes(tier, e.captureRate)) : index;
  return pool.map((e) => ({ id: e.id, weight: isCollected(e.id) ? Math.max(1, Math.floor(e.captureRate / 2)) : Math.max(1, e.captureRate) }));
}
function pickWeighted(cands, r) {
  for (const c of cands) {
    r -= c.weight;
    if (r < 0) return c.id;
  }
  return cands.length ? cands[cands.length - 1].id : null;
}
function newState() {
  return {
    installBaselineSet: false,
    usedSinceInstall: 0,
    spentTokens: 0,
    eggUsage: 0,
    eggTier: null,
    pendingHatchID: null,
    pendingForm: null,
    eggPrayers: null,
    claimedTodayTokensByProvider: null,
    lastDate: "",
    active: null,
    representativeSpeciesID: null,
    representativeForm: null,
    dex: [],
    collectedFinals: [],
    language: "en",
    inventory: {},
    candyGrantTier: {},
    candyWindowEpoch: {},
    candyFeatureSeeded: false,
    notifiedDexCompletions: [],
    dexCompletionsSeeded: false,
    battleWins: 0,
    battleLosses: 0,
    gymBadges: 0,
    earnedTokens: 0,
    wildDay: "",
    wildRewards: 0,
    championWins: 0,
    championDay: "",
    pvpRecord: true,
    partyIDs: [],
    hiddenInBattle: [],
    hiddenInWidget: [],
    eggSuspended: false
  };
}
const isInt = (v) => Number.isInteger(v);
const num = (v, d = 0) => Number.isFinite(v) ? v : d;
const str = (v, d = "") => typeof v === "string" ? v : d;
const bool = (v) => v === true;
const rarityOr = (v) => v in RARITY_RANK ? v : null;
const natureOr = (v) => NATURES.includes(v) ? v : null;
const swiftDate = (v) => typeof v === "number" ? v : typeof v === "string" && !Number.isNaN(Date.parse(v)) ? Date.parse(v) / 1e3 - SWIFT_EPOCH : void 0;
const dedupe = (ids) => [...new Set(ids)];
const isPlainObj = (v) => v && typeof v === "object" && !Array.isArray(v);
function decodeProfile(p) {
  if (!isPlainObj(p) || !isPlainObj(p.ivs) || !/^\d+$/.test(String(p.seed ?? ""))) return null;
  const iv = (k) => Number.isFinite(p.ivs[k]) ? p.ivs[k] : null;
  const keys = ["hp", "attack", "defense", "specialAttack", "specialDefense", "speed"];
  if (keys.some((k) => iv(k) === null) || !Number.isFinite(p.level) || !Number.isFinite(p.growthTokens)) return null;
  const out = {
    instanceID: str(p.instanceID) || crypto.randomUUID(),
    seed: String(p.seed),
    gender: ["male", "female", "genderless"].includes(p.gender) ? p.gender : null,
    ivs: Object.fromEntries(keys.map((k) => [k, iv(k)])),
    abilitySlot: isInt(p.abilitySlot) ? p.abilitySlot : null,
    abilityName: str(p.abilityName) || null,
    abilityIsHidden: bool(p.abilityIsHidden),
    level: p.level,
    growthTokens: p.growthTokens,
    moves: (Array.isArray(p.moves) ? p.moves : []).filter((m) => m && typeof m.name === "string").map((m) => ({ name: m.name, learnedAtLevel: num(m.learnedAtLevel) }))
  };
  if (p.movesCustomized === true) out.movesCustomized = true;
  return sanitize(out);
}
function decodeMon(m) {
  if (!isPlainObj(m) || !isInt(m.baseID) || !Array.isArray(m.pathIDs) || !m.pathIDs.length || !m.pathIDs.every(isInt)) return null;
  const rarity = rarityOr(m.rarity);
  if (!rarity || !isInt(m.usedAtStage) || !isInt(m.totalForms)) return null;
  const planned = Array.isArray(m.plannedPathIDs) && m.plannedPathIDs.length && m.plannedPathIDs.every(isInt) ? m.plannedPathIDs : m.pathIDs;
  const out = {
    baseID: m.baseID,
    pathIDs: m.pathIDs,
    plannedPathIDs: planned,
    stageIndex: Math.min(Math.max(0, num(m.stageIndex)), m.pathIDs.length - 1),
    usedAtStage: m.usedAtStage,
    rarity,
    totalForms: m.totalForms,
    isShiny: bool(m.isShiny),
    nature: natureOr(m.nature),
    profile: decodeProfile(m.profile),
    hasGrowthBoost: bool(m.hasGrowthBoost),
    graduated: bool(m.graduated)
  };
  if (isPlainObj(m.prayers) && Number.isFinite(m.prayers.count)) out.prayers = { count: m.prayers.count };
  if (typeof m.form === "string") out.form = m.form;
  return out;
}
function decodeNames(n) {
  const out = {};
  if (Array.isArray(n)) {
    for (let i = 0; i + 1 < n.length; i += 2) if (isInt(n[i]) && isPlainObj(n[i + 1])) out[n[i]] = n[i + 1];
  } else if (isPlainObj(n)) {
    for (const [k, v] of Object.entries(n)) if (isPlainObj(v)) out[Number(k)] = v;
  }
  return Object.keys(out).length ? out : void 0;
}
function decodeDexEntry(e) {
  if (!isPlainObj(e) || !isInt(e.baseID) || !isInt(e.finalID) || !Array.isArray(e.chainOrder) || !e.chainOrder.every(isInt)) return null;
  const rarity = rarityOr(e.rarity);
  if (!rarity) return null;
  const out = {
    id: str(e.id) || crypto.randomUUID(),
    baseID: e.baseID,
    finalID: e.finalID,
    chainOrder: dedupe(e.chainOrder),
    rarity,
    isShiny: bool(e.isShiny),
    nature: natureOr(e.nature),
    profile: decodeProfile(e.profile)
  };
  const caught = swiftDate(e.caughtAt), released = swiftDate(e.releasedAt);
  if (caught !== void 0) out.caughtAt = caught;
  if (released !== void 0) out.releasedAt = released;
  const names = decodeNames(e.names);
  if (names) {
    out.names = names;
    if (isInt(e.namesVersion)) out.namesVersion = e.namesVersion;
  }
  if (isPlainObj(e.prayers) && Number.isFinite(e.prayers.count)) out.prayers = { count: e.prayers.count };
  if (typeof e.form === "string") out.form = e.form;
  const stored = decodeMon(e.storedMon);
  if (stored) out.storedMon = stored;
  return out;
}
function decodeState(raw) {
  if (!isPlainObj(raw)) throw new Error("companion state is not a JSON object");
  const d = newState();
  const intMap = (v) => isPlainObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => Number.isFinite(x))) : {};
  const strArr = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  Object.assign(d, {
    installBaselineSet: bool(raw.installBaselineSet),
    usedSinceInstall: num(raw.usedSinceInstall),
    spentTokens: num(raw.spentTokens),
    eggUsage: num(raw.eggUsage),
    eggTier: rarityOr(raw.eggTier),
    pendingHatchID: isInt(raw.pendingHatchID) ? raw.pendingHatchID : null,
    pendingForm: typeof raw.pendingForm === "string" ? raw.pendingForm : null,
    eggPrayers: isPlainObj(raw.eggPrayers) && Number.isFinite(raw.eggPrayers.count) ? { count: raw.eggPrayers.count } : null,
    claimedTodayTokensByProvider: isPlainObj(raw.claimedTodayTokensByProvider) ? intMap(raw.claimedTodayTokensByProvider) : null,
    lastDate: str(raw.lastDate),
    active: decodeMon(raw.active),
    representativeSpeciesID: isInt(raw.representativeSpeciesID) ? raw.representativeSpeciesID : null,
    representativeForm: typeof raw.representativeForm === "string" ? raw.representativeForm : null,
    dex: (Array.isArray(raw.dex) ? raw.dex : []).map(decodeDexEntry).filter(Boolean),
    collectedFinals: dedupe(strArr(raw.collectedFinals)),
    language: str(raw.language, "en"),
    inventory: intMap(raw.inventory),
    candyGrantTier: intMap(raw.candyGrantTier),
    candyWindowEpoch: isPlainObj(raw.candyWindowEpoch) ? Object.fromEntries(Object.entries(raw.candyWindowEpoch).filter(([, x]) => typeof x === "string")) : {},
    candyFeatureSeeded: bool(raw.candyFeatureSeeded),
    notifiedDexCompletions: strArr(raw.notifiedDexCompletions),
    dexCompletionsSeeded: bool(raw.dexCompletionsSeeded),
    battleWins: num(raw.battleWins),
    battleLosses: num(raw.battleLosses),
    gymBadges: Math.min(8, Math.max(0, num(raw.gymBadges))),
    earnedTokens: num(raw.earnedTokens),
    wildDay: str(raw.wildDay),
    wildRewards: Math.max(0, num(raw.wildRewards)),
    championWins: Math.max(0, Math.floor(num(raw.championWins))),
    championDay: str(raw.championDay),
    // 전적이 원격 대전만 세게 바뀌기 전 저장본: 야생·체육관이 섞인 승·패는 나눌 수 없어 한 번 0 으로 시작한다
    ...raw.pvpRecord === true ? {} : { battleWins: 0, battleLosses: 0 },
    pvpRecord: true,
    partyIDs: strArr(raw.partyIDs).slice(0, MAX_PARTNERS),
    hiddenInBattle: strArr(raw.hiddenInBattle),
    hiddenInWidget: strArr(raw.hiddenInWidget),
    eggSuspended: bool(raw.eggSuspended)
  });
  return sanitizeState(d);
}
function sanitizeState(s) {
  for (const k of ["usedSinceInstall", "spentTokens", "eggUsage", "earnedTokens"]) s[k] = clampToken(s[k]);
  if (s.claimedTodayTokensByProvider) for (const k of Object.keys(s.claimedTodayTokensByProvider)) s.claimedTodayTokensByProvider[k] = clampToken(s.claimedTodayTokensByProvider[k]);
  if (s.active && !s.eggSuspended) {
    s.eggTier = null;
    s.pendingHatchID = null;
    s.pendingForm = null;
    s.eggPrayers = null;
  }
  if (s.eggPrayers) s.eggPrayers.count = clampToken(s.eggPrayers.count);
  if (s.eggTier && CAPTURE_RATE_CEILING[s.eggTier] == null) s.eggTier = null;
  if (s.active) {
    const a = s.active;
    a.usedAtStage = clampToken(a.usedAtStage);
    a.totalForms = Math.min(Math.max(1, a.totalForms), 12);
    const cur2 = a.pathIDs[Math.min(Math.max(0, a.stageIndex), a.pathIDs.length - 1)];
    a.pathIDs = dedupe(a.pathIDs);
    a.plannedPathIDs = dedupe(a.plannedPathIDs);
    a.stageIndex = Math.min(Math.max(0, a.pathIDs.indexOf(cur2)), a.pathIDs.length - 1);
    if (a.profile) sanitize(a.profile);
  }
  for (const e of s.dex) if (e.profile) sanitize(e.profile);
  return s;
}
function encodeState(state) {
  const clone = JSON.parse(JSON.stringify(state));
  for (const e of clone.dex) {
    if (e.names) e.names = Object.entries(e.names).flatMap(([k, v]) => [Number(k), v]);
  }
  const json = JSON.stringify(clone, (_, v) => v === null ? void 0 : v);
  return json.replace(/"seed":"(\d+)"/g, '"seed":$1');
}
function parseStateText(text) {
  return decodeState(JSON.parse(text.replace(/("seed"\s*:\s*)(\d+)/g, '$1"$2"')));
}
const nodeWithID = (n, id) => n.speciesID === id ? n : n.children.map((c) => nodeWithID(c, id)).find(Boolean) || null;
const finalIDs = (n) => n.children.length ? n.children.flatMap(finalIDs) : [n.speciesID];
function reconstructedGrowth(rarity, totalForms, completedStages, currentStageUsage = 0) {
  const forms = Math.max(1, totalForms);
  const done = Math.min(Math.max(0, completedStages), forms);
  let sum2 = 0;
  for (let s = 0; s < done; s++) sum2 += phaseThreshold(rarity, forms, s);
  return Math.min(MAX_TOKEN$1, sum2 + Math.min(MAX_TOKEN$1, Math.max(0, currentStageUsage)));
}
class Companion extends node_events.EventEmitter {
  /**
   * @param {object} o
   * @param {object} o.provider pokeapi.createPokeAPI() 결과 (line, baseSpeciesIndex, baseSpecies, pokemonDetails, moveData)
   * @param {() => number} [o.now] ms (기본 Date.now)
   * @param {() => number} [o.random] [0,1) — createRandom(seed) 로 시드 가능
   * @param {string} [o.path] 지정하면 변경 때마다 자동 저장
   * @param {number} [o.growthDifficulty] 성장 난이도 배율 0.1~2.0 (임계에 곱함)
   * @param {number} [o.shopDifficulty] 상점 가격 배율
   * @param {boolean} [o.keepsGraduate] 졸업 개체가 알로 교체되지 않고 곁에 남는다
   * @param {{megaID:Function,isMega:Function}} [o.mega] 기본 ./mega
   */
  constructor({ provider, now = Date.now, random = Math.random, path: savePath = null, growthDifficulty = 1, shopDifficulty = 1, keepsGraduate = false, mega: mega2 = null } = {}) {
    super();
    this.provider = provider;
    this._now = now;
    this._random = random;
    this.path = savePath;
    this.growthDifficulty = clampDifficulty(growthDifficulty);
    this.shopDifficulty = clampDifficulty(shopDifficulty);
    this.keepsGraduate = keepsGraduate;
    this._mega = mega2;
    this.state = newState();
    this._line = null;
    this._details = /* @__PURE__ */ new Map();
    this._gen = 0;
    this._chain = Promise.resolve();
    if (savePath) this.load(savePath);
  }
  // ---- RNG (Swift: rng.next() % n) ----
  _next64() {
    const u32 = () => BigInt(Math.floor(this._random() * 4294967296));
    return u32() << 32n | u32();
  }
  _roll(n) {
    return Number(this._next64() % BigInt(n));
  }
  _megaID(speciesID, seed2) {
    const m = this._mega || mega;
    return m.megaID(speciesID, BigInt(seed2));
  }
  _swiftNow() {
    return this._now() / 1e3 - SWIFT_EPOCH;
  }
  _serial(fn) {
    const p = this._chain.then(fn);
    this._chain = p.catch(() => {
    });
    return p;
  }
  // ---- 영속 ----
  load(p = this.path) {
    let text;
    try {
      text = fs__namespace.readFileSync(p, "utf8");
    } catch {
      return false;
    }
    try {
      this.state = parseStateText(text);
    } catch {
      try {
        fs__namespace.renameSync(p, p + ".corrupt");
      } catch {
      }
      this.state = newState();
      return false;
    }
    this._migrateProfiles();
    this._line = null;
    this._gen++;
    return true;
  }
  save(p = this.path) {
    if (!p) return;
    fs__namespace.mkdirSync(path__namespace.dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.tmp`;
    fs__namespace.writeFileSync(tmp, encodeState(this.state));
    fs__namespace.renameSync(tmp, p);
  }
  // PoTomon companion-state.json(문자열 또는 파싱된 객체) 가져오기. 잔액 장부 등 진행 상태 전부 그대로 승계.
  importState(input) {
    this.state = typeof input === "string" ? parseStateText(input) : decodeState(input);
    this._migrateProfiles();
    this._line = null;
    this._gen++;
    this._commit();
    return this.state;
  }
  exportState() {
    return encodeState(this.state);
  }
  _commit() {
    if (this.path) this.save();
    this.emit("change", this.state);
  }
  // 구버전(프로필 없는) 저장 마이그레이션 — 결정적 시드
  _migrateProfiles() {
    const s = this.state;
    if (s.active && !s.active.profile) {
      s.active.profile = generate(seedHash(`active:${s.active.baseID}:${s.active.pathIDs.join(",")}:${s.lastDate}`));
    }
    for (const e of s.dex) {
      if (e.profile) continue;
      const grad = e.releasedAt === void 0;
      const growth = grad ? graduationTotal(e.rarity) : reconstructedGrowth(e.rarity, Math.max(1, e.chainOrder.length), Math.max(0, e.chainOrder.length - 1));
      e.profile = generate(seedHash(`dex:${e.id}:${e.finalID}`), { growthTokens: growth, instanceID: e.id });
      applyGrowth(e.profile, 0, e.rarity);
    }
    if (s.active) this._reconcileGrowth();
  }
  // ---- 파생값 ----
  get balance() {
    return Math.max(0, this.state.usedSinceInstall + this.state.earnedTokens - this.state.spentTokens);
  }
  // 상점 재화(쓴 토큰 + 야생 보상)
  get isEgg() {
    return this.state.active === null;
  }
  get hasActive() {
    return this.state.active !== null;
  }
  get eggHatchThreshold() {
    return scaled(EGG_HATCH_THRESHOLD, this.growthDifficulty);
  }
  get eggProgress() {
    return Math.min(1, Math.max(0, this.state.eggUsage / this.eggHatchThreshold));
  }
  get currentSpeciesID() {
    const a = this.state.active;
    return a ? a.pathIDs[Math.min(a.stageIndex, a.pathIDs.length - 1)] : null;
  }
  stageThreshold(mon = this.state.active) {
    return scaled(phaseThreshold(mon.rarity, mon.totalForms, mon.stageIndex, mon.hasGrowthBoost ? REPEAT_GROWTH_MULTIPLIER : 1), this.growthDifficulty);
  }
  get threshold() {
    return this.state.active ? this.stageThreshold() : 1;
  }
  get progress() {
    const a = this.state.active;
    return a ? Math.min(1, Math.max(0, a.usedAtStage / this.threshold)) : 0;
  }
  get isFinalStage() {
    const a = this.state.active;
    if (!a || !this._line) return false;
    const n = nodeWithID(this._line.tree, this.currentSpeciesID);
    return n ? n.children.length === 0 : true;
  }
  // 졸업 후 곁에 남은 개체는 메가 폼으로 표시(메가 없는 종은 null)
  get currentMegaID() {
    const a = this.state.active;
    if (!a || !a.graduated || !a.profile) return null;
    return this._megaID(this.currentSpeciesID, a.profile.seed) ?? null;
  }
  get shinyDenominator() {
    return this.itemCount("shinyCharm") > 0 ? SHINY_CHARM_DENOM : SHINY_DENOM;
  }
  hasCollectedFinal(baseID) {
    return this.state.collectedFinals.some((k) => k.startsWith(`${baseID}:`));
  }
  speciesName(id, lang = this.state.language) {
    const names = this._line && this._line.names[id];
    return names && resolveName(names, lang) || `#${id}`;
  }
  // ---- 사용량 ----
  /**
   * 새로 쓴 토큰 증분(delta)을 반영한다 — Swift update() 의 delta 경로:
   * usedSinceInstall(성장 미터 + 상점 재화 원천) += delta, 알 상태면 eggUsage 로, 아니면 활성 개체 성장으로.
   * 이후 tick() 으로 부화/진화/졸업까지 진행(네트워크 필요 시 대기). 누적 합계가 아니라 증분을 넘길 것.
   */
  async applyUsage(delta) {
    if (!(delta > 0)) return this.tick();
    const s = this.state;
    s.installBaselineSet = true;
    s.usedSinceInstall = clampToken(s.usedSinceInstall + delta);
    if (!s.active) s.eggUsage = clampToken(s.eggUsage + delta);
    else this._grow(delta);
    this._commit();
    return this.tick();
  }
  // 알 부화 / 라인 로드 / 진화 판정을 진행한다. 직렬 실행. 네트워크 실패는 삼키고 다음 tick 에 재시도.
  tick() {
    return this._serial(async () => {
      try {
        if (!this.state.active) {
          if (this.state.eggUsage >= this.eggHatchThreshold) await this._hatch();
          else await this._prefetch();
        } else {
          if (!this._line) await this._loadLine();
          if (this._line) this._evolveLoop();
        }
        await this._enrichAll();
      } catch {
      }
    });
  }
  // 활성 개체에 토큰 적립(진화 판정 제외) — 졸업 개체는 성장 제외
  _grow(delta) {
    const a = this.state.active;
    if (!a || a.graduated) return;
    a.usedAtStage += delta;
    this._reconcileGrowth();
    if (this._line) this._evolveLoop();
  }
  // 완료 단계 + 현재 단계 비율로 profile 레벨(성장 high-water mark)을 맞춘다
  _reconcileGrowth() {
    const a = this.state.active;
    if (!a || !a.profile) return;
    const completed = reconstructedGrowth(a.rarity, a.totalForms, a.stageIndex);
    const std = phaseThreshold(a.rarity, a.totalForms, a.stageIndex);
    const fraction = Math.min(1, Math.max(0, a.usedAtStage / Math.max(1, this.stageThreshold(a))));
    advanceGrowth(a.profile, Math.min(graduationTotal(a.rarity), completed + Math.floor(std * fraction)), a.rarity);
    const d = this._details.get(this.currentSpeciesID);
    if (d) enrich(a.profile, d);
  }
  _pickChild(node2, baseID) {
    const fresh = node2.children.filter((c) => finalIDs(c).some((f) => !this.state.collectedFinals.includes(`${baseID}:${f}`)));
    const pool = fresh.length ? fresh : node2.children;
    return pool[this._roll(pool.length)];
  }
  _makePlan(root, baseID) {
    const plan = [root.speciesID];
    let n = root;
    while (n.children.length) {
      n = this._pickChild(n, baseID);
      plan.push(n.speciesID);
    }
    return plan;
  }
  // 임계 도달 시 진화/졸업 반복 (초과분 이월). 라인이 로드돼 있어야 한다.
  _evolveLoop() {
    const s = this.state;
    for (let guard = 0; s.active && guard < 50; guard++) {
      const a = s.active;
      const thr = this.stageThreshold(a);
      if (a.usedAtStage < thr) break;
      const cur2 = this.currentSpeciesID;
      const node2 = nodeWithID(this._line.tree, cur2);
      if (!node2) break;
      if (node2.children.length === 0) {
        if (a.graduated) a.usedAtStage = thr;
        else this._graduate();
        break;
      }
      const nextIndex = a.stageIndex + 1;
      let next = a.plannedPathIDs[nextIndex] != null ? node2.children.find((c) => c.speciesID === a.plannedPathIDs[nextIndex]) : null;
      if (!next) {
        next = this._pickChild(node2, a.baseID);
        const route = [node2.speciesID, ...this._makePlan(next, a.baseID)];
        const prefix = a.pathIDs.slice(0, a.stageIndex + 1);
        const plan = route[0] === prefix[prefix.length - 1] ? [...prefix, ...route.slice(1)] : prefix;
        a.plannedPathIDs = plan;
        a.totalForms = plan.length;
      }
      a.pathIDs = [...a.pathIDs.slice(0, a.stageIndex + 1), next.speciesID];
      a.stageIndex += 1;
      a.usedAtStage -= thr;
      const d = this._details.get(next.speciesID);
      if (d && a.profile) enrich(a.profile, d);
      this.emit("evolved", { from: cur2, to: next.speciesID, fromName: this.speciesName(cur2), toName: this.speciesName(next.speciesID), stageIndex: a.stageIndex });
      this._commit();
    }
    this._reconcileGrowth();
    this._commit();
  }
  _dexEntryFrom(a, chain, extra = {}) {
    const names = this._line ? Object.fromEntries(chain.filter((id) => this._line.names[id]).map((id) => [id, this._line.names[id]])) : void 0;
    const e = {
      id: a.profile && a.profile.instanceID || crypto.randomUUID(),
      baseID: a.baseID,
      finalID: chain[chain.length - 1],
      chainOrder: chain,
      rarity: a.rarity,
      caughtAt: this._swiftNow(),
      isShiny: a.isShiny,
      nature: a.nature,
      profile: a.profile ? JSON.parse(JSON.stringify(a.profile)) : null,
      ...extra
    };
    if (names && Object.keys(names).length) {
      e.names = names;
      if (chain.every((id) => names[id] && Object.keys(names[id]).length)) e.namesVersion = 1;
    }
    if (a.prayers) e.prayers = a.prayers;
    if (a.form) e.form = a.form;
    return e;
  }
  _graduate() {
    const s = this.state;
    const a = s.active;
    if (a.profile) {
      advanceGrowth(a.profile, graduationTotal(a.rarity), a.rarity);
      const d = this._details.get(this.currentSpeciesID);
      if (d) enrich(a.profile, d);
    }
    const finalID = this.currentSpeciesID;
    const key = `${a.baseID}:${finalID}`;
    if (!s.collectedFinals.includes(key)) s.collectedFinals.push(key);
    const entry = this._dexEntryFrom(a, a.pathIDs);
    s.dex.push(entry);
    const megaID2 = a.profile ? this._megaID(finalID, a.profile.seed) ?? null : null;
    if (this.keepsGraduate) {
      a.graduated = true;
      a.usedAtStage = this.stageThreshold(a);
    } else {
      s.active = null;
      this._gen++;
      this._line = null;
      if (s.eggSuspended) s.eggSuspended = false;
      else {
        s.eggUsage = 0;
        s.eggPrayers = null;
      }
    }
    this.emit("graduated", { speciesID: finalID, baseID: a.baseID, megaID: megaID2, name: this.speciesName(finalID, "en"), entry, keptActive: this.keepsGraduate });
  }
  // ---- 부화 ----
  async _chooseBase() {
    const tier = this.state.eggTier;
    let index = null;
    try {
      index = await this.provider.baseSpeciesIndex();
    } catch {
    }
    if (index && index.length) {
      const cands = hatchCandidates(index, { tier, isCollected: (id) => this.hasCollectedFinal(id) });
      if (!cands.length) return null;
      const total = cands.reduce((n, c) => n + c.weight, 0);
      return pickWeighted(cands, this._roll(total));
    }
    for (let i = 0; i < 16; i++) {
      const id = this._roll(SPECIES_MAX) + 1;
      let bs;
      try {
        bs = await this.provider.baseSpecies(id);
      } catch {
        return null;
      }
      if (!bs) continue;
      if (tier && !rarityIncludes(tier, bs.captureRate)) continue;
      return id;
    }
    return null;
  }
  async _prefetch() {
    const gen = this._gen;
    if (this.state.pendingHatchID == null) {
      const id = await this._chooseBase();
      if (gen !== this._gen || this.state.active || id == null) return;
      this.state.pendingHatchID = id;
      this._commit();
    }
    try {
      await this.provider.line(this.state.pendingHatchID);
    } catch {
    }
  }
  async _hatch() {
    const s = this.state;
    const gen = this._gen;
    const base = s.pendingHatchID ?? await this._chooseBase();
    if (gen !== this._gen || s.active || base == null) return;
    let line;
    try {
      line = await this.provider.line(base);
    } catch {
      return;
    }
    if (gen !== this._gen || s.active) return;
    if (s.eggTier && RARITY_RANK[line.rarity] < RARITY_RANK[s.eggTier]) {
      s.pendingHatchID = null;
      s.pendingForm = null;
      this._commit();
      return;
    }
    s.pendingHatchID = null;
    s.pendingForm = null;
    this._line = line;
    const overflow = Math.max(0, s.eggUsage - this.eggHatchThreshold);
    s.eggUsage = 0;
    s.eggTier = null;
    const prayers = s.eggPrayers;
    s.eggPrayers = null;
    const isShiny = this._next64() % BigInt(this.shinyDenominator) === 0n;
    const nature = NATURES[this._roll(NATURES.length)];
    const plan = this._makePlan(line.tree, line.baseID);
    const profile = generate(this._next64());
    const d = this._details.get(line.baseID);
    if (d) enrich(profile, d);
    this._gen++;
    s.active = {
      baseID: line.baseID,
      pathIDs: [line.baseID],
      plannedPathIDs: plan,
      stageIndex: 0,
      usedAtStage: 0,
      rarity: line.rarity,
      totalForms: plan.length,
      isShiny,
      nature,
      profile,
      hasGrowthBoost: this.hasCollectedFinal(line.baseID),
      graduated: false
    };
    if (prayers && prayers.count > 0) s.active.prayers = prayers;
    this._commit();
    this.emit("hatched", { speciesID: line.baseID, rarity: line.rarity, shiny: isShiny, nature, totalForms: plan.length, name: this.speciesName(line.baseID, "en"), prayers: prayers ? prayers.count : 0 });
    if (overflow > 0) this._grow(overflow);
  }
  async _loadLine() {
    const a = this.state.active;
    const gen = this._gen;
    const line = await this.provider.line(a.baseID);
    const latest = this.state.active;
    if (gen !== this._gen || !latest || latest.baseID !== a.baseID || this._line) return;
    this.state.active = this._normalizeEvolution(latest, line.tree);
    this._line = line;
    this._commit();
    this._evolveLoop();
  }
  _longestValidPath(ids, root) {
    const path2 = [root.speciesID];
    let node2 = root;
    if (ids[0] !== root.speciesID) return { path: path2, node: node2 };
    for (const id of ids.slice(1)) {
      const child = node2.children.find((c) => c.speciesID === id);
      if (!child) break;
      path2.push(id);
      node2 = child;
    }
    return { path: path2, node: node2 };
  }
  _normalizeEvolution(saved, root) {
    const realized = this._longestValidPath(saved.pathIDs, root);
    const cand = this._longestValidPath(saved.plannedPathIDs, root);
    const same = cand.path.length === saved.plannedPathIDs.length && cand.path.every((v, i) => v === saved.plannedPathIDs[i]);
    const reuse = same && realized.path.every((v, i) => cand.path[i] === v) && cand.node.children.length === 0;
    const plan = reuse ? cand.path : [...realized.path, ...this._makePlan(realized.node, saved.baseID).slice(1)];
    return { ...saved, pathIDs: realized.path, plannedPathIDs: plan, stageIndex: realized.path.length - 1, totalForms: plan.length };
  }
  // 레벨업 기본 4기술 중 배틀에서 쓸모없는 것(효과 없음·손해)을 P.UNUSABLE 에 넣고 다시 뽑는다 — 그다음 기술이 들어온다. 새로 뺀 게 있으면 true
  async _pruneMoves(details, level) {
    let added = false;
    for (let i = 0; i < 16; i++) {
      const names = levelUpMoves(details, level).slice(-4).map((m) => m.name);
      const data = await Promise.all(names.map((n) => this.provider.moveData(n).catch(() => null)));
      const bad = names.filter((n, k) => data[k] && !isUsefulMove(data[k]));
      if (!bad.length) break;
      for (const n of bad) UNUSABLE.add(n);
      added = true;
    }
    return added;
  }
  // 종 데이터(성별/특성/기술) 보강 — 실패는 무시. 기본 기술(기술머신으로 바꾸지 않은 것)은 쓸모없는 기술을 뺀 목록으로
  async _enrichAll() {
    const s = this.state;
    const ids = /* @__PURE__ */ new Set();
    if (s.active) ids.add(this.currentSpeciesID);
    for (const e of s.dex) if (e.profile && (!e.profile.abilityName || e.profile.movesCustomized !== true)) ids.add(e.finalID);
    let changed = false;
    for (const id of ids) {
      let d = this._details.get(id);
      if (!d) {
        try {
          d = await this.provider.pokemonDetails(id);
        } catch {
          continue;
        }
        this._details.set(id, d);
      }
      const targets = [];
      if (s.active && this.currentSpeciesID === id && s.active.profile) targets.push(s.active.profile);
      for (const e of s.dex) if (e.finalID === id && e.profile) targets.push(e.profile);
      for (const p of targets) {
        const before = JSON.stringify(p);
        if (p.movesCustomized !== true) await this._pruneMoves(d, p.level).catch(() => false);
        enrich(p, d);
        if (JSON.stringify(p) !== before) changed = true;
      }
    }
    if (changed) this._commit();
  }
  // ---- 상점 / 인벤토리 ----
  itemCount(kind) {
    return this.state.inventory[kind] || 0;
  }
  price(kind) {
    return ITEMS[kind] ? scaled(ITEMS[kind].price, this.shopDifficulty) : null;
  }
  eggPrice(tier = null) {
    return scaled(eggBasePrice(tier), this.shopDifficulty);
  }
  maxBuyCount(kind) {
    const price = this.price(kind);
    if (price == null || price <= 0) return 0;
    if (ITEMS[kind].passive && this.itemCount(kind) > 0) return 0;
    if (this.balance < price) return 0;
    return ITEMS[kind].passive ? 1 : Math.floor(this.balance / price);
  }
  canBuy(kind) {
    return this.maxBuyCount(kind) > 0;
  }
  // 잔액 부족/범위 밖이면 부분 구매 없이 false. 지출 원장만 증가(성장 미터 무영향).
  // 상점 밖에서 받은 아이템(사탕 이벤트 등) — 재화는 쓰지 않는다
  grantItem(kind, count = 1) {
    if (!Object.hasOwn(ITEMS, kind) || !Number.isInteger(count) || count < 1) return false;
    this.state.inventory[kind] = this.itemCount(kind) + count;
    this._commit();
    return true;
  }
  buy(kind, count = 1) {
    if (!(count >= 1) || count > this.maxBuyCount(kind)) return false;
    this.state.spentTokens += this.price(kind) * count;
    this.state.inventory[kind] = this.itemCount(kind) + count;
    this._commit();
    return true;
  }
  // 알 구매: 폐기할 활성 개체가 있고 판매 티어이며 잔액이 충분할 때. 종은 여기서 롤하지 않는다(보증만 기록).
  // 멈춘 알이 있으면 새 알이 그 진행을 덮어쓰므로 먼저 알로 돌아가 부화시켜야 한다
  canBuyEgg(tier = null) {
    return EGG_TIERS.includes(tier) && this.hasActive && !this.state.eggSuspended && this.balance >= this.eggPrice(tier);
  }
  buyEgg(tier = null) {
    if (!this.canBuyEgg(tier)) return false;
    const s = this.state;
    s.spentTokens += this.eggPrice(tier);
    const a = s.active;
    if (!a.graduated) s.dex.push(this._storedEntry(a));
    s.active = null;
    this._gen++;
    this._line = null;
    s.eggUsage = 0;
    s.eggPrayers = null;
    s.eggTier = tier;
    s.pendingHatchID = null;
    s.pendingForm = null;
    this._commit();
    this.emit("egg-bought", { tier });
    return true;
  }
  // 알 위에서 기도 — 카운트만 올리는 플라시보
  pray() {
    if (this.state.active) return;
    this.state.eggPrayers = { count: (this.state.eggPrayers && this.state.eggPrayers.count || 0) + 1 };
    this._commit();
  }
  // 이상한 사탕: 필요한 만큼만 소모, XP 는 usedAtStage 에만(사용 통계 무영향). 라인 미로딩이면 사용 불가.
  _candyStageCosts() {
    const a = this.state.active;
    if (!a || a.graduated || !this._line) return [];
    const mon = { ...a };
    const out = [];
    for (let st = a.stageIndex; st < a.totalForms; st++) {
      mon.stageIndex = st;
      out.push(this.stageThreshold(mon));
    }
    return out;
  }
  get maxRareCandyUseCount() {
    const remaining = Math.max(0, this._candyStageCosts().reduce((n, c) => n + c, 0) - (this.state.active ? this.state.active.usedAtStage : 0));
    return Math.min(this.itemCount("rareCandy"), Math.ceil(remaining / RARE_CANDY_XP));
  }
  useRareCandy(count = 1) {
    const n = Math.min(Math.max(0, count), this.maxRareCandyUseCount);
    if (n <= 0) return "unavailable";
    const before = this.state.active.stageIndex;
    this.state.inventory.rareCandy = this.itemCount("rareCandy") - n;
    this._grow(n * RARE_CANDY_XP);
    this._commit();
    if (this.state.active === null || this.state.active.graduated) return "graduated";
    return this.state.active.stageIndex > before ? "evolved" : "progressed";
  }
  // 민트: 성격을 현재와 다른 무작위로(순수 코스메틱)
  useMint() {
    const a = this.state.active;
    if (!a || this.itemCount("mint") <= 0) return null;
    const pool = NATURES.filter((n) => n !== a.nature);
    a.nature = pool[this._roll(pool.length)];
    this.state.inventory.mint = this.itemCount("mint") - 1;
    this._commit();
    return a.nature;
  }
  // ---- 도감 ----
  // 졸업/놓아준 기록 + (졸업 전) 진행 중인 현재 개체의 합성 항목(도달한 단계까지)
  get dexEntries() {
    const a = this.state.active;
    if (!a || a.graduated) return [...this.state.dex];
    const chain = a.pathIDs.slice(0, Math.max(1, a.stageIndex + 1));
    const e = this._dexEntryFrom(a, chain, { id: `active-${a.baseID}-${this.currentSpeciesID}` });
    delete e.caughtAt;
    return [...this.state.dex, e];
  }
  dexEntryMegaID(entry) {
    if (entry.releasedAt !== void 0 || entry.storedMon || !entry.profile) return null;
    return this._megaID(entry.finalID, entry.profile.seed) ?? null;
  }
  // 보유 종 id 집합(도감 번호 정렬) — 도달한 단계 전부
  get ownedSpeciesIDs() {
    return [...new Set(this.dexEntries.flatMap((e) => e.chainOrder))].sort((x, y) => x - y);
  }
  dexCount(rarity) {
    return this.dexEntries.filter((e) => e.rarity === rarity).length;
  }
  // ---- 보관 · 메인 교체 ----
  // 알 구매·메인 교체 때 키우던 개체를 성장 상태째 도감에 보관한다(놓아줌 아님 — 도달한 형태까지만 기록)
  _storedEntry(a) {
    const chain = a.pathIDs.slice(0, Math.max(1, a.stageIndex + 1));
    return this._dexEntryFrom(a, chain, { storedMon: JSON.parse(JSON.stringify(a)) });
  }
  get hasSuspendedEgg() {
    return this.state.eggSuspended;
  }
  get storedFighters() {
    const stored = new Set(this.state.dex.filter((e) => e.storedMon).map((e) => {
      var _a;
      return (_a = e.profile) == null ? void 0 : _a.instanceID;
    }));
    return this._ownedFighters.filter((f) => stored.has(f.id));
  }
  // 보관 개체를 메인으로 — 지금 메인은 보관하고, 알이었다면 알을 멈춘다(알로 돌아가면 이어 품는다)
  makeMain(instanceID) {
    const s = this.state;
    const i = s.dex.findIndex((e) => {
      var _a;
      return e.storedMon && ((_a = e.profile) == null ? void 0 : _a.instanceID) === instanceID;
    });
    if (i < 0) return false;
    const [entry] = s.dex.splice(i, 1);
    const mon = entry.storedMon;
    if (entry.profile) mon.profile = entry.profile;
    if (s.active) {
      if (!s.active.graduated) s.dex.push(this._storedEntry(s.active));
    } else s.eggSuspended = true;
    s.active = mon;
    s.partyIDs = s.partyIDs.filter((id) => id !== instanceID);
    this._resetActive();
    return true;
  }
  // 멈춰 둔 알로 돌아간다 — 메인은 보관
  returnToEgg() {
    const s = this.state;
    if (!s.eggSuspended || !s.active) return false;
    if (!s.active.graduated) s.dex.push(this._storedEntry(s.active));
    s.active = null;
    s.eggSuspended = false;
    this._resetActive();
    return true;
  }
  _resetActive() {
    this._gen++;
    this._line = null;
    this._commit();
    this.tick();
  }
  // ---- 파티 · 배틀 ----
  // 보유 개체: 키우는 중(졸업 전) + 도감의 졸업·보관 개체(놓아준 기록 제외). 최신 순.
  get _ownedFighters() {
    var _a;
    const out = [];
    const a = this.state.active;
    if (a && !a.graduated && a.profile) out.push({ id: a.profile.instanceID, speciesID: this.currentSpeciesID, megaID: null, shiny: a.isShiny, nature: a.nature, profile: a.profile, isActive: true });
    for (const e of [...this.state.dex].reverse()) {
      if (e.releasedAt !== void 0 || !e.profile) continue;
      out.push({ id: e.profile.instanceID, speciesID: e.finalID, megaID: this.dexEntryMegaID(e), shiny: e.isShiny, nature: e.nature, profile: e.profile, isActive: false, names: (_a = e.names) == null ? void 0 : _a[e.finalID] });
    }
    return out;
  }
  get _mainID() {
    var _a, _b;
    return ((_b = (_a = this.state.active) == null ? void 0 : _a.profile) == null ? void 0 : _b.instanceID) ?? null;
  }
  // [메인, 동료…]. 메인이 알이면 fighter null. 놓아준·사라진 동료는 자연히 빠진다.
  get party() {
    const owned = this._ownedFighters;
    const main = { key: "main", fighter: owned.find((f) => f.id === this._mainID) ?? null };
    return [main, ...this.state.partyIDs.filter((id) => id !== this._mainID).map((id) => owned.find((f) => f.id === id)).filter(Boolean).map((f) => ({ key: f.id, fighter: f }))];
  }
  get partnerCandidates() {
    return this._ownedFighters.filter((f) => f.id !== this._mainID && !this.state.partyIDs.includes(f.id));
  }
  addToParty(id) {
    this.state.partyIDs = this.party.slice(1).map((p) => p.key);
    if (this.state.partyIDs.length >= MAX_PARTNERS || !this.partnerCandidates.some((f) => f.id === id)) return false;
    this.state.partyIDs.push(id);
    this._commit();
    return true;
  }
  removeFromParty(id) {
    this.state.partyIDs = this.state.partyIDs.filter((x) => x !== id);
    this.state.hiddenInBattle = this.state.hiddenInBattle.filter((x) => x !== id);
    this.state.hiddenInWidget = this.state.hiddenInWidget.filter((x) => x !== id);
    this._commit();
  }
  // 출전 고르기(배틀 직전): 메인은 늘 선봉, 같이 나갈 동료(보유 개체)를 순서대로 최대 MAX_PARTNERS.
  // 고른 팀이 그대로 다음 배틀의 기본값이 되고 보드 위젯에도 보인다(저장 칸은 PoTomon 과 같은 partyIDs).
  setTeam(ids) {
    const pool = new Set(this.partnerCandidates.concat(this.party.slice(1).map((p) => p.fighter)).map((f) => f.id));
    this.state.partyIDs = [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter((id) => pool.has(id)).slice(0, MAX_PARTNERS);
    this.state.hiddenInBattle = [];
    this.state.hiddenInWidget = [];
    this._commit();
    return this.battleFighters.length > 0;
  }
  // 슬롯 표시: surface = 'battle'(출전) | 'widget'(보드 위젯). 기본은 전부 표시.
  isShown(key, surface) {
    return !this.state[surface === "widget" ? "hiddenInWidget" : "hiddenInBattle"].includes(key);
  }
  setShown(key, surface, shown) {
    const k = surface === "widget" ? "hiddenInWidget" : "hiddenInBattle";
    this.state[k] = this.state[k].filter((x) => x !== key);
    if (!shown) this.state[k].push(key);
    this._commit();
  }
  // 배틀에 나가는 개체 — 파티 중 배틀 표시를 켠 슬롯(최대 3, 앞이 선봉)
  get battleFighters() {
    return this.party.filter((p) => p.fighter && this.isShown(p.key, "battle")).map((p) => p.fighter);
  }
  // 카드 조립 — 메가가 있으면 메가 폼의 타입·종족값, 기술은 원종 그대로
  async _card({ speciesID, megaID: megaID2 = null, shiny = false, profile, nature = null }) {
    var _a;
    const details = await this.provider.pokemonDetails(speciesID);
    const megaDetails = megaID2 != null ? await this.provider.pokemonDetails(megaID2) : null;
    if (profile.movesCustomized !== true && await this._pruneMoves(details, profile.level).catch(() => false) && ((_a = profile.moves) == null ? void 0 : _a.length)) {
      profile.moves = levelUpMoves(details, profile.level).slice(-4);
      this._commit();
    }
    const moves = await Promise.all(cardMoveNames(details, profile).map((n) => this.provider.moveData(n)));
    return battleCard(details, profile, moves, { megaID: megaID2, megaDetails, shiny, nature });
  }
  battleCard(fighter = this.battleFighters[0]) {
    if (!fighter) return Promise.reject(new Error("no fighter"));
    return this._card(fighter);
  }
  battleTeam() {
    return Promise.all(this.battleFighters.map((f) => this._card(f)));
  }
  // 같은 레벨의 무작위 야생 포켓몬(1~5세대). ponytail: 폼 있는 종도 기본 폼 데이터로 그대로 낸다.
  wildCard(level) {
    const profile = generate(this._next64());
    profile.level = level;
    return this._card({ speciesID: this._roll(SPECIES_MAX) + 1, shiny: this._roll(SHINY_DENOM) === 0, profile, nature: NATURES[this._roll(NATURES.length)] });
  }
  // 관장 팀 — 개체값 고정·무보정 성격·레벨업 기본 기술. 시드 고정이라 매번 같다.
  gymTeam(gym) {
    const iv = Math.min(31, 10 + gym.id * 3);
    return Promise.all(gym.team.map((speciesID, i) => {
      const profile = generate(BigInt(gym.id * 100 + i));
      profile.ivs = { hp: iv, attack: iv, defense: iv, specialAttack: iv, specialDefense: iv, speed: iv };
      const ace = i === gym.team.length - 1;
      profile.level = ace ? Math.min(100, gym.level + 2) : gym.level;
      return this._card({ speciesID, megaID: ace ? gym.megaAce : null, profile, nature: "hardy" });
    }));
  }
  get gymBadges() {
    return this.state.gymBadges;
  }
  get nextGym() {
    return nextGym(this.state.gymBadges);
  }
  // 다음 순서 체육관을 이겼을 때만 배지가 오른다(재도전·건너뛰기 무효). 새 배지면 보상 아이템 {kind: n} 을 돌려준다
  recordGymWin(gymID) {
    if (gymID !== this.state.gymBadges + 1 || gymID > GYMS.length) return false;
    this.state.gymBadges = gymID;
    const reward = GYMS[gymID - 1].reward;
    this._grantAll(reward);
    return reward;
  }
  _grantAll(reward) {
    for (const [kind, n] of Object.entries(reward)) this.state.inventory[kind] = this.itemCount(kind) + n;
    this._commit();
  }
  _today() {
    const d = new Date(this._now());
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }
  // 야생 보상 — 오늘 남은 횟수. 이기면 재화를 주고 준 만큼 돌려준다(오늘 다 받았으면 0)
  get wildRewardsLeft() {
    return this.state.wildDay === this._today() ? Math.max(0, WILD_DAILY - this.state.wildRewards) : WILD_DAILY;
  }
  get wildReward() {
    return scaled(WILD_REWARD, this.shopDifficulty);
  }
  recordWildWin() {
    if (!this.wildRewardsLeft) return 0;
    const today = this._today();
    if (this.state.wildDay !== today) {
      this.state.wildDay = today;
      this.state.wildRewards = 0;
    }
    this.state.wildRewards += 1;
    this.state.earnedTokens = clampToken(this.state.earnedTokens + this.wildReward);
    this._commit();
    return this.wildReward;
  }
  // 챔피언 리그 — 배지 8개 뒤에 열린다
  get championOpen() {
    return this.state.gymBadges >= GYMS.length;
  }
  get championLevel() {
    return Math.min(100, CHAMPION.level + CHAMPION.step * this.state.championWins);
  }
  get championRewardReady() {
    return this.state.championDay !== this._today();
  }
  championTeam() {
    return this.gymTeam({ ...CHAMPION, level: this.championLevel });
  }
  // 이기면 다음 레벨이 오르고, 하루 첫 승이면 보상 {kind: n}(아니면 null)
  recordChampionWin() {
    if (!this.championOpen) return null;
    this.state.championWins += 1;
    if (!this.championRewardReady) {
      this._commit();
      return null;
    }
    this.state.championDay = this._today();
    this._grantAll(CHAMPION.reward);
    return CHAMPION.reward;
  }
  recordBattle(won) {
    if (won === null || won === void 0) return;
    if (won) this.state.battleWins += 1;
    else this.state.battleLosses += 1;
    this._commit();
  }
  // ---- 기술머신 · 리셋권 ----
  _fighter(id) {
    return this._ownedFighters.find((f) => f.id === id) ?? null;
  }
  // 배울 수 있는 기술 — 이 종의 습득 목록 전체(레벨업·기술머신·가르침·알 기술) 중 모르는 것
  async learnableMoves(fighterID) {
    const f = this._fighter(fighterID);
    if (!f) return [];
    const details = await this.provider.pokemonDetails(f.speciesID);
    const known = new Set(f.profile.moves.map((m) => m.name));
    return (details.moves || []).map((m) => m.name).filter((n) => !known.has(n));
  }
  // 기술 4칸이 차 있으면 slot(잊을 칸)이 필요하다. 조건이 안 맞으면 소모하지 않는다.
  async teachMove(fighterID, move, slot = null) {
    if (!(await this.learnableMoves(fighterID)).includes(move)) return false;
    const n = this._fighter(fighterID).profile.moves.length;
    if (n >= 4 && !(Number.isInteger(slot) && slot >= 0 && slot < n)) return false;
    return this._applyMoveItem("technicalMachine", fighterID, (p) => {
      const learned = { name: move, learnedAtLevel: p.level };
      if (Number.isInteger(slot) && slot < p.moves.length) p.moves[slot] = learned;
      else p.moves.push(learned);
      p.movesCustomized = true;
    });
  }
  async resetMoves(fighterID) {
    const f = this._fighter(fighterID);
    if (!f || f.profile.movesCustomized !== true) return false;
    const details = await this.provider.pokemonDetails(f.speciesID);
    return this._applyMoveItem("moveReset", fighterID, (p) => {
      delete p.movesCustomized;
      p.moves = levelUpMoves(details, p.level).slice(-4);
    });
  }
  // 졸업 후 곁에 남은 개체는 active 와 dex 가 같은 instanceID 를 공유 — 양쪽을 함께 고친다
  _applyMoveItem(kind, fighterID, body) {
    var _a;
    if (this.itemCount(kind) <= 0) return false;
    let applied = false;
    const a = this.state.active;
    if (((_a = a == null ? void 0 : a.profile) == null ? void 0 : _a.instanceID) === fighterID) {
      body(a.profile);
      applied = true;
    }
    const e = this.state.dex.find((x) => {
      var _a2;
      return ((_a2 = x.profile) == null ? void 0 : _a2.instanceID) === fighterID && x.releasedAt === void 0;
    });
    if (e) {
      body(e.profile);
      applied = true;
    }
    if (!applied) return false;
    this.state.inventory[kind] = this.itemCount(kind) - 1;
    this._commit();
    return true;
  }
}
const createCompanion = (opts) => new Companion(opts);
const CACHE_VERSION = 1;
const MAX_TOKEN = 1e15;
const CHUNK = 1024 * 1024;
const FORK_REPLAY_GAP_MS = 1e3;
function defaultRoots({ env = process.env, homedir = os__namespace.homedir(), platform = process.platform } = {}) {
  const p = platform === "win32" ? path__namespace.win32 : path__namespace.posix;
  const claude = [];
  for (const part of String(env.CLAUDE_CONFIG_DIR || "").split(",")) {
    const t = part.trim();
    if (!t) continue;
    const expanded = t === "~" || /^~[\\/]/.test(t) ? p.join(homedir, t.slice(1)) : t;
    claude.push(p.join(expanded, "projects"));
  }
  claude.push(p.join(homedir, ".config", "claude", "projects"), p.join(homedir, ".claude", "projects"));
  const codex = [p.join(homedir, ".codex", "sessions"), p.join(homedir, ".codex", "archived_sessions")];
  return { claude: [...new Set(claude)], codex };
}
async function normalizeRoots(roots) {
  const ci = process.platform === "win32" || process.platform === "darwin";
  const key = (s) => ci ? s.toLowerCase() : s;
  const real = [];
  for (const r of roots || []) {
    try {
      real.push(await fsp__namespace.realpath(r));
    } catch {
    }
  }
  const uniq = [...new Map(real.map((r) => [key(r), r])).values()];
  return uniq.filter((r) => !uniq.some((o) => o !== r && key(r).startsWith(key(o) + path__namespace.sep)));
}
async function listJsonl(root) {
  const out = [];
  const walk = async (dir) => {
    let ents;
    try {
      ents = await fsp__namespace.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      if (e.name.startsWith(".")) continue;
      const full = path__namespace.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(full);
    }
  };
  await walk(root);
  return out;
}
const intOrNil = (v) => typeof v === "number" && Number.isFinite(v) ? v > 0 ? Math.min(Math.floor(v), MAX_TOKEN) : 0 : null;
const intVal = (v) => intOrNil(v) ?? 0;
const tsMs = (s) => {
  const t = typeof s === "string" ? Date.parse(s) : NaN;
  return Number.isNaN(t) ? null : t;
};
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const NEEDLE = {
  usage: Buffer.from('"usage"'),
  assistant: Buffer.from('"assistant"'),
  meta: Buffer.from("session_meta"),
  token: Buffer.from("token_count")
};
const tryJson = (buf) => {
  try {
    const o = JSON.parse(buf.toString("utf8"));
    return isObj(o) ? o : null;
  } catch {
    return null;
  }
};
function claudeLine(buf, st) {
  if (buf.indexOf(NEEDLE.usage) < 0 || buf.indexOf(NEEDLE.assistant) < 0) return;
  const o = tryJson(buf);
  if (!o || o.type !== "assistant" || !isObj(o.message) || !isObj(o.message.usage) || tsMs(o.timestamp) === null) return;
  const u = o.message.usage;
  const id = (typeof o.message.id === "string" ? o.message.id : "") + "|" + (typeof o.requestId === "string" ? o.requestId : "");
  const e = [intVal(u.input_tokens), intVal(u.output_tokens), intVal(u.cache_creation_input_tokens), intVal(u.cache_read_input_tokens)];
  const prev = st.ents[id];
  if (!prev || sum(e) > sum(prev)) st.ents[id] = e;
}
const sum = (a) => a.reduce((x, y) => x + y, 0);
const GROWTH_WEIGHT = [1, 5, 1.25, 0.25];
const weighted = (e) => e.reduce((x, y, i) => x + y * GROWTH_WEIGHT[i], 0);
const vec = (r) => [
  intVal(r.input_tokens),
  intVal(r.cached_input_tokens),
  intVal(r.cache_write_input_tokens),
  intVal(r.output_tokens),
  intVal(r.reasoning_output_tokens),
  intVal(r.total_tokens)
];
const billable = (v) => Math.max(0, v[0] - v[1]) + v[1] + v[3];
const isLower = (a, b) => a.some((x, i) => x < b[i]);
function newCodexState(file) {
  return {
    file,
    sid: null,
    parent: null,
    sub: false,
    cur: null,
    prevFp: null,
    turn: 0,
    evN: 0,
    lastMs: 0,
    replayOpen: true,
    owner: void 0,
    epoch: 0,
    prevCum: null
  };
}
function codexLine(buf, st, ents) {
  if (buf.indexOf(NEEDLE.meta) >= 0) {
    const o2 = tryJson(buf);
    if (o2 && o2.type === "session_meta" && isObj(o2.payload)) {
      const p = o2.payload, s = (v) => typeof v === "string" && v ? v : null;
      const id2 = s(p.id) ?? s(p.session_id);
      if (st.sid === null) {
        st.sid = id2;
        st.parent = s(p.forked_from_id) ?? s(p.parent_thread_id);
        st.sub = p.thread_source === "subagent" || isObj(p.source) && p.source.subagent != null;
      }
      if (id2 && id2 !== st.cur) {
        st.cur = id2;
        st.prevFp = null;
      }
    }
  }
  if (buf.indexOf(NEEDLE.token) < 0) return;
  const o = tryJson(buf);
  if (!o || !isObj(o.payload) || o.payload.type !== "token_count" || !isObj(o.payload.info)) return;
  const info = o.payload.info, ms2 = tsMs(o.timestamp);
  if (!isObj(info.last_token_usage) || ms2 === null) return;
  const last = vec(info.last_token_usage);
  const cum = isObj(info.total_token_usage) ? vec(info.total_token_usage) : null;
  const turn = st.turn++;
  const comps = Math.max(0, last[0] - last[1]) + last[1] + last[3];
  const trust = !cum || billable(cum) === 0 && cum[5] > 0 || cum[5] === last[5];
  let ent = comps === 0 && last[5] > 0 && trust ? [last[5], 0, 0, 0] : [Math.max(0, last[0] - last[1]), last[3], 0, last[1]];
  let id = `codex|${path__namespace.basename(st.file)}|${turn}`;
  const fp = cum ? `${cum.join(",")}|${last.join(",")}` : null;
  if (fp && st.cur) {
    if (st.prevFp === fp) return;
    st.prevFp = fp;
  } else st.prevFp = null;
  const k = st.evN++, gap = ms2 - st.lastMs;
  st.lastMs = ms2;
  if (st.parent && !st.sub && st.replayOpen) {
    if (k === 0 || gap < FORK_REPLAY_GAP_MS) return;
    st.replayOpen = false;
  }
  const owner = st.parent === null ? st.cur ?? st.sid : st.sid;
  if (owner !== st.owner) {
    st.epoch = 0;
    st.prevCum = null;
    st.owner = owner;
  }
  const prior = st.prevCum;
  if (cum) {
    if (prior && isLower(cum, prior)) st.epoch++;
    st.prevCum = cum;
  } else st.prevCum = null;
  if (owner && cum) {
    if (sum(ent) === 0 && billable(last) === 0 && last[5] > 0 && prior && cum[5] > prior[5]) ent = [last[5], 0, 0, 0];
    id = `codex|${owner}|${st.epoch}|${fp}`;
  }
  const prev = ents[id];
  if (!prev || ms2 < prev[0]) ents[id] = [ms2, ...ent];
}
function createUsageScanner({ roots, cachePath } = {}) {
  const rootsIn = roots || defaultRoots();
  let files = null;
  let chain = Promise.resolve();
  let dirty = false;
  async function load() {
    if (files) return;
    files = {};
    if (!cachePath) return;
    try {
      const j = JSON.parse(await fsp__namespace.readFile(cachePath, "utf8"));
      if (j && j.v === CACHE_VERSION && isObj(j.files)) files = j.files;
    } catch {
    }
  }
  async function save() {
    if (!cachePath) return;
    const tmp = `${cachePath}.${process.pid}.tmp`;
    try {
      await fsp__namespace.mkdir(path__namespace.dirname(cachePath), { recursive: true });
      await fsp__namespace.writeFile(tmp, JSON.stringify({ v: CACHE_VERSION, files }));
      await fsp__namespace.rename(tmp, cachePath);
    } catch {
      await fsp__namespace.rm(tmp, { force: true }).catch(() => {
      });
    }
  }
  async function readLines(file, start2, cb) {
    let rem = Buffer.alloc(0), base = start2;
    const emit = (line) => {
      if (line.length) cb(line.at(-1) === 13 ? line.subarray(0, -1) : line);
    };
    for await (const chunk of fs__namespace.createReadStream(file, { start: start2, highWaterMark: CHUNK })) {
      let buf = rem.length ? Buffer.concat([rem, chunk]) : chunk, from = 0, nl;
      while ((nl = buf.indexOf(10, from)) >= 0) {
        emit(buf.subarray(from, nl));
        base += nl + 1 - from;
        from = nl + 1;
      }
      rem = buf.subarray(from);
    }
    if (rem.length && tryJson(rem)) {
      emit(rem);
      base += rem.length;
    }
    return base;
  }
  async function scanFile(file, kind, st0) {
    let stat;
    try {
      stat = await fsp__namespace.stat(file, { bigint: true });
    } catch {
      return null;
    }
    const size = Number(stat.size), ino = String(stat.ino);
    let st = st0;
    if (st && st.kind === kind && st.size === size && st.ino === ino) return st;
    if (!st || st.kind !== kind || size < st.off || st.ino !== ino) {
      st = { kind, off: 0, size: 0, ino, ents: {}, ...kind === "codex" ? { cs: newCodexState(file) } : {} };
    }
    dirty = true;
    try {
      st.off = await readLines(file, st.off, kind === "claude" ? (b) => claudeLine(b, st) : (b) => codexLine(b, st.cs, st.ents));
    } catch {
      return st0 || null;
    }
    st.size = size;
    return st;
  }
  async function doScan() {
    await load();
    const seen = /* @__PURE__ */ new Set(), next = {};
    dirty = false;
    for (const [kind, rs] of [["claude", rootsIn.claude], ["codex", rootsIn.codex]]) {
      for (const root of await normalizeRoots(rs)) {
        for (const f of await listJsonl(root)) {
          const key = kind + "\0" + f;
          if (seen.has(key)) continue;
          seen.add(key);
          const st = await scanFile(f, kind, files[f] && files[f].kind === kind ? files[f] : null);
          if (st) next[f] = st;
        }
      }
    }
    if (Object.keys(next).length !== Object.keys(files).length) dirty = true;
    files = next;
    if (dirty) await save();
    const cl = /* @__PURE__ */ new Map(), cx = /* @__PURE__ */ new Map();
    for (const st of Object.values(files)) {
      if (st.kind === "claude") {
        for (const [id, e] of Object.entries(st.ents)) {
          const p = cl.get(id);
          if (!p || sum(e) > sum(p)) cl.set(id, e);
        }
      } else {
        for (const [id, e] of Object.entries(st.ents)) {
          const p = cx.get(id);
          if (!p || e[0] < p[0]) cx.set(id, e);
        }
      }
    }
    let claude = 0, codex = 0, growth = 0;
    for (const e of cl.values()) {
      claude += sum(e);
      growth += weighted(e);
    }
    for (const e of cx.values()) {
      codex += e[1] + e[2] + e[3] + e[4];
      growth += weighted(e.slice(1, 5));
    }
    return { totalTokens: claude + codex, growthTokens: Math.round(growth), byProvider: { claude, codex }, files: Object.keys(files).length };
  }
  return { scan: () => chain = chain.then(doScan, doScan) };
}
const PROTOCOL_VERSION = 3;
const MAX_TEAM = 3;
const MAX_TURNS = 100;
const PICK_TIMEOUT_MS = 9e4;
const CHAT_MAX = 120;
const CHAT_KEEP = 50;
const CHAT_GAP_MS = 700;
const INVITE_MS = 6e4;
function pairing(myNonce, theirNonce, hashSeed2) {
  const mine = BigInt(myNonce), theirs = BigInt(theirNonce);
  if (mine === theirs) return null;
  const [lo, hi] = mine < theirs ? [mine, theirs] : [theirs, mine];
  return { seed: hashSeed2(`${lo}|${hi}`), mySide: mine === lo ? "a" : "b" };
}
const randomNonce = () => crypto__namespace.randomBytes(8).readBigUInt64BE().toString();
const other = (side) => side === "a" ? "b" : "a";
const validPick = (m) => m && Number.isInteger(m.turn) && m.turn >= 0 && m.turn < MAX_TURNS * 2 && Number.isInteger(m.move) && m.move >= 0 && m.move < 4;
const validNonce = (n) => typeof n === "string" && /^\d{1,20}$/.test(n) && BigInt(n) < 2n ** 64n;
const validTeam = (t, deps) => Array.isArray(t) && t.length >= 1 && t.length <= MAX_TEAM && t.every(deps.isValidCard);
function buildFrames(deps, r, events) {
  const hud = (side) => {
    const c = deps.replayCard(r.state, side);
    const alive = deps.replayRemaining(r.state, side);
    return {
      speciesID: c.speciesID,
      spriteID: deps.replaySpriteID(r.state, side),
      shiny: c.shiny,
      level: c.level,
      types: c.types ?? [],
      hp: deps.replayHP(r.state, side),
      maxHp: c.hp,
      status: deps.replayStatus(r.state, side) ?? null,
      left: alive.filter(Boolean).length,
      size: alive.length
    };
  };
  for (const e of events.slice(r.frames.length)) {
    deps.applyEvent(r.state, e);
    r.frames.push({ event: e, a: hud("a"), b: hud("b") });
  }
  return r.frames;
}
function createRelay(sock, deps, notify) {
  let match = null;
  let lives = [];
  const view = () => match && {
    id: match.id,
    side: match.side,
    watch: match.watch,
    names: match.names,
    foeName: match.names[other(match.side)],
    events: match.session.events,
    winner: match.surrendered ? other(match.surrendered) : match.session.winner ?? null,
    // 항복하면 상대가 이긴다
    over: match.session.isOver || !!match.dropped || !!match.surrendered,
    dropped: match.dropped || null,
    // 'left' | 'timeout' | 'disconnected' — 끊긴 경기는 전적에 넣지 않는다
    surrendered: match.surrendered || null,
    // 항복한 쪽 — 전적에 넣는다(항복한 쪽 패배)
    turn: match.session.turns,
    first: match.session.first,
    // 선공한 쪽
    toMove: match.session.isOver || match.surrendered ? null : match.session.toMove,
    // 지금 차례인 쪽
    waiting: !match.watch && match.session.toMove !== match.side,
    // 상대 차례
    moves: match.watch ? [] : match.session.moves(match.side).map((m) => ({ ...m })),
    // 화면이 위력·효과 설명을 만든다(검증된 카드 데이터)
    frames: buildFrames(deps, match.replay, match.session.events),
    chat: match.chat.slice(-CHAT_KEEP),
    // [{name, text, mine}]
    species: { a: match.replay.state.teams[0].map((c) => c.speciesID), b: match.replay.state.teams[1].map((c) => c.speciesID) }
    // 화면이 이름을 미리 받게
  };
  const push = () => notify("potomon:battle", view());
  function armTimer() {
    clearTimeout(match == null ? void 0 : match.timer);
    if (match && !match.watch) match.timer = setTimeout(() => end("timeout"), PICK_TIMEOUT_MS);
  }
  function end(reason, by = null) {
    if (!match) return;
    clearTimeout(match.timer);
    if (reason === "surrender" && by) match.surrendered = by;
    else if (!match.session.isOver) match.dropped = reason;
    push();
    match = null;
  }
  function advance() {
    const s = match.session;
    let t;
    while (!s.isOver && match.picks[s.toMove].has(t = s.turns)) {
      const side = s.toMove;
      s.act(match.picks[side].get(t));
      match.picks[side].delete(t);
    }
    if (match.session.isOver) {
      if (!match.watch) sock.emit("ptm:end", { id: match.id });
      clearTimeout(match.timer);
      push();
      match = null;
      return;
    }
    armTimer();
    push();
  }
  function begin({ id, side, watch = false, teamA, teamB, seed: seed2, names }) {
    match = {
      id,
      side,
      watch,
      names,
      chat: [],
      session: new deps.TurnSession(teamA, teamB, seed2),
      picks: { a: /* @__PURE__ */ new Map(), b: /* @__PURE__ */ new Map() },
      replay: { state: deps.createReplayState(teamA, teamB), frames: [] }
    };
  }
  function beginPlay({ id, myTeam, myNonce, foeTeam, foeNonce, foeName }) {
    if (!validTeam(foeTeam, deps) || !validNonce(foeNonce)) return notify("potomon:battle-error", "상대 데이터가 올바르지 않습니다");
    const p = pairing(myNonce, foeNonce, deps.hashSeed);
    if (!p) return notify("potomon:battle-error", "같은 nonce — 다시 시도하세요");
    const [teamA, teamB] = p.mySide === "a" ? [myTeam, foeTeam] : [foeTeam, myTeam];
    begin({ id, side: p.mySide, teamA, teamB, seed: p.seed, names: { [p.mySide]: "나", [other(p.mySide)]: foeName } });
    armTimer();
    push();
  }
  let pendingInvite = null;
  let outgoing = null;
  const setOutgoing = (o) => {
    clearTimeout(outgoing == null ? void 0 : outgoing.timer);
    outgoing = o;
    notify("potomon:outgoing", o && { foeName: o.foeName, until: o.until });
  };
  sock.on("ptm:invite", (m) => {
    if (match && !match.watch || pendingInvite || outgoing || !(m == null ? void 0 : m.id)) return sock.emit("ptm:answer", { id: m == null ? void 0 : m.id, accept: false, busy: true });
    if (m.v !== PROTOCOL_VERSION) {
      sock.emit("ptm:answer", { id: m.id, accept: false, version: true });
      return notify("potomon:battle-error", `${m.fromName ?? "상대"} 님 앱 버전이 달라 도전을 받을 수 없습니다 (둘 다 최신으로 업데이트)`);
    }
    pendingInvite = m;
    setTimeout(() => {
      if (pendingInvite !== m) return;
      pendingInvite = null;
      sock.emit("ptm:answer", { id: m.id, accept: false });
      notify("potomon:invite", null);
      notify("potomon:battle-error", "도전 유효시간(60초)이 지났습니다");
    }, INVITE_MS);
    notify("potomon:invite", { id: m.id, fromName: m.fromName, size: Array.isArray(m.team) ? m.team.length : 1, until: Date.now() + INVITE_MS });
  });
  sock.on("ptm:declined", (m) => {
    if ((outgoing == null ? void 0 : outgoing.id) === (m == null ? void 0 : m.id)) {
      setOutgoing(null);
      notify("potomon:battle-error", m.version ? "상대 앱 버전이 달라 대전할 수 없습니다 (둘 다 최신으로 업데이트)" : m.busy ? "상대가 다른 대전·도전 중이라 받을 수 없습니다" : "상대가 거절했습니다");
    }
  });
  sock.on("ptm:start", (m) => {
    if ((outgoing == null ? void 0 : outgoing.id) !== (m == null ? void 0 : m.id)) return;
    const o = outgoing;
    setOutgoing(null);
    if (m.v !== PROTOCOL_VERSION) {
      sock.emit("ptm:end", { id: o.id });
      return notify("potomon:battle-error", "상대 앱이 예전 버전이라 대전할 수 없습니다 (업데이트 필요)");
    }
    if (match == null ? void 0 : match.watch) unwatch();
    beginPlay({ id: o.id, myTeam: o.team, myNonce: o.nonce, foeTeam: m.team, foeNonce: m.nonce, foeName: o.foeName });
  });
  sock.on("ptm:pick", (m) => {
    if (!match || match.watch || (m == null ? void 0 : m.id) !== match.id || !validPick(m) || m.turn < match.session.turns) return;
    match.picks[other(match.side)].set(m.turn, m.move);
    advance();
  });
  sock.on("ptm:chat", (m) => {
    if (!match || (m == null ? void 0 : m.id) !== match.id || typeof m.text !== "string" || !m.text.trim()) return;
    match.chat.push({ name: String(m.name ?? "").slice(0, 30) || match.names[other(match.side)] || "상대", text: m.text.slice(0, CHAT_MAX), mine: false });
    if (match.chat.length > CHAT_KEEP) match.chat.splice(0, match.chat.length - CHAT_KEEP);
    push();
  });
  sock.on("ptm:end", (m) => {
    if (pendingInvite && pendingInvite.id === (m == null ? void 0 : m.id)) {
      pendingInvite = null;
      notify("potomon:invite", null);
      notify("potomon:battle-error", "상대가 도전을 취소했습니다");
      return;
    }
    if (match && !match.watch && match.id === (m == null ? void 0 : m.id)) end(m.reason || "left", m.reason === "surrender" ? other(match.side) : null);
  });
  sock.on("disconnect", () => {
    end("disconnected");
    if (pendingInvite) {
      pendingInvite = null;
      notify("potomon:invite", null);
    }
    if (outgoing) setOutgoing(null);
    lives = [];
    notify("potomon:live", lives);
  });
  sock.on("ptm:live", (m) => {
    lives = Array.isArray(m == null ? void 0 : m.matches) ? m.matches : [];
    notify("potomon:live", lives);
  });
  sock.on("ptm:wpick", (m) => {
    if (!(match == null ? void 0 : match.watch) || (m == null ? void 0 : m.id) !== match.id || !validPick(m) || !match.sideOf[m.by]) return;
    match.picks[match.sideOf[m.by]].set(m.turn, m.move);
    advance();
  });
  sock.on("ptm:wend", (m) => {
    var _a;
    if ((match == null ? void 0 : match.watch) && match.id === (m == null ? void 0 : m.id)) end(m.reason || "left", m.reason === "surrender" ? ((_a = match.sideOf) == null ? void 0 : _a[m.by]) ?? null : null);
  });
  sock.on("connect", () => ask("ptm:lives", {}).then((r) => {
    if (Array.isArray(r == null ? void 0 : r.matches)) {
      lives = r.matches;
      notify("potomon:live", lives);
    }
  }));
  const ask = (ev, data) => new Promise((resolve) => {
    if (!sock.connected) return resolve({ error: "서버에 연결되어 있지 않습니다" });
    sock.timeout(8e3).emit(ev, data, (err, r) => resolve(err ? { error: "서버가 답하지 않습니다" } : r ?? { ok: true }));
  });
  function unwatch() {
    if (!(match == null ? void 0 : match.watch)) return;
    sock.emit("ptm:unwatch", { id: match.id });
    clearTimeout(match.timer);
    match = null;
  }
  return {
    // 접속자 목록(presence)의 socket id 에게 도전. team = 내 카드 1~3장(앞이 선봉)
    async challenge(to, foeName, team) {
      if (match && !match.watch || outgoing) return { error: "이미 대전 중입니다" };
      if (!validTeam(team, deps)) return { error: "출전할 포켓몬이 없습니다" };
      const nonce = randomNonce();
      const r = await ask("ptm:challenge", { to, team, nonce, v: PROTOCOL_VERSION });
      if (r.id) {
        const o = { id: r.id, team, nonce, foeName, until: Date.now() + INVITE_MS };
        o.timer = setTimeout(() => {
          if (outgoing !== o) return;
          sock.emit("ptm:end", { id: o.id });
          setOutgoing(null);
          notify("potomon:battle-error", `${foeName} 님이 60초 안에 답하지 않았습니다`);
        }, INVITE_MS);
        setOutgoing(o);
      }
      return r;
    },
    async respond(accept, team) {
      const inv = pendingInvite;
      pendingInvite = null;
      if (!inv) return { error: "받은 도전이 없습니다" };
      if (!accept || !validTeam(team, deps) || !validTeam(inv.team, deps)) return ask("ptm:answer", { id: inv.id, accept: false });
      const nonce = randomNonce();
      const r = await ask("ptm:answer", { id: inv.id, accept: true, team, nonce, v: PROTOCOL_VERSION });
      if (!r.error) {
        if (match == null ? void 0 : match.watch) unwatch();
        beginPlay({ id: inv.id, myTeam: team, myNonce: nonce, foeTeam: inv.team, foeNonce: inv.nonce, foeName: inv.fromName });
      }
      return r;
    },
    choose(move) {
      if (!match || match.watch || match.session.isOver || !Number.isInteger(move) || move < 0 || move > 3) return;
      const t = match.session.turns;
      if (match.session.toMove !== match.side || match.picks[match.side].has(t)) return;
      match.picks[match.side].set(t, move);
      sock.emit("ptm:pick", { id: match.id, turn: t, move });
      advance();
    },
    chat(text, myName = "나") {
      if (!match || match.session.isOver || typeof text !== "string") return;
      const line = text.trim().slice(0, CHAT_MAX);
      if (!line) return;
      if (Date.now() - (match.lastChatAt ?? 0) < CHAT_GAP_MS) return;
      match.lastChatAt = Date.now();
      sock.emit("ptm:chat", { id: match.id, text: line });
      match.chat.push({ name: String(myName).slice(0, 30) || "나", text: line, mine: true });
      if (match.chat.length > CHAT_KEEP) match.chat.splice(0, match.chat.length - CHAT_KEEP);
      push();
    },
    // 항복: 서버·상대·관전자에게 알리고(ptm:end surrender) 내 패배로 끝낸다
    surrender() {
      if (!match || match.watch || match.session.isOver) return;
      sock.emit("ptm:end", { id: match.id, surrender: true });
      end("surrender", match.side);
    },
    leave() {
      if (match == null ? void 0 : match.watch) {
        const id = match.id;
        unwatch();
        return notify("potomon:battle", { id, watch: true, closed: true });
      }
      if (outgoing) {
        sock.emit("ptm:end", { id: outgoing.id });
        setOutgoing(null);
      }
      if (match) {
        sock.emit("ptm:end", { id: match.id });
        end("left");
      }
    },
    // 진행 중인 경기 관전 — 서버가 준 양쪽 팀·nonce·선택 기록으로 처음부터 재생한다
    async watch(id) {
      if (match && !match.watch) return { error: "대전 중에는 관전할 수 없습니다" };
      unwatch();
      const r = await ask("ptm:watch", { id });
      if (r.error) return r;
      if (r.v !== PROTOCOL_VERSION) return { error: "다른 버전 앱끼리 하는 경기라 관전할 수 없습니다" };
      if (!validTeam(r.cTeam, deps) || !validTeam(r.tTeam, deps) || !validNonce(r.cNonce) || !validNonce(r.tNonce)) return { error: "경기 데이터가 올바르지 않습니다" };
      const p = pairing(r.cNonce, r.tNonce, deps.hashSeed);
      if (!p) return { error: "경기 데이터가 올바르지 않습니다" };
      const cSide = p.mySide;
      const [teamA, teamB] = cSide === "a" ? [r.cTeam, r.tTeam] : [r.tTeam, r.cTeam];
      begin({
        id,
        side: "a",
        watch: true,
        teamA,
        teamB,
        seed: p.seed,
        names: { [cSide]: String(r.cName ?? ""), [other(cSide)]: String(r.tName ?? "") }
      });
      match.sideOf = { c: cSide, t: other(cSide) };
      for (const pk of Array.isArray(r.picks) ? r.picks : []) if (validPick(pk) && match.sideOf[pk.by]) match.picks[match.sideOf[pk.by]].set(pk.turn, pk.move);
      advance();
      return { ok: true };
    },
    get lives() {
      return lives;
    },
    state: view
  };
}
function createAssets(api) {
  async function speciesName(speciesID) {
    try {
      const sp = await api.species(speciesID);
      const names = collectNames(sp.names);
      return resolveName(names, "ko") ?? resolveName(names, "en");
    } catch {
      return null;
    }
  }
  async function sprite(speciesID, shiny = false, back = false) {
    const url2 = spriteURL(speciesID, { shiny: !!shiny, back: !!back, isMega: isMega(speciesID) });
    if (!url2) return null;
    const res = await fetch(url2, { signal: AbortSignal.timeout(1e4) });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") || "image/png";
    return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
  }
  return { speciesName, sprite };
}
const SCAN_INTERVAL_MS = 6e4;
const CANDY_SHOW_MS = 45e3;
const PLAN_LATE_MS = 10 * 6e4;
const DAY_MS = 24 * 60 * 6e4;
const LANG = "ko";
const EGG_LABEL = { null: "보통 알", uncommon: "희귀 알", rare: "레어 알" };
const EGG_DESC = {
  null: "지금 포켓몬은 보관하고 새 알을 품어요.",
  uncommon: "지금 포켓몬은 보관하고 희귀 이상이 확정으로 나오는 알을 받아요.",
  rare: "지금 포켓몬은 보관하고 레어 이상이 확정으로 나오는 알을 받아요."
};
const ITEM_INFO = {
  rareCandy: { label: "이상한 사탕", sprite: "rare-candy", emoji: "🍬", desc: "메인 포켓몬의 경험치를 5천만 올려 줘요. 여러 개를 한 번에 쓸 수 있어요." },
  mint: { label: "민트", sprite: null, emoji: "🌿", desc: "메인 포켓몬의 성격을 무작위로 바꿔 줘요." },
  shinyCharm: { label: "이로치 부적", sprite: "shiny-charm", emoji: "✨", desc: "갖고만 있어도 이로치가 태어날 확률이 올라가요(1/64 → 1/48). 한 번만 살 수 있어요." },
  technicalMachine: { label: "기술머신", sprite: "tm-normal", emoji: "💿", desc: "포켓몬이 배울 수 있는 기술 하나를 골라 가르쳐요." },
  moveReset: { label: "기술 리셋권", sprite: "heart-scale", emoji: "🔄", desc: "기술머신으로 넣은 기술을 지우고 기본 기술로 되돌려요." }
};
const NOT_SOLD = /* @__PURE__ */ new Set(["rareCandy"]);
const RARITY_KO = { common: "보통", uncommon: "희귀", rare: "레어", legendary: "전설" };
const NATURE_KO = {
  hardy: "노력",
  lonely: "외로움",
  brave: "용감",
  adamant: "고집",
  naughty: "개구쟁이",
  bold: "대담",
  docile: "온순",
  relaxed: "무사태평",
  impish: "장난꾸러기",
  lax: "촐랑",
  timid: "겁쟁이",
  hasty: "성급",
  serious: "성실",
  jolly: "명랑",
  naive: "천진난만",
  modest: "조심",
  mild: "의젓",
  quiet: "냉정",
  bashful: "수줍음",
  rash: "덜렁",
  calm: "차분",
  gentle: "얌전",
  sassy: "건방",
  careful: "신중",
  quirky: "변덕"
};
const TYPE_KO = {
  normal: "노말",
  fire: "불꽃",
  water: "물",
  electric: "전기",
  grass: "풀",
  ice: "얼음",
  fighting: "격투",
  poison: "독",
  ground: "땅",
  flying: "비행",
  psychic: "에스퍼",
  bug: "벌레",
  rock: "바위",
  ghost: "고스트",
  dragon: "드래곤",
  dark: "악",
  steel: "강철",
  fairy: "페어리"
};
const rewardText = (r) => `${Object.entries(r).map(([k, n]) => {
  var _a;
  return `${((_a = ITEM_INFO[k]) == null ? void 0 : _a.label) ?? k} ${n}개`;
}).join(", ")} 받음`;
const fmtTokens = (n) => n >= 1e6 ? `${Math.round(n / 1e5) / 10}M` : String(n);
function cleanPeek(r) {
  if (!r || r.error || !Array.isArray(r.party)) return { error: typeof (r == null ? void 0 : r.error) === "string" ? r.error.slice(0, 200) : "정보를 받지 못했습니다" };
  const n = (v, max = 1e9) => Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0;
  return {
    egg: r.egg === true,
    badges: n(r.badges, GYMS.length),
    championWins: n(r.championWins),
    wins: n(r.wins),
    losses: n(r.losses),
    dex: n(r.dex),
    party: r.party.slice(0, MAX_PARTNERS + 1).map((f) => ({
      name: String((f == null ? void 0 : f.name) ?? "?").slice(0, 30),
      spriteID: n(f == null ? void 0 : f.spriteID, 99999),
      shiny: (f == null ? void 0 : f.shiny) === true,
      level: n(f == null ? void 0 : f.level, 100),
      moves: (Array.isArray(f == null ? void 0 : f.moves) ? f.moves : []).slice(0, 4).map((m) => String(m).slice(0, 40))
    }))
  };
}
const BATTLE_HIDDEN_IPS = ["192.168.0.2"];
function readConfig(env = process.env) {
  return {
    url: env.DRIFT_POTOMON_URL || null,
    path: env.DRIFT_POTOMON_PATH || "/wannassong/socket.io",
    token: env.DRIFT_POTOMON_TOKEN || null
  };
}
function createPotomonService(opts) {
  var _a, _b;
  const { appVersion, send: send2 } = opts;
  const config = opts.config ?? readConfig();
  const dir = path__namespace.join(opts.dataDir, "potomon");
  fs__namespace.mkdirSync(path__namespace.join(dir, "sprites"), { recursive: true });
  const api = createPokeAPI({ fetch: globalThis.fetch, cacheDir: path__namespace.join(dir, "pokeapi"), isMega });
  const assets = createAssets(api);
  const companion = createCompanion({ provider: api, path: path__namespace.join(dir, "companion-state.json"), keepsGraduate: true, mega });
  const scanner = createUsageScanner({
    roots: defaultRoots({ env: process.env, homedir: os__namespace.homedir(), platform: process.platform }),
    cachePath: path__namespace.join(dir, "usage-cache.json")
  });
  const settingsPath2 = path__namespace.join(dir, "settings.json");
  const readJSON = (p, fallback) => {
    try {
      return JSON.parse(fs__namespace.readFileSync(p, "utf8"));
    } catch {
      return fallback;
    }
  };
  let silentManual = readJSON(settingsPath2, { silent: false }).silent === true;
  const pcHidden = () => Object.values(os__namespace.networkInterfaces()).flat().some((a) => a && a.family === "IPv4" && !a.internal && BATTLE_HIDDEN_IPS.includes(a.address));
  const silentOn = () => silentManual || pcHidden();
  const setSilentPersist = (on2) => {
    silentManual = on2;
    fs__namespace.writeFileSync(settingsPath2, JSON.stringify({ silent: on2 }));
    pushState();
  };
  const cursorPath = path__namespace.join(dir, "usage-cursor.json");
  const readCursor = () => {
    try {
      return JSON.parse(fs__namespace.readFileSync(cursorPath, "utf8")).lastGrowth ?? null;
    } catch {
      return null;
    }
  };
  const writeCursor = (lastGrowth) => {
    const tmp = `${cursorPath}.tmp`;
    fs__namespace.writeFileSync(tmp, JSON.stringify({ lastGrowth }));
    fs__namespace.renameSync(tmp, cursorPath);
  };
  let scanning = false;
  async function scanOnce() {
    if (scanning) return;
    scanning = true;
    try {
      const { growthTokens: total } = await scanner.scan();
      const last = readCursor();
      if (last != null && total > last) await companion.applyUsage(total - last);
      else await companion.tick();
      if (last !== total) writeCursor(total);
    } catch (e) {
      console.error("potomon scan:", e.message);
    } finally {
      scanning = false;
    }
  }
  const scanTimer = setInterval(scanOnce, SCAN_INTERVAL_MS);
  (_a = scanTimer.unref) == null ? void 0 : _a.call(scanTimer);
  void scanOnce();
  const osNotify = (body) => {
    if (!silentOn() && electron.Notification.isSupported()) new electron.Notification({ title: "PoTomon", body, silent: true }).show();
  };
  const nameOf = (id) => companion.speciesName(id);
  companion.on("hatched", (e) => {
    emit("potomon:toast", `${nameOf(e.speciesID)} 알이 부화했어요!${e.shiny ? " ✨" : ""}`);
    osNotify(`알이 부화했어요! ${nameOf(e.speciesID)}${e.shiny ? " ✨" : ""}`);
  });
  companion.on("evolved", (e) => {
    emit("potomon:toast", `${nameOf(e.from)} → ${nameOf(e.to)} 진화!`);
    osNotify(`${nameOf(e.from)} → ${nameOf(e.to)} 진화!`);
  });
  companion.on("graduated", (e) => {
    emit("potomon:toast", `${nameOf(e.speciesID)} 졸업 → 도감에 보존!`);
    osNotify(`${nameOf(e.speciesID)} 졸업 → 도감에 보존!`);
  });
  let sock = null;
  let relay = null;
  let connStatus = "offline";
  let connError = null;
  let presence = [];
  let lives = [];
  let auth = { id: "", status: "offline", admin: false, name: "" };
  const canSpray = () => auth.admin && auth.status === "approved";
  const deviceKeyP = loadDeviceKey();
  let deviceKey = null;
  let deviceID = "";
  const emit = (ev, data) => send2("potomon:event", { ev, data });
  const pushState = () => emit("potomon:state", snapshot());
  companion.on("change", pushState);
  function setConn(next, err = null) {
    connStatus = next;
    connError = err;
    pushState();
  }
  async function loadDeviceKey() {
    const keyPath = path__namespace.join(dir, "device-key.json");
    const encAvailable = await electron.safeStorage.isAsyncEncryptionAvailable();
    const saveKey = async (pub2, privPem2) => {
      const body = encAvailable ? { v: 2, pub: pub2, privEnc: (await electron.safeStorage.encryptStringAsync(privPem2)).toString("base64") } : { v: 1, pub: pub2, priv: privPem2 };
      const tmp = `${keyPath}.tmp`;
      fs__namespace.writeFileSync(tmp, JSON.stringify(body), { mode: 384 });
      fs__namespace.renameSync(tmp, keyPath);
    };
    if (fs__namespace.existsSync(keyPath)) {
      try {
        const j = JSON.parse(fs__namespace.readFileSync(keyPath, "utf8"));
        const pub2 = typeof j.pub === "string" ? j.pub : null;
        let privPem2 = null;
        if (typeof j.privEnc === "string") {
          if (encAvailable) {
            const r = await electron.safeStorage.decryptStringAsync(Buffer.from(j.privEnc, "base64"));
            const plain = r.result;
            privPem2 = plain;
            if (r.shouldReEncrypt && pub2) await saveKey(pub2, plain);
          }
        } else if (typeof j.priv === "string") {
          const plain = j.priv;
          privPem2 = plain;
          if (encAvailable && pub2) await saveKey(pub2, plain);
        }
        if (pub2 && privPem2) return { pub: pub2, priv: crypto__namespace.createPrivateKey(privPem2) };
      } catch (e) {
        console.warn("potomon: 기기 키를 읽지 못해 새로 만듭니다", e.message);
      }
      fs__namespace.renameSync(keyPath, `${keyPath}.bad-${Date.now()}`);
    }
    const { publicKey, privateKey } = crypto__namespace.generateKeyPairSync("ed25519");
    const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    await saveKey(pub, privPem);
    return { pub, priv: crypto__namespace.createPrivateKey(privPem) };
  }
  const anonymousName = (pub) => `트레이너-${crypto__namespace.createHash("sha256").update(Buffer.from(pub, "base64")).digest("hex").slice(0, 4)}`;
  const ask = (ev, data) => new Promise((resolve) => {
    if (!(sock == null ? void 0 : sock.connected)) return resolve({ error: "서버에 연결되어 있지 않습니다" });
    sock.timeout(8e3).emit(ev, data, (err, r) => resolve(err ? { error: "서버가 답하지 않습니다" } : r ?? { ok: true }));
  });
  async function authenticate(rawName) {
    const key = deviceKey ?? (deviceKey = await deviceKeyP);
    deviceID = crypto__namespace.createHash("sha256").update(Buffer.from(key.pub, "base64")).digest("hex").slice(0, 16);
    const name = rawName.trim().slice(0, 30) || anonymousName(key.pub);
    auth = { ...auth, status: "checking", admin: false };
    setConn("checking");
    const k = await ask("ptm:key", { pub: key.pub });
    if (k.error || typeof k.nonce !== "string") {
      auth = { ...auth, status: "error" };
      setConn("error", k.error ?? "인증 키를 받지 못했습니다");
      return false;
    }
    const sig = crypto__namespace.sign(null, Buffer.from(k.nonce, "base64"), key.priv).toString("base64");
    const r = await ask("ptm:prove", { sig });
    if (r.error) {
      auth = { ...auth, status: "error" };
      setConn("error", r.error);
      return false;
    }
    auth = { id: String(r.id), status: String(r.status), admin: r.admin === true, name: String(r.name ?? name) };
    sock == null ? void 0 : sock.emit("hello", { name, version: appVersion });
    return true;
  }
  function connect(name) {
    if (pcHidden()) return { error: "이 PC에서는 포켓몬 대전을 쓸 수 없어요" };
    if (!config.url || !config.token) return { error: "대전 서버 설정이 없습니다 (DRIFT_POTOMON_URL / DRIFT_POTOMON_TOKEN)" };
    if (sock) return { ok: true };
    setConn("connecting");
    sock = lookup(config.url, {
      path: config.path,
      transports: ["websocket"],
      extraHeaders: { Authorization: `Bearer ${config.token}` },
      reconnectionDelayMax: 6e4
    });
    relay = createRelay(sock, { ...battle }, relayNotify);
    sock.on("connect", async () => {
      const ok = await authenticate(name);
      if (ok) {
        setConn("online");
        const lv = await ask("ptm:lives", {});
        if (Array.isArray(lv == null ? void 0 : lv.matches)) {
          lives = lv.matches;
          pushState();
        }
      }
    });
    sock.on("presence", (list) => {
      presence = (Array.isArray(list) ? list : []).map((p) => ({ ...p, mine: p.id === (sock == null ? void 0 : sock.id) }));
      pushState();
    });
    sock.on("ptm:candy", (m) => showCandy(m == null ? void 0 : m.id));
    sock.on("ptm:peek", (_m, cb) => {
      if (typeof cb !== "function") return;
      if (silentOn()) return cb({ error: "볼 수 없는 PC입니다" });
      try {
        cb(peekSummary());
      } catch {
        cb({ error: "정보를 만들지 못했습니다" });
      }
    });
    sock.on("ptm:peeked", (m) => {
      var _a2;
      return (_a2 = peekWaits.get(m == null ? void 0 : m.req)) == null ? void 0 : _a2(m.data);
    });
    sock.on("ptm:auth", (a) => {
      if ((a == null ? void 0 : a.id) === deviceID) {
        auth = { id: deviceID, status: String(a.status), admin: a.admin === true, name: String(a.name ?? "") };
        pushState();
      }
    });
    sock.on("ptm:devices-changed", () => emit("potomon:devices-changed", null));
    sock.on("connect_error", (e) => setConn("error", e.message));
    sock.on("disconnect", () => {
      presence = [];
      auth = { ...auth, status: "offline", admin: false };
      setConn("offline");
    });
    return { ok: true };
  }
  function disconnect() {
    if (!sock) return { ok: true };
    sock.close();
    sock = null;
    relay = null;
    presence = [];
    auth = { ...auth, status: "offline", admin: false };
    setConn("offline");
    return { ok: true };
  }
  function relayNotify(ev, data) {
    if (ev === "potomon:battle" && (data == null ? void 0 : data.over) && !data.dropped && !data.watch) {
      companion.recordBattle(data.winner == null ? null : data.winner === data.side);
    }
    emit(ev, data);
  }
  const myTeam = () => companion.battleTeam();
  let localSeq = 0;
  async function localBattle(kind) {
    const live = relay == null ? void 0 : relay.state();
    if (live && !live.watch && !live.over) return { error: "대전 중입니다" };
    const team = await myTeam();
    if (!team.length) return { error: "출전할 포켓몬이 없습니다(파티에서 배틀 표시를 켜세요)" };
    let mine = team;
    let foe;
    let foeName;
    let gym = null;
    let champ = false;
    if (kind === "wild") {
      mine = team.slice(0, 1);
      foe = [await companion.wildCard(mine[0].level)];
      const names = await api.species(foe[0].speciesID).then((sp) => collectNames(sp.names)).catch(() => null);
      foeName = `야생 ${names ? resolveName(names, LANG) : `#${foe[0].speciesID}`}`;
    } else if (companion.championOpen) {
      champ = true;
      foe = await companion.championTeam();
      foeName = `챔피언 리그 Lv.${companion.championLevel}`;
    } else {
      gym = companion.nextGym;
      foe = await companion.gymTeam(gym);
      foeName = `${gym.id}번 체육관 관장 (${TYPE_KO[gym.type] ?? gym.type})`;
    }
    const r = simulate(mine, foe, crypto__namespace.randomBytes(8).readBigUInt64BE());
    const won = r.winner == null ? null : r.winner === "a";
    let note = null;
    if (won && kind === "wild") {
      const t = companion.recordWildWin();
      note = t ? `💰 ${fmtTokens(t)} 토큰을 얻었어요 (오늘 ${companion.wildRewardsLeft}번 더)` : "오늘 야생 보상은 다 받았어요";
    } else if (won && champ) {
      const rw = companion.recordChampionWin();
      note = `👑 챔피언 리그 승리! 다음 도전 Lv.${companion.championLevel}${rw ? ` · ${rewardText(rw)}` : " (보상은 하루 한 번)"}`;
    } else if (won && gym) {
      const rw = companion.recordGymWin(gym.id);
      if (rw) note = `🏅 ${gym.id}번째 배지! ${rewardText(rw)}`;
    }
    emit("potomon:battle", {
      id: `local-${++localSeq}`,
      side: "a",
      watch: false,
      local: true,
      names: { a: "나", b: foeName },
      foeName,
      events: r.events,
      winner: r.winner,
      over: true,
      dropped: null,
      turn: 0,
      waiting: false,
      moves: [],
      frames: buildLocalFrames(mine, foe, r.events),
      note,
      species: { a: mine.map((c) => c.speciesID), b: foe.map((c) => c.speciesID) }
    });
    return { ok: true };
  }
  function buildLocalFrames(mine, foe, events) {
    const rs = { state: createReplayState(mine, foe), frames: [] };
    return buildFrames(battle, rs, events);
  }
  const candies = /* @__PURE__ */ new Map();
  const seenCandies = /* @__PURE__ */ new Set();
  function showCandy(id) {
    if (silentOn() || typeof id !== "string" || !/^[\w-]{1,64}$/.test(id) || seenCandies.has(id)) return;
    seenCandies.add(id);
    candies.set(id, setTimeout(() => {
      candies.delete(id);
      emit("potomon:candy", { id, gone: true });
    }, CANDY_SHOW_MS));
    emit("potomon:candy", { id, ms: CANDY_SHOW_MS });
  }
  function claimCandy(id) {
    if (!candies.has(id)) return { error: "사탕이 사라졌어요" };
    clearTimeout(candies.get(id));
    candies.delete(id);
    companion.grantItem("rareCandy", 1);
    emit("potomon:candy", { id, gone: true });
    return { ok: true, count: companion.itemCount("rareCandy") };
  }
  const peekWaits = /* @__PURE__ */ new Map();
  const peekSummary = () => {
    var _a2;
    const party = companion.party.map((p) => p.fighter).filter(Boolean);
    return {
      egg: !((_a2 = companion.party[0]) == null ? void 0 : _a2.fighter),
      party: party.map((f) => ({ name: nameOf(f.megaID ?? f.speciesID), spriteID: f.megaID ?? f.speciesID, shiny: !!f.shiny, level: f.profile.level, moves: f.profile.moves.map((m) => m.name) })),
      badges: companion.state.gymBadges,
      championWins: companion.state.championWins,
      wins: companion.state.battleWins,
      losses: companion.state.battleLosses,
      dex: companion.dexEntries.length
    };
  };
  async function peek(to) {
    if (!(sock == null ? void 0 : sock.connected)) return { error: "서버에 연결되어 있지 않습니다" };
    const req = crypto__namespace.randomUUID();
    const r = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        peekWaits.delete(req);
        resolve({ error: "서버가 답하지 않습니다" });
      }, 8e3);
      peekWaits.set(req, (d2) => {
        clearTimeout(timer);
        peekWaits.delete(req);
        resolve(d2);
      });
      sock.emit("ptm:peek", { to: String(to), req });
    });
    const d = cleanPeek(r);
    if (!d.error) for (const f of d.party ?? []) f.types = await api.pokemonDetails(f.spriteID).then((x) => x.types).catch(() => []);
    return d;
  }
  const planPath = path__namespace.join(dir, "spray-plans.json");
  let sprayPlans = readJSON(planPath, []).filter((x) => typeof (x == null ? void 0 : x.id) === "string" && Number.isFinite(x.at));
  const savePlans = () => {
    sprayPlans.sort((a, b) => a.at - b.at);
    fs__namespace.writeFileSync(planPath, JSON.stringify(sprayPlans));
    pushState();
  };
  const spray = () => canSpray() ? ask("ptm:spray", {}) : { error: "사탕을 뿌릴 수 없는 PC입니다" };
  let planBusy = false;
  async function runPlans() {
    if (!canSpray() || planBusy) return;
    planBusy = true;
    try {
      let changed = false;
      for (const plan of sprayPlans.filter((x) => x.at <= Date.now())) {
        const late = Date.now() - plan.at > PLAN_LATE_MS;
        if (!late) {
          if (!(sock == null ? void 0 : sock.connected)) continue;
          const r = await spray();
          osNotify(r.error ? `🍬 예약한 사탕을 뿌리지 못했어요: ${r.error}` : `🍬 예약한 사탕을 ${r.to ?? 0}명에게 뿌렸어요`);
        }
        if (plan.daily) while (plan.at <= Date.now()) plan.at += DAY_MS;
        else sprayPlans = sprayPlans.filter((x) => x !== plan);
        changed = true;
      }
      if (changed) savePlans();
    } finally {
      planBusy = false;
    }
  }
  const planTimer = setInterval(runPlans, 3e4);
  (_b = planTimer.unref) == null ? void 0 : _b.call(planTimer);
  function fighterView(f) {
    return {
      id: f.id,
      name: nameOf(f.megaID ?? f.speciesID),
      speciesID: f.speciesID,
      spriteID: f.megaID ?? f.speciesID,
      shiny: !!f.shiny,
      level: f.profile.level,
      moves: f.profile.moves.map((m) => m.name),
      customized: f.profile.movesCustomized === true,
      isActive: !!f.isActive
    };
  }
  function companionView() {
    var _a2;
    const a = companion.state.active;
    const nextGym2 = companion.nextGym;
    return {
      balance: companion.balance,
      canBattle: companion.battleFighters.length > 0,
      active: a ? {
        name: nameOf(companion.currentSpeciesID),
        speciesID: companion.currentSpeciesID,
        spriteID: companion.currentMegaID ?? companion.currentSpeciesID,
        shiny: !!a.isShiny,
        level: ((_a2 = a.profile) == null ? void 0 : _a2.level) ?? null,
        graduated: !!a.graduated,
        nature: NATURE_KO[a.nature] ?? null,
        rarity: RARITY_KO[a.rarity] ?? null,
        stageLabel: a.graduated ? "졸업 · 계속 함께해요" : `${a.stageIndex + 1} / ${a.totalForms}단계`,
        progress: companion.progress
      } : null,
      egg: a ? null : {
        tier: EGG_LABEL[String(companion.state.eggTier)] ?? "보통 알",
        progress: companion.eggProgress
      },
      eggs: EGG_TIERS.map((tier) => ({
        tier,
        label: EGG_LABEL[String(tier)],
        desc: EGG_DESC[String(tier)],
        price: companion.eggPrice(tier),
        canBuy: companion.canBuyEgg(tier)
      })),
      party: companion.party.filter((p) => p.fighter).map((p) => ({
        key: p.key,
        ...fighterView(p.fighter),
        main: p.key === "main",
        battle: companion.isShown(p.key, "battle"),
        widget: companion.isShown(p.key, "widget")
      })),
      partners: companion.partnerCandidates.map((f) => ({ id: f.id, name: nameOf(f.megaID ?? f.speciesID), level: f.profile.level })),
      storedCount: companion.storedFighters.length,
      items: Object.entries(ITEM_INFO).map(([kind, info]) => ({
        kind,
        label: info.label,
        emoji: info.emoji,
        desc: info.desc,
        count: companion.itemCount(kind),
        price: NOT_SOLD.has(kind) ? null : companion.price(kind),
        canBuy: !NOT_SOLD.has(kind) && companion.canBuy(kind)
      })),
      record: {
        wins: companion.state.battleWins,
        losses: companion.state.battleLosses,
        badges: companion.state.gymBadges,
        gyms: GYMS.length,
        nextGym: companion.state.gymBadges < GYMS.length ? { id: nextGym2.id, type: TYPE_KO[nextGym2.type] ?? nextGym2.type, level: nextGym2.level } : null,
        championOpen: companion.championOpen,
        championLevel: companion.championLevel,
        championWins: companion.state.championWins,
        championRewardReady: companion.championRewardReady,
        wildLeft: companion.wildRewardsLeft,
        wildReward: companion.wildReward
      },
      dex: companion.dexEntries.map((e) => ({
        id: e.id,
        speciesID: e.finalID,
        name: nameOf(e.finalID),
        rarity: RARITY_KO[e.rarity] ?? e.rarity,
        shiny: !!e.isShiny,
        nature: NATURE_KO[e.nature] ?? null,
        kind: e.releasedAt !== void 0 ? "놓아줌" : e.storedMon ? "보관" : "졸업"
      }))
    };
  }
  function snapshot() {
    return {
      conn: { status: connStatus, error: connError },
      auth,
      canSpray: canSpray(),
      silent: silentManual,
      pcHidden: pcHidden(),
      presence,
      lives,
      battle: (relay == null ? void 0 : relay.state()) ?? null,
      configured: !!(config.url && config.token),
      companion: companionView(),
      sprayPlans: canSpray() ? sprayPlans : []
    };
  }
  const ACTS = {
    setTeam: (ids) => {
      companion.setTeam(Array.isArray(ids) ? ids.map(String) : []);
      return { ok: true };
    },
    makeMain: (id) => companion.makeMain(String(id)) ? { ok: true } : { error: "메인으로 바꿀 수 없습니다" },
    returnToEgg: () => companion.returnToEgg() ? { ok: true } : { error: "지금은 알로 돌아갈 수 없어요" },
    setInTeam: (key, on2) => {
      if (on2 && !companion.isShown(String(key), "battle") && companion.battleFighters.length >= 3) return { error: "대전 팀은 최대 3마리입니다" };
      companion.setShown(String(key), "battle", on2 === true);
      return { ok: true };
    },
    setInWidget: (key, on2) => {
      companion.setShown(String(key), "widget", on2 === true);
      return { ok: true };
    },
    buyEgg: (tier) => EGG_TIERS.includes(tier) && companion.buyEgg(tier) ? { ok: true } : { error: "토큰이 부족하거나 지금은 살 수 없습니다" },
    buyItem: (kind, count = 1) => {
      if (!ITEM_INFO[kind] || NOT_SOLD.has(kind) || !Number.isInteger(count) || count < 1) return { error: "살 수 없는 물건입니다" };
      return companion.buy(kind, count) ? { ok: true } : { error: "토큰이 부족합니다" };
    },
    useCandy: (count = 1) => {
      const r = companion.useRareCandy(Number.isInteger(count) ? count : 1);
      return r === "unavailable" || !r ? { error: "지금은 사탕을 쓸 수 없어요" } : { ok: true };
    },
    useMint: () => {
      const n = companion.useMint();
      return n ? { ok: true, nature: NATURE_KO[n] ?? n } : { error: "지금은 민트를 쓸 수 없어요" };
    },
    learnable: (id) => companion.learnableMoves(String(id)),
    teach: (id, move, slot) => companion.teachMove(String(id), String(move), Number.isInteger(slot) ? slot : null).then((ok) => ok ? { ok: true } : { error: "기술을 가르칠 수 없어요" }),
    resetMoves: (id) => companion.resetMoves(String(id)).then((ok) => ok ? { ok: true } : { error: "되돌릴 기술이 없어요" }),
    wild: () => localBattle("wild"),
    gym: () => localBattle("gym"),
    watch: (id) => relay ? relay.watch(String(id)) : { error: "서버에 연결되어 있지 않습니다" },
    moveNames: () => api.moveNamesKo(),
    speciesNames: async (ids) => {
      const out = {};
      for (const id of (Array.isArray(ids) ? ids : []).filter((x) => Number.isInteger(x) && x > 0 && x <= 1025).slice(0, 12)) {
        out[id] = await speciesName(id) ?? `#${id}`;
      }
      return out;
    },
    peek: (to) => peek(to),
    devices: () => canSpray() ? ask("ptm:devices", {}) : { error: "관리자 기기만 볼 수 있습니다" },
    approveDevice: (id, name) => canSpray() ? ask("ptm:approve", { id: String(id), name: String(name ?? "").slice(0, 30) }) : { error: "관리자 기기만 할 수 있습니다" },
    revokeDevice: (id) => canSpray() ? ask("ptm:revoke", { id: String(id) }) : { error: "관리자 기기만 할 수 있습니다" },
    forgetDevice: (id) => canSpray() ? ask("ptm:forget", { id: String(id) }) : { error: "관리자 기기만 할 수 있습니다" },
    spray: () => spray(),
    claimCandy: (id) => claimCandy(String(id)),
    addSprayPlan: (at, daily) => {
      if (!canSpray()) return { error: "사탕을 뿌릴 수 없는 PC입니다" };
      if (!Number.isFinite(at) || at <= Date.now() || at > Date.now() + 60 * DAY_MS) return { error: "지금 이후 60일 안의 시간을 고르세요" };
      if (sprayPlans.length >= 20) return { error: "예약은 20개까지입니다" };
      sprayPlans.push({ id: crypto__namespace.randomUUID(), at: Math.floor(at), daily: daily === true });
      savePlans();
      return { ok: true };
    },
    removeSprayPlan: (id) => {
      sprayPlans = sprayPlans.filter((x) => x.id !== String(id));
      savePlans();
      return { ok: true };
    },
    setSilent: (on2) => {
      setSilentPersist(on2 === true);
      return { ok: true };
    },
    surrender: () => relay == null ? void 0 : relay.surrender(),
    leave: () => relay == null ? void 0 : relay.leave(),
    challenge: async (to, foeName) => {
      if (!relay) return { error: "서버에 연결되어 있지 않습니다" };
      try {
        const team = await myTeam();
        if (!team.length) return { error: "출전할 포켓몬이 없습니다(파티에서 배틀 표시를 켜세요)" };
        return await relay.challenge(String(to), String(foeName ?? ""), team);
      } catch {
        return { error: "내 포켓몬 정보를 불러오지 못했습니다(네트워크)" };
      }
    },
    respond: async (accept) => {
      if (!relay) return { error: "서버에 연결되어 있지 않습니다" };
      try {
        const team = accept ? await myTeam() : null;
        if (accept && !(team == null ? void 0 : team.length)) return relay.respond(false, null);
        return await relay.respond(!!accept, team);
      } catch {
        return relay.respond(false, null);
      }
    },
    chat: (text) => relay == null ? void 0 : relay.chat(text, auth.name || "나")
  };
  async function speciesName(id) {
    return assets.speciesName(id);
  }
  return {
    snapshot,
    pcHidden,
    connect,
    disconnect,
    /** 화면 이름표에 있는 동작만 실행한다 */
    act(name, args) {
      if (!Object.hasOwn(ACTS, name)) return { error: "없는 동작입니다" };
      try {
        return ACTS[name](...args);
      } catch (e) {
        return { error: e.message || "처리하지 못했습니다" };
      }
    },
    sprite: (id, shiny, back) => assets.sprite(Number(id), !!shiny, !!back),
    speciesName,
    choose: (move) => relay == null ? void 0 : relay.choose(move),
    chatLine: (text) => relay == null ? void 0 : relay.chat(text, auth.name || "나"),
    peek,
    scanNow: scanOnce
  };
}
function registerPotomonIpc(ipcMain, svc) {
  ipcMain.handle("potomon:state", () => svc.snapshot());
  ipcMain.handle("potomon:hidden-pc", () => svc.pcHidden());
  ipcMain.handle("potomon:connect", (_e, name) => svc.connect(String(name ?? "")));
  ipcMain.handle("potomon:disconnect", () => svc.disconnect());
  ipcMain.handle("potomon:act", (_e, name, ...args) => svc.act(String(name), args));
  ipcMain.handle("potomon:sprite", (_e, id, shiny, back) => svc.sprite(id, shiny, back));
  ipcMain.handle("potomon:species-name", (_e, id) => svc.speciesName(id));
  ipcMain.on("potomon:choose", (_e, move) => svc.choose(move));
  ipcMain.on("potomon:chat", (_e, text) => svc.chatLine(text));
  ipcMain.on("potomon:surrender", () => svc.act("surrender", []));
  ipcMain.on("potomon:leave", () => svc.act("leave", []));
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
function clampUnit(value2, fallback) {
  const n = typeof value2 === "number" ? value2 : Number(value2);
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
function normalizeLocalShell(value2) {
  if (value2 === "cmd" || value2 === "gitbash" || value2 === "powershell") {
    return value2;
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
  if (!fs.existsSync(dir)) return Promise.resolve({ ok: false, error: "not_found" });
  const candidates = [];
  if (process.platform === "darwin") {
    const appBin = "/Applications/Cursor.app/Contents/Resources/app/bin/cursor";
    if (fs.existsSync(appBin)) candidates.push({ cmd: appBin, args: ["-n", dir] });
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
    if (fs.existsSync(appBin)) candidates.push({ cmd: appBin, args: ["-n", dir] });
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
function brandAsset(...parts2) {
  return path.join(__dirname, "../resources/brand", ...parts2);
}
function loadAppIcon() {
  const candidates = process.platform === "win32" ? [brandAsset("icon.ico"), brandAsset("icon.png")] : [brandAsset("icon.icns"), brandAsset("icon.png"), brandAsset("icon.ico")];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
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
function normalizeChatMode(value2) {
  return value2 === "ask" || value2 === "plan" || value2 === "agent" ? value2 : "agent";
}
function normalizeLocale(value2) {
  return value2 === "en" ? "en" : "ko";
}
async function loadSettings() {
  var _a;
  try {
    const raw = await fsp.readFile(settingsPath(), "utf8");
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
      sandbox: true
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
  const re2 = /\x1b\]7;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
  let match;
  let lastPath = null;
  while (match = re2.exec(tab.oscBuf)) {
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
  const idx2 = withoutScheme.indexOf("/");
  if (idx2 >= 0) return normalizeFsPath(withoutScheme.slice(idx2));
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
  async function walkFile(src2, dest, name) {
    const st = await fsp.stat(src2);
    if (st.isFile()) {
      items.push({ src: src2, dest, size: st.size, name });
      total += st.size;
      return;
    }
    if (!st.isDirectory()) return;
    await fsp.mkdir(dest, { recursive: true });
    const names = await fsp.readdir(src2);
    for (const child of names) {
      if (child === "." || child === "..") continue;
      await walkFile(path.join(src2, child), path.join(dest, child), child);
    }
  }
  const destReal = path.resolve(destDir);
  for (const src2 of sources) {
    const base = path.basename(src2);
    if (!base || base === "." || base === "..") continue;
    const dest = path.join(destReal, base);
    const srcResolved = path.resolve(src2);
    const destResolved = path.resolve(dest);
    if (srcResolved === destReal || destResolved === srcResolved || destResolved.startsWith(srcResolved + path.sep)) {
      continue;
    }
    await walkFile(src2, dest, base);
  }
  return { items, total };
}
async function copyLocalWithProgress(sources, destDir, transferId) {
  var _a;
  try {
    await fsp.mkdir(destDir, { recursive: true });
    const destStat = await fsp.stat(destDir);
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
      await fsp.mkdir(path.dirname(item.dest), { recursive: true });
      if (item.size === 0) {
        await promises.pipeline(fs.createReadStream(item.src), fs.createWriteStream(item.dest));
        emit(true, item.name);
      } else {
        await new Promise((resolve, reject) => {
          const read = fs.createReadStream(item.src);
          const write = fs.createWriteStream(item.dest);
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
    const s = await fsp.statfs(mount);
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
    const parts2 = gpuRaw.split(",").map((s) => s.trim());
    if (parts2.length >= 3) {
      const util = Number(parts2[0]);
      const memUsed = Number(parts2[1]);
      const memTotal = Number(parts2[2]);
      if (Number.isFinite(util)) gpuPct = Math.min(100, Math.max(0, Math.round(util)));
      if (Number.isFinite(memUsed) && Number.isFinite(memTotal) && memTotal > 0) {
        gpuMemPct = Math.min(100, Math.round(memUsed / memTotal * 100));
      }
      if (parts2[3]) gpuName = parts2.slice(3).join(", ").trim() || null;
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
      timeoutMs: 8e3,
      shell: "plain"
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
function shellSingleQuote(value2) {
  return `'${value2.replace(/'/g, `'"'"'`)}'`;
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
    const st = await fsp.stat(target);
    if (!st.isFile()) return { error: "Not a file" };
    const mime = imageMimeFromPath(target);
    const maxBytes = mime ? IMAGE_MAX_BYTES : EDITOR_MAX_BYTES;
    if (st.size > maxBytes) return { error: "too_large" };
    const buf = await fsp.readFile(target);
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
    await fsp.writeFile(target, content, "utf8");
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
      { timeoutMs: 12e3, shell: "plain" }
    );
    if (probe.exitCode === 41) return { error: "Not a file" };
    const size = Number((probe.stdout || "").trim());
    if (Number.isFinite(size) && size > maxBytes) {
      return { error: "too_large" };
    }
    const result = await backend.exec(`base64 < ${q}`, {
      timeoutMs: 3e4,
      shell: "plain"
    });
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
      { timeoutMs: 3e4, stdin: b64, shell: "plain" }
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
    const info = await fsp.stat(target);
    if (!info.isDirectory()) {
      return { error: "Not a directory", path: target, entries: [] };
    }
    const names = await fsp.readdir(target);
    const entries = [];
    for (const name of names) {
      if (name === "." || name === "..") continue;
      const full = path.join(target, name);
      try {
        const st = await fsp.stat(full);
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
  const command = `cd -- ${quoted} 2>/dev/null || exit 41; printf 'CTPWD:%s\\n' "$(pwd -P 2>/dev/null || pwd)"; printf 'CTHOME:%s\\n' "$HOME"; export LC_ALL=C.UTF-8 LANG=C.UTF-8 2>/dev/null || export LC_ALL=en_US.UTF-8 LANG=en_US.UTF-8 2>/dev/null || true; ls -1AF --color=never 2>/dev/null || ls -1Ap --color=never 2>/dev/null || ls -1A`;
  try {
    const result = await backend.exec(command, {
      cwd: "~",
      timeoutMs: 12e3,
      shell: "plain"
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
  const lines = stripAnsi(text).split(/\r?\n/);
  let abs = fallbackPath;
  let home;
  const names = [];
  for (const line of lines) {
    const cleaned = line.replace(/\r/g, "").trimEnd();
    if (cleaned.startsWith("CTPWD:")) {
      abs = cleaned.slice(6).trim() || abs;
      continue;
    }
    if (cleaned.startsWith("CTHOME:")) {
      home = cleaned.slice(7).trim() || void 0;
      continue;
    }
    if (!cleaned || cleaned === "." || cleaned === "..") continue;
    if (/^\S+@\S+[:#]/.test(cleaned)) continue;
    names.push(cleaned);
  }
  const entries = [];
  for (const raw of names) {
    const isDir = raw.endsWith("/");
    const name = (isDir ? raw.slice(0, -1) : raw).replace(/[*@=|]$/, "");
    if (!name || name === "." || name === "..") continue;
    const nfcName = (() => {
      try {
        return name.normalize("NFC");
      } catch {
        return name;
      }
    })();
    const full = abs.endsWith("/") ? `${abs}${nfcName}` : `${abs}/${nfcName}`;
    entries.push({
      name: nfcName,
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
      content = await fsp.readFile(configPath, "utf8");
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
    "claude:forget-project",
    async (_e, folderPath) => {
      if (typeof folderPath !== "string" || !folderPath.trim()) {
        return { error: "Folder path is required" };
      }
      return forgetClaudeProject(folderPath.trim());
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
  electron.ipcMain.on(
    "term:write",
    (_e, payload) => {
      if (!payload || typeof payload.tabId !== "string") return;
      if (typeof payload.data !== "string" || !payload.data) return;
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
      const raw = await fsp.readFile(boardPath(), "utf8");
      return JSON.parse(raw);
    } catch {
      return { cards: [], camera: { x: 0, y: 0, zoom: 1 } };
    }
  });
  electron.ipcMain.handle("board:save", async (_e, state) => {
    await fsp.mkdir(dataDir(), { recursive: true });
    await fsp.writeFile(boardPath(), JSON.stringify(state, null, 2), "utf8");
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
      const on2 = enabled === true;
      await saveSettings({
        ...appSettings,
        christmasTheme: on2,
        autumnTheme: on2 ? false : appSettings.autumnTheme,
        sakuraTheme: on2 ? false : appSettings.sakuraTheme,
        rainTheme: on2 ? false : appSettings.rainTheme,
        firefliesTheme: on2 ? false : appSettings.firefliesTheme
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
      const on2 = enabled === true;
      await saveSettings({
        ...appSettings,
        autumnTheme: on2,
        christmasTheme: on2 ? false : appSettings.christmasTheme,
        sakuraTheme: on2 ? false : appSettings.sakuraTheme,
        rainTheme: on2 ? false : appSettings.rainTheme,
        firefliesTheme: on2 ? false : appSettings.firefliesTheme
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
      const on2 = enabled === true;
      await saveSettings({
        ...appSettings,
        sakuraTheme: on2,
        christmasTheme: on2 ? false : appSettings.christmasTheme,
        autumnTheme: on2 ? false : appSettings.autumnTheme,
        rainTheme: on2 ? false : appSettings.rainTheme,
        firefliesTheme: on2 ? false : appSettings.firefliesTheme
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
      const on2 = enabled === true;
      await saveSettings({
        ...appSettings,
        rainTheme: on2,
        christmasTheme: on2 ? false : appSettings.christmasTheme,
        autumnTheme: on2 ? false : appSettings.autumnTheme,
        sakuraTheme: on2 ? false : appSettings.sakuraTheme,
        firefliesTheme: on2 ? false : appSettings.firefliesTheme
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
      const on2 = enabled === true;
      await saveSettings({
        ...appSettings,
        firefliesTheme: on2,
        christmasTheme: on2 ? false : appSettings.christmasTheme,
        autumnTheme: on2 ? false : appSettings.autumnTheme,
        sakuraTheme: on2 ? false : appSettings.sakuraTheme,
        rainTheme: on2 ? false : appSettings.rainTheme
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
  electron.ipcMain.handle("shell:open-external", async (_e, url2) => {
    if (!/^https?:\/\//i.test(url2)) return { ok: false };
    await electron.shell.openExternal(url2);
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
        await fsp.mkdir(destDir, { recursive: true });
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
        await fsp.rename(fromPath, toPath);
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
        await fsp.rm(targetPath, { recursive: true, force: false });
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
          await fsp.rename(fromPath, toPath);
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
        { cwd: "~", timeoutMs: 3e4, shell: "plain" }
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
          await fsp.rm(targetPath, { recursive: true, force: false });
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
        timeoutMs: 6e4,
        shell: "plain"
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
    const parts2 = [];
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
        if (event.type === "text") parts2.push(event.text);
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
    const summary = parts2.join("").trim();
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
  const iconPath = fs.existsSync(brandAsset("icon.png")) ? brandAsset("icon.png") : void 0;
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
  registerPotomonIpc(
    electron.ipcMain,
    createPotomonService({
      dataDir: dataDir(),
      appVersion: electron.app.getVersion(),
      send: (channel, payload) => mainWindow == null ? void 0 : mainWindow.webContents.send(channel, payload)
    })
  );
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
