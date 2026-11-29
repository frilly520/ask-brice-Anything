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
    const AVATAR_STORAGE_KEY = "askbrice_avatar";
    const VOICE_STORAGE_KEY = "askbrice_live_voice";
    const LOGO_SRC = "assets/brain-logo.png";

    /* ---------------- Avatar state ---------------- */
    const SKIN_TONES = ["#ffe0bd", "#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#5c3836"];
    const HAIR_COLORS = ["#111111", "#3b2a1a", "#7a4a21", "#b5521c", "#c0c0c0", "#ffd700"];
    const SHIRT_COLORS = ["#ff3b30", "#202227", "#2589ff", "#2e9e5b", "#ffd700", "#7a3cff"];
    const BG_COLORS = ["#151619", "#202227", "#2a1517", "#0f2a3a", "#3a2f10", "#101010"];

    const avatarDefaults = {
        skin: SKIN_TONES[2],
        hairStyle: "flat",       // none | flat | mohawk | mullet
        hairColor: HAIR_COLORS[0],
        glasses: "none",         // none | round | square | seventies
        shirt: SHIRT_COLORS[0],
        background: BG_COLORS[0],
        expression: "flat",      // flat | grin
        useLogo: false
    };

    let avatarState = { ...avatarDefaults };
    try {
        const saved = JSON.parse(localStorage.getItem(AVATAR_STORAGE_KEY) || "null");
        if (saved && typeof saved === "object") avatarState = { ...avatarDefaults, ...saved };
    } catch (e) { /* keep defaults */ }

    function saveAvatarState() {
        try { localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(avatarState)); } catch (e) {}
    }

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
    let blinkTimer = null;

    function setStatus(text, mode) {
        if (!els.liveStatus) return;
        els.liveStatus.textContent = text;
        if (els.liveStatusDot) {
            els.liveStatusDot.className = "liveStatusDot" + (mode ? " " + mode : "");
        }
    }

    /* =====================================================
       AVATAR RENDERING (inline SVG)
    ===================================================== */
    function hairBackLayer() {
        // Mullet: hair falling behind the head/shoulders, drawn first.
        if (avatarState.hairStyle !== "mullet") return "";
        return `<path d="M62,58 L62,150 Q100,168 138,150 L138,58 Q100,38 62,58 Z" fill="${avatarState.hairColor}"/>`;
    }

    function hairTopLayer() {
        const c = avatarState.hairColor;
        switch (avatarState.hairStyle) {
            case "flat":
                return `<path d="M64,66 Q66,34 100,34 Q134,34 136,66 Q118,52 100,52 Q82,52 64,66 Z" fill="${c}"/>`;
            case "mohawk":
                return `<path d="M64,66 Q66,36 100,34 Q134,36 136,66 Q118,54 100,54 Q82,54 64,66 Z" fill="${c}" opacity="0.35"/>
                        <rect x="91" y="8" width="18" height="44" rx="8" fill="${c}"/>`;
            case "mullet":
                return `<path d="M64,66 Q66,34 100,34 Q134,34 136,66 Q118,52 100,52 Q82,52 64,66 Z" fill="${c}"/>`;
            default:
                return "";
        }
    }

    function glassesLayer() {
        const stroke = "#0a0a0a";
        switch (avatarState.glasses) {
            case "round":
                return `<g fill="rgba(255,255,255,0.06)" stroke="${stroke}" stroke-width="3">
                          <circle cx="82" cy="96" r="14"/><circle cx="118" cy="96" r="14"/>
                          <line x1="96" y1="96" x2="104" y2="96" stroke="${stroke}" stroke-width="3"/>
                        </g>`;
            case "square":
                return `<g fill="rgba(255,255,255,0.06)" stroke="${stroke}" stroke-width="3">
                          <rect x="67" y="83" width="30" height="24" rx="3"/><rect x="103" y="83" width="30" height="24" rx="3"/>
                          <line x1="97" y1="92" x2="103" y2="92" stroke="${stroke}" stroke-width="3"/>
                        </g>`;
            case "seventies":
                return `<g fill="rgba(255,255,255,0.08)" stroke="${stroke}" stroke-width="5">
                          <rect x="63" y="78" width="34" height="32" rx="9"/><rect x="103" y="78" width="34" height="32" rx="9"/>
                          <line x1="97" y1="88" x2="103" y2="88" stroke="${stroke}" stroke-width="5"/>
                        </g>`;
            default:
                return "";
        }
    }

    function renderAvatar() {
        if (!els.avatarStage) return;
        if (avatarState.useLogo) {
            els.avatarStage.innerHTML = `<img src="${LOGO_SRC}" alt="Brice" class="liveLogoImg" onerror="this.style.display='none'">`;
            return;
        }
        const s = avatarState;
        els.avatarStage.innerHTML = `
        <svg id="liveAvatarSvg" viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="Brice avatar">
            <rect x="0" y="0" width="200" height="200" fill="${s.background}"/>
            <circle id="avatarPulse" cx="100" cy="102" r="86" fill="none" stroke="#00d2ff" stroke-width="2" opacity="0"/>
            ${hairBackLayer()}
            <path d="M100,150 L100,168 M70,200 L74,168 Q100,156 126,168 L130,200 Z" fill="${s.shirt}"/>
            <rect x="88" y="138" width="24" height="22" rx="6" fill="${s.skin}"/>
            <ellipse cx="100" cy="96" rx="38" ry="44" fill="${s.skin}"/>
            <ellipse cx="62" cy="98" rx="6" ry="10" fill="${s.skin}"/>
            <ellipse cx="138" cy="98" rx="6" ry="10" fill="${s.skin}"/>
            ${hairTopLayer()}
            <ellipse class="avatarEye" cx="85" cy="94" rx="4.4" ry="5.2" fill="#141414"/>
            <ellipse class="avatarEye" cx="115" cy="94" rx="4.4" ry="5.2" fill="#141414"/>
            <path d="M96,104 Q100,108 104,104" stroke="rgba(0,0,0,0.25)" stroke-width="2" fill="none" stroke-linecap="round"/>
            <g id="avatarMouth">
                <path id="mouthGrin" d="M84,122 Q100,134 116,122" stroke="#7a3b2e" stroke-width="3.4" fill="none" stroke-linecap="round" style="display:${s.expression === "grin" ? "" : "none"}"/>
                <rect id="mouthFlat" x="88" y="121" width="24" height="3" rx="1.5" fill="#7a3b2e" style="display:${s.expression === "flat" ? "" : "none"}"/>
                <ellipse id="mouthOpen" cx="100" cy="124" rx="9" ry="2" fill="#5e2318" style="display:none"/>
            </g>
            ${glassesLayer()}
        </svg>`;
    }

    function startBlink() {
        stopBlink();
        blinkTimer = setInterval(() => {
            document.querySelectorAll(".avatarEye").forEach((eye) => eye.setAttribute("ry", "0.5"));
            setTimeout(() => {
                document.querySelectorAll(".avatarEye").forEach((eye) => eye.setAttribute("ry", "5.2"));
            }, 130);
        }, 3400);
    }
    function stopBlink() { if (blinkTimer) { clearInterval(blinkTimer); blinkTimer = null; } }

    /* ---------------- Avatar animation loop ---------------- */
    function analyserRms(analyser) {
        if (!analyser) return 0;
        const buf = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
        }
        return Math.sqrt(sum / buf.length);
    }

    function animationLoop() {
        rafId = requestAnimationFrame(animationLoop);
        const outRms = analyserRms(playAnalyser);
        micLevel = analyserRms(micAnalyser);
        modelSpeaking = callActive && outRms > 0.02;

        const mouthOpen = document.getElementById("mouthOpen");
        const mouthFlat = document.getElementById("mouthFlat");
        const mouthGrin = document.getElementById("mouthGrin");
        const pulse = document.getElementById("avatarPulse");
        if (!mouthOpen) return;

        if (modelSpeaking) {
            const h = Math.min(13, 2 + outRms * 60);
            mouthOpen.setAttribute("ry", h.toFixed(1));
            mouthOpen.style.display = "";
            if (mouthFlat) mouthFlat.style.display = "none";
            if (mouthGrin) mouthGrin.style.display = "none";
            if (pulse) pulse.setAttribute("opacity", "0");
            if (callActive) setStatusThrottled("Speaking");
        } else {
            mouthOpen.style.display = "none";
            if (mouthFlat) mouthFlat.style.display = avatarState.expression === "flat" ? "" : "none";
            if (mouthGrin) mouthGrin.style.display = avatarState.expression === "grin" ? "" : "none";
            if (pulse) {
                // Listening state: gentle pulsing ring while the user talks.
                const listening = callActive && micLevel > 0.03;
                pulse.setAttribute("opacity", listening ? (0.35 + 0.3 * Math.sin(Date.now() / 220)).toFixed(2) : "0");
            }
            if (callActive) setStatusThrottled(micLevel > 0.03 ? "Listening" : "Listening");
        }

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
        playAnalyser.fftSize = 512;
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
       CALL FLOW
    ===================================================== */
    async function startCall() {
        if (callActive) return;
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
                    generationConfig: { responseModalities: ["AUDIO"] },
                    systemInstruction: { parts: [{ text: composedSystemInstruction() }] }
                }
            }));
            callActive = true;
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
       CUSTOMIZER UI
    ===================================================== */
    function buildSwatches(containerId, colors, key) {
        const box = $(containerId);
        if (!box) return;
        box.innerHTML = "";
        colors.forEach((color) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "avatarSwatch" + (avatarState[key] === color ? " selected" : "");
            b.style.background = color;
            b.title = color;
            b.setAttribute("aria-label", color);
            b.addEventListener("click", () => {
                avatarState[key] = color;
                saveAvatarState();
                renderAvatar();
                refreshCustomizerSelection();
            });
            box.appendChild(b);
        });
    }

    function refreshCustomizerSelection() {
        buildSwatches("skinSwatches", SKIN_TONES, "skin");
        buildSwatches("hairColorSwatches", HAIR_COLORS, "hairColor");
        buildSwatches("shirtSwatches", SHIRT_COLORS, "shirt");
        buildSwatches("bgSwatches", BG_COLORS, "background");
        if (els.hairStyleSelect) els.hairStyleSelect.value = avatarState.hairStyle;
        if (els.glassesSelect) els.glassesSelect.value = avatarState.glasses;
        if (els.expressionSelect) els.expressionSelect.value = avatarState.expression;
        if (els.useLogoToggle) els.useLogoToggle.checked = !!avatarState.useLogo;
    }

    function bindCustomizer() {
        refreshCustomizerSelection();
        const onSelect = (el, key) => {
            if (!el) return;
            el.addEventListener("change", () => {
                avatarState[key] = el.value;
                saveAvatarState();
                renderAvatar();
            });
        };
        onSelect(els.hairStyleSelect, "hairStyle");
        onSelect(els.glassesSelect, "glasses");
        onSelect(els.expressionSelect, "expression");
        if (els.useLogoToggle) {
            els.useLogoToggle.addEventListener("change", () => {
                avatarState.useLogo = els.useLogoToggle.checked;
                saveAvatarState();
                renderAvatar();
            });
        }
        const resetBtn = $("avatarResetBtn");
        if (resetBtn) {
            resetBtn.addEventListener("click", () => {
                avatarState = { ...avatarDefaults };
                saveAvatarState();
                renderAvatar();
                refreshCustomizerSelection();
            });
        }
    }

    /* =====================================================
       INIT
    ===================================================== */
    function init() {
        [
            "liveModal", "liveStatus", "liveStatusDot", "liveStartBtn", "liveEndBtn",
            "liveVoiceSelect", "avatarStage", "hairStyleSelect", "glassesSelect",
            "expressionSelect", "useLogoToggle"
        ].forEach((id) => { els[id] = $(id); });

        const openBtn = $("liveTalkBtn");
        const closeBtn = $("closeLiveModal");
        if (!openBtn || !els.liveModal) return;

        const savedVoice = (() => { try { return localStorage.getItem(VOICE_STORAGE_KEY); } catch (e) { return null; } })();
        if (savedVoice && els.liveVoiceSelect) els.liveVoiceSelect.value = savedVoice;

        openBtn.addEventListener("click", () => {
            els.liveModal.classList.remove("hidden");
            renderAvatar();
            startBlink();
            if (!rafId) animationLoop();
        });
        const closePanel = () => {
            endCall();
            els.liveModal.classList.add("hidden");
            stopBlink();
            if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
        };
        if (closeBtn) closeBtn.addEventListener("click", closePanel);
        els.liveModal.addEventListener("click", (e) => { if (e.target === els.liveModal) closePanel(); });

        if (els.liveStartBtn) els.liveStartBtn.addEventListener("click", startCall);
        if (els.liveEndBtn) els.liveEndBtn.addEventListener("click", endCall);

        renderAvatar();
        bindCustomizer();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
