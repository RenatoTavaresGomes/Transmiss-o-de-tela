/* ============================================================
   Transmissão de Tela — WebRTC via PeerJS (sem servidor próprio)

   - Link normal do site        → RECEPTOR (entra direto na sala padrão)
   - Link do site + "?tx"       → TRANSMISSOR (compartilha a tela)
   - Link do site + "?id=nome"  → RECEPTOR de outra sala

   O transmissor liga primeiro e fica no ar. Qualquer dispositivo
   que abrir o link conecta sozinho; se o transmissor ainda não
   estiver no ar (ou cair), o receptor fica tentando de novo.
   ============================================================ */

// >>> Troque aqui o nome fixo da sala (use algo pouco óbvio) <<<
const SALA_PADRAO = "renato-tela-7k3q";

const RETRY_MS = 4000;        // intervalo entre tentativas
const VIDEO_WAIT_MS = 15000;  // tempo máx. esperando o vídeo após achar a sala

const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:global.stun.twilio.com:3478" },
    ],
  },
};

// erros que derrubam o Peer e exigem recriá-lo
const FATAL_ERRORS = [
  "network", "server-error", "socket-error", "socket-closed",
  "ssl-unavailable", "unavailable-id",
];

const $ = (sel) => document.querySelector(sel);
const statusBadge = $("#status-badge");

function setStatus(text, kind) {
  statusBadge.textContent = text;
  statusBadge.className = "badge badge-" + (kind || "off");
}

function baseUrl() {
  return window.location.origin + window.location.pathname;
}

function linkReceptor(sala) {
  return sala === SALA_PADRAO
    ? baseUrl()
    : baseUrl() + "?id=" + encodeURIComponent(sala);
}

/* ============================================================
   TRANSMISSOR
   ============================================================ */

let txAtivo = false;
let txSala = "";
let txPeer = null;
let txStream = null;
let txViewers = new Map(); // peerId -> { conn, call }
let txRetryTimer = null;
let wakeLock = null;

function logTx(msg) {
  $("#tx-log").textContent = msg;
}

function initTx() {
  $("#screen-tx").classList.remove("hidden");
  $("#tx-id-input").value = localStorage.getItem("sala-tx") || SALA_PADRAO;

  $("#btn-tx-padrao").addEventListener("click", () => {
    $("#tx-id-input").value = SALA_PADRAO;
    try { localStorage.removeItem("sala-tx"); } catch (e) {}
  });
  $("#btn-tx-random").addEventListener("click", () => {
    $("#tx-id-input").value = "sala-" + Math.random().toString(36).slice(2, 8);
  });
  $("#btn-tx-start").addEventListener("click", startTx);
  $("#btn-tx-stop").addEventListener("click", stopTx);
  $("#btn-copy-link").addEventListener("click", () => {
    const input = $("#tx-link-output");
    input.select();
    navigator.clipboard?.writeText(input.value).catch(() => {});
    logTx("Link copiado.");
  });
}

async function startTx() {
  txSala = $("#tx-id-input").value.trim() || SALA_PADRAO;
  $("#tx-id-input").value = txSala;
  try { localStorage.setItem("sala-tx", txSala); } catch (e) {}

  try {
    txStream = await navigator.mediaDevices.getDisplayMedia({
      video: { cursor: "always", frameRate: { ideal: 30 } },
      audio: true,
    });
  } catch (err) {
    logTx("Compartilhamento cancelado ou não permitido: " + err.message);
    return;
  }

  // parar pelo botão do próprio navegador encerra tudo
  txStream.getVideoTracks()[0].addEventListener("ended", stopTx);

  txAtivo = true;
  $("#tx-preview").srcObject = txStream;

  const link = linkReceptor(txSala);
  $("#tx-link-output").value = link;
  $("#tx-qr").src =
    "https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=" +
    encodeURIComponent(link);

  $("#tx-setup").classList.add("hidden");
  $("#tx-live").classList.remove("hidden");

  pedirWakeLock();
  criarTxPeer();
}

