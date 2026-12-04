# Dungeon Chained — Cronômetro & Ranking em Rede

Aplicação web em **uma única tela** construída com **Bootstrap 5** e **Node.js (Express)** para eventos e estandes do jogo **Dungeon Chained** (Mangosan Game Studio).

## Funcionalidades

- **Fluxo rápido em tela única**: digite o nome da dupla, dê **Play**, acompanhe o **temporizador circular** com a serra do jogo girando e veja a **posição da dupla mudando em tempo real** no ranking.
- **Ranking Top 15 grande**: destaque visual para o **Top 3 (pódio Ouro, Prata e Bronze)** e lista ampla do **4º ao 15º lugar**, pensada para leitura fácil em monitores e TVs de estande.
- **Atualização automática de recorde pessoal**: se a dupla já estiver cadastrada (sem diferenciar maiúsculas/minúsculas), o ranking só é atualizado caso ela conclua em **menos tempo** do que o recorde anterior; caso contrário, o melhor tempo anterior é preservado.
- **Sincronização em rede local (LAN)**: o servidor escuta em `0.0.0.0` e envia atualizações em tempo real (SSE) para todos os PCs e TVs conectados na mesma rede — incluindo espelhamento ao vivo da corrida ativa em telas secundárias.
- **100% funcional offline na rede local**: Bootstrap 5, Bootstrap Icons e todos os assets do mídia kit são servidos diretamente pelo servidor local.
- **Painel de Admin**: remova duplas do ranking, edite nomes/tempos, adicione tempos manualmente, exporte o ranking em CSV, limpe todo o ranking e consulte/copie o endereço IP da rede local.

## Como rodar na rede local

Pré-requisito: [Node.js](https://nodejs.org/) 18+ instalado.

**No Windows (mais rápido):** dê um duplo clique em `iniciar-na-rede.bat` (ele instala as dependências na primeira vez e já inicia o servidor mostrando o IP da rede).

**Ou pelo terminal (Windows / Linux / macOS):**

```bash
npm install
npm start
```

Ao iniciar, o terminal exibirá o endereço local e os endereços na rede local, por exemplo:

```text
Local:  http://localhost:3000
Rede:   http://192.168.1.42:3000
```

Abra o endereço `http://<IP-DO-SERVIDOR>:3000` em qualquer outro PC, notebook, tablet ou TV conectada na mesma rede Wi-Fi/cabo.

### Opções via variáveis de ambiente

- `PORT`: altera a porta do servidor (padrão: `3000`).
- `ADMIN_PIN`: opcional — define um PIN para proteger as ações do painel de Admin.

Exemplo no Windows (PowerShell):

```powershell
$env:PORT="8080"; $env:ADMIN_PIN="1234"; npm start
```

Exemplo no Linux/macOS:

```bash
PORT=8080 ADMIN_PIN=1234 npm start
```

> **Dica no Windows:** na primeira vez que rodar, permita o acesso do Node.js na **Rede Privada** quando o Firewall do Windows solicitar, para que os demais PCs da rede consigam acessar o servidor.

## Persistência dos dados

Os tempos salvos ficam armazenados automaticamente em `data/rankings.json` (com escrita atômica para evitar corrupção em quedas de energia).
