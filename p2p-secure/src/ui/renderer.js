"use strict";

const state = {
  activePeer: null,
  peers: new Map(),
  contacts: new Map(),
  peerStatus: new Map(),
  ready: false,
  connecting: false,
  chatHistory: new Map(),
  historyLoaded: new Set(),
  editingNick: false,
};

let elPeerIdDisplay;
let elMyAddrs;
let elPeerAddr;
let elBtnConnect;
let elPeersList;
let elMessages;
let elMessageInput;
let elBtnSend;
let elStatusText;
let elPeerCount;
let elChatHeaderLabel;
let elActivePeerDisplay;
let elPeerNickEdit;
let elBtnEditNick;
let elBtnNickSave;
let elBtnNickCancel;
let elBtnVerify;
let elToast;
let elFpModal;
let elFpModalPeer;
let elFpQr;
let elFpText;
let elFpClose;

let toastTimer = null;
let calls;
let invites;
let elBtnNewConversation;

function showToast(msg, ms = 3500) {
  elToast.textContent = msg;
  elToast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elToast.classList.add("hidden");
  }, ms);
}

function fallbackPeerName(peerId) {
  return peerId ? peerId.slice(-8) : "?";
}

function displayName(peerId) {
  if (!peerId) return "";
  return state.contacts.get(peerId)?.nick ?? fallbackPeerName(peerId);
}

function peerPresence(peerId) {
  return invites?.isConnected(peerId) ? "online" : (state.peerStatus.get(peerId) ?? "offline");
}

function fmt(ts) {
  return new Date(ts).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function addToHistory(peerId, msg) {
  if (!state.chatHistory.has(peerId)) state.chatHistory.set(peerId, []);
  state.chatHistory.get(peerId).push(msg);
}

function scrollToBottom() {
  elMessages.scrollTop = elMessages.scrollHeight;
}

function statusIcon(status) {
  switch (status) {
    case "sending": return "\u23F3";
    case "sent": return "\u2713";
    case "delivered": return "\u2713\u2713";
    case "failed": return "\u2717";
    default: return "\u23F3";
  }
}

function applyStatusToElement(elStatus, status) {
  if (!elStatus) return;
  elStatus.className = "msg-status " + status;
  elStatus.textContent = statusIcon(status);
  elStatus.title = {
    sending: "Enviando",
    sent: "Enviada, sem confirmação de entrega",
    delivered: "Entregue",
    failed: "Falha no envio",
  }[status] ?? "";
}

function updateMsgStatus(peerId, id, status) {
  if (typeof id !== "string" || !id) return;

  const msg = state.chatHistory.get(peerId)?.find(item => item.from === "me" && item.id === id);
  if (msg) msg.status = status;
  if (peerId !== state.activePeer) return;

  const elMsg = elMessages.querySelector(`.outgoing[data-msg-id="${CSS.escape(id)}"] .msg-status`);
  applyStatusToElement(elMsg, status);
}

async function loadContacts() {
  try {
    const list = await window.secureAPI.invoke("contacts:list");
    const contacts = new Map();

    for (const item of Array.isArray(list) ? list : []) {
      const peerId = typeof item?.peerId === "string" ? item.peerId : "";
      const nick = typeof item?.nick === "string" ? item.nick.trim() : "";
      if (peerId && nick) contacts.set(peerId, { nick });
    }

    state.contacts = contacts;
    for (const peerId of contacts.keys()) ensurePeer(peerId);
  } catch (err) {
    console.error("[Renderer] Falha ao carregar contatos:", err.message);
    state.contacts = new Map();
  }
}

async function loadConnectedPeers() {
  try {
    const peers = await window.secureAPI.invoke("peers:list");

    for (const peer of Array.isArray(peers) ? peers : []) {
      if (typeof peer?.peerId !== "string") continue;
      setPeerPresence(peer.peerId, "online", peer.connectedAt);
    }
  } catch (err) {
    console.error("[Renderer] Falha ao carregar peers:", err.message);
  }
}

function ensurePeer(peerId, connectedAt = Date.now()) {
  if (!peerId) return;
  if (!state.peers.has(peerId)) {
    state.peers.set(peerId, { peerId, connectedAt });
  }
}

function setPeerPresence(peerId, status, connectedAt = Date.now()) {
  if (!peerId) return;
  ensurePeer(peerId, connectedAt);
  state.peerStatus.set(peerId, status === "online" ? "online" : "offline");
}

function renderPeersList() {
  elPeersList.innerHTML = "";

  if (state.peers.size === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-peers";
    empty.textContent = "Seus contatos aparecem aqui.";
    elPeersList.appendChild(empty);
    elPeerCount.textContent = "";
    return;
  }

  const onlineCount = [...state.peers.keys()].filter(peerId => peerPresence(peerId) === "online").length;
  elPeerCount.textContent = onlineCount ? onlineCount + " online" : "";

  for (const [peerId] of state.peers) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "peer-item" + (peerId === state.activePeer ? " active" : "");
    item.dataset.peerId = peerId;

    const avatar = document.createElement("span");
    avatar.className = "contact-avatar";
    avatar.textContent = displayName(peerId).slice(0, 2).toUpperCase();
    avatar.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "contact-label";
    const name = document.createElement("strong");
    name.textContent = displayName(peerId);
    const status = document.createElement("span");
    const online = peerPresence(peerId) === "online";
    status.className = online ? "contact-online" : "contact-offline";
    status.textContent = online ? "Online" : "Offline";
    label.append(name, status);
    item.append(avatar, label);
    if (peerId === state.activePeer) item.setAttribute("aria-current", "true");
    item.addEventListener("click", () => { selectPeer(peerId); });
    elPeersList.appendChild(item);
  }
}

