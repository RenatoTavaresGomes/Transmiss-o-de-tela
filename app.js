/* ============================================================
   Transmissão de Tela — WebRTC via PeerJS (sem servidor próprio)
   Um PC compartilha a tela (Transmissor), um ou mais PCs assistem
   (Receptores). Tudo roda direto no navegador, hospedado como
   página estática (GitHub Pages).
   ============================================================ */

const $ = (sel) => document.querySelector(sel);

const screens = {
  choice: $("#screen-choice"),
  tx: $("#screen-tx"),
  rx: $("#screen-rx"),
};

const statusBadge = $("#status-badge");
const backBtn = $("#btn-back");

function showScreen(name) {
  Object.values(screens).forEach((el) => el.classList.add("hidden"));
  screens[name].classList.remove("hidden");
  backBtn.classList.toggle("hidden", name === "choice");
}

function setStatus(text, kind) {
  statusBadge.textContent = text;
  statusBadge.className = "badge badge-" + (kind || "off");
}

function randomId(prefix) {
  return prefix + "-" + Math.random().toString(36).slice(2, 8);
}

function buildShareLink(id) {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("role", "rx");
  url.searchParams.set("id", id);
  return url.toString();
}

/* ------------------------- navegação ------------------------- */

backBtn.addEventListener("click", () => {
  cleanupTx();
  cleanupRx();
  setStatus("desconectado", "off");
  showScreen("choice");
  history.replaceState(null, "", window.location.pathname);
});

$("#btn-choose-tx").addEventListener("click", () => {
  showScreen("tx");
});

$("#btn-choose-rx").addEventListener("click", () => {
  showScreen("rx");
});

/* ============================================================
   TRANSMISSOR
   ============================================================ */

let txPeer = null;
let txStream = null;
let txCalls = [];

$("#btn-tx-random").addEventListener("click", () => {
  $("#tx-id-input").value = randomId("sala");
});

$("#btn-tx-start").addEventListener("click", startTx);
$("#btn-tx-stop").addEventListener("click", stopTx);
$("#btn-copy-link").addEventListener("click", () => {
  const input = $("#tx-link-output");
  input.select();
  navigator.clipboard?.writeText(input.value).catch(() => {});
  logTx("Link copiado.");
});

function logTx(msg) {
  $("#tx-log").textContent = msg;
}

async function startTx() {
  let id = $("#tx-id-input").value.trim();
  if (!id) {
    id = randomId("sala");
    $("#tx-id-input").value = id;
  }

  try {
    txStream = await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: "always" },
      audio: true,
    });
  } catch (err) {
    logTx("Compartilhamento cancelado ou não permitido: " + err.message);
    return;
  }

  // se o usuário parar o compartilhamento pelo próprio navegador
  txStream.getVideoTracks()[0].addEventListener("ended", stopTx);

  $("#tx-preview").srcObject = txStream;

  setStatus("conectando...", "warn");
  txPeer = new Peer(id);

  txPeer.on("open", (openedId) => {
    setStatus("transmitindo", "ok");
    logTx("Sala aberta: " + openedId);

    const link = buildShareLink(openedId);
    $("#tx-link-output").value = link;
    $("#tx-qr").src =
      "https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=" +
      encodeURIComponent(link);

    $("#tx-setup").classList.add("hidden");
    $("#tx-live").classList.remove("hidden");
  });

  txPeer.on("call", (call) => {
    call.answer(txStream);
    txCalls.push(call);
    updateViewerCount();

    call.on("close", () => {
      txCalls = txCalls.filter((c) => c !== call);
      updateViewerCount();
    });
    call.on("error", () => {
      txCalls = txCalls.filter((c) => c !== call);
      updateViewerCount();
    });
  });

  txPeer.on("error", (err) => {
    if (err.type === "unavailable-id") {
      logTx("Esse ID já está em uso. Escolha outro nome de sala.");
      setStatus("erro", "err");
      txPeer.destroy();
      txPeer = null;
    } else {
      logTx("Erro: " + err.type);
      setStatus("erro", "err");
    }
  });

  txPeer.on("disconnected", () => {
    setStatus("reconectando...", "warn");
    txPeer.reconnect();
  });
}

