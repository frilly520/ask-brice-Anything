// "Brice Makes It Talk" — in-app Photo to Video tool.
// The user never leaves the app: the form below lives in
// the modal, and Generate talks to the Colab/Gradio backend
// through the Vercel proxies in api/ (the tunnel blocks
// direct browser/datacenter calls with Cloudflare 403):
//   POST /api/video-submit  (photo upload + queue the job)
//   GET  /api/video-status  (check=1 for live check;
//                             session_hash=... to poll a job)
//   GET  /api/video-file    (stream the finished video back)
// Long renders (5-30+ min) are handled by polling every
// 10 seconds - never one long request. If the backend is
// down or unreachable, the section says so plainly and
// tells the user to send "relaunch" in chat - no
// submission is ever faked.
// Voice presets are the tool's Bark presets: Female
// v2/en_speaker_9 is the default, plus v2/en_speaker_0-8.
// Black + electric blue (#00a3ff) only, existing fonts.
// Generate stays disabled while a job is running, so the
// keep-warm status refresh cannot re-enable it mid-render
// and a second click cannot queue a duplicate job.
(function () {
  var statusEl = null, openBtn = null, generateBtn = null;
  var jobStatusEl = null, resultEl = null, resultVideo = null, downloadLink = null;
  var backendLive = false, backendUrl = null;
  var pollTimer = null, warmTimer = null, jobStart = 0, jobRunning = false;

  var VOICES = [
    ['v2/en_speaker_9', 'Female - v2/en_speaker_9'],
    ['v2/en_speaker_0', 'v2/en_speaker_0'],
    ['v2/en_speaker_1', 'v2/en_speaker_1'],
    ['v2/en_speaker_2', 'v2/en_speaker_2'],
    ['v2/en_speaker_3', 'v2/en_speaker_3'],
    ['v2/en_speaker_4', 'v2/en_speaker_4'],
    ['v2/en_speaker_5', 'v2/en_speaker_5'],
    ['v2/en_speaker_6', 'v2/en_speaker_6'],
    ['v2/en_speaker_7', 'v2/en_speaker_7'],
    ['v2/en_speaker_8', 'v2/en_speaker_8']
  ];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function setStatus(text, ok) {
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.style.color = ok ? '#00a3ff' : '#9a9a9a';
    }
    if (openBtn) openBtn.disabled = !ok;
    if (generateBtn) generateBtn.disabled = !ok || jobRunning;
  }

  function setJob(text) {
    if (jobStatusEl) jobStatusEl.textContent = text;
  }

  function checkUrl() {
    return fetch('video-url.json', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (cfg) { return cfg && cfg.url ? cfg.url : null; })
      .catch(function () { return null; });
  }

  // Lightweight live check through the proxy. Returns true
  // when the backend answers /gradio_api/info.
  function checkBackend() {
    return fetch('/api/video-status?check=1', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.live) { backendLive = true; return true; }
        backendLive = false;
        if (d && d.status === 'blocked') {
          setStatus('The video backend is blocking this connection right now - tell Lux "relaunch" or open the video tool directly.', false);
        } else {
          setStatus('Colab is down right now - tell Lux "relaunch" and this same button works again after.', false);
        }
        return false;
      })
      .catch(function () {
        // Proxy not reachable (e.g. not deployed yet): fall
        // back to the configured URL only, honestly.
        return checkUrl().then(function (url) {
          backendUrl = url;
          if (!url) {
            backendLive = false;
            setStatus('Colab is down right now - tell Lux "relaunch" and this same button works again after.', false);
            return false;
          }
          backendLive = true;
          setStatus('Live - the video tool is configured. Generate will check the backend when you submit.', true);
          return true;
        });
      });
  }

  function refreshStatus() {
    setStatus('Checking...', false);
    checkBackend().then(function (live) {
      if (live) setStatus('Live - ready to generate.', true);
    });
  }

  function openVideo() {
    setStatus('Checking...', false);
    checkUrl().then(function (url) {
      if (url) {
        setStatus('Opening...', true);
        window.open(url, '_blank', 'noopener');
        closeVideoModal();
      } else {
        setStatus('Colab is down right now - tell Lux "relaunch" and this same button works again after.', false);
      }
    });
  }

  function openVideoModal() {
    var m = document.getElementById('makesItTalkModal');
    if (m) m.classList.remove('hidden');
    refreshStatus();
    stopWarm();
    // Keep-warm ping while the section is open: a light
    // backend check every 4 minutes so the free Colab
    // session is less likely to idle out mid-render.
    warmTimer = setInterval(function () {
      checkBackend().then(function (live) {
        if (live) setStatus('Live - ready to generate.', true);
      });
    }, 4 * 60 * 1000);
  }

  function closeVideoModal() {
    var m = document.getElementById('makesItTalkModal');
    if (m) m.classList.add('hidden');
    stopWarm();
    stopPoll();
  }

  function stopWarm() { if (warmTimer) { clearInterval(warmTimer); warmTimer = null; } }
  function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('Could not read the photo.')); };
      r.readAsDataURL(file);
    });
  }

  function elapsedText() {
    var s = Math.floor((Date.now() - jobStart) / 1000);
    var m = Math.floor(s / 60);
    return m > 0 ? m + ' min ' + (s % 60) + 's' : s + 's';
  }

  function pollJob(sessionHash, eventId) {
    stopPoll();
    pollTimer = setInterval(function () {
      var q = '/api/video-status?session_hash=' + encodeURIComponent(sessionHash);
      if (eventId) q += '&event_id=' + encodeURIComponent(eventId);
      fetch(q, { cache: 'no-store' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d) return;
          if (d.status === 'complete' && d.videoPath) {
            stopPoll();
            jobRunning = false;
            var src = '/api/video-file?path=' + encodeURIComponent(d.videoPath);
            if (resultVideo) { resultVideo.src = src; resultVideo.load(); }
            if (downloadLink) { downloadLink.href = src; downloadLink.download = 'brice-makes-it-talk.mp4'; }
            if (resultEl) resultEl.classList.remove('hidden');
            setJob('Done - your video is ready below.');
            if (generateBtn) generateBtn.disabled = false;
          } else if (d.status === 'error') {
            stopPoll();
            jobRunning = false;
            setJob('The video job failed on the backend: ' + (d.message || 'unknown error') + ' Try again, or tell Lux "relaunch".');
            if (generateBtn) generateBtn.disabled = false;
          } else if (d.status === 'down' || d.status === 'blocked') {
            stopPoll();
            jobRunning = false;
            setJob(d.message || 'Video backend is down right now - tell Lux "relaunch" and try again after.');
            if (generateBtn) generateBtn.disabled = false;
          } else if (d.status === 'processing') {
            setJob('Rendering... ' + elapsedText() + ' elapsed. Renders can take 5-30+ minutes - keep this open, it keeps checking.');
          } else {
            setJob('Queued... ' + elapsedText() + ' elapsed. Renders can take 5-30+ minutes - keep this open, it keeps checking.');
          }
        })
        .catch(function () {
          setJob('Still rendering... ' + elapsedText() + ' elapsed. (Status check failed just now - retrying.)');
        });
    }, 10000);
  }

  function onGenerate(e) {
    if (e) e.preventDefault();
    if (jobRunning) return;
    if (!backendLive) {
      setJob('The video backend is not live - tell Lux "relaunch" and try again after. Nothing was submitted.');
      return;
    }
    var photo = document.getElementById('videoPhoto');
    var prompt = document.getElementById('videoPrompt');
    var frames = document.getElementById('videoFrames');
    var seed = document.getElementById('videoSeed');
    var neg = document.getElementById('videoNegativePrompt');
    var speech = document.getElementById('videoSpeech');
    var voice = document.getElementById('videoVoice');
    if (!photo || !photo.files || !photo.files[0]) { setJob('Choose a photo first.'); return; }
    if (!prompt || !prompt.value.trim()) { setJob('Add a prompt describing the motion first.'); return; }
    if (generateBtn) generateBtn.disabled = true;
    if (resultEl) resultEl.classList.add('hidden');
    setJob('Uploading your photo...');
    var file = photo.files[0];
    readFileAsDataUrl(file).then(function (dataUrl) {
      return fetch('/api/video-submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          photoDataUrl: dataUrl,
          photoName: file.name,
          prompt: prompt.value.trim(),
          frames: frames ? parseInt(frames.value, 10) : 81,
          seed: seed && seed.value !== '' ? parseInt(seed.value, 10) : 42,
          negativePrompt: neg ? neg.value : '',
          speechText: speech ? speech.value : '',
          voice: voice ? voice.value : 'v2/en_speaker_9'
        })
      });
    }).then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.ok) {
          var msg = (d && d.error && d.error.message) || 'The video backend refused the job.';
          setJob(msg + ' Nothing was submitted as a render.');
          jobRunning = false;
          if (generateBtn) generateBtn.disabled = false;
          return;
        }
        jobStart = Date.now();
        jobRunning = true;
        setJob('Job accepted - queued on the backend. Checking for your video...');
        pollJob(d.sessionHash, d.eventId);
      })
      .catch(function (err) {
        setJob('Could not reach the video backend: ' + (err && err.message ? err.message : 'network error') + ' Tell Lux "relaunch" and try again. Nothing was submitted.');
        jobRunning = false;
        if (generateBtn) generateBtn.disabled = false;
      });
  }

  function buildForm() {
    var body = document.querySelector('#makesItTalkModal .modalBody');
    if (!body || document.getElementById('makesItTalkForm')) return;
    var footer = body.querySelector('.modalActionsFooter');
    var form = el('form', 'videoForm');
    form.id = 'makesItTalkForm';

    var photoGroup = el('div', 'settingGroup');
    photoGroup.appendChild(el('label', null, 'PHOTO'));
    var photo = el('input', 'textInput');
    photo.id = 'videoPhoto'; photo.type = 'file'; photo.accept = 'image/*'; photo.required = true;
    photoGroup.appendChild(photo);
    form.appendChild(photoGroup);

    var promptGroup = el('div', 'settingGroup');
    promptGroup.appendChild(el('label', null, 'PROMPT'));
    var prompt = el('textarea', 'textInput');
    prompt.id = 'videoPrompt'; prompt.rows = 3;
    prompt.placeholder = 'Describe the motion - e.g. The man smiles and nods while talking.';
    prompt.required = true;
    promptGroup.appendChild(prompt);
    form.appendChild(promptGroup);

    var row = el('div', 'videoFormRow');
    var framesGroup = el('div', 'settingGroup');
    framesGroup.appendChild(el('label', null, 'FRAMES'));
    var frames = el('input', 'textInput');
    frames.id = 'videoFrames'; frames.type = 'number'; frames.value = '81'; frames.min = '1'; frames.max = '161';
    framesGroup.appendChild(frames);
    row.appendChild(framesGroup);
    var seedGroup = el('div', 'settingGroup');
    seedGroup.appendChild(el('label', null, 'SEED'));
    var seed = el('input', 'textInput');
    seed.id = 'videoSeed'; seed.type = 'number'; seed.value = '42';
    seedGroup.appendChild(seed);
    row.appendChild(seedGroup);
    form.appendChild(row);

    var negGroup = el('div', 'settingGroup');
    negGroup.appendChild(el('label', null, 'NEGATIVE PROMPT (OPTIONAL)'));
    var neg = el('textarea', 'textInput');
    neg.id = 'videoNegativePrompt'; neg.rows = 2;
    neg.placeholder = 'blurry, low quality, distorted face';
    negGroup.appendChild(neg);
    form.appendChild(negGroup);

    var speechGroup = el('div', 'settingGroup');
    speechGroup.appendChild(el('label', null, 'SPEECH TEXT (OPTIONAL)'));
    var speech = el('textarea', 'textInput');
    speech.id = 'videoSpeech'; speech.rows = 2;
    speech.placeholder = 'What they should say, out loud.';
    speechGroup.appendChild(speech);
    form.appendChild(speechGroup);

    var voiceGroup = el('div', 'settingGroup');
    voiceGroup.appendChild(el('label', null, 'VOICE'));
    var voice = el('select', 'textInput');
    voice.id = 'videoVoice';
    VOICES.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v[0]; o.textContent = v[1];
      voice.appendChild(o);
    });
    voiceGroup.appendChild(voice);
    form.appendChild(voiceGroup);

    generateBtn = el('button', 'primarySaveButton');
    generateBtn.id = 'videoGenerateBtn';
    generateBtn.type = 'submit';
    generateBtn.textContent = 'Generate Video';
    generateBtn.disabled = true;
    form.appendChild(generateBtn);

    jobStatusEl = el('p', 'settingSubtext');
    jobStatusEl.id = 'videoJobStatus';
    form.appendChild(jobStatusEl);

    resultEl = el('div', 'videoResult hidden');
    resultEl.id = 'videoResult';
    resultVideo = el('video');
    resultVideo.id = 'videoResultVideo';
    resultVideo.controls = true;
    resultVideo.playsInline = true;
    resultEl.appendChild(resultVideo);
    downloadLink = el('a', 'videoDownloadLink', 'Download video');
    downloadLink.id = 'videoDownloadLink';
    resultEl.appendChild(downloadLink);
    form.appendChild(resultEl);

    form.addEventListener('submit', onGenerate);
    if (footer) body.insertBefore(form, footer);
    else body.appendChild(form);
  }

  document.addEventListener('DOMContentLoaded', function () {
    statusEl = document.getElementById('makesItTalkStatus');
    openBtn = document.getElementById('makesItTalkOpenBtn');
    buildForm();
    var btn = document.getElementById('makesItTalkBtn');
    if (btn) btn.addEventListener('click', openVideoModal);
    var menuItem = document.getElementById('menuMakesItTalk');
    if (menuItem) menuItem.addEventListener('click', function () {
        var menu = document.getElementById('plusPopupMenu');
        if (menu) menu.classList.add('hidden');
        openVideoModal();
    });
    if (openBtn) openBtn.addEventListener('click', openVideo);
    var close = document.getElementById('closeMakesItTalkModal');
    if (close) close.addEventListener('click', closeVideoModal);
    var modal = document.getElementById('makesItTalkModal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeVideoModal(); });
  });
})();