function renderActivePeerHeader() {
  const peerId = state.activePeer;
  const hasActivePeer = Boolean(peerId);

  const canSend = state.ready && hasActivePeer && peerPresence(peerId) === "online";
  calls?.setContact(canSend ? peerId : null);
  elMessageInput.disabled = !canSend;
  elBtnSend.disabled = !canSend;
  elMessageInput.placeholder = hasActivePeer && !canSend ? "Contato offline" : "Digite uma mensagem…";
  elBtnVerify.classList.toggle("hidden", !canSend);
  elBtnEditNick.classList.toggle("hidden", !hasActivePeer || state.editingNick);
  elBtnNickSave.classList.toggle("hidden", !hasActivePeer || !state.editingNick);
  elBtnNickCancel.classList.toggle("hidden", !hasActivePeer || !state.editingNick);
  elPeerNickEdit.classList.toggle("hidden", !hasActivePeer || !state.editingNick);
  elActivePeerDisplay.classList.toggle("hidden", !hasActivePeer || state.editingNick);

  if (!hasActivePeer) {
    elChatHeaderLabel.textContent = "Conversas";
    elActivePeerDisplay.textContent = "";
    elActivePeerDisplay.title = "";
    elPeerNickEdit.value = "";
    return;
  }

  elChatHeaderLabel.textContent = canSend ? "Conexão criptografada" : "Contato offline";
  elActivePeerDisplay.textContent = displayName(peerId);
  elActivePeerDisplay.title = peerId;

  if (state.editingNick) {
    elPeerNickEdit.value = state.contacts.get(peerId)?.nick ?? "";
    elPeerNickEdit.placeholder = "Apelido para " + fallbackPeerName(peerId);
  }
}

async function refreshContacts() {
  await loadContacts();
  renderPeersList();
  renderActivePeerHeader();
  if (state.activePeer) renderMessages();

  if (!elFpModal.classList.contains("hidden") && state.activePeer) {
    elFpModalPeer.textContent = "Peer: " + displayName(state.activePeer) + " (" + state.activePeer + ")";
  }
}

function setNickEditing(enabled) {
  if (!state.activePeer) return;
  state.editingNick = enabled;
  renderActivePeerHeader();

  if (enabled) {
    queueMicrotask(() => {
      elPeerNickEdit.focus();
      elPeerNickEdit.select();
    });
  }
}

