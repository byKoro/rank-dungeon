# Dungeon Chained — Speedrun Timer, Ranking & Admin

Aplicação full-stack para cronometragem ao vivo, rotação dinâmica de serras pixel-art, leaderboard em tempo real (SSE), persistência em **SQLite**, painel administrativo autenticado em `/admin` e infraestrutura **Docker** pronta para VPS Ubuntu.

## Arquitetura

- **Tela Pública (`/`)**: HUD dark fantasy sem ruído visual com foco dinâmico na run ativa, serra giratória central + anel de progresso radial SVG, ranking Top 15 integrado e QR Code do Instagram (`@dungeonchained`).
- **Múltiplas Estações & Código de Pareamento (`/pair`, `/?code=XXXXXX`, `/t/XXXXXX`)**: Crie quantas estações de cronômetro precisar em `/admin` (ex.: `PC 1`, `PC 2`). Cada estação recebe um código único de 6 dígitos para parear telas e operadores diferentes simultaneamente, compartilhando o mesmo ranking ao vivo.
- **Painel Admin (`/admin`)**: Rota separada protegida por sessão HTTP-only no backend (`POST /api/admin/login`). Permite iniciar, pausar/retomar, finalizar e resetar runs em tempo real por estação (sincronizando sem F5 via SSE), CRUD completo do ranking e importação/exportação de CSV.
- **Rotação Automática de Serras**: O servidor lê dinamicamente os arquivos PNG/SVG/WebP/GIF em `public/assets/saws/` e alterna a lâmina a cada nova run ou reset sem repetir a anterior em sequência.
- **Persistência SQLite (`better-sqlite3` em modo WAL)**: Armazena `rankings`, `app_state` (estado autoritativo do timer) e `admin_sessions`. No boot, executa seed idempotente de `dungeon-chained-ranking-2026-12-04.csv` sem duplicar registros.

---

## Desenvolvimento Local (Node.js 22+)

```bash
cp .env.example .env
npm install
npm run seed      # opcional: importa o CSV manualmente (idempotente)
npm start
```

- Tela Pública: `http://localhost:3000/`
- Painel Admin: `http://localhost:3000/admin`

### Adicionar ou trocar sprites de serras

Coloque os arquivos `.png` (ou `.webp`/`.svg`) dentro de `public/assets/saws/`. Todas as lâminas da pasta entram automaticamente no sorteio sem repetição consecutiva.

---

## Deploy na VPS Ubuntu Server com Docker

### 1. Instalar Docker Engine e Compose (se ainda não tiver)

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
newgrp docker
```

### 2. Clonar projeto, configurar `.env` e subir em produção

```bash
git clone https://github.com/byKoro/rank-dungeon.git
cd rank-dungeon
cp .env.example .env
# Edite o .env se desejar alterar porta ou senha (mantenha aspas simples em ADMIN_PASSWORD='#Mangosa2026')
nano .env

docker compose up -d --build
docker compose ps
docker compose logs -f
```

> **Atenção ao `.env`:** como a senha começa com `#`, mantenha sempre aspas simples (`ADMIN_PASSWORD='#Mangosa2026'`) para que não seja tratada como comentário.

---

## Exposição Segura com HTTPS (Escolha 1 opção)

Quando servir atrás de HTTPS, ajuste no `.env` e recrie o container:

```env
COOKIE_SECURE=true
TRUST_PROXY=true
```

```bash
docker compose up -d
```

### Opção A — Caddy (Mais simples, HTTPS automático Let's Encrypt + SSE nativo)

```caddyfile
ranking.seudominio.com {
    reverse_proxy 127.0.0.1:3099
}
```

### Opção B — Nginx + Certbot (Atenção ao `proxy_buffering off` para SSE)

```nginx
server {
    listen 80;
    server_name ranking.seudominio.com;

    location / {
        proxy_pass http://127.0.0.1:3099;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
    }
}
```

### Opção C — Cloudflare Tunnel (Sem abrir portas no roteador/firewall da VPS caseira)

```bash
cloudflared tunnel run --url http://127.0.0.1:3099 seu-tunel
```
