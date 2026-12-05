const fs = require('fs');
const path = require('path');
const os = require('os');
const express = require('express');
const cookieParser = require('cookie-parser');
const QRCode = require('qrcode');

function loadLocalEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!key || process.env[key] !== undefined) continue;
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2) ||
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trim();
    }
    process.env[key] = val;
  }
}

loadLocalEnvFile();

const { cleanDisplayName, parseRankingCsv, serializeRankingCsv } = require('./src/csv');
const { listSaws, pickNextSaw } = require('./src/saws');
const {
  getDb,
  listRankings,
  recordRunResult,
  createManualRanking,
  updateRanking,
  deleteRanking,
  clearRankings,
  importCsvRows,
  getAppState,
  updateAppState,
  getRunSnapshot,
} = require('./src/db');
const { meHandler, loginHandler, logoutHandler, requireAdmin } = require('./src/auth');
const { seedFromCsv } = require('./scripts/seed-csv');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const INSTAGRAM_URL = 'https://www.instagram.com/dungeonchained/';

if (String(process.env.TRUST_PROXY || '').toLowerCase() === 'true') {
  app.set('trust proxy', 1);
}

// Security headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));
app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '2mb' }));

// Static vendors & public files
app.use('/vendor/gsap', express.static(path.join(__dirname, 'node_modules/gsap/dist')));
app.use(express.static(path.join(__dirname, 'public')));

// SSE Subscribers
const sseClients = new Set();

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

function broadcastRunUpdated(runSnapshot) {
  const run = runSnapshot || getRunSnapshot();
  broadcast('run_updated', {
    run,
    saws: listSaws(),
    serverTime: Date.now(),
  });
}

function broadcastRankingsUpdated(entries, lastEvent = null) {
  const list = entries || listRankings();
  broadcast('rankings_updated', {
    entries: list,
    total: list.length,
    lastEvent,
    serverTime: Date.now(),
  });
}

// Initialize SQLite and run idempotent CSV seed on boot
getDb();
if (String(process.env.AUTO_SEED_CSV || 'true').toLowerCase() !== 'false') {
  const seedResult = seedFromCsv();
  if (seedResult.found) {
    console.log(
      `[SEED] ${path.basename(seedResult.path)} -> inseridos: ${seedResult.inserted}, atualizados: ${seedResult.updated}, ignorados: ${seedResult.skipped}, total: ${seedResult.total}`
    );
  }
}

// Cached Instagram QR Code SVG
let cachedQrSvg = null;
async function getInstagramQrSvg() {
  if (cachedQrSvg) return cachedQrSvg;
  cachedQrSvg = await QRCode.toString(INSTAGRAM_URL, {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0b0708',
      light: '#efe6d5',
    },
  });
  return cachedQrSvg;
}

// Page routes
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Public API routes
app.get('/api/health', (_req, res) => {
  const entries = listRankings();
  const run = getRunSnapshot();
  const saws = listSaws();
  res.json({
    ok: true,
    db: 'sqlite',
    rankingsCount: entries.length,
    activeStatus: run.status,
    sawsCount: saws.length,
    uptimeSec: Math.round(process.uptime()),
  });
});

function buildStatePayload() {
  const entries = listRankings();
  return {
    entries,
    total: entries.length,
    run: getRunSnapshot(),
    saws: listSaws(),
    serverTime: Date.now(),
  };
}

app.get('/api/state', (_req, res) => {
  res.json(buildStatePayload());
});

app.get('/api/rankings', (_req, res) => {
  res.json(buildStatePayload());
});

app.get('/api/saws', (_req, res) => {
  const run = getRunSnapshot();
  res.json({
    saws: listSaws(),
    activeSaw: run.sawSprite,
  });
});

app.get('/api/qr-instagram', async (_req, res) => {
  try {
    const svg = await getInstagramQrSvg();
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(svg);
  } catch (err) {
    res.status(500).json({ error: 'Falha ao gerar QR Code.' });
  }
});

