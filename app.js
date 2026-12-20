/* ============================================================
   Transmissão de Tela — WebRTC via PeerJS (sem servidor próprio)

   UM LINK SÓ para todos:
   - Quem abre o link entra como RECEPTOR da sala e fica aguardando.
   - Qualquer um pode clicar em "Transmitir minha tela" e vira o
     TRANSMISSOR da sala; todos os outros passam a ver a tela dele.
   - Ao parar a transmissão, volta a ser receptor.
   - "?id=nome" no link escolhe outra sala.

   RESTRIÇÃO POR GPS (config.js → GPS):
   - O transmissor guarda a área permitida.
   - Cada receptor envia a posição do GPS a cada poucos segundos.
   - O transmissor só manda o vídeo enquanto o receptor estiver
     dentro da área; saiu, perdeu o sinal ou parou de enviar → corta.
   ============================================================ */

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
   GEOMETRIA (área permitida)
   ============================================================ */

// área usada pelo transmissor: a salva neste navegador (area.html) ou a do config.js
function areaDoTransmissor() {
  try {
    const salva = JSON.parse(localStorage.getItem("area-permitida") || "null");
    if (Array.isArray(salva) && salva.length >= 3) return { pontos: salva, origem: "salva neste navegador" };
  } catch (e) {}
  if (Array.isArray(GPS.AREA) && GPS.AREA.length >= 3) return { pontos: GPS.AREA, origem: "config.js" };
  return { pontos: [], origem: "" };
}

// ponto dentro do polígono (ray casting) — [lat, lng]
function dentroDoPoligono(lat, lng, poligono) {
  let dentro = false;
  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i++) {
    const [yi, xi] = poligono[i];
    const [yj, xj] = poligono[j];
    const cruza = (yi > lat) !== (yj > lat) &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (cruza) dentro = !dentro;
  }
  return dentro;
}

