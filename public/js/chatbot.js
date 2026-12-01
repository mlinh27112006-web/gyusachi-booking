// Khung chat đặt bàn trên website (song ngữ VI / EN).
(function () {
  const KEY = 'gyu_chat_sid';
  let sid = null;
  try { sid = sessionStorage.getItem(KEY); } catch { /* không dùng được bộ nhớ trình duyệt */ }
  if (!sid) { sid = 'w' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36); try { sessionStorage.setItem(KEY, sid); } catch { /* bỏ qua */ } }

  const COPY = {
    vi: {
      fab: 'Đặt bàn nhanh',
      title: 'Trợ lý Gyu Sachi',
      sub: 'Đặt bàn bằng một câu chat',
      close: 'Đóng',
      ph: 'Ví dụ: đặt bàn 4 người 7h tối mai',
      send: 'Gửi',
      welcome: 'Dạ Gyu Sachi xin chào anh/chị! Em có thể giữ bàn giúp anh/chị ngay trong khung chat này. Anh/chị nhắn số người, ngày và giờ muốn đến nhé ạ.',
      errGeneric: 'Xin lỗi, có lỗi xảy ra. Vui lòng thử lại.',
      errNet: 'Chưa kết nối được máy chủ. Anh/chị vui lòng gọi hotline 0934 971 972 ạ.',
      chips: ['Đặt bàn 4 người 7h tối mai', 'Giờ mở cửa', 'Có ưu đãi gì không?'],
    },
    en: {
      fab: 'Quick book',
      title: 'Gyu Sachi Assistant',
      sub: 'Book a table in one message',
      close: 'Close',
      ph: 'e.g. table for 4 at 7pm tomorrow',
      send: 'Send',
      welcome: 'Welcome to Gyu Sachi! I can reserve a table for you right here. Tell me your party size, date, and preferred time.',
      errGeneric: 'Sorry, something went wrong. Please try again.',
      errNet: 'Cannot reach the server. Please call our hotline at 0934 971 972.',
      chips: ['Table for 4 at 7pm tomorrow', 'Opening hours', 'Any group offers?'],
    },
  };
  const lang = () => ((window.I18N && I18N.lang) === 'en' ? 'en' : 'vi');

  const root = document.createElement('div');
  root.id = 'gchat';
  root.innerHTML = `
    <button type="button" class="gc-fab" aria-expanded="false">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>
      <span class="gc-fab-t"></span>
    </button>
    <section class="gc-panel" hidden>
      <header><div class="gc-av">牛幸</div><div><b class="gc-t"></b><small class="gc-s"></small></div><button type="button" class="gc-x">×</button></header>
      <div class="gc-log" role="log" aria-live="polite"></div>
      <div class="gc-chips"></div>
      <form class="gc-form"><input type="text" maxlength="300" autocomplete="off"><button type="submit">➤</button></form>
    </section>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const log = $('.gc-log'), input = $('.gc-form input'), panel = $('.gc-panel'), fab = $('.gc-fab');

  function add(text, who) {
    const d = document.createElement('div'); d.className = 'gc-m ' + who; d.textContent = text; log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
  }

  async function send(text) {
    text = String(text || '').trim(); if (!text) return;
    const L = COPY[lang()];
    add(text, 'me'); input.value = '';
    const wait = add('…', 'bot typing');
    try {
      const r = await fetch('/api/bot/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: sid, text }) });
      const j = await r.json();
      wait.className = 'gc-m bot'; wait.textContent = r.ok ? j.reply : (j.error || L.errGeneric);
    } catch {
      wait.className = 'gc-m bot'; wait.textContent = L.errNet;
    }
    log.scrollTop = log.scrollHeight;
  }

  function applyLang() {
    const L = COPY[lang()];
    fab.setAttribute('aria-label', L.fab);
    $('.gc-fab-t').textContent = L.fab;
    panel.setAttribute('aria-label', L.title);
    $('.gc-t').textContent = L.title;
    $('.gc-s').textContent = L.sub;
    $('.gc-x').setAttribute('aria-label', L.close);
    input.placeholder = L.ph;
    input.setAttribute('aria-label', L.ph);
    $('.gc-form button').setAttribute('aria-label', L.send);
    const chipsBox = $('.gc-chips'); chipsBox.textContent = '';
    L.chips.forEach((c) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = c;
      b.addEventListener('click', () => { chipsBox.hidden = true; send(c); });
      chipsBox.appendChild(b);
    });
  }

  function toggle(open) {
    panel.hidden = !open; fab.setAttribute('aria-expanded', String(open)); root.classList.toggle('open', open);
    if (open) {
      if (!log.children.length) add(COPY[lang()].welcome, 'bot');
      input.focus();
    }
  }

  applyLang();
  document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => setTimeout(applyLang, 50)));
  fab.addEventListener('click', () => toggle(panel.hidden));
  $('.gc-x').addEventListener('click', () => toggle(false));
  $('.gc-form').addEventListener('submit', (e) => { e.preventDefault(); $('.gc-chips').hidden = true; send(input.value); });
})();
