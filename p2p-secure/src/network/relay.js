"use strict";

const path = require("node:path");
const { DATA_DIR } = require("../config/paths.js");
const { lockProfile } = require("../persistence/profile-lock.js");
const { createLibp2pNode } = require("./libp2p-factory.js");

async function main() {
  const port = Number(process.env.P2P_RELAY_PORT ?? 4001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("P2P_RELAY_PORT deve ser uma porta válida.");
  }

  const dataDir = path.join(DATA_DIR, "relay");
  const unlock = await lockProfile(dataDir);
  let node;
  try {
    node = await createLibp2pNode({
      dataDir,
      relayServer: true,
      listen: ["/ip4/0.0.0.0/tcp/" + port],
      announce: process.env.P2P_RELAY_ANNOUNCE ? [process.env.P2P_RELAY_ANNOUNCE.trim()] : [],
    });
    await node.start();
  } catch (error) {
    await unlock();
    throw error;
  }

  async function stop() {
    try {
      await node.stop();
    } finally {
      await unlock();
    }
  }
  process.once("SIGINT", () => { void stop().catch(reportError); });
  process.once("SIGTERM", () => { void stop().catch(reportError); });
  for (const addr of node.getMultiaddrs()) console.log("P2P_RELAY_ADDR=" + addr);
}

function reportError(error) {
  console.error("[Relay]", error.message);
  process.exitCode = 1;
}

main().catch(reportError);
