"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { iceConfiguration, turnServer, udpPortRange } = require("../src/config/ice.js");

test("a faixa UDP fixa é opcional e valida os limites", () => {
  assert.equal(udpPortRange(undefined), undefined);
  assert.deepEqual(udpPortRange("50060-50079"), { min: 50060, max: 50079 });
  for (const invalid of ["80-90", "50079-50060", "50060-65536", "50060"]) {
    assert.throws(() => udpPortRange(invalid), /P2P_WEBRTC_UDP_RANGE/);
  }
});

test("TURN é opcional e mantém os candidatos diretos disponíveis", () => {
  const stun = "stun:stun.example.com:3478";
  assert.deepEqual(iceConfiguration({}, stun), { iceServers: [{ urls: [stun] }] });
  const env = {
    P2P_TURN_URL: "turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:5349",
    P2P_TURN_USERNAME: "teste",
    P2P_TURN_PASSWORD: "senha de teste",
  };
  assert.deepEqual(iceConfiguration(env, stun), {
    iceServers: [
      { urls: [stun] },
      {
        urls: ["turn:turn.example.com:3478?transport=tcp", "turns:turn.example.com:5349"],
        username: "teste",
        credential: "senha de teste",
      },
    ],
  });
  assert.deepEqual(iceConfiguration(env, stun, null), { iceServers: [{ urls: [stun] }] });
  assert.throws(() => iceConfiguration({ P2P_TURN_URL: env.P2P_TURN_URL }, stun), /Informe o endereço/);
  assert.throws(() => turnServer({ urls: "turn:user@turn.example.com", username: "teste", credential: "senha" }), /válidos/);
});
