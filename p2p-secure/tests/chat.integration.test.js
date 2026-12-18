"use strict";

const assert = require("node:assert/strict");
const { fork, spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const { mkdtemp, mkdir, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { deriveMasterKey, deriveFileKey, encryptWithKey } = require("../src/crypto/storage.js");

const daemon = path.join(__dirname, "../src/network/node.js");
const relay = path.join(__dirname, "../src/network/relay.js");

async function directory(t) {
  const root = await mkdtemp(path.join(tmpdir(), "p2p-chat-test-"));
  const cleanups = [];
  t.after(async () => {
    await Promise.all(cleanups.map(cleanup => cleanup()));
    await rm(root, { recursive: true, force: true });
  });
  return { root, cleanups };
}

function stopped(child) {
  const result = new Promise((resolve) => child.once("exit", resolve));
  return async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await result;
  };
}

async function peer(cleanups, profile, relayAddr = "") {
  const child = fork(daemon, [], {
    env: { ...process.env, P2P_DATA_DIR: profile, P2P_RELAY_ADDR: relayAddr },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  const stop = stopped(child);
  cleanups.push(stop);
  const listeners = new Set();
  const messages = [];

  child.on("message", message => {
    messages.push(message);
    for (const listener of listeners) listener(message);
  });

  function next(type, match = () => true) {
    const matches = message => message.type === type && match(message.data, message);
    const existing = messages.find(matches);
    if (existing) return Promise.resolve(existing.data);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("Resposta ausente: " + type)), 12000);
      const onExit = (code) => finish(new Error("Daemon encerrou (" + code + "): " + type));
      const listener = (message) => {
        if (matches(message)) finish(null, message.data);
        else if (message.type === "daemon:error") finish(new Error(message.data.error));
      };
      function finish(error, data) {
        clearTimeout(timer);
        listeners.delete(listener);
        child.off("exit", onExit);
        if (error) reject(error);
        else resolve(data);
      }
      child.once("exit", onExit);
      listeners.add(listener);
    });
  }

  const info = await next("daemon:ready");
  const direct = info.addrs.find(addr => addr.startsWith("/ip4/127.0.0.1/") && !addr.includes("/ws/"));
  const request = (type, data) => {
    const reqId = randomUUID();
    child.send({ type, reqId, data });
    return next(type + ":response", (_, message) => message.reqId === reqId);
  };
  const send = (to, text, id = randomUUID()) => {
    child.send({ type: "chat:send", data: { to, text, id } });
    return id;
  };

  return { info, direct, request, send, next, stop, messages };
}

function status(peer, id, expected) {
  return peer.next("chat:status", data => data.id === id && data.status === expected);
}

async function legacyHistory(profile, peerId) {
  const chats = path.join(profile, "chats");
  await mkdir(chats, { recursive: true });
  const secret = randomBytes(32);
  const fileId = randomUUID();
  const { masterKey, salt } = await deriveMasterKey(secret.toString("hex"));
  const key = await deriveFileKey(masterKey, fileId);
  const message = { from: peerId, text: "mensagem da versão anterior", ts: 1, encrypted: false };
  const { nonce, ciphertext } = await encryptWithKey(Buffer.from(JSON.stringify([message])), key);
  const base = path.join(chats, peerId.slice(-16));
  await Promise.all([
    writeFile(path.join(profile, "device.key"), secret),
    writeFile(base + ".meta", JSON.stringify({ fileId, salt: Buffer.from(salt).toString("hex") })),
    writeFile(base + ".enc", JSON.stringify({ nonce: nonce.toString("hex"), ciphertext: ciphertext.toString("hex") })),
  ]);
  return message;
}

