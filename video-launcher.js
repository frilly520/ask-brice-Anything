// "Brice Makes It Talk" launcher — reads the current Colab tunnel from video-url.json.
// The tunnel changes on every relaunch, so the URL lives in that one file, not in the code.
(function () {
  var statusEl = null, openBtn = null;

  function setStatus(text, ok) {
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.style.color = ok ? '#00a3ff' : '#9a9a9a';
    }
    if (openBtn) openBtn.disabled = !ok;
  }

  function checkUrl() {
    return fetch('video-url.json', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (cfg) { return cfg && cfg.url ? cfg.url : null; })
      .catch(function () { return null; });
  }

  function openVideo() {
    setStatus('Checking…', false);
    checkUrl().then(function (url) {
      if (url) {
        setStatus('Opening…', true);
        window.open(url, '_blank', 'noopener');
        closeVideoModal();
      } else {
        setStatus('Colab is down right now — tell Lux "relaunch" and this same button works again after.', false);
      }
    });
  }

  function openVideoModal() {
    var m = document.getElementById('makesItTalkModal');
    if (m) m.classList.remove('hidden');
    checkUrl().then(function (url) {
      if (url) setStatus('Live — tap Open to go to the video tool.', true);
      else setStatus('Colab is down right now — tell Lux "relaunch" and this same button works again after.', false);
    });
  }

  function closeVideoModal() {
    var m = document.getElementById('makesItTalkModal');
    if (m) m.classList.add('hidden');
  }

  document.addEventListener('DOMContentLoaded', function () {
    statusEl = document.getElementById('makesItTalkStatus');
    openBtn = document.getElementById('makesItTalkOpenBtn');
    var btn = document.getElementById('makesItTalkBtn');
    if (btn) btn.addEventListener('click', openVideoModal);
    if (openBtn) openBtn.addEventListener('click', openVideo);
    var close = document.getElementById('closeMakesItTalkModal');
    if (close) close.addEventListener('click', closeVideoModal);
    var modal = document.getElementById('makesItTalkModal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeVideoModal(); });
  });
})();
