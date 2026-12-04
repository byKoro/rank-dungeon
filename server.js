const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PIN = (process.env.ADMIN_PIN || '').trim();

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'rankings.json');

app.use(express.json({ limit: '1mb' }));

// Static assets — Bootstrap 5 & Bootstrap Icons served locally for 100% offline LAN reliability
app.use('/vendor/bootstrap', express.static(path.join(__dirname, 'node_modules/bootstrap/dist')));
app.use('/vendor/bootstrap-icons', express.static(path.join(__dirname, 'node_modules/bootstrap-icons/font')));
app.use(express.static(path.join(__dirname, 'public')));

// In-memory state synced with disk
let rankings = [];
let activeRun = null; // { clientId, name, normalizedName, status: 'running'|'paused', elapsedMs, startedAtServer }
const sseClients = new Set();

function normalizeName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('pt-BR');
}

function cleanDisplayName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 60);
}

function sortRankings(list) {
  return [...list].sort((a, b) => {
    if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
    return new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
  });
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadRankings() {
  ensureDataDir();
  if (!fs.existsSync(DATA_FILE)) {
    rankings = [];
    saveRankings();
    return;
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    rankings = sortRankings(
      entries
        .filter((e) => e && typeof e.name === 'string' && Number.isFinite(e.timeMs) && e.timeMs > 0)
        .map((e) => ({
          id: e.id || crypto.randomUUID(),
          name: cleanDisplayName(e.name),
          normalizedName: normalizeName(e.name),
          timeMs: Math.round(e.timeMs),
          attempts: Number.isInteger(e.attempts) && e.attempts > 0 ? e.attempts : 1,
          createdAt: e.createdAt || new Date().toISOString(),
          updatedAt: e.updatedAt || e.createdAt || new Date().toISOString(),
        }))
    );
  } catch (err) {
    console.error('Erro ao ler rankings.json, iniciando lista vazia:', err.message);
    rankings = [];
  }
}

function saveRankings() {
  ensureDataDir();
  const tmpFile = `${DATA_FILE}.tmp`;
  const payload = JSON.stringify({ entries: rankings }, null, 2);
  fs.writeFileSync(tmpFile, payload, 'utf8');
  fs.renameSync(tmpFile, DATA_FILE);
}

function getRankIndex(id) {
  const idx = rankings.findIndex((e) => e.id === id);
  return idx >= 0 ? idx + 1 : null;
}

function getActiveRunSnapshot() {
  if (!activeRun) return null;
  const now = Date.now();
  // Expire stale broadcast runs after 2 hours
  if (now - activeRun.lastSeenAt > 2 * 60 * 60 * 1000) {
    activeRun = null;
    return null;
  }
  let currentElapsedMs = activeRun.elapsedMs;
  if (activeRun.status === 'running') {
    currentElapsedMs = Math.max(0, activeRun.elapsedMs + (now - activeRun.syncedAt));
  }
  return {
    clientId: activeRun.clientId,
    name: activeRun.name,
    normalizedName: activeRun.normalizedName,
    status: activeRun.status,
    elapsedMs: Math.round(currentElapsedMs),
    serverTime: now,
  };
}

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function requireAdminPin(req, res, next) {
  if (!ADMIN_PIN) return next();
  const provided = String(req.headers['x-admin-pin'] || '').trim();
  if (provided !== ADMIN_PIN) {
    return res.status(401).json({ error: 'PIN de administrador inválido.' });
  }
  return next();
}

function getLanUrls() {
  const interfaces = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${PORT}`);
      }
    }
  }
  return urls;
}

// --- API Routes ---

app.get('/api/rankings', (_req, res) => {
  res.json({
    entries: rankings,
    total: rankings.length,
    activeRun: getActiveRunSnapshot(),
    serverTime: Date.now(),
  });
});

app.post('/api/rankings', (req, res) => {
  const displayName = cleanDisplayName(req.body?.name);
  const timeMs = Math.round(Number(req.body?.timeMs));
  const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : null;

  if (!displayName) {
    return res.status(400).json({ error: 'Informe o nome da dupla.' });
  }
  if (!Number.isFinite(timeMs) || timeMs < 100) {
    return res.status(400).json({ error: 'Tempo inválido (mínimo de 0.10s).' });
  }

  const norm = normalizeName(displayName);
  const existingIdx = rankings.findIndex((e) => e.normalizedName === norm);
  const nowIso = new Date().toISOString();

  let responsePayload;

  if (existingIdx === -1) {
    const newEntry = {
      id: crypto.randomUUID(),
      name: displayName,
      normalizedName: norm,
      timeMs,
      attempts: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    rankings = sortRankings([...rankings, newEntry]);
    saveRankings();
    const rank = getRankIndex(newEntry.id);
    responsePayload = {
      status: 'created',
      entry: newEntry,
      rank,
      previousRank: null,
      previousTimeMs: null,
      submittedTimeMs: timeMs,
      entries: rankings,
    };
  } else {
    const existing = rankings[existingIdx];
    const previousRank = existingIdx + 1;
    const previousTimeMs = existing.timeMs;

    if (timeMs < existing.timeMs) {
      const updatedEntry = {
        ...existing,
        name: displayName,
        timeMs,
        attempts: (existing.attempts || 1) + 1,
        updatedAt: nowIso,
      };
      const copy = [...rankings];
      copy[existingIdx] = updatedEntry;
      rankings = sortRankings(copy);
      saveRankings();
      const rank = getRankIndex(updatedEntry.id);
      responsePayload = {
        status: 'improved',
        entry: updatedEntry,
        rank,
        previousRank,
        previousTimeMs,
        improvementMs: previousTimeMs - timeMs,
        submittedTimeMs: timeMs,
        entries: rankings,
      };
    } else {
      const untouchedEntry = {
        ...existing,
        attempts: (existing.attempts || 1) + 1,
      };
      const copy = [...rankings];
      copy[existingIdx] = untouchedEntry;
      rankings = copy;
      saveRankings();
      responsePayload = {
        status: 'kept_best',
        entry: untouchedEntry,
        rank: previousRank,
        previousRank,
        previousTimeMs,
        submittedTimeMs: timeMs,
        entries: rankings,
      };
    }
  }

  // Clear mirrored active run if it belonged to this client
  if (clientId && activeRun && activeRun.clientId === clientId) {
    activeRun = null;
    broadcast('active_run_updated', { activeRun: null, serverTime: Date.now() });
  }

  const nowTs = Date.now();
  broadcast('rankings_updated', {
    entries: rankings,
    total: rankings.length,
    lastEvent: {
      status: responsePayload.status,
      entryId: responsePayload.entry.id,
      name: responsePayload.entry.name,
      rank: responsePayload.rank,
      timeMs: responsePayload.entry.timeMs,
    },
    serverTime: nowTs,
  });

  responsePayload.serverTime = nowTs;
  return res.status(responsePayload.status === 'created' ? 201 : 200).json(responsePayload);
});

app.post('/api/active-run', (req, res) => {
  const clientId = String(req.body?.clientId || '').trim();
  const status = String(req.body?.status || 'idle');

  if (!clientId) {
    return res.status(400).json({ error: 'clientId obrigatório.' });
  }

  if (status === 'idle') {
    if (activeRun && activeRun.clientId === clientId) {
      activeRun = null;
      broadcast('active_run_updated', { activeRun: null, serverTime: Date.now() });
    }
    return res.json({ ok: true, activeRun: getActiveRunSnapshot() });
  }

  const displayName = cleanDisplayName(req.body?.name);
  const elapsedMs = Math.max(0, Math.round(Number(req.body?.elapsedMs) || 0));

  if (!displayName || (status !== 'running' && status !== 'paused')) {
    return res.status(400).json({ error: 'Dados de corrida ativa inválidos.' });
  }

  const now = Date.now();
  activeRun = {
    clientId,
    name: displayName,
    normalizedName: normalizeName(displayName),
    status,
    elapsedMs,
    syncedAt: now,
    lastSeenAt: now,
  };

  const snapshot = getActiveRunSnapshot();
  broadcast('active_run_updated', { activeRun: snapshot, serverTime: now });
  return res.json({ ok: true, activeRun: snapshot });
});

app.get('/api/admin/config', (_req, res) => {
  res.json({ pinRequired: Boolean(ADMIN_PIN) });
});

app.post('/api/admin/verify', (req, res) => {
  if (!ADMIN_PIN) return res.json({ valid: true });
  const provided = String(req.body?.pin || '').trim();
  if (provided === ADMIN_PIN) {
    return res.json({ valid: true });
  }
  return res.status(401).json({ valid: false, error: 'PIN incorreto.' });
});

app.patch('/api/rankings/:id', requireAdminPin, (req, res) => {
  const { id } = req.params;
  const idx = rankings.findIndex((e) => e.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Dupla não encontrada no ranking.' });
  }

  const existing = rankings[idx];
  const nextName = req.body?.name !== undefined ? cleanDisplayName(req.body.name) : existing.name;
  const nextTimeMs = req.body?.timeMs !== undefined ? Math.round(Number(req.body.timeMs)) : existing.timeMs;

  if (!nextName) {
    return res.status(400).json({ error: 'Nome inválido.' });
  }
  if (!Number.isFinite(nextTimeMs) || nextTimeMs < 100) {
    return res.status(400).json({ error: 'Tempo inválido.' });
  }

  const nextNorm = normalizeName(nextName);
  const conflict = rankings.find((e) => e.id !== id && e.normalizedName === nextNorm);
  if (conflict) {
    return res.status(409).json({ error: 'Já existe outra dupla com este nome no ranking.' });
  }

  const updated = {
    ...existing,
    name: nextName,
    normalizedName: nextNorm,
    timeMs: nextTimeMs,
    updatedAt: new Date().toISOString(),
  };

  const copy = [...rankings];
  copy[idx] = updated;
  rankings = sortRankings(copy);
  saveRankings();

  broadcast('rankings_updated', {
    entries: rankings,
    total: rankings.length,
    serverTime: Date.now(),
  });

  return res.json({ entry: updated, rank: getRankIndex(updated.id), entries: rankings });
});

app.delete('/api/rankings/:id', requireAdminPin, (req, res) => {
  const { id } = req.params;
  const idx = rankings.findIndex((e) => e.id === id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Dupla não encontrada no ranking.' });
  }

  const [removed] = rankings.splice(idx, 1);
  saveRankings();

  broadcast('rankings_updated', {
    entries: rankings,
    total: rankings.length,
    serverTime: Date.now(),
  });

  return res.json({ removed, entries: rankings });
});

app.delete('/api/rankings', requireAdminPin, (_req, res) => {
  const count = rankings.length;
  rankings = [];
  saveRankings();

  broadcast('rankings_updated', {
    entries: rankings,
    total: 0,
    serverTime: Date.now(),
  });

  return res.json({ cleared: count, entries: [] });
});

app.get('/api/network-info', (_req, res) => {
  res.json({
    port: PORT,
    hostname: os.hostname(),
    urls: getLanUrls(),
    connectedClients: sseClients.size,
  });
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  sseClients.add(res);

  // Send immediate initial sync
  const initPayload = {
    entries: rankings,
    total: rankings.length,
    activeRun: getActiveRunSnapshot(),
    serverTime: Date.now(),
  };
  res.write(`event: init\ndata: ${JSON.stringify(initPayload)}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// Initialize data and start LAN server
loadRankings();

const server = app.listen(PORT, HOST, () => {
  const lanUrls = getLanUrls();
  console.log('\n======================================================');
  console.log('  DUNGEON CHAINED — CRONÔMETRO & RANKING EM REDE');
  console.log('======================================================');
  console.log(`  Local:  http://localhost:${PORT}`);
  if (lanUrls.length > 0) {
    for (const url of lanUrls) {
      console.log(`  Rede:   ${url}`);
    }
  } else {
    console.log(`  Rede:   http://<IP-DESTE-PC>:${PORT}`);
  }
  console.log(`  Admin:  ${ADMIN_PIN ? 'Protegido por PIN (ADMIN_PIN)' : 'Acesso direto no botão Admin'}`);
  console.log(`  Dados:  ${DATA_FILE}`);
  console.log('======================================================\n');
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`\n[ERRO] A porta ${PORT} já está em uso por outro programa.`);
    console.error(`Feche o outro programa ou rode em outra porta, ex.: PORT=3001 npm start\n`);
  } else {
    console.error('\n[ERRO] Não foi possível iniciar o servidor:', err);
  }
  process.exit(1);
});
