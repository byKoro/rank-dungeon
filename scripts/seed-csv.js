const fs = require('fs');
const path = require('path');
const { parseRankingCsv } = require('../src/csv');
const { importCsvRows, getDb } = require('../src/db');

const DEFAULT_SEED_CSV = path.join(__dirname, '..', 'dungeon-chained-ranking-2026-12-04.csv');

function resolveSeedPath(customPath) {
  const raw = (customPath || process.env.SEED_CSV_PATH || '').trim();
  if (!raw) return DEFAULT_SEED_CSV;
  return path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
}

function seedFromCsv(customPath) {
  getDb();
  const csvPath = resolveSeedPath(customPath);
  if (!fs.existsSync(csvPath)) {
    return { found: false, path: csvPath, inserted: 0, updated: 0, skipped: 0, errors: [] };
  }

  const csvText = fs.readFileSync(csvPath, 'utf8');
  const { rows, errors } = parseRankingCsv(csvText);
  const summary = importCsvRows(rows);
  return {
    found: true,
    path: csvPath,
    ...summary,
    errors,
  };
}

if (require.main === module) {
  const argPath = process.argv[2];
  const result = seedFromCsv(argPath);
  if (!result.found) {
    console.warn(`[SEED] Arquivo CSV não encontrado: ${result.path}`);
    process.exit(0);
  }
  console.log(
    `[SEED] CSV importado de ${path.basename(result.path)} -> inseridos: ${result.inserted}, atualizados: ${result.updated}, ignorados (já existentes/duplicados): ${result.skipped}, total no banco: ${result.total}`
  );
  if (result.errors.length > 0) {
    console.warn('[SEED] Avisos:', result.errors);
  }
}

module.exports = {
  seedFromCsv,
  DEFAULT_SEED_CSV,
};
