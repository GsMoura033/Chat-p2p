"use strict";

window.createDiagnostics = function createDiagnostics() {
  const attempts = [];
  const types = ["host", "srflx", "prflx", "relay"];
  const protocols = ["udp", "tcp"];
  const roles = { offer: "criou o convite", answer: "respondeu ao convite", outgoing: "ligou", incoming: "recebeu a chamada" };
  const modes = { invite: "Convite", audio: "Chamada de voz", video: "Chamada de vídeo" };

  function candidatesIn(sdp = "") {
    const counts = new Map();
    const pattern = /^a=candidate:\S+ \d+ (udp|tcp) \d+ \S+ \d+ typ (host|srflx|prflx|relay)\b/gmi;
    for (const [, protocol, type] of sdp.matchAll(pattern)) {
      const label = type.toLowerCase() + "/" + protocol.toLowerCase();
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b))
      .map(([label, count]) => `${label} × ${count}`).join(", ") || "nenhum";
  }

  function candidate(candidate) {
    const type = types.includes(candidate?.candidateType) ? candidate.candidateType : "?";
    const protocol = protocols.includes(candidate?.protocol) ? candidate.protocol : "?";
    return type + "/" + protocol;
  }

  function count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : "—";
  }

  function icePairs(stats) {
    const selected = new Set();
    const pairs = [];
    for (const stat of stats.values()) {
      if (stat.type === "transport" && stat.selectedCandidatePairId) selected.add(stat.selectedCandidatePairId);
      if (stat.type === "candidate-pair") pairs.push(stat);
    }
    const importance = pair => Number(pair.requestsSent ?? 0) + Number(pair.requestsReceived ?? 0);
    pairs.sort((a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id)) || importance(b) - importance(a));
    const lines = pairs.slice(0, 12).map(pair => {
      const local = candidate(stats.get(pair.localCandidateId));
      const remote = candidate(stats.get(pair.remoteCandidateId));
      const state = ["frozen", "waiting", "in-progress", "failed", "succeeded"].includes(pair.state) ? pair.state : "?";
      const route = selected.has(pair.id) ? " | selecionado" : "";
      return `${local} → ${remote} | ${state}${route} | verificações enviadas: ${count(pair.requestsSent)}` +
        ` | recebidas: ${count(pair.requestsReceived)} | respostas recebidas: ${count(pair.responsesReceived)}` +
        ` | enviadas: ${count(pair.responsesSent)}`;
    });
    if (pairs.length > lines.length) lines.push(`Outros pares: ${pairs.length - lines.length}`);
    return lines;
  }

  function start(mode, role, id) {
    const started = performance.now();
    const record = { mode: modes[mode], events: [], errors: new Map(), pairs: [], local: "", remote: "" };
    let pc;
    let polling;
    let sampling;
    let stopped = false;
    let onIncomingCheck;
    attempts.push(record);
    if (attempts.length > 3) attempts.shift();

    function identify(role, id) {
      record.role = roles[role];
      record.id = typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id.slice(0, 8) : "";
    }

    function note(event) {
      if (record.events.length >= 36) record.events.shift();
      record.events.push(`+${((performance.now() - started) / 1000).toFixed(1)} s  ${event}`);
    }

    function remoteOffer(sdp) {
      record.offeredRemote = candidatesIn(sdp);
    }

    function sample() {
      if (!pc || pc.connectionState === "closed") return;
      if (sampling) return sampling;
      if (pc.localDescription) record.local = candidatesIn(pc.localDescription.sdp);
      if (pc.remoteDescription) record.remote = candidatesIn(pc.remoteDescription.sdp);
      sampling = pc.getStats().then(stats => {
        const pairs = icePairs(stats);
        if (pairs.length) record.pairs = pairs;
        if (!stopped && onIncomingCheck && [...stats.values()].some(stat =>
          stat.type === "candidate-pair" && stat.requestsReceived > 0)) onIncomingCheck();
      }).catch(() => {}).finally(() => { sampling = null; });
      return sampling;
    }
    record.refresh = sample;

    function attach(connection, incomingCheck) {
      pc = connection;
      onIncomingCheck = incomingCheck;
      note("WebRTC iniciado");
      for (const [event, key, label] of [
        ["icegatheringstatechange", "iceGatheringState", "Coleta ICE"],
        ["iceconnectionstatechange", "iceConnectionState", "ICE"],
        ["connectionstatechange", "connectionState", "WebRTC"],
      ]) {
        pc.addEventListener(event, () => {
          if (stopped) return;
          note(label + ": " + pc[key]);
          void sample();
          if (pc.connectionState === "closed") finish("WebRTC fechado");
          if (pc.connectionState === "connected") {
            clearInterval(polling);
            polling = null;
          } else if (!stopped && !polling) {
            polling = setInterval(() => { void sample(); }, 750);
          }
        });
      }
      pc.addEventListener("icecandidateerror", ({ errorCode }) => {
        if (Number.isInteger(errorCode) && errorCode >= 300 && errorCode <= 799) {
          record.errors.set(errorCode, (record.errors.get(errorCode) ?? 0) + 1);
        }
      });
      polling = setInterval(() => { void sample(); }, 750);
    }

    function finish(reason) {
      if (stopped) return;
      stopped = true;
      clearInterval(polling);
      void sample();
      note(reason);
    }

    identify(role, id);
    return { identify, note, remoteOffer, attach, finish };
  }

  async function report() {
    const records = [...attempts];
    if (!records.length) return "Nenhuma tentativa WebRTC nesta execução.";
    await Promise.all(records.map(record => record.refresh()));
    return records.reverse().map(record => {
      const title = [record.mode, record.id ? "teste " + record.id : "", record.role].filter(Boolean).join(" · ");
      const errors = [...record.errors].sort(([a], [b]) => a - b)
        .map(([error, total]) => `${error} × ${total}`).join(", ");
      return [
        title,
        "Candidatos ICE locais: " + (record.local || "ainda indisponíveis"),
        "Candidatos ICE remotos: " + (record.remote || "ainda indisponíveis"),
        ...(record.offeredRemote && record.offeredRemote !== record.remote
          ? ["Candidatos ICE no convite: " + record.offeredRemote] : []),
        "Erros de servidor ICE observados: " + (errors || "nenhum"),
        "Pares ICE (local → remoto; — = sem dado):",
        ...(record.pairs.length ? record.pairs.map(pair => "  " + pair) : ["  sem dados de verificações"]),
        "Etapas:",
        ...record.events.map(event => "  " + event),
      ].join("\n");
    }).join("\n\n");
  }

  function bindReport() {
    const dialog = document.getElementById("diagnostics-dialog");
    const output = document.getElementById("diagnostics-report");
    const feedback = document.getElementById("diagnostics-feedback");
    const copy = document.getElementById("btn-copy-diagnostics");
    for (const button of document.querySelectorAll("[data-open-diagnostics]")) {
      button.addEventListener("click", async () => {
        output.value = "";
        feedback.textContent = "";
        copy.disabled = true;
        dialog.showModal();
        output.value = await report();
        copy.disabled = false;
      });
    }
    copy.addEventListener("click", async () => {
      try {
        if (await window.secureAPI.invoke("diagnostics:copy", output.value)) {
          feedback.textContent = "Diagnóstico copiado.";
          return;
        }
      } catch { /* A seleção abaixo permite copiar pelo teclado. */ }
      output.focus();
      output.select();
      feedback.textContent = "O texto está selecionado. Pressione Ctrl+C ou tire um print.";
    });
  }

  return { start, report, bindReport };
};
