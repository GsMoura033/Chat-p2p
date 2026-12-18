"use strict";

const { parentPort } = require("node:worker_threads");
const { DATA_DIR } = require("../config/paths.js");
const { environmentTurn } = require("../config/ice.js");
const { createLibp2pNode, loadPrivateKey } = require("./libp2p-factory.js");
const { createChatProtocol, MAX_TEXT_LENGTH } = require("./chat-protocol.js");
const { registerCallProtocol, sendCallSignal, isDirectConnection } = require("./call-protocol.js");
const { makeCode, readCode } = require("./invite-code.js");
const { PeerManager } = require("./peer-manager.js");
const { generateFingerprint } = require("../identity/fingerprint.js");
const { runRecovery } = require("../persistence/recovery.js");
const { lockProfile } = require("../persistence/profile-lock.js");
const { appendMessage, loadHistory, clearHistoryCache } = require("../persistence/chat-store.js");
const { loadContacts, saveContact, removeContact } = require("../persistence/contact-store.js");

let node;
let unlock;
let stopping = false;
let allowRelayedCalls = false;
const peers = new PeerManager();
const outgoing = new Map();
const invitePeers = new Set();
let inviteKey;
const activeRequests = new Set();

function sendToMain(message) {
  if (parentPort) {
    parentPort.postMessage(message);
  } else if (process.connected) {
    process.send(message);
  }
}

function emit(type, data) {
  sendToMain({ type, data });
}

function daemonInfo() {
  const addrs = node.getMultiaddrs().map(String);
  return {
    peerId: node.peerId.toString(),
    addrs,
    relayConfigured: !!process.env.P2P_RELAY_ADDR?.trim(),
  };
}

const chat = createChatProtocol({
  onPeer(peer) {
    if (peers.add(peer)) emit("peer:connected", { peerId: peer.toString() });
  },
  async onMessage(from, { id, text }) {
    const message = { id, from, text, ts: Date.now(), encrypted: true };
    if (await appendMessage(from, message)) emit("chat:receive", message);
  },
});

async function connect(addr) {
  const { multiaddr } = await import("@multiformats/multiaddr");
  let target;
  try {
    target = multiaddr(addr.trim());
  } catch {
    throw new Error("Cole um endereço multiaddr válido.");
  }

  const peer = target.getComponents().at(-1);
  if (peer?.name !== "p2p" || !peer.value) throw new Error("O endereço deve terminar com o PeerID do contato.");
  if (peer.value === node.peerId.toString()) throw new Error("Este é o seu próprio endereço.");

  const signal = AbortSignal.timeout(10000);
  try {
    const known = peers.getPeerIdObj(peer.value);
    const wantsDirect = !target.getComponents().some(part => part.name === "p2p-circuit");
    const force = wantsDirect && !!getOpenConnection(known) && !getOpenConnection(known, true);
    const connection = await node.dial(target, { signal, force });
    await chat.checkPeer(connection, signal);
    return { ok: true, peerId: connection.remotePeer.toString() };
  } catch (error) {
    if (error.name === "UnsupportedProtocolError") {
      throw new Error("O contato precisa da mesma versão do Chat P2P.");
    }
    if (signal.aborted) throw new Error("O contato não respondeu em 10 segundos.");
    throw new Error("Não foi possível alcançar o contato. Confirme o endereço e a rede.", { cause: error });
  }
}

function getOpenConnection(peer, directOnly = false) {
  if (!peer) return undefined;
  const connections = node.getConnections(peer).filter(conn => conn.status === "open");
  return connections.find(isDirectConnection) ?? (directOnly ? undefined : connections[0]);
}

async function signalCall(peerId, event) {
  const peer = peers.getPeerIdObj(peerId);
  const connection = getOpenConnection(peer, !allowRelayedCalls);
  if (!connection) {
    if (getOpenConnection(peer)) throw new Error("Para ligar, conecte-se pelo endereço direto do contato.");
    throw new Error("O contato está offline.");
  }
  try {
    await sendCallSignal(connection, event);
    return { ok: true };
  } catch (error) {
    if (error.name === "UnsupportedProtocolError") {
      throw new Error("O contato precisa atualizar o Chat P2P para receber chamadas.");
    }
    throw new Error("Não foi possível enviar o sinal da chamada.");
  }
}

async function sendMessage({ to, text, id }, peer) {
  function statusUpdate(status) {
    emit("chat:status", { peerId: to, id, status });
  }

  const ts = Date.now();
  let status = "failed";
  try {
    const connection = getOpenConnection(peer);
    if (!connection) throw new Error("O contato está offline.");
    status = await chat.sendChatMessage(connection, { id, text }, () => statusUpdate("sent"));
  } catch (error) {
    console.warn("[Daemon] Envio interrompido:", error.message);
  }

  try {
    await appendMessage(to, { id, from: "me", text, ts, encrypted: true, status });
  } finally {
    statusUpdate(status);
  }
}

