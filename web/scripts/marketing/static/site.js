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

// The launch film (#film): muted, it starts a second after its section comes into view and pauses when the
// section leaves (a pause by hand stays a pause); the chapters and the track jump to a time; "Tap for sound"
// unmutes it. Under reduced motion nothing starts by itself.
(function () {
  var box = document.querySelector('[data-film]');
  if (!box) return;
  var video = box.querySelector('[data-film-video]');
  var playBtn = box.querySelector('[data-film-play]');
  var soundBtn = box.querySelector('[data-film-sound]');
  var soundLabel = box.querySelector('[data-film-sound-label]');
  var track = box.querySelector('[data-film-track]');
  var fill = box.querySelector('[data-film-fill]');
  var timeEl = box.querySelector('[data-film-time]');
  var chapters = Array.prototype.slice.call(box.querySelectorAll('.film__chapter'));
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var held = false; // paused by hand: scrolling back does not restart it
  var timer = 0;
  var section = document.getElementById('film');

  function stamp(t) { t = Math.max(0, Math.floor(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }
  function total() { return video.duration && isFinite(video.duration) ? video.duration : 30; }
  function play() { var p = video.play(); if (p && p.catch) p.catch(function () { /* the browser refused autoplay: the play button waits */ }); }

  function paint() {
    var t = video.currentTime, d = total();
    fill.style.transform = 'scaleX(' + Math.min(1, t / d) + ')';
    var label = stamp(t) + ' / ' + stamp(d);
    if (timeEl.textContent !== label) timeEl.textContent = label;
    track.setAttribute('aria-valuenow', String(Math.round(t)));
    track.setAttribute('aria-valuetext', stamp(t) + ' of ' + stamp(d));
    chapters.forEach(function (c) {
      var a = parseFloat(c.dataset.t), b = parseFloat(c.dataset.end), on = t >= a && t < b;
      c.classList.toggle('is-on', on);
      if (on) c.setAttribute('aria-current', 'true'); else c.removeAttribute('aria-current');
      c.style.setProperty('--p', on ? String((t - a) / (b - a)) : t >= b ? '1' : '0');
    });
  }
  function state() {
    var playing = !video.paused && !video.ended;
    box.classList.toggle('is-playing', playing);
    playBtn.setAttribute('aria-label', playing ? 'Pause the film' : video.ended ? 'Play the film again' : 'Play the film');
  }
  function seek(t) { video.currentTime = Math.max(0, Math.min(total() - 0.05, t)); paint(); }

  // timeupdate fires only about four times a second, so while the film plays the bars are drawn every frame
  // (timeupdate still paints a seek made while it is paused)
  var raf = 0;
  function frame() { paint(); raf = !video.paused && !video.ended ? requestAnimationFrame(frame) : 0; }
  video.addEventListener('timeupdate', function () { if (!raf) paint(); });
  video.addEventListener('loadedmetadata', paint);
  video.addEventListener('play', function () { if (!raf) raf = requestAnimationFrame(frame); });
  ['play', 'pause', 'ended'].forEach(function (e) { video.addEventListener(e, state); });

  playBtn.addEventListener('click', function () {
    if (video.paused || video.ended) { held = false; if (video.ended) seek(0); play(); }
    else { held = true; video.pause(); }
  });
  soundBtn.addEventListener('click', function () {
    video.muted = !video.muted;
    soundBtn.setAttribute('aria-pressed', String(!video.muted));
    soundLabel.textContent = video.muted ? 'Tap for sound' : 'Sound on';
    box.classList.toggle('is-loud', !video.muted);
    if (!video.muted && video.paused) { held = false; play(); }
  });
  chapters.forEach(function (c) {
    c.addEventListener('click', function () { held = false; seek(parseFloat(c.dataset.t)); play(); });
  });
  function fromPointer(e) { var r = track.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * total(); }
  track.addEventListener('pointerdown', function (e) {
    track.setPointerCapture(e.pointerId); seek(fromPointer(e));
    function move(ev) { seek(fromPointer(ev)); }
    function up() { track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); }
    track.addEventListener('pointermove', move); track.addEventListener('pointerup', up);
  });
  track.addEventListener('keydown', function (e) {
    var k = e.key, t = video.currentTime;
    if (k === 'ArrowRight' || k === 'ArrowUp') seek(t + 5);
    else if (k === 'ArrowLeft' || k === 'ArrowDown') seek(t - 5);
    else if (k === 'Home') seek(0);
    else if (k === 'End') seek(total());
    else return;
    e.preventDefault();
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      var e = entries[0];
      clearTimeout(timer);
      if (e.isIntersecting) {
        if (!reduced && !held && video.paused && !video.ended) timer = setTimeout(play, 1000);
      } else if (!video.paused) video.pause();
    }, { threshold: 0.5 }).observe(section);
  }
  paint(); state();
})();
