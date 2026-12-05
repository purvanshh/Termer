// The marketing site's own script: the theme button and the replay player. Everything else
// (nav, hovers, loops, effects, moments) is the design kit's.
(function () {
  var root = document.documentElement;
  function syncLabel() {
    document.querySelectorAll('[data-theme-toggle]').forEach(function (b) {
      b.setAttribute('aria-label', root.classList.contains('dark') ? 'Switch to light theme' : 'Switch to dark theme');
    });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-theme-toggle]');
    if (!b) return;
    var dark = !root.classList.contains('dark');
    root.classList.toggle('dark', dark);
    root.dataset.tone = dark ? 'dark' : 'light';
    try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch { /* storage blocked: the choice lasts for this page */ }
    syncLabel();
  });
  syncLabel();

  // The hero's terminal shows whole lines only: its body is snapped to a multiple of the line height
  // (the newest line sits at the foot, so a part-hidden line would otherwise sit at the top).
  function snap() {
    document.querySelectorAll('.hero__window .term__body').forEach(function (b) {
      var term = b.parentElement, bar = term.querySelector('.term__bar'), ln = b.querySelector('.term__ln');
      if (!ln) return;
      var lh = parseFloat(getComputedStyle(ln).lineHeight) || 20, padB = parseFloat(getComputedStyle(b).paddingBottom) || 0;
      var avail = term.clientHeight - (bar ? bar.offsetHeight : 0);
      b.style.flex = 'none';
      b.style.height = Math.max(lh, Math.floor((avail - padB) / lh) * lh + padB) + 'px';
    });
  }
  snap();
  window.addEventListener('resize', snap);
  window.addEventListener('load', snap);

  // Replay player: a scrubbable command log. Steps through [data-seq] lines; play runs at 4x the
  // session's own pace (capped), the range scrubs, and a #seq-N hash jumps to a line.
  document.querySelectorAll('[data-player]').forEach(function (el) {
    var lines = Array.prototype.slice.call(el.querySelectorAll('[data-seq]'));
    var range = el.querySelector('input[type=range]');
    var out = el.querySelector('output');
    var btn = el.querySelector('[data-play]');
    var body = el.querySelector('.term__body');
    var n = lines.length, timer = null;
    range.max = String(n);
    function show(k) {
      lines.forEach(function (l, i) { l.hidden = i >= k; });
      range.value = String(k);
      out.textContent = k + ' / ' + n;
      body.scrollTop = body.scrollHeight;
    }
    function stop() { clearTimeout(timer); timer = null; btn.textContent = 'Play'; btn.setAttribute('aria-pressed', 'false'); }
    function tick() {
      var k = Number(range.value);
      if (k >= n) { stop(); return; }
      show(k + 1);
      var gap = Number(lines[k].dataset.gap || 4000) / 4;
      timer = setTimeout(tick, Math.max(350, Math.min(gap, 1400)));
    }
    btn.addEventListener('click', function () {
      if (timer) { stop(); return; }
      if (Number(range.value) >= n) show(0);
      btn.textContent = 'Pause'; btn.setAttribute('aria-pressed', 'true');
      tick();
    });
    range.addEventListener('input', function () { stop(); show(Number(range.value)); });
    show(n);
  });
})();
