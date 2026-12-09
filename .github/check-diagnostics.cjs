"use strict";
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { _electron } = require(process.env.P2P_PLAYWRIGHT);
const profile = mkdtempSync(path.join(tmpdir(), "chat-p2p-test-"));

async function check() {
  const app = await _electron.launch({
    executablePath: process.env.P2P_ELECTRON,
    args: process.env.P2P_SOURCE ? [process.env.P2P_SOURCE] : [],
    env: { ...process.env, P2P_DATA_DIR: profile, P2P_STUN_URL: "", P2P_RELAY_ADDR: "" },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const invite = page.locator("#invite-dialog");
    const diagnostics = page.locator("#diagnostics-dialog");
    const report = diagnostics.locator("#diagnostics-report");
    const feedback = diagnostics.locator("#diagnostics-feedback");
    const open = async scope => {
      await scope.getByRole("button", { name: "Ver diagnóstico" }).click();
      await diagnostics.locator("#btn-copy-diagnostics:enabled").waitFor();
    };
    const close = () => diagnostics.getByRole("button", { name: "Fechar diagnóstico" }).click();
    const copy = () => diagnostics.getByRole("button", { name: "Copiar diagnóstico" }).click();

    await page.getByText("Rede P2P ativa").waitFor();
    await open(page.locator("#sidebar"));
    assert.match(await report.inputValue(), /Nenhuma tentativa WebRTC/);
    await close();
    await page.getByRole("button", { name: "Nova conversa" }).click();
    await page.getByRole("button", { name: "Gerar convite" }).click();
    await invite.getByRole("button", { name: "Copiar convite" }).waitFor();
    await open(invite);
    const displayed = await report.inputValue();
    assert.match(displayed, /Convite · teste [0-9a-f]{8}/);
    assert.match(displayed, /Convite pronto para copiar/);
    assert.doesNotMatch(displayed, /p2p1_|a=ice-pwd/);
    await copy();
    await feedback.getByText("Diagnóstico copiado.").waitFor();
    const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.ok(clipboard.startsWith("Diagnóstico Chat P2P 0.4.3 (" + process.platform));
    assert.ok(clipboard.replace(/\r\n/g, "\n").endsWith(displayed));

    await app.evaluate(({ clipboard }) => {
      clipboard.writeText = () => { throw new Error("Falha simulada na área de transferência"); };
    });
    await copy();
    await feedback.getByText(/O texto está selecionado/).waitFor();
    assert.equal(await report.inputValue(), displayed);
    assert.deepEqual(await report.evaluate(element => [element.selectionStart, element.selectionEnd]), [0, displayed.length]);
    await close();
    assert.equal(await invite.isVisible(), true);
    assert.equal(await invite.getByRole("button", { name: "Copiar convite" }).isVisible(), true);
    console.log("Diagnóstico visível. Cópia nativa e seleção após falha verificadas em " + process.platform + ".");
  } finally {
    await app.close();
  }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
