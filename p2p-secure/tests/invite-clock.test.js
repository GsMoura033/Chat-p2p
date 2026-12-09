"use strict";

const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { test } = require("node:test");
const { makeCode, readCode } = require("../src/network/invite-code.js");

test("troca convites assinados com dez minutos de diferença entre os relógios", async t => {
  const { generateKeyPair } = await import("@libp2p/crypto/keys");
  const { peerIdFromPrivateKey } = await import("@libp2p/peer-id");
  const sender = await generateKeyPair("Ed25519");
  const receiver = await generateKeyPair("Ed25519");
  const now = Date.now();
  const minutes = 10 * 60 * 1000;
  const timer = t.mock.method(Date, "now", () => now);
  const sdp = "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";

  for (const difference of [-minutes, minutes]) {
    timer.mock.mockImplementation(() => now);
    const id = randomUUID();
    const expires = now + minutes;
    const offer = await makeCode({ kind: "offer", id, expires, sdp }, sender);
    const offerHash = createHash("sha256").update(offer).digest("hex");

    timer.mock.mockImplementation(() => now + difference);
    const received = await readCode(offer);
    assert.equal(received.peerId, peerIdFromPrivateKey(sender).toString());
    assert.equal(received.expires, expires);
    const answer = await makeCode({ kind: "answer", id, expires: received.expires, sdp, offerHash }, receiver);

    timer.mock.mockImplementation(() => now);
    const reply = await readCode(answer);
    assert.equal(reply.peerId, peerIdFromPrivateKey(receiver).toString());
    assert.equal(reply.offerHash, offerHash);
    assert.equal(reply.expires, expires);
  }
});
