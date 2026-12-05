const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { cleanDisplayName, normalizeName } = require('./csv');
const { pickNextSaw, listSaws } = require('./saws');

const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'dungeon-chained.db');

let dbInstance = null;

function resolveDbPath() {
  const raw = (process.env.DB_PATH || '').trim();
  if (!raw) return DEFAULT_DB_PATH;
  return path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
}

function getDb() {
  if (dbInstance) return dbInstance;

  const dbPath = resolveDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS rankings (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL UNIQUE,
      time_ms INTEGER NOT NULL CHECK (time_ms >= 100),
      attempts INTEGER NOT NULL DEFAULT 1 CHECK (attempts >= 1),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rankings_sort
      ON rankings (time_ms ASC, updated_at ASC);

    CREATE TABLE IF NOT EXISTS app_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      status TEXT NOT NULL DEFAULT 'idle',
      duo_name TEXT NOT NULL DEFAULT '',
      elapsed_ms INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER,
      saw_sprite TEXT NOT NULL DEFAULT '',
      last_saw_sprite TEXT NOT NULL DEFAULT '',
      last_result_json TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS timers (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      duo_name TEXT NOT NULL DEFAULT '',
      elapsed_ms INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER,
      saw_sprite TEXT NOT NULL DEFAULT '',
      last_saw_sprite TEXT NOT NULL DEFAULT '',
      last_result_json TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);

  const nowIso = new Date().toISOString();
  const initialSaw = pickNextSaw('');

  // Keep legacy app_state initialized if empty
  const existingState = db.prepare('SELECT id, saw_sprite FROM app_state WHERE id = 1').get();
  if (!existingState) {
    db.prepare(`
      INSERT INTO app_state (id, status, duo_name, elapsed_ms, started_at, saw_sprite, last_saw_sprite, last_result_json, updated_at)
      VALUES (1, 'idle', '', 0, NULL, ?, '', NULL, ?)
    `).run(initialSaw, nowIso);
  } else if (!existingState.saw_sprite) {
    db.prepare('UPDATE app_state SET saw_sprite = ?, updated_at = ? WHERE id = 1').run(initialSaw, nowIso);
  }

  // Migrate or initialize default timer station in timers table
  const timersCount = db.prepare('SELECT COUNT(*) AS c FROM timers').get().c;
  if (timersCount === 0) {
    const legacy = db.prepare('SELECT * FROM app_state WHERE id = 1').get();
    const code = generateUniquePairingCode(db);
    db.prepare(`
      INSERT INTO timers (
        id, code, label, status, duo_name, elapsed_ms, started_at,
        saw_sprite, last_saw_sprite, last_result_json, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      crypto.randomUUID(),
      code,
      'Estação 1',
      legacy?.status || 'idle',
      legacy?.duo_name || '',
      legacy?.elapsed_ms || 0,
      legacy?.started_at ?? null,
      legacy?.saw_sprite || initialSaw,
      legacy?.last_saw_sprite || '',
      legacy?.last_result_json ?? null,
      nowIso,
      nowIso
    );
  } else {
    const hasDefault = db.prepare('SELECT id FROM timers WHERE is_default = 1').get();
    if (!hasDefault) {
      const oldest = db.prepare('SELECT id FROM timers ORDER BY created_at ASC LIMIT 1').get();
      if (oldest) {
        db.prepare('UPDATE timers SET is_default = 1 WHERE id = ?').run(oldest.id);
      }
    }
  }

  dbInstance = db;
  return db;
}

const PAIRING_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function normalizePairingCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

function cleanTimerLabel(label) {
  return String(label || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 40);
}

function generateUniquePairingCode(db) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      code += PAIRING_ALPHABET[crypto.randomInt(PAIRING_ALPHABET.length)];
    }
    const exists = db.prepare('SELECT 1 FROM timers WHERE code = ?').get(code);
    if (!exists) return code;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
}

function mapRankingRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    normalizedName: row.normalized_name,
    timeMs: row.time_ms,
    attempts: row.attempts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function listRankings() {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, name, normalized_name, time_ms, attempts, created_at, updated_at FROM rankings ORDER BY time_ms ASC, updated_at ASC')
    .all();
  return rows.map(mapRankingRow);
}

function getRankIndex(id) {
  const entries = listRankings();
  const idx = entries.findIndex((e) => e.id === id);
  return idx >= 0 ? idx + 1 : null;
}

function getRankingById(id) {
  const db = getDb();
  const row = db
    .prepare('SELECT id, name, normalized_name, time_ms, attempts, created_at, updated_at FROM rankings WHERE id = ?')
    .get(id);
  return mapRankingRow(row);
}

function recordRunResult({ name, timeMs }) {
  const db = getDb();
  const displayName = cleanDisplayName(name);
  const norm = normalizeName(displayName);
  const roundedMs = Math.round(Number(timeMs));

  if (!displayName) {
    const err = new Error('Informe o nome da dupla.');
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isFinite(roundedMs) || roundedMs < 100) {
    const err = new Error('Tempo inválido (mínimo de 0.10s).');
    err.statusCode = 400;
    throw err;
  }

  const tx = db.transaction(() => {
    const nowIso = new Date().toISOString();
    const currentList = listRankings();
    const existingIdx = currentList.findIndex((e) => e.normalizedName === norm);

    if (existingIdx === -1) {
      const id = crypto.randomUUID();
      db.prepare(`
        INSERT INTO rankings (id, name, normalized_name, time_ms, attempts, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)
      `).run(id, displayName, norm, roundedMs, nowIso, nowIso);

      const entry = getRankingById(id);
      const entries = listRankings();
      const rank = entries.findIndex((e) => e.id === id) + 1;
      return {
        status: 'created',
        entry,
        rank,
        previousRank: null,
        previousTimeMs: null,
        submittedTimeMs: roundedMs,
        entries,
      };
    }

    const existing = currentList[existingIdx];
    const previousRank = existingIdx + 1;
    const previousTimeMs = existing.timeMs;

    if (roundedMs < existing.timeMs) {
      db.prepare(`
        UPDATE rankings
        SET name = ?, time_ms = ?, attempts = attempts + 1, updated_at = ?
        WHERE id = ?
      `).run(displayName, roundedMs, nowIso, existing.id);

      const entry = getRankingById(existing.id);
      const entries = listRankings();
      const rank = entries.findIndex((e) => e.id === existing.id) + 1;
      return {
        status: 'improved',
        entry,
        rank,
        previousRank,
        previousTimeMs,
        improvementMs: previousTimeMs - roundedMs,
        submittedTimeMs: roundedMs,
        entries,
      };
    }

    db.prepare(`
      UPDATE rankings
      SET attempts = attempts + 1
      WHERE id = ?
    `).run(existing.id);

    const entry = getRankingById(existing.id);
    const entries = listRankings();
    return {
      status: 'kept_best',
      entry,
      rank: previousRank,
      previousRank,
      previousTimeMs,
      submittedTimeMs: roundedMs,
      entries,
    };
  });

  return tx();
}

function createManualRanking({ name, timeMs, attempts = 1 }) {
  const db = getDb();
  const displayName = cleanDisplayName(name);
  const norm = normalizeName(displayName);
  const roundedMs = Math.round(Number(timeMs));
  const safeAttempts = Number.isInteger(Number(attempts)) && Number(attempts) > 0 ? Number(attempts) : 1;

  if (!displayName) {
    const err = new Error('Informe o nome da dupla.');
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isFinite(roundedMs) || roundedMs < 100) {
    const err = new Error('Tempo inválido (mínimo de 0.10s).');
    err.statusCode = 400;
    throw err;
  }

  const conflict = db.prepare('SELECT id, name FROM rankings WHERE normalized_name = ?').get(norm);
  if (conflict) {
    const err = new Error(`Já existe uma dupla "${conflict.name}" no ranking. Edite o registro existente.`);
    err.statusCode = 409;
    throw err;
  }

  const id = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO rankings (id, name, normalized_name, time_ms, attempts, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, displayName, norm, roundedMs, safeAttempts, nowIso, nowIso);

  const entry = getRankingById(id);
  const entries = listRankings();
  const rank = entries.findIndex((e) => e.id === id) + 1;
  return { entry, rank, entries };
}

function updateRanking(id, { name, timeMs, attempts }) {
  const db = getDb();
  const existing = getRankingById(id);
  if (!existing) {
    const err = new Error('Registro não encontrado no ranking.');
    err.statusCode = 404;
    throw err;
  }

  const nextName = name !== undefined ? cleanDisplayName(name) : existing.name;
  const nextTimeMs = timeMs !== undefined ? Math.round(Number(timeMs)) : existing.timeMs;
  const nextAttempts = attempts !== undefined ? Number.parseInt(attempts, 10) : existing.attempts;

  if (!nextName) {
    const err = new Error('Nome inválido.');
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isFinite(nextTimeMs) || nextTimeMs < 100) {
    const err = new Error('Tempo inválido (mínimo de 0.10s).');
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isInteger(nextAttempts) || nextAttempts < 1) {
    const err = new Error('Número de tentativas inválido.');
    err.statusCode = 400;
    throw err;
  }

  const nextNorm = normalizeName(nextName);
  const conflict = db
    .prepare('SELECT id FROM rankings WHERE normalized_name = ? AND id != ?')
    .get(nextNorm, id);
  if (conflict) {
    const err = new Error('Já existe outra dupla com este nome no ranking.');
    err.statusCode = 409;
    throw err;
  }

  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE rankings
    SET name = ?, normalized_name = ?, time_ms = ?, attempts = ?, updated_at = ?
    WHERE id = ?
  `).run(nextName, nextNorm, nextTimeMs, nextAttempts, nowIso, id);

  const entry = getRankingById(id);
  const entries = listRankings();
  const rank = entries.findIndex((e) => e.id === id) + 1;
  return { entry, rank, entries };
}

function deleteRanking(id) {
  const db = getDb();
  const existing = getRankingById(id);
  if (!existing) {
    const err = new Error('Registro não encontrado no ranking.');
    err.statusCode = 404;
    throw err;
  }
  db.prepare('DELETE FROM rankings WHERE id = ?').run(id);
  return { removed: existing, entries: listRankings() };
}

function clearRankings() {
  const db = getDb();
  const info = db.prepare('DELETE FROM rankings').run();
  return { cleared: info.changes, entries: [] };
}

function importCsvRows(rows) {
  const db = getDb();
  const selectByNorm = db.prepare('SELECT id, time_ms, attempts FROM rankings WHERE normalized_name = ?');
  const insertStmt = db.prepare(`
    INSERT INTO rankings (id, name, normalized_name, time_ms, attempts, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const updateStmt = db.prepare(`
    UPDATE rankings
    SET name = ?, time_ms = ?, attempts = ?, updated_at = ?
    WHERE id = ?
  `);

  const tx = db.transaction((items) => {
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    for (const item of items) {
      const displayName = cleanDisplayName(item.name);
      const norm = normalizeName(displayName);
      const timeMs = Math.round(Number(item.timeMs));
      const attempts = Number.isInteger(item.attempts) && item.attempts > 0 ? item.attempts : 1;
      const updatedAt = item.updatedAt || new Date().toISOString();

      if (!displayName || !Number.isFinite(timeMs) || timeMs < 100) {
        skipped += 1;
        continue;
      }

      const existing = selectByNorm.get(norm);
      if (!existing) {
        insertStmt.run(crypto.randomUUID(), displayName, norm, timeMs, attempts, updatedAt, updatedAt);
        inserted += 1;
      } else if (timeMs < existing.time_ms) {
        const nextAttempts = Math.max(existing.attempts || 1, attempts);
        updateStmt.run(displayName, timeMs, nextAttempts, updatedAt, existing.id);
        updated += 1;
      } else {
        skipped += 1;
      }
    }

    const entries = listRankings();
    return { inserted, updated, skipped, total: entries.length, entries };
  });

  return tx(rows);
}

function mapTimerRow(row) {
  if (!row) return null;
  const db = getDb();
  const availableUrls = new Set(listSaws().map((s) => s.url));
  let sawSprite = row.saw_sprite || '';
  if (!sawSprite || !availableUrls.has(sawSprite)) {
    sawSprite = pickNextSaw(row.last_saw_sprite || '');
    db.prepare('UPDATE timers SET saw_sprite = ?, updated_at = ? WHERE id = ?').run(
      sawSprite,
      new Date().toISOString(),
      row.id
    );
  }

  let lastResult = null;
  if (row.last_result_json) {
    try {
      lastResult = JSON.parse(row.last_result_json);
    } catch {
      lastResult = null;
    }
  }

  const now = Date.now();
  let currentElapsedMs = row.elapsed_ms || 0;
  if (row.status === 'running' && row.started_at) {
    currentElapsedMs = Math.max(0, currentElapsedMs + (now - row.started_at));
  }

  return {
    id: row.id,
    code: row.code,
    label: row.label,
    isDefault: Boolean(row.is_default),
    status: row.status,
    duoName: row.duo_name || '',
    normalizedName: normalizeName(row.duo_name || ''),
    elapsedMs: Math.round(currentElapsedMs),
    sawSprite,
    lastSawSprite: row.last_saw_sprite || '',
    lastResult,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    serverTime: now,
  };
}

function listTimers() {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM timers ORDER BY is_default DESC, created_at ASC')
    .all();
  return rows.map(mapTimerRow);
}

function getTimerById(id) {
  if (!id) return null;
  const db = getDb();
  const row = db.prepare('SELECT * FROM timers WHERE id = ?').get(String(id));
  return mapTimerRow(row);
}

function getTimerByCode(rawCode) {
  const code = normalizePairingCode(rawCode);
  if (!code) return null;
  const db = getDb();
  const row = db.prepare('SELECT * FROM timers WHERE code = ?').get(code);
  return mapTimerRow(row);
}

function getDefaultTimer() {
  const db = getDb();
  const row =
    db.prepare('SELECT * FROM timers WHERE is_default = 1 LIMIT 1').get() ||
    db.prepare('SELECT * FROM timers ORDER BY created_at ASC LIMIT 1').get();
  return mapTimerRow(row);
}

function resolveTimer({ timerId, code } = {}) {
  if (timerId) {
    return getTimerById(timerId);
  }
  if (code) {
    return getTimerByCode(code);
  }
  return getDefaultTimer();
}

function createTimer({ label } = {}) {
  const db = getDb();
  const existingCount = db.prepare('SELECT COUNT(*) AS c FROM timers').get().c;
  const cleanLabel = cleanTimerLabel(label) || `Estação ${existingCount + 1}`;
  const id = crypto.randomUUID();
  const code = generateUniquePairingCode(db);
  const initialSaw = pickNextSaw('');
  const nowIso = new Date().toISOString();

  db.prepare(`
    INSERT INTO timers (
      id, code, label, status, duo_name, elapsed_ms, started_at,
      saw_sprite, last_saw_sprite, last_result_json, is_default, created_at, updated_at
    ) VALUES (?, ?, ?, 'idle', '', 0, NULL, ?, '', NULL, ?, ?, ?)
  `).run(id, code, cleanLabel, initialSaw, existingCount === 0 ? 1 : 0, nowIso, nowIso);

  return getTimerById(id);
}

function renameTimer(id, label) {
  const db = getDb();
  const existing = db.prepare('SELECT id FROM timers WHERE id = ?').get(String(id));
  if (!existing) {
    const err = new Error('Estação não encontrada.');
    err.statusCode = 404;
    throw err;
  }
  const cleanLabel = cleanTimerLabel(label);
  if (!cleanLabel) {
    const err = new Error('Informe um nome válido para a estação.');
    err.statusCode = 400;
    throw err;
  }
  db.prepare('UPDATE timers SET label = ?, updated_at = ? WHERE id = ?').run(
    cleanLabel,
    new Date().toISOString(),
    String(id)
  );
  return getTimerById(id);
}

function regenerateTimerCode(id) {
  const db = getDb();
  const existing = db.prepare('SELECT id FROM timers WHERE id = ?').get(String(id));
  if (!existing) {
    const err = new Error('Estação não encontrada.');
    err.statusCode = 404;
    throw err;
  }
  const nextCode = generateUniquePairingCode(db);
  db.prepare('UPDATE timers SET code = ?, updated_at = ? WHERE id = ?').run(
    nextCode,
    new Date().toISOString(),
    String(id)
  );
  return getTimerById(id);
}

function deleteTimer(id) {
  const db = getDb();
  const row = db.prepare('SELECT id, is_default FROM timers WHERE id = ?').get(String(id));
  if (!row) {
    const err = new Error('Estação não encontrada.');
    err.statusCode = 404;
    throw err;
  }

  const count = db.prepare('SELECT COUNT(*) AS c FROM timers').get().c;
  if (count <= 1) {
    const err = new Error('Não é possível excluir a única estação ativa.');
    err.statusCode = 400;
    throw err;
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM timers WHERE id = ?').run(row.id);
    if (row.is_default) {
      const oldest = db.prepare('SELECT id FROM timers ORDER BY created_at ASC LIMIT 1').get();
      if (oldest) {
        db.prepare('UPDATE timers SET is_default = 1 WHERE id = ?').run(oldest.id);
      }
    }
  });
  tx();

  return listTimers();
}

function updateTimerState(id, patch) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM timers WHERE id = ?').get(String(id));
  if (!row) {
    const err = new Error('Estação não encontrada.');
    err.statusCode = 404;
    throw err;
  }

  let parsedLastResult = null;
  if (row.last_result_json) {
    try {
      parsedLastResult = JSON.parse(row.last_result_json);
    } catch {
      parsedLastResult = null;
    }
  }

  const next = {
    status: patch.status !== undefined ? patch.status : row.status,
    duoName: patch.duoName !== undefined ? patch.duoName : row.duo_name,
    elapsedMs: patch.elapsedMs !== undefined ? Math.max(0, Math.round(patch.elapsedMs)) : row.elapsed_ms,
    startedAt: patch.startedAt !== undefined ? patch.startedAt : row.started_at,
    sawSprite: patch.sawSprite !== undefined ? patch.sawSprite : row.saw_sprite,
    lastSawSprite: patch.lastSawSprite !== undefined ? patch.lastSawSprite : row.last_saw_sprite,
    lastResult: patch.lastResult !== undefined ? patch.lastResult : parsedLastResult,
  };
  const nowIso = new Date().toISOString();

  db.prepare(`
    UPDATE timers
    SET status = ?, duo_name = ?, elapsed_ms = ?, started_at = ?, saw_sprite = ?, last_saw_sprite = ?, last_result_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    next.status,
    next.duoName,
    next.elapsedMs,
    next.startedAt,
    next.sawSprite,
    next.lastSawSprite,
    next.lastResult ? JSON.stringify(next.lastResult) : null,
    nowIso,
    row.id
  );

  return getTimerById(row.id);
}

// Backward-compatible wrappers targeting the default timer
function getAppState() {
  return getDefaultTimer();
}

function updateAppState(patch) {
  const def = getDefaultTimer();
  return updateTimerState(def.id, patch);
}

function getRunSnapshot() {
  return getDefaultTimer();
}

function createSession(tokenHash, expiresAt) {
  const db = getDb();
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT INTO admin_sessions (token_hash, created_at, expires_at)
    VALUES (?, ?, ?)
  `).run(tokenHash, nowIso, expiresAt);
}

function getValidSession(tokenHash) {
  const db = getDb();
  const now = Date.now();
  const row = db
    .prepare('SELECT token_hash, created_at, expires_at FROM admin_sessions WHERE token_hash = ? AND expires_at > ?')
    .get(tokenHash, now);
  return row || null;
}

function deleteSession(tokenHash) {
  const db = getDb();
  db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
}

function pruneExpiredSessions() {
  const db = getDb();
  db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').run(Date.now());
}

module.exports = {
  resolveDbPath,
  getDb,
  normalizePairingCode,
  cleanTimerLabel,
  listRankings,
  getRankIndex,
  getRankingById,
  recordRunResult,
  createManualRanking,
  updateRanking,
  deleteRanking,
  clearRankings,
  importCsvRows,
  listTimers,
  getTimerById,
  getTimerByCode,
  getDefaultTimer,
  resolveTimer,
  createTimer,
  renameTimer,
  regenerateTimerCode,
  deleteTimer,
  updateTimerState,
  getAppState,
  updateAppState,
  getRunSnapshot,
  createSession,
  getValidSession,
  deleteSession,
  pruneExpiredSessions,
};