function criarTxPeer() {
  if (!txAtivo) return;
  clearTimeout(txRetryTimer);
  setStatus("abrindo sala...", "warn");

  const peer = new Peer(txSala, PEER_CONFIG);
  txPeer = peer;

  peer.on("open", () => {
    if (peer !== txPeer) return;
    setStatus("no ar", "ok");
    logTx('Sala "' + txSala + '" no ar. Aguardando receptores...');
  });

  // receptor abre canal de dados → transmissor liga mandando a tela
  peer.on("connection", (conn) => {
    conn.on("open", () => {
      if (!txAtivo || !txStream || peer !== txPeer) return;

      // se o mesmo receptor reconectou, fecha a sessão antiga
      const antigo = txViewers.get(conn.peer);
      if (antigo) {
        antigo.call.close();
        antigo.conn.close();
      }

      const call = peer.call(conn.peer, txStream);
      const entry = { conn, call };
      txViewers.set(conn.peer, entry);
      atualizarContagem();

      const remover = () => {
        if (txViewers.get(conn.peer) === entry) {
          txViewers.delete(conn.peer);
          atualizarContagem();
        }
      };
      call.on("close", remover);
      call.on("error", remover);
      conn.on("close", () => { call.close(); remover(); });
      conn.on("error", () => { call.close(); remover(); });
    });
  });

  peer.on("disconnected", () => {
    if (!txAtivo || peer !== txPeer || peer.destroyed) return;
    setStatus("reconectando...", "warn");
    // perdeu só o servidor de sinalização; receptores já conectados seguem vendo
    setTimeout(() => {
      if (txAtivo && peer === txPeer && !peer.destroyed && peer.disconnected) {
        peer.reconnect();
      }
    }, 1000);
  });

  peer.on("error", (err) => {
    if (peer !== txPeer) return;

    if (err.type === "invalid-id") {
      logTx("Nome de sala inválido. Use só letras, números e hífen.");
      setStatus("erro", "err");
      stopTx();
      return;
    }

    if (FATAL_ERRORS.includes(err.type)) {
      if (err.type === "unavailable-id") {
        logTx("A sala ainda está presa pela sessão anterior (ex: página recarregada). Tentando de novo...");
      } else {
        logTx("Conexão com o servidor caiu (" + err.type + "). Tentando de novo...");
      }
      setStatus("tentando...", "warn");
      txPeer = null;
      peer.destroy();
      txViewers.clear();
      atualizarContagem();
      txRetryTimer = setTimeout(criarTxPeer, RETRY_MS);
    } else {
      logTx("Aviso: " + err.type);
    }
  });
}

function atualizarContagem() {
  $("#tx-viewer-count").textContent = String(txViewers.size);
}

function stopTx() {
  txAtivo = false;
  clearTimeout(txRetryTimer);
  txViewers.forEach((e) => { e.call.close(); e.conn.close(); });
  txViewers.clear();
  atualizarContagem();
  if (txStream) {
    txStream.getTracks().forEach((t) => t.stop());
    txStream = null;
  }
  if (txPeer) {
    const p = txPeer;
    txPeer = null;
    p.destroy();
  }
  liberarWakeLock();
  setStatus("desconectado", "off");
  $("#tx-setup").classList.remove("hidden");
  $("#tx-live").classList.add("hidden");
  logTx("Transmissão encerrada.");
}

// evita que a tela do PC transmissor apague/durma
async function pedirWakeLock() {
  try {
    if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
  } catch (e) {}
}
function liberarWakeLock() {
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}
document.addEventListener("visibilitychange", () => {
  if (txAtivo && document.visibilityState === "visible") pedirWakeLock();
});

/* ============================================================
   RECEPTOR
   ============================================================ */

let rxAtivo = false;
let rxSala = "";
let rxPeer = null;
let rxConn = null;
let rxCall = null;
let rxRetryTimer = null;
let rxVideoTimer = null;

function logRx(msg) {
  $("#rx-log").textContent = msg;
}

function setRxOverlay(text) {
  if (text) {
    $("#rx-overlay-text").textContent = text;
    $("#rx-overlay").classList.remove("hidden");
  } else {
    $("#rx-overlay").classList.add("hidden");
  }
}

function initRx(sala) {
  $("#screen-rx").classList.remove("hidden");
  rxSala = sala;
  rxAtivo = true;

  const video = $("#rx-video");
  const btnSom = $("#btn-rx-sound");

  $("#btn-rx-fullscreen").addEventListener("click", () => {
    const wrap = $("#rx-video-wrap");
    if (document.fullscreenElement) document.exitFullscreen();
    else if (wrap.requestFullscreen) wrap.requestFullscreen();
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); // iPhone
  });

  btnSom.addEventListener("click", () => {
    video.muted = !video.muted;
    btnSom.textContent = video.muted ? "🔇 Ativar som" : "🔊 Som ativo";
    video.play().catch(() => {});
  });

  // trocar de sala a qualquer momento
  $("#rx-sala-input").value = rxSala;
  $("#rx-sala-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    trocarSala($("#rx-sala-input").value);
  });
  $("#btn-rx-padrao").addEventListener("click", () => trocarSala(SALA_PADRAO));

  criarRxPeer();
}

function trocarSala(nova) {
  nova = (nova || "").trim();
  if (!nova) return;
  rxSala = nova;
  $("#rx-sala-input").value = nova;

  // atualiza o link na barra de endereço (sem recarregar)
  const url = nova === SALA_PADRAO ? baseUrl() : baseUrl() + "?id=" + encodeURIComponent(nova);
  history.replaceState(null, "", url);

  // cancela tudo da sala anterior
  clearTimeout(rxRetryTimer);
  clearTimeout(rxVideoTimer);
  if (rxConn) { const c = rxConn; rxConn = null; c.close(); }
  if (rxCall) { const c = rxCall; rxCall = null; c.close(); }
  $("#rx-video").srcObject = null;
  logRx("");

  setStatus("conectando...", "warn");
  setRxOverlay('Conectando à sala "' + nova + '"...');

  if (rxPeer && rxPeer.open && !rxPeer.destroyed && !rxPeer.disconnected) {
    tentarConectar();
  } else {
    if (rxPeer) { const p = rxPeer; rxPeer = null; p.destroy(); }
    criarRxPeer();
  }
}

