"use strict";

const fs = require("node:fs");
const path = require("node:path");
const lockfile = require("proper-lockfile");

async function lockProfile(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    // Nome próprio para não interferir com os arquivos da versão anterior.
    return await lockfile.lock(dir, { lockfilePath: path.join(dir, "profile.lock") });
  } catch (error) {
    if (error.code !== "ELOCKED") throw error;
    throw new Error("O perfil já está em uso. Feche a outra instância ou escolha outro P2P_DATA_DIR.");
  }
}

module.exports = { lockProfile };
