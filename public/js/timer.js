(() => {
  const RING_RADIUS = 136;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS; // ~854.513
  const LAP_DURATION_MS = 60000; // 1 full circle sweep every 60 seconds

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

    // Supports MM:SS.cc, MM:SS, or SS.cc
    const mmssMatch = raw.match(/^(\d{1,3}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
    if (mmssMatch) {
      const mins = Number(mmssMatch[1]);
      const secs = Number(mmssMatch[2]);
      if (secs >= 60) return null;
      const fracRaw = mmssMatch[3] || '0';
      const ms = Number(fracRaw.padEnd(3, '0').slice(0, 3));
      return (mins * 60 + secs) * 1000 + ms;
    }

    const secMatch = raw.match(/^(\d{1,5})(?:[.,](\d{1,3}))?$/);
    if (secMatch) {
      const secs = Number(secMatch[1]);
      const fracRaw = secMatch[2] || '0';
      const ms = Number(fracRaw.padEnd(3, '0').slice(0, 3));
      return secs * 1000 + ms;
    }

    return null;
  }

  function normalizeName(name) {
    return String(name || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('pt-BR');
  }

  class TimerController {
    constructor({ onTick, onStateChange }) {
      this.onTick = onTick;
      this.onStateChange = onStateChange;

      this.status = 'idle'; // 'idle' | 'running' | 'paused' | 'finished'
      this.duoName = '';
      this.elapsedBeforeStart = 0;
      this.startedAtPerf = 0;
      this.lastElapsedMs = 0;
      this.rafId = null;

      // Remote mirror run (when another PC on LAN is running and this PC is idle)
      this.remoteRun = null; // { name, status, baseElapsedMs, syncedAtPerf }

      // Cached DOM references
      this.ringWrapEl = document.getElementById('timerRingWrap');
      this.progressArcEl = document.getElementById('timerProgressArc');
      this.statusLabelEl = document.getElementById('timerStatusLabel');
      this.digitsMainEl = document.getElementById('timerDigitsMain');
      this.digitsMsEl = document.getElementById('timerDigitsMs');
      this.duoDisplayEl = document.getElementById('timerDuoDisplay');
      this.liveRankPillEl = document.getElementById('liveRankPill');
      this.liveRankPillTextEl = document.getElementById('liveRankPillText');
      this.livePaceSubEl = document.getElementById('livePaceSub');

      if (this.progressArcEl) {
        this.progressArcEl.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
        this.progressArcEl.style.strokeDashoffset = `${RING_CIRCUMFERENCE}`;
      }
    }

    isLocalActive() {
      return this.status === 'running' || this.status === 'paused';
    }

    getCurrentElapsedMs() {
      if (this.status === 'running') {
        return Math.max(0, this.elapsedBeforeStart + (performance.now() - this.startedAtPerf));
      }
      if (this.status === 'paused' || this.status === 'finished') {
        return Math.max(0, this.lastElapsedMs);
      }
      if (this.remoteRun) {
        if (this.remoteRun.status === 'running') {
          return Math.max(0, this.remoteRun.baseElapsedMs + (performance.now() - this.remoteRun.syncedAtPerf));
        }
        return Math.max(0, this.remoteRun.baseElapsedMs);
      }
      return 0;
    }

    getEffectiveRun() {
      if (this.isLocalActive()) {
        return {
          mode: 'local',
          status: this.status,
          name: this.duoName,
          normalizedName: normalizeName(this.duoName),
          elapsedMs: this.getCurrentElapsedMs(),
        };
      }
      if (this.remoteRun && (this.remoteRun.status === 'running' || this.remoteRun.status === 'paused')) {
        return {
          mode: 'remote',
          status: this.remoteRun.status,
          name: this.remoteRun.name,
          normalizedName: normalizeName(this.remoteRun.name),
          elapsedMs: this.getCurrentElapsedMs(),
        };
      }
      return null;
    }

    start(duoName) {
      this.duoName = String(duoName || '').trim();
      this.status = 'running';
      this.elapsedBeforeStart = 0;
      this.lastElapsedMs = 0;
      this.startedAtPerf = performance.now();
      this.ensureLoop();
      this.renderDial(0);
      this.onStateChange?.(this.status, this.duoName, 0);
    }

    pause() {
      if (this.status !== 'running') return;
      this.lastElapsedMs = this.getCurrentElapsedMs();
      this.elapsedBeforeStart = this.lastElapsedMs;
      this.status = 'paused';
      this.stopLoopIfIdle();
      this.renderDial(this.lastElapsedMs);
      this.onStateChange?.(this.status, this.duoName, this.lastElapsedMs);
    }

    resume() {
      if (this.status !== 'paused') return;
      this.startedAtPerf = performance.now();
      this.status = 'running';
      this.ensureLoop();
      this.onStateChange?.(this.status, this.duoName, this.elapsedBeforeStart);
    }

    finish() {
      if (!this.isLocalActive()) return null;
      const finalMs = Math.round(this.getCurrentElapsedMs());
      const finalName = this.duoName;
      this.lastElapsedMs = finalMs;
      this.status = 'finished';
      this.stopLoopIfIdle();
      this.renderDial(finalMs);
      this.onStateChange?.(this.status, finalName, finalMs);
      return { name: finalName, timeMs: finalMs };
    }

    reset() {
      this.status = 'idle';
      this.duoName = '';
      this.elapsedBeforeStart = 0;
      this.lastElapsedMs = 0;
      this.startedAtPerf = 0;
      this.stopLoopIfIdle();
      if (this.remoteRun && this.remoteRun.status === 'running') {
        this.ensureLoop();
      }
      this.renderDial(this.getCurrentElapsedMs());
      this.onStateChange?.(this.status, '', 0);
    }

    setRemoteRun(activeRun) {
      if (!activeRun || (activeRun.status !== 'running' && activeRun.status !== 'paused')) {
        this.remoteRun = null;
        this.stopLoopIfIdle();
        if (!this.isLocalActive()) {
          this.renderDial(this.status === 'finished' ? this.lastElapsedMs : 0);
          this.onTick?.(this.getEffectiveRun());
        }
        return;
      }

      this.remoteRun = {
        name: activeRun.name,
        status: activeRun.status,
        baseElapsedMs: Math.max(0, Number(activeRun.elapsedMs) || 0),
        syncedAtPerf: performance.now(),
      };

      if (!this.isLocalActive()) {
        if (this.status === 'finished') {
          this.status = 'idle';
        }
        if (this.remoteRun.status === 'running') {
          this.ensureLoop();
        } else {
          this.stopLoopIfIdle();
        }
        this.renderDial(this.getCurrentElapsedMs());
        this.onTick?.(this.getEffectiveRun());
      }
    }

    ensureLoop() {
      if (this.rafId !== null) return;
      const step = () => {
        const effective = this.getEffectiveRun();
        const shouldKeepRunning =
          this.status === 'running' ||
          (!this.isLocalActive() && this.remoteRun && this.remoteRun.status === 'running');

        if (!shouldKeepRunning) {
          this.rafId = null;
          return;
        }

        const elapsed = this.getCurrentElapsedMs();
        this.renderDial(elapsed);
        this.onTick?.(effective);
        this.rafId = requestAnimationFrame(step);
      };
      this.rafId = requestAnimationFrame(step);
    }

    stopLoopIfIdle() {
      const shouldKeepRunning =
        this.status === 'running' ||
        (!this.isLocalActive() && this.remoteRun && this.remoteRun.status === 'running');
      if (!shouldKeepRunning && this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    renderDial(elapsedMs) {
      const effective = this.getEffectiveRun();
      const parts = formatTimeParts(elapsedMs);

      this.digitsMainEl.textContent = parts.main;
      this.digitsMsEl.textContent = parts.ms;

      // Update circular arc (1 full smooth sweep per 60s; keeps a visible spark once > 0)
      const lapProgress = elapsedMs > 0 ? (elapsedMs % LAP_DURATION_MS) / LAP_DURATION_MS : 0;
      const visualProgress = elapsedMs > 0 && lapProgress === 0 ? 1 : lapProgress;
      const offset = RING_CIRCUMFERENCE * (1 - visualProgress);
      this.progressArcEl.style.strokeDashoffset = `${offset.toFixed(2)}`;

      // Update status classes & labels
      this.ringWrapEl.classList.remove('is-running', 'is-paused', 'is-finished');

      if (effective) {
        if (effective.status === 'running') {
          this.ringWrapEl.classList.add('is-running');
          this.statusLabelEl.textContent =
            effective.mode === 'remote' ? 'AO VIVO NA REDE' : 'EM COMBATE';
        } else {
          this.ringWrapEl.classList.add('is-paused');
          this.statusLabelEl.textContent =
            effective.mode === 'remote' ? 'PAUSADO NA REDE' : 'PAUSADO';
        }
        this.duoDisplayEl.textContent = effective.name;
      } else if (this.status === 'finished') {
        this.ringWrapEl.classList.add('is-finished');
        this.statusLabelEl.textContent = 'CORRIDA CONCLUÍDA';
        this.duoDisplayEl.textContent = this.duoName || 'Dupla finalizada';
      } else {
        this.statusLabelEl.textContent = 'PRONTO';
        this.duoDisplayEl.textContent = this.duoName || 'Aguardando dupla...';
      }
    }

    updateLivePositionBadge({ rank, paceText, isActive, isPodium, isFinishedLabel }) {
      this.liveRankPillEl.classList.remove('is-podium', 'is-active');
      if (isActive && rank) {
        this.liveRankPillEl.classList.add(isPodium ? 'is-podium' : 'is-active');
        this.liveRankPillTextEl.textContent = `${rank}º LUGAR AO VIVO`;
      } else if (isFinishedLabel) {
        this.liveRankPillEl.classList.add(isPodium ? 'is-podium' : 'is-active');
        this.liveRankPillTextEl.textContent = isFinishedLabel;
      } else {
        this.liveRankPillTextEl.textContent = 'Sem corrida ativa';
      }
      this.livePaceSubEl.textContent = paceText || '';
    }
  }

  window.DungeonTime = {
    formatTimeParts,
    formatTimeMs,
    parseTimeToMs,
    normalizeName,
    TimerController,
  };
})();
