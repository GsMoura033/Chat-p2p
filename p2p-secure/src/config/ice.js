"use strict";

function iceConfiguration(env = process.env, defaultStun = "") {
  const value = env.P2P_STUN_URL ?? defaultStun;
  const urls = value.trim() ? value.split(",").map(url => url.trim()) : [];
  if (!urls.every(url => /^stuns?:[^/\s?@#]+$/i.test(url))) {
    throw new Error("P2P_STUN_URL precisa conter endereços STUN válidos.");
  }
  return { iceServers: urls.length ? [{ urls }] : [] };
}

module.exports = { iceConfiguration };
