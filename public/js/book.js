(function () {
  'use strict';
  const { t, errText } = window.I18N;
  const $ = (id) => document.getElementById(id);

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
    el.textContent = msg;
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
    if (!el || !state.date) return;
    if (!state.time) {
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
    $('party-out').textContent = `${state.party} ${t('guestsUnit')}`;
    $('party-minus').disabled = state.party <= 1;
    const max = state.settings.maxOnlinePartySize;
    const big = $('big-group');
    big.hidden = state.party < max;
    big.textContent = t('bigGroup', { max, hotline: state.settings.hotline });
    $('party-plus').disabled = state.party >= max;
    updateSummary();
  }

  function changeParty(delta) {
    const max = state.settings.maxOnlinePartySize;
    const next = Math.min(max, Math.max(1, state.party + delta));
    if (next === state.party) return;
    state.party = next;
    renderParty();
    loadSlots();
  }

  async function loadSlots() {
    const my = ++slotsReq;
    const box = $('slots');
    box.textContent = t('loading');
    try {
      const data = await api('GET', `/api/availability?date=${state.date}&party=${state.party}`);
      if (my !== slotsReq) return;
      state.slots = data.slots;
      const cur = state.slots.find((s) => s.time === state.time);
      if (!cur || cur.available === 0) state.time = null;
      renderSlots();
      updateSummary();
    } catch (e) {
      if (my === slotsReq) {
        box.textContent = '';
        toast(errText(e));
      }
    }
  }

  function renderSlots() {
    const box = $('slots');
    box.textContent = '';
    if (state.slots.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = t('noSlots');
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
            if (window.matchMedia('(max-width: 900px)').matches) {
              $('form-step').scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
            $('f-name').focus({ preventScroll: true });
          }
        });
        row.appendChild(b);
      }
      g.appendChild(row);
      box.appendChild(g);
    }
  }

  function fieldError(id, msg) { $(id).textContent = msg || ''; }

  async function submit(ev) {
    ev.preventDefault();
    if (state.submitting) return;
    if (!state.time) {
      toast(t('pickTimeRequired'));
      return;
    }
    const name = $('f-name').value.trim();
    const phone = $('f-phone').value.trim();
    fieldError('e-name', name ? '' : t('required', { field: t('fullName').toLowerCase() }));
    fieldError('e-phone', phone ? '' : t('required', { field: t('phone').toLowerCase() }));
    if (!name) return $('f-name').focus();
    if (!phone) return $('f-phone').focus();

    state.submitting = true;
    const btn = $('submit');
    btn.disabled = true;
    btn.textContent = t('submitting');
    try {
      const r = await api('POST', '/api/reservations', {
        date: state.date,
        time: state.time,
        party: state.party,
        name,
        phone,
        note: $('f-note').value.trim(),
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
      btn.disabled = false;
      btn.textContent = t('submit');
    }
  }

  function showDone(r, name, phone) {
    $('flow').hidden = true;
    $('done').hidden = false;
    $('done-code').textContent = r.bookingCode;
    const rows = [
      ['rName', r.customerName || name],
      ['rPhone', phone],
      ['rWhen', t('rWhenVal', { from: r.start.slice(11), to: r.end.slice(11), date: `${r.start.slice(8, 10)}/${r.start.slice(5, 7)}/${r.start.slice(0, 4)}` })],
      ['rTable', t('rTableVal', { code: r.tableCode.toUpperCase(), floor: r.floor })],
      ['rParty', `${r.partySize} ${t('guestsUnit')}`],
    ];
    const dl = $('recap');
    dl.textContent = '';
    for (const [k, v] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = t(k);
      const dd = document.createElement('dd');
      dd.textContent = v;
      dl.append(dt, dd);
    }
    window.scrollTo({ top: 0 });
    $('done-title').setAttribute('tabindex', '-1');
    $('done-title').focus();
    state.lastDone = { r, name, phone };
  }

  function rerenderAll() {
    I18N.apply();
    $('foot-hotline').textContent = state.settings.hotline;
    $('foot-hotline').href = `tel:${state.settings.hotline}`;
    renderDates();
    renderParty();
    renderSlots();
    updateSummary();
    if (state.lastDone && !$('done').hidden) showDone(state.lastDone.r, state.lastDone.name, state.lastDone.phone);
  }

  async function init() {
    I18N.apply();
    try {
      state.settings = await api('GET', '/api/settings');
    } catch (e) {
      toast(errText(e));
      return;
    }
    state.date = vnToday();
    state.party = Math.min(2, state.settings.maxOnlinePartySize);
    document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => I18N.setLang(b.dataset.lang, rerenderAll)));
    $('party-minus').addEventListener('click', () => changeParty(-1));
    $('party-plus').addEventListener('click', () => changeParty(1));
    $('form').addEventListener('submit', submit);
    $('book-again').addEventListener('click', () => location.reload());
    rerenderAll();
    loadSlots();
  }
  init();
})();
