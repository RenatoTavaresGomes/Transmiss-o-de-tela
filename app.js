/* ============================================================
   Transmissão de Tela — WebRTC via PeerJS (sem servidor próprio)

   UM LINK SÓ para todos:
   - Quem abre o link entra como RECEPTOR da sala e fica aguardando.
   - Qualquer um pode clicar em "Transmitir minha tela" e vira o
     TRANSMISSOR da sala; todos os outros passam a ver a tela dele.
   - Ao parar a transmissão, volta a ser receptor.
   - "?id=nome" no link escolhe outra sala.
   ============================================================ */

// >>> Nome fixo da sala padrão (use algo pouco óbvio) <<<
const SALA_PADRAO = "renato-tela-7k3q";

const RETRY_MS = 4000;          // intervalo entre tentativas
const VIDEO_WAIT_MS = 15000;    // tempo máx. esperando o vídeo após achar a sala
const TX_MAX_TENTATIVAS_ID = 6; // ~24 s tentando abrir a sala se o nome estiver ocupado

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

const FATAL_ERRORS = [
  "network", "server-error", "socket-error", "socket-closed",
  "ssl-unavailable", "unavailable-id",
];

const $ = (sel) => document.querySelector(sel);
const statusBadge = $("#status-badge");

let salaAtual = "";

function setStatus(text, kind) {
  statusBadge.textContent = text;
  statusBadge.className = "badge badge-" + (kind || "off");
}

function baseUrl() {
  return window.location.origin + window.location.pathname;
}

function linkDaSala(sala) {
  return sala === SALA_PADRAO
    ? baseUrl()
    : baseUrl() + "?id=" + encodeURIComponent(sala);
}

function mostrarTela(nome) {
  $("#screen-rx").classList.toggle("hidden", nome !== "rx");
  $("#screen-tx").classList.toggle("hidden", nome !== "tx");
}

/* ============================================================
   RECEPTOR
   ============================================================ */

let rxAtivo = false;
let rxPeer = null;
let rxConn = null;
let rxCall = null;
let rxRetryTimer = null;
let rxVideoTimer = null;
let rxAoVivo = false;

function logRx(msg) {
  $("#rx-log").textContent = msg;
}

function setRxOverlay(text, mostrarBotaoTx) {
  if (text) {
    $("#rx-overlay-text").textContent = text;
    $("#btn-overlay-tx").classList.toggle("hidden", !mostrarBotaoTx);
    $("#rx-overlay").classList.remove("hidden");
  } else {
    $("#rx-overlay").classList.add("hidden");
  }
}

function iniciarReceptor() {
  mostrarTela("rx");
  $("#rx-sala-input").value = salaAtual;
  rxAtivo = true;
  rxAoVivo = false;
  criarRxPeer();
}

function pararReceptor() {
  rxAtivo = false;
  rxAoVivo = false;
  clearTimeout(rxRetryTimer);
  clearTimeout(rxVideoTimer);
  if (rxConn) { const c = rxConn; rxConn = null; c.close(); }
  if (rxCall) { const c = rxCall; rxCall = null; c.close(); }
  if (rxPeer) { const p = rxPeer; rxPeer = null; p.destroy(); }
  $("#rx-video").srcObject = null;
}

