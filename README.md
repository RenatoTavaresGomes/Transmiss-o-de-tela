# Transmissão de Tela

App web simples para transmitir a tela de um PC (o **transmissor**) para um ou mais PCs **receptores**, direto pelo navegador — sem precisar instalar nada e sem precisar de servidor próprio. Usa WebRTC através da biblioteca [PeerJS](https://peerjs.com/) (que usa o servidor público de sinalização deles só para "apresentar" os dois lados um ao outro; o vídeo em si vai direto de PC para PC).

## Como funciona

- O **Transmissor** abre uma "sala" com um ID (nome) e compartilha a tela (ou uma janela/aba específica) usando `getDisplayMedia`.
- O(s) **Receptor(es)** entram com o mesmo ID da sala e recebem o vídeo em tempo real.
- Pode ter vários receptores ao mesmo tempo assistindo o mesmo transmissor.
- Se o transmissor clicar em "Parar compartilhamento" pelo próprio navegador, a transmissão encerra automaticamente dos dois lados.

## Como usar

1. Abra a página publicada (ou `index.html` localmente) em dois computadores diferentes (ou duas abas, para testar).
2. Em um deles, clique em **"Sou o Transmissor"**, escolha um ID de sala (ou gere um aleatório com 🎲) e clique em **"Iniciar transmissão"**. O navegador vai pedir para escolher qual tela/janela compartilhar.
3. Copie o link gerado (ou o ID da sala) e envie para quem vai assistir.
4. No outro computador, clique em **"Sou o Receptor"**, cole o ID da sala e clique em **"Conectar"** — ou simplesmente abra o link copiado, que já conecta sozinho.
5. Para parar, o transmissor clica em **"Parar transmissão"**, ou os receptores em **"Desconectar"**.

> **Observação sobre o nome da sala:** o servidor de sinalização é público e compartilhado com qualquer pessoa usando PeerJS no mundo. Use um ID pouco óbvio (ex: `vale-tmpm-7x2k`, ou o botão 🎲 de gerar aleatório) para evitar que outra pessoa conecte na sua sala por acaso.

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
