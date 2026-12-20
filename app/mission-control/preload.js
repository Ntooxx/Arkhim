const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mission", {
  onEvent: (fn) => ipcRenderer.on("mission:event", (_, ev) => fn(ev)),
  onInit: (fn) => ipcRenderer.on("mission:init", (_, info) => fn(info)),
  onChat: (fn) => ipcRenderer.on("mission:chat", (_, msg) => fn(msg)),
  onStatus: (fn) => ipcRenderer.on("mission:status", (_, st) => fn(st)),
  onPreview: (fn) => ipcRenderer.on("mission:preview", (_, p) => fn(p)),
  onUsage: (fn) => ipcRenderer.on("mission:usage", (_, u) => fn(u)),
  onReasoning: (fn) => ipcRenderer.on("mission:reasoning", (_, r) => fn(r)),
  onToolStream: (fn) => ipcRenderer.on("mission:toolStream", (_, t) => fn(t)),
  onServerLog: (fn) => ipcRenderer.on("mission:serverLog", (_, l) => fn(l)),
  onTermData: (fn) => ipcRenderer.on("mission:termData", (_, d) => fn(d)),
  onTermExit: (fn) => ipcRenderer.on("mission:termExit", (_, d) => fn(d)),
  onPendingDiffs: (fn) =>
    ipcRenderer.on("mission:pendingDiffs", (_, list) => fn(list)),
  onUpdaterStatus: (fn) =>
    ipcRenderer.on("mission:updaterStatus", (_, st) => fn(st)),
  onCaptureRequest: (fn) =>
    ipcRenderer.on("mission:captureRequest", (_, req) => fn(req)),
  sendCaptureReply: (reqId, result) =>
    ipcRenderer.send(`mission:captureReply:${reqId}`, result),
  getInfo: () => ipcRenderer.invoke("mission:info"),
  getArchitecture: () => ipcRenderer.invoke("mission:architecture"),
  getBehavior: () => ipcRenderer.invoke("mission:behavior"),
  emitTrace: (payload) => ipcRenderer.invoke("mission:emitTrace", payload),
  explainSubCore: (sc) => ipcRenderer.invoke("mission:explainSubCore", sc),
  getDiff: (file) => ipcRenderer.invoke("mission:diff", file),
  readFile: (file) => ipcRenderer.invoke("mission:readFile", file),
  saveFile: (file, content) =>
    ipcRenderer.invoke("mission:saveFile", file, content),
  gitStatus: () => ipcRenderer.invoke("mission:gitStatus"),
  gitInit: () => ipcRenderer.invoke("mission:gitInit"),
  gitSetRemote: (url) => ipcRenderer.invoke("mission:gitSetRemote", url),
  gitDisconnectRemote: () => ipcRenderer.invoke("mission:gitDisconnectRemote"),
  gitSetIdentity: (payload) =>
    ipcRenderer.invoke("mission:gitSetIdentity", payload),
  resolvePick: (picked) => ipcRenderer.invoke("mission:resolvePick", picked),
  gitCommit: (msg, files) =>
    ipcRenderer.invoke("mission:gitCommit", msg, files),
  gitPush: () => ipcRenderer.invoke("mission:gitPush"),
  gitBranches: () => ipcRenderer.invoke("mission:gitBranches"),
  gitCheckout: (branch, opts) =>
    ipcRenderer.invoke("mission:gitCheckout", branch, opts),
  gitPull: () => ipcRenderer.invoke("mission:gitPull"),
  gitLog: (limit) => ipcRenderer.invoke("mission:gitLog", limit),
  gitFileDiff: (file) => ipcRenderer.invoke("mission:gitFileDiff", file),
  termCreate: () => ipcRenderer.invoke("mission:termCreate"),
  termWrite: (id, input) => ipcRenderer.invoke("mission:termWrite", id, input),
  termKill: (id) => ipcRenderer.invoke("mission:termKill", id),
  termList: () => ipcRenderer.invoke("mission:termList"),
  workspaceFiles: () => ipcRenderer.invoke("mission:workspaceFiles"),
  globalSearch: (opts) => ipcRenderer.invoke("mission:globalSearch", opts),
  getPendingDiffs: () => ipcRenderer.invoke("mission:getPendingDiffs"),
  acceptDiff: (file) => ipcRenderer.invoke("mission:acceptDiff", file),
  rejectDiff: (file) => ipcRenderer.invoke("mission:rejectDiff", file),
  acceptAllDiffs: () => ipcRenderer.invoke("mission:acceptAllDiffs"),
  rejectAllDiffs: () => ipcRenderer.invoke("mission:rejectAllDiffs"),
  installPackage: (payload) =>
    ipcRenderer.invoke("mission:installPackage", payload),
  listLocalModels: (baseUrl) =>
    ipcRenderer.invoke("mission:listLocalModels", baseUrl),
  detectLocalRuntimes: (baseUrl) =>
    ipcRenderer.invoke("mission:detectLocalRuntimes", baseUrl),
  toggleSkill: (id, enabled) =>
    ipcRenderer.invoke("mission:toggleSkill", id, enabled),
  installSkill: (payload) =>
    ipcRenderer.invoke("mission:installSkill", payload),
  resolveGate: (payload) => ipcRenderer.invoke("mission:resolveGate", payload),
  harnessConfig: (cfg) => ipcRenderer.invoke("mission:harnessConfig", cfg),
  testConnection: () => ipcRenderer.invoke("mission:testConnection"),
  removeApiKey: () => ipcRenderer.invoke("mission:removeApiKey"),
  getDashboardState: () => ipcRenderer.invoke("mission:dashboardState"),
  getDiagnostics: () => ipcRenderer.invoke("mission:diagnostics"),
  checkDocker: () => ipcRenderer.invoke("mission:checkDocker"),
  updaterState: () => ipcRenderer.invoke("mission:updaterState"),
  updaterCheck: () => ipcRenderer.invoke("mission:updaterCheck"),
  updaterDownload: () => ipcRenderer.invoke("mission:updaterDownload"),
  updaterInstall: () => ipcRenderer.invoke("mission:updaterInstall"),
  harnessSend: (prompt, targetContext, attachments) =>
    ipcRenderer.invoke(
      "mission:harnessSend",
      prompt,
      targetContext,
      attachments,
    ),
  saveAttachment: (payload) =>
    ipcRenderer.invoke("mission:saveAttachment", payload),
  harnessStop: () => ipcRenderer.invoke("mission:harnessStop"),
  stopServer: () => ipcRenderer.invoke("mission:stopServer"),
  startDevServer: (cmd) => ipcRenderer.invoke("mission:startDevServer", cmd),
  harnessReset: () => ipcRenderer.invoke("mission:harnessReset"),
  undo: () => ipcRenderer.invoke("mission:undo"),
  scanParams: () => ipcRenderer.invoke("mission:scanParams"),
  applyParams: (updates) => ipcRenderer.invoke("mission:applyParams", updates),
  chooseProjectsDir: () => ipcRenderer.invoke("mission:chooseProjectsDir"),
  newProject: (name, baseDir) =>
    ipcRenderer.invoke("mission:newProject", name, baseDir),
  openProjectPath: (dir) => ipcRenderer.invoke("mission:openProjectPath", dir),
  openProjectDialog: () => ipcRenderer.invoke("mission:openProjectDialog"),
});
