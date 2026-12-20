# Transmissão de Tela

App web simples para transmitir a tela de um PC (o **transmissor**) para um ou mais PCs **receptores**, direto pelo navegador — sem precisar instalar nada e sem precisar de servidor próprio. Usa WebRTC através da biblioteca [PeerJS](https://peerjs.com/) (que usa o servidor público de sinalização deles só para "apresentar" os dois lados um ao outro; o vídeo em si vai direto de PC para PC).

## Como funciona

- O **Transmissor** abre uma "sala" com um ID (nome) e compartilha a tela (ou uma janela/aba específica) usando `getDisplayMedia`.
- O(s) **Receptor(es)** entram com o mesmo ID da sala e recebem o vídeo em tempo real.
- Pode ter vários receptores ao mesmo tempo assistindo o mesmo transmissor.
- Se o transmissor clicar em "Parar compartilhamento" pelo próprio navegador, a transmissão encerra automaticamente dos dois lados.

## Como usar

Um link só para todos: `https://SEU-USUARIO.github.io/SEU-REPOSITORIO/`

1. Todo mundo que abre o link entra como **receptor** da sala e fica aguardando.
2. No PC que vai mostrar o programa, clique em **"🖥️ Transmitir minha tela"** e escolha a tela/janela.
3. Todos os outros que estão com o link aberto (ou que abrirem depois) passam a ver a tela automaticamente.
4. **Parar transmissão** faz esse PC voltar a ser receptor; outro pode assumir a transmissão.

- Só um transmissor por sala. Se já tiver alguém transmitindo, o botão avisa.
- Para corrigir o nome da sala, digite no campo de cima e clique em **Conectar** (ou **↺ Padrão**).
- O nome fixo da sala fica na constante `SALA_PADRAO` no topo do `app.js` — use algo pouco óbvio, porque o servidor de sinalização do PeerJS é público.
- Outra sala por link: `...?id=nome-da-sala`.

## Restrição por área (GPS)

O vídeo só é enviado para receptores **dentro da área permitida** (ex: dentro da indústria).

1. Abra `area.html` (ou o link "🗺️ Marcar / editar a área permitida" na tela do transmissor).
2. Na vista de satélite, clique nos cantos da área, um em seguida do outro. Ou vá ao local com o celular, ande pelo perímetro e toque em **"📍 Adicionar minha posição atual"** em cada canto.
3. Salve de um destes jeitos:
   - **"💾 Usar neste navegador"**: vale só para o PC transmissor onde você salvou.
   - **"📋 Copiar código"** e colar no `config.js`, no lugar de `AREA: [],`. Depois faça o push no GitHub. Assim vale para qualquer PC que transmitir.
4. Use **"📡 Estou dentro da área?"** para testar com o celular no local.

Como funciona: o receptor manda a posição do GPS a cada 5 s. O transmissor confere se o ponto está dentro do polígono e se a precisão é melhor que `PRECISAO_MAX_M`. Se estiver fora, com GPS fraco ou sem enviar posição há mais de 20 s, o vídeo é cortado. Quando a posição volta a ficar válida, o vídeo volta sozinho. A tela do transmissor mostra o status de cada receptor (🟢 assistindo / 🔴 bloqueado / 🟡 aguardando GPS).

Ajustes no `config.js`: `GPS.ATIVO`, `GPS.AREA`, `GPS.PRECISAO_MAX_M`, `GPS.INTERVALO_MS`, `GPS.TIMEOUT_MS`.

**Limitações:**
- **PCs como receptores** normalmente não têm GPS. A localização deles vem do Wi-Fi/IP, com precisão ruim, e por isso costumam ser bloqueados. Se precisar, aumente `PRECISAO_MAX_M` (ao custo de aceitar leituras menos precisas).
- O celular precisa manter a página aberta na tela. Com a tela apagada, o GPS para e o vídeo é cortado até a pessoa voltar.
- **Não é uma barreira de segurança forte.** A verificação roda no navegador, e o GPS pode ser falsificado com apps de "localização falsa" ou por alguém que saiba mexer no código da página. Serve para impedir o uso casual fora da área. Para conteúdo sigiloso, combine com controle de rede (por exemplo, só funcionar na Wi-Fi interna) ou com login.

## Publicar no GitHub Pages

```bash
git init
git add .
git commit -m "Primeira versão do app de transmissão de tela"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/SEU-REPOSITORIO.git
git push -u origin main
```

Depois, no repositório no GitHub: **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)`**. Em alguns minutos o app fica disponível em `https://SEU-USUARIO.github.io/SEU-REPOSITORIO/`.

## Limitações conhecidas

- `getDisplayMedia` (compartilhar tela) exige HTTPS — funciona no GitHub Pages normalmente, mas não abrindo o `index.html` direto do disco (`file://`). Para testar localmente, rode um servidor simples, ex: `python -m http.server` e acesse `http://localhost:8000`.
- O compartilhamento de tela via navegador não funciona dentro de VMs/RDP em alguns casos e pode exigir permissão do Windows para captura de tela.
- Sem um servidor TURN próprio, em redes muito restritivas (firewalls corporativos fechados) a conexão direta entre os PCs pode falhar. Para a maioria das redes domésticas/4G isso não é problema.
