/* =====================================================
   ASK BRICE - LIVE TALK (GEMINI LIVE VOICE + AVATAR)
   Realtime voice conversation: the browser mints a
   short-lived ephemeral token via /api/live-token (the
   real GEMINI_API_KEY never reaches the client), then
   talks directly to the Gemini Live API over WebSocket.
   Mic up: 16 kHz PCM16. Model voice down: 24 kHz PCM16.
   Loaded after script.js - reuses its persona builder
   (buildEffectiveSystemInstruction) and userSettings.
===================================================== */

(function () {
    "use strict";

    const LIVE_WS_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
    const VOICE_STORAGE_KEY = "askbrice_live_voice";
    const SIMLI_KEY_STORAGE_KEY = "askbrice_simli_key";
    const SIMLI_FACE_STORAGE_KEY = "askbrice_simli_face";
    const SIMLI_ON_STORAGE_KEY = "askbrice_simli_on";
    const SIMLI_DEFAULT_FACE = "14c60d62-6ebf-424d-b626-1f4f91c33b04";
    let simliClient = null;
    let simliActive = false;
    let simliStarting = false;
    let simliSpeakUntil = 0;
    let simliRms = 0;
    let simliByteBuf = new Uint8Array(0);

    let avatarRig = null;   // layered canvas rig from avatar-rig.js

    /* ---------------- DOM refs ---------------- */
    const $ = (id) => document.getElementById(id);
    const els = {};

    /* ---------------- Live session state ---------------- */
    let ws = null;
    let micStream = null;
    let micContext = null;
    let micWorkletNode = null;
    let micAnalyser = null;
    let playContext = null;
    let playAnalyser = null;
    let playGain = null;
    let nextPlayTime = 0;
    let scheduledSources = [];
    let callActive = false;
    let modelSpeaking = false;
    let micLevel = 0;
    let loudMicSince = 0;
    let rafId = null;

    function setStatus(text, mode) {
        if (!els.liveStatus) return;
        els.liveStatus.textContent = text;
        if (els.liveStatusDot) {
            els.liveStatusDot.className = "liveStatusDot" + (mode ? " " + mode : "");
        }
    }

    /* =====================================================
       AVATAR — layered canvas rig (avatar-rig.js)
       Base portrait + blink + viseme mouth, drawn from
       the playback analyser in the animation loop below.
    ===================================================== */
    function renderAvatar() {
        if (avatarRig) avatarRig.render();
    }

    /* ---------------- Avatar animation loop ---------------- */
    const timeBuf = new Uint8Array(1024);
    const freqBuf = new Uint8Array(512);
    function analyserRms(analyser) {
        if (!analyser) return 0;
        const buf = timeBuf.subarray(0, analyser.fftSize);
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
        }
        return Math.sqrt(sum / buf.length);
    }

    // Mean energy in a Hz band, 0..1. Mid = vowel body,
    // high = sibilants ("s"/"sh") that spread the mouth wide.
    function bandEnergy(analyser, loHz, hiHz) {
        if (!analyser) return 0;
        const bins = freqBuf.subarray(0, analyser.frequencyBinCount);
        analyser.getByteFrequencyData(bins);
        const binHz = analyser.context.sampleRate / analyser.fftSize;
        const lo = Math.max(1, Math.floor(loHz / binHz));
        const hi = Math.min(bins.length - 1, Math.ceil(hiHz / binHz));
        if (hi <= lo) return 0;
        let sum = 0;
        for (let i = lo; i <= hi; i++) sum += bins[i];
        return sum / ((hi - lo + 1) * 255);
    }

    function animationLoop() {
        rafId = requestAnimationFrame(animationLoop);
        let outRms = analyserRms(playAnalyser);
        micLevel = analyserRms(micAnalyser);
        modelSpeaking = callActive && (outRms > 0.016 || (simliActive && Date.now() < simliSpeakUntil));
        if (simliActive) outRms = Math.max(outRms, modelSpeaking ? simliRms : 0);

        if (avatarRig && !simliActive) {
            avatarRig.draw(performance.now(), {
                speaking: modelSpeaking,
                listening: callActive && !modelSpeaking,
                rms: outRms,
                mid: bandEnergy(playAnalyser, 250, 1400),
                high: bandEnergy(playAnalyser, 2800, 8000)
            });
        }
        if (callActive) setStatusThrottled(modelSpeaking ? "Speaking" : "Listening");

        // Local barge-in: user talks loudly over the model -> cut playback.
        if (callActive && scheduledSources.length && micLevel > 0.09) {
            if (!loudMicSince) loudMicSince = Date.now();
            if (Date.now() - loudMicSince > 150) { flushPlayback(); loudMicSince = 0; }
        } else {
            loudMicSince = 0;
        }
    }

    let lastStatusText = "";
    let lastStatusAt = 0;
    function setStatusThrottled(text) {
        const now = Date.now();
        if (text !== lastStatusText && now - lastStatusAt > 250) {
            lastStatusText = text;
            lastStatusAt = now;
            setStatus(text, text === "Speaking" ? "speaking" : "listening");
        }
    }

    /* =====================================================
       AUDIO PLAYBACK (24 kHz PCM16 from the model)
    ===================================================== */
    function ensurePlayContext() {
        if (playContext) return;
        playContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 });
        playAnalyser = playContext.createAnalyser();
        playAnalyser.fftSize = 1024;
        playAnalyser.smoothingTimeConstant = 0.12;  // fast: mouth must track syllables, not lag them
        playGain = playContext.createGain();
        playGain.gain.value = 1;
        playAnalyser.connect(playGain);
        playGain.connect(playContext.destination);
        nextPlayTime = playContext.currentTime;
    }

    function playPcmChunk(base64) {
        ensurePlayContext();
        if (playContext.state === "suspended") playContext.resume();
        const raw = atob(base64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
        if (!samples.length) return;
        if (simliActive) { feedSimli(samples); return; }
        const buffer = playContext.createBuffer(1, samples.length, 24000);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) data[i] = samples[i] / 32768;
        const src = playContext.createBufferSource();
        src.buffer = buffer;
        src.connect(playAnalyser);
        const startAt = Math.max(nextPlayTime, playContext.currentTime + 0.02);
        src.start(startAt);
        nextPlayTime = startAt + buffer.duration;
        scheduledSources.push(src);
        src.onended = () => { scheduledSources = scheduledSources.filter((s) => s !== src); };
    }

    function flushPlayback() {
        if (simliClient) { try { simliClient.ClearBuffer(); } catch (e) {} simliByteBuf = new Uint8Array(0); simliSpeakUntil = 0; }
        scheduledSources.forEach((s) => { try { s.stop(); } catch (e) {} });
        scheduledSources = [];
        if (playContext) nextPlayTime = playContext.currentTime;
    }

    /* =====================================================
       MIC CAPTURE (16 kHz PCM16 to the model)
    ===================================================== */
    const WORKLET_CODE = `
        class BriceMic extends AudioWorkletProcessor {
            constructor() {
                super();
                this.buf = [];
                this.target = 16000;
                this.ratio = sampleRate / this.target;
                this.acc = 0;
            }
            process(inputs) {
                const ch = inputs[0] && inputs[0][0];
                if (!ch) return true;
                for (let i = 0; i < ch.length; i++) {
                    this.acc += 1;
                    if (this.acc >= this.ratio) {
                        this.acc -= this.ratio;
                        let v = Math.max(-1, Math.min(1, ch[i]));
                        this.buf.push(v < 0 ? v * 32768 : v * 32767);
                        if (this.buf.length >= 1600) {
                            this.port.postMessage(new Int16Array(this.buf));
                            this.buf = [];
                        }
                    }
                }
                return true;
            }
        }
        registerProcessor("brice-mic", BriceMic);
    `;

    function int16ToBase64(int16) {
        const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
        let bin = "";
        const CHUNK = 8192;
        for (let i = 0; i < bytes.length; i += CHUNK) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
        }
        return btoa(bin);
    }

    async function startMic() {
        micStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        micContext = new (window.AudioContext || window.webkitAudioContext)();
        const source = micContext.createMediaStreamSource(micStream);
        micAnalyser = micContext.createAnalyser();
        micAnalyser.fftSize = 512;
        micAnalyser.smoothingTimeConstant = 0.3;
        source.connect(micAnalyser);
        const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
        await micContext.audioWorklet.addModule(URL.createObjectURL(blob));
        micWorkletNode = new AudioWorkletNode(micContext, "brice-mic");
        micWorkletNode.port.onmessage = (ev) => {
            if (!ws || ws.readyState !== WebSocket.OPEN) return;
            ws.send(JSON.stringify({
                realtimeInput: {
                    audio: { data: int16ToBase64(ev.data), mimeType: "audio/pcm;rate=16000" }
                }
            }));
        };
        source.connect(micWorkletNode);
        // Worklet needs a destination path to keep processing on some browsers.
        const mute = micContext.createGain();
        mute.gain.value = 0;
        micWorkletNode.connect(mute);
        mute.connect(micContext.destination);
    }

    function stopMic() {
        try { if (micWorkletNode) micWorkletNode.port.onmessage = null; } catch (e) {}
        if (micStream) micStream.getTracks().forEach((t) => t.stop());
        if (micContext) micContext.close().catch(() => {});
        micStream = null; micContext = null; micWorkletNode = null; micAnalyser = null;
    }

    /* =====================================================
       PERSONA (reuse script.js composition)
    ===================================================== */
    function composedSystemInstruction() {
        let base = "";
        try {
            if (typeof buildEffectiveSystemInstruction === "function") base = buildEffectiveSystemInstruction();
        } catch (e) { /* fall through */ }
        if (!base) {
            try {
                const s = JSON.parse(localStorage.getItem("askBriceWebSettings") || "{}");
                base = "You are Brice, a no-nonsense AI assistant and bullshit detector.";
                if (s.customSystemInstructions) base += "\n\nAdditional user personalization instructions: " + s.customSystemInstructions;
            } catch (e) {
                base = "You are Brice, a no-nonsense AI assistant and bullshit detector.";
            }
        }
        return base + "\n\nYou are now in a live voice conversation. Speak naturally out loud: keep answers tight and conversational, no markdown, no bullet lists, no spelling out formatting.";
    }

    function currentCustomApiKey() {
        try {
            if (typeof userSettings !== "undefined" && userSettings && userSettings.customApiKey) return userSettings.customApiKey;
        } catch (e) {}
        try {
            const s = JSON.parse(localStorage.getItem("askBriceWebSettings") || "{}");
            return s.customApiKey || "";
        } catch (e) { return ""; }
    }

    /* =====================================================
       SIMLI — REAL LIP-SYNC VIDEO (optional)
       When enabled and a Simli key is available, the model's
       voice audio is rerouted: instead of playing locally it
       is resampled 24k -> 16k and sent to Simli, which plays
       it back through the avatar video in sync with the lips.
       Any failure falls back to the local canvas avatar + local audio.
    ===================================================== */
    function simliEnabled() {
        const t = $("simliToggle");
        if (t) return t.checked;
        try { return localStorage.getItem(SIMLI_ON_STORAGE_KEY) !== "0"; } catch (e) { return true; }
    }
    function currentSimliKey() {
        const inp = $("simliKeyInput");
        if (inp && inp.value.trim()) return inp.value.trim();
        try { return localStorage.getItem(SIMLI_KEY_STORAGE_KEY) || ""; } catch (e) { return ""; }
    }
    function currentSimliFace() {
        const inp = $("simliFaceInput");
        if (inp && inp.value.trim()) return inp.value.trim();
        try { return localStorage.getItem(SIMLI_FACE_STORAGE_KEY) || SIMLI_DEFAULT_FACE; } catch (e) { return SIMLI_DEFAULT_FACE; }
    }
    function setSimliStatus(text) {
        const el = $("simliStatus");
        if (el) el.textContent = text || "";
    }

    async function startSimli() {
        if (simliActive || simliStarting || !simliEnabled()) return;
        if (!currentSimliKey()) {
            // No key explicitly configured: never make the local
            // avatar wait on a Simli token round-trip that cannot succeed.
            setSimliStatus("Local canvas avatar — no Simli key set, zero startup wait. Add a free Simli key for real lip-sync video.");
            return;
        }
        const videoEl = $("simliVideo"), audioEl = $("simliAudio");
        if (!videoEl || !audioEl) return;
        simliStarting = true;
        setSimliStatus("Connecting to Simli…");
        try {
            const resp = await fetch("/api/simli-token", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ apiKey: currentSimliKey(), faceId: currentSimliFace() })
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data || !data.session_token) {
                throw new Error((data && data.error && data.error.message) || "No Simli session token");
            }
            const mod = await import("https://cdn.jsdelivr.net/npm/simli-client/+esm");
            const client = new mod.SimliClient(data.session_token, videoEl, audioEl, null, mod.LogLevel.WARN);
            client.on("stop", () => { simliActive = false; showSimliVideo(false); });
            await client.start();
            simliClient = client;
            simliActive = true;
            showSimliVideo(true);
            setSimliStatus("Lip-sync live — real mouth movement.");
        } catch (err) {
            simliActive = false;
            showSimliVideo(false);
            setSimliStatus("Simli couldn't start (" + err.message + ") — using the local canvas avatar for this call.");
        } finally {
            simliStarting = false;
        }
    }

    function showSimliVideo(on) {
        const wrap = $("simliWrap");
        if (wrap) wrap.classList.toggle("hidden", !on);
        if (els.avatarStage) els.avatarStage.style.display = on ? "none" : "";
    }

    async function stopSimli() {
        simliActive = false;
        simliByteBuf = new Uint8Array(0);
        if (simliClient) {
            const c = simliClient;
            simliClient = null;
            try { await c.stop(); } catch (e) {}
        }
        showSimliVideo(false);
    }

    // Resample Int16 24kHz -> 16kHz and stream to Simli in ~6KB chunks.
    function feedSimli(samples24k) {
        if (!simliActive || !simliClient) return;
        let sum = 0;
        for (let i = 0; i < samples24k.length; i++) { const v = samples24k[i] / 32768; sum += v * v; }
        simliRms = Math.sqrt(sum / samples24k.length);
        simliSpeakUntil = Date.now() + (samples24k.length / 24000) * 1000 + 450;

        const ratio = 24000 / 16000;
        const outLen = Math.floor(samples24k.length / ratio);
        const out = new Int16Array(outLen);
        for (let i = 0; i < outLen; i++) {
            const pos = i * ratio;
            const idx = Math.floor(pos);
            const frac = pos - idx;
            const a = samples24k[idx];
            const b = samples24k[Math.min(idx + 1, samples24k.length - 1)];
            out[i] = Math.round(a + (b - a) * frac);
        }
        const outBytes = new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
        const merged = new Uint8Array(simliByteBuf.length + outBytes.length);
        merged.set(simliByteBuf); merged.set(outBytes, simliByteBuf.length);
        simliByteBuf = merged;
        while (simliByteBuf.length >= 6000) {
            const chunk = simliByteBuf.slice(0, 6000);
            simliByteBuf = simliByteBuf.slice(6000);
            try { simliClient.sendAudioData(chunk); } catch (e) { break; }
        }
    }

    /* =====================================================
       CALL FLOW
    ===================================================== */
    async function startCall() {
        if (callActive) return;
        renderAvatar();  // local rig is on screen at 0ms, before token/mic/Simli
        if (!rafId) animationLoop();
        const voice = (els.liveVoiceSelect && els.liveVoiceSelect.value) || "Charon";
        try { localStorage.setItem(VOICE_STORAGE_KEY, voice); } catch (e) {}
        setStatus("Connecting…", "connecting");
        els.liveStartBtn.disabled = true;

        let tokenData;
        try {
            const resp = await fetch("/api/live-token", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ voiceName: voice, customApiKey: currentCustomApiKey() })
            });
            tokenData = await resp.json().catch(() => ({}));
            if (!resp.ok || !tokenData.token) {
                throw new Error(tokenData.error?.message || "Token request failed. Check your Gemini API key in Settings.");
            }
        } catch (err) {
            setStatus("Couldn't start: " + err.message, "error");
            els.liveStartBtn.disabled = false;
            return;
        }

        try {
            await startMic();
        } catch (err) {
            setStatus("Microphone blocked. Allow mic access for this site, then hit Start Call again.", "error");
            els.liveStartBtn.disabled = false;
            return;
        }

        ensurePlayContext();
        const model = tokenData.model || "gemini-3.8-live";
        ws = new WebSocket(`${LIVE_WS_BASE}?access_token=${encodeURIComponent(tokenData.token)}`);

        ws.onopen = () => {
            ws.send(JSON.stringify({
                setup: {
                    model: `models/${model}`,
                    generationConfig: {
                        responseModalities: ["AUDIO"],
                        speechConfig: {
                            voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }
                        }
                    },
                    systemInstruction: { parts: [{ text: composedSystemInstruction() }] },
                    sessionResumption: {}
                }
            }));
            callActive = true;
            startSimli();
            els.liveEndBtn.disabled = false;
            setStatus("Listening", "listening");
        };

        ws.onmessage = async (event) => {
            let msg;
            try {
                const text = event.data instanceof Blob ? await event.data.text() : event.data;
                msg = JSON.parse(text);
            } catch (e) { return; }

            const sc = msg.serverContent;
            if (sc) {
                if (sc.interrupted) { flushPlayback(); return; }
                const parts = (sc.modelTurn && sc.modelTurn.parts) || [];
                for (const part of parts) {
                    const inline = part.inlineData || part.inline_data;
                    if (inline && inline.data) playPcmChunk(inline.data);
                }
            }
            if (msg.setupComplete) setStatus("Listening", "listening");
        };

        ws.onerror = () => {
            if (callActive) setStatus("Connection hit a problem. Hit End Call and try again.", "error");
        };

        ws.onclose = () => {
            const wasActive = callActive;
            cleanupCall();
            if (wasActive) setStatus("Ended", "");
        };
    }

    function cleanupCall() {
        callActive = false;
        stopSimli();
        flushPlayback();
        stopMic();
        if (ws) { try { ws.close(); } catch (e) {} ws = null; }
        if (els.liveStartBtn) els.liveStartBtn.disabled = false;
        if (els.liveEndBtn) els.liveEndBtn.disabled = true;
    }

    function endCall() {
        cleanupCall();
        setStatus("Ended", "");
    }

    /* =====================================================
       CUSTOMIZER UI — owned by the avatar rig
    ===================================================== */
    function bindCustomizer() {
        if (avatarRig) avatarRig.bindControls();
    }

    /* =====================================================
       VOICE PREVIEW — plays a short sample line in the
       selected voice via /api/voice-preview (Gemini TTS),
       so a voice can be heard before starting a call.
    ===================================================== */
    let previewAudio = null;
    function pcmToWavUrl(base64, sampleRate) {
        const raw = atob(base64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        const wav = new ArrayBuffer(44 + bytes.length);
        const v = new DataView(wav);
        const wstr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
        wstr(0, "RIFF"); v.setUint32(4, 36 + bytes.length, true); wstr(8, "WAVEfmt ");
        v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
        v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
        v.setUint16(32, 2, true); v.setUint16(34, 16, true); wstr(36, "data");
        v.setUint32(40, bytes.length, true);
        new Uint8Array(wav, 44).set(bytes);
        return URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
    }

    async function previewVoice() {
        const btn = els.voicePreviewBtn, status = els.voicePreviewStatus;
        const voice = (els.liveVoiceSelect && els.liveVoiceSelect.value) || "Charon";
        if (previewAudio) { try { previewAudio.pause(); } catch (e) {} previewAudio = null; }
        if (btn) { btn.disabled = true; btn.textContent = "⏳ Loading…"; }
        if (status) status.textContent = "";
        try {
            const resp = await fetch("/api/voice-preview", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ voiceName: voice, customApiKey: currentCustomApiKey() })
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data || !data.audio) {
                throw new Error((data && data.error && data.error.message) || "Preview failed");
            }
            previewAudio = new Audio(pcmToWavUrl(data.audio, data.sampleRate || 24000));
            previewAudio.play();
            if (status) status.textContent = "Playing " + voice + "…";
            previewAudio.onended = () => { if (status) status.textContent = ""; };
        } catch (err) {
            if (status) status.textContent = "Preview failed: " + err.message;
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = "▶ Preview Voice"; }
        }
    }

    /* =====================================================
       INIT
    ===================================================== */
    function init() {
        [
            "liveModal", "liveStatus", "liveStatusDot", "liveStartBtn", "liveEndBtn",
            "liveVoiceSelect", "voicePreviewBtn", "voicePreviewStatus", "avatarStage",
            "simliToggle", "simliKeyInput", "simliFaceInput", "simliStatus", "simliVideo", "simliAudio", "simliWrap"
        ].forEach((id) => { els[id] = $(id); });

        const openBtn = $("liveTalkBtn");
        const closeBtn = $("closeLiveModal");
        if (!openBtn || !els.liveModal) return;

        const savedVoice = (() => { try { return localStorage.getItem(VOICE_STORAGE_KEY); } catch (e) { return null; } })();
        if (savedVoice && els.liveVoiceSelect) els.liveVoiceSelect.value = savedVoice;

        openBtn.addEventListener("click", () => {
            els.liveModal.classList.remove("hidden");
            renderAvatar();
            if (!rafId) animationLoop();
        });
        const closePanel = () => {
            endCall();
            els.liveModal.classList.add("hidden");
            if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
        };
        if (closeBtn) closeBtn.addEventListener("click", closePanel);
        els.liveModal.addEventListener("click", (e) => { if (e.target === els.liveModal) closePanel(); });

        if (els.voicePreviewBtn) els.voicePreviewBtn.addEventListener("click", previewVoice);
        // Simli settings: restore + persist
        try {
            if (els.simliToggle) els.simliToggle.checked = localStorage.getItem(SIMLI_ON_STORAGE_KEY) !== "0";
            if (els.simliKeyInput) els.simliKeyInput.value = localStorage.getItem(SIMLI_KEY_STORAGE_KEY) || "";
            if (els.simliFaceInput) els.simliFaceInput.value = localStorage.getItem(SIMLI_FACE_STORAGE_KEY) || "";
        } catch (e) {}
        if (els.simliToggle) els.simliToggle.addEventListener("change", () => { try { localStorage.setItem(SIMLI_ON_STORAGE_KEY, els.simliToggle.checked ? "1" : "0"); } catch (e) {} });
        if (els.simliKeyInput) els.simliKeyInput.addEventListener("change", () => { try { localStorage.setItem(SIMLI_KEY_STORAGE_KEY, els.simliKeyInput.value.trim()); } catch (e) {} if (els.simliKeyInput.value.trim()) setSimliStatus("Simli key saved on this device."); });
        if (els.simliFaceInput) els.simliFaceInput.addEventListener("change", () => { try { localStorage.setItem(SIMLI_FACE_STORAGE_KEY, els.simliFaceInput.value.trim()); } catch (e) {} });
        if (els.liveStartBtn) els.liveStartBtn.addEventListener("click", startCall);
        if (els.liveEndBtn) els.liveEndBtn.addEventListener("click", endCall);

        if (els.avatarStage && window.BriceAvatarRig) {
            avatarRig = window.BriceAvatarRig.create(els.avatarStage);
        }
        renderAvatar();
        bindCustomizer();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