test("conversa direta com confirmação, histórico antigo e reconexão", { timeout: 35000 }, async t => {
  const { root, cleanups } = await directory(t);
  const leftProfile = path.join(root, "a");
  const rightProfile = path.join(root, "b");
  const right = await peer(cleanups, rightProfile);
  const oldMessage = await legacyHistory(leftProfile, right.info.peerId);
  let left = await peer(cleanups, leftProfile);
  const originalPeerId = left.info.peerId;

  assert.equal((await left.request("peer:connect", { addr: "inválido" })).ok, false);
  assert.equal((await left.request("peer:connect", { addr: left.direct })).ok, false);
  assert.equal((await left.request("peer:connect", { addr: right.direct })).peerId, right.info.peerId);
  await right.next("peer:connected", data => data.peerId === originalPeerId);

  const iceOffer = {
    kind: "offer",
    id: randomUUID(),
    expires: Date.now() + 60000,
    sdp: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n",
  };
  const { code } = await left.request("invite:make", iceOffer);
  const verified = await right.request("invite:read", { code });
  assert.equal(verified.invite.peerId, originalPeerId);
  assert.equal(verified.invite.sdp, iceOffer.sdp);
  assert.match((await left.request("invite:read", { code })).error, /neste dispositivo/);
  const altered = JSON.parse(Buffer.from(code.slice(5), "base64url").toString("utf8"));
  altered.expires += 10;
  const forged = "p2p1_" + Buffer.from(JSON.stringify(altered)).toString("base64url");
  assert.match((await right.request("invite:read", { code: forged })).error, /assinatura/);
  assert.match((await left.request("invite:make", { ...iceOffer, expires: Date.now() - 1 })).error, /expirou/);

  const callId = randomUUID();
  const invite = { type: "invite", id: callId, mode: "video" };
  assert.deepEqual(await left.request("call:signal", { peerId: right.info.peerId, event: invite }), { ok: true });
  assert.deepEqual(await right.next("call:signal"), { peerId: originalPeerId, event: invite });

  const accept = { type: "accept", id: callId };
  assert.deepEqual(await right.request("call:signal", { peerId: originalPeerId, event: accept }), { ok: true });
  assert.deepEqual(await left.next("call:signal"), { peerId: right.info.peerId, event: accept });

  const [leftFingerprint, rightFingerprint] = await Promise.all([
    left.request("identity:fingerprint", { peerId: right.info.peerId }),
    right.request("identity:fingerprint", { peerId: originalPeerId }),
  ]);
  assert.equal(leftFingerprint.fingerprint, rightFingerprint.fingerprint);
  assert.match(leftFingerprint.fingerprint, /^(?:[0-9A-F]{5} ){5}[0-9A-F]{5}$/);

  const texts = ["Olá do primeiro aparelho 👋", "mensagem 2\ncom quebra", "\u0000".repeat(4096)];
  const ids = texts.map(text => left.send(right.info.peerId, text));
  const reply = right.send(originalPeerId, "Resposta imediata");

  const received = await Promise.all(ids.map(id => right.next("chat:receive", data => data.id === id)));
  assert.deepEqual(received.map(message => message.text), texts);
  assert.ok(received.every(message => message.encrypted));
  await Promise.all(ids.map(id => status(left, id, "delivered")));
  await status(right, reply, "delivered");
  left.send(right.info.peerId, texts[0], ids[0]);
  const afterDuplicate = left.send(right.info.peerId, "Depois da duplicata");
  await status(left, afterDuplicate, "delivered");
  assert.equal(right.messages.filter(message => message.type === "chat:receive" && message.data.id === ids[0]).length, 1);
  assert.deepEqual((await left.request("contacts:save", { peerId: right.info.peerId, nick: "  Amigo  " })), { ok: true });
  await left.stop();
  await right.next("peer:disconnected", data => data.peerId === originalPeerId);
  const offline = right.send(originalPeerId, "Fora da rede");
  await status(right, offline, "failed");

  left = await peer(cleanups, leftProfile);
  assert.equal(left.info.peerId, originalPeerId);
  const { messages } = await left.request("chat:history", { peerId: right.info.peerId });
  assert.deepEqual(messages[0], oldMessage);
  assert.equal(messages.length, 6);
  assert.deepEqual(await left.request("contacts:list"), [{ peerId: right.info.peerId, nick: "Amigo" }]);
  const websocket = right.info.addrs.find(addr => addr.startsWith("/ip4/127.0.0.1/") && addr.includes("/ws/"));
  assert.equal((await left.request("peer:connect", { addr: websocket })).ok, true);
  const reconnected = right.send(originalPeerId, "Depois de reconectar");
  await status(right, reconnected, "delivered");
  await left.next("chat:receive", data => data.id === reconnected);
});

