(() => {
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const dom = {
    loginView: document.getElementById('loginView'),
    dashboardView: document.getElementById('dashboardView'),
    loginForm: document.getElementById('loginForm'),
    passwordInput: document.getElementById('passwordInput'),
    loginError: document.getElementById('loginError'),
    btnLogin: document.getElementById('btnLogin'),
    btnLogout: document.getElementById('btnLogout'),

    ssePill: document.getElementById('sseStatusPill'),
    sseText: document.getElementById('sseStatusText'),

    runStatusBadge: document.getElementById('runStatusBadge'),
    adminSawImg: document.getElementById('adminSawImg'),
    adminSawName: document.getElementById('adminSawName'),
    btnNextSaw: document.getElementById('btnNextSaw'),
    adminTimerDigits: document.getElementById('adminTimerDigits'),
    adminActiveDuo: document.getElementById('adminActiveDuo'),

    startRunForm: document.getElementById('startRunForm'),
    runDuoInput: document.getElementById('runDuoInput'),
    adminDuosDatalist: document.getElementById('adminDuosDatalist'),
    runDuoHint: document.getElementById('runDuoHint'),
    btnStartRun: document.getElementById('btnStartRun'),
    btnPauseResume: document.getElementById('btnPauseResume'),
    btnFinishRun: document.getElementById('btnFinishRun'),
    btnResetRun: document.getElementById('btnResetRun'),
    runFeedback: document.getElementById('runFeedback'),

    adminRankTotal: document.getElementById('adminRankTotal'),
    csvFileInput: document.getElementById('csvFileInput'),
    btnExportCsv: document.getElementById('btnExportCsv'),
    btnClearAll: document.getElementById('btnClearAll'),
    crudFeedback: document.getElementById('crudFeedback'),

    manualAddForm: document.getElementById('manualAddForm'),
    manualNameInput: document.getElementById('manualNameInput'),
    manualTimeInput: document.getElementById('manualTimeInput'),
    manualAttemptsInput: document.getElementById('manualAttemptsInput'),
    searchRankInput: document.getElementById('searchRankInput'),
    adminTableBody: document.getElementById('adminTableBody'),

    editDialog: document.getElementById('editDialog'),
    editForm: document.getElementById('editForm'),
    editIdInput: document.getElementById('editIdInput'),
    editNameInput: document.getElementById('editNameInput'),
    editTimeInput: document.getElementById('editTimeInput'),
    editAttemptsInput: document.getElementById('editAttemptsInput'),
    editError: document.getElementById('editError'),

    confirmDialog: document.getElementById('confirmDialog'),
    confirmTitle: document.getElementById('confirmTitle'),
    confirmMessage: document.getElementById('confirmMessage'),
    btnConfirmSubmit: document.getElementById('btnConfirmSubmit'),
  };

  let authenticated = false;
  let rankings = [];
  let saws = [];
  let runState = { status: 'idle', duoName: '', elapsedMs: 0, sawSprite: '' };
  let syncedAtPerf = performance.now();
  let eventSource = null;
  let pendingConfirmFn = null;
  const syncChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('dc_live_sync') : null;

  function broadcastLocalSync(payload) {
    if (!syncChannel || !payload || typeof payload !== 'object') return;
    try {
      syncChannel.postMessage(payload);
    } catch {
      // ignore
    }
  }

  function normalizeName(name) {
    return String(name || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('pt-BR');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTimeMs(ms) {
    const safeMs = Math.max(0, Math.floor(Number(ms) || 0));
    const totalSeconds = Math.floor(safeMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const centiseconds = Math.floor((safeMs % 1000) / 10);
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}`;
  }

  function parseTimeToMs(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;

    const mmss = raw.match(/^(\d{1,3}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
    if (mmss) {
      const mins = Number(mmss[1]);
      const secs = Number(mmss[2]);
      if (secs >= 60) return null;
      const frac = (mmss[3] || '0').padEnd(3, '0').slice(0, 3);
      return (mins * 60 + secs) * 1000 + Number(frac);
    }

    const sec = raw.match(/^(\d{1,6})(?:[.,](\d{1,3}))?$/);
    if (sec) {
      const secs = Number(sec[1]);
      const frac = (sec[2] || '0').padEnd(3, '0').slice(0, 3);
      return secs * 1000 + Number(frac);
    }
    return null;
  }

  function showFeedback(el, msg, tone = 'info') {
    el.textContent = msg;
    el.className = `feedback-msg is-${tone}`;
  }

  function clearFeedback(el) {
    el.textContent = '';
    el.className = 'feedback-msg is-hidden';
  }

  function setAuthenticated(isAuth) {
    authenticated = isAuth;
    dom.loginView.classList.toggle('is-hidden', isAuth);
    dom.dashboardView.classList.toggle('is-hidden', !isAuth);

    if (isAuth) {
      clearFeedback(dom.loginError);
      hydrateAndConnect();
      if (!REDUCED_MOTION && window.gsap) {
        window.gsap.from('.admin-topbar, .run-panel, .rank-admin-panel', {
          y: 16,
          opacity: 0,
          duration: 0.45,
          stagger: 0.08,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      }
    } else if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, options);
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    if (res.status === 401 && url !== '/api/admin/login') {
      setAuthenticated(false);
    }
    return { res, data };
  }

  function getElapsedMs() {
    if (runState.status === 'running') {
      return Math.max(0, runState.elapsedMs + (performance.now() - syncedAtPerf));
    }
    return Math.max(0, runState.elapsedMs || 0);
  }

  function renderRunControls() {
    const st = runState.status || 'idle';
    const isRunning = st === 'running';
    const isPaused = st === 'paused';
    const isActive = isRunning || isPaused;

    dom.runStatusBadge.className = `status-badge is-${st}`;
    dom.runStatusBadge.textContent =
      st === 'running'
        ? 'EM RUN'
        : st === 'paused'
          ? 'PAUSADA'
          : st === 'finished'
            ? 'FINALIZADA'
            : 'AGUARDANDO';

    if (runState.sawSprite) {
      dom.adminSawImg.src = runState.sawSprite;
      const meta = saws.find((s) => s.url === runState.sawSprite);
      dom.adminSawName.textContent = meta ? meta.name : 'Serra Ativa';
    }

    dom.adminTimerDigits.textContent = formatTimeMs(getElapsedMs());
    dom.adminActiveDuo.textContent =
      isActive || st === 'finished' ? runState.duoName || '—' : 'Nenhuma dupla ativa';

    dom.runDuoInput.disabled = isActive;
    dom.btnStartRun.disabled = isActive;
    dom.btnPauseResume.disabled = !isActive;
    dom.btnPauseResume.textContent = isPaused ? 'Retomar' : 'Pausar';
    dom.btnFinishRun.disabled = !isActive;
    dom.btnResetRun.disabled = st === 'idle';
  }

  function updateDuoHint() {
    const raw = dom.runDuoInput.value.trim();
    if (!raw) {
      dom.runDuoHint.className = 'field-hint';
      dom.runDuoHint.textContent = 'Informe a dupla e clique em Iniciar Run.';
      return;
    }
    const norm = normalizeName(raw);
    const idx = rankings.findIndex((e) => e.normalizedName === norm);
    if (idx >= 0) {
      const entry = rankings[idx];
      dom.runDuoHint.className = 'field-hint has-pb';
      dom.runDuoHint.textContent = `Já está em #${idx + 1} (${formatTimeMs(entry.timeMs)}) — ${entry.attempts || 1}x tentativa(s).`;
    } else {
      dom.runDuoHint.className = 'field-hint';
      dom.runDuoHint.textContent = 'Nova dupla pronta para estrear no ranking.';
    }
  }

  function renderTable() {
    dom.adminRankTotal.textContent = String(rankings.length);
    dom.adminDuosDatalist.innerHTML = rankings
      .map((e) => `<option value="${escapeHtml(e.name)}"></option>`)
      .join('');

    const q = normalizeName(dom.searchRankInput.value);
    const indexed = rankings.map((entry, idx) => ({ entry, rank: idx + 1 }));
    const filtered = q ? indexed.filter(({ entry }) => entry.normalizedName.includes(q)) : indexed;

    if (filtered.length === 0) {
      dom.adminTableBody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align:center; padding: 1.5rem; color: var(--bone-dim);">
            ${rankings.length === 0 ? 'Nenhum registro no banco.' : 'Nenhuma dupla encontrada na busca.'}
          </td>
        </tr>
      `;
      return;
    }

    dom.adminTableBody.innerHTML = filtered
      .map(
        ({ entry, rank }) => `
        <tr>
          <td class="td-pos ${rank <= 3 ? 'is-top3' : ''}">#${rank}</td>
          <td>${escapeHtml(entry.name)}</td>
          <td class="td-time">${formatTimeMs(entry.timeMs)}</td>
          <td class="mono-input">${entry.attempts || 1}</td>
          <td class="td-actions">
            <button type="button" class="btn btn-sm btn-iron" data-action="edit" data-id="${escapeHtml(entry.id)}">Editar</button>
            <button type="button" class="btn btn-sm btn-outline-danger" data-action="delete" data-id="${escapeHtml(entry.id)}">Excluir</button>
          </td>
        </tr>
      `
      )
      .join('');
  }

  function applyServerState(payload, broadcastLocal = false) {
    if (Array.isArray(payload.saws)) {
      saws = payload.saws;
    }
    if (Array.isArray(payload.entries)) {
      rankings = payload.entries;
      renderTable();
      updateDuoHint();
    }
    if (payload.run) {
      runState = payload.run;
      syncedAtPerf = performance.now();
      renderRunControls();
    }
    if (broadcastLocal) {
      broadcastLocalSync(payload);
    }
  }

  function connectSSE() {
    if (eventSource) eventSource.close();
    eventSource = new EventSource('/api/events');

    eventSource.addEventListener('open', () => {
      dom.ssePill.classList.add('is-online');
      dom.sseText.textContent = 'Sincronizado';
    });

    eventSource.addEventListener('init', (e) => {
      try {
        applyServerState(JSON.parse(e.data));
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener('run_updated', (e) => {
      try {
        applyServerState(JSON.parse(e.data));
      } catch {
        // ignore
      }
    });

    eventSource.addEventListener('rankings_updated', (e) => {
      try {
        applyServerState(JSON.parse(e.data));
      } catch {
        // ignore
      }
    });

    eventSource.onerror = () => {
      dom.ssePill.classList.remove('is-online');
      dom.sseText.textContent = 'Reconectando...';
    };
  }

  async function hydrateAndConnect() {
    try {
      const { res, data } = await apiFetch('/api/state');
      if (res.ok) applyServerState(data);
    } catch {
      // ignore
    }
    connectSSE();
  }

  function tick() {
    if (authenticated && runState.status === 'running') {
      dom.adminTimerDigits.textContent = formatTimeMs(getElapsedMs());
    }
    requestAnimationFrame(tick);
  }

  // Auth Events
  dom.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFeedback(dom.loginError);
    dom.btnLogin.disabled = true;
    try {
      const { res, data } = await apiFetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: dom.passwordInput.value }),
      });
      if (!res.ok) {
        showFeedback(dom.loginError, data.error || 'Falha ao autenticar.', 'error');
        dom.passwordInput.select();
        return;
      }
      dom.passwordInput.value = '';
      setAuthenticated(true);
    } catch {
      showFeedback(dom.loginError, 'Erro de conexão com o servidor.', 'error');
    } finally {
      dom.btnLogin.disabled = false;
    }
  });

  dom.btnLogout.addEventListener('click', async () => {
    await apiFetch('/api/admin/logout', { method: 'POST' });
    setAuthenticated(false);
  });

  // Run Controls
  dom.runDuoInput.addEventListener('input', updateDuoHint);

  dom.startRunForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = dom.runDuoInput.value.trim();
    if (!name) return;
    clearFeedback(dom.runFeedback);

    const { res, data } = await apiFetch('/api/admin/run/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao iniciar run.', 'error');
      return;
    }
    applyServerState({ run: data.run }, true);
    showFeedback(dom.runFeedback, `Run iniciada para "${data.run.duoName}".`, 'success');
  });

  async function handlePauseResume() {
    const endpoint = runState.status === 'paused' ? '/api/admin/run/resume' : '/api/admin/run/pause';
    const { res, data } = await apiFetch(endpoint, { method: 'POST' });
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao alterar estado da run.', 'error');
      return;
    }
    applyServerState({ run: data.run }, true);
  }

  async function handleFinishRun() {
    dom.btnFinishRun.disabled = true;
    const { res, data } = await apiFetch('/api/admin/run/finish', { method: 'POST' });
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao finalizar run.', 'error');
      renderRunControls();
      return;
    }
    applyServerState({ run: data.run, entries: data.entries }, true);
    const r = data.result;
    if (r.status === 'improved') {
      showFeedback(
        dom.runFeedback,
        `NOVO RECORDE! ${r.entry.name} em #${r.rank} (${formatTimeMs(r.entry.timeMs)}, -${formatTimeMs(r.improvementMs)}).`,
        'success'
      );
    } else if (r.status === 'created') {
      showFeedback(
        dom.runFeedback,
        `${r.entry.name} registrada em #${r.rank} (${formatTimeMs(r.entry.timeMs)}).`,
        'success'
      );
    } else {
      showFeedback(
        dom.runFeedback,
        `Run em ${formatTimeMs(r.submittedTimeMs)}. Melhor tempo de ${r.entry.name} mantido (#${r.rank}: ${formatTimeMs(r.entry.timeMs)}).`,
        'info'
      );
    }
    dom.runDuoInput.focus();
    dom.runDuoInput.select();
  }

  dom.btnPauseResume.addEventListener('click', handlePauseResume);
  dom.btnFinishRun.addEventListener('click', handleFinishRun);

  dom.btnResetRun.addEventListener('click', async () => {
    const { res, data } = await apiFetch('/api/admin/run/reset', { method: 'POST' });
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao resetar.', 'error');
      return;
    }
    applyServerState({ run: data.run }, true);
    showFeedback(dom.runFeedback, 'Run resetada e nova serra sorteada.', 'info');
  });

  dom.btnNextSaw.addEventListener('click', async () => {
    const { res, data } = await apiFetch('/api/admin/run/next-saw', { method: 'POST' });
    if (res.ok) applyServerState({ run: data.run }, true);
  });

  // Ranking CRUD
  dom.searchRankInput.addEventListener('input', renderTable);

  dom.manualAddForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFeedback(dom.crudFeedback);
    const name = dom.manualNameInput.value.trim();
    const timeMs = parseTimeToMs(dom.manualTimeInput.value);
    const attempts = Number.parseInt(dom.manualAttemptsInput.value, 10) || 1;

    if (!name || !timeMs || timeMs < 100) {
      showFeedback(dom.crudFeedback, 'Informe dupla e tempo válido (MM:SS.cc).', 'error');
      return;
    }

    const { res, data } = await apiFetch('/api/admin/rankings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, timeMs, attempts }),
    });
    if (!res.ok) {
      showFeedback(dom.crudFeedback, data.error || 'Erro ao adicionar registro.', 'error');
      return;
    }

    dom.manualNameInput.value = '';
    dom.manualTimeInput.value = '';
    dom.manualAttemptsInput.value = '1';
    applyServerState({ entries: data.entries }, true);
    showFeedback(dom.crudFeedback, `${data.entry.name} adicionada em #${data.rank}.`, 'success');
  });

  dom.adminTableBody.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const entry = rankings.find((item) => item.id === id);
    if (!entry) return;

    if (btn.dataset.action === 'edit') {
      dom.editIdInput.value = entry.id;
      dom.editNameInput.value = entry.name;
      dom.editTimeInput.value = formatTimeMs(entry.timeMs);
      dom.editAttemptsInput.value = String(entry.attempts || 1);
      clearFeedback(dom.editError);
      dom.editDialog.showModal();
    } else if (btn.dataset.action === 'delete') {
      openConfirmDialog(
        'Excluir Registro',
        `Remover "${entry.name}" (${formatTimeMs(entry.timeMs)}) do ranking?`,
        async () => {
          const { res, data } = await apiFetch(`/api/admin/rankings/${encodeURIComponent(entry.id)}`, {
            method: 'DELETE',
          });
          if (!res.ok) {
            showFeedback(dom.crudFeedback, data.error || 'Erro ao remover registro.', 'error');
            return;
          }
          applyServerState({ entries: data.entries }, true);
          showFeedback(dom.crudFeedback, `"${entry.name}" removida do ranking.`, 'info');
        }
      );
    }
  });

  dom.editForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFeedback(dom.editError);
    const id = dom.editIdInput.value;
    const name = dom.editNameInput.value.trim();
    const timeMs = parseTimeToMs(dom.editTimeInput.value);
    const attempts = Number.parseInt(dom.editAttemptsInput.value, 10);

    if (!name || !timeMs || timeMs < 100 || !Number.isInteger(attempts) || attempts < 1) {
      showFeedback(dom.editError, 'Preencha nome, tempo (MM:SS.cc) e tentativas válidas.', 'error');
      return;
    }

    const { res, data } = await apiFetch(`/api/admin/rankings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, timeMs, attempts }),
    });
    if (!res.ok) {
      showFeedback(dom.editError, data.error || 'Erro ao atualizar.', 'error');
      return;
    }

    dom.editDialog.close();
    applyServerState({ entries: data.entries }, true);
    showFeedback(dom.crudFeedback, `"${data.entry.name}" atualizada (#${data.rank}).`, 'success');
  });

  // CSV Import / Export / Clear All
  dom.csvFileInput.addEventListener('change', async () => {
    const file = dom.csvFileInput.files?.[0];
    dom.csvFileInput.value = '';
    if (!file) return;

    const csvText = await file.text();
    const { res, data } = await apiFetch('/api/admin/csv/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csv: csvText }),
    });
    if (!res.ok) {
      showFeedback(dom.crudFeedback, data.error || 'Falha ao importar CSV.', 'error');
      return;
    }
    applyServerState({ entries: data.entries }, true);
    showFeedback(
      dom.crudFeedback,
      `CSV importado: ${data.inserted} novo(s), ${data.updated} melhorado(s), ${data.skipped} ignorado(s).`,
      'success'
    );
  });

  dom.btnExportCsv.addEventListener('click', () => {
    window.location.href = '/api/admin/csv/export';
  });

  dom.btnClearAll.addEventListener('click', () => {
    if (rankings.length === 0) {
      showFeedback(dom.crudFeedback, 'O ranking já está vazio.', 'info');
      return;
    }
    openConfirmDialog(
      'Limpar Todo o Ranking',
      `Tem certeza que deseja excluir TODOS os ${rankings.length} registros do banco? Essa ação não pode ser desfeita.`,
      async () => {
        const { res, data } = await apiFetch('/api/admin/rankings', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirm: true }),
        });
        if (!res.ok) {
          showFeedback(dom.crudFeedback, data.error || 'Erro ao limpar ranking.', 'error');
          return;
        }
        applyServerState({ entries: data.entries }, true);
        showFeedback(dom.crudFeedback, `Ranking limpo (${data.cleared} removidos).`, 'info');
      }
    );
  });

  function openConfirmDialog(title, message, onConfirm) {
    dom.confirmTitle.textContent = title;
    dom.confirmMessage.textContent = message;
    pendingConfirmFn = onConfirm;
    dom.confirmDialog.showModal();
  }

  dom.btnConfirmSubmit.addEventListener('click', async () => {
    if (!pendingConfirmFn) return;
    const fn = pendingConfirmFn;
    pendingConfirmFn = null;
    dom.btnConfirmSubmit.disabled = true;
    try {
      await fn();
    } finally {
      dom.btnConfirmSubmit.disabled = false;
      dom.confirmDialog.close();
    }
  });

  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dlg = document.getElementById(btn.dataset.closeDialog);
      if (dlg?.open) dlg.close();
    });
  });

  // Keyboard shortcuts for fast live operation
  document.addEventListener('keydown', (e) => {
    if (!authenticated) return;
    if (dom.editDialog.open || dom.confirmDialog.open) return;

    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA';

    if (e.code === 'Space' && !isTyping && (runState.status === 'running' || runState.status === 'paused')) {
      e.preventDefault();
      handlePauseResume();
    } else if (e.code === 'F9' && (runState.status === 'running' || runState.status === 'paused')) {
      e.preventDefault();
      handleFinishRun();
    }
  });

  // Boot
  async function boot() {
    try {
      const { res, data } = await apiFetch('/api/admin/me');
      setAuthenticated(Boolean(res.ok && data.authenticated));
    } catch {
      setAuthenticated(false);
    }
    requestAnimationFrame(tick);
  }

  boot();
})();