async function selectPeer(peerId) {
  ensurePeer(peerId);
  state.activePeer = peerId;
  state.editingNick = false;
  renderActivePeerHeader();

  if (!state.historyLoaded.has(peerId)) {
    state.historyLoaded.add(peerId);
    try {
      const result = await window.secureAPI.invoke("chat:history", { peerId });
      if (result?.error) throw new Error(result.error);
      const disk = result?.messages;
      if (Array.isArray(disk) && disk.length > 0) {
        const existing = state.chatHistory.get(peerId) ?? [];
        const merged = disk.map(msg => ({ ...msg, peerId }));
        const seen = new Set(disk.map(historyKey));

        for (const msg of existing) {
          if (!seen.has(historyKey(msg))) merged.push(msg);
        }

        merged.sort((a, b) => a.ts - b.ts);
        state.chatHistory.set(peerId, merged);
      }
    } catch (error) {
      state.historyLoaded.delete(peerId);
      showToast("Não foi possível abrir o histórico: " + error.message);
    }
  }

  renderMessages();
  renderPeersList();
  elMessageInput.focus();
}

function historyKey(message) {
  return JSON.stringify([message.from, message.id ?? message.ts]);
}

function renderMessages() {
  elMessages.innerHTML = "";

  if (!state.activePeer) {
    const empty = document.createElement("div");
    empty.id = "empty-state";
    const emblem = document.createElement("span");
    emblem.className = "empty-mark";
    emblem.textContent = "↔";
    emblem.setAttribute("aria-hidden", "true");
    const title = document.createElement("h1");
    title.textContent = "Converse com um contato";
    const text = document.createElement("p");
    text.textContent = "Troque um convite e uma resposta para abrir uma conexão direta.";
    const action = document.createElement("button");
    action.className = "primary";
    action.textContent = "Conectar com código";
    action.disabled = !state.ready;
    action.addEventListener("click", () => invites.open());
    empty.append(emblem, title, text, action);
    elMessages.appendChild(empty);
    return;
  }

  const history = state.chatHistory.get(state.activePeer) ?? [];
  if (history.length === 0) {
    const empty = document.createElement("div");
    empty.id = "empty-state";
    const p = document.createElement("p");
    p.textContent = "Nenhuma mensagem ainda";
    const s = document.createElement("small");
    s.textContent = "Envie a primeira mensagem.";
    empty.appendChild(p);
    empty.appendChild(s);
    elMessages.appendChild(empty);
    return;
  }

  for (const msg of history) appendMsg(msg);
  scrollToBottom();
}

function appendMsg(msg) {
  if (!msg || (msg.from !== "me" && msg.peerId !== state.activePeer)) return;

  const wrap = document.createElement("div");
  wrap.className = "message " + (msg.from === "me" ? "outgoing" : "incoming");
  if (typeof msg.id === "string" && msg.id) wrap.dataset.msgId = msg.id;

  const text = document.createElement("div");
  text.className = "msg-text";
  text.textContent = msg.text;
  wrap.appendChild(text);

  const meta = document.createElement("div");
  meta.className = "meta";

  const metaText = document.createElement("span");
  metaText.className = "msg-meta-text";
  const peerLabel = msg.from === "me" ? "Eu" : displayName(msg.from);
  metaText.textContent = fmt(msg.ts) + " · " + peerLabel;
  meta.appendChild(metaText);

  if (msg.from === "me") {
    const elStatus = document.createElement("span");
    applyStatusToElement(elStatus, msg.status ?? "sending");
    meta.appendChild(elStatus);
  }

  wrap.appendChild(meta);
  elMessages.appendChild(wrap);
}

function appendSystemMsg(text) {
  const line = document.createElement("div");
  line.className = "system-msg";
  line.textContent = text;
  elMessages.appendChild(line);
  scrollToBottom();
}

async function handleVerify() {
  const peerId = state.activePeer;
  if (!peerId) return;

  elBtnVerify.disabled = true;
  elBtnVerify.textContent = "Gerando...";

  try {
    const result = await window.secureAPI.invoke("identity:getFingerprint", { peerId });
    if (!result || result.error) {
      showToast("Erro ao gerar fingerprint: " + (result?.error ?? "sessao nao iniciada"));
      return;
    }

    elFpModalPeer.textContent = "Peer: " + displayName(peerId) + " (" + peerId + ")";
    elFpText.textContent = result.fingerprint;
    if (result.qr) {
      elFpQr.src = result.qr;
      elFpQr.classList.remove("hidden");
    } else {
      elFpQr.classList.add("hidden");
    }

    elFpModal.classList.remove("hidden");
    elFpClose.focus();
  } catch (err) {
    showToast("Erro: " + err.message);
  } finally {
    elBtnVerify.disabled = false;
    elBtnVerify.textContent = "Verificar";
  }
}

