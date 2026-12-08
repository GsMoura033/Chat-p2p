"use strict";

const fs = require("node:fs");
const { randomUUID } = require("node:crypto");

function atomicWrite(file, content) {
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, content, { mode: 0o600, flag: "wx", flush: true });
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

module.exports = { atomicWrite };
