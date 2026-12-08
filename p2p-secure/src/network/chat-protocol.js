"use strict";

const { randomUUID } = require("node:crypto");
const { readFrame, writeFrame, useStream } = require("./json-stream.js");

const CHAT_PROTOCOL_ID = "/p2p-secure/chat/2.0.0";
const MAX_TEXT_LENGTH = 4096;
const STREAM_TIMEOUT_MS = 8000;
const STREAM_OPTIONS = { runOnLimitedConnection: true };

function isMessage(frame) {
  return typeof frame?.id === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(frame.id) &&
    typeof frame.text === "string" && frame.text.length <= MAX_TEXT_LENGTH &&
    frame.text.trim().length > 0;
}

function createChatProtocol({ onPeer, onMessage }) {
  async function registerProtocol(node) {
    await node.handle(CHAT_PROTOCOL_ID, async (stream, connection) => {
      const signal = AbortSignal.timeout(STREAM_TIMEOUT_MS);
      try {
        await useStream(stream, signal, async () => {
          const frame = await readFrame(stream);
          if (frame?.type === "hello") {
            onPeer(connection.remotePeer);
            await writeFrame(stream, { type: "ready" }, signal);
            return;
          }
          if (frame?.type !== "message" || !isMessage(frame)) throw new Error("Mensagem inválida.");

          onPeer(connection.remotePeer);
          await onMessage(connection.remotePeer.toString(), frame);
          await writeFrame(stream, { type: "ack", id: frame.id }, signal);
        });
      } catch (error) {
        console.warn("[Chat] Recebimento interrompido:", error.message);
      }
    }, { ...STREAM_OPTIONS, maxInboundStreams: 16, maxOutboundStreams: 16 });
  }

  async function checkPeer(connection, signal) {
    const stream = await connection.newStream(CHAT_PROTOCOL_ID, { ...STREAM_OPTIONS, signal });
    await useStream(stream, signal, async () => {
      await writeFrame(stream, { type: "hello" }, signal);
      if ((await readFrame(stream))?.type !== "ready") throw new Error("Resposta inesperada do peer.");
    });
    onPeer(connection.remotePeer);
  }

  async function sendChatMessage(connection, { id, text }, onSent) {
    const frame = { type: "message", id: id ?? randomUUID(), text };
    if (!isMessage(frame)) throw new Error("Mensagem inválida.");
    const signal = AbortSignal.timeout(STREAM_TIMEOUT_MS);
    const stream = await connection.newStream(CHAT_PROTOCOL_ID, { ...STREAM_OPTIONS, signal });
    let status = "failed";
    try {
      await useStream(stream, signal, async () => {
        await writeFrame(stream, frame, signal);
        status = "sent";
        onSent();
        const response = await readFrame(stream);
        if (response?.type === "ack" && response.id === frame.id) status = "delivered";
      });
    } catch (error) {
      if (status === "failed") throw error;
      console.warn("[Chat] Confirmação interrompida:", error.message);
    }
    return status;
  }

  return { registerProtocol, checkPeer, sendChatMessage };
}

module.exports = { createChatProtocol, MAX_TEXT_LENGTH };