function renderAddresses(info) {
  elPeerIdDisplay.textContent = info.peerId;
  elPeerIdDisplay.title = info.peerId;
  elMyAddrs.replaceChildren();

  const addresses = [...info.addrs].sort((a, b) => rankAddress(a) - rankAddress(b));
  for (const address of addresses) {
    const button = document.createElement("button");
    const label = address.includes("/p2p-circuit/") ? "Relay"
      : address.startsWith("/ip4/127.") || address.startsWith("/ip6/::1/") ? "Neste computador"
      : "Conexão direta";
    button.type = "button";
    button.textContent = label + " · " + address.split("/p2p/")[0];
    button.title = address;
    button.addEventListener("click", async () => {
      try {
        if (await window.secureAPI.invoke("address:copy", address)) showToast("Endereço copiado.");
      } catch {
        showToast("Não foi possível copiar o endereço.");
      }
    });
    elMyAddrs.appendChild(button);
  }
  if (info.relayConfigured && !addresses.some(address => address.includes("/p2p-circuit/"))) {
    const status = document.createElement("small");
    status.textContent = "Relay indisponível";
    elMyAddrs.prepend(status);
  }
}

function showOnline(info) {
  state.ready = true;
  elBtnNewConversation.disabled = false;
  const emptyAction = elMessages.querySelector("#empty-state .primary");
  if (emptyAction) emptyAction.disabled = false;
  renderAddresses(info);
  elBtnConnect.disabled = state.connecting;
  elStatusText.textContent = "Rede P2P ativa";
  elStatusText.className = "status-ok";
  renderActivePeerHeader();
}

function rankAddress(address) {
  if (address.includes("/p2p-circuit/")) return 0;
  if (address.startsWith("/ip4/127.")) return 3;
  return address.includes("/ws/") ? 2 : 1;
}

async function handleConnect() {
  if (!state.ready || state.connecting) return;
  const addr = elPeerAddr.value
    .split(/[\s\n]+/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("/")) ?? "";

  if (!addr) {
    showToast("Cole o multiaddr do peer (deve comecar com /)");
    return;
  }

  state.connecting = true;
  elBtnConnect.disabled = true;
  elBtnConnect.textContent = "Conectando…";
  try {
    const result = await window.secureAPI.invoke("peer:connect", addr);
    if (result && result.ok) {
      elPeerAddr.value = "";
      await selectPeer(result.peerId);
      showToast("Conexão estabelecida", 2000);
    } else {
      showToast("Erro: " + (result?.error ?? "falha desconhecida"));
    }
  } catch (err) {
    showToast("Erro: " + (err.message ?? "falha"));
  } finally {
    state.connecting = false;
    elBtnConnect.disabled = !state.ready;
    elBtnConnect.textContent = "Conectar";
  }
}

function handleSend() {
  const text = elMessageInput.value.trim();
  if (!text || elBtnSend.disabled || !state.activePeer) return;

  const id = crypto.randomUUID();
  const msg = {
    id,
    peerId: state.activePeer,
    from: "me",
    text,
    ts: Date.now(),
    encrypted: true,
    status: "sending",
  };

  addToHistory(state.activePeer, msg);

  const empty = document.getElementById("empty-state");
  if (empty) empty.remove();

  appendMsg(msg);
  scrollToBottom();

  if (invites.isConnected(state.activePeer)) {
    void invites.sendMessage(state.activePeer, { text, id });
  } else {
    window.secureAPI.send("chat:send", { to: state.activePeer, text, id });
  }
  elMessageInput.value = "";
}

