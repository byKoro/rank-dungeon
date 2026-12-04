(() => {
  const { formatTimeMs, parseTimeToMs } = window.DungeonTime;
  const { escapeHtml } = window.DungeonRank;

  class AdminPanel {
    constructor({ getEntries, onEntriesUpdated }) {
      this.getEntries = getEntries;
      this.onEntriesUpdated = onEntriesUpdated;

      this.pinRequired = false;
      this.adminPin = sessionStorage.getItem('dc_admin_pin') || '';
      this.unlocked = false;
      this.pendingConfirmAction = null;

      // Elements
      this.offcanvasEl = document.getElementById('adminOffcanvas');
      this.offcanvas = new bootstrap.Offcanvas(this.offcanvasEl);

      this.pinGateEl = document.getElementById('adminPinGate');
      this.pinFormEl = document.getElementById('adminPinForm');
      this.pinInputEl = document.getElementById('adminPinInput');
      this.pinErrorEl = document.getElementById('adminPinError');
      this.mainContentEl = document.getElementById('adminMainContent');

      this.lanUrlsEl = document.getElementById('adminLanUrls');
      this.clientsBadgeEl = document.getElementById('adminClientsBadge');
      this.totalBadgeEl = document.getElementById('adminTotalBadge');
      this.searchInputEl = document.getElementById('adminSearchInput');
      this.tableBodyEl = document.getElementById('adminRankTableBody');
      this.feedbackEl = document.getElementById('adminFeedback');

      this.manualAddFormEl = document.getElementById('adminManualAddForm');
      this.manualNameEl = document.getElementById('manualDuoName');
      this.manualTimeEl = document.getElementById('manualDuoTime');

      this.btnExportCsv = document.getElementById('btnExportCsv');
      this.btnClearAll = document.getElementById('btnClearAllRank');

      // Edit Modal
      this.editModalEl = document.getElementById('editEntryModal');
      this.editModal = new bootstrap.Modal(this.editModalEl);
      this.editFormEl = document.getElementById('editEntryForm');
      this.editIdEl = document.getElementById('editEntryId');
      this.editNameEl = document.getElementById('editEntryName');
      this.editTimeEl = document.getElementById('editEntryTime');
      this.editErrorEl = document.getElementById('editEntryError');

      // Confirm Modal
      this.confirmModalEl = document.getElementById('confirmActionModal');
      this.confirmModal = new bootstrap.Modal(this.confirmModalEl);
      this.confirmTitleEl = document.getElementById('confirmActionTitle');
      this.confirmMsgEl = document.getElementById('confirmActionMessage');
      this.btnConfirmAction = document.getElementById('btnConfirmAction');

      this.bindEvents();
      this.initConfig();
    }

    async initConfig() {
      try {
        const res = await fetch('/api/admin/config');
        const data = await res.json();
        this.pinRequired = Boolean(data.pinRequired);
        if (!this.pinRequired) {
          this.unlocked = true;
        } else if (this.adminPin) {
          const check = await this.verifyPin(this.adminPin);
          this.unlocked = check;
          if (!check) {
            this.adminPin = '';
            sessionStorage.removeItem('dc_admin_pin');
          }
        }
      } catch {
        this.unlocked = true;
      }
      this.syncGateVisibility();
    }

    async verifyPin(pin) {
      try {
        const res = await fetch('/api/admin/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin }),
        });
        return res.ok;
      } catch {
        return false;
      }
    }

    syncGateVisibility() {
      if (this.pinRequired && !this.unlocked) {
        this.pinGateEl.classList.remove('d-none');
        this.mainContentEl.classList.add('d-none');
      } else {
        this.pinGateEl.classList.add('d-none');
        this.mainContentEl.classList.remove('d-none');
      }
    }

    getAuthHeaders() {
      const headers = { 'Content-Type': 'application/json' };
      if (this.adminPin) {
        headers['X-Admin-Pin'] = this.adminPin;
      }
      return headers;
    }

    open() {
      this.syncGateVisibility();
      this.refreshNetworkInfo();
      this.renderTable();
      this.offcanvas.show();
    }

    bindEvents() {
      this.offcanvasEl.addEventListener('shown.bs.offcanvas', () => {
        this.refreshNetworkInfo();
        this.renderTable();
      });

      this.pinFormEl.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pin = this.pinInputEl.value.trim();
        const ok = await this.verifyPin(pin);
        if (ok) {
          this.adminPin = pin;
          this.unlocked = true;
          sessionStorage.setItem('dc_admin_pin', pin);
          this.pinErrorEl.classList.add('d-none');
          this.pinInputEl.value = '';
          this.syncGateVisibility();
          this.renderTable();
        } else {
          this.pinErrorEl.textContent = 'PIN incorreto. Tente novamente.';
          this.pinErrorEl.classList.remove('d-none');
        }
      });

      this.searchInputEl.addEventListener('input', () => this.renderTable());

      this.tableBodyEl.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-action="delete"]');
        if (delBtn) {
          const id = delBtn.dataset.id;
          const entry = this.getEntries().find((item) => item.id === id);
          if (entry) this.confirmDeleteEntry(entry);
          return;
        }

        const editBtn = e.target.closest('[data-action="edit"]');
        if (editBtn) {
          const id = editBtn.dataset.id;
          const entry = this.getEntries().find((item) => item.id === id);
          if (entry) this.openEditModal(entry);
        }
      });

      this.manualAddFormEl.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = this.manualNameEl.value.trim();
        const timeMs = parseTimeToMs(this.manualTimeEl.value);

        if (!name) {
          this.showFeedback('Informe o nome da dupla.', 'danger');
          return;
        }
        if (!timeMs || timeMs < 100) {
          this.showFeedback('Tempo inválido. Use o formato MM:SS.cc (ex: 02:15.40).', 'danger');
          return;
        }

        try {
          const res = await fetch('/api/rankings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, timeMs }),
          });
          const data = await res.json();
          if (!res.ok) {
            this.showFeedback(data.error || 'Erro ao adicionar registro.', 'danger');
            return;
          }
          this.manualNameEl.value = '';
          this.manualTimeEl.value = '';
          this.onEntriesUpdated(data.entries);
          if (data.status === 'kept_best') {
            this.showFeedback(
              `${data.entry.name} já possui um tempo melhor (${formatTimeMs(data.entry.timeMs)}). Recorde mantido.`,
              'warning'
            );
          } else {
            this.showFeedback(
              `${data.entry.name} salvo em #${data.rank} (${formatTimeMs(data.entry.timeMs)}).`,
              'success'
            );
          }
        } catch {
          this.showFeedback('Falha de comunicação com o servidor.', 'danger');
        }
      });

      this.editFormEl.addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = this.editIdEl.value;
        const name = this.editNameEl.value.trim();
        const timeMs = parseTimeToMs(this.editTimeEl.value);

        if (!name) {
          this.showEditError('Informe o nome da dupla.');
          return;
        }
        if (!timeMs || timeMs < 100) {
          this.showEditError('Tempo inválido. Use o formato MM:SS.cc (ex: 01:48.25).');
          return;
        }

        try {
          const res = await fetch(`/api/rankings/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({ name, timeMs }),
          });
          const data = await res.json();
          if (!res.ok) {
            if (res.status === 401) {
              this.unlocked = false;
              this.syncGateVisibility();
              this.editModal.hide();
            }
            this.showEditError(data.error || 'Erro ao atualizar.');
            return;
          }
          this.editModal.hide();
          this.onEntriesUpdated(data.entries);
          this.showFeedback(`Registro de "${data.entry.name}" atualizado (#${data.rank}).`, 'success');
        } catch {
          this.showEditError('Falha de comunicação com o servidor.');
        }
      });

      this.btnExportCsv.addEventListener('click', () => this.exportCsv());

      this.btnClearAll.addEventListener('click', () => {
        const count = this.getEntries().length;
        if (count === 0) {
          this.showFeedback('O ranking já está vazio.', 'info');
          return;
        }
        this.confirmTitleEl.textContent = 'Limpar Todo o Ranking';
        this.confirmMsgEl.innerHTML =
          `Tem certeza que deseja remover <strong>todas as ${count} duplas</strong> do ranking? Esta ação não pode ser desfeita.`;
        this.btnConfirmAction.textContent = 'Limpar Tudo';
        this.pendingConfirmAction = async () => {
          const res = await fetch('/api/rankings', {
            method: 'DELETE',
            headers: this.getAuthHeaders(),
          });
          const data = await res.json();
          if (!res.ok) {
            if (res.status === 401) {
              this.unlocked = false;
              this.syncGateVisibility();
            }
            this.showFeedback(data.error || 'Erro ao limpar o ranking.', 'danger');
            return;
          }
          this.onEntriesUpdated([]);
          this.showFeedback(`Ranking limpo (${data.cleared} registros removidos).`, 'warning');
        };
        this.confirmModal.show();
      });

      this.btnConfirmAction.addEventListener('click', async () => {
        if (!this.pendingConfirmAction) return;
        const action = this.pendingConfirmAction;
        this.pendingConfirmAction = null;
        this.btnConfirmAction.disabled = true;
        try {
          await action();
        } catch {
          this.showFeedback('Falha de comunicação com o servidor.', 'danger');
        } finally {
          this.btnConfirmAction.disabled = false;
          this.confirmModal.hide();
        }
      });
    }

    confirmDeleteEntry(entry) {
      this.confirmTitleEl.textContent = 'Remover Dupla do Ranking';
      this.confirmMsgEl.innerHTML =
        `Deseja remover <strong>${escapeHtml(entry.name)}</strong> (${formatTimeMs(entry.timeMs)}) do ranking?`;
      this.btnConfirmAction.textContent = 'Remover Dupla';
      this.pendingConfirmAction = async () => {
        const res = await fetch(`/api/rankings/${encodeURIComponent(entry.id)}`, {
          method: 'DELETE',
          headers: this.getAuthHeaders(),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 401) {
            this.unlocked = false;
            this.syncGateVisibility();
          }
          this.showFeedback(data.error || 'Erro ao remover dupla.', 'danger');
          return;
        }
        this.onEntriesUpdated(data.entries);
        this.showFeedback(`"${entry.name}" foi removida do ranking.`, 'warning');
      };
      this.confirmModal.show();
    }

    openEditModal(entry) {
      this.editIdEl.value = entry.id;
      this.editNameEl.value = entry.name;
      this.editTimeEl.value = formatTimeMs(entry.timeMs);
      this.editErrorEl.classList.add('d-none');
      this.editModal.show();
    }

    showEditError(msg) {
      this.editErrorEl.textContent = msg;
      this.editErrorEl.classList.remove('d-none');
    }

    showFeedback(msg, tone = 'info') {
      const toneClass =
        tone === 'success'
          ? 'text-success'
          : tone === 'danger'
            ? 'text-danger'
            : tone === 'warning'
              ? 'text-warning'
              : 'text-info';
      this.feedbackEl.className = `small ${toneClass}`;
      this.feedbackEl.textContent = msg;
      this.feedbackEl.classList.remove('d-none');
    }

    async refreshNetworkInfo() {
      try {
        const res = await fetch('/api/network-info');
        const info = await res.json();
        const count = Number(info.connectedClients) || 1;
        this.clientsBadgeEl.textContent = `${count} ${count === 1 ? 'PC conectado' : 'PCs conectados'}`;

        const urls = Array.isArray(info.urls) && info.urls.length > 0
          ? info.urls
          : [`${window.location.origin}`];

        this.lanUrlsEl.innerHTML = urls
          .map(
            (url) => `
            <div class="dc-lan-url-item">
              <span class="text-truncate">${escapeHtml(url)}</span>
              <button
                type="button"
                class="btn btn-sm btn-outline-warning py-0 px-2"
                data-copy-url="${escapeHtml(url)}"
              >
                <i class="bi bi-clipboard"></i>
              </button>
            </div>
          `
          )
          .join('');

        this.lanUrlsEl.querySelectorAll('[data-copy-url]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const url = btn.dataset.copyUrl;
            try {
              await navigator.clipboard.writeText(url);
              btn.innerHTML = '<i class="bi bi-check2"></i>';
              setTimeout(() => {
                btn.innerHTML = '<i class="bi bi-clipboard"></i>';
              }, 1400);
            } catch {
              this.showFeedback(`Endereço na rede: ${url}`, 'info');
            }
          });
        });
      } catch {
        this.lanUrlsEl.innerHTML = `<div class="small text-secondary">${escapeHtml(window.location.origin)}</div>`;
      }
    }

    renderTable() {
      const entries = this.getEntries();
      this.totalBadgeEl.textContent = String(entries.length);

      const query = this.searchInputEl.value.trim().toLocaleLowerCase('pt-BR');
      const indexed = entries.map((entry, idx) => ({ entry, rank: idx + 1 }));
      const filtered = query
        ? indexed.filter(({ entry }) => entry.name.toLocaleLowerCase('pt-BR').includes(query))
        : indexed;

      if (filtered.length === 0) {
        this.tableBodyEl.innerHTML = `
          <tr>
            <td colspan="4" class="text-center text-secondary py-4">
              ${entries.length === 0 ? 'Nenhuma dupla registrada ainda.' : 'Nenhuma dupla encontrada para essa busca.'}
            </td>
          </tr>
        `;
        return;
      }

      this.tableBodyEl.innerHTML = filtered
        .map(
          ({ entry, rank }) => `
          <tr>
            <td class="fw-bold ${rank <= 3 ? 'text-warning' : 'text-secondary'}">${rank}º</td>
            <td>
              <div class="fw-semibold text-truncate" style="max-width: 210px;" title="${escapeHtml(entry.name)}">
                ${escapeHtml(entry.name)}
              </div>
              <div class="small text-secondary" style="font-size: 0.72rem;">
                ${entry.attempts || 1} ${(entry.attempts || 1) === 1 ? 'tentativa' : 'tentativas'}
              </div>
            </td>
            <td class="font-monospace fw-bold text-warning">${formatTimeMs(entry.timeMs)}</td>
            <td class="text-end">
              <div class="btn-group btn-group-sm">
                <button
                  type="button"
                  class="btn btn-outline-secondary"
                  data-action="edit"
                  data-id="${escapeHtml(entry.id)}"
                  title="Editar dupla ou tempo"
                >
                  <i class="bi bi-pencil"></i>
                </button>
                <button
                  type="button"
                  class="btn btn-outline-danger"
                  data-action="delete"
                  data-id="${escapeHtml(entry.id)}"
                  title="Remover do ranking"
                >
                  <i class="bi bi-trash3"></i>
                </button>
              </div>
            </td>
          </tr>
        `
        )
        .join('');
    }

    exportCsv() {
      const entries = this.getEntries();
      const header = ['Posicao', 'Dupla', 'Tempo', 'Tempo_ms', 'Tentativas', 'Atualizado_em'];
      const rows = entries.map((e, idx) => [
        idx + 1,
        `"${String(e.name).replace(/"/g, '""')}"`,
        formatTimeMs(e.timeMs),
        e.timeMs,
        e.attempts || 1,
        e.updatedAt || '',
      ]);
      const csv = '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dungeon-chained-ranking-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      this.showFeedback('Arquivo CSV exportado com sucesso.', 'success');
    }
  }

  window.DungeonAdmin = {
    AdminPanel,
  };
})();
