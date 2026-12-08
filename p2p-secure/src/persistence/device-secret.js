"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { DATA_DIR } = require("../config/paths.js");
const { atomicWrite } = require("./atomic-write.js");

const file = path.join(DATA_DIR, "device.key");

function readDeviceSecret() {
  const secret = fs.readFileSync(file);
  if (secret.length !== 32) throw new Error("A chave do histórico local é inválida.");
  return secret;
}

function createDeviceSecret() {
  if (!fs.existsSync(file)) atomicWrite(file, randomBytes(32));
  return readDeviceSecret();
}

module.exports = { readDeviceSecret, createDeviceSecret };
