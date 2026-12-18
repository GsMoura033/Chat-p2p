"use strict";

window.gatherLocalSdp = async function gatherLocalSdp(pc, description, signal, turnEnabled = false) {
  signal.throwIfAborted();
  await pc.setLocalDescription(description);

  if (pc.iceGatheringState !== "complete") {
    await new Promise(resolve => {
      const timer = setTimeout(done, turnEnabled ? 12000 : 8000);
      function done() {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        pc.removeEventListener("icegatheringstatechange", ready);
        resolve();
      }
      function ready() {
        if (pc.iceGatheringState === "complete" || signal.aborted) done();
      }
      signal.addEventListener("abort", done, { once: true });
      pc.addEventListener("icegatheringstatechange", ready);
      ready();
    });
  }

  signal.throwIfAborted();
  const sdp = pc.localDescription.sdp;
  if (!sdp.includes("\r\na=candidate:")) throw new Error("Nenhum endereço disponível para a conexão.");
  return sdp;
};

window.remoteIceSdp = function remoteIceSdp(sdp, turnEnabled) {
  return turnEnabled ? sdp : sdp.replace(/^a=candidate:[^\r\n]+ typ relay(?: [^\r\n]*)?\r\n/gmi, "");
};

window.webRtcRoute = async function webRtcRoute(pc) {
  try {
    const stats = await pc.getStats();
    const transport = [...stats.values()].find(row => row.type === "transport" && row.selectedCandidatePairId);
    const pair = stats.get(transport?.selectedCandidatePairId);
    if (!pair) return null;
    return [pair.localCandidateId, pair.remoteCandidateId].some(id => stats.get(id)?.candidateType === "relay")
      ? "turn"
      : "direct";
  } catch {
    return null;
  }
};