// distância aproximada (m) do ponto até a borda do polígono
function distanciaAteBorda(lat, lng, poligono) {
  const R = 6371000;
  const kx = Math.cos((lat * Math.PI) / 180) * (Math.PI / 180) * R;
  const ky = (Math.PI / 180) * R;
  let min = Infinity;
  for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i++) {
    const ax = (poligono[j][1] - lng) * kx, ay = (poligono[j][0] - lat) * ky;
    const bx = (poligono[i][1] - lng) * kx, by = (poligono[i][0] - lat) * ky;
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    min = Math.min(min, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return min;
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
let rxBloqueado = false;
let rxGpsWatch = null;
let rxGpsTimer = null;
let rxUltimaPos = null;

function logRx(msg) {
  $("#rx-log").textContent = msg;
}

// pode transmitir só quem é PC com captura de tela (celular não suporta)
const PODE_TRANSMITIR =
  !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) &&
  !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

// tipo: "load" (carregando) | "wait" (aguardando) | "gps" | "block" (bloqueado)
function setRxOverlay(text, mostrarBotaoTx, tipo) {
  const overlay = $("#rx-overlay");
  if (!text) {
    overlay.classList.add("hidden");
    return;
  }
  const [titulo, ...resto] = text.split("\n");
  $("#rx-overlay-titulo").textContent = titulo;
  $("#rx-overlay-text").textContent = resto.join("\n").trim();
  overlay.dataset.tipo = tipo || "load";
  $("#btn-overlay-tx").classList.toggle("hidden", !(mostrarBotaoTx && PODE_TRANSMITIR));
  overlay.classList.remove("hidden");
}

function atualizarChipSala() {
  $("#sala-chip-nome").textContent = salaAtual === SALA_PADRAO ? "principal" : salaAtual;
}

function iniciarReceptor() {
  mostrarTela("rx");
  $("#rx-sala-input").value = salaAtual;
  atualizarChipSala();
  rxAtivo = true;
  rxAoVivo = false;
  rxBloqueado = false;
  criarRxPeer();
}

function fecharConexaoRx() {
  clearTimeout(rxVideoTimer);
  pararGpsRx();
  rxBloqueado = false;
  if (rxConn) { const c = rxConn; rxConn = null; c.close(); }
  if (rxCall) { const c = rxCall; rxCall = null; c.close(); }
}

function pararReceptor() {
  rxAtivo = false;
  rxAoVivo = false;
  clearTimeout(rxRetryTimer);
  fecharConexaoRx();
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
  fecharConexaoRx();
  rxAoVivo = false;
  $("#rx-video").srcObject = null;
  logRx("");

  setStatus("conectando...", "warn");
  setRxOverlay("Conectando\nSala " + nova, false, "load");
  atualizarChipSala();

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
  setRxOverlay("Conectando\nLocalizando a transmissão...", false, "load");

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
      rxBloqueado = false;
      resetZoom();
      setStatus("ao vivo", "ok");
      setRxOverlay(null);
      logRx('Assistindo a sala "' + salaAtual + '".');
    });

    const fim = () => {
      if (call !== rxCall) return;
      rxCall = null;
      if (rxBloqueado) return; // corte pelo GPS: a mensagem já foi mostrada
      perdeuTransmissao();
    };
    call.on("close", fim);
    call.on("error", fim);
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
        "Aguardando transmissão\n" +
        "Nenhuma tela está sendo transmitida no momento.\n" +
        "A imagem aparece automaticamente assim que a transmissão começar.",
        true, "wait"
      );
      agendarTentativa();
      return;
    }

    if (FATAL_ERRORS.includes(err.type)) {
      setStatus("tentando...", "warn");
      setRxOverlay("Sem conexão\nVerifique a internet do aparelho. Tentando novamente...", false, "wait");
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
  fecharConexaoRx();

  const conn = rxPeer.connect(salaAtual, { reliable: true, serialization: "json" });
  rxConn = conn;

  conn.on("open", () => {
    if (conn !== rxConn) return;
    setRxOverlay("Conectando\nTransmissão encontrada. Carregando a imagem...", false, "load");
    esperarVideo(conn);
  });

  conn.on("data", (msg) => {
    if (conn !== rxConn || !msg || typeof msg !== "object") return;
    tratarMensagemRx(conn, msg);
  });

  conn.on("close", () => { if (conn === rxConn) { rxConn = null; pararGpsRx(); perdeuTransmissao(); } });
  conn.on("error", () => { if (conn === rxConn) { rxConn = null; pararGpsRx(); perdeuTransmissao(); } });
}

function esperarVideo(conn) {
  clearTimeout(rxVideoTimer);
  rxVideoTimer = setTimeout(() => {
    if (conn === rxConn && !rxAoVivo && !rxBloqueado) {
      setRxOverlay("A imagem não chegou\nA rede pode estar bloqueando a conexão. Tentando novamente...", false, "wait");
      agendarTentativa();
    }
  }, VIDEO_WAIT_MS);
}

function tratarMensagemRx(conn, msg) {
  switch (msg.tipo) {
    case "exigeGps":
      clearTimeout(rxVideoTimer);
      setRxOverlay(
        "Verificando sua localização\n" +
        "Esta visualização é liberada somente dentro da área operacional.\n" +
        "Permita o acesso à localização quando o navegador pedir.",
        false, "gps"
      );
      iniciarGpsRx(conn, msg);
      break;

    case "bloqueado":
      clearTimeout(rxVideoTimer);
      clearTimeout(rxRetryTimer); // continua conectado, só sem vídeo
      rxBloqueado = true;
      rxAoVivo = false;
      $("#rx-video").srcObject = null;
      resetZoom();
      setStatus("bloqueado", "err");
      setRxOverlay(
        "Acesso bloqueado\n" + msg.motivo +
        "\nA imagem volta automaticamente quando você estiver dentro da área autorizada.",
        false, "block"
      );
      break;

    case "liberado":
      rxBloqueado = false;
      if (!rxAoVivo) {
        setRxOverlay("Localização confirmada\nCarregando a imagem...", false, "load");
        esperarVideo(conn);
      }
      break;
  }
}

