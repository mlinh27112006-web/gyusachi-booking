(function () {
  'use strict';
  const { t, errText } = window.I18N;
  const $ = (id) => document.getElementById(id);

  function setText(id, val) {
    const el = $(id);
    if (el) el.textContent = val;
  }

  const state = {
    settings: null,
    date: null,
    party: 2,
    time: null,
    slots: [],
    submitting: false,
    done: false,
    lastDone: null,
  };
  let slotsReq = 0;

  async function api(method, url, body) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw { code: 'NETWORK', message: t('networkError') };
    }
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty */ }
    if (!res.ok) throw { status: res.status, code: data && data.code, message: (data && data.error) || t('networkError') };
    return data;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 6000);
  }

  function vnToday() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }); }
  function addDays(d, n) { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  const dow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
  const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

  function updateSummary() {
    const el = $('slot-summary');
    if (!el) return;
    if (!state.date || !state.time) {
      el.textContent = t('pickTimeAutoHint');
      return;
    }
    el.textContent = t('selectedSlotAuto', {
      time: state.time,
      date: dm(state.date),
      party: state.party,
    });
  }

  function renderDates() {
    const box = $('dates');
    if (!box || !state.settings) return;
    box.textContent = '';
    const today = vnToday();
    for (let i = 0; i <= state.settings.bookingWindowDays; i += 1) {
      const d = addDays(today, i);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.setAttribute('aria-pressed', String(d === state.date));
      b.innerHTML = `${i === 0 ? t('today') : t('weekdays')[dow(d)]}<small>${dm(d)}</small>`;
      b.addEventListener('click', () => {
        if (d !== state.date) {
          state.date = d;
          state.time = null;
          renderDates();
          updateSummary();
          loadSlots();
        }
      });
      box.appendChild(b);
    }
  }

  function renderParty() {
    const max = (state.settings && state.settings.maxOnlinePartySize) || 92;
    const inp = $('party-input');
    if (inp) {
      inp.max = String(max);
      if (document.activeElement !== inp) inp.value = String(state.party);
    }
    setText('party-unit', t('guestsUnit'));
    const minus = $('party-minus');
    const plus = $('party-plus');
    if (minus) minus.disabled = state.party <= 1;
    if (plus) plus.disabled = state.party >= max;
    const big = $('big-group');
    if (big) {
      big.hidden = state.party <= 8;
      big.textContent = t('bigGroup', { max, hotline: (state.settings && state.settings.hotline) || '' });
    }
    updateSummary();
  }

  function setParty(rawVal, immediate = true) {
    const max = (state.settings && state.settings.maxOnlinePartySize) || 92;
    const num = Math.floor(Number(rawVal));
    if (!Number.isFinite(num)) return;
    const next = Math.min(max, Math.max(1, num));
    const changed = next !== state.party;
    state.party = next;
    renderParty();
    if (changed && immediate) loadSlots();
  }

  function changeParty(delta) {
    setParty(state.party + delta, true);
  }

  async function loadSlots() {
    const my = ++slotsReq;
    const box = $('slots');
    if (box) box.textContent = t('loading');
    try {
      const data = await api('GET', `/api/availability?date=${state.date}&party=${state.party}`);
      if (my !== slotsReq) return;
      state.slots = Array.isArray(data && data.slots) ? data.slots : [];
      const cur = state.slots.find((s) => s.time === state.time);
      if (!cur || cur.available === 0) state.time = null;
      renderSlots();
      updateSummary();
    } catch (e) {
      if (my === slotsReq) {
        if (box) box.textContent = '';
        toast(errText(e));
      }
    }
  }

  function renderSlots() {
    const box = $('slots');
    if (!box) return;
    box.textContent = '';
    if (state.slots.length === 0 || state.slots.every((s) => s.available === 0)) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = t('noSlots', {
        party: state.party,
        hotline: (state.settings && state.settings.hotline) || '',
      });
      box.appendChild(p);
      return;
    }
    const groups = [
      ['lunch', state.slots.filter((s) => s.time < '15:00')],
      ['dinner', state.slots.filter((s) => s.time >= '15:00')],
    ];
    for (const [key, list] of groups) {
      if (list.length === 0) continue;
      const g = document.createElement('div');
      g.className = 'slot-group';
      const h = document.createElement('h3');
      h.textContent = t(key);
      g.appendChild(h);
      const row = document.createElement('div');
      row.className = 'slots';
      for (const s of list) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip';
        b.textContent = s.time;
        b.setAttribute('aria-pressed', String(s.time === state.time));
        if (s.available === 0) {
          b.disabled = true;
          b.title = t('soldOut');
          b.setAttribute('aria-label', `${s.time}, ${t('soldOut')}`);
        }
        b.addEventListener('click', () => {
          if (s.time !== state.time) {
            state.time = s.time;
            renderSlots();
            updateSummary();
            const formStep = $('form-step');
            if (formStep && window.matchMedia('(max-width: 900px)').matches) {
              formStep.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
            const nameInp = $('f-name');
            if (nameInp) nameInp.focus({ preventScroll: true });
          }
        });
        row.appendChild(b);
      }
      g.appendChild(row);
      box.appendChild(g);
    }
  }

  function fieldError(id, msg) { setText(id, msg || ''); }

  function syncPartyFromInput() {
    const inp = $('party-input');
    if (!inp) return;
    const max = (state.settings && state.settings.maxOnlinePartySize) || 92;
    const v = Math.floor(Number(inp.value));
    if (Number.isFinite(v) && v >= 1) {
      state.party = Math.min(max, v);
      inp.value = String(state.party);
    }
  }

  async function submit(ev) {
    ev.preventDefault();
    if (state.submitting) return;
    syncPartyFromInput();
    if (!state.time) {
      toast(t('pickTimeRequired'));
      return;
    }
    const nameInp = $('f-name');
    const phoneInp = $('f-phone');
    const noteInp = $('f-note');
    const name = (nameInp && nameInp.value ? nameInp.value : '').trim();
    const phone = (phoneInp && phoneInp.value ? phoneInp.value : '').trim();
    const note = (noteInp && noteInp.value ? noteInp.value : '').trim();

    fieldError('e-name', name ? '' : t('required', { field: t('fullName').toLowerCase() }));
    fieldError('e-phone', phone ? '' : t('required', { field: t('phone').toLowerCase() }));
    if (!name && nameInp) return nameInp.focus();
    if (!phone && phoneInp) return phoneInp.focus();

    state.submitting = true;
    const btn = $('submit');
    if (btn) { btn.disabled = true; btn.textContent = t('submitting'); }
    try {
      const r = await api('POST', '/api/reservations', {
        date: state.date,
        time: state.time,
        party: state.party,
        name,
        phone,
        note,
      });
      state.done = true;
      showDone(r, name, phone);
    } catch (e) {
      if (e.code === 'INVALID_PHONE') fieldError('e-phone', errText(e));
      else if (e.code === 'INVALID_NAME') fieldError('e-name', errText(e));
      else toast(errText(e));
      if (['TABLE_UNAVAILABLE', 'TABLE_CONFLICT', 'TABLE_HELD'].includes(e.code)) loadSlots();
    } finally {
      state.submitting = false;
      if (btn) { btn.disabled = false; btn.textContent = t('submit'); }
    }
  }

  function showDone(r, name, phone) {
    if ($('flow')) $('flow').hidden = true;
    if ($('done')) $('done').hidden = false;
    setText('done-code', (r && r.bookingCode) || '');
    const rows = [
      ['rName', (r && r.customerName) || name],
      ['rPhone', phone],
      ['rWhen', t('rWhenVal', {
        from: r.start.slice(11),
        to: r.end.slice(11),
        date: `${r.start.slice(8, 10)}/${r.start.slice(5, 7)}/${r.start.slice(0, 4)}`,
      })],
      ['rParty', `${r.partySize} ${t('guestsUnit')}`],
    ];
    const dl = $('recap');
    if (dl) {
      dl.textContent = '';
      for (const [k, v] of rows) {
        const dt = document.createElement('dt');
        dt.textContent = t(k);
        const dd = document.createElement('dd');
        dd.textContent = v;
        dl.append(dt, dd);
      }
    }
    window.scrollTo({ top: 0 });
    const doneTitle = $('done-title');
    if (doneTitle) {
      doneTitle.setAttribute('tabindex', '-1');
      doneTitle.focus();
    }
    state.lastDone = { r, name, phone };
  }

  function rerenderAll() {
    I18N.apply();
    const hl = $('foot-hotline');
    if (hl && state.settings) {
      hl.textContent = state.settings.hotline || '';
      hl.href = `tel:${state.settings.hotline || ''}`;
    }
    renderDates();
    renderParty();
    renderSlots();
    updateSummary();
    if (state.lastDone && $('done') && !$('done').hidden) {
      showDone(state.lastDone.r, state.lastDone.name, state.lastDone.phone);
    }
  }

  async function init() {
    I18N.apply();
    state.date = vnToday();
    const minus = $('party-minus');
    const plus = $('party-plus');
    const partyInp = $('party-input');
    const form = $('form');
    const again = $('book-again');

    if (partyInp) {
      const initialVal = Math.floor(Number(partyInp.value));
      if (Number.isFinite(initialVal) && initialVal >= 1) {
        state.party = Math.min(92, initialVal);
      }
    }

    document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => I18N.setLang(b.dataset.lang, rerenderAll)));
    if (minus) minus.addEventListener('click', () => changeParty(-1));
    if (plus) plus.addEventListener('click', () => changeParty(1));
    let partyTimer = null;
    if (partyInp) {
      partyInp.addEventListener('input', () => {
        clearTimeout(partyTimer);
        const v = Math.floor(Number(partyInp.value));
        if (!Number.isFinite(v) || v < 1) return;
        const max = (state.settings && state.settings.maxOnlinePartySize) || 92;
        const clamped = Math.min(max, v);
        if (clamped !== v) partyInp.value = String(clamped);
        setParty(clamped, false);
        partyTimer = setTimeout(() => {
          if (state.settings) loadSlots();
        }, 250);
      });
      partyInp.addEventListener('change', () => {
        clearTimeout(partyTimer);
        const v = Math.floor(Number(partyInp.value));
        setParty(Number.isFinite(v) && v >= 1 ? v : 1, !!state.settings);
        partyInp.value = String(state.party);
      });
    }
    if (form) form.addEventListener('submit', submit);
    if (again) again.addEventListener('click', () => location.reload());
    renderParty();

    try {
      state.settings = await api('GET', '/api/settings');
    } catch (e) {
      toast(errText(e));
      return;
    }
    syncPartyFromInput();
    const max = state.settings.maxOnlinePartySize || 92;
    state.party = Math.min(max, Math.max(1, state.party));
    rerenderAll();
    loadSlots();
  }
  init();
})();
