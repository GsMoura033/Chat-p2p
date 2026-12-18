"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { iceConfiguration, turnServer } = require("../src/config/ice.js");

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