async function handleSaveNick() {
  const peerId = state.activePeer;
  if (!peerId) return;

  const nick = elPeerNickEdit.value.replace(/\s+/g, " ").trim();
  elBtnNickSave.disabled = true;

  try {
    const result = nick
      ? await window.secureAPI.invoke("contacts:save", { peerId, nick })
      : await window.secureAPI.invoke("contacts:remove", peerId);

    if (!result?.ok) {
      showToast("Erro ao salvar contato: " + (result?.error ?? "falha"));
      return;
    }

    state.editingNick = false;
    await refreshContacts();
    showToast(nick ? "Apelido salvo para " + displayName(peerId) : "Apelido removido");
  } catch (err) {
    showToast("Erro ao salvar contato: " + err.message);
  } finally {
    elBtnNickSave.disabled = false;
    renderActivePeerHeader();
  }
}

function handleCancelNickEdit() {
  state.editingNick = false;
  renderActivePeerHeader();
}

function receiveChat({ from, text, ts, encrypted, id }) {
  ensurePeer(from, ts);
  renderPeersList();

  const msg = { id, peerId: from, from, text, ts, encrypted: !!encrypted };
  addToHistory(from, msg);
  window.secureAPI.send("notify:message", {
    title: displayName(from),
    peerId: from,
  });

  if (state.activePeer === from) {
    const empty = document.getElementById("empty-state");
    if (empty) empty.remove();
    appendMsg(msg);
    scrollToBottom();
  } else {
    renderPeersList();
    showToast("Nova mensagem de " + displayName(from));
  }
}

function bindTurnSettings() {
  const dialog = document.getElementById("turn-dialog");
  const form = document.getElementById("turn-form");
  const status = document.getElementById("turn-status");
  const disable = document.getElementById("btn-turn-disable");
  const activate = form.querySelector("button[type=submit]");
  const api = window.secureAPI;

  function update(result) {
    status.textContent = result?.error ?? (result?.enabled ? "TURN configurado." : "TURN desativado.");
    disable.disabled = !result?.enabled && !result?.error;
  }

  async function configure(value) {
    activate.disabled = disable.disabled = true;
    try {
      const result = await api.invoke("turn:set", value);
      update(result);
      if (!result?.error) form.reset();
    } catch {
      update({ error: "Não foi possível atualizar a configuração TURN." });
    } finally {
      activate.disabled = false;
    }
  }

  document.getElementById("btn-turn-settings").addEventListener("click", async () => {
    status.textContent = "";
    disable.disabled = true;
    activate.disabled = true;
    dialog.showModal();
    try {
      update(await api.invoke("turn:status"));
    } catch {
      update({ error: "Não foi possível ler a configuração TURN." });
    } finally {
      activate.disabled = false;
    }
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    void configure(Object.fromEntries(new FormData(form)));
  });
  disable.addEventListener("click", () => { void configure(null); });
  dialog.addEventListener("close", () => form.reset());
}