function updateViewerCount() {
  $("#tx-viewer-count").textContent = String(txCalls.length);
}

function stopTx() {
  cleanupTx();
  setStatus("desconectado", "off");
  $("#tx-setup").classList.remove("hidden");
  $("#tx-live").classList.add("hidden");
  logTx("Transmissão encerrada.");
}

function cleanupTx() {
  txCalls.forEach((c) => c.close());
  txCalls = [];
  if (txStream) {
    txStream.getTracks().forEach((t) => t.stop());
    txStream = null;
  }
  if (txPeer) {
    txPeer.destroy();
    txPeer = null;
  }
}

/* ============================================================
   RECEPTOR
   ============================================================ */

let rxPeer = null;
let rxCall = null;
let rxReconnectTimer = null;

$("#btn-rx-connect").addEventListener("click", () => {
  const id = $("#rx-id-input").value.trim();
  if (id) connectRx(id);
});

$("#btn-rx-disconnect").addEventListener("click", () => {
  cleanupRx();
  setStatus("desconectado", "off");
  setRxOverlay("Aguardando conexão...");
  $("#rx-controls").classList.add("hidden");
});

$("#btn-rx-fullscreen").addEventListener("click", () => {
  const video = $("#rx-video");
  if (video.requestFullscreen) video.requestFullscreen();
});

function logRx(msg) {
  $("#rx-log").textContent = msg;
}

function setRxOverlay(text) {
  const overlay = $("#rx-overlay");
  if (text) {
    $("#rx-overlay-text").textContent = text;
    overlay.classList.remove("hidden");
  } else {
    overlay.classList.add("hidden");
  }
}

function connectRx(remoteId) {
  cleanupRx();
  setStatus("conectando...", "warn");
  setRxOverlay("Conectando à sala \"" + remoteId + "\"...");
  $("#rx-id-input").value = remoteId;

  rxPeer = new Peer();

  rxPeer.on("open", () => {
    // stream vazio: o receptor só recebe, não envia vídeo
    rxCall = rxPeer.call(remoteId, new MediaStream());

    rxCall.on("stream", (remoteStream) => {
      $("#rx-video").srcObject = remoteStream;
      setStatus("conectado", "ok");
      setRxOverlay(null);
      $("#rx-controls").classList.remove("hidden");
      logRx("Conectado à sala " + remoteId);
    });

    rxCall.on("close", () => {
      setStatus("desconectado", "off");
      setRxOverlay("O transmissor encerrou a sessão.");
      $("#rx-controls").classList.add("hidden");
    });

    rxCall.on("error", (err) => {
      logRx("Erro na chamada: " + err);
    });
  });

  rxPeer.on("error", (err) => {
    if (err.type === "peer-unavailable") {
      setStatus("erro", "err");
      setRxOverlay('Sala "' + remoteId + '" não encontrada. Verifique o ID e tente de novo.');
    } else {
      setStatus("erro", "err");
      setRxOverlay("Erro de conexão: " + err.type);
    }
    logRx("Erro: " + err.type);
  });

  rxPeer.on("disconnected", () => {
    setStatus("reconectando...", "warn");
    clearTimeout(rxReconnectTimer);
    rxReconnectTimer = setTimeout(() => rxPeer && rxPeer.reconnect(), 1500);
  });
}

function cleanupRx() {
  clearTimeout(rxReconnectTimer);
  if (rxCall) {
    rxCall.close();
    rxCall = null;
  }
  if (rxPeer) {
    rxPeer.destroy();
    rxPeer = null;
  }
  $("#rx-video").srcObject = null;
}

/* ============================================================
   Entrada automática via link (?role=rx&id=XXXX)
   ============================================================ */

(function init() {
  const params = new URLSearchParams(window.location.search);
  const role = params.get("role");
  const id = params.get("id");

  if (role === "rx") {
    showScreen("rx");
    if (id) {
      $("#rx-id-input").value = id;
      connectRx(id);
    }
  } else if (role === "tx") {
    showScreen("tx");
  } else {
    showScreen("choice");
  }
})();

window.addEventListener("beforeunload", () => {
  cleanupTx();
  cleanupRx();
});
