"use strict";

window.gatherLocalSdp = async function gatherLocalSdp(pc, description, signal) {
  signal.throwIfAborted();
  await pc.setLocalDescription(description);

  if (pc.iceGatheringState !== "complete") {
    await new Promise(resolve => {
      const timer = setTimeout(done, 8000);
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
  if (!sdp.includes("\r\na=candidate:")) throw new Error("Nenhum caminho direto disponível.");
  return sdp;
};