test("conversa por Circuit Relay v2 sem listar o relay como contato", { timeout: 35000 }, async t => {
  const { root, cleanups } = await directory(t);
  const server = spawn(process.execPath, [relay], {
    env: { ...process.env, P2P_DATA_DIR: path.join(root, "server"), P2P_RELAY_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  cleanups.push(stopped(server));
  const relayAddr = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Relay indisponível")), 8000);
    let output = "";
    server.stdout.on("data", chunk => {
      output += chunk.toString();
      const match = output.match(/P2P_RELAY_ADDR=(\/ip4\/127\.0\.0\.1\/[^\n]+)\n/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });

  const [left, right] = await Promise.all([
    peer(cleanups, path.join(root, "a")),
    peer(cleanups, path.join(root, "b"), relayAddr),
  ]);
  const incompatible = await left.request("peer:connect", { addr: relayAddr });
  assert.match(incompatible.error, /mesma versão/);
  const viaRelay = right.info.addrs.find(addr => addr.startsWith(relayAddr + "/p2p-circuit/"));
  assert.ok(viaRelay, JSON.stringify(right.info));
  assert.equal((await left.request("peer:connect", { addr: viaRelay })).peerId, right.info.peerId);
  await right.next("peer:connected", data => data.peerId === left.info.peerId);
  const id = left.send(right.info.peerId, "Mensagem via relay");
  await status(left, id, "delivered");
  assert.equal((await right.next("chat:receive", data => data.id === id)).text, "Mensagem via relay");
  assert.deepEqual((await left.request("peers:list")).map(peer => peer.peerId), [right.info.peerId]);
  assert.deepEqual((await right.request("peers:list")).map(peer => peer.peerId), [left.info.peerId]);
  const invite = { type: "invite", id: randomUUID(), mode: "audio" };
  const blocked = await left.request("call:signal", { peerId: right.info.peerId, event: invite });
  assert.match(blocked.error, /endereço direto/);
  assert.deepEqual(await left.request("peer:route", { peerId: right.info.peerId }), { relayed: true });

  // O endereço direto deve abrir outra conexão, mesmo com um relay já aberto.
  assert.equal((await left.request("peer:connect", { addr: right.direct })).ok, true);
  assert.deepEqual(await left.request("peer:route", { peerId: right.info.peerId }), { relayed: false });
  assert.deepEqual(await left.request("call:signal", { peerId: right.info.peerId, event: invite }), { ok: true });
  assert.deepEqual(await right.next("call:signal"), { peerId: left.info.peerId, event: invite });

  // O relay também pode transportar sinalização quando os dois lados ativam TURN.
  const caller = await peer(cleanups, path.join(root, "c"));
  assert.equal((await caller.request("peer:connect", { addr: viaRelay })).ok, true);
  await right.next("peer:connected", data => data.peerId === caller.info.peerId);
  assert.deepEqual(await caller.request("call:allow-relay", { enabled: true }), { ok: true });
  assert.equal((await caller.request("call:signal", { peerId: right.info.peerId, event: invite })).ok, false);
  assert.deepEqual(await right.request("call:allow-relay", { enabled: true }), { ok: true });
  assert.deepEqual(await caller.request("call:signal", { peerId: right.info.peerId, event: invite }), { ok: true });
  assert.deepEqual(await right.next("call:signal", data => data.peerId === caller.info.peerId), {
    peerId: caller.info.peerId,
    event: invite,
  });
});
