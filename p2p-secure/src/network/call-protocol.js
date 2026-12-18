"use strict";

const { readFrame, writeFrame, useStream } = require("./json-stream.js");

const PROTOCOL = "/p2p-secure/call/1.0.0";
const TIMEOUT_MS = 8000;
const MAX_SDP_LENGTH = 16000;
const CONTROL_TYPES = new Set(["accept", "decline", "busy", "end"]);

function parseSignal(frame) {
  if (typeof frame?.id !== "string" ||
      !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(frame.id)) {
    throw new Error("Identificador de chamada inválido.");
  }

  const { id, type } = frame;
  if (type === "invite" && (frame.mode === "audio" || frame.mode === "video")) {
    return { id, type, mode: frame.mode };
  }
  if ((type === "offer" || type === "answer") && typeof frame.sdp === "string" &&
      frame.sdp.startsWith("v=0\r\n") && frame.sdp.length <= MAX_SDP_LENGTH &&
      Buffer.byteLength(JSON.stringify(frame.sdp)) <= 30 * 1024) {
    return { id, type, sdp: frame.sdp };
  }
  if (CONTROL_TYPES.has(type)) return { id, type };
  throw new Error("Sinal de chamada inválido.");
}

async function registerCallProtocol(node, onSignal, allowRelayedCalls) {
  await node.handle(PROTOCOL, async (stream, connection) => {
    if (!isDirectConnection(connection) && !allowRelayedCalls()) {
      stream.abort(new Error("O contato precisa ativar o TURN para chamadas por relay."));
      return;
    }
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      await useStream(stream, signal, async () => {
        const frame = parseSignal(await readFrame(stream));
        onSignal(connection.remotePeer.toString(), frame);
        await writeFrame(stream, { id: frame.id, ack: frame.type }, signal);
      });
    } catch {
      // O stream já foi interrompido. SDP pode conter endereços privados.
    }
  }, { maxInboundStreams: 4, maxOutboundStreams: 4, runOnLimitedConnection: true });
}

async function sendCallSignal(connection, event) {
  const frame = parseSignal(event);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const stream = await connection.newStream(PROTOCOL, { signal, runOnLimitedConnection: true });
  await useStream(stream, signal, async () => {
    await writeFrame(stream, frame, signal);
    const reply = await readFrame(stream);
    if (reply?.id !== frame.id || reply.ack !== frame.type) {
      throw new Error("O contato não confirmou o sinal da chamada.");
    }
  });
}

function isDirectConnection(connection) {
  return connection.limits == null && !connection.remoteAddr.getComponents().some(part => part.name === "p2p-circuit");
}

module.exports = { registerCallProtocol, sendCallSignal, isDirectConnection };