function trocarSala(nova) {
  nova = (nova || "").trim();
  if (!nova) return;
  salaAtual = nova;
  $("#rx-sala-input").value = nova;
  history.replaceState(null, "", linkDaSala(nova));

  clearTimeout(rxRetryTimer);
  clearTimeout(rxVideoTimer);
  if (rxConn) { const c = rxConn; rxConn = null; c.close(); }
  if (rxCall) { const c = rxCall; rxCall = null; c.close(); }
  rxAoVivo = false;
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

  // o transmissor liga mandando a tela; o receptor só atende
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
      rxAoVivo = true;
      setStatus("ao vivo", "ok");
      setRxOverlay(null);
      logRx('Assistindo a sala "' + salaAtual + '".');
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
      rxAoVivo = false;
      setStatus("aguardando", "warn");
      setRxOverlay(
        'Ninguém está transmitindo na sala "' + salaAtual + '".\n' +
        "Aguardando... (tentando a cada " + RETRY_MS / 1000 + " s)",
        true
      );
      agendarTentativa();
      return;
    }

    if (FATAL_ERRORS.includes(err.type)) {
      setStatus("tentando...", "warn");
      setRxOverlay("Sem conexão com o servidor (" + err.type + ").\nTentando de novo...", true);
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

  const conn = rxPeer.connect(salaAtual, { reliable: true });
  rxConn = conn;

  conn.on("open", () => {
    if (conn !== rxConn) return;
    setRxOverlay("Transmissor encontrado.\nCarregando o vídeo...");
    rxVideoTimer = setTimeout(() => {
      if (conn === rxConn && !rxAoVivo) {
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
  rxAoVivo = false;
  $("#rx-video").srcObject = null;
  setStatus("aguardando", "warn");
  setRxOverlay("A transmissão foi interrompida.\nAguardando alguém transmitir...", true);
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
   TRANSMISSOR
   ============================================================ */

let txAtivo = false;
let txPeer = null;
let txStream = null;
let txViewers = new Map(); // peerId -> { conn, call }
let txRetryTimer = null;
let txTentativasId = 0;
let txAbriuSala = false;
let wakeLock = null;

function logTx(msg) {
  $("#tx-log").textContent = msg;
}

async function virarTransmissor() {
  // pega o nome que está no campo (caso tenha digitado e não clicado em Conectar)
  const digitada = $("#rx-sala-input").value.trim();
  if (digitada && digitada !== salaAtual) {
    salaAtual = digitada;
    history.replaceState(null, "", linkDaSala(salaAtual));
  }

  if (rxAoVivo) {
    logRx('Já tem alguém transmitindo na sala "' + salaAtual + '". Peça para ele parar ou use outro nome de sala.');
    return;
  }

  // celular / navegador sem suporte a captura de tela
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    const msg = !window.isSecureContext
      ? "A página não está em HTTPS — abra pelo link https:// do GitHub Pages."
      : "Este navegador/dispositivo não permite compartilhar a tela (celulares e tablets não suportam).\nTransmita a partir de um PC com Chrome ou Edge.";
    logRx(msg);
    alert(msg);
    return;
  }

  // pede a tela ANTES de sair do modo receptor (precisa ser no clique)
  logRx("Abrindo a janela de escolha da tela...");
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      audio: true,
    });
  } catch (err) {
    if (err.name === "NotAllowedError" || err.name === "AbortError") {
      // usuário cancelou OU permissão bloqueada → tenta explicar
      const msg =
        "A captura de tela foi cancelada ou bloqueada (" + err.name + ").\n" +
        "Se você não cancelou: clique no cadeado ao lado do endereço → Configurações do site → permita 'Compartilhar tela'. " +
        "No Mac, libere o navegador em Ajustes do Sistema → Privacidade → Gravação de Tela.";
      logRx(msg);
      return;
    }
    // outros erros: tenta de novo só com vídeo (alguns PCs falham ao capturar áudio)
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    } catch (err2) {
      const msg = "Não foi possível capturar a tela: " + err2.name + " — " + err2.message;
      logRx(msg);
      alert(msg);
      return;
    }
  }
  logRx("");

  pararReceptor();

  txStream = stream;
  txAtivo = true;
  txTentativasId = 0;
  txAbriuSala = false;
  txStream.getVideoTracks()[0].addEventListener("ended", pararTransmissor);

  mostrarTela("tx");
  $("#tx-sala-nome").textContent = salaAtual;
  $("#tx-preview").srcObject = txStream;
  const link = linkDaSala(salaAtual);
  $("#tx-link-output").value = link;
  $("#tx-qr").src =
    "https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=" +
    encodeURIComponent(link);
  logTx("");
  atualizarContagem();

  pedirWakeLock();
  criarTxPeer();
}

function criarTxPeer() {
  if (!txAtivo) return;
  clearTimeout(txRetryTimer);
  setStatus("abrindo sala...", "warn");

  const peer = new Peer(salaAtual, PEER_CONFIG);
  txPeer = peer;

  peer.on("open", () => {
    if (peer !== txPeer) return;
    txAbriuSala = true;
    txTentativasId = 0;
    setStatus("transmitindo", "ok");
    logTx('Sala "' + salaAtual + '" no ar. Aguardando receptores...');
  });

  // receptor abre canal de dados → transmissor liga mandando a tela
  peer.on("connection", (conn) => {
    conn.on("open", () => {
      if (!txAtivo || !txStream || peer !== txPeer) return;

      const antigo = txViewers.get(conn.peer);
      if (antigo) { antigo.call.close(); antigo.conn.close(); }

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
    setTimeout(() => {
      if (txAtivo && peer === txPeer && !peer.destroyed && peer.disconnected) {
        peer.reconnect();
      }
    }, 1000);
  });

  peer.on("error", (err) => {
    if (peer !== txPeer) return;

    if (err.type === "invalid-id") {
      pararTransmissor('Nome de sala inválido ("' + salaAtual + '"). Use só letras, números e hífen.');
      return;
    }

    if (err.type === "unavailable-id") {
      txTentativasId++;
      if (!txAbriuSala && txTentativasId >= TX_MAX_TENTATIVAS_ID) {
        pararTransmissor('Já tem outro transmissor usando a sala "' + salaAtual + '". Use outro nome de sala.');
        return;
      }
      logTx("Nome da sala ainda ocupado (talvez a sessão anterior). Tentando de novo...");
    } else if (FATAL_ERRORS.includes(err.type)) {
      logTx("Conexão com o servidor caiu (" + err.type + "). Tentando de novo...");
    } else {
      logTx("Aviso: " + err.type);
      return;
    }

    setStatus("tentando...", "warn");
    txPeer = null;
    peer.destroy();
    txViewers.clear();
    atualizarContagem();
    txRetryTimer = setTimeout(criarTxPeer, RETRY_MS);
  });
}

function atualizarContagem() {
  $("#tx-viewer-count").textContent = String(txViewers.size);
}

function pararTransmissor(mensagem) {
  if (!txAtivo) return;
  txAtivo = false;
  clearTimeout(txRetryTimer);
  txViewers.forEach((e) => { e.call.close(); e.conn.close(); });
  txViewers.clear();
  if (txStream) {
    txStream.getTracks().forEach((t) => t.stop());
    txStream = null;
  }
  if (txPeer) { const p = txPeer; txPeer = null; p.destroy(); }
  $("#tx-preview").srcObject = null;
  liberarWakeLock();

  // volta a ser receptor da mesma sala
  iniciarReceptor();
  logRx(typeof mensagem === "string" ? mensagem : "Você parou de transmitir.");
}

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
   BOTÕES (ligados uma vez só)
   ============================================================ */

$("#rx-sala-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  trocarSala($("#rx-sala-input").value);
});
$("#btn-rx-padrao").addEventListener("click", () => trocarSala(SALA_PADRAO));
$("#btn-rx-tx").addEventListener("click", virarTransmissor);
$("#btn-overlay-tx").addEventListener("click", virarTransmissor);

$("#btn-rx-fullscreen").addEventListener("click", () => {
  const wrap = $("#rx-video-wrap");
  const video = $("#rx-video");
  if (document.fullscreenElement) document.exitFullscreen();
  else if (wrap.requestFullscreen) wrap.requestFullscreen();
  else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); // iPhone
});

$("#btn-rx-sound").addEventListener("click", () => {
  const video = $("#rx-video");
  video.muted = !video.muted;
  $("#btn-rx-sound").textContent = video.muted ? "🔇 Ativar som" : "🔊 Som ativo";
  video.play().catch(() => {});
});

$("#btn-tx-stop").addEventListener("click", () => pararTransmissor());
$("#btn-copy-link").addEventListener("click", () => {
  const input = $("#tx-link-output");
  input.select();
  navigator.clipboard?.writeText(input.value).catch(() => {});
  logTx("Link copiado.");
});

/* ============================================================
   INÍCIO
   ============================================================ */

(function init() {
  const params = new URLSearchParams(window.location.search);
  salaAtual = (params.get("id") || params.get("sala") || SALA_PADRAO).trim();
  iniciarReceptor();
})();

window.addEventListener("beforeunload", () => {
  rxAtivo = false;
  txAtivo = false;
  if (txPeer) txPeer.destroy();
  if (rxPeer) rxPeer.destroy();
});