function iniciarGpsRx(conn, cfg) {
  pararGpsRx();

  if (!("geolocation" in navigator)) {
    conn.send({ tipo: "gpsErro", motivo: "aparelho sem GPS/localização" });
    return;
  }

  const enviar = () => {
    if (conn !== rxConn || !conn.open) return;
    if (!rxUltimaPos) return;
    const c = rxUltimaPos.coords;
    conn.send({
      tipo: "pos",
      lat: c.latitude,
      lng: c.longitude,
      precisao: c.accuracy,
      idadeMs: Date.now() - rxUltimaPos.timestamp,
    });
  };

  rxGpsWatch = navigator.geolocation.watchPosition(
    (pos) => { rxUltimaPos = pos; enviar(); },
    (err) => {
      const motivos = {
        1: "permissão de localização negada",
        2: "localização indisponível (ligue o GPS)",
        3: "GPS demorou para responder",
      };
      const motivo = motivos[err.code] || "erro de GPS";
      if (conn === rxConn && conn.open) conn.send({ tipo: "gpsErro", motivo });
      if (err.code === 1) {
        rxBloqueado = true;
        setStatus("bloqueado", "err");
        setRxOverlay(
          "Localização não permitida\n" +
          "Toque no cadeado ao lado do endereço → Permissões → Localização → Permitir e recarregue a página.\n" +
          "Confira também se a localização do celular está ligada.",
          false, "block"
        );
      }
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 }
  );

  // reenvia periodicamente (mostra que continua ativo)
  rxGpsTimer = setInterval(enviar, (cfg && cfg.intervaloMs) || GPS.INTERVALO_MS);
}

function pararGpsRx() {
  if (rxGpsWatch !== null) {
    navigator.geolocation.clearWatch(rxGpsWatch);
    rxGpsWatch = null;
  }
  clearInterval(rxGpsTimer);
  rxGpsTimer = null;
  rxUltimaPos = null;
}

function perdeuTransmissao() {
  if (!rxAtivo) return;
  rxAoVivo = false;
  rxBloqueado = false;
  $("#rx-video").srcObject = null;
  resetZoom();
  setStatus("aguardando", "warn");
  setRxOverlay("Transmissão interrompida\nAguardando a transmissão ser retomada...", true, "wait");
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
let txViewers = new Map(); // peerId -> entry
let txRetryTimer = null;
let txWatchdog = null;
let txTentativasId = 0;
let txAbriuSala = false;
let txArea = { pontos: [], origem: "" };
let wakeLock = null;

function logTx(msg) {
  $("#tx-log").textContent = msg;
}

function gpsAtivoNoTx() {
  return GPS.ATIVO && txArea.pontos.length >= 3;
}

async function virarTransmissor() {
  const digitada = $("#rx-sala-input").value.trim();
  if (digitada && digitada !== salaAtual) {
    salaAtual = digitada;
    history.replaceState(null, "", linkDaSala(salaAtual));
  }

  if (rxAoVivo || rxBloqueado || (rxConn && rxConn.open)) {
    logRx('Já tem alguém transmitindo na sala "' + salaAtual + '". Peça para ele parar ou use outro nome de sala.');
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    const msg = !window.isSecureContext
      ? "A página não está em HTTPS — abra pelo link https:// do GitHub Pages."
      : "Este navegador/dispositivo não permite compartilhar a tela (celulares e tablets não suportam).\nTransmita a partir de um PC com Chrome ou Edge.";
    logRx(msg);
    alert(msg);
    return;
  }

  logRx("Abrindo a janela de escolha da tela...");
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      audio: true,
    });
  } catch (err) {
    if (err.name === "NotAllowedError" || err.name === "AbortError") {
      logRx(
        "A captura de tela foi cancelada ou bloqueada (" + err.name + ").\n" +
        "Se você não cancelou: clique no cadeado ao lado do endereço → Configurações do site → permita 'Compartilhar tela'."
      );
      return;
    }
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
  txArea = areaDoTransmissor();
  txStream.getVideoTracks()[0].addEventListener("ended", () => pararTransmissor());

  mostrarTela("tx");
  $("#tx-sala-nome").textContent = salaAtual;
  $("#tx-preview").srcObject = txStream;
  const link = linkDaSala(salaAtual);
  $("#tx-link-output").value = link;
  $("#tx-qr").src =
    "https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=" +
    encodeURIComponent(link);
  logTx("");
  mostrarInfoArea();
  atualizarListaReceptores();

  pedirWakeLock();
  clearInterval(txWatchdog);
  txWatchdog = setInterval(verificarReceptoresParados, 2000);
  criarTxPeer();
}

