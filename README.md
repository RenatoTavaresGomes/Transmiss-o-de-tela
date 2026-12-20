# Transmissão de Tela

App web simples para transmitir a tela de um PC (o **transmissor**) para um ou mais PCs **receptores**, direto pelo navegador — sem precisar instalar nada e sem precisar de servidor próprio. Usa WebRTC através da biblioteca [PeerJS](https://peerjs.com/) (que usa o servidor público de sinalização deles só para "apresentar" os dois lados um ao outro; o vídeo em si vai direto de PC para PC).

## Como funciona

- O **Transmissor** abre uma "sala" com um ID (nome) e compartilha a tela (ou uma janela/aba específica) usando `getDisplayMedia`.
- O(s) **Receptor(es)** entram com o mesmo ID da sala e recebem o vídeo em tempo real.
- Pode ter vários receptores ao mesmo tempo assistindo o mesmo transmissor.
- Se o transmissor clicar em "Parar compartilhamento" pelo próprio navegador, a transmissão encerra automaticamente dos dois lados.

## Como usar

| Quem | Abre o link | O que acontece |
|---|---|---|
| **Transmissor** (PC com o programa) | `https://SEU-USUARIO.github.io/SEU-REPOSITORIO/?tx` | Clica em **Iniciar transmissão**, escolhe a tela/janela e a sala fica no ar esperando |
| **Receptores** (qualquer PC/celular) | `https://SEU-USUARIO.github.io/SEU-REPOSITORIO/` | Entra direto assistindo. Se a transmissão ainda não começou ou caiu, fica tentando sozinho a cada 4 s |

- Pode ter vários receptores ao mesmo tempo.
- Deixe a aba do transmissor aberta (pode minimizar o navegador).
- O nome fixo da sala fica na constante `SALA_PADRAO` no topo do `app.js` — troque por algo seu e pouco óbvio, porque o servidor de sinalização do PeerJS é público.
- Para usar outra sala: transmissor troca o nome na tela dele; receptores usam o link `...?id=nome-da-sala`.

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
