"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

test("mantém as verificações ICE da tentativa com falha e omite dados privados", async t => {
  const window = {};
  const source = readFileSync(require.resolve("../src/ui/diagnostics.js"), "utf8");
  runInNewContext(source, { window, performance, setInterval, clearInterval });
  const diagnostics = window.createDiagnostics();
  const attempt = diagnostics.start("invite", "answer", "12345678-1abc-4def-8abc-123456789abc");
  t.after(() => attempt.finish("Fim do teste"));

  const pc = new EventTarget();
  pc.connectionState = "connecting";
  pc.localDescription = { sdp: "a=candidate:1 1 UDP 124 192.0.2.10 40000 typ host\r\na=ice-pwd:senha-secreta\r\n" };
  pc.remoteDescription = { sdp: "a=candidate:2 1 udp 123 2001:db8::1 40001 typ srflx\r\n" };
  pc.getStats = async () => new Map([
    ["local-privado", { type: "local-candidate", candidateType: "host", protocol: "udp", address: "192.0.2.10" }],
    ["remoto-privado", { type: "remote-candidate", candidateType: "srflx", protocol: "udp", address: "2001:db8::1" }],
    ["par-privado", {
      id: "par-privado", type: "candidate-pair", state: "in-progress",
      localCandidateId: "local-privado", remoteCandidateId: "remoto-privado",
      requestsSent: 120, requestsReceived: 1, responsesReceived: 0, responsesSent: 1,
    }],
  ]);
  attempt.attach(pc);
  pc.dispatchEvent(Object.assign(new Event("icecandidateerror"), {
    errorCode: 701, errorText: "erro-privado", url: "stun:servidor-privado",
  }));
  pc.connectionState = "failed";
  pc.dispatchEvent(new Event("connectionstatechange"));
  attempt.finish("WebRTC falhou");
  pc.connectionState = "closed";
  pc.localDescription = pc.remoteDescription = null;
  pc.getStats = async () => new Map();
  const report = await diagnostics.report();

  assert.match(report, /Convite · teste 12345678 · respondeu ao convite/);
  assert.match(report, /Candidatos ICE locais: host\/udp × 1/);
  assert.match(report, /Candidatos ICE remotos: srflx\/udp × 1/);
  assert.match(report, /701 × 1/);
  assert.match(report, /host\/udp → srflx\/udp \| in-progress \| verificações enviadas: 120 \| recebidas: 1 \| respostas recebidas: 0 \| enviadas: 1/);
  assert.match(report, /WebRTC: failed/);
  assert.match(report, /WebRTC falhou/);
  assert.doesNotMatch(report, /192\.0\.2\.10|2001:db8|4000[01]|ice-pwd|senha-secreta|privado|1abc-4def/);
});
