(() => {
  const STORAGE_CODE_KEY = 'dc_paired_code';
  const STORAGE_ID_KEY = 'dc_paired_timer_id';

  const dom = {
    currentPairedBox: document.getElementById('currentPairedBox'),
    currentPairedText: document.getElementById('currentPairedText'),
    btnUnpair: document.getElementById('btnUnpair'),
    pairForm: document.getElementById('pairForm'),
    pairCodeInput: document.getElementById('pairCodeInput'),
    pairError: document.getElementById('pairError'),
    btnPairPublic: document.getElementById('btnPairPublic'),
    btnPairAdmin: document.getElementById('btnPairAdmin'),
  };

  function normalizeCode(raw) {
    return String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 12);
  }

  function showError(msg) {
    dom.pairError.textContent = msg;
    dom.pairError.classList.remove('is-hidden');
  }

  function clearError() {
    dom.pairError.textContent = '';
    dom.pairError.classList.add('is-hidden');
  }

  async function resolveAndGo(targetBase) {
    clearError();
    const code = normalizeCode(dom.pairCodeInput.value);
    if (!code) {
      showError('Informe o código de pareamento da estação.');
      dom.pairCodeInput.focus();
      return;
    }

    dom.btnPairPublic.disabled = true;
    dom.btnPairAdmin.disabled = true;

    try {
      const res = await fetch(`/api/timers/pair/${encodeURIComponent(code)}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.timer) {
        showError(data.error || 'Código de pareamento não encontrado.');
        dom.pairCodeInput.select();
        return;
      }

      localStorage.setItem(STORAGE_CODE_KEY, data.timer.code);
      localStorage.setItem(STORAGE_ID_KEY, data.timer.id);
      window.location.href = `${targetBase}?code=${encodeURIComponent(data.timer.code)}`;
    } catch {
      showError('Erro de conexão ao verificar o código.');
    } finally {
      dom.btnPairPublic.disabled = false;
      dom.btnPairAdmin.disabled = false;
    }
  }

  dom.pairCodeInput.addEventListener('input', () => {
    const clean = normalizeCode(dom.pairCodeInput.value);
    if (dom.pairCodeInput.value !== clean) {
      dom.pairCodeInput.value = clean;
    }
  });

  dom.pairForm.addEventListener('submit', (e) => {
    e.preventDefault();
    resolveAndGo('/');
  });

  dom.btnPairAdmin.addEventListener('click', () => {
    resolveAndGo('/admin');
  });

  dom.btnUnpair.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_CODE_KEY);
    localStorage.removeItem(STORAGE_ID_KEY);
    window.location.href = '/';
  });

  async function init() {
    const queryCode = normalizeCode(new URLSearchParams(window.location.search).get('code'));
    const savedCode = normalizeCode(localStorage.getItem(STORAGE_CODE_KEY));

    if (queryCode) {
      dom.pairCodeInput.value = queryCode;
    }

    if (savedCode) {
      dom.currentPairedBox.classList.remove('is-hidden');
      dom.currentPairedText.textContent = savedCode;
      try {
        const res = await fetch(`/api/timers/pair/${encodeURIComponent(savedCode)}`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data.timer) {
            dom.currentPairedText.textContent = `${data.timer.label} (${data.timer.code})`;
          }
        }
      } catch {
        // keep code text
      }
    }
  }

  init();
})();
