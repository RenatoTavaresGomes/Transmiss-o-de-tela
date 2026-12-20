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
