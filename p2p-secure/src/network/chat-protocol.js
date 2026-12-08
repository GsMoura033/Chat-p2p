"use strict";

const { randomUUID } = require("node:crypto");

const CHAT_PROTOCOL_ID = "/p2p-secure/chat/2.0.0";
const MAX_TEXT_LENGTH = 4096;
const MAX_FRAME_BYTES = 32 * 1024;
const STREAM_TIMEOUT_MS = 8000;
const STREAM_OPTIONS = { runOnLimitedConnection: true };
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

async function readFrame(stream) {
  const parts = [];
  let length = 0;
  for await (const chunk of stream) {
    const bytes = chunk instanceof Uint8Array ? chunk : chunk.subarray();
    const end = bytes.indexOf(10);
    const part = end === -1 ? bytes : bytes.subarray(0, end);
    length += part.byteLength;
    if (length > MAX_FRAME_BYTES) throw new Error("Mensagem de rede grande demais.");
    parts.push(part);
    if (end !== -1) return JSON.parse(decoder.decode(Buffer.concat(parts, length)));
  }
  throw new Error("Conexão encerrada sem resposta.");
}

async function writeFrame(stream, frame, signal) {
  const data = encoder.encode(JSON.stringify(frame) + "\n");
  if (!stream.send(data)) await stream.onDrain({ signal });
}

async function useStream(stream, signal, operation) {
  const abort = () => stream.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    const result = await operation();
    await stream.close({ signal });
    return result;
  } catch (error) {
    stream.abort(error);
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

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