function mostrarInfoArea() {
  const el = $("#tx-area-info");
  if (!GPS.ATIVO) {
    el.textContent = "Restrição por localização desligada (config.js → GPS.ATIVO = false). Qualquer pessoa com o link pode assistir.";
    el.className = "area-info area-off";
  } else if (txArea.pontos.length < 3) {
    el.textContent = "Área não definida — qualquer pessoa com o link pode assistir. Marque a área autorizada.";
    el.className = "area-info area-warn";
  } else {
    el.textContent =
      "Ativa — somente aparelhos dentro da área (" + txArea.pontos.length + " pontos, " + txArea.origem + ") " +
      "com GPS de até ±" + GPS.PRECISAO_MAX_M + " m.";
    el.className = "area-info area-on";
  }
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

  peer.on("connection", (conn) => {
    conn.on("open", () => {
      if (!txAtivo || !txStream || peer !== txPeer) return;

      const antigo = txViewers.get(conn.peer);
      if (antigo) removerReceptor(antigo);

      const entry = {
        id: conn.peer,
        conn,
        call: null,
        estado: "aguardando GPS",
        detalhe: "",
        ultimaMsg: Date.now(),
      };
      txViewers.set(conn.peer, entry);

      if (gpsAtivoNoTx()) {
        conn.send({ tipo: "exigeGps", intervaloMs: GPS.INTERVALO_MS, precisaoMaxM: GPS.PRECISAO_MAX_M });
      } else {
        liberarReceptor(entry);
      }
      atualizarListaReceptores();
    });

    conn.on("data", (msg) => {
      const entry = txViewers.get(conn.peer);
      if (!entry || entry.conn !== conn || !msg || typeof msg !== "object") return;
      if (msg.tipo === "pos") avaliarPosicao(entry, msg);
      else if (msg.tipo === "gpsErro") bloquearReceptor(entry, "Sem GPS: " + msg.motivo + ".", "sem GPS");
    });

    conn.on("close", () => {
      const entry = txViewers.get(conn.peer);
      if (entry && entry.conn === conn) removerReceptor(entry);
    });
    conn.on("error", () => {
      const entry = txViewers.get(conn.peer);
      if (entry && entry.conn === conn) removerReceptor(entry);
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
    txViewers.forEach(removerReceptor);
    txRetryTimer = setTimeout(criarTxPeer, RETRY_MS);
  });
}

function avaliarPosicao(entry, msg) {
  entry.ultimaMsg = Date.now();
  const lat = Number(msg.lat), lng = Number(msg.lng);
  const precisao = Math.round(Number(msg.precisao));
  const idade = Number(msg.idadeMs) || 0;

  if (!isFinite(lat) || !isFinite(lng)) {
    bloquearReceptor(entry, "Posição inválida.", "posição inválida");
    return;
  }
  if (idade > GPS.TIMEOUT_MS) {
    bloquearReceptor(entry, "Localização desatualizada. Deixe a página aberta na tela.", "posição antiga");
    return;
  }
  if (!(precisao <= GPS.PRECISAO_MAX_M)) {
    bloquearReceptor(
      entry,
      "Sinal de GPS fraco (±" + precisao + " m). Vá para um lugar mais aberto ou ative a 'localização precisa'.",
      "GPS fraco ±" + precisao + " m"
    );
    return;
  }
  if (!dentroDoPoligono(lat, lng, txArea.pontos)) {
    const d = Math.round(distanciaAteBorda(lat, lng, txArea.pontos));
    bloquearReceptor(entry, "Você está fora da área autorizada (≈" + d + " m da borda).", "fora (" + d + " m)");
    return;
  }

  entry.detalhe = "dentro ±" + precisao + " m";
  liberarReceptor(entry);
}

function liberarReceptor(entry) {
  if (!txAtivo || !txPeer || !txStream) return;
  const estavaLiberado = entry.estado === "assistindo";
  entry.estado = "assistindo";

  if (!entry.call) {
    if (entry.conn.open) entry.conn.send({ tipo: "liberado" });
    const call = txPeer.call(entry.id, txStream);
    entry.call = call;
    const fim = () => {
      if (entry.call === call) {
        entry.call = null;
        if (entry.estado === "assistindo") entry.estado = "reconectando";
        atualizarListaReceptores();
      }
    };
    call.on("close", fim);
    call.on("error", fim);
  } else if (!estavaLiberado && entry.conn.open) {
    entry.conn.send({ tipo: "liberado" });
  }
  atualizarListaReceptores();
}

function bloquearReceptor(entry, motivo, resumo) {
  entry.estado = "bloqueado";
  entry.detalhe = resumo;
  if (entry.conn.open) entry.conn.send({ tipo: "bloqueado", motivo });
  if (entry.call) {
    const c = entry.call;
    entry.call = null;
    c.close();
  }
  atualizarListaReceptores();
}

function removerReceptor(entry) {
  if (entry.call) { const c = entry.call; entry.call = null; c.close(); }
  if (entry.conn.open) entry.conn.close();
  if (txViewers.get(entry.id) === entry) txViewers.delete(entry.id);
  atualizarListaReceptores();
}

// receptor parou de mandar posição (fechou o app, tela apagou, tirou o GPS)
function verificarReceptoresParados() {
  if (!gpsAtivoNoTx()) return;
  const agora = Date.now();
  txViewers.forEach((entry) => {
    if (agora - entry.ultimaMsg > GPS.TIMEOUT_MS && entry.estado !== "bloqueado") {
      bloquearReceptor(entry, "Sem atualização da localização. Mantenha a página aberta e o GPS ligado.", "sem posição");
    }
  });
}

function atualizarListaReceptores() {
  const lista = [...txViewers.values()];
  const assistindo = lista.filter((e) => e.estado === "assistindo").length;
  const bloqueados = lista.filter((e) => e.estado === "bloqueado").length;
  $("#m-assistindo").textContent = assistindo;
  $("#m-bloqueados").textContent = bloqueados;
  $("#m-conectados").textContent = lista.length;
  $("#tx-viewer-count").textContent = assistindo + "/" + lista.length;

  const ul = $("#tx-viewer-list");
  ul.innerHTML = "";
  if (!lista.length) {
    const li = document.createElement("li");
    li.className = "viewer-vazio";
    li.textContent = "Nenhum aparelho conectado. Envie o link ou o QR code.";
    ul.appendChild(li);
    return;
  }
  lista.forEach((e) => {
    const li = document.createElement("li");

    const info = document.createElement("div");
    info.className = "viewer-id";
    info.innerHTML = '<svg><use href="#i-celular"/></svg>';
    const nome = document.createElement("div");
    nome.textContent = "Aparelho " + e.id.slice(0, 6).toUpperCase();
    if (e.detalhe) {
      const d = document.createElement("span");
      d.className = "viewer-detalhe";
      d.textContent = e.detalhe;
      nome.appendChild(d);
    }
    info.appendChild(nome);

    const pill = document.createElement("span");
    const cls = e.estado === "assistindo" ? "pill-ok" : e.estado === "bloqueado" ? "pill-block" : "pill-wait";
    pill.className = "pill " + cls;
    pill.textContent = e.estado;

    li.appendChild(info);
    li.appendChild(pill);
    ul.appendChild(li);
  });
}

function pararTransmissor(mensagem) {
  if (!txAtivo) return;
  txAtivo = false;
  clearTimeout(txRetryTimer);
  clearInterval(txWatchdog);
  txViewers.forEach(removerReceptor);
  txViewers.clear();
  if (txStream) {
    txStream.getTracks().forEach((t) => t.stop());
    txStream = null;
  }
  if (txPeer) { const p = txPeer; txPeer = null; p.destroy(); }
  $("#tx-preview").srcObject = null;
  liberarWakeLock();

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
   BOTÕES
   ============================================================ */

$("#rx-sala-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  trocarSala($("#rx-sala-input").value);
  $("#rx-sala-form").classList.add("hidden");
});
$("#btn-rx-padrao").addEventListener("click", () => {
  trocarSala(SALA_PADRAO);
  $("#rx-sala-form").classList.add("hidden");
});
$("#btn-sala-chip").addEventListener("click", () => {
  const f = $("#rx-sala-form");
  f.classList.toggle("hidden");
  if (!f.classList.contains("hidden")) $("#rx-sala-input").focus();
});
if (!PODE_TRANSMITIR) $("#btn-rx-tx").classList.add("hidden");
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
  $("#ic-som").setAttribute("href", video.muted ? "#i-som-off" : "#i-som-on");
  $("#txt-som").textContent = video.muted ? "Ativar som" : "Som ativo";
  $("#btn-rx-sound").classList.toggle("ativo", !video.muted);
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
   ZOOM NO RECEPTOR (pinça, arrastar, dois toques, rodinha)
   ============================================================ */

const ZOOM_MAX = 6;
const ZOOM_DUPLO_TOQUE = 2.5;

const zoom = { s: 1, x: 0, y: 0 };
const ponteiros = new Map();
let pinca = null;
let arrasto = null;
let ultimoToque = { t: 0, x: 0, y: 0 };

const zoomWrap = $("#rx-video-wrap");
const zoomVideo = $("#rx-video");

function limitarZoom() {
  const w = zoomWrap.clientWidth;
  const h = zoomWrap.clientHeight;
  zoom.s = Math.min(ZOOM_MAX, Math.max(1, zoom.s));
  zoom.x = Math.min(0, Math.max(w - w * zoom.s, zoom.x));
  zoom.y = Math.min(0, Math.max(h - h * zoom.s, zoom.y));
}

function aplicarZoom(suave) {
  limitarZoom();
  zoomVideo.style.transition = suave ? "transform 0.2s ease" : "none";
  zoomVideo.style.transform =
    "translate(" + zoom.x + "px," + zoom.y + "px) scale(" + zoom.s + ")";
  $("#btn-rx-zoom-reset").classList.toggle("hidden", zoom.s <= 1.01);
}

function zoomNoPonto(novaEscala, px, py, suave) {
  const cx = (px - zoom.x) / zoom.s;
  const cy = (py - zoom.y) / zoom.s;
  zoom.s = Math.min(ZOOM_MAX, Math.max(1, novaEscala));
  zoom.x = px - cx * zoom.s;
  zoom.y = py - cy * zoom.s;
  aplicarZoom(suave);
}

function resetZoom() {
  zoom.s = 1; zoom.x = 0; zoom.y = 0;
  aplicarZoom(true);
}

function pontoRelativo(ev) {
  const r = zoomWrap.getBoundingClientRect();
  return { x: ev.clientX - r.left, y: ev.clientY - r.top };
}
function distancia(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function meio(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

zoomWrap.addEventListener("pointerdown", (ev) => {
  if (!rxAoVivo) return;
  zoomWrap.setPointerCapture(ev.pointerId);
  ponteiros.set(ev.pointerId, pontoRelativo(ev));

  if (ponteiros.size === 2) {
    const [a, b] = [...ponteiros.values()];
    pinca = { dist: distancia(a, b), s: zoom.s, x: zoom.x, y: zoom.y, meio: meio(a, b) };
    arrasto = null;
  } else if (ponteiros.size === 1) {
    const p = pontoRelativo(ev);
    arrasto = { px: p.x, py: p.y, x: zoom.x, y: zoom.y, moveu: false };
  }
});

zoomWrap.addEventListener("pointermove", (ev) => {
  if (!ponteiros.has(ev.pointerId)) return;
  ponteiros.set(ev.pointerId, pontoRelativo(ev));

  if (pinca && ponteiros.size >= 2) {
    const [a, b] = [...ponteiros.values()];
    const m = meio(a, b);
    const novaEscala = Math.min(ZOOM_MAX, Math.max(1, pinca.s * distancia(a, b) / pinca.dist));
    const cx = (pinca.meio.x - pinca.x) / pinca.s;
    const cy = (pinca.meio.y - pinca.y) / pinca.s;
    zoom.s = novaEscala;
    zoom.x = m.x - cx * novaEscala;
    zoom.y = m.y - cy * novaEscala;
    aplicarZoom(false);
  } else if (arrasto) {
    const p = pontoRelativo(ev);
    if (Math.abs(p.x - arrasto.px) + Math.abs(p.y - arrasto.py) > 4) arrasto.moveu = true;
    if (zoom.s > 1) {
      zoom.x = arrasto.x + (p.x - arrasto.px);
      zoom.y = arrasto.y + (p.y - arrasto.py);
      aplicarZoom(false);
    }
  }
});

function soltarPonteiro(ev) {
  if (!ponteiros.has(ev.pointerId)) return;
  const eraToqueSimples = ponteiros.size === 1 && arrasto && !arrasto.moveu && !pinca;
  ponteiros.delete(ev.pointerId);

  if (ponteiros.size < 2) pinca = null;
  if (ponteiros.size === 1) {
    const p = [...ponteiros.values()][0];
    arrasto = { px: p.x, py: p.y, x: zoom.x, y: zoom.y, moveu: true };
  } else if (ponteiros.size === 0) {
    arrasto = null;
  }

  if (eraToqueSimples && ev.type === "pointerup") {
    const p = pontoRelativo(ev);
    const agora = Date.now();
    if (agora - ultimoToque.t < 300 &&
        Math.hypot(p.x - ultimoToque.x, p.y - ultimoToque.y) < 40) {
      if (zoom.s > 1.01) resetZoom();
      else zoomNoPonto(ZOOM_DUPLO_TOQUE, p.x, p.y, true);
      ultimoToque.t = 0;
    } else {
      ultimoToque = { t: agora, x: p.x, y: p.y };
    }
  }
}
zoomWrap.addEventListener("pointerup", soltarPonteiro);
zoomWrap.addEventListener("pointercancel", soltarPonteiro);

zoomWrap.addEventListener("wheel", (ev) => {
  if (!rxAoVivo) return;
  ev.preventDefault();
  const p = pontoRelativo(ev);
  zoomNoPonto(zoom.s * (ev.deltaY < 0 ? 1.15 : 1 / 1.15), p.x, p.y, false);
}, { passive: false });

$("#btn-rx-zoom-reset").addEventListener("click", resetZoom);
window.addEventListener("resize", () => aplicarZoom(false));
document.addEventListener("fullscreenchange", () => resetZoom());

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
  pararGpsRx();
  if (txPeer) txPeer.destroy();
  if (rxPeer) rxPeer.destroy();
});
