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

function formatTimeParts(ms) {
  const safeMs = Math.max(0, Math.floor(Number(ms) || 0));
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const centiseconds = Math.floor((safeMs % 1000) / 10);

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const cc = String(centiseconds).padStart(2, '0');

  return {
    main: `${mm}:${ss}`,
    ms: `.${cc}`,
    full: `${mm}:${ss}.${cc}`,
    minutes,
    seconds,
    centiseconds,
  };
}

function formatTimeMs(ms) {
  return formatTimeParts(ms).full;
}

function parseTimeToMs(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;

  const mmssMatch = raw.match(/^(\d{1,3}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (mmssMatch) {
    const mins = Number(mmssMatch[1]);
    const secs = Number(mmssMatch[2]);
    if (secs >= 60) return null;
    const fracRaw = mmssMatch[3] || '0';
    const ms = Number(fracRaw.padEnd(3, '0').slice(0, 3));
    return (mins * 60 + secs) * 1000 + ms;
  }

  const secMatch = raw.match(/^(\d{1,6})(?:[.,](\d{1,3}))?$/);
  if (secMatch) {
    const secs = Number(secMatch[1]);
    const fracRaw = secMatch[2] || '0';
    const ms = Number(fracRaw.padEnd(3, '0').slice(0, 3));
    return secs * 1000 + ms;
  }

  return null;
}

function detectDelimiter(headerLine) {
  let commas = 0;
  let semis = 0;
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i += 1) {
    const ch = headerLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semis += 1;
    }
  }
  return semis > commas ? ';' : ',';
}

function parseCsvMatrix(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstNewline = clean.indexOf('\n');
  const firstLine = firstNewline === -1 ? clean : clean.slice(0, firstNewline);
  const delimiter = detectDelimiter(firstLine);

  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((c) => c.trim() !== '')) {
        records.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) {
      records.push(row);
    }
  }

  return records;
}

function headerKey(col) {
  return String(col || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_');
}

function parseRankingCsv(csvText) {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) {
    return { rows: [], errors: ['Arquivo CSV vazio.'] };
  }

  const firstHeaders = matrix[0].map(headerKey);
  const looksLikeHeader = firstHeaders.some((h) =>
    ['dupla', 'nome', 'name', 'team', 'tempo', 'time', 'tempo_ms', 'time_ms', 'posicao'].includes(h)
  );

  let dataRows = matrix;
  let colIdx = {
    name: 0,
    time: 1,
    timeMs: -1,
    attempts: -1,
    updatedAt: -1,
  };

  if (looksLikeHeader) {
    dataRows = matrix.slice(1);
    colIdx = {
      name: firstHeaders.findIndex((h) => ['dupla', 'nome', 'name', 'team', 'jogador', 'player'].includes(h)),
      time: firstHeaders.findIndex((h) => ['tempo', 'time', 'duration'].includes(h)),
      timeMs: firstHeaders.findIndex((h) => ['tempo_ms', 'timems', 'time_ms', 'ms'].includes(h)),
      attempts: firstHeaders.findIndex((h) => ['tentativas', 'attempts', 'runs'].includes(h)),
      updatedAt: firstHeaders.findIndex((h) => ['atualizado_em', 'updated_at', 'updatedat', 'data', 'created_at'].includes(h)),
    };
  }

  const rows = [];
  const errors = [];

  dataRows.forEach((cols, index) => {
    const lineNum = looksLikeHeader ? index + 2 : index + 1;
    const rawName = colIdx.name >= 0 ? cols[colIdx.name] : cols[0];
    const name = cleanDisplayName(rawName);
    if (!name) {
      errors.push(`Linha ${lineNum}: nome da dupla ausente.`);
      return;
    }

    let timeMs = null;
    if (colIdx.timeMs >= 0 && cols[colIdx.timeMs] !== undefined && String(cols[colIdx.timeMs]).trim() !== '') {
      const parsedNum = Math.round(Number(String(cols[colIdx.timeMs]).trim()));
      if (Number.isFinite(parsedNum) && parsedNum >= 100) {
        timeMs = parsedNum;
      }
    }
    if (timeMs === null && colIdx.time >= 0 && cols[colIdx.time] !== undefined) {
      timeMs = parseTimeToMs(cols[colIdx.time]);
    }

    if (!Number.isFinite(timeMs) || timeMs < 100) {
      errors.push(`Linha ${lineNum}: tempo inválido para "${name}".`);
      return;
    }

    let attempts = 1;
    if (colIdx.attempts >= 0 && cols[colIdx.attempts] !== undefined) {
      const parsedAtt = Number.parseInt(String(cols[colIdx.attempts]).trim(), 10);
      if (Number.isInteger(parsedAtt) && parsedAtt > 0) {
        attempts = parsedAtt;
      }
    }

    let updatedAt = new Date().toISOString();
    if (colIdx.updatedAt >= 0 && cols[colIdx.updatedAt]) {
      const rawDate = String(cols[colIdx.updatedAt]).trim();
      const ts = Date.parse(rawDate);
      if (!Number.isNaN(ts)) {
        updatedAt = new Date(ts).toISOString();
      }
    }

    rows.push({
      name,
      normalizedName: normalizeName(name),
      timeMs: Math.round(timeMs),
      attempts,
      updatedAt,
    });
  });

  return { rows, errors };
}

function serializeRankingCsv(entries) {
  const header = ['Posicao', 'Dupla', 'Tempo', 'Tempo_ms', 'Tentativas', 'Atualizado_em'];
  const rows = (entries || []).map((e, idx) => [
    idx + 1,
    `"${String(e.name || '').replace(/"/g, '""')}"`,
    formatTimeMs(e.timeMs),
    e.timeMs,
    e.attempts || 1,
    e.updatedAt || '',
  ]);
  return '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

module.exports = {
  normalizeName,
  cleanDisplayName,
  formatTimeParts,
  formatTimeMs,
  parseTimeToMs,
  parseRankingCsv,
  serializeRankingCsv,
};
