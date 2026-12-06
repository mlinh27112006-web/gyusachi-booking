// Màn hình "Tạo đặt bàn hộ".
(function () {
  'use strict';
  const { esc } = Admin;
  const R = Admin.res;
  const STEP_DAYS = 7;

  // Dữ liệu điền sẵn khi chuyển từ Tin nhắn Facebook sang Tạo đặt bàn hộ.
  Admin.prefill = null;

  function dateNavHtml(date) {
    return `<div class="date-nav">
      <button type="button" class="btn sm" data-d="-1" aria-label="Ngày trước">&lsaquo;</button>
      <input type="date" id="d-input" aria-label="Ngày" value="${date}" min="${R.today()}" max="${R.addDays(R.today(), STEP_DAYS)}">
      <button type="button" class="btn sm" data-d="1" aria-label="Ngày sau">&rsaquo;</button>
      <button type="button" class="btn sm" data-d="0">Hôm nay</button></div>`;
  }

  function clampDate(d) {
    const lo = R.today(); const hi = R.addDays(lo, STEP_DAYS);
    return d < lo ? lo : d > hi ? hi : d;
  }

  async function loadSlots(date) {
    return (await Admin.api('GET', `/api/staff/slots?date=${date}`)).slots;
  }

  function fillTimes(select, slots, wanted) {
    select.textContent = '';
    if (slots.length === 0) {
      const o = document.createElement('option'); o.value = ''; o.textContent = 'Hết giờ nhận khách'; select.appendChild(o);
    }
    for (const s of slots) { const o = document.createElement('option'); o.value = s; o.textContent = s; select.appendChild(o); }
    select.value = slots.includes(wanted) ? wanted : (slots[0] || '');
  }

  function bindDateNav(root, get, set) {
    root.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => {
      const n = Number(b.dataset.d); set(n === 0 ? R.today() : clampDate(R.addDays(get(), n)));
    }));
    root.querySelector('#d-input').addEventListener('change', (e) => { if (e.target.value) set(clampDate(e.target.value)); });
  }

  const errText = (e) => (e && e.message) || 'Có lỗi xảy ra';

  // ---------- Tạo đặt bàn hộ ----------
  Admin.screens.create = {
    title: 'Tạo đặt bàn hộ', permission: 'reservation.create',
    render(root) {
      const pre = Admin.prefill; Admin.prefill = null;
      const st = {
        date: (pre && pre.date) || R.today(),
        time: (pre && pre.time) || '',
        party: (pre && pre.party) || 2,
        tables: [],
        summary: null,
        slots: [],
        busy: false,
      };
      const role = Admin.user.role;
      const chOptions = role === 'hotline_staff'
        ? '<option value="hotline">Hotline</option><option value="walkin">Trực tiếp tại quán</option>'
        : role === 'fanpage_staff'
          ? '<option value="fanpage">Fanpage</option><option value="walkin">Trực tiếp tại quán</option>'
          : '<option value="hotline">Hotline</option><option value="fanpage">Fanpage</option><option value="walkin">Trực tiếp tại quán</option>';
      root.innerHTML = `
        <div id="done" hidden></div>
        <form id="f" novalidate>
          <section class="panel"><div class="panel-head"><h2>1. Ngày, giờ và số khách</h2></div>
            <div class="form-row">${dateNavHtml(st.date)}
              <label>Giờ <select id="f-time"></select></label>
              <label>Số khách <input type="number" id="f-party" min="1" max="92" value="${Math.min(92, Math.max(1, st.party))}" inputmode="numeric"></label>
              <label>Kênh <select id="f-ch">${chOptions}</select></label>
            </div>
            <div id="walkin-seat-wrap" style="margin-top:8px" hidden>
              <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer">
                <input type="checkbox" id="f-seat-now" style="width:auto">
                <span>Khách nhận bàn ngồi ngay bây giờ (đánh dấu trạng thái "Đang dùng bàn")</span>
              </label>
            </div>
          </section>
          <section class="panel"><div class="panel-head"><h2>2. Thông tin khách</h2></div>
            <div class="form-grid">
              <label>Họ tên <input id="f-name" maxlength="100" autocomplete="off"></label>
              <label>Số điện thoại (không bắt buộc) <input id="f-phone" inputmode="tel" maxlength="16" autocomplete="off"></label>
              <label class="wide">Ghi chú <input id="f-note" maxlength="300"></label>
              <label class="wide" id="fb-wrap" hidden>Mã người nhắn Facebook (nếu có) <input id="f-fb" maxlength="80" autocomplete="off"></label>
            </div>
            <p class="err" id="f-err" role="alert"></p>
            <button type="submit" class="btn primary block" id="f-go">Tạo đặt bàn</button>
          </section>
        </form>`;
      const $ = (s) => root.querySelector(s);
      let dead = false; let reqId = 0; let poll = null;

      const channel = () => $('#f-ch').value;
      const syncChannelFields = () => {
        const ch = channel();
        $('#fb-wrap').hidden = ch !== 'fanpage';
        $('#walkin-seat-wrap').hidden = ch !== 'walkin';
        if (ch !== 'walkin' && $('#f-seat-now')) $('#f-seat-now').checked = false;
      };

      async function loadAll(keepTime) {
        const my = ++reqId;
        try {
          const slots = await loadSlots(st.date); if (my !== reqId || dead) return;
          st.slots = slots; fillTimes($('#f-time'), slots, keepTime ? st.time : st.time); st.time = $('#f-time').value;
        } catch (e) { Admin.toast(errText(e)); return; }
        await loadAvailability(my);
      }

      async function loadAvailability(my) {
        my = my || ++reqId;
        if (!st.time) { st.tables = []; st.summary = null; renderCapacityBanner(); return; }
        try {
          const q = new URLSearchParams({ date: st.date, time: st.time, party: String(st.party) });
          const r = await Admin.api('GET', `/api/staff/tables/map?${q}`); if (my !== reqId || dead) return;
          st.tables = r.tables || [];
          st.summary = r.summary || null;
        } catch (e) { if (my === reqId) { st.tables = []; st.summary = null; Admin.toast(errText(e)); } }
        renderCapacityBanner();
      }

      function renderCapacityBanner() {
        const goBtn = $('#f-go');
        const err = $('#f-err');
        const partyOk = Number.isInteger(st.party) && st.party >= 1 && st.party <= 92;
        if (!st.time || !partyOk || !st.summary) {
          if (goBtn) goBtn.disabled = !st.time || !partyOk;
          return;
        }
        const fitFree = st.tables.filter((t) => t.selectable).length;
        const totalFreeSeats = Number(st.summary.totalFreeSeats || 0);
        if (st.summary.freeCount === 0 || fitFree === 0 || totalFreeSeats < st.party) {
          if (goBtn) goBtn.disabled = true;
          if (err) err.textContent = `Khung giờ ${st.time} không đủ bàn trống cho nhóm ${st.party} khách (hiện còn ${totalFreeSeats} chỗ).`;
          return;
        }
        if (goBtn) goBtn.disabled = false;
        if (err && err.textContent.startsWith('Khung giờ ')) err.textContent = '';
      }

      bindDateNav(root, () => st.date, (d) => { st.date = d; $('#d-input').value = d; loadAll(true); });
      $('#f-time').addEventListener('change', (e) => { st.time = e.target.value; loadAvailability(); });
      let pt = null;
      $('#f-party').addEventListener('input', (e) => {
        st.party = Number(e.target.value);
        clearTimeout(pt);
        pt = setTimeout(() => {
          if (Number.isInteger(st.party) && st.party >= 1 && st.party <= 92) loadAvailability();
          else renderCapacityBanner();
        }, 300);
      });
      $('#f-ch').addEventListener('change', syncChannelFields);
      if (pre && pre.fbSenderId) {
        if ($('#f-ch').querySelector('option[value="fanpage"]')) $('#f-ch').value = 'fanpage';
        $('#f-fb').value = pre.fbSenderId;
      }
      syncChannelFields();

      async function submit(ev) {
        ev.preventDefault(); if (st.busy) return;
        const err = $('#f-err'); err.textContent = '';
        const rawName = $('#f-name').value.trim();
        const rawPhone = $('#f-phone').value.trim();
        const ch = channel();
        const body = {
          channel: ch,
          date: st.date,
          time: st.time,
          party: st.party,
          name: rawName,
          phone: rawPhone || undefined,
          note: $('#f-note').value.trim() || undefined,
        };
        if (ch === 'walkin' && $('#f-seat-now') && $('#f-seat-now').checked) body.seatNow = true;
        if (ch === 'fanpage' && $('#f-fb').value.trim()) body.fbSenderId = $('#f-fb').value.trim();
        st.busy = true; $('#f-go').disabled = true;
        try {
          const r = await Admin.api('POST', '/api/staff/reservations', body);
          showDone(r, body);
        } catch (e) {
          err.textContent = errText(e); $('#f-err').scrollIntoView({ block: 'nearest' });
          if (e.status === 409) loadAvailability();
        } finally { st.busy = false; $('#f-go').disabled = false; }
      }
      $('#f').addEventListener('submit', submit);

      function showDone(r, body) {
        const done = $('#done'); done.hidden = false; $('#f').hidden = true;
        const phoneDisp = body.phone ? esc(body.phone) : 'Không có SĐT';
        const chLabel = { hotline: 'Hotline', fanpage: 'Fanpage', walkin: 'Trực tiếp tại quán' }[body.channel] || body.channel;
        const hasGroup = Array.isArray(r.tables) && r.tables.length > 1;
        const tableDetail = hasGroup
          ? `ghép ${r.tables.length} bàn: ${r.tables.map((t) => `${esc(t.code.toUpperCase())} (${t.seats} khách)`).join(', ')} (tầng ${esc(r.floor)})`
          : `bàn ${esc(r.tableCode.toUpperCase())} (tầng ${esc(r.floor)})`;
        const statusHint = body.seatNow
          ? `Đã xếp ${tableDetail} và chuyển sang trạng thái <strong>Đang dùng bàn</strong>.`
          : `Đã giữ ${tableDetail} trong khung giờ ${esc(st.time)}.`;
        done.innerHTML = `<section class="panel ok-panel"><h2>Đã tạo đặt bàn</h2>
          <p class="code" aria-label="Mã đặt bàn">${esc(r.bookingCode)}</p>
          <p><strong>${esc(body.name)}</strong> · ${phoneDisp} · Kênh: ${esc(chLabel)}<br>${R.fmtDate(st.date)} lúc ${esc(st.time)} · ${st.party} khách · ${tableDetail}</p>
          <p class="hint">${statusHint}</p>
          <div class="acts"><button type="button" class="btn primary" id="again">Tạo đặt bàn khác</button><a class="btn" href="#/reservations">Xem danh sách đặt bàn</a></div></section>`;
        Admin.toast(`Đã tạo ${r.bookingCode}`, true);
        done.querySelector('#again').addEventListener('click', () => { Admin.prefill = null; Admin.go('create', true); });
      }

      loadAll(true);
      poll = setInterval(() => { if (!document.hidden && !st.busy && !$('#f').hidden) loadAvailability(); }, 10000);
      return { destroy() { dead = true; clearInterval(poll); clearTimeout(pt); } };
    },
  };
})();
