"use strict";
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { _electron } = require(process.env.P2P_PLAYWRIGHT);
const fixtures = mkdtempSync(path.join(tmpdir(), "chat-p2p-"));
const launched = [];

async function peer(name) {
  const app = await _electron.launch({
    executablePath: process.env.P2P_ELECTRON,
    args: [...(process.env.P2P_SOURCE ? [process.env.P2P_SOURCE] : []), "--use-fake-device-for-media-stream"],
    env: { ...process.env,
      P2P_DATA_DIR: path.join(fixtures, name, "profile"),
      XDG_CACHE_HOME: path.join(fixtures, name, "cache"),
      XDG_CONFIG_HOME: path.join(fixtures, name, "config"),
      P2P_STUN_URL: "", P2P_RELAY_ADDR: "" },
  });
  launched.push(app);
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByText("Rede P2P ativa").waitFor();
  await page.evaluate(() => {
    window.RTCPeerConnection = class extends window.RTCPeerConnection {
      constructor(...args) {
        super(...args);
        window.latestTestConnection = this;
      }
    };
  });
  const dialog = page.locator("#invite-dialog");
  await page.getByRole("button", { name: "Nova conversa" }).click();
  return {
    page, dialog,
    async copy(label) {
      await dialog.getByRole("button", { name: label, exact: true }).click();
      return app.evaluate(({ clipboard }) => clipboard.readText());
    },
    async use(code) {
      await dialog.locator("#invite-input").fill(code);
      await dialog.getByRole("button", { name: "Usar código" }).click();
    },
  };
}
async function media(page, kind) {
  await page.getByText("Em chamada", { exact: true }).waitFor();
  await page.waitForFunction(async () => {
    const stats = await window.latestTestConnection.getStats();
    return [...stats.values()].some(row => row.type === "inbound-rtp" && row.kind === "audio" && row.bytesReceived > 0);
  });
  if (kind === "video") await page.waitForFunction(() => document.getElementById("call-remote").videoWidth > 0);
}
async function test(name, manual, exchangeMs) {
  const [a, b] = await Promise.all([peer(name + "-a"), peer(name + "-b")]);
  await a.dialog.getByRole("button", { name: "Gerar convite" }).click();
  await b.use(await a.copy("Copiar convite"));
  const answer = await b.copy("Copiar resposta");
  await new Promise(resolve => setTimeout(resolve, exchangeMs));
  await b.dialog.getByText("Código copiado.", { exact: true }).waitFor();
  if (name === "incoming") {
    await b.page.evaluate(() => {
      const pc = window.latestTestConnection;
      const getStats = pc.getStats.bind(pc);
      pc.getStats = async () => {
        const stats = new Map(await getStats());
        stats.set("simulated-incoming", { id: "simulated-incoming", type: "candidate-pair", requestsReceived: 1 });
        return stats;
      };
    });
    await b.dialog.getByText("Conectando…", { exact: true }).waitFor();
    await b.dialog.getByRole("button", { name: "Iniciar tentativa direta" }).waitFor({ state: "hidden" });
  }
  if (manual) await b.dialog.getByRole("button", { name: "Iniciar tentativa direta" }).click();
  await a.use(answer);
  await Promise.all([a, b].map(peer => peer.dialog.waitFor({ state: "hidden" })));

  await a.page.locator("#message-input").fill("Texto de teste");
  await a.page.locator("#btn-send").click();
  await b.page.getByText("Texto de teste").waitFor();
  await a.page.locator(".outgoing .msg-status.delivered").waitFor();

  for (const kind of ["audio", "video"]) {
    await a.page.locator("#btn-call-" + kind).click();
    await b.page.locator("#btn-call-accept").click();
    await Promise.all([a, b].map(peer => media(peer.page, kind)));
    await a.page.locator("#btn-call-end").click();
    await b.page.locator("#call-panel").waitFor({ state: "hidden" });
  }
  console.log(name + ": texto confirmado, voz e vídeo, espera de " + exchangeMs / 1000 + " s.");
}
const mode = process.argv[2];
test(mode, mode === "manual", mode === "automatic" ? 35000 : 1000).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => Promise.allSettled(launched.map(app => app.close())));
