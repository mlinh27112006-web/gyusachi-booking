// Màn hình "Timeline bàn" theo ngày: mỗi bàn một dòng trên trục thời gian, vạch giờ hiện tại và thao tác trực tiếp.
(function () {
  'use strict';
  const { esc } = Admin;
  const R = Admin.res;

  const START_MIN = 10 * 60 + 30; // 10:30
  const END_MIN   = 22 * 60 + 15; // 22:15
  const TOTAL_MIN = END_MIN - START_MIN;

  const TABLES = [
    { code: 'a1',   floor: 1, cap: 2 },
    { code: 'a2',   floor: 1, cap: 4 },
    { code: 'a3',   floor: 1, cap: 4 },
    { code: 'a4',   floor: 1, cap: 4 },
    { code: 'a5',   floor: 1, cap: 6 },
    { code: 'a6',   floor: 1, cap: 6 },
    { code: 'a7',   floor: 1, cap: 8 },
    { code: 'vip1', floor: 2, cap: 8 },
    { code: 'vip2', floor: 2, cap: 8 },
    { code: 'b1',   floor: 2, cap: 6 },
    { code: 'b2',   floor: 2, cap: 6 },
    { code: 'b3',   floor: 2, cap: 6 },
    { code: 'b4',   floor: 2, cap: 6 },
    { code: 'b5',   floor: 2, cap: 6 },
    { code: 'b6',   floor: 2, cap: 4 },
    { code: 'b7',   floor: 2, cap: 4 },
    { code: 'b8',   floor: 2, cap: 2 },
    { code: 'b9',   floor: 2, cap: 2 },
  ];

  const ACTION_META = {
    arrive:  { path: 'arrive',  label: 'Khách đã đến', cls: 'primary', confirm: null },
    release: { path: 'release', label: 'Khách đã về', cls: 'primary', confirm: (r) => ({ title: 'Khách đã về thật chưa?', text: `Bàn ${r.tableCode.toUpperCase()} (${r.customerName}) sẽ được dọn rồi mở lại cho khách khác.`, yes: 'Khách đã về', danger: false }) },
    edit:    { path: 'edit',    label: 'Sửa đặt bàn', cls: '', confirm: null },
    no_show: { path: 'no-show', label: 'Không đến', cls: '', confirm: (r) => ({ title: 'Đánh dấu khách không đến?', text: `${r.customerName} (${r.customerPhone}) sẽ bị tăng số lần không đến và trả lại bàn ${r.tableCode.toUpperCase()}.`, yes: 'Không đến', danger: true }) },
    cancel:  { path: 'cancel',  label: 'Hủy đặt bàn', cls: 'danger-ghost', confirm: (r) => ({ title: 'Hủy đặt bàn này?', text: `Lượt ${r.bookingCode} của ${r.customerName} sẽ bị hủy và trả lại bàn ${r.tableCode.toUpperCase()}.`, yes: 'Hủy đặt bàn', danger: true }) },
  };

  function minsFromStart(localStr) {
    const hh = Number(localStr.slice(11, 13));
    const mm = Number(localStr.slice(14, 16));
    return hh * 60 + mm - START_MIN;
  }

  function nowMinutesVn() {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const h = Number((parts.find((p) => p.type === 'hour') || {}).value || 0);
    const m = Number((parts.find((p) => p.type === 'minute') || {}).value || 0);
    return h * 60 + m - START_MIN;
  }

  function pct(val) {
    return Math.max(0, Math.min(100, (val / TOTAL_MIN) * 100));
  }

  Admin.screens.timeline = {
    title: 'Timeline bàn',
    permission: 'reservation.view',
    render(root) {
      const st = { date: R.today(), floor: 0, list: [], selId: null };

      root.innerHTML = `
        <div class="toolbar">
          <div class="date-nav">
            <button type="button" class="btn sm" data-step="-1" aria-label="Ngày trước">&lsaquo;</button>
            <input type="date" id="tl-date" aria-label="Ngày" value="${st.date}">
            <button type="button" class="btn sm" data-step="1" aria-label="Ngày sau">&rsaquo;</button>
            <button type="button" class="btn sm" data-step="0">Hôm nay</button>
          </div>
          <div class="floor-tabs" id="tl-floors">
            <button type="button" class="chip" data-f="0" aria-pressed="true">Tất cả (18 bàn)</button>
            <button type="button" class="chip" data-f="1" aria-pressed="false">Tầng 1</button>
            <button type="button" class="chip" data-f="2" aria-pressed="false">Tầng 2</button>
          </div>
          <span class="muted" id="tl-sum"></span>
        </div>

        <ul class="legend tl-legend">
          <li><span class="sw wait"></span>Chờ khách</li>
          <li><span class="sw seated"></span>Đang dùng bàn</li>
          <li><span class="sw done"></span>Đã về</li>
          <li><span class="sw noshow"></span>Không đến</li>
          <li><span class="sw cancel"></span>Đã hủy</li>
          <li><span class="tl-now-sw"></span>Giờ hiện tại</li>
        </ul>

        <div class="tl-grid-wrap">
          <section class="panel tl-board-panel">
            <div class="tl-scroll" id="tl-scroll"></div>
          </section>
          <aside class="panel side-detail tl-side" id="tl-detail">
            <p class="muted">Bấm vào một thanh đặt bàn trên Timeline để xem chi tiết và cập nhật trạng thái.</p>
          </aside>
        </div>
      `;

      const $ = (sel) => root.querySelector(sel);

      function renderDetail() {
        const box = $('#tl-detail');
        const r = st.list.find((x) => x.id === st.selId);
        if (!r) {
          box.innerHTML = '<p class="muted">Bấm vào một thanh đặt bàn trên Timeline để xem chi tiết và cập nhật trạng thái.</p>';
          return;
        }
        const badge = R.statusOf(r);
        const btns = Object.keys(ACTION_META).filter((k) => {
          const hasPerm = k === 'cancel'
            ? Admin.can(['reservation.cancel', 'reservation.update_status'])
            : k === 'edit'
              ? Admin.can(['reservation.details.update', 'reservation.update_status'])
              : Admin.can(['reservation.status.update', 'reservation.update_status']);
          return hasPerm && r.actions && r.actions[k];
        }).map((k) => {
          const m = ACTION_META[k];
          return `<button type="button" class="btn sm ${m.cls}" data-tl-act="${k}" data-id="${r.id}">${m.label}</button>`;
        }).join('');

        const isGroup = Array.isArray(r.tables) && r.tables.length > 1;
        const splitText = isGroup
          ? ` (${r.tables.map((t) => `${esc(t.code.toUpperCase())}: ${t.seats} khách`).join(', ')})`
          : '';
        box.innerHTML = `
          <h2>Bàn ${esc(r.tableCode.toUpperCase())} <small class="muted">(Tầng ${r.floor})</small></h2>
          <p><span class="badge ${esc(badge.c)}">${esc(badge.t)}</span> · <strong>${esc(r.bookingCode)}</strong>${isGroup ? ` · <strong>Ghép ${r.tables.length} bàn</strong>` : ''}</p>
          <div class="occ">
            <p><strong>Khách hàng:</strong> ${esc(r.customerName)} (${esc(r.customerPhone)})</p>
            <p><strong>Số khách:</strong> ${r.partySize} người${splitText} · <strong>Kênh:</strong> ${esc(R.CHANNEL[r.channel] || r.channel)}</p>
            <p><strong>Khung giờ:</strong> ${esc(r.start.slice(11))} – ${esc(r.end.slice(11))} (${esc(R.fmtDate(r.start.slice(0, 10)))})</p>
            ${r.arrivedAt ? `<p><strong>Đã đến lúc:</strong> ${esc(r.arrivedAt.slice(11))}</p>` : ''}
            ${r.releasedAt ? `<p><strong>Đã về lúc:</strong> ${esc(r.releasedAt.slice(11))}</p>` : ''}
            ${r.note ? `<p><strong>Ghi chú:</strong> ${esc(r.note)}</p>` : ''}
          </div>
          ${btns ? `<div class="acts" style="margin-top:12px">${btns}</div>` : ''}
        `;
      }

      function draw() {
        const visibleTables = TABLES.filter((t) => st.floor === 0 || t.floor === st.floor);
        const visibleIds = new Set(visibleTables.map((t) => t.code));
        const resCodes = (r) => (Array.isArray(r.tables) && r.tables.length > 0 ? r.tables.map((x) => x.code) : [r.tableCode]);
        const dayBookings = st.list.filter((r) => resCodes(r).some((c) => visibleIds.has(c)));
        $('#tl-sum').textContent = `${dayBookings.length} đặt bàn (${R.fmtDate(st.date)})`;

        // Mốc giờ mỗi 60 phút từ 11:00 đến 22:00
        const hourTicks = [];
        for (let h = 11; h <= 22; h += 1) {
          const leftPct = pct(h * 60 - START_MIN);
          hourTicks.push(`<span class="tl-tick" style="left:${leftPct.toFixed(2)}%">${String(h).padStart(2, '0')}:00</span>`);
        }

        const nowOff = nowMinutesVn();
        const showNow = st.date === R.today() && nowOff >= 0 && nowOff <= TOTAL_MIN;
        const nowLineHtml = showNow ? `<div class="tl-now-line" style="left:${pct(nowOff).toFixed(2)}%" title="Giờ hiện tại"></div>` : '';

        const rowsHtml = visibleTables.map((tb) => {
          const items = st.list.filter((r) => resCodes(r).includes(tb.code));
          const barsHtml = items.map((r) => {
            const sOff = minsFromStart(r.start);
            const eOff = minsFromStart(r.end);
            const left = pct(sOff);
            const right = pct(eOff);
            const width = Math.max(2.2, right - left);
            const stInfo = R.statusOf(r);
            const activeCls = st.selId === r.id ? ' sel' : '';
            const isGroup = Array.isArray(r.tables) && r.tables.length > 1;
            const alloc = isGroup ? r.tables.find((x) => x.code === tb.code) : null;
            const seatInfo = alloc ? `${alloc.seats} khách (đoàn ${r.partySize}k)` : `${r.partySize} khách`;
            const tip = `${r.bookingCode} · ${r.start.slice(11)}–${r.end.slice(11)} · ${r.customerName} (${seatInfo}) · ${stInfo.t}`;
            const labelText = `${r.start.slice(11)}–${r.end.slice(11)} · ${seatInfo}`;
            return `<button type="button" class="tl-bar ${esc(stInfo.c)}${activeCls}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%" data-res-id="${r.id}" title="${esc(tip)}">
              <span>${esc(labelText)}</span>
            </button>`;
          }).join('');

          return `
            <div class="tl-row">
              <div class="tl-label">
                <strong>${esc(tb.code.toUpperCase())}</strong>
                <small>T${tb.floor} · ${tb.cap}c</small>
              </div>
              <div class="tl-track">
                ${barsHtml}
                ${nowLineHtml}
              </div>
            </div>
          `;
        }).join('');

        $('#tl-scroll').innerHTML = `
          <div class="tl-canvas">
            <div class="tl-header-row">
              <div class="tl-label tl-corner">Bàn</div>
              <div class="tl-axis">${hourTicks.join('')}</div>
            </div>
            <div class="tl-body">${rowsHtml}</div>
          </div>
        `;
        renderDetail();
      }

      let dead = false;
      async function load() {
        try {
          st.list = await R.fetchList({ date: st.date });
          if (!dead) draw();
        } catch (e) {
          if (!dead) Admin.toast((e && e.message) || 'Không tải được dữ liệu Timeline');
        }
      }

      root.querySelectorAll('[data-step]').forEach((b) => {
        b.addEventListener('click', () => {
          const step = Number(b.dataset.step);
          st.date = step === 0 ? R.today() : R.addDays(st.date, step);
          $('#tl-date').value = st.date;
          st.selId = null;
          load();
        });
      });

      $('#tl-date').addEventListener('change', (e) => {
        if (!e.target.value) return;
        st.date = e.target.value;
        st.selId = null;
        load();
      });

      root.querySelectorAll('#tl-floors [data-f]').forEach((b) => {
        b.addEventListener('click', () => {
          st.floor = Number(b.dataset.f);
          root.querySelectorAll('#tl-floors [data-f]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
          draw();
        });
      });

      $('#tl-scroll').addEventListener('click', (ev) => {
        const bar = ev.target.closest('[data-res-id]');
        if (!bar) return;
        st.selId = Number(bar.dataset.resId);
        draw();
      });

      $('#tl-detail').addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-tl-act]');
        if (!btn || btn.disabled) return;
        const actKey = btn.dataset.tlAct;
        const r = st.list.find((x) => x.id === Number(btn.dataset.id));
        if (!r || !ACTION_META[actKey]) return;
        if (actKey === 'edit' && Admin.openEditReservation) {
          Admin.openEditReservation(r, load);
          return;
        }
        const meta = ACTION_META[actKey];
        let payload;
        if (actKey === 'cancel' && Admin.promptCancelReason) {
          const reason = await Admin.promptCancelReason(r);
          if (reason === null) return;
          payload = reason ? { reason } : {};
        } else if (meta.confirm) {
          const cfg = meta.confirm(r);
          if (!(await Admin.confirm(cfg.title, cfg.text, cfg.yes, cfg.danger))) return;
        }
        btn.disabled = true;
        try {
          await Admin.api('POST', `/api/staff/reservations/${r.id}/${meta.path}`, payload);
          Admin.toast(`${meta.label}: ${r.tableCode.toUpperCase()} (${r.customerName})`, true);
          await load();
        } catch (e) {
          Admin.toast((e && e.message) || 'Không cập nhật được trạng thái');
          btn.disabled = false;
        }
      });

      load();
      const timer = setInterval(() => { if (!document.hidden) load(); }, 30000);
      return { destroy() { dead = true; clearInterval(timer); } };
    },
  };
})();
