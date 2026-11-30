"use strict";
const electron = require("electron");
const api = {
  platform: process.platform,
  getSessions: () => electron.ipcRenderer.invoke("sessions:list"),
  saveSession: (input) => electron.ipcRenderer.invoke("sessions:save", input),
  deleteSession: (id) => electron.ipcRenderer.invoke("sessions:delete", id),
  importSshConfig: () => electron.ipcRenderer.invoke("sessions:import-ssh-config"),
  createLocalTab: () => electron.ipcRenderer.invoke("term:create-local-tab"),
  startLocalPty: (tabId, size) => electron.ipcRenderer.invoke("term:start-local", { tabId, ...size }),
  openLocal: (size) => electron.ipcRenderer.invoke("term:open-local", size),
  openSsh: (sessionId, size) => electron.ipcRenderer.invoke("term:open-ssh", sessionId, size),
  detectClaude: () => electron.ipcRenderer.invoke("claude:detect"),
  openClaude: (input) => electron.ipcRenderer.invoke("claude:open", input),
  updateClaudeSession: (input) => electron.ipcRenderer.invoke("claude:update-session", input),
  listClaudeSessions: () => electron.ipcRenderer.invoke("claude:list-sessions"),
  listClaudeProjects: (input) => electron.ipcRenderer.invoke("claude:list-projects", input ?? {}),
  listClaudeTranscripts: () => electron.ipcRenderer.invoke("claude:list-transcripts"),
  deleteClaudeTranscript: (sessionId) => electron.ipcRenderer.invoke("claude:delete-transcript", sessionId),
  forgetClaudeProject: (folderPath) => electron.ipcRenderer.invoke("claude:forget-project", folderPath),
  resolveGitRoot: (cwd) => electron.ipcRenderer.invoke("git:resolve-root", cwd),
  listGitBranches: (repo) => electron.ipcRenderer.invoke("git:branches", repo),
  previewWorktree: (input) => electron.ipcRenderer.invoke("git:worktree-preview", input),
  addWorktree: (input) => electron.ipcRenderer.invoke("git:worktree-add", input),
  removeWorktree: (worktreePath) => electron.ipcRenderer.invoke("git:worktree-remove", worktreePath),
  sendToClaudeSession: (input) => electron.ipcRenderer.invoke("claude:send-to-session", input),
  onClaudeHook: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("claude:hook", listener);
    return () => electron.ipcRenderer.removeListener("claude:hook", listener);
  },
  onClaudeUsage: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("claude:usage", listener);
    return () => electron.ipcRenderer.removeListener("claude:usage", listener);
  },
  closeTab: (tabId) => electron.ipcRenderer.invoke("term:close", tabId),
  isTabBusy: (tabId) => electron.ipcRenderer.invoke("term:is-busy", tabId),
  readyTerminal: (tabId) => electron.ipcRenderer.invoke("term:ready", tabId),
  writeTerminal: (tabId, data) => {
    electron.ipcRenderer.send("term:write", { tabId, data });
  },
  resizeTerminal: (tabId, cols, rows) => electron.ipcRenderer.invoke("term:resize", { tabId, cols, rows }),
  onTerminalData: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("term:data", listener);
    return () => electron.ipcRenderer.removeListener("term:data", listener);
  },
  getTabCwd: (tabId) => electron.ipcRenderer.invoke("term:get-cwd", tabId),
  onTerminalCwd: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("term:cwd", listener);
    return () => electron.ipcRenderer.removeListener("term:cwd", listener);
  },
  getApiKeyStatus: () => electron.ipcRenderer.invoke("settings:api-key-status"),
  setApiKey: (key) => electron.ipcRenderer.invoke("settings:set-api-key", key),
  clearApiKey: () => electron.ipcRenderer.invoke("settings:clear-api-key"),
  getSettings: () => electron.ipcRenderer.invoke("settings:get"),
  setModel: (modelId) => electron.ipcRenderer.invoke("settings:set-model", modelId),
  setChatMode: (mode) => electron.ipcRenderer.invoke("settings:set-chat-mode", mode),
  setLocale: (locale) => electron.ipcRenderer.invoke("settings:set-locale", locale),
  setLocalShell: (shell) => electron.ipcRenderer.invoke("settings:set-local-shell", shell),
  setChristmasTheme: (enabled) => electron.ipcRenderer.invoke("settings:set-christmas-theme", enabled),
  setChristmasSnow: (patch) => electron.ipcRenderer.invoke("settings:set-christmas-snow", patch),
  setAutumnTheme: (enabled) => electron.ipcRenderer.invoke("settings:set-autumn-theme", enabled),
  setAutumnLeaves: (patch) => electron.ipcRenderer.invoke("settings:set-autumn-leaves", patch),
  setSakuraTheme: (enabled) => electron.ipcRenderer.invoke("settings:set-sakura-theme", enabled),
  setSakuraPetals: (patch) => electron.ipcRenderer.invoke("settings:set-sakura-petals", patch),
  setRainTheme: (enabled) => electron.ipcRenderer.invoke("settings:set-rain-theme", enabled),
  setRain: (patch) => electron.ipcRenderer.invoke("settings:set-rain", patch),
  setFirefliesTheme: (enabled) => electron.ipcRenderer.invoke("settings:set-fireflies-theme", enabled),
  setFireflies: (patch) => electron.ipcRenderer.invoke("settings:set-fireflies", patch),
  listLocalShells: () => electron.ipcRenderer.invoke("settings:list-local-shells"),
  listModels: () => electron.ipcRenderer.invoke("settings:list-models"),
  getBoard: () => electron.ipcRenderer.invoke("board:get"),
  saveBoard: (state) => electron.ipcRenderer.invoke("board:save", state),
  listFlows: () => electron.ipcRenderer.invoke("flows:list"),
  getFlow: (id) => electron.ipcRenderer.invoke("flows:get", id),
  upsertFlow: (input) => electron.ipcRenderer.invoke("flows:upsert", input),
  deleteFlow: (id) => electron.ipcRenderer.invoke("flows:delete", id),
  runFlow: (input) => electron.ipcRenderer.invoke("flows:run", input),
  approveFlowStep: (input) => electron.ipcRenderer.invoke("flows:approve", input),
  abortFlow: (runId) => electron.ipcRenderer.invoke("flows:abort", runId),
  writeFlowStdin: (input) => electron.ipcRenderer.invoke("flows:stdin", input),
  onFlowEvent: (cb) => {
    const listener = (_e, event) => cb(event);
    electron.ipcRenderer.on("flows:event", listener);
    return () => electron.ipcRenderer.removeListener("flows:event", listener);
  },
  getSessionUsage: () => electron.ipcRenderer.invoke("usage:get-session"),
  resetSessionUsage: () => electron.ipcRenderer.invoke("usage:reset-session"),
  getAccountUsage: () => electron.ipcRenderer.invoke("usage:get-account"),
  onUsageUpdated: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("usage:updated", listener);
    return () => electron.ipcRenderer.removeListener("usage:updated", listener);
  },
  sendAgent: (input) => electron.ipcRenderer.invoke("agent:send", input),
  stopAgent: (input) => electron.ipcRenderer.invoke("agent:stop", input),
  onAgentEvent: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("agent:event", listener);
    return () => electron.ipcRenderer.removeListener("agent:event", listener);
  },
  onApprovalRequest: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("agent:approval", listener);
    return () => electron.ipcRenderer.removeListener("agent:approval", listener);
  },
  resolveApproval: (input) => electron.ipcRenderer.invoke("agent:resolve-approval", input),
  openExternal: (url) => electron.ipcRenderer.invoke("shell:open-external", url),
  openPath: (targetPath) => electron.ipcRenderer.invoke("shell:open-path", targetPath),
  openInCursor: (targetPath) => electron.ipcRenderer.invoke("shell:open-in-cursor", targetPath),
  onShortcut: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("app:shortcut", listener);
    return () => electron.ipcRenderer.removeListener("app:shortcut", listener);
  },
  getPathForFile: (file) => {
    try {
      return electron.webUtils.getPathForFile(file);
    } catch {
      return "";
    }
  },
  getHomeDir: () => electron.ipcRenderer.invoke("fs:home"),
  pickDirectory: (opts) => electron.ipcRenderer.invoke("fs:pick-directory", opts),
  listSshIdentities: () => electron.ipcRenderer.invoke("ssh:list-identities"),
  defaultSshIdentity: () => electron.ipcRenderer.invoke("ssh:default-identity"),
  pickSshIdentity: () => electron.ipcRenderer.invoke("ssh:pick-identity"),
  readSshPublicKey: (identityPath) => electron.ipcRenderer.invoke("ssh:read-public-key", identityPath),
  copySshPublicKey: (identityPath) => electron.ipcRenderer.invoke("ssh:copy-public-key", identityPath),
  writeClipboardText: (text) => electron.ipcRenderer.invoke("clipboard:write-text", text),
  generateSshIdentity: (nameHint) => electron.ipcRenderer.invoke("ssh:generate-identity", nameHint),
  getSshPasswordStatus: (sessionId) => electron.ipcRenderer.invoke("ssh:password-status", sessionId),
  setSshPassword: (sessionId, password) => electron.ipcRenderer.invoke("ssh:set-password", { sessionId, password }),
  clearSshPassword: (sessionId) => electron.ipcRenderer.invoke("ssh:clear-password", sessionId),
  installSshPublicKey: (input) => electron.ipcRenderer.invoke("ssh:install-public-key", input),
  getLocalMetrics: () => electron.ipcRenderer.invoke("metrics:local"),
  getTabMetrics: (tabId) => electron.ipcRenderer.invoke("metrics:tab", tabId),
  listDir: (dirPath) => electron.ipcRenderer.invoke("fs:list", dirPath),
  listTabDir: (tabId, dirPath) => electron.ipcRenderer.invoke("fs:list-tab", { tabId, dirPath }),
  readFile: (filePath) => electron.ipcRenderer.invoke("fs:read-file", filePath),
  writeFile: (filePath, content) => electron.ipcRenderer.invoke("fs:write-file", { path: filePath, content }),
  readTabFile: (tabId, filePath) => electron.ipcRenderer.invoke("fs:read-tab-file", { tabId, path: filePath }),
  writeTabFile: (tabId, filePath, content) => electron.ipcRenderer.invoke("fs:write-tab-file", {
    tabId,
    path: filePath,
    content
  }),
  copyFilesInto: (destDir, sources, transferId) => electron.ipcRenderer.invoke("fs:copy-into", { destDir, sources, transferId }),
  uploadFilesToTab: (tabId, destDir, sources, transferId) => electron.ipcRenderer.invoke("fs:upload-tab", {
    tabId,
    destDir,
    sources,
    transferId
  }),
  downloadFilesFromTab: (tabId, destDir, sources, transferId) => electron.ipcRenderer.invoke("fs:download-tab", {
    tabId,
    destDir,
    sources,
    transferId
  }),
  renamePath: (fromPath, toPath) => electron.ipcRenderer.invoke("fs:rename", { fromPath, toPath }),
  deletePath: (targetPath) => electron.ipcRenderer.invoke("fs:delete", { targetPath }),
  renameTabPath: (tabId, fromPath, toPath) => electron.ipcRenderer.invoke("fs:rename-tab", { tabId, fromPath, toPath }),
  deleteTabPath: (tabId, targetPath) => electron.ipcRenderer.invoke("fs:delete-tab", { tabId, targetPath }),
  onTransferProgress: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("fs:transfer-progress", listener);
    return () => electron.ipcRenderer.removeListener("fs:transfer-progress", listener);
  },
  getAppVersion: () => electron.ipcRenderer.invoke("updater:get-version"),
  checkForUpdate: () => electron.ipcRenderer.invoke("updater:check"),
  downloadUpdate: () => electron.ipcRenderer.invoke("updater:download"),
  installUpdate: () => electron.ipcRenderer.invoke("updater:install"),
  dismissUpdate: (version) => electron.ipcRenderer.invoke("updater:dismiss", version),
  onUpdateAvailable: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("updater:available", listener);
    return () => electron.ipcRenderer.removeListener("updater:available", listener);
  },
  onUpdateProgress: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("updater:progress", listener);
    return () => electron.ipcRenderer.removeListener("updater:progress", listener);
  },
  onUpdateDownloaded: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("updater:downloaded", listener);
    return () => electron.ipcRenderer.removeListener("updater:downloaded", listener);
  },
  onUpdateError: (cb) => {
    const listener = (_e, payload) => cb(payload);
    electron.ipcRenderer.on("updater:error", listener);
    return () => electron.ipcRenderer.removeListener("updater:error", listener);
  },
  listMeetings: () => electron.ipcRenderer.invoke("meeting:list"),
  createMeeting: (title) => electron.ipcRenderer.invoke("meeting:create", title),
  getMeeting: (id) => electron.ipcRenderer.invoke("meeting:get", id),
  saveMeeting: (input) => electron.ipcRenderer.invoke("meeting:save", input),
  saveMeetingAudio: (id, data) => electron.ipcRenderer.invoke("meeting:save-audio", { id, data }),
  deleteMeeting: (id) => electron.ipcRenderer.invoke("meeting:delete", id),
  exportMeeting: (id) => electron.ipcRenderer.invoke("meeting:export", id),
  summarizeMeeting: (id) => electron.ipcRenderer.invoke("meeting:summarize", id),
  potomon: {
    state: () => electron.ipcRenderer.invoke("potomon:state"),
    connect: (name) => electron.ipcRenderer.invoke("potomon:connect", name),
    disconnect: () => electron.ipcRenderer.invoke("potomon:disconnect"),
    buyEgg: (tier) => electron.ipcRenderer.invoke("potomon:buy-egg", tier),
    setInTeam: (key, on) => electron.ipcRenderer.invoke("potomon:set-in-team", key, on),
    makeMain: (id) => electron.ipcRenderer.invoke("potomon:make-main", id),
    setPartners: (ids) => electron.ipcRenderer.invoke("potomon:set-partners", ids),
    useCandy: () => electron.ipcRenderer.invoke("potomon:use-candy"),
    sprite: (speciesID, shiny, back) => electron.ipcRenderer.invoke("potomon:sprite", speciesID, shiny, back),
    speciesName: (speciesID) => electron.ipcRenderer.invoke("potomon:species-name", speciesID),
    challenge: (to, foeName) => electron.ipcRenderer.invoke("potomon:challenge", to, foeName),
    respond: (accept) => electron.ipcRenderer.invoke("potomon:respond", accept),
    watch: (id) => electron.ipcRenderer.invoke("potomon:watch", id),
    choose: (move) => electron.ipcRenderer.send("potomon:choose", move),
    chat: (text) => electron.ipcRenderer.send("potomon:chat", text),
    surrender: () => electron.ipcRenderer.send("potomon:surrender"),
    leave: () => electron.ipcRenderer.send("potomon:leave"),
    onEvent: (cb) => {
      const handler = (_e, msg) => cb(msg.ev, msg.data);
      electron.ipcRenderer.on("potomon:event", handler);
      return () => electron.ipcRenderer.off("potomon:event", handler);
    }
  }
};
electron.contextBridge.exposeInMainWorld("cursorTerm", api);