function criarRxPeer() {
  if (!rxAtivo) return;
  setStatus("conectando...", "warn");
  setRxOverlay("Conectando...");

  const peer = new Peer(PEER_CONFIG);
  rxPeer = peer;

  peer.on("open", () => {
    if (peer !== rxPeer) return;
    tentarConectar();
  });

  // o transmissor liga de volta mandando a tela; aqui só atende
  peer.on("call", (call) => {
    if (peer !== rxPeer) return;
    if (rxCall) rxCall.close();
    rxCall = call;
    call.answer();

    call.on("stream", (stream) => {
      if (call !== rxCall) return;
      clearTimeout(rxVideoTimer);
      const video = $("#rx-video");
      video.srcObject = stream;
      video.play().catch(() => {});
      setStatus("ao vivo", "ok");
      setRxOverlay(null);
      logRx('Assistindo a sala "' + rxSala + '".');
    });

    call.on("close", () => { if (call === rxCall) perdeuTransmissao(); });
    call.on("error", () => { if (call === rxCall) perdeuTransmissao(); });
  });

  peer.on("disconnected", () => {
    if (!rxAtivo || peer !== rxPeer || peer.destroyed) return;
    setTimeout(() => {
      if (rxAtivo && peer === rxPeer && !peer.destroyed && peer.disconnected) {
        peer.reconnect();
      }
    }, 1000);
  });

  peer.on("error", (err) => {
    if (peer !== rxPeer) return;

    if (err.type === "peer-unavailable") {
      // transmissor ainda não está no ar → continua tentando
      setStatus("aguardando", "warn");
      setRxOverlay(
        'Sala "' + rxSala + '" não está no ar.\n' +
        "Aguardando o transmissor... (tentando a cada " + RETRY_MS / 1000 + " s)\n\n" +
        "Nome errado? Corrija no campo acima e clique em Conectar."
      );
      agendarTentativa();
      return;
    }

    if (FATAL_ERRORS.includes(err.type)) {
      setStatus("tentando...", "warn");
      setRxOverlay("Sem conexão com o servidor (" + err.type + ").\nTentando de novo...");
      rxPeer = null;
      peer.destroy();
      clearTimeout(rxRetryTimer);
      rxRetryTimer = setTimeout(criarRxPeer, RETRY_MS);
      return;
    }

    logRx("Aviso: " + err.type);
  });
}

function tentarConectar() {
  if (!rxAtivo || !rxPeer || rxPeer.destroyed) return;
  clearTimeout(rxRetryTimer);
  clearTimeout(rxVideoTimer);

  if (rxConn) { const c = rxConn; rxConn = null; c.close(); }
  if (rxCall) { const c = rxCall; rxCall = null; c.close(); }

  const conn = rxPeer.connect(rxSala, { reliable: true });
  rxConn = conn;

  conn.on("open", () => {
    if (conn !== rxConn) return;
    setRxOverlay("Transmissor encontrado.\nCarregando o vídeo...");
    // se o vídeo não chegar, recomeça
    rxVideoTimer = setTimeout(() => {
      if (conn === rxConn && !rxCall) {
        setRxOverlay("O vídeo não chegou (a rede pode estar bloqueando).\nTentando de novo...");
        agendarTentativa();
      }
    }, VIDEO_WAIT_MS);
  });

  conn.on("close", () => { if (conn === rxConn) perdeuTransmissao(); });
  conn.on("error", () => { if (conn === rxConn) perdeuTransmissao(); });
}

function perdeuTransmissao() {
  if (!rxAtivo) return;
  $("#rx-video").srcObject = null;
  setStatus("aguardando", "warn");
  setRxOverlay("A transmissão foi interrompida.\nAguardando o transmissor voltar...");
  agendarTentativa();
}

function agendarTentativa() {
  clearTimeout(rxRetryTimer);
  rxRetryTimer = setTimeout(() => {
    if (!rxAtivo) return;
    if (rxPeer && !rxPeer.destroyed && !rxPeer.disconnected) {
      tentarConectar();
    } else {
      if (rxPeer) { const p = rxPeer; rxPeer = null; p.destroy(); }
      criarRxPeer();
    }
  }, RETRY_MS);
}

/* ============================================================
   INÍCIO — decide o modo pelo link
   ============================================================ */

(function init() {
  const params = new URLSearchParams(window.location.search);
  const ehTransmissor = params.has("tx") || params.get("role") === "tx";

  if (ehTransmissor) {
    initTx();
  } else {
    const sala = (params.get("id") || params.get("sala") || SALA_PADRAO).trim();
    initRx(sala);
  }
})();

window.addEventListener("beforeunload", () => {
  rxAtivo = false;
  if (txPeer) txPeer.destroy();
  if (rxPeer) rxPeer.destroy();
});
