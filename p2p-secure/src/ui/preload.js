"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const ALLOWED_SEND = ["chat:send", "notify:message"];
const ALLOWED_RECEIVE = [
  "daemon:addresses", "daemon:offline", "chat:receive", "chat:status",
  "peer:focus", "peer:connected", "peer:disconnected", "call:signal",
];
const ALLOWED_INVOKE = [
  "daemon:info", "address:copy", "identity:getFingerprint", "peers:list", "peer:connect",
  "chat:history", "contacts:list", "contacts:save", "contacts:remove", "call:ice", "call:signal",
  "invite:make", "invite:read", "invite:record", "invite:copy", "diagnostics:copy",
  "turn:status", "turn:set",
];

contextBridge.exposeInMainWorld("secureAPI", {
  send(channel, payload) {
    if (!ALLOWED_SEND.includes(channel)) throw new Error("Canal indisponível.");
    ipcRenderer.send(channel, payload);
  },

  on(channel, callback) {
    if (!ALLOWED_RECEIVE.includes(channel)) throw new Error("Canal indisponível.");
    const handler = (_event, data) => callback(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },

  invoke(channel, payload) {
    if (!ALLOWED_INVOKE.includes(channel)) throw new Error("Canal indisponível.");
    return ipcRenderer.invoke(channel, payload);
  },
});
