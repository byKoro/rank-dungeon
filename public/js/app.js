(() => {
  const { formatTimeMs, normalizeName, TimerController } = window.DungeonTime;
  const { RankRenderer, escapeHtml } = window.DungeonRank;
  const { AdminPanel } = window.DungeonAdmin;

  const clientId =
    (window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID()
      : `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

  let rankings = [];
  let lastSyncedServerTime = 0;
  let eventSource = null;
  let lastFinishedSummary = null;

  // DOM References
  const duoForm = document.getElementById('duoForm');
  const duoNameInput = document.getElementById('duoNameInput');
  const duosDatalist = document.getElementById('duosDatalist');
  const existingDuoHint = document.getElementById('existingDuoHint');
  const duoAttemptsTag = document.getElementById('duoAttemptsTag');

  const btnPlay = document.getElementById('btnPlay');
  const btnFinish = document.getElementById('btnFinish');
  const runningSecondaryActions = document.getElementById('runningSecondaryActions');
  const btnPauseResume = document.getElementById('btnPauseResume');
  const pauseResumeLabel = document.getElementById('pauseResumeLabel');
  const btnCancelRun = document.getElementById('btnCancelRun');

  const resultBanner = document.getElementById('resultBanner');
  const resultBannerText = document.getElementById('resultBannerText');
  const btnCloseResultBanner = document.getElementById('btnCloseResultBanner');

  const btnNetworkBadge = document.getElementById('btnNetworkBadge');
  const networkStatusText = document.getElementById('networkStatusText');
  const btnOpenAdmin = document.getElementById('btnOpenAdmin');

  const rankRenderer = new RankRenderer();

  function formatShortDelta(ms) {
    const secs = Math.max(0, ms) / 1000;
    if (secs < 60) {
      return `${secs.toFixed(1)}s`;
    }
    const mins = Math.floor(secs / 60);
    const rem = Math.floor(secs % 60);
    return `${mins}m${String(rem).padStart(2, '0')}s`;
  }

  function syncRankAndBadge(effectiveRun) {
    const board = rankRenderer.render(rankings, effectiveRun);

    if (effectiveRun && board.liveItem) {
      let paceText = '';
      if (board.existingPb && !board.beatingOwnPb) {
        paceText = `Recorde mantido: ${board.existingPbRank}º (${formatTimeMs(board.existingPb.timeMs)})`;
      } else if (board.nextThresholdMs !== null && board.nextRankIfCrossed) {
        paceText = `Faltam ${formatShortDelta(board.nextThresholdMs)} para cair p/ ${board.nextRankIfCrossed}º`;
      } else if (rankings.length === 0) {
        paceText = 'Primeiro tempo do ranking!';
      } else if (board.existingPb && board.beatingOwnPb) {
        const diff = board.existingPb.timeMs - effectiveRun.elapsedMs;
        paceText = `-${formatShortDelta(diff)} do seu recorde (${formatTimeMs(board.existingPb.timeMs)})`;
      } else {
        paceText = 'Complete o jogo para registrar no rank';
      }

      timer.updateLivePositionBadge({
        rank: board.liveItem.pos,
        paceText,
        isActive: true,
        isPodium: board.liveItem.pos <= 3,
      });
    } else if (timer.status === 'finished' && lastFinishedSummary) {
      timer.updateLivePositionBadge({
        isActive: false,
        isPodium: lastFinishedSummary.rank <= 3,
        isFinishedLabel: lastFinishedSummary.badge,
        paceText: lastFinishedSummary.sub,
      });
    } else {
      timer.updateLivePositionBadge({
        isActive: false,
        paceText: rankings.length > 0 ? `Líder atual: ${formatTimeMs(rankings[0].timeMs)}` : 'Nenhum tempo registrado ainda',
      });
    }
  }

  const timer = new TimerController({
    onTick: (effectiveRun) => {
      syncRankAndBadge(effectiveRun);
    },
    onStateChange: (status) => {
      syncControlsForState(status);
      syncRankAndBadge(timer.getEffectiveRun());
    },
  });

  const adminPanel = new AdminPanel({
    getEntries: () => rankings,
    onEntriesUpdated: (nextEntries) => {
      setRankings(nextEntries);
    },
  });

  function setRankings(nextEntries, serverTime) {
    if (typeof serverTime === 'number' && serverTime < lastSyncedServerTime) {
      return;
    }
    if (typeof serverTime === 'number') {
      lastSyncedServerTime = serverTime;
    }
    rankings = Array.isArray(nextEntries) ? nextEntries : [];
    refreshDatalist();
    updateExistingDuoHint();
    adminPanel.renderTable();
    syncRankAndBadge(timer.getEffectiveRun());
  }

  function refreshDatalist() {
    duosDatalist.innerHTML = rankings
      .map((entry) => `<option value="${escapeHtml(entry.name)}"></option>`)
      .join('');
  }

  function findExistingByName(rawName) {
    const norm = normalizeName(rawName);
    if (!norm) return null;
    const idx = rankings.findIndex((e) => e.normalizedName === norm);
    if (idx === -1) return null;
    return { entry: rankings[idx], rank: idx + 1 };
  }

  function updateExistingDuoHint() {
    const raw = duoNameInput.value.trim();
    if (!raw) {
      existingDuoHint.classList.remove('has-pb');
      existingDuoHint.innerHTML =
        '<i class="bi bi-info-circle"></i><span>Digite o nome da dupla e clique em Play para começar.</span>';
      duoAttemptsTag.textContent = '';
      if (timer.status === 'idle' && !timer.remoteRun) {
        timer.renderDial(0);
      }
      return;
    }

    const found = findExistingByName(raw);
    if (found) {
      existingDuoHint.classList.add('has-pb');
      existingDuoHint.innerHTML =
        `<i class="bi bi-lightning-charge-fill"></i>` +
        `<span>Já no rank em <strong>${found.rank}º (${formatTimeMs(found.entry.timeMs)})</strong> &mdash; faça menos tempo para atualizar!</span>`;
      duoAttemptsTag.textContent = `${found.entry.attempts || 1}x no rank`;
    } else {
      existingDuoHint.classList.remove('has-pb');
      existingDuoHint.innerHTML =
        '<i class="bi bi-stars text-warning"></i><span>Nova dupla! Pronta para entrar no ranking.</span>';
      duoAttemptsTag.textContent = 'Nova dupla';
    }

    if (timer.status === 'idle' && !timer.remoteRun) {
      timer.duoName = raw;
      timer.renderDial(0);
    }
  }

  function syncControlsForState(status) {
    const isRunning = status === 'running';
    const isPaused = status === 'paused';
    const isActive = isRunning || isPaused;

    duoNameInput.disabled = isActive;
    btnPlay.classList.toggle('d-none', isActive);
    btnFinish.classList.toggle('d-none', !isActive);
    runningSecondaryActions.classList.toggle('d-none', !isActive);

    if (isPaused) {
      pauseResumeLabel.textContent = 'Retomar';
      btnPauseResume.querySelector('i').className = 'bi bi-play-fill me-1';
    } else {
      pauseResumeLabel.textContent = 'Pausar';
      btnPauseResume.querySelector('i').className = 'bi bi-pause-fill me-1';
    }
  }

  function showResultBanner(tone, htmlMessage) {
    resultBanner.className = `dc-result-banner is-${tone}`;
    resultBannerText.innerHTML = htmlMessage;
    resultBanner.classList.remove('d-none');
  }

  function hideResultBanner() {
    resultBanner.classList.add('d-none');
  }

  async function broadcastActiveRun(status, name = '', elapsedMs = 0) {
    try {
      await fetch('/api/active-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId,
          status,
          name,
          elapsedMs: Math.round(elapsedMs),
        }),
      });
    } catch {
      // Non-fatal if network blips; local timer continues smoothly
    }
  }

  function handleStartRun() {
    const name = duoNameInput.value.trim();
    if (!name) {
      duoNameInput.focus();
      showResultBanner('error', '<i class="bi bi-exclamation-triangle-fill"></i><span>Digite o nome da dupla antes de dar Play.</span>');
      return;
    }

    hideResultBanner();
    lastFinishedSummary = null;
    timer.start(name);
    broadcastActiveRun('running', name, 0);
  }

  function handleTogglePause() {
    if (timer.status === 'running') {
      timer.pause();
      broadcastActiveRun('paused', timer.duoName, timer.getCurrentElapsedMs());
    } else if (timer.status === 'paused') {
      timer.resume();
      broadcastActiveRun('running', timer.duoName, timer.getCurrentElapsedMs());
    }
  }

  function handleCancelRun() {
    timer.reset();
    lastFinishedSummary = null;
    broadcastActiveRun('idle');
    duoNameInput.focus();
    updateExistingDuoHint();
    syncRankAndBadge(timer.getEffectiveRun());
  }

  async function handleFinishRun() {
    const finished = timer.finish();
    if (!finished) return;

    btnFinish.disabled = true;
    try {
      const res = await fetch('/api/rankings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: finished.name,
          timeMs: finished.timeMs,
          clientId,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        showResultBanner(
          'error',
          `<i class="bi bi-exclamation-octagon-fill"></i><span>${escapeHtml(data.error || 'Não foi possível salvar o tempo.')}</span>`
        );
        timer.reset();
        return;
      }

      rankRenderer.highlightSavedEntry(data.entry.id, () => {
        syncRankAndBadge(timer.getEffectiveRun());
      });

      if (data.status === 'created') {
        lastFinishedSummary = {
          rank: data.rank,
          badge: `SALVO EM ${data.rank}º LUGAR!`,
          sub: `Tempo oficial: ${formatTimeMs(data.entry.timeMs)}`,
        };
        showResultBanner(
          'success',
          `<i class="bi bi-check-circle-fill"></i><span><strong>${escapeHtml(data.entry.name)}</strong> entrou em <strong>${data.rank}º lugar</strong> com <strong>${formatTimeMs(data.entry.timeMs)}</strong>!</span>`
        );
      } else if (data.status === 'improved') {
        const gained = formatTimeMs(data.improvementMs);
        const rankDeltaText =
          data.previousRank && data.rank < data.previousRank
            ? `subiu de ${data.previousRank}º para <strong>${data.rank}º</strong>`
            : `manteve <strong>${data.rank}º lugar</strong>`;
        lastFinishedSummary = {
          rank: data.rank,
          badge: `NOVO RECORDE! ${data.rank}º`,
          sub: `-${gained} em relação ao anterior`,
        };
        showResultBanner(
          'record',
          `<i class="bi bi-trophy-fill"></i><span><strong>NOVO RECORDE!</strong> ${escapeHtml(data.entry.name)} ${rankDeltaText} (<strong>-${gained}</strong>)!</span>`
        );
      } else {
        lastFinishedSummary = {
          rank: data.rank,
          badge: `RECORDE MANTIDO (${data.rank}º)`,
          sub: `Melhor tempo continua ${formatTimeMs(data.entry.timeMs)}`,
        };
        showResultBanner(
          'info',
          `<i class="bi bi-shield-check"></i><span>Corrida concluída em <strong>${formatTimeMs(data.submittedTimeMs)}</strong>. O melhor tempo de <strong>${escapeHtml(data.entry.name)}</strong> continua sendo <strong>${formatTimeMs(data.entry.timeMs)}</strong> (${data.rank}º).</span>`
        );
      }

      setRankings(data.entries, data.serverTime);
      // Select input text so operator can immediately type the next duo or replay
      duoNameInput.focus();
      duoNameInput.select();
    } catch {
      showResultBanner(
        'error',
        '<i class="bi bi-wifi-off"></i><span>Erro ao conectar no servidor da rede. Verifique a conexão.</span>'
      );
      timer.reset();
    } finally {
      btnFinish.disabled = false;
    }
  }

  function setNetworkBadge(connected, label) {
    btnNetworkBadge.classList.toggle('is-offline', !connected);
    networkStatusText.textContent = label;
  }

  function handleIncomingActiveRun(activeRun) {
    if (activeRun && activeRun.clientId === clientId) {
      // Ignore echo of our own active run
      return;
    }
    timer.setRemoteRun(activeRun);
  }

  function connectSSE() {
    if (eventSource) {
      eventSource.close();
    }
    eventSource = new EventSource('/api/events');

    eventSource.addEventListener('open', () => {
      setNetworkBadge(true, 'Sincronizado na rede');
    });

    eventSource.addEventListener('init', (event) => {
      try {
        const data = JSON.parse(event.data);
        setRankings(data.entries || [], data.serverTime);
        handleIncomingActiveRun(data.activeRun || null);
      } catch {
        // Ignore malformed event
      }
    });

    eventSource.addEventListener('rankings_updated', (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.lastEvent?.entryId) {
          rankRenderer.highlightSavedEntry(data.lastEvent.entryId, () => {
            syncRankAndBadge(timer.getEffectiveRun());
          });
        }
        setRankings(data.entries || [], data.serverTime);
      } catch {
        // Ignore malformed event
      }
    });

    eventSource.addEventListener('active_run_updated', (event) => {
      try {
        const data = JSON.parse(event.data);
        handleIncomingActiveRun(data.activeRun || null);
      } catch {
        // Ignore malformed event
      }
    });

    eventSource.onerror = () => {
      setNetworkBadge(false, 'Reconectando...');
    };
  }

  async function loadInitialState() {
    try {
      const res = await fetch('/api/rankings');
      const data = await res.json();
      setRankings(data.entries || [], data.serverTime);
      handleIncomingActiveRun(data.activeRun || null);
    } catch {
      setNetworkBadge(false, 'Sem conexão');
    }
  }

  // Event Bindings
  duoForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!timer.isLocalActive()) {
      handleStartRun();
    }
  });

  duoNameInput.addEventListener('input', () => {
    if (timer.status === 'finished') {
      timer.reset();
      lastFinishedSummary = null;
    }
    updateExistingDuoHint();
  });

  btnPlay.addEventListener('click', handleStartRun);
  btnFinish.addEventListener('click', handleFinishRun);
  btnPauseResume.addEventListener('click', handleTogglePause);
  btnCancelRun.addEventListener('click', handleCancelRun);
  btnCloseResultBanner.addEventListener('click', hideResultBanner);

  btnOpenAdmin.addEventListener('click', () => adminPanel.open());
  btnNetworkBadge.addEventListener('click', () => adminPanel.open());

  // Clean keyboard shortcuts (never interfere while typing or inside modals/offcanvas)
  document.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA';
    const hasOverlayOpen = Boolean(
      document.querySelector('.modal.show, .offcanvas.show')
    );
    if (hasOverlayOpen) return;

    if (e.code === 'Space' && !isTyping && timer.isLocalActive()) {
      e.preventDefault();
      handleTogglePause();
    } else if (e.code === 'F9' && timer.isLocalActive()) {
      e.preventDefault();
      handleFinishRun();
    }
  });

  // Notify server if tab closes while running a timer
  window.addEventListener('beforeunload', () => {
    if (timer.isLocalActive() && navigator.sendBeacon) {
      const blob = new Blob(
        [JSON.stringify({ clientId, status: 'idle' })],
        { type: 'application/json' }
      );
      navigator.sendBeacon('/api/active-run', blob);
    }
  });

  // Boot
  syncControlsForState('idle');
  loadInitialState();
  connectSSE();
})();
