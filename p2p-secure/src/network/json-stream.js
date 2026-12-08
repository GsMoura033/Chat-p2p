"use strict";

const MAX_FRAME_BYTES = 32 * 1024;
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

module.exports = { readFrame, writeFrame, useStream };
