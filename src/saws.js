const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SAWS_DIR = path.join(__dirname, '..', 'public', 'assets', 'saws');
const FALLBACK_SAW_URL = '/assets/icone-serra.png';
const ALLOWED_EXTENSIONS = new Set(['.png', '.webp', '.svg', '.gif']);

function formatSawName(filename) {
  return filename
    .replace(/\.[^.]+$/, '')
    .replace(/^saw-\d+-/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function listSaws() {
  if (!fs.existsSync(SAWS_DIR)) {
    return [
      {
        id: 'icone-serra',
        name: 'Classic Saw',
        filename: 'icone-serra.png',
        url: FALLBACK_SAW_URL,
      },
    ];
  }

  const files = fs
    .readdirSync(SAWS_DIR)
    .filter((file) => ALLOWED_EXTENSIONS.has(path.extname(file).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, 'en'));

  if (files.length === 0) {
    return [
      {
        id: 'icone-serra',
        name: 'Classic Saw',
        filename: 'icone-serra.png',
        url: FALLBACK_SAW_URL,
      },
    ];
  }

  return files.map((filename) => ({
    id: filename.replace(/\.[^.]+$/, ''),
    name: formatSawName(filename),
    filename,
    url: `/assets/saws/${encodeURIComponent(filename)}`,
  }));
}

function pickNextSaw(previousUrl = '') {
  const saws = listSaws();
  if (saws.length === 0) {
    return FALLBACK_SAW_URL;
  }
  if (saws.length === 1) {
    return saws[0].url;
  }
  const candidates = saws.filter((s) => s.url !== previousUrl);
  const pool = candidates.length > 0 ? candidates : saws;
  const idx = crypto.randomInt(pool.length);
  return pool[idx].url;
}

module.exports = {
  SAWS_DIR,
  FALLBACK_SAW_URL,
  listSaws,
  pickNextSaw,
};