function queueMessage(data) {
  const { to, text, id } = data ?? {};
  if (typeof to !== "string" || typeof id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
      typeof text !== "string" || text.trim().length === 0 || text.length > MAX_TEXT_LENGTH) {
    emit("chat:status", { peerId: to, id, status: "failed" });
    return;
  }

  const peer = peers.getPeerIdObj(to);
  const previous = outgoing.get(to) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => sendMessage(data, peer));
  outgoing.set(to, next);
  return next.finally(() => {
    if (outgoing.get(to) === next) outgoing.delete(to);
  });
}

async function readInvite(code) {
  const invite = await readCode(code);
  if (invite.peerId === node.peerId.toString()) throw new Error("Este código foi gerado neste dispositivo.");
  invitePeers.add(invite.peerId);
  return { invite };
}

async function recordInviteMessage({ peerId, id, text, outgoing, status }) {
  if (!invitePeers.has(peerId) || typeof id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
      typeof text !== "string" || text.length > MAX_TEXT_LENGTH || !text.trim() ||
      (outgoing && !["sent", "delivered", "failed"].includes(status))) {
    throw new Error("Mensagem de convite inválida.");
  }
  const message = { id, text, ts: Date.now(), from: outgoing ? "me" : peerId, encrypted: true };
  if (outgoing) message.status = status;
  return { added: await appendMessage(peerId, message), message };
}

async function requestData(type, data) {
  switch (type) {
    case "peer:connect": return connect(data.addr);
    case "peer:route": {
      const connection = getOpenConnection(peers.getPeerIdObj(data?.peerId));
      return { relayed: !!connection && !isDirectConnection(connection) };
    }
    case "call:signal": return signalCall(data.peerId, data.event);
    case "call:allow-relay":
      allowRelayedCalls = data?.enabled === true;
      return { ok: true };
    case "invite:make":
      inviteKey ??= await loadPrivateKey(DATA_DIR);
      return { code: await makeCode(data, inviteKey) };
    case "invite:read": return readInvite(data.code);
    case "invite:record": return recordInviteMessage(data);
    case "peers:list": return peers.list();
    case "identity:fingerprint": {
      if (!peers.has(data.peerId) && !invitePeers.has(data.peerId)) throw new Error("Conecte-se ao contato para verificar a identidade.");
      return { fingerprint: generateFingerprint(node.peerId.toString(), data.peerId) };
    }
    case "chat:history": return { messages: await loadHistory(data.peerId) };
    case "contacts:list": return Array.from(loadContacts(), ([peerId, { nick }]) => ({ peerId, nick }));
    case "contacts:save":
      saveContact(data.peerId, data.nick);
      return { ok: true };
    case "contacts:remove":
      removeContact(data.peerId);
      return { ok: true };
    default: throw new Error("Comando desconhecido.");
  }
}

async function handleMessage(message) {
  if (message?.type === "daemon:shutdown") {
    stop(0);
    return;
  }
  if (stopping) return;

  if (message?.type === "chat:send") {
    await queueMessage(message.data);
    return;
  }
  if (!message?.reqId) return;

  const { type, reqId, data } = message;
  try {
    const result = await requestData(type, data);
    sendToMain({ type: type + ":response", reqId, data: result });
  } catch (error) {
    console.warn("[Daemon]", type, error.cause?.message ?? error.message);
    sendToMain({ type: type + ":response", reqId, data: { ok: false, error: error.message } });
  }
}

function receive(message) {
  const work = handleMessage(message);
  activeRequests.add(work);
  void work.catch((error) => console.error("[Daemon]", error.message)).finally(() => activeRequests.delete(work));
}

async function start() {
  unlock = await lockProfile(DATA_DIR);
  runRecovery();
  node = await createLibp2pNode();
  await chat.registerProtocol(node);
  try { allowRelayedCalls = !!environmentTurn(process.env); } catch { /* O app relata a configuração inválida. */ }
  await registerCallProtocol(node, (peerId, event) => {
    if (!peers.has(peerId)) throw new Error("Contato indisponível.");
    emit("call:signal", { peerId, event });
  }, () => allowRelayedCalls);

  node.addEventListener("peer:disconnect", ({ detail }) => {
    const peerId = detail.toString();
    if (peers.remove(peerId)) emit("peer:disconnected", { peerId });
  });

  await node.start();
  node.addEventListener("self:peer:update", () => emit("daemon:addresses", daemonInfo()));
  const info = daemonInfo();
  for (const addr of info.addrs) console.log("[Daemon] Ouvindo:", addr);
  emit("daemon:ready", info);
}

async function shutdown(code) {
  if (stopping) return;
  stopping = true;
  try {
    await startup.catch(() => {});
    await node?.stop();
    await Promise.allSettled(activeRequests);
  } finally {
    await clearHistoryCache();
    if (unlock) await unlock();
    process.exit(code);
  }
}

function stop(code) {
  void shutdown(code).catch((error) => {
    console.error("[Daemon]", error.message);
    process.exit(1);
  });
}

process.once("SIGTERM", () => stop(0));
process.once("SIGINT", () => stop(0));
process.once("disconnect", () => stop(0));

if (parentPort) parentPort.on("message", receive);
else process.on("message", receive);

const startup = start();
void startup.catch((error) => {
  console.error("[Daemon] Falha na inicialização:", error);
  emit("daemon:error", { error: error.message });
  stop(1);
});
