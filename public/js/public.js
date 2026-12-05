(() => {
  const RING_RADIUS = 188;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const LAP_DURATION_MS = 60000;
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const STORAGE_CODE_KEY = 'dc_paired_code';
  const STORAGE_ID_KEY = 'dc_paired_timer_id';

  const dom = {
    body: document.body,
    hudStage: document.getElementById('hudStage'),
    stationChip: document.getElementById('stationChip'),
    dialArc: document.getElementById('dialProgressArc'),
    sawRotorWrap: document.getElementById('sawRotorWrap'),
    sawImg: document.getElementById('sawBladeImg'),
    timeplate: document.getElementById('timeplate'),
    statusEl: document.getElementById('timerStatus'),
    digitsMain: document.getElementById('digitsMain'),
    digitsMs: document.getElementById('digitsMs'),
    duoEl: document.getElementById('timerDuo'),
    telemetryEl: document.getElementById('runTelemetry'),
    telemetryRank: document.getElementById('telemetryRank'),
    telemetryDelta: document.getElementById('telemetryDelta'),
    podiumRow: document.getElementById('podiumRow'),
    rankTable: document.getElementById('rankTable'),
    rankTotal: document.getElementById('rankTotal'),
    rankOverflow: document.getElementById('rankOverflow'),
    overflowPos: document.getElementById('overflowPos'),
    overflowName: document.getElementById('overflowName'),
    overflowTime: document.getElementById('overflowTime'),
  };

  if (dom.dialArc) {
    dom.dialArc.style.strokeDasharray = `${RING_CIRCUMFERENCE.toFixed(3)}`;
    dom.dialArc.style.strokeDashoffset = `${RING_CIRCUMFERENCE.toFixed(3)}`;
  }

  function normalizePairingCode(raw) {
    return String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 12);
  }

  // Resolve pairing code from ?code= or localStorage
  const urlCode = normalizePairingCode(new URLSearchParams(window.location.search).get('code'));
  if (urlCode) {
    localStorage.setItem(STORAGE_CODE_KEY, urlCode);
  }
  let pairedCode = urlCode || normalizePairingCode(localStorage.getItem(STORAGE_CODE_KEY));
  let pairedTimerId = localStorage.getItem(STORAGE_ID_KEY) || '';
  let pairingExpired = false;

  let rankings = [];
  let allTimers = [];
  let runState = {
    id: '',
    code: '',
    label: 'Estação 1',
    status: 'idle',
    duoName: '',
    normalizedName: '',
    elapsedMs: 0,
    sawSprite: '/assets/saws/saw-01-classic-blood.png',
    lastResult: null,
  };
  let syncedAtPerf = performance.now();
  let lastStructureKey = '';
  let lastStatus = 'idle';
  let currentSawUrl = '';

  // Smooth rotational inertia for the central pixel saw
  let sawAngleDeg = 0;
  let sawVelocityDegPerSec = 0;
  let lastFramePerf = performance.now();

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

  function formatTimeParts(ms) {
    const safeMs = Math.max(0, Math.floor(Number(ms) || 0));
    const totalSeconds = Math.floor(safeMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const centiseconds = Math.floor((safeMs % 1000) / 10);

    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    const cc = String(centiseconds).padStart(2, '0');
    return { main: `${mm}:${ss}`, ms: `.${cc}`, full: `${mm}:${ss}.${cc}` };
  }

  function formatDelta(ms) {
    const secs = Math.max(0, ms) / 1000;
    if (secs < 60) return `${secs.toFixed(1)}s`;
    const mins = Math.floor(secs / 60);
    const rem = Math.floor(secs % 60);
    return `${mins}m${String(rem).padStart(2, '0')}s`;
  }

  function getTimerElapsedMs(timer) {
    if (!timer) return 0;
    if (timer.status === 'running') {
      return Math.max(0, (timer.elapsedMs || 0) + (performance.now() - syncedAtPerf));
    }
    return Math.max(0, timer.elapsedMs || 0);
  }

  function resolveDisplayTimer(timers) {
    if (!Array.isArray(timers) || timers.length === 0) {
      pairingExpired = false;
      return null;
    }

    if (pairedCode) {
      const byCode = timers.find((t) => t.code === pairedCode);
      if (byCode) {
        pairingExpired = false;
        pairedTimerId = byCode.id;
        localStorage.setItem(STORAGE_ID_KEY, byCode.id);
        return byCode;
      }
      if (pairedTimerId) {
        const byId = timers.find((t) => t.id === pairedTimerId);
        if (byId) {
          pairingExpired = false;
          pairedCode = byId.code;
          localStorage.setItem(STORAGE_CODE_KEY, byId.code);
          return byId;
        }
      }
      pairingExpired = true;
      return null;
    }

    pairingExpired = false;
    return timers.find((t) => t.isDefault) || timers[0];
  }

  function updateStationChip(activeTimer) {
    if (!dom.stationChip) return;
    const shouldShow = allTimers.length > 1 || Boolean(pairedCode) || pairingExpired;
    if (!shouldShow) {
      dom.stationChip.classList.add('is-hidden');
      return;
    }
    dom.stationChip.classList.remove('is-hidden');
    if (pairingExpired) {
      dom.stationChip.textContent = 'ESTAÇÃO REMOVIDA • PAREAR';
    } else if (activeTimer) {
      dom.stationChip.textContent = `${activeTimer.label.toUpperCase()} • ${activeTimer.code}`;
    }
  }

  function computeBoard(entries) {
    const saved = Array.isArray(entries) ? entries : [];
    const timersSource = allTimers.length > 0 ? allTimers : runState.id ? [runState] : [];
    const activeTimers = timersSource.filter(
      (t) => (t.status === 'running' || t.status === 'paused') && t.duoName
    );

    if (activeTimers.length === 0) {
      return {
        items: saved.map((e, i) => ({ ...e, pos: i + 1, isLive: false, isOwnLive: false, isRemoteLive: false, isPbRef: false })),
        ownLiveItem: null,
        existingPb: null,
        existingPbRank: null,
        beatingOwnPb: false,
        nextThresholdMs: null,
        nextRankIfCrossed: null,
      };
    }

    const activeMeta = activeTimers.map((t) => {
      const elapsedMs = getTimerElapsedMs(t);
      const norm = normalizeName(t.duoName);
      const existingIdx = saved.findIndex((e) => e.normalizedName === norm);
      const existingPb = existingIdx >= 0 ? saved[existingIdx] : null;
      const existingPbRank = existingIdx >= 0 ? existingIdx + 1 : null;
      const beatingOwnPb = !existingPb || elapsedMs < existingPb.timeMs;
      const isOwn = Boolean(runState && t.id === runState.id);
      return {
        timer: t,
        elapsedMs,
        norm,
        existingPb,
        existingPbRank,
        beatingOwnPb,
        isOwn,
      };
    });

    const hiddenPbIds = new Set(
      activeMeta.filter((m) => m.beatingOwnPb && m.existingPb).map((m) => m.existingPb.id)
    );
    const refPbIds = new Set(
      activeMeta.filter((m) => !m.beatingOwnPb && m.existingPb).map((m) => m.existingPb.id)
    );

    const baseItems = saved
      .filter((e) => !hiddenPbIds.has(e.id))
      .map((e) => ({
        ...e,
        isLive: false,
        isOwnLive: false,
        isRemoteLive: false,
        isPbRef: refPbIds.has(e.id),
      }));

    const liveItems = activeMeta.map((m) => ({
      id: `__LIVE_${m.timer.id}`,
      timerId: m.timer.id,
      stationLabel: m.timer.label,
      name: m.timer.duoName,
      normalizedName: m.norm,
      timeMs: m.elapsedMs,
      isLive: true,
      isOwnLive: m.isOwn,
      isRemoteLive: !m.isOwn,
      isPbRef: false,
    }));

    const combined = [...baseItems, ...liveItems]
      .sort((a, b) => a.timeMs - b.timeMs)
      .map((item, idx) => ({ ...item, pos: idx + 1 }));

    const ownMeta = activeMeta.find((m) => m.isOwn) || null;
    const ownIdx = ownMeta ? combined.findIndex((x) => x.timerId === ownMeta.timer.id) : -1;
    const ownLiveItem = ownIdx >= 0 ? combined[ownIdx] : null;
    const nextEntry = ownIdx >= 0 ? combined[ownIdx + 1] || null : null;
    const nextThresholdMs =
      ownMeta && nextEntry ? Math.max(0, nextEntry.timeMs - ownMeta.elapsedMs) : null;

    return {
      items: combined,
      ownLiveItem,
      existingPb: ownMeta ? ownMeta.existingPb : null,
      existingPbRank: ownMeta ? ownMeta.existingPbRank : null,
      beatingOwnPb: ownMeta ? ownMeta.beatingOwnPb : false,
      nextThresholdMs,
      nextRankIfCrossed: nextEntry ? nextEntry.pos : null,
    };
  }

  function renderPodium(top3) {
    const slots = [0, 1, 2];
    dom.podiumRow.innerHTML = slots
      .map((idx) => {
        const pos = idx + 1;
        const item = top3[idx] || null;
        if (!item) {
          return `
            <article class="podium-card pos-${pos} is-empty">
              <span class="podium-pos">#${pos}</span>
              <div class="podium-name">&mdash;</div>
              <div class="podium-time">--:--.--</div>
            </article>
          `;
        }
        const liveAttr = item.isLive ? `data-live-rank-time="${escapeHtml(item.timerId)}"` : '';
        const classes = [
          'podium-card',
          `pos-${pos}`,
          item.isLive ? 'is-live' : '',
          item.isRemoteLive ? 'is-remote-live' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const stationSuffix =
          item.isRemoteLive && allTimers.length > 1
            ? `<span class="live-station-tag">${escapeHtml(item.stationLabel)}</span>`
            : '';

        return `
          <article class="${classes}" title="${escapeHtml(item.name)}">
            <span class="podium-pos">#${pos}${stationSuffix}</span>
            <div class="podium-name">${escapeHtml(item.name)}</div>
            <div class="podium-time" ${liveAttr}>${formatTimeParts(item.timeMs).full}</div>
          </article>
        `;
      })
      .join('');
  }

  function renderList(items4To15) {
    const html = [];
    for (let i = 0; i < 12; i += 1) {
      const pos = 4 + i;
      const item = items4To15[i] || null;
      if (!item) {
        html.push(`
          <div class="rank-row is-empty">
            <span class="row-pos">#${pos}</span>
            <span class="row-name">&mdash;</span>
            <span class="row-time">--:--.--</span>
          </div>
        `);
      } else {
        const classes = [
          'rank-row',
          item.isLive ? 'is-live' : '',
          item.isRemoteLive ? 'is-remote-live' : '',
          item.isPbRef ? 'is-pb-ref' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const liveAttr = item.isLive ? `data-live-rank-time="${escapeHtml(item.timerId)}"` : '';
        const stationSuffix =
          item.isRemoteLive && allTimers.length > 1
            ? `<span class="live-station-tag">${escapeHtml(item.stationLabel)}</span>`
            : '';

        html.push(`
          <div class="${classes}" title="${escapeHtml(item.name)}">
            <span class="row-pos">#${pos}</span>
            <span class="row-name">${escapeHtml(item.name)}${stationSuffix}</span>
            <span class="row-time" ${liveAttr}>${formatTimeParts(item.timeMs).full}</span>
          </div>
        `);
      }
    }
    dom.rankTable.innerHTML = html.join('');
  }

  function updateLeaderboard() {
    dom.rankTotal.textContent = String(rankings.length);
    const board = computeBoard(rankings);
    const top15 = board.items.slice(0, 15);

    const liveSig = board.items
      .filter((x) => x.isLive)
      .map((x) => `${x.pos}:${x.timerId}:${x.name}`)
      .join(',');

    const key = [
      runState.id,
      runState.status,
      allTimers.length,
      liveSig || 'idle',
      top15.map((x) => `${x.pos}:${x.id}:${x.isLive ? 'L' : x.timeMs}:${x.isPbRef ? 'P' : ''}`).join('|'),
    ].join('::');

    if (key !== lastStructureKey) {
      lastStructureKey = key;
      renderPodium(top15.slice(0, 3));
      renderList(top15.slice(3, 15));
    } else {
      for (const item of top15) {
        if (item.isLive) {
          const liveEl = document.querySelector(`[data-live-rank-time="${item.timerId}"]`);
          if (liveEl) {
            liveEl.textContent = formatTimeParts(item.timeMs).full;
          }
        }
      }
    }

    if (board.ownLiveItem && board.ownLiveItem.pos > 15) {
      dom.rankOverflow.classList.remove('is-hidden');
      dom.overflowPos.textContent = `#${board.ownLiveItem.pos}`;
      dom.overflowName.textContent = board.ownLiveItem.name;
      dom.overflowTime.textContent = formatTimeParts(board.ownLiveItem.timeMs).full;
    } else {
      dom.rankOverflow.classList.add('is-hidden');
    }

    return board;
  }

  function updateDialAndTelemetry(elapsedMs, board) {
    if (pairingExpired) {
      dom.statusEl.textContent = 'CÓDIGO INVÁLIDO';
      dom.digitsMain.textContent = '--:--';
      dom.digitsMs.textContent = '.--';
      dom.duoEl.textContent = 'REPAREIE EM /pair';
      dom.dialArc.style.strokeDashoffset = `${RING_CIRCUMFERENCE.toFixed(2)}`;
      dom.telemetryRank.textContent = '';
      dom.telemetryRank.classList.remove('is-podium');
      dom.telemetryDelta.textContent = '';
      return;
    }

    const parts = formatTimeParts(elapsedMs);
    dom.digitsMain.textContent = parts.main;
    dom.digitsMs.textContent = parts.ms;

    // Circular radial arc (1 full sweep every 60 seconds)
    const lapProgress = elapsedMs > 0 ? (elapsedMs % LAP_DURATION_MS) / LAP_DURATION_MS : 0;
    const visualProgress = elapsedMs > 0 && lapProgress === 0 ? 1 : lapProgress;
    const offset = RING_CIRCUMFERENCE * (1 - visualProgress);
    dom.dialArc.style.strokeDashoffset = `${offset.toFixed(2)}`;

    if (runState.status === 'running') {
      dom.statusEl.textContent = 'EM RUN';
      dom.duoEl.textContent = runState.duoName || '—';
    } else if (runState.status === 'paused') {
      dom.statusEl.textContent = 'PAUSADA';
      dom.duoEl.textContent = runState.duoName || '—';
    } else if (runState.status === 'finished') {
      dom.statusEl.textContent = 'FINALIZADA';
      dom.duoEl.textContent = runState.duoName || '—';
    } else {
      dom.statusEl.textContent = 'AGUARDANDO';
      dom.duoEl.textContent = rankings.length > 0 ? `LÍDER: ${rankings[0].name}` : 'PRONTO';
    }

    if ((runState.status === 'running' || runState.status === 'paused') && board.ownLiveItem) {
      dom.telemetryRank.textContent = `#${board.ownLiveItem.pos}`;
      dom.telemetryRank.classList.toggle('is-podium', board.ownLiveItem.pos <= 3);

      if (board.existingPb && !board.beatingOwnPb) {
        dom.telemetryDelta.textContent = `Recorde: #${board.existingPbRank} (${formatTimeParts(board.existingPb.timeMs).full})`;
      } else if (board.nextThresholdMs !== null && board.nextRankIfCrossed) {
        dom.telemetryDelta.textContent = `${formatDelta(board.nextThresholdMs)} p/ #${board.nextRankIfCrossed}`;
      } else {
        dom.telemetryDelta.textContent = '';
      }
    } else if (runState.status === 'finished' && runState.lastResult) {
      const res = runState.lastResult;
      if (res.status === 'improved') {
        dom.telemetryRank.textContent = `#${res.rank} NOVO RECORDE`;
        dom.telemetryRank.classList.add('is-podium');
        dom.telemetryDelta.textContent = res.improvementMs ? `-${formatTimeParts(res.improvementMs).full}` : '';
      } else if (res.status === 'created') {
        dom.telemetryRank.textContent = `#${res.rank} NO RANK`;
        dom.telemetryRank.classList.toggle('is-podium', res.rank <= 3);
        dom.telemetryDelta.textContent = '';
      } else {
        dom.telemetryRank.textContent = `#${res.rank} RECORDE MANTIDO`;
        dom.telemetryRank.classList.toggle('is-podium', res.rank <= 3);
        dom.telemetryDelta.textContent = res.entry ? formatTimeParts(res.entry.timeMs).full : '';
      }
    } else {
      dom.telemetryRank.textContent = '';
      dom.telemetryRank.classList.remove('is-podium');
      dom.telemetryDelta.textContent = '';
    }
  }

  function applySawSprite(nextUrl) {
    if (!nextUrl || nextUrl === currentSawUrl) return;
    currentSawUrl = nextUrl;
    dom.sawImg.src = nextUrl;

    if (!REDUCED_MOTION && window.gsap) {
      dom.sawRotorWrap.style.willChange = 'transform';
      window.gsap.fromTo(
        dom.sawRotorWrap,
        { scale: 0.72, opacity: 0.25 },
        {
          scale: 1,
          opacity: 1,
          duration: 0.45,
          ease: 'back.out(1.6)',
          onComplete: () => {
            dom.sawRotorWrap.style.willChange = 'auto';
          },
        }
      );
    }
  }

  function applyRunStateTransition(nextStatus) {
    dom.body.setAttribute('data-run-state', nextStatus);
    if (nextStatus === lastStatus) return;
    const prev = lastStatus;
    lastStatus = nextStatus;

    if (!REDUCED_MOTION && window.gsap) {
      if ((nextStatus === 'running' && prev === 'idle') || nextStatus === 'finished') {
        dom.timeplate.style.willChange = 'transform';
        window.gsap.fromTo(
          dom.timeplate,
          { scale: 0.94 },
          {
            scale: 1,
            duration: 0.42,
            ease: 'power3.out',
            onComplete: () => {
              dom.timeplate.style.willChange = 'auto';
            },
          }
        );
      }
    }
  }

  function syncState(payload) {
    if (Array.isArray(payload.entries)) {
      rankings = payload.entries;
      lastStructureKey = '';
    }

    if (Array.isArray(payload.timers)) {
      allTimers = payload.timers;
      syncedAtPerf = performance.now();
      const active = resolveDisplayTimer(allTimers);
      if (active) {
        runState = active;
      } else {
        runState = {
          id: '',
          code: pairedCode,
          label: '',
          status: 'idle',
          duoName: '',
          elapsedMs: 0,
          sawSprite: runState.sawSprite,
          lastResult: null,
        };
      }
      updateStationChip(active);
    } else if (payload.run) {
      if (!pairedCode || payload.run.code === pairedCode || payload.run.id === pairedTimerId) {
        runState = payload.run;
        syncedAtPerf = performance.now();
        updateStationChip(runState);
      }
    }

    applyRunStateTransition(pairingExpired ? 'idle' : runState.status || 'idle');
    if (runState.sawSprite) {
      applySawSprite(runState.sawSprite);
    }

    const elapsed = getTimerElapsedMs(runState);
    const board = updateLeaderboard();
    updateDialAndTelemetry(elapsed, board);
  }

  function tick(now) {
    const dt = Math.min(0.1, Math.max(0, (now - lastFramePerf) / 1000));
    lastFramePerf = now;

    if (!REDUCED_MOTION) {
      const targetSpeed = !pairingExpired && runState.status === 'running' ? 235 : 0;
      const accel = targetSpeed > sawVelocityDegPerSec ? 520 : 420;
      if (sawVelocityDegPerSec < targetSpeed) {
        sawVelocityDegPerSec = Math.min(targetSpeed, sawVelocityDegPerSec + accel * dt);
      } else if (sawVelocityDegPerSec > targetSpeed) {
        sawVelocityDegPerSec = Math.max(targetSpeed, sawVelocityDegPerSec - accel * dt);
      }
      if (sawVelocityDegPerSec > 0.1) {
        sawAngleDeg = (sawAngleDeg + sawVelocityDegPerSec * dt) % 360;
        dom.sawImg.style.transform = `rotate(${sawAngleDeg.toFixed(2)}deg)`;
      }
    }

    const hasAnyRunning =
      runState.status === 'running' || allTimers.some((t) => t.status === 'running');

    if (hasAnyRunning) {
      const elapsed = getTimerElapsedMs(runState);
      const board = updateLeaderboard();
      if (runState.status === 'running') {
        updateDialAndTelemetry(elapsed, board);
      }
    }

    requestAnimationFrame(tick);
  }

  function runEntranceChoreography() {
    if (REDUCED_MOTION || !window.gsap) return;
    const targets = ['.hud-topbar', '.timer-sanctum', '.rank-monolith', '.qr-corner'];
    targets.forEach((sel) => {
      const el = document.querySelector(sel);
      if (el) el.style.willChange = 'transform, opacity';
    });

    window.gsap.from(targets, {
      y: 22,
      opacity: 0,
      duration: 0.6,
      stagger: 0.08,
      ease: 'power3.out',
      clearProps: 'transform,opacity',
      onComplete: () => {
        targets.forEach((sel) => {
          const el = document.querySelector(sel);
          if (el) el.style.willChange = 'auto';
        });
      },
    });
  }

  let sseConnected = false;
  let lastSseEventAt = 0;
  let sseInstance = null;
  let sseReconnectTimer = null;

  async function fetchState() {
    try {
      const query = pairedCode ? `?code=${encodeURIComponent(pairedCode)}` : '';
      const res = await fetch(`/api/state${query}`, { cache: 'no-store' });
      if (res.ok) {
        syncState(await res.json());
      }
    } catch {
      // ignore transient network error
    }
  }

  function connectSSE() {
    if (sseReconnectTimer) {
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = null;
    }
    if (sseInstance) {
      sseInstance.close();
      sseInstance = null;
    }

    const es = new EventSource('/api/events');
    sseInstance = es;

    es.addEventListener('open', () => {
      sseConnected = true;
      lastSseEventAt = Date.now();
    });

    es.addEventListener('ping', () => {
      sseConnected = true;
      lastSseEventAt = Date.now();
    });

    const handleSsePayload = (event) => {
      sseConnected = true;
      lastSseEventAt = Date.now();
      try {
        syncState(JSON.parse(event.data));
      } catch {
        // ignore
      }
    };

    es.addEventListener('init', handleSsePayload);
    es.addEventListener('timers_updated', handleSsePayload);
    es.addEventListener('run_updated', handleSsePayload);
    es.addEventListener('rankings_updated', handleSsePayload);

    es.onerror = () => {
      sseConnected = false;
      if (es.readyState === EventSource.CLOSED) {
        sseReconnectTimer = setTimeout(connectSSE, 1500);
      }
    };
  }

  if (typeof BroadcastChannel !== 'undefined') {
    const syncChannel = new BroadcastChannel('dc_live_sync');
    syncChannel.onmessage = (event) => {
      if (event?.data && typeof event.data === 'object') {
        syncState(event.data);
      }
    };
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      fetchState();
      if (!sseInstance || sseInstance.readyState === EventSource.CLOSED) {
        connectSSE();
      }
    }
  });

  window.addEventListener('focus', () => {
    fetchState();
  });

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyP') {
      e.preventDefault();
      window.location.href = '/pair';
    }
  });

  async function init() {
    runEntranceChoreography();
    await fetchState();
    connectSSE();
    setInterval(() => {
      const age = Date.now() - lastSseEventAt;
      if (!sseConnected || age > 13000) {
        fetchState();
      }
      if (lastSseEventAt > 0 && age > 20000) {
        connectSSE();
      }
    }, 2000);
    requestAnimationFrame(tick);
  }

  init();
})();
