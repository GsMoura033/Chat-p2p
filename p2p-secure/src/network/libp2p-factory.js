"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DATA_DIR } = require("../config/paths.js");
const { atomicWrite } = require("../persistence/atomic-write.js");

async function loadPrivateKey(dataDir) {
  const { generateKeyPair, privateKeyFromProtobuf, privateKeyToProtobuf } = await import("@libp2p/crypto/keys");
  const file = path.join(dataDir, "libp2p.key");

  if (fs.existsSync(file)) {
    try {
      return privateKeyFromProtobuf(fs.readFileSync(file));
    } catch (error) {
      throw new Error("Não foi possível ler libp2p.key. Restaure a chave para manter seu PeerID.", { cause: error });
    }
  }
  const privateKey = await generateKeyPair("Ed25519");
  atomicWrite(file, privateKeyToProtobuf(privateKey));
  return privateKey;
}

async function createLibp2pNode({ dataDir = DATA_DIR, relayServer = false, listen, announce = [] } = {}) {
  const { createLibp2p } = await import("libp2p");
  const { FaultTolerance } = await import("@libp2p/interface");
  const { tcp } = await import("@libp2p/tcp");
  const { webSockets } = await import("@libp2p/websockets");
  const { noise } = await import("@libp2p/noise");
  const { yamux } = await import("@libp2p/yamux");
  const { identify } = await import("@libp2p/identify");
  const { circuitRelayTransport, circuitRelayServer } = await import("@libp2p/circuit-relay-v2");

  const relayAddr = !relayServer && process.env.P2P_RELAY_ADDR?.trim();
  const directListen = process.env.P2P_LISTEN_ADDR?.trim() || "/ip4/0.0.0.0/tcp/0";
  const publicAddress = !relayServer && process.env.P2P_ANNOUNCE_ADDR?.trim();
  const listenAddrs = listen ?? [directListen, "/ip4/0.0.0.0/tcp/0/ws"];
  return createLibp2p({
    start: false,
    privateKey: await loadPrivateKey(dataDir),
    addresses: {
      listen: relayAddr ? [...listenAddrs, relayAddr + "/p2p-circuit"] : listenAddrs,
      announce,
      appendAnnounce: publicAddress ? [publicAddress] : [],
    },
    // Um relay opcional indisponível não deve impedir conexões locais.
    transportManager: { faultTolerance: relayAddr ? FaultTolerance.NO_FATAL : FaultTolerance.FATAL_ALL },
    transports: relayServer ? [tcp()] : [tcp(), webSockets(), circuitRelayTransport({ listenTimeout: 6000 })],
    connectionEncrypters: [noise()],
    streamMuxers: [yamux()],
    services: {
      identify: identify(),
      ...(relayServer && {
        relay: circuitRelayServer({
          reservations: { defaultDurationLimit: 15 * 60 * 1000, defaultDataLimit: 16n * 1024n * 1024n },
        }),
      }),
    },
    connectionManager: { maxConnections: 50 },
  });
}

module.exports = { createLibp2pNode, loadPrivateKey };
