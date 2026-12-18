// Trang chủ: banner tự chuyển và sơ đồ vị trí có thể kéo, phóng to.
(function () {
  // ---- Banner ----
  const slides = [...document.querySelectorAll('#slides .slide')], dots = [...document.querySelectorAll('#dots i')];
  let cur = 0;
  function show(n) { cur = (n + slides.length) % slides.length; slides.forEach((e, i) => e.classList.toggle('on', i === cur)); dots.forEach((e, i) => e.classList.toggle('on', i === cur)); }
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) setInterval(() => show(cur + 1), 5000);

})();

