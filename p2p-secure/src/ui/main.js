"use strict";

const { app, BrowserWindow, clipboard, ipcMain, session, Notification } = require("electron");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { Worker } = require("node:worker_threads");
const QRCode = require("qrcode");
const { iceConfiguration, environmentTurn, turnServer, udpPortRange } = require("../config/ice.js");
const { DATA_DIR } = require("../config/paths.js");

if (process.env.P2P_DATA_DIR) app.setPath("userData", path.join(DATA_DIR, "electron"));

const entry = path.join(__dirname, "index.html");
const entryURL = pathToFileURL(entry).href;

let mainWindow;
let daemon;
let daemonInfo;
let daemonError;
let ready;
let quitting = false;
let turnForSession;
const pending = new Map();

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

function relay(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data);
}

function fail(error) {
  return { ok: false, error };
}

function startDaemon() {
  daemon = new Worker(path.join(__dirname, "..", "network", "node.js"));
  ready = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fail("Tempo excedido ao iniciar a rede P2P.")), 15000);
    function settle(value) {
      clearTimeout(timer);
      resolve(value);
    }

    daemon.on("message", ({ type, data, reqId }) => {
      if (reqId) {
        pending.get(reqId)?.(data);
        return;
      }
      switch (type) {
        case "daemon:ready":
        case "daemon:addresses":
          daemonInfo = data;
          settle(daemonInfo);
          relay("daemon:addresses", daemonInfo);
          break;
        case "daemon:error":
          daemonError = data.error;
          settle(fail(daemonError));
          break;
        case "call:signal":
        case "chat:receive":
        case "chat:status":
        case "peer:connected":
        case "peer:disconnected":
          relay(type, data);
          break;
      }
    });

    daemon.on("error", (error) => {
      daemonError = error.message;
      console.error("[Daemon]", error);
    });
    daemon.once("exit", () => {
      daemon = null;
      daemonInfo = null;
      const result = fail(daemonError ?? "A rede P2P foi encerrada.");
      settle(result);
      for (const finish of pending.values()) finish(result);
      if (!quitting) relay("daemon:offline", result);
    });
  });
}

function request(type, data, timeout = 5000) {
  if (!daemonInfo || !daemon) return fail(daemonError ?? "A rede P2P está indisponível.");

  const reqId = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(fail("Tempo de resposta excedido.")), timeout);
    function finish(result) {
      clearTimeout(timer);
      pending.delete(reqId);
      resolve(result);
    }
    pending.set(reqId, finish);
    try {
      daemon.postMessage({ type, reqId, data });
    } catch {
      finish(fail("A rede P2P está indisponível."));
    }
  });
}

