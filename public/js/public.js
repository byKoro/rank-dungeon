(() => {
  const RING_RADIUS = 188;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  const LAP_DURATION_MS = 60000;
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const dom = {
    body: document.body,
    hudStage: document.getElementById('hudStage'),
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

  let rankings = [];
  let runState = {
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

  function getAuthoritativeElapsedMs() {
    if (runState.status === 'running') {
      return Math.max(0, runState.elapsedMs + (performance.now() - syncedAtPerf));
    }
    return Math.max(0, runState.elapsedMs || 0);
  }

  function computeBoard(entries, elapsedMs) {
    const saved = Array.isArray(entries) ? entries : [];
    const active = runState.status === 'running' || runState.status === 'paused';

    if (!active || !runState.duoName) {
      return {
        items: saved.map((e, i) => ({ ...e, pos: i + 1, isLive: false, isPbRef: false })),
        liveItem: null,
        existingPb: null,
        existingPbRank: null,
        beatingOwnPb: false,
        nextThresholdMs: null,
        nextRankIfCrossed: null,
      };
    }

    const norm = normalizeName(runState.duoName);
    const existingIdx = saved.findIndex((e) => e.normalizedName === norm);
    const existingPb = existingIdx >= 0 ? saved[existingIdx] : null;
    const existingPbRank = existingIdx >= 0 ? existingIdx + 1 : null;
    const beatingOwnPb = !existingPb || elapsedMs < existingPb.timeMs;

    const baseItems = saved
      .filter((e) => !(beatingOwnPb && existingPb && e.id === existingPb.id))
      .map((e) => ({
        ...e,
        isLive: false,
        isPbRef: Boolean(!beatingOwnPb && existingPb && e.id === existingPb.id),
      }));

    const liveEntry = {
      id: '__LIVE__',
      name: runState.duoName,
      normalizedName: norm,
      timeMs: elapsedMs,
      isLive: true,
      isPbRef: false,
    };

    let insertIdx = baseItems.findIndex((item) => elapsedMs < item.timeMs);
    if (insertIdx === -1) insertIdx = baseItems.length;

    const combined = [
      ...baseItems.slice(0, insertIdx),
      liveEntry,
      ...baseItems.slice(insertIdx),
    ].map((item, idx) => ({ ...item, pos: idx + 1 }));

    const nextEntry = combined[insertIdx + 1] || null;
    const nextThresholdMs = nextEntry ? Math.max(0, nextEntry.timeMs - elapsedMs) : null;

    return {
      items: combined,
      liveItem: combined[insertIdx],
      existingPb,
      existingPbRank,
      beatingOwnPb,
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
        const liveAttr = item.isLive ? 'data-live-rank-time="true"' : '';
        return `
          <article class="podium-card pos-${pos} ${item.isLive ? 'is-live' : ''}" title="${escapeHtml(item.name)}">
            <span class="podium-pos">#${pos}</span>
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
        const classes = ['rank-row', item.isLive ? 'is-live' : '', item.isPbRef ? 'is-pb-ref' : '']
          .filter(Boolean)
          .join(' ');
        const liveAttr = item.isLive ? 'data-live-rank-time="true"' : '';
        html.push(`
          <div class="${classes}" title="${escapeHtml(item.name)}">
            <span class="row-pos">#${pos}</span>
            <span class="row-name">${escapeHtml(item.name)}</span>
            <span class="row-time" ${liveAttr}>${formatTimeParts(item.timeMs).full}</span>
          </div>
        `);
      }
    }
    dom.rankTable.innerHTML = html.join('');
  }

  function updateLeaderboard(elapsedMs) {
    dom.rankTotal.textContent = String(rankings.length);
    const board = computeBoard(rankings, elapsedMs);
    const top15 = board.items.slice(0, 15);

    const key = [
      runState.status,
      board.liveItem ? `${board.liveItem.pos}:${board.liveItem.name}` : 'idle',
      top15.map((x) => `${x.pos}:${x.id}:${x.isLive ? 'L' : x.timeMs}:${x.isPbRef ? 'P' : ''}`).join('|'),
    ].join('::');

    if (key !== lastStructureKey) {
      lastStructureKey = key;
      renderPodium(top15.slice(0, 3));
      renderList(top15.slice(3, 15));
    } else if (board.liveItem) {
      const liveEl = document.querySelector('[data-live-rank-time="true"]');
      if (liveEl) {
        liveEl.textContent = formatTimeParts(board.liveItem.timeMs).full;
      }
    }

    if (board.liveItem && board.liveItem.pos > 15) {
      dom.rankOverflow.classList.remove('is-hidden');
      dom.overflowPos.textContent = `#${board.liveItem.pos}`;
      dom.overflowName.textContent = board.liveItem.name;
      dom.overflowTime.textContent = formatTimeParts(board.liveItem.timeMs).full;
    } else {
      dom.rankOverflow.classList.add('is-hidden');
    }

    return board;
  }

  function updateDialAndTelemetry(elapsedMs, board) {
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

    if ((runState.status === 'running' || runState.status === 'paused') && board.liveItem) {
      dom.telemetryRank.textContent = `#${board.liveItem.pos}`;
      dom.telemetryRank.classList.toggle('is-podium', board.liveItem.pos <= 3);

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
    if (payload.run) {
      runState = payload.run;
      syncedAtPerf = performance.now();
      applyRunStateTransition(runState.status || 'idle');
      if (runState.sawSprite) {
        applySawSprite(runState.sawSprite);
      }
    }
    const elapsed = getAuthoritativeElapsedMs();
    const board = updateLeaderboard(elapsed);
    updateDialAndTelemetry(elapsed, board);
  }

  function tick(now) {
    const dt = Math.min(0.1, Math.max(0, (now - lastFramePerf) / 1000));
    lastFramePerf = now;

    // GPU-only saw rotation with tactile spin-up / spin-down
    if (!REDUCED_MOTION) {
      const targetSpeed = runState.status === 'running' ? 235 : 0;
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

    if (runState.status === 'running') {
      const elapsed = getAuthoritativeElapsedMs();
      const board = updateLeaderboard(elapsed);
      updateDialAndTelemetry(elapsed, board);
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
      const res = await fetch('/api/state', { cache: 'no-store' });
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

    es.addEventListener('init', (event) => {
      sseConnected = true;
      lastSseEventAt = Date.now();
      try {
        syncState(JSON.parse(event.data));
      } catch {
        // ignore
      }
    });

    es.addEventListener('run_updated', (event) => {
      sseConnected = true;
      lastSseEventAt = Date.now();
      try {
        syncState(JSON.parse(event.data));
      } catch {
        // ignore
      }
    });

    es.addEventListener('rankings_updated', (event) => {
      sseConnected = true;
      lastSseEventAt = Date.now();
      try {
        syncState(JSON.parse(event.data));
      } catch {
        // ignore
      }
    });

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
