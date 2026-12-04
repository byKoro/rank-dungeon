(() => {
  const { formatTimeMs, normalizeName } = window.DungeonTime;

  const PODIUM_META = {
    1: { label: '1º LUGAR', icon: 'bi-trophy-fill', orderClass: 'order-1 order-md-2', rankClass: 'rank-1' },
    2: { label: '2º LUGAR', icon: 'bi-award-fill', orderClass: 'order-2 order-md-1', rankClass: 'rank-2' },
    3: { label: '3º LUGAR', icon: 'bi-award-fill', orderClass: 'order-3 order-md-3', rankClass: 'rank-3' },
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  class RankRenderer {
    constructor() {
      this.podiumGridEl = document.getElementById('podiumGrid');
      this.leftListEl = document.getElementById('rankListLeft');
      this.rightListEl = document.getElementById('rankListRight');
      this.totalCountEl = document.getElementById('totalRankCount');
      this.overflowBarEl = document.getElementById('overflowLiveBar');
      this.overflowPosEl = document.getElementById('overflowLivePos');
      this.overflowNameEl = document.getElementById('overflowLiveName');
      this.overflowTimeEl = document.getElementById('overflowLiveTime');

      this.lastStructureKey = '';
      this.justSavedId = null;
      this.justSavedTimeout = null;
    }

    highlightSavedEntry(entryId, onExpire) {
      this.justSavedId = entryId;
      this.lastStructureKey = '';
      if (this.justSavedTimeout) clearTimeout(this.justSavedTimeout);
      this.justSavedTimeout = setTimeout(() => {
        this.justSavedId = null;
        this.lastStructureKey = '';
        if (typeof onExpire === 'function') onExpire();
      }, 2800);
    }

    /**
     * Builds the dynamic leaderboard projection combining saved rankings with any active run.
     * - If the active duo is beating their previous PB (or is new), their live run replaces
     *   their old record in the projected standings so the user sees exact real-time position.
     * - Once the live timer exceeds their previous PB, their previous PB stays safely in its
     *   saved rank (tagged "Recorde") while the live run continues moving dynamically to show
     *   current run pace.
     */
    computeDynamicBoard(entries, effectiveRun) {
      const saved = Array.isArray(entries) ? entries : [];
      if (!effectiveRun) {
        return {
          items: saved.map((e, idx) => ({
            ...e,
            pos: idx + 1,
            isLive: false,
            isPbRef: false,
          })),
          liveItem: null,
          existingPb: null,
          existingPbRank: null,
          nextThresholdMs: null,
        };
      }

      const liveNorm = normalizeName(effectiveRun.name);
      const existingIdx = saved.findIndex((e) => e.normalizedName === liveNorm);
      const existingPb = existingIdx >= 0 ? saved[existingIdx] : null;
      const existingPbRank = existingIdx >= 0 ? existingIdx + 1 : null;
      const beatingOwnPb = !existingPb || effectiveRun.elapsedMs < existingPb.timeMs;

      const baseItems = saved
        .filter((e) => !(beatingOwnPb && existingPb && e.id === existingPb.id))
        .map((e) => ({
          ...e,
          isLive: false,
          isPbRef: Boolean(!beatingOwnPb && existingPb && e.id === existingPb.id),
        }));

      const liveEntry = {
        id: '__LIVE_RUN__',
        name: effectiveRun.name,
        normalizedName: liveNorm,
        timeMs: effectiveRun.elapsedMs,
        attempts: existingPb ? (existingPb.attempts || 1) + 1 : 1,
        isLive: true,
        isPbRef: false,
        mode: effectiveRun.mode,
        status: effectiveRun.status,
      };

      // Insert live entry at first position where saved time > live elapsed time
      let insertIdx = baseItems.findIndex((item) => effectiveRun.elapsedMs < item.timeMs);
      if (insertIdx === -1) insertIdx = baseItems.length;

      const combined = [
        ...baseItems.slice(0, insertIdx),
        liveEntry,
        ...baseItems.slice(insertIdx),
      ].map((item, idx) => ({
        ...item,
        pos: idx + 1,
      }));

      const liveItem = combined[insertIdx];
      // Next time benchmark the live runner is about to cross (the entry immediately after them)
      const nextEntry = combined[insertIdx + 1] || null;
      const nextThresholdMs = nextEntry ? Math.max(0, nextEntry.timeMs - effectiveRun.elapsedMs) : null;

      return {
        items: combined,
        liveItem,
        existingPb,
        existingPbRank,
        beatingOwnPb,
        nextThresholdMs,
        nextRankIfCrossed: nextEntry ? nextEntry.pos : null,
      };
    }

    render(entries, effectiveRun) {
      const totalSaved = entries.length;
      this.totalCountEl.textContent = `${totalSaved} ${totalSaved === 1 ? 'dupla' : 'duplas'}`;

      const board = this.computeDynamicBoard(entries, effectiveRun);
      const top15 = board.items.slice(0, 15);

      // Compute structural signature (independent of live millisecond changes!)
      const structureKey = [
        this.justSavedId || '',
        board.liveItem ? `${board.liveItem.pos}:${board.liveItem.name}:${board.liveItem.status}` : 'nolive',
        top15.map((x) => `${x.pos}:${x.id}:${x.isLive ? 'L' : x.timeMs}:${x.isPbRef ? 'P' : ''}`).join('|'),
      ].join('::');

      if (structureKey !== this.lastStructureKey) {
        this.lastStructureKey = structureKey;
        this.renderPodium(top15.slice(0, 3));
        this.renderListColumns(top15.slice(3, 15));
      } else if (board.liveItem) {
        // Fast path: only update live ticking digits in-place at 60fps
        const liveTimeText = formatTimeMs(board.liveItem.timeMs);
        const liveTimeEl = document.querySelector('[data-live-rank-time="true"]');
        if (liveTimeEl) {
          liveTimeEl.textContent = liveTimeText;
        }
      }

      // Overflow live bar when active runner is ranked #16 or lower
      if (board.liveItem && board.liveItem.pos > 15) {
        this.overflowBarEl.classList.remove('d-none');
        this.overflowPosEl.textContent = `#${board.liveItem.pos}`;
        this.overflowNameEl.textContent = board.liveItem.name;
        this.overflowTimeEl.textContent = formatTimeMs(board.liveItem.timeMs);
      } else {
        this.overflowBarEl.classList.add('d-none');
      }

      return board;
    }

    renderPodium(top3) {
      // Visual desktop order: 2nd (left), 1st (center), 3rd (right) — mobile order: 1st, 2nd, 3rd
      const slots = [1, 2, 3];
      const html = slots
        .map((rankNum) => {
          const item = top3[rankNum - 1] || null;
          const meta = PODIUM_META[rankNum];

          if (!item) {
            return `
              <div class="col-12 col-md-4 ${meta.orderClass}">
                <article class="dc-podium-card ${meta.rankClass} is-empty">
                  <div class="dc-podium-top">
                    <span class="dc-medal-badge">
                      <i class="bi ${meta.icon}"></i>
                      <span>${meta.label}</span>
                    </span>
                  </div>
                  <div class="dc-podium-name">Vaga aberta no pódio</div>
                  <div class="dc-podium-bottom">
                    <span class="dc-podium-time">--:--.--</span>
                    <span class="dc-podium-sub">Aguardando</span>
                  </div>
                </article>
              </div>
            `;
          }

          const isSavedHighlight = this.justSavedId && item.id === this.justSavedId;
          const classes = [
            'dc-podium-card',
            meta.rankClass,
            item.isLive ? 'is-live' : '',
            isSavedHighlight ? 'is-just-saved' : '',
          ]
            .filter(Boolean)
            .join(' ');

          const rightBadge = item.isLive
            ? `<span class="dc-live-tag">${item.status === 'paused' ? 'PAUSADO' : 'AO VIVO'}</span>`
            : item.isPbRef
              ? `<span class="dc-pb-mini-tag">Recorde</span>`
              : '';

          const subText = item.isLive
            ? 'Em jogo'
            : `${item.attempts || 1} ${(item.attempts || 1) === 1 ? 'tentativa' : 'tentativas'}`;

          return `
            <div class="col-12 col-md-4 ${meta.orderClass}">
              <article class="${classes}" title="${escapeHtml(item.name)}">
                <div class="dc-podium-top">
                  <span class="dc-medal-badge">
                    <i class="bi ${meta.icon}"></i>
                    <span>${meta.label}</span>
                  </span>
                  ${rightBadge}
                </div>
                <div class="dc-podium-name">${escapeHtml(item.name)}</div>
                <div class="dc-podium-bottom">
                  <span class="dc-podium-time" ${item.isLive ? 'data-live-rank-time="true"' : ''}>
                    ${formatTimeMs(item.timeMs)}
                  </span>
                  <span class="dc-podium-sub">${subText}</span>
                </div>
              </article>
            </div>
          `;
        })
        .join('');

      this.podiumGridEl.innerHTML = html;
    }

    renderListColumns(items4To15) {
      const renderSlot = (rankNum, item) => {
        if (!item) {
          return `
            <div class="dc-rank-row is-empty">
              <span class="dc-row-pos">${rankNum}º</span>
              <div class="dc-row-name-wrap">
                <span class="dc-row-name">&mdash;</span>
              </div>
              <span class="dc-row-time">--:--.--</span>
            </div>
          `;
        }

        const isSavedHighlight = this.justSavedId && item.id === this.justSavedId;
        const classes = [
          'dc-rank-row',
          item.isLive ? 'is-live' : '',
          item.isPbRef ? 'is-pb-ref' : '',
          isSavedHighlight ? 'is-just-saved' : '',
        ]
          .filter(Boolean)
          .join(' ');

        const tagHtml = item.isLive
          ? `<span class="dc-live-tag">${item.status === 'paused' ? 'PAUSADO' : 'AO VIVO'}</span>`
          : item.isPbRef
            ? `<span class="dc-pb-mini-tag">Recorde</span>`
            : '';

        return `
          <div class="${classes}" title="${escapeHtml(item.name)}">
            <span class="dc-row-pos">${rankNum}º</span>
            <div class="dc-row-name-wrap">
              <span class="dc-row-name">${escapeHtml(item.name)}</span>
              ${tagHtml}
            </div>
            <span class="dc-row-time" ${item.isLive ? 'data-live-rank-time="true"' : ''}>
              ${formatTimeMs(item.timeMs)}
            </span>
          </div>
        `;
      };

      const leftHtml = [];
      for (let i = 0; i < 6; i += 1) {
        leftHtml.push(renderSlot(4 + i, items4To15[i] || null));
      }

      const rightHtml = [];
      for (let i = 6; i < 12; i += 1) {
        rightHtml.push(renderSlot(4 + i, items4To15[i] || null));
      }

      this.leftListEl.innerHTML = leftHtml.join('');
      this.rightListEl.innerHTML = rightHtml.join('');
    }
  }

  window.DungeonRank = {
    RankRenderer,
    escapeHtml,
  };
})();
