"use strict";

function turnServer({ urls, username, credential } = {}) {
  if (typeof urls !== "string" || urls.length > 512 ||
      typeof username !== "string" || !username.trim() || username.length > 256 ||
      typeof credential !== "string" || !credential || credential.length > 1024) {
    throw new Error("Informe o endereço, o usuário e a senha do servidor TURN.");
  }
  const addresses = urls.split(",").map(url => url.trim());
  if (!addresses.every(url => /^turns?:[^/\s?@#]+(?:\?transport=(?:udp|tcp))?$/i.test(url))) {
    throw new Error("Use endereços turn: ou turns: válidos.");
  }
  return { urls: addresses, username: username.trim(), credential };
}

function environmentTurn(env) {
  if (!env.P2P_TURN_URL && !env.P2P_TURN_USERNAME && !env.P2P_TURN_PASSWORD) return null;
  return turnServer({
    urls: env.P2P_TURN_URL,
    username: env.P2P_TURN_USERNAME,
    credential: env.P2P_TURN_PASSWORD,
  });
}

function iceConfiguration(env = process.env, defaultStun = "", turn = environmentTurn(env)) {
  const value = env.P2P_STUN_URL ?? defaultStun;
  const urls = value.trim() ? value.split(",").map(url => url.trim()) : [];
  if (!urls.every(url => /^stuns?:[^/\s?@#]+$/i.test(url))) {
    throw new Error("P2P_STUN_URL precisa conter endereços STUN válidos.");
  }
  const iceServers = urls.length ? [{ urls }] : [];
  if (turn) iceServers.push(turn);
  return { iceServers };
}

function udpPortRange(value) {
  if (!value?.trim()) return undefined;
  const match = /^(\d{1,5})-(\d{1,5})$/.exec(value.trim());
  const min = Number(match?.[1]);
  const max = Number(match?.[2]);
  if (!match || min < 1024 || max > 65535 || min > max) {
    throw new Error("P2P_WEBRTC_UDP_RANGE deve indicar uma faixa entre 1024 e 65535, como 50060-50079.");
  }
  return { min, max };
}

module.exports = { iceConfiguration, environmentTurn, turnServer, udpPortRange };
