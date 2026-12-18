"use strict";

window.createInviteControls = function createInviteControls({ diagnostics, onOpen, onClose, onMessage, onStatus, onCall, showToast }) {
  const api = window.secureAPI;
  const byId = id => document.getElementById(id);
  const dialog = byId("invite-dialog");
  const generate = byId("btn-generate-invite");
  const paste = byId("invite-input");
  const submit = byId("btn-use-code");
  const copy = byId("btn-copy-code");
  const start = byId("btn-start-invite");
  const result = byId("invite-result");
  const cancel = byId("btn-cancel-invite");
  const note = byId("invite-status");
  const connections = new Map();
  const invitationMs = 10 * 60 * 1000;
  let pending;
  let busy = false;

  function render() {
    generate.disabled = busy;
    generate.classList.toggle("hidden", !!pending);
    paste.disabled = submit.disabled = busy || (pending && pending.kind !== "offer" && !pending.open);
    result.classList.toggle("hidden", !pending?.code);
    byId("invite-input-label").textContent = pending?.kind === "offer" ? "Código de resposta" : "Código recebido";
    paste.placeholder = pending?.kind === "offer" ? "Cole a resposta do contato" : "Cole um convite ou uma resposta";
    cancel.classList.toggle("hidden", !pending);
    start.classList.toggle("hidden", !pending?.remoteCandidates?.length);
    start.disabled = busy;
    const startLabel = pending?.turnEnabled ? "Iniciar conexão" : "Iniciar tentativa direta";
    start.textContent = startLabel;
    if (pending?.code) {
      copy.textContent = pending.kind === "offer" ? "Copiar convite" : "Copiar resposta";
      byId("invite-instructions").textContent = pending.kind === "offer"
        ? "Envie o convite por um canal confiável. Depois cole aqui a resposta que receber."
        : `Envie a resposta e mantenha o app aberto. Se preciso, clique em ${startLabel} enquanto o contato usa a resposta.`;
    }
  }

  function close(session, message, reason = "Sessão encerrada") {
    if (!session || session.abort.signal.aborted) return;
    session.abort.abort();
    clearTimeout(session.timer);
    clearTimeout(session.disconnectTimer);
    session.diagnostic.finish(reason);
    session.pc?.close();
    for (const settle of session.receipts.values()) settle("sent");
    if (pending === session) {
      pending = null;
      note.textContent = message ?? "";
      render();
    }
    if (connections.get(session.peerId) === session) {
      connections.delete(session.peerId);
      onClose(session.peerId);
    }
  }

  async function request(channel, data) {
    const result = await api.invoke(channel, data);
    if (result?.error) throw new Error(result.error);
    return result;
  }

  async function hashCode(code) {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
    return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join("");
  }

  function sendFrame(session, data) {
    if (session?.channel?.readyState !== "open" || session.channel.bufferedAmount > 512 * 1024) {
      throw new Error("A conexão direta está indisponível.");
    }
    session.channel.send(JSON.stringify(data));
  }

  function receive(session, { data }) {
    if (!session.open || typeof data !== "string" || data.length > 32000) return;
    let frame;
    try { frame = JSON.parse(data); } catch { return; }
    if (frame?.type === "ack") {
      session.receipts.get(frame.id)?.("delivered");
    } else if (frame?.type === "call" && typeof frame.event?.id === "string") {
      const { event } = frame;
      if (event.type !== "invite" || ["audio", "video"].includes(event.mode)) {
        onCall({ peerId: session.peerId, event });
      }
    } else if (frame?.type === "message" && session.incoming < 16) {
      session.incoming++;
      void request("invite:record", { peerId: session.peerId, text: frame.text, id: frame.id })
        .then(({ added, message }) => {
          if (added) onMessage(message);
          sendFrame(session, { type: "ack", id: message.id });
        })
        .catch(() => {})
        .finally(() => { session.incoming--; });
    }
  }

  function bindChannel(session, channel) {
    if (channel.label !== "p2p-chat" || session.channel) {
      channel.close();
      return;
    }
    session.channel = channel;
    channel.addEventListener("message", event => receive(session, event));
    channel.addEventListener("close", () => close(session, "O contato encerrou a conexão.", "Canal de dados fechado"));
    function opened() {
      if (!session.peerId || session.abort.signal.aborted || session.open) return;
      session.open = true;
      session.diagnostic.note("Canal de dados aberto");
      clearTimeout(session.timer);
      const previous = connections.get(session.peerId);
      connections.set(session.peerId, session);
      close(previous);
      if (pending === session) {
        pending = null;
        note.textContent = "";
        paste.value = "";
        render();
        dialog.close();
      }
      onOpen(session.peerId, session.pc);
    }
    channel.addEventListener("open", opened);
    if (channel.readyState === "open") opened();
  }

  async function newSession(kind, id, expires, peerId, diagnostic) {
    diagnostic.identify(kind, id);
    const session = { kind, id, expires, peerId, diagnostic, abort: new AbortController(), receipts: new Map(), incoming: 0 };
    pending = session;
    // Cada lado usa um prazo local. A validade do convite é conferida por quem o criou.
    session.timer = setTimeout(() => close(session, "O código expirou. Gere um novo convite.", "Convite expirado"), invitationMs);
    const { config, turnEnabled } = await request("call:ice", { viaInvite: true });
    session.abort.signal.throwIfAborted();
    session.turnEnabled = turnEnabled;
    if (turnEnabled) diagnostic.note("TURN habilitado para esta tentativa");
    const pc = new RTCPeerConnection(config);
    session.pc = pc;
    diagnostic.attach(pc, kind === "answer" ? () => {
      if (session.code) void startDirectChecks(session, "Verificações iniciadas após receber uma verificação do contato");
    } : undefined);
    pc.addEventListener("connectionstatechange", () => {
      clearTimeout(session.disconnectTimer);
      if (pc.connectionState === "failed") {
        const message = turnEnabled
          ? "O WebRTC não conseguiu conectar. Consulte o diagnóstico para conferir o TURN e os candidatos diretos."
          : "O código foi aceito, mas o WebRTC não encontrou uma rota direta entre os dispositivos.";
        close(session, message, "WebRTC falhou");
      }
      if (pc.connectionState === "disconnected") {
        session.disconnectTimer = setTimeout(() => close(session, "A conexão direta caiu.", "Limite de reconexão atingido"), 8000);
      }
    });
    return session;
  }

  async function createCode() {
    const diagnostic = diagnostics.start("invite");
    diagnostic.note("Gerando convite");
    const session = await newSession("offer", crypto.randomUUID(), Date.now() + invitationMs, undefined, diagnostic);
    bindChannel(session, session.pc.createDataChannel("p2p-chat"));
    const sdp = await window.gatherLocalSdp(session.pc, await session.pc.createOffer(), session.abort.signal, session.turnEnabled);
    const { code } = await request("invite:make", { kind: "offer", id: session.id, expires: session.expires, sdp });
    session.abort.signal.throwIfAborted();
    session.code = code;
    session.diagnostic.note("Convite pronto para copiar");
    note.textContent = "Convite criado. Válido por 10 minutos.";
  }

  function watchConnection(session) {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      close(session, "A troca de códigos terminou, mas o WebRTC não conectou a tempo.", "Limite de negociação atingido");
    }, 40000);
  }

  function deferCandidates(sdp) {
    const candidates = [];
    let sdpMLineIndex = -1;
    const lines = sdp.split("\r\n").filter(line => {
      if (line.startsWith("m=")) sdpMLineIndex++;
      if (line === "a=end-of-candidates") return false;
      if (!line.startsWith("a=candidate:")) return true;
      candidates.push({ candidate: line.slice(2), sdpMLineIndex });
      return false;
    });
    return { sdp: lines.join("\r\n"), candidates };
  }

  async function startDirectChecks(session, reason) {
    if (session !== pending || !session?.remoteCandidates?.length) return;
    const candidates = session.remoteCandidates;
    session.remoteCandidates = null;
    session.diagnostic.note(reason);
    watchConnection(session);
    render();
    try {
      await Promise.all(candidates.map(candidate => session.pc.addIceCandidate(candidate)));
      if (pending === session) note.textContent = "Conectando…";
    } catch {
      close(session, "Não foi possível iniciar as verificações diretas.", "Falha ao aplicar candidatos remotos");
    }
  }

  async function acceptCode() {
    const code = paste.value.replace(/\s/g, "");
    const diagnostic = pending?.diagnostic ?? diagnostics.start("invite");
    diagnostic.note("Código colado");
    let invite;
    try {
      ({ invite } = await request("invite:read", code));
    } catch (error) {
      diagnostic.note("Código rejeitado na validação");
      throw error;
    }
    diagnostic.note("Código validado");
    if (invite.kind === "answer") {
      const session = pending;
      if (session?.kind !== "offer" || session.id !== invite.id || session.expires !== invite.expires ||
          invite.offerHash !== await hashCode(session.code)) {
        diagnostic.note("Resposta não corresponde ao convite atual");
        throw new Error("Esta resposta pertence a outro convite.");
      }
      if (Date.now() >= session.expires) {
        close(session, "O convite expirou. Gere um novo convite.", "Convite expirado");
        return;
      }
      session.abort.signal.throwIfAborted();
      session.peerId = invite.peerId;
      await session.pc.setRemoteDescription({ type: "answer", sdp: window.remoteIceSdp(invite.sdp, session.turnEnabled) });
      diagnostic.note("Resposta aplicada no WebRTC");
      if (session.open) return;
      session.code = null;
      session.kind = "connecting";
      watchConnection(session);
      note.textContent = "Conectando…";
      return;
    }

    if (pending) throw new Error("Cancele o convite atual para aceitar outro.");
    const session = await newSession("answer", invite.id, invite.expires, invite.peerId, diagnostic);
    session.pc.addEventListener("datachannel", ({ channel }) => bindChannel(session, channel));
    // Adia o envio das verificações até o navegador receber uma do contato
    // ou o usuário iniciar a tentativa manualmente.
    const { sdp: offer, candidates } = deferCandidates(window.remoteIceSdp(invite.sdp, session.turnEnabled));
    session.remoteCandidates = candidates;
    diagnostic.remoteOffer(invite.sdp);
    await session.pc.setRemoteDescription({ type: "offer", sdp: offer });
    const sdp = await window.gatherLocalSdp(session.pc, await session.pc.createAnswer(), session.abort.signal, session.turnEnabled);
    const offerHash = await hashCode(code);
    const { code: answer } = await request("invite:make", {
      kind: "answer", id: session.id, expires: session.expires, sdp, offerHash,
    });
    session.abort.signal.throwIfAborted();
    session.code = answer;
    paste.value = "";
    diagnostic.note("Resposta pronta para copiar");
    diagnostic.note("Aguardando verificações do outro dispositivo");
    note.textContent = "Resposta criada. Copie e envie ao contato.";
  }

  async function perform(action) {
    if (busy) return;
    const previous = pending;
    busy = true;
    note.textContent = "Preparando conexão…";
    render();
    try {
      await action();
    } catch (error) {
      if (pending !== previous) close(pending, null, "Falha ao preparar a conexão");
      if (error.name === "AbortError") return;
      if (dialog.open) note.textContent = error.message || "A conexão não foi iniciada.";
    } finally {
      busy = false;
      render();
    }
  }

  function delivery(session, id, text) {
    if (session.receipts.size >= 32) return Promise.resolve("failed");
    return new Promise(resolve => {
      const timer = setTimeout(() => settle("sent"), 8000);
      function settle(status) {
        clearTimeout(timer);
        session.receipts.delete(id);
        resolve(status);
      }
      session.receipts.set(id, settle);
      try {
        sendFrame(session, { type: "message", text, id });
        onStatus(session.peerId, id, "sent");
      } catch {
        settle("failed");
      }
    });
  }

  async function sendMessage(peerId, { id, text }) {
    const session = connections.get(peerId);
    const status = session ? await delivery(session, id, text) : "failed";
    try {
      await request("invite:record", { peerId, id, text, status, outgoing: true });
    } catch {
      showToast("Não foi possível salvar a mensagem no histórico.");
    } finally {
      onStatus(peerId, id, status);
    }
  }

  generate.addEventListener("click", () => { void perform(createCode); });
  start.addEventListener("click", () => {
    const session = pending;
    void perform(() => startDirectChecks(session, "Verificações iniciadas neste dispositivo"));
  });
  byId("invite-form").addEventListener("submit", event => {
    event.preventDefault();
    void perform(acceptCode);
  });
  copy.addEventListener("click", async () => {
    try {
      const session = pending;
      if (await api.invoke("invite:copy", session?.code)) {
        session.diagnostic.note(session.kind === "offer" ? "Convite copiado" : "Resposta copiada");
        note.textContent = "Código copiado.";
      }
    } catch {
      note.textContent = "Não foi possível copiar o código.";
    }
  });
  cancel.addEventListener("click", () => {
    close(pending, null, "Cancelado neste dispositivo");
    paste.value = "";
    note.textContent = "Conexão cancelada.";
  });
  byId("btn-close-invite").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    if (!pending) note.textContent = "";
  });

  return {
    open() {
      if (dialog.open) return;
      render();
      dialog.showModal();
      if (!generate.disabled && !pending) generate.focus();
      else if (pending?.code) copy.focus();
    },
    isConnected(peerId) { return connections.has(peerId); },
    async route(peerId) {
      const session = connections.get(peerId);
      if (!session) return null;
      return (await window.webRtcRoute(session.pc)) ?? "unknown";
    },
    sendMessage,
    async sendSignal(peerId, event) { sendFrame(connections.get(peerId), { type: "call", event }); },
  };
};
