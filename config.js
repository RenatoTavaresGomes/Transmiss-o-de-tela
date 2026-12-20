/* ============================================================
   CONFIGURAÇÃO — edite aqui
   ============================================================ */

// Nome fixo da sala padrão (use algo pouco óbvio)
const SALA_PADRAO = "renato-tela-7k3q";

// Restrição por GPS: o vídeo só é enviado a receptores DENTRO da área.
const GPS = {
  // true = exige GPS dos receptores | false = sem restrição
  ATIVO: true,

  // Polígono da área permitida: [[latitude, longitude], ...]
  // Desenhe a área em area.html e cole aqui o código gerado.
  // Vazio = restrição desligada (mesmo com ATIVO: true).
  AREA: [],

  // Precisão mínima aceita (metros). Leitura pior que isso = bloqueado.
  PRECISAO_MAX_M: 60,

  // De quanto em quanto tempo o receptor reenvia a posição
  INTERVALO_MS: 5000,

  // Sem posição nova por esse tempo = bloqueado
  TIMEOUT_MS: 20000,
};