app.get('/api/events', (req, res) => {
  req.socket?.setTimeout?.(0);
  req.socket?.setNoDelay?.(true);

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  sseClients.add(res);
  res.write(`event: init\ndata: ${JSON.stringify(buildStatePayload())}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(`event: ping\ndata: ${JSON.stringify({ serverTime: Date.now() })}\n\n`);
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 10000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// Admin Auth Routes
app.get('/api/admin/me', meHandler);
app.post('/api/admin/login', loginHandler);
app.post('/api/admin/logout', logoutHandler);

// Protected Admin Run Control Routes
app.post('/api/admin/run/start', requireAdmin, (req, res) => {
  const duoName = cleanDisplayName(req.body?.name);
  if (!duoName) {
    return res.status(400).json({ error: 'Informe o nome da dupla para iniciar a run.' });
  }

  const current = getAppState();
  const nextSaw = pickNextSaw(current.sawSprite);
  const run = updateAppState({
    status: 'running',
    duoName,
    elapsedMs: 0,
    startedAt: Date.now(),
    lastSawSprite: current.sawSprite,
    sawSprite: nextSaw,
    lastResult: null,
  });

  broadcastRunUpdated(run);
  return res.json({ ok: true, run });
});

app.post('/api/admin/run/pause', requireAdmin, (_req, res) => {
  const current = getAppState();
  if (current.status !== 'running') {
    return res.status(409).json({ error: 'Nenhuma run em andamento para pausar.' });
  }

  const now = Date.now();
  const elapsedMs = current.elapsedMs + (current.startedAt ? Math.max(0, now - current.startedAt) : 0);
  const run = updateAppState({
    status: 'paused',
    elapsedMs: Math.round(elapsedMs),
    startedAt: null,
  });

  broadcastRunUpdated(run);
  return res.json({ ok: true, run });
});

app.post('/api/admin/run/resume', requireAdmin, (_req, res) => {
  const current = getAppState();
  if (current.status !== 'paused') {
    return res.status(409).json({ error: 'A run atual não está pausada.' });
  }

  const run = updateAppState({
    status: 'running',
    startedAt: Date.now(),
  });

  broadcastRunUpdated(run);
  return res.json({ ok: true, run });
});

app.post('/api/admin/run/finish', requireAdmin, (_req, res) => {
  const current = getAppState();
  if (current.status !== 'running' && current.status !== 'paused') {
    return res.status(409).json({ error: 'Não há run ativa ou pausada para finalizar.' });
  }

  const now = Date.now();
  const rawElapsed =
    current.status === 'running' && current.startedAt
      ? current.elapsedMs + Math.max(0, now - current.startedAt)
      : current.elapsedMs;
  const finalMs = Math.round(rawElapsed);

  if (finalMs < 100) {
    return res.status(400).json({ error: 'Tempo muito curto para registrar (mínimo 0.10s).' });
  }

  try {
    const result = recordRunResult({ name: current.duoName, timeMs: finalMs });
    const summary = {
      status: result.status,
      rank: result.rank,
      previousRank: result.previousRank,
      previousTimeMs: result.previousTimeMs,
      improvementMs: result.improvementMs || null,
      submittedTimeMs: result.submittedTimeMs,
      entry: result.entry,
    };

    const run = updateAppState({
      status: 'finished',
      elapsedMs: finalMs,
      startedAt: null,
      lastResult: summary,
    });

    broadcastRunUpdated(run);
    broadcastRankingsUpdated(result.entries, {
      status: result.status,
      entryId: result.entry.id,
      name: result.entry.name,
      rank: result.rank,
      timeMs: result.entry.timeMs,
    });

    return res.json({
      ok: true,
      run,
      result: summary,
      entries: result.entries,
    });
  } catch (err) {
    return res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.post('/api/admin/run/reset', requireAdmin, (_req, res) => {
  const current = getAppState();
  const nextSaw = pickNextSaw(current.sawSprite);
  const run = updateAppState({
    status: 'idle',
    duoName: '',
    elapsedMs: 0,
    startedAt: null,
    lastSawSprite: current.sawSprite,
    sawSprite: nextSaw,
    lastResult: null,
  });

  broadcastRunUpdated(run);
  return res.json({ ok: true, run });
});

app.post('/api/admin/run/next-saw', requireAdmin, (_req, res) => {
  const current = getAppState();
  const nextSaw = pickNextSaw(current.sawSprite);
  const run = updateAppState({
    lastSawSprite: current.sawSprite,
    sawSprite: nextSaw,
  });

  broadcastRunUpdated(run);
  return res.json({ ok: true, run });
});

// Protected Admin Ranking CRUD Routes
app.post('/api/admin/rankings', requireAdmin, (req, res) => {
  try {
    const result = createManualRanking({
      name: req.body?.name,
      timeMs: req.body?.timeMs,
      attempts: req.body?.attempts ?? 1,
    });
    broadcastRankingsUpdated(result.entries, {
      status: 'created',
      entryId: result.entry.id,
      name: result.entry.name,
      rank: result.rank,
      timeMs: result.entry.timeMs,
    });
    return res.status(201).json({
      ok: true,
      entry: result.entry,
      rank: result.rank,
      entries: result.entries,
    });
  } catch (err) {
    return res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.patch('/api/admin/rankings/:id', requireAdmin, (req, res) => {
  try {
    const result = updateRanking(req.params.id, {
      name: req.body?.name,
      timeMs: req.body?.timeMs,
      attempts: req.body?.attempts,
    });
    broadcastRankingsUpdated(result.entries);
    return res.json({
      ok: true,
      entry: result.entry,
      rank: result.rank,
      entries: result.entries,
    });
  } catch (err) {
    return res.status(err.statusCode || 400).json({ error: err.message });
  }
});

app.delete('/api/admin/rankings/:id', requireAdmin, (req, res) => {
  try {
    const result = deleteRanking(req.params.id);
    broadcastRankingsUpdated(result.entries);
    return res.json({
      ok: true,
      removed: result.removed,
      entries: result.entries,
    });
  } catch (err) {
    return res.status(err.statusCode || 404).json({ error: err.message });
  }
});

app.delete('/api/admin/rankings', requireAdmin, (req, res) => {
  if (req.body?.confirm !== true) {
    return res.status(400).json({ error: 'Confirmação obrigatória para limpar todo o ranking.' });
  }
  const result = clearRankings();
  broadcastRankingsUpdated(result.entries);
  return res.json({ ok: true, cleared: result.cleared, entries: [] });
});

// Protected Admin CSV Import / Export
app.post('/api/admin/csv/import', requireAdmin, (req, res) => {
  const csvText = typeof req.body === 'string' ? req.body : String(req.body?.csv || '');
  if (!csvText.trim()) {
    return res.status(400).json({ error: 'Conteúdo CSV vazio.' });
  }

  const { rows, errors } = parseRankingCsv(csvText);
  if (rows.length === 0) {
    return res.status(400).json({
      error: errors[0] || 'Nenhum registro válido encontrado no CSV.',
      errors,
    });
  }

  const summary = importCsvRows(rows);
  broadcastRankingsUpdated(summary.entries);
  return res.json({
    ok: true,
    inserted: summary.inserted,
    updated: summary.updated,
    skipped: summary.skipped,
    total: summary.total,
    errors,
    entries: summary.entries,
  });
});

app.get('/api/admin/csv/export', requireAdmin, (_req, res) => {
  const entries = listRankings();
  const csv = serializeRankingCsv(entries);
  const dateStr = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="dungeon-chained-ranking-${dateStr}.csv"`);
  res.send(csv);
});

app.get('/api/network-info', requireAdmin, (_req, res) => {
  const interfaces = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${PORT}`);
      }
    }
  }
  res.json({
    port: PORT,
    hostname: os.hostname(),
    urls,
    connectedClients: sseClients.size,
  });
});

// Error handler fallback
app.use((err, _req, res, _next) => {
  console.error('[SERVER ERROR]', err);
  res.status(500).json({ error: 'Erro interno no servidor.' });
});

const server = app.listen(PORT, HOST, () => {
  console.log('\n======================================================');
  console.log('  DUNGEON CHAINED — SPEEDRUN TIMER & RANKING');
  console.log('======================================================');
  console.log(`  Public: http://localhost:${PORT}/`);
  console.log(`  Admin:  http://localhost:${PORT}/admin`);
  console.log(`  Health: http://localhost:${PORT}/api/health`);
  console.log(`  Saws:   ${listSaws().length} sprites carregados`);
  console.log('======================================================\n');
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`\n[ERRO] A porta ${PORT} já está em uso.`);
  } else {
    console.error('\n[ERRO] Falha ao iniciar servidor:', err);
  }
  process.exit(1);
});
