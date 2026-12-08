"use strict";

const os = require("node:os");
const path = require("node:path");

const DATA_DIR = process.env.P2P_DATA_DIR
  ? path.resolve(process.env.P2P_DATA_DIR)
  : path.join(os.homedir(), ".p2p-secure");

module.exports = { DATA_DIR };
