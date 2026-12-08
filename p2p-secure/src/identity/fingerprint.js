"use strict";

const { createHash } = require("node:crypto");

function generateFingerprint(peerIdA, peerIdB) {
  const peers = [peerIdA, peerIdB].sort();
  const digest = createHash("sha256")
    .update(JSON.stringify(["p2p-secure-chat/fingerprint/2", ...peers]))
    .digest("hex")
    .slice(0, 30)
    .toUpperCase();
  return digest.match(/.{5}/g).join(" ");
}

module.exports = { generateFingerprint };