function createWindow() {
  const portRange = udpPortRange(process.env.P2P_WEBRTC_UDP_RANGE);
  mainWindow = new BrowserWindow({
    width: 1024,
    height: 760,
    minWidth: 640,
    minHeight: 520,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (portRange) mainWindow.webContents.setWebRTCUDPPortRange(portRange);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", event => event.preventDefault());
  mainWindow.loadURL(entryURL);
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => { mainWindow = null; });
}

ipcMain.handle("daemon:info", () => daemonInfo ?? (daemonError ? fail(daemonError) : ready));
ipcMain.handle("peer:connect", (_, addr) => request("peer:connect", { addr }, 12000));
ipcMain.handle("turn:status", event => {
  if (!isAppIPC(event)) return fail("Janela indisponível.");
  try {
    return { enabled: !!(turnForSession === undefined ? environmentTurn(process.env) : turnForSession) };
  } catch (error) {
    return fail(error.message);
  }
});
ipcMain.handle("turn:set", async (event, data) => {
  if (!isAppIPC(event)) return fail("Janela indisponível.");
  try {
    const turn = data === null ? null : turnServer(data);
    const result = await request("call:allow-relay", { enabled: !!turn });
    if (!result?.ok) return result;
    turnForSession = turn;
    return { enabled: !!turn };
  } catch (error) {
    return fail(error.message);
  }
});
ipcMain.handle("call:ice", async (event, { viaInvite, peerId, inviteViaTurn } = {}) => {
  if (!isAppIPC(event)) return fail("Janela indisponível.");
  try {
    const turn = turnForSession === undefined ? environmentTurn(process.env) : turnForSession;
    const config = iceConfiguration(process.env, viaInvite === true || turn ? "stun:stun.l.google.com:19302" : "", turn);
    if (turn && typeof peerId === "string") {
      const relayed = viaInvite === true
        ? inviteViaTurn === true
        : (await request("peer:route", { peerId }))?.relayed;
      if (relayed) config.iceTransportPolicy = "relay";
    }
    return { config, turnEnabled: !!turn };
  } catch (error) {
    return fail(error.message);
  }
});
ipcMain.handle("call:signal", (_, data) => request("call:signal", data, 10000));
ipcMain.handle("invite:make", (_, data) => request("invite:make", data));
ipcMain.handle("invite:read", (_, code) => request("invite:read", { code }));
ipcMain.handle("invite:record", (_, data) => request("invite:record", data));
ipcMain.handle("invite:copy", (_, code) => {
  if (typeof code !== "string" || !/^p2p1_[A-Za-z0-9_-]{1,31995}$/.test(code)) return false;
  clipboard.writeText(code);
  return true;
});
ipcMain.handle("diagnostics:copy", (event, report) => {
  if (!isAppIPC(event) ||
      typeof report !== "string" || report.length === 0 || report.length > 24000) return false;
  clipboard.writeText(`Diagnóstico Chat P2P ${app.getVersion()} (${process.platform} ${process.arch})\n\n${report}`);
  return true;
});
ipcMain.handle("peers:list", () => request("peers:list"));
ipcMain.handle("chat:history", (_, { peerId }) => request("chat:history", { peerId }));
ipcMain.handle("contacts:list", () => request("contacts:list"));
ipcMain.handle("contacts:save", (_, data) => request("contacts:save", data));
ipcMain.handle("contacts:remove", (_, peerId) => request("contacts:remove", { peerId }));

ipcMain.handle("address:copy", (_, address) => {
  if (!daemonInfo?.addrs.includes(address)) return false;
  clipboard.writeText(address);
  return true;
});

ipcMain.handle("identity:getFingerprint", async (_, { peerId }) => {
  const result = await request("identity:fingerprint", { peerId });
  if (result.error) return result;
  const { fingerprint } = result;
  try {
    const qr = await QRCode.toDataURL(fingerprint, { errorCorrectionLevel: "H", width: 256, margin: 2 });
    return { fingerprint, qr };
  } catch (error) {
    console.error("[Main] Falha ao gerar QR:", error.message);
    return { fingerprint, qr: null };
  }
});

ipcMain.on("chat:send", (_, payload) => {
  try {
    if (!daemonInfo || !daemon) throw new Error("Rede P2P indisponível.");
    daemon.postMessage({ type: "chat:send", data: payload });
  } catch {
    relay("chat:status", { peerId: payload?.to, id: payload?.id, status: "failed" });
  }
});

ipcMain.on("notify:message", (_, payload) => {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFocused() || !Notification.isSupported()) return;
  const notification = new Notification({
    title: typeof payload?.title === "string" ? payload.title : "Nova mensagem",
    body: "Nova mensagem no Chat P2P",
  });
  notification.on("click", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
    mainWindow.focus();
    if (payload?.peerId) relay("peer:focus", payload.peerId);
  });
  notification.show();
});

function isAppFrame(webContents, isMainFrame, url) {
  if (!isMainFrame || webContents !== mainWindow?.webContents || !url) return false;
  try {
    return fileURLToPath(url) === entry;
  } catch {
    return false;
  }
}

function isAppIPC(event) {
  return isAppFrame(event.sender, event.senderFrame === event.sender.mainFrame, event.senderFrame?.url);
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permission === "media" && isAppFrame(contents, details.isMainFrame, details.requestingUrl));
  session.defaultSession.setPermissionRequestHandler((contents, permission, reply, details) =>
    reply(permission === "media" && isAppFrame(contents, details.isMainFrame, details.requestingUrl)));

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [CSP],
        "X-Content-Type-Options": ["nosniff"],
        "Referrer-Policy": ["no-referrer"],
      },
    });
  });
  startDaemon();
  createWindow();

  app.on("activate", () => {
    if (!mainWindow) createWindow();
  });
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("before-quit", (event) => {
  if (!daemon || quitting) return;
  event.preventDefault();
  quitting = true;
  const worker = daemon;
  const timeout = setTimeout(() => { void worker.terminate(); }, 5000);
  worker.once("exit", () => {
    clearTimeout(timeout);
    app.quit();
  });
  worker.postMessage({ type: "daemon:shutdown" });
});
