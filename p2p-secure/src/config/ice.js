"use strict";

function iceConfiguration(env = process.env) {
  const urls = env.P2P_STUN_URL?.trim() ? env.P2P_STUN_URL.split(",").map(url => url.trim()) : [];
  if (!urls.every(url => /^stuns?:[^/\s?@#]+$/i.test(url))) {
    throw new Error("P2P_STUN_URL precisa conter endereços STUN válidos.");
  }
  return { iceServers: urls.length ? [{ urls }] : [] };
}

module.exports = { iceConfiguration };
