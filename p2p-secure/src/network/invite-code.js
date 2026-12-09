"use strict";

const PREFIX = "p2p1_";
const LIFETIME_MS = 10 * 60 * 1000;
const MAX_CODE_LENGTH = 32000;

function checkedFields(data) {
  const { kind, id, expires, sdp, offerHash } = data ?? {};
  if (!["offer", "answer"].includes(kind) ||
      typeof id !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(id) ||
      !Number.isSafeInteger(expires) || expires <= 0 ||
      typeof sdp !== "string" || sdp.length > 16000 || !sdp.startsWith("v=0\r\n") ||
      !/^m=application .+ UDP\/DTLS\/SCTP webrtc-datachannel\r$/m.test(sdp) ||
      /^m=(?!application )/m.test(sdp) || /^a=candidate:.* typ relay(?: |\r)/m.test(sdp) ||
      (kind === "answer" ? !/^[a-f\d]{64}$/.test(offerHash) : offerHash !== undefined)) {
    throw new Error("Código de conexão inválido.");
  }
  return { kind, id, expires, sdp, offerHash };
}

function signatureInput(data) {
  return Buffer.from(JSON.stringify([
    "p2p-secure-chat/invite/1", data.kind, data.id, data.expires, data.sdp, data.offerHash ?? null,
  ]));
}

async function makeCode(data, privateKey) {
  const fields = checkedFields(data);
  // O prazo é medido pelo dispositivo que criou o convite.
  // A resposta preserva esse valor, mesmo que o relógio do outro lado esteja diferente.
  if (fields.kind === "offer") {
    const now = Date.now();
    if (fields.expires <= now) throw new Error("O código expirou. Gere um novo convite.");
    if (fields.expires > now + LIFETIME_MS + 60000) throw new Error("Prazo do convite inválido.");
  }
  const { publicKeyToProtobuf } = await import("@libp2p/crypto/keys");
  const code = PREFIX + Buffer.from(JSON.stringify({
    ...fields,
    publicKey: Buffer.from(publicKeyToProtobuf(privateKey.publicKey)).toString("base64url"),
    signature: Buffer.from(await privateKey.sign(signatureInput(fields))).toString("base64url"),
  })).toString("base64url");
  if (code.length > MAX_CODE_LENGTH) throw new Error("O código de conexão ficou muito grande.");
  return code;
}

async function readCode(code) {
  if (typeof code !== "string" || code.length > MAX_CODE_LENGTH ||
      !/^p2p1_[A-Za-z0-9_-]+$/.test(code)) throw new Error("Cole um código completo do Chat P2P.");
  let data;
  try {
    data = JSON.parse(Buffer.from(code.slice(PREFIX.length), "base64url").toString("utf8"));
  } catch {
    throw new Error("Código de conexão inválido.");
  }
  const fields = checkedFields(data);
  const { publicKeyFromProtobuf } = await import("@libp2p/crypto/keys");
  const { peerIdFromPublicKey } = await import("@libp2p/peer-id");
  let peerId;
  try {
    if (typeof data.publicKey !== "string" || data.publicKey.length > 64 ||
        typeof data.signature !== "string" || data.signature.length !== 86) throw new Error();
    const key = publicKeyFromProtobuf(Buffer.from(data.publicKey, "base64url"));
    if (key.type !== "Ed25519" || !await key.verify(signatureInput(fields), Buffer.from(data.signature, "base64url"))) {
      throw new Error();
    }
    peerId = peerIdFromPublicKey(key).toString();
  } catch {
    throw new Error("A assinatura do código é inválida.");
  }
  return { ...fields, peerId };
}

module.exports = { makeCode, readCode };
