"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DATA_DIR } = require("../config/paths.js");
const { deriveMasterKey, deriveFileKey, encryptWithKey, decryptWithKey } = require("../crypto/storage.js");
const { zeroize } = require("../crypto/memory.js");
const { atomicWrite } = require("./atomic-write.js");
const { readDeviceSecret, createDeviceSecret } = require("./device-secret.js");

const CHATS_DIR = path.join(DATA_DIR, "chats");
const MAX_MESSAGES = 500;
const cache = new Map();
const pending = new Map();

function chatFiles(peerId) {
  // Manter os nomes usados pela versão 0.1 para ler os históricos existentes.
  if (!/^[a-zA-Z0-9]{16,128}$/.test(peerId)) throw new Error("PeerID inválido.");
  const base = path.join(CHATS_DIR, peerId.slice(-16));
  return { chat: base + ".enc", meta: base + ".meta" };
}

function inOrder(peerId, action) {
  const previous = pending.get(peerId) ?? Promise.resolve();
  const operation = previous.catch(() => {}).then(action);
  pending.set(peerId, operation);
  return operation.finally(() => {
    if (pending.get(peerId) === operation) pending.delete(peerId);
  });
}

async function keyFor(meta, deviceSecret) {
  try {
    const { masterKey, salt } = await deriveMasterKey(
      deviceSecret.toString("hex"),
      meta ? Buffer.from(meta.salt, "hex") : null,
    );
    try {
      const fileId = meta?.fileId ?? randomUUID();
      const key = await deriveFileKey(masterKey, fileId);
      return { key, meta: { fileId, salt: Buffer.from(salt).toString("hex") } };
    } finally {
      zeroize(masterKey);
    }
  } finally {
    zeroize(deviceSecret);
  }
}

async function openHistory(peerId, files) {
  if (cache.has(peerId)) return cache.get(peerId);
  if (!fs.existsSync(files.chat)) return { messages: [], key: null };

  const encrypted = JSON.parse(fs.readFileSync(files.chat, "utf8"));
  // Arquivos novos guardam a chave derivável e o conteúdo no mesmo envelope.
  const meta = encrypted.meta ?? JSON.parse(fs.readFileSync(files.meta, "utf8"));
  const { key } = await keyFor(meta, readDeviceSecret());
  try {
    const plain = await decryptWithKey(
      Buffer.from(encrypted.ciphertext, "hex"),
      Buffer.from(encrypted.nonce, "hex"),
      key,
    );
    try {
      const messages = JSON.parse(plain.toString("utf8"));
      if (!Array.isArray(messages)) throw new Error("Histórico inválido.");
      const history = { messages, key, meta };
      cache.set(peerId, history);
      return history;
    } finally {
      zeroize(plain);
    }
  } catch (error) {
    zeroize(key);
    throw error;
  }
}

function loadHistory(peerId) {
  return inOrder(peerId, async () => (await openHistory(peerId, chatFiles(peerId))).messages);
}

function appendMessage(peerId, message) {
  return inOrder(peerId, async () => {
    const files = chatFiles(peerId);
    const history = await openHistory(peerId, files);
    if (message.id && history.messages.some(item => item.id === message.id && item.from === message.from)) {
      return false;
    }

    const { key, meta } = history.key ? history : await keyFor(null, createDeviceSecret());
    const messages = [...history.messages.slice(1 - MAX_MESSAGES), message];
    const plain = Buffer.from(JSON.stringify(messages), "utf8");
    try {
      const { nonce, ciphertext } = await encryptWithKey(plain, key);
      fs.mkdirSync(CHATS_DIR, { recursive: true, mode: 0o700 });
      atomicWrite(files.chat, JSON.stringify({
        meta,
        nonce: nonce.toString("hex"),
        ciphertext: ciphertext.toString("hex"),
      }));
      cache.set(peerId, { messages, key, meta });
      return true;
    } catch (error) {
      if (!history.key) zeroize(key);
      throw error;
    } finally {
      zeroize(plain);
    }
  });
}

async function clearHistoryCache() {
  await Promise.allSettled(pending.values());
  for (const history of cache.values()) zeroize(history.key);
  cache.clear();
}

module.exports = { loadHistory, appendMessage, clearHistoryCache };
