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
    btnPublicLink: document.getElementById('btnPublicLink'),

    ssePill: document.getElementById('sseStatusPill'),
    sseText: document.getElementById('sseStatusText'),

    stationTabs: document.getElementById('stationTabs'),
    btnNewStation: document.getElementById('btnNewStation'),
    selectedStationCode: document.getElementById('selectedStationCode'),
    selectedStationLabel: document.getElementById('selectedStationLabel'),
    btnCopyCode: document.getElementById('btnCopyCode'),
    btnCopyPairLink: document.getElementById('btnCopyPairLink'),
    btnRenameStation: document.getElementById('btnRenameStation'),
    btnRegenCode: document.getElementById('btnRegenCode'),
    btnDeleteStation: document.getElementById('btnDeleteStation'),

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

    stationDialog: document.getElementById('stationDialog'),
    stationForm: document.getElementById('stationForm'),
    stationDialogTitle: document.getElementById('stationDialogTitle'),
    stationModeInput: document.getElementById('stationModeInput'),
    stationLabelInput: document.getElementById('stationLabelInput'),
    stationError: document.getElementById('stationError'),
  };

  function normalizePairingCode(raw) {
    return String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 12);
  }

  let initialQueryCode = normalizePairingCode(new URLSearchParams(window.location.search).get('code'));
  let authenticated = false;
  let rankings = [];
  let saws = [];
  let timers = [];
  let selectedTimerId = '';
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

  function formatMiniTime(ms) {
    const safeMs = Math.max(0, Math.floor(Number(ms) || 0));
    const totalSeconds = Math.floor(safeMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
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

  function getSelectedTimer() {
    if (timers.length === 0) {
      return { id: '', code: '------', label: 'Estação 1', status: 'idle', duoName: '', elapsedMs: 0, sawSprite: '' };
    }
    return (
      timers.find((t) => t.id === selectedTimerId) ||
      timers.find((t) => t.isDefault) ||
      timers[0]
    );
  }

  function getTimerElapsedMs(timer) {
    if (!timer) return 0;
    if (timer.status === 'running') {
      return Math.max(0, (timer.elapsedMs || 0) + (performance.now() - syncedAtPerf));
    }
    return Math.max(0, timer.elapsedMs || 0);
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

  function renderStationTabs() {
    if (!dom.stationTabs) return;
    const current = getSelectedTimer();

    dom.stationTabs.innerHTML = timers
      .map((t) => {
        const isActive = current && t.id === current.id;
        const showClock = t.status === 'running' || t.status === 'paused';
        const dotClass =
          t.status === 'running' ? 'is-running' : t.status === 'paused' ? 'is-paused' : '';
        const mini = showClock ? `<span class="station-tab-time" data-tab-timer-id="${escapeHtml(t.id)}">${formatMiniTime(getTimerElapsedMs(t))}</span>` : '';
        return `
          <button
            type="button"
            class="station-tab ${isActive ? 'is-active' : ''}"
            data-select-timer="${escapeHtml(t.id)}"
            title="Código: ${escapeHtml(t.code)}"
          >
            <span class="station-tab-dot ${dotClass}"></span>
            <span>${escapeHtml(t.label)}</span>
            ${mini}
          </button>
        `;
      })
      .join('');
  }

  function renderRunControls() {
    const current = getSelectedTimer();
    const st = current.status || 'idle';
    const isRunning = st === 'running';
    const isPaused = st === 'paused';
    const isActive = isRunning || isPaused;

    dom.selectedStationCode.textContent = current.code || '------';
    dom.selectedStationLabel.textContent = current.label || 'Estação 1';
    dom.btnDeleteStation.disabled = timers.length <= 1;

    if (dom.btnPublicLink) {
      dom.btnPublicLink.href = current.code && current.code !== '------'
        ? `/?code=${encodeURIComponent(current.code)}`
        : '/';
    }

    dom.runStatusBadge.className = `status-badge is-${st}`;
    dom.runStatusBadge.textContent =
      st === 'running'
        ? 'EM RUN'
        : st === 'paused'
          ? 'PAUSADA'
          : st === 'finished'
            ? 'FINALIZADA'
            : 'AGUARDANDO';

    if (current.sawSprite) {
      dom.adminSawImg.src = current.sawSprite;
      const meta = saws.find((s) => s.url === current.sawSprite);
      dom.adminSawName.textContent = meta ? meta.name : 'Serra Ativa';
    }

    dom.adminTimerDigits.textContent = formatTimeMs(getTimerElapsedMs(current));
    dom.adminActiveDuo.textContent =
      isActive || st === 'finished' ? current.duoName || '—' : 'Nenhuma dupla ativa';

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

    if (Array.isArray(payload.timers)) {
      timers = payload.timers;
      syncedAtPerf = performance.now();

      if (initialQueryCode) {
        const match = timers.find((t) => t.code === initialQueryCode);
        if (match) selectedTimerId = match.id;
        initialQueryCode = '';
      }

      if (!selectedTimerId || !timers.some((t) => t.id === selectedTimerId)) {
        const def = timers.find((t) => t.isDefault) || timers[0];
        selectedTimerId = def ? def.id : '';
      }

      renderStationTabs();
      renderRunControls();
    } else if (payload.run) {
      syncedAtPerf = performance.now();
      const idx = timers.findIndex((t) => t.id === payload.run.id);
      if (idx >= 0) {
        timers[idx] = payload.run;
      } else {
        timers.push(payload.run);
      }
      if (!selectedTimerId) {
        selectedTimerId = payload.run.id;
      }
      renderStationTabs();
      renderRunControls();
    }

    if (broadcastLocal) {
      broadcastLocalSync({
        timers,
        run: getSelectedTimer(),
        entries: rankings,
        saws,
      });
    }
  }

  function connectSSE() {
    if (eventSource) eventSource.close();
    eventSource = new EventSource('/api/events');

    eventSource.addEventListener('open', () => {
      dom.ssePill.classList.add('is-online');
      dom.sseText.textContent = 'Sincronizado';
    });

    const handlePayload = (e) => {
      try {
        applyServerState(JSON.parse(e.data));
      } catch {
        // ignore
      }
    };

    eventSource.addEventListener('init', handlePayload);
    eventSource.addEventListener('timers_updated', handlePayload);
    eventSource.addEventListener('run_updated', handlePayload);
    eventSource.addEventListener('rankings_updated', handlePayload);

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
    if (authenticated && timers.length > 0) {
      const current = getSelectedTimer();
      if (current.status === 'running') {
        dom.adminTimerDigits.textContent = formatTimeMs(getTimerElapsedMs(current));
      }
      for (const t of timers) {
        if (t.status === 'running') {
          const el = document.querySelector(`[data-tab-timer-id="${t.id}"]`);
          if (el) el.textContent = formatMiniTime(getTimerElapsedMs(t));
        }
      }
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

  // Station Switcher & Pairing Actions
  dom.stationTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-select-timer]');
    if (!btn) return;
    selectedTimerId = btn.dataset.selectTimer;
    clearFeedback(dom.runFeedback);
    renderStationTabs();
    renderRunControls();
  });

  dom.btnNewStation.addEventListener('click', () => {
    dom.stationModeInput.value = 'create';
    dom.stationDialogTitle.textContent = 'Nova Estação';
    dom.stationLabelInput.value = `Estação ${timers.length + 1}`;
    clearFeedback(dom.stationError);
    dom.stationDialog.showModal();
    dom.stationLabelInput.select();
  });

  dom.btnRenameStation.addEventListener('click', () => {
    const current = getSelectedTimer();
    if (!current.id) return;
    dom.stationModeInput.value = 'rename';
    dom.stationDialogTitle.textContent = 'Renomear Estação';
    dom.stationLabelInput.value = current.label;
    clearFeedback(dom.stationError);
    dom.stationDialog.showModal();
    dom.stationLabelInput.select();
  });

  dom.stationForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFeedback(dom.stationError);
    const label = dom.stationLabelInput.value.trim();
    if (!label) {
      showFeedback(dom.stationError, 'Informe o nome da estação.', 'error');
      return;
    }

    const mode = dom.stationModeInput.value;
    if (mode === 'create') {
      const { res, data } = await apiFetch('/api/admin/timers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      });
      if (!res.ok) {
        showFeedback(dom.stationError, data.error || 'Erro ao criar estação.', 'error');
        return;
      }
      selectedTimerId = data.timer.id;
      dom.stationDialog.close();
      applyServerState({ timers: data.timers }, true);
      showFeedback(
        dom.runFeedback,
        `Estação "${data.timer.label}" criada. Código: ${data.timer.code}`,
        'success'
      );
    } else {
      const { res, data } = await apiFetch(`/api/admin/timers/${encodeURIComponent(selectedTimerId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      });
      if (!res.ok) {
        showFeedback(dom.stationError, data.error || 'Erro ao renomear estação.', 'error');
        return;
      }
      dom.stationDialog.close();
      applyServerState({ timers: data.timers }, true);
      showFeedback(dom.runFeedback, `Estação renomeada para "${data.timer.label}".`, 'success');
    }
  });

  async function copyTextWithButtonFeedback(btn, text, fallbackLabel) {
    try {
      await navigator.clipboard.writeText(text);
      const orig = btn.textContent;
      btn.textContent = 'Copiado!';
      setTimeout(() => {
        btn.textContent = orig;
      }, 1400);
    } catch {
      showFeedback(dom.runFeedback, `${fallbackLabel}: ${text}`, 'info');
    }
  }

  dom.btnCopyCode.addEventListener('click', () => {
    const current = getSelectedTimer();
    if (current.code) {
      copyTextWithButtonFeedback(dom.btnCopyCode, current.code, 'Código');
    }
  });

  dom.btnCopyPairLink.addEventListener('click', () => {
    const current = getSelectedTimer();
    if (current.code) {
      const url = `${window.location.origin}/?code=${encodeURIComponent(current.code)}`;
      copyTextWithButtonFeedback(dom.btnCopyPairLink, url, 'Link direto');
    }
  });

  dom.btnRegenCode.addEventListener('click', async () => {
    const current = getSelectedTimer();
    if (!current.id) return;
    const { res, data } = await apiFetch(
      `/api/admin/timers/${encodeURIComponent(current.id)}/regenerate-code`,
      { method: 'POST' }
    );
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao gerar novo código.', 'error');
      return;
    }
    applyServerState({ timers: data.timers }, true);
    showFeedback(dom.runFeedback, `Novo código para ${data.timer.label}: ${data.timer.code}`, 'info');
  });

  dom.btnDeleteStation.addEventListener('click', () => {
    const current = getSelectedTimer();
    if (!current.id || timers.length <= 1) return;
    openConfirmDialog(
      'Excluir Estação',
      `Deseja excluir a estação "${current.label}" (código ${current.code})?`,
      async () => {
        const { res, data } = await apiFetch(`/api/admin/timers/${encodeURIComponent(current.id)}`, {
          method: 'DELETE',
        });
        if (!res.ok) {
          showFeedback(dom.runFeedback, data.error || 'Erro ao excluir estação.', 'error');
          return;
        }
        selectedTimerId = '';
        applyServerState({ timers: data.timers }, true);
        showFeedback(dom.runFeedback, `Estação "${current.label}" removida.`, 'info');
      }
    );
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
      body: JSON.stringify({ timerId: selectedTimerId, name }),
    });
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao iniciar run.', 'error');
      return;
    }
    applyServerState({ timers: data.timers, run: data.run }, true);
    showFeedback(
      dom.runFeedback,
      `[${data.run.label}] Run iniciada para "${data.run.duoName}".`,
      'success'
    );
  });

  async function handlePauseResume() {
    const current = getSelectedTimer();
    const endpoint = current.status === 'paused' ? '/api/admin/run/resume' : '/api/admin/run/pause';
    const { res, data } = await apiFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timerId: selectedTimerId }),
    });
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao alterar estado da run.', 'error');
      return;
    }
    applyServerState({ timers: data.timers, run: data.run }, true);
  }

  async function handleFinishRun() {
    dom.btnFinishRun.disabled = true;
    const { res, data } = await apiFetch('/api/admin/run/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timerId: selectedTimerId }),
    });
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao finalizar run.', 'error');
      renderRunControls();
      return;
    }
    applyServerState({ timers: data.timers, run: data.run, entries: data.entries }, true);
    const r = data.result;
    if (r.status === 'improved') {
      showFeedback(
        dom.runFeedback,
        `[${data.run.label}] NOVO RECORDE! ${r.entry.name} em #${r.rank} (${formatTimeMs(r.entry.timeMs)}, -${formatTimeMs(r.improvementMs)}).`,
        'success'
      );
    } else if (r.status === 'created') {
      showFeedback(
        dom.runFeedback,
        `[${data.run.label}] ${r.entry.name} registrada em #${r.rank} (${formatTimeMs(r.entry.timeMs)}).`,
        'success'
      );
    } else {
      showFeedback(
        dom.runFeedback,
        `[${data.run.label}] Run em ${formatTimeMs(r.submittedTimeMs)}. Melhor tempo de ${r.entry.name} mantido (#${r.rank}: ${formatTimeMs(r.entry.timeMs)}).`,
        'info'
      );
    }
    dom.runDuoInput.focus();
    dom.runDuoInput.select();
  }

  dom.btnPauseResume.addEventListener('click', handlePauseResume);
  dom.btnFinishRun.addEventListener('click', handleFinishRun);

  dom.btnResetRun.addEventListener('click', async () => {
    const { res, data } = await apiFetch('/api/admin/run/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timerId: selectedTimerId }),
    });
    if (!res.ok) {
      showFeedback(dom.runFeedback, data.error || 'Erro ao resetar.', 'error');
      return;
    }
    applyServerState({ timers: data.timers, run: data.run }, true);
    showFeedback(dom.runFeedback, `[${data.run.label}] Run resetada e nova serra sorteada.`, 'info');
  });

  dom.btnNextSaw.addEventListener('click', async () => {
    const { res, data } = await apiFetch('/api/admin/run/next-saw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timerId: selectedTimerId }),
    });
    if (res.ok) applyServerState({ timers: data.timers, run: data.run }, true);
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

  // Keyboard shortcuts for selected active station
  document.addEventListener('keydown', (e) => {
    if (!authenticated) return;
    if (dom.editDialog.open || dom.confirmDialog.open || dom.stationDialog.open) return;

    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA';
    const current = getSelectedTimer();

    if (e.code === 'Space' && !isTyping && (current.status === 'running' || current.status === 'paused')) {
      e.preventDefault();
      handlePauseResume();
    } else if (e.code === 'F9' && (current.status === 'running' || current.status === 'paused')) {
      e.preventDefault();
      handleFinishRun();
    }
  });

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
