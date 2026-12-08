"use strict";

window.createCallControls = function createCallControls({ displayName, showToast }) {
  const api = window.secureAPI;
  const byId = id => document.getElementById(id);
  const bar = byId("call-panel");
  const title = byId("call-title");
  const status = byId("call-status");
  const videos = byId("call-videos");
  const localVideo = byId("call-local");
  const remoteVideo = byId("call-remote");
  const remoteAudio = byId("call-audio");
  const audio = byId("btn-call-audio");
  const video = byId("btn-call-video");
  const accept = byId("btn-call-accept");
  const end = byId("btn-call-end");
  const mute = byId("btn-call-mute");
  const camera = byId("btn-call-camera");
  const speaker = byId("btn-call-speaker");
  const invitationMs = 45000;
  let contact;
  let current;

  function render() {
    const call = current;
    audio.classList.toggle("hidden", !contact);
    video.classList.toggle("hidden", !contact);
    audio.disabled = video.disabled = !!call;
    bar.classList.toggle("hidden", !call);
    if (!call) return;

    title.textContent = (call.mode === "video" ? "Vídeo com " : "Voz com ") + displayName(call.peerId);
    status.textContent = call.status;
    accept.classList.toggle("hidden", call.phase !== "incoming");
    end.textContent = call.phase === "incoming" ? "Recusar" : "Encerrar";
    videos.classList.toggle("hidden", !(call.mode === "video" && call.local));
    const micTrack = call.local?.getAudioTracks()[0];
    const cameraTrack = call.local?.getVideoTracks()[0];
    mute.classList.toggle("hidden", !micTrack);
    camera.classList.toggle("hidden", !cameraTrack);
    mute.textContent = micTrack?.enabled ? "Silenciar microfone" : "Ativar microfone";
    camera.textContent = cameraTrack?.enabled ? "Desligar câmera" : "Ligar câmera";
    speaker.classList.toggle("hidden", !call.soundBlocked);
  }

  function signal(call, type, extra) {
    return api.invoke("call:signal", { peerId: call.peerId, event: { id: call.id, type, ...extra } })
      .then(result => {
        if (!result?.ok) throw new Error(result?.error ?? "O sinal da chamada falhou.");
      });
  }

  function finish(call, message, notifyPeer) {
    if (current !== call) return;
    current = null;
    call.abort.abort();
    clearTimeout(call.timer);
    call.pc?.close();
    for (const track of call.local?.getTracks() ?? []) track.stop();
    localVideo.srcObject = remoteVideo.srcObject = remoteAudio.srcObject = null;
    render();
    if (message) showToast(message, 4500);
    if (notifyPeer) void signal(call, notifyPeer).catch(() => {});
  }

  function deadline(call, ms, message) {
    clearTimeout(call.timer);
    call.timer = setTimeout(() => finish(call, message, "end"), ms);
  }

  function changePhase(call, phase, label) {
    call.phase = phase;
    call.status = label;
    render();
  }

  function openCall(peerId, id, mode, phase, label) {
    const call = { peerId, id, mode, phase, status: label, abort: new AbortController() };
    current = call;
    deadline(call, invitationMs, "A chamada expirou.");
    render();
    if (phase === "incoming") accept.focus();
    return call;
  }

  function run(call, task) {
    void task().catch(error => finish(call, error.message || "A chamada falhou.", "end"));
  }

  async function playSound(call) {
    try {
      await remoteAudio.play();
      call.soundBlocked = false;
    } catch {
      call.soundBlocked = true;
    }
    if (current === call) render();
  }

  function monitorConnection(call) {
    if (current !== call) return;
    switch (call.pc.connectionState) {
      case "connected":
        clearTimeout(call.timer);
        changePhase(call, "connected", "Em chamada");
        break;
      case "disconnected":
        changePhase(call, "reconnecting", "Reconectando…");
        deadline(call, 10000, "A conexão da chamada caiu.");
        break;
      case "failed":
        finish(call, "O WebRTC não conseguiu conectar diretamente entre essas redes.", "end");
        break;
    }
  }

  async function prepare(call) {
    const result = await api.invoke("call:ice");
    if (result?.error) throw new Error(result.error);
    call.abort.signal.throwIfAborted();

    let stream;
    try {
      const constraints = { audio: true, video: call.mode === "video" ? {
        width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 },
      } : false };
      stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      if (error.name === "NotAllowedError") {
        throw new Error("Permita o uso do microfone e da câmera nas configurações do sistema.");
      }
      throw new Error(call.mode === "video" ? "Câmera ou microfone indisponível." : "Microfone indisponível.");
    }
    if (current !== call) {
      for (const track of stream.getTracks()) track.stop();
      call.abort.signal.throwIfAborted();
    }

    call.local = stream;
    const pc = new RTCPeerConnection(result.config);
    call.pc = pc;
    const incoming = new MediaStream();
    remoteAudio.srcObject = incoming;
    remoteVideo.srcObject = incoming;
    localVideo.srcObject = stream;
    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
      track.addEventListener("ended", () => finish(call, "Um dispositivo de mídia foi desconectado.", "end"));
    }
    pc.addEventListener("track", ({ track }) => {
      if (current !== call || (track.kind === "video" && call.mode !== "video")) return;
      incoming.addTrack(track);
      if (track.kind === "audio") void playSound(call);
    });
    pc.addEventListener("connectionstatechange", () => monitorConnection(call));
    render();
    return pc;
  }

  async function localSdp(call, description) {
    const pc = call.pc;
    await pc.setLocalDescription(description);
    if (pc.iceGatheringState !== "complete") {
      const signal = AbortSignal.any([call.abort.signal, AbortSignal.timeout(12000)]);
      await new Promise((resolve, reject) => {
        function stop(error) {
          signal.removeEventListener("abort", abort);
          pc.removeEventListener("icegatheringstatechange", ready);
          if (error) reject(error);
          else resolve();
        }
        function ready() {
          if (pc.iceGatheringState === "complete") stop();
        }
        function abort() {
          stop(new Error("Tempo excedido ao preparar a conexão WebRTC."));
        }
        if (signal.aborted) return abort();
        signal.addEventListener("abort", abort, { once: true });
        pc.addEventListener("icegatheringstatechange", ready);
        ready();
      });
    }
    call.abort.signal.throwIfAborted();
    const sdp = pc.localDescription.sdp;
    if (!sdp.includes("\r\na=candidate:")) throw new Error("Nenhum caminho direto disponível para a chamada.");
    return sdp;
  }

  function dial(mode) {
    if (!contact || current) return;
    const call = openCall(contact, crypto.randomUUID(), mode, "outgoing", "Chamando…");
    run(call, () => signal(call, "invite", { mode }));
  }

  function answer() {
    const call = current;
    if (call?.phase !== "incoming") return;
    changePhase(call, "preparing", "Preparando chamada…");
    deadline(call, invitationMs, "Tempo excedido ao abrir a chamada.");
    run(call, async () => {
      await prepare(call);
      changePhase(call, "waiting-offer", "Conectando…");
      await signal(call, "accept");
    });
  }

  const remoteEnd = {
    busy: "O contato está em outra chamada.",
    decline: "O contato recusou a chamada.",
    end: "A chamada foi encerrada.",
  };

  function receive({ peerId, event }) {
    const call = current;
    if (event.type === "invite") {
      if (call?.id === event.id && call.peerId === peerId) return;
      if (call) {
        const crossed = call.peerId === peerId && call.phase === "outgoing" && event.id < call.id;
        if (!crossed) {
          void signal({ peerId, id: event.id }, "busy").catch(() => {});
          return;
        }
        finish(call);
      }
      openCall(peerId, event.id, event.mode, "incoming", "Chamada recebida");
      return;
    }
    if (!call || call.id !== event.id || call.peerId !== peerId) return;
    if (Object.hasOwn(remoteEnd, event.type)) {
      finish(call, remoteEnd[event.type]);
      return;
    }
    if (event.type === "accept" && call.phase === "outgoing") {
      changePhase(call, "preparing", "Preparando chamada…");
      deadline(call, invitationMs, "Tempo excedido ao conectar a chamada.");
      run(call, async () => {
        const pc = await prepare(call);
        const sdp = await localSdp(call, await pc.createOffer());
        changePhase(call, "waiting-answer", "Conectando…");
        await signal(call, "offer", { sdp });
      });
    }
    if (event.type === "offer" && call.phase === "waiting-offer") {
      changePhase(call, "connecting", "Conectando…");
      deadline(call, invitationMs, "Nenhum caminho direto disponível para a chamada.");
      run(call, async () => {
        await call.pc.setRemoteDescription({ type: "offer", sdp: event.sdp });
        const sdp = await localSdp(call, await call.pc.createAnswer());
        await signal(call, "answer", { sdp });
      });
    }
    if (event.type === "answer" && call.phase === "waiting-answer") {
      changePhase(call, "connecting", "Conectando…");
      deadline(call, invitationMs, "Nenhum caminho direto disponível para a chamada.");
      run(call, () => call.pc.setRemoteDescription({ type: "answer", sdp: event.sdp }));
    }
  }

  audio.addEventListener("click", () => dial("audio"));
  video.addEventListener("click", () => dial("video"));
  accept.addEventListener("click", answer);
  end.addEventListener("click", () => {
    if (current) finish(current, null, current.phase === "incoming" ? "decline" : "end");
  });
  mute.addEventListener("click", () => {
    const track = current?.local?.getAudioTracks()[0];
    if (track) track.enabled = !track.enabled;
    render();
  });
  camera.addEventListener("click", () => {
    const track = current?.local?.getVideoTracks()[0];
    if (track) track.enabled = !track.enabled;
    render();
  });
  speaker.addEventListener("click", () => { if (current) void playSound(current); });
  api.on("call:signal", receive);
  api.on("peer:disconnected", ({ peerId }) => {
    if (current?.peerId === peerId && !["connected", "reconnecting"].includes(current.phase)) {
      finish(current, "O contato ficou offline.");
    }
  });
  api.on("daemon:offline", () => { if (current) finish(current, "A rede P2P foi encerrada."); });

  return { setContact(peerId) { contact = peerId; render(); } };
};