async function init() {
  elPeerIdDisplay = document.getElementById("peer-id-display");
  elMyAddrs = document.getElementById("my-addrs");
  elPeerAddr = document.getElementById("peer-addr");
  elBtnConnect = document.getElementById("btn-connect");
  elPeersList = document.getElementById("peers-list");
  elMessages = document.getElementById("messages");
  elMessageInput = document.getElementById("message-input");
  elBtnSend = document.getElementById("btn-send");
  elStatusText = document.getElementById("status-text");
  elPeerCount = document.getElementById("peer-count");
  elChatHeaderLabel = document.getElementById("chat-header-label");
  elActivePeerDisplay = document.getElementById("active-peer-display");
  elPeerNickEdit = document.getElementById("peer-nick-edit");
  elBtnEditNick = document.getElementById("btn-edit-nick");
  elBtnNickSave = document.getElementById("btn-save-nick");
  elBtnNickCancel = document.getElementById("btn-cancel-nick");
  elBtnVerify = document.getElementById("btn-verify");
  elToast = document.getElementById("toast");
  elFpModal = document.getElementById("fp-modal");
  elFpModalPeer = document.getElementById("fp-modal-peer");
  elFpQr = document.getElementById("fp-qr");
  elFpText = document.getElementById("fp-text");
  elFpClose = document.getElementById("fp-close");
  elBtnNewConversation = document.getElementById("btn-new-conversation");
  const diagnostics = window.createDiagnostics();
  diagnostics.bindReport();
  bindTurnSettings();
  calls = window.createCallControls({
    diagnostics,
    displayName,
    showToast,
    useInvite: peerId => invites.isConnected(peerId),
    async sendSignal(peerId, event) {
      if (invites.isConnected(peerId)) return invites.sendSignal(peerId, event);
      const result = await window.secureAPI.invoke("call:signal", { peerId, event });
      if (!result?.ok) throw new Error(result?.error ?? "O sinal da chamada falhou.");
    },
  });
  invites = window.createInviteControls({
    diagnostics,
    async onOpen(peerId, pc) {
      const route = await window.webRtcRoute(pc);
      if (!invites.isConnected(peerId)) return;
      showToast(route === "turn" ? "Conversa conectada via TURN" : "Conversa conectada");
      await selectPeer(peerId);
    },
    onClose(peerId) {
      if (peerPresence(peerId) === "offline") calls.peerDisconnected(peerId);
      renderPeersList();
      renderActivePeerHeader();
    },
    onMessage: receiveChat,
    onStatus: updateMsgStatus,
    onCall: calls.receive,
    showToast,
  });
  elBtnNewConversation.addEventListener("click", () => invites.open());
  renderMessages();

  elBtnConnect.addEventListener("click", handleConnect);
  elBtnSend.addEventListener("click", handleSend);
  elBtnVerify.addEventListener("click", handleVerify);
  elBtnEditNick.addEventListener("click", () => { setNickEditing(true); });
  elBtnNickSave.addEventListener("click", handleSaveNick);
  elBtnNickCancel.addEventListener("click", handleCancelNickEdit);
  elActivePeerDisplay.addEventListener("dblclick", () => {
    if (state.activePeer) setNickEditing(true);
  });
  elFpClose.addEventListener("click", () => { elFpModal.classList.add("hidden"); });
  elFpModal.addEventListener("click", (event) => {
    if (event.target === elFpModal) elFpModal.classList.add("hidden");
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !elFpModal.classList.contains("hidden")) {
      elFpModal.classList.add("hidden");
      return;
    }
    if (event.key === "Escape" && state.editingNick) handleCancelNickEdit();
  });

  elMessageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  });

  elPeerAddr.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      handleConnect();
    }
  });

  elPeerNickEdit.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleSaveNick();
    }
  });

  window.secureAPI.on("daemon:addresses", showOnline);

  window.secureAPI.on("daemon:offline", ({ error }) => {
    state.ready = false;
    elBtnNewConversation.disabled = true;
    elBtnConnect.disabled = true;
    elMyAddrs.replaceChildren();
    elStatusText.textContent = error;
    elStatusText.className = "status-err";
    for (const peerId of state.peers.keys()) setPeerPresence(peerId, "offline");
    for (const messages of state.chatHistory.values()) {
      for (const msg of messages) {
        if (msg.status === "sending") msg.status = "failed";
      }
    }
    renderPeersList();
    renderActivePeerHeader();
    renderMessages();
  });

  window.secureAPI.on("peer:connected", ({ peerId }) => {
    setPeerPresence(peerId, "online");
    renderPeersList();
    renderActivePeerHeader();
    showToast("Contato online: " + displayName(peerId), 2500);
  });

  window.secureAPI.on("peer:disconnected", ({ peerId }) => {
    setPeerPresence(peerId, "offline");
    if (peerPresence(peerId) === "offline") {
      calls.peerDisconnected(peerId);
      if (state.activePeer === peerId) appendSystemMsg("Contato offline");
    }
    renderPeersList();
    renderActivePeerHeader();
  });

  window.secureAPI.on("chat:receive", receiveChat);
  window.secureAPI.on("call:signal", calls.receive);

  window.secureAPI.on("chat:status", ({ peerId, id, status }) => {
    updateMsgStatus(peerId, id, status);
  });

  window.secureAPI.on("peer:focus", (peerId) => {
    if (!peerId) return;
    ensurePeer(peerId);
    void selectPeer(peerId);
  });

  const info = await window.secureAPI.invoke("daemon:info");
  if (!info?.peerId) {
    elStatusText.textContent = info?.error ?? "Falha ao iniciar a rede P2P.";
    elStatusText.className = "status-err";
    return;
  }
  showOnline(info);

  await Promise.all([loadContacts(), loadConnectedPeers()]);
  renderActivePeerHeader();
  renderPeersList();
  renderMessages();
}

document.addEventListener("DOMContentLoaded", init);
