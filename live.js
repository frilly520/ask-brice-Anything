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
    const AVATAR_STORAGE_KEY = "askbrice_avatar_v2";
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
    const LOGO_SRC = "assets/brain-logo.png";

    /* ---------------- Avatar state ---------------- */
    const SKIN_TONES = ["#ffe0bd", "#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#5c3836"];
    const HAIR_COLORS = ["#111111", "#3b2a1a", "#7a4a21", "#b5521c", "#c0c0c0", "#ffd700"];
    const SHIRT_COLORS = ["#00a3ff", "#202227", "#2589ff", "#2e9e5b", "#ffd700", "#7a3cff", "#f2f2f2"];
    const BG_COLORS = ["#151619", "#202227", "#0e2438", "#0f2a3a", "#3a2f10", "#101010"];

    const avatarDefaults = {
        style: "photo",          // photo (real human) | character | human (drawn)
        skin: SKIN_TONES[2],
        hairStyle: "flat",       // none | flat | mohawk | mullet
        hairColor: HAIR_COLORS[0],
        glasses: "none",         // none | round | square | seventies
        facialHair: "none",      // none | toothbrush | mustache | beard
        shirt: SHIRT_COLORS[0],
        background: BG_COLORS[0],
        expression: "flat",      // flat | grin
        useLogo: false
    };

    // One-tap Lux look: black mullet, thick 70s frames, toothbrush
    // mustache, white tank, flat expression, human style.
    const LUX_PRESET = {
        style: "human",
        skin: SKIN_TONES[1],
        hairStyle: "mullet",
        hairColor: "#111111",
        glasses: "seventies",
        facialHair: "toothbrush",
        shirt: "#f2f2f2",
        background: "#101010",
        expression: "flat",
        useLogo: false
    };

    // Lighten (positive pct) or darken a #rrggbb colour for shading.
    function shade(hex, pct) {
        const n = parseInt(hex.slice(1), 16);
        let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        const t = pct < 0 ? 0 : 255;
        const p = Math.abs(pct) / 100;
        r = Math.round((t - r) * p) + r;
        g = Math.round((t - g) * p) + g;
        b = Math.round((t - b) * p) + b;
        return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
    }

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

    function facialHairLayer() {
        const c = avatarState.hairColor;
        switch (avatarState.facialHair) {
            case "toothbrush":
                return `<rect x="92" y="112" width="16" height="6" rx="2" fill="${c}"/>`;
            case "mustache":
                return `<path d="M84,114 Q100,108 116,114 Q108,120 100,117 Q92,120 84,114 Z" fill="${c}"/>`;
            case "beard":
                return `<path d="M68,100 Q70,142 100,146 Q130,142 132,100 Q130,128 100,130 Q70,128 68,100 Z" fill="${c}" opacity="0.92"/>`;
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
        if (s.style === "photo") { renderPhotoAvatar(); return; }
        if (s.style === "human") { renderHumanAvatar(); return; }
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
            ${facialHairLayer()}
            ${glassesLayer()}
        </svg>`;
    }

    /* =====================================================
       PHOTO AVATAR (real human photograph — the default)
       Speaking/listening animation is applied to the img
       by animationLoop (glow + subtle scale), since a photo
       has no SVG mouth to drive.
    ===================================================== */
    const TALK_FRAMES = ["assets/live-human.jpg", "assets/live-human-talk1.jpg", "assets/live-human-talk2.jpg"];
    let talkFrameIdx = 0;
    let talkFrameAt = 0;
    function renderPhotoAvatar() {
        talkFrameIdx = 0;
        els.avatarStage.innerHTML = `
        <div class="liveHumanWrap">
            <img id="liveHumanImg" src="${TALK_FRAMES[0]}" alt="Live Talk host" class="liveHumanImg liveHumanFrame" onerror="this.onerror=null;this.src='${LOGO_SRC}';">
            <img id="liveHumanTalk1" src="${TALK_FRAMES[1]}" alt="" class="liveHumanImg liveHumanFrame liveHumanOverlay" onerror="this.style.display='none'">
            <img id="liveHumanTalk2" src="${TALK_FRAMES[2]}" alt="" class="liveHumanImg liveHumanFrame liveHumanOverlay" onerror="this.style.display='none'">
            <div class="liveHumanRing"></div>
        </div>`;
    }

    // Pick the mouth frame from the model's voice level:
    // quiet = closed, mid = lips parted, loud = mouth open.
    function setTalkFrame(rms, speaking) {
        let target = 0;
        if (speaking) target = rms > 0.11 ? 2 : 1;
        const now = Date.now();
        if (target === talkFrameIdx || now - talkFrameAt < 70) return;
        talkFrameIdx = target;
        talkFrameAt = now;
        const t1 = document.getElementById("liveHumanTalk1");
        const t2 = document.getElementById("liveHumanTalk2");
        if (t1) t1.style.opacity = target === 1 ? "1" : "0";
        if (t2) t2.style.opacity = target === 2 ? "1" : "0";
    }

    /* =====================================================
       HUMAN AVATAR (realistic drawn, gradient-shaded SVG)
       Same customizer state, same mouth/blink ids as the
       cartoon guy, so the call animation drives both.
    ===================================================== */
    function renderHumanAvatar() {
        const s = avatarState;
        const skinL = shade(s.skin, 22), skinD = shade(s.skin, -16), skinDD = shade(s.skin, -30);
        const hairD = shade(s.hairColor, -25);
        const lip = "#96564a", lipD = "#7c443b";

        const hairBack = s.hairStyle === "mullet"
            ? `<path d="M58,52 L56,158 Q100,176 144,158 L142,52 Q100,30 58,52 Z" fill="url(#hHair)"/>` : "";
        let hairTop = "";
        if (s.hairStyle === "flat" || s.hairStyle === "mullet") {
            hairTop = `<path d="M63,74 Q60,30 100,28 Q140,30 137,74 Q128,50 108,47 Q84,45 63,74 Z" fill="url(#hHair)"/>
                       <path d="M74,44 Q90,34 108,36 M84,38 Q100,32 118,37" stroke="rgba(255,255,255,0.13)" stroke-width="2" fill="none" stroke-linecap="round"/>`;
        } else if (s.hairStyle === "mohawk") {
            hairTop = `<path d="M63,74 Q60,32 100,30 Q140,32 137,74 Q128,52 108,49 Q84,47 63,74 Z" fill="url(#hHair)" opacity="0.3"/>
                       <path d="M88,50 L90,10 Q100,4 110,10 L112,50 Q100,44 88,50 Z" fill="url(#hHair)"/>`;
        }

        let facial = "";
        if (s.facialHair === "toothbrush") {
            facial = `<rect x="91" y="117" width="18" height="7" rx="2.5" fill="${s.hairColor}"/>`;
        } else if (s.facialHair === "mustache") {
            facial = `<path d="M82,120 Q100,112 118,120 Q110,127 100,123 Q90,127 82,120 Z" fill="${s.hairColor}"/>`;
        } else if (s.facialHair === "beard") {
            facial = `<path d="M64,92 Q64,140 82,152 Q100,160 118,152 Q136,140 136,92 Q134,128 118,138 Q100,144 82,138 Q66,128 64,92 Z" fill="${s.hairColor}" opacity="0.94"/>`;
        }

        let glasses = "";
        const gst = "#0b0b0d";
        if (s.glasses === "round") {
            glasses = `<g fill="rgba(200,225,255,0.07)" stroke="${gst}" stroke-width="2.6">
                         <circle cx="83" cy="94" r="14.5"/><circle cx="117" cy="94" r="14.5"/>
                         <line x1="97.5" y1="93" x2="102.5" y2="93"/><line x1="68.5" y1="92" x2="63" y2="90"/><line x1="131.5" y1="92" x2="137" y2="90"/>
                       </g>`;
        } else if (s.glasses === "square") {
            glasses = `<g fill="rgba(200,225,255,0.07)" stroke="${gst}" stroke-width="2.6">
                         <rect x="68" y="81" width="30" height="25" rx="3"/><rect x="102" y="81" width="30" height="25" rx="3"/>
                         <line x1="98" y1="90" x2="102" y2="90"/><line x1="68" y1="89" x2="63" y2="87"/><line x1="132" y1="89" x2="137" y2="87"/>
                       </g>`;
        } else if (s.glasses === "seventies") {
            glasses = `<g fill="rgba(200,225,255,0.08)" stroke="${gst}" stroke-width="5">
                         <rect x="64" y="76" width="34" height="33" rx="10"/><rect x="102" y="76" width="34" height="33" rx="10"/>
                         <line x1="98" y1="86" x2="102" y2="86"/><line x1="64" y1="85" x2="60" y2="83"/><line x1="136" y1="85" x2="140" y2="83"/>
                       </g>`;
        }

        const eye = (cx) => `
            <g class="eyeWrap">
                <ellipse cx="${cx}" cy="94" rx="8.6" ry="5.4" fill="#f4f1ea"/>
                <circle cx="${cx}" cy="94.4" r="4.1" fill="#4a3220"/>
                <circle cx="${cx}" cy="94.4" r="2" fill="#0d0a08"/>
                <circle cx="${cx + 1.6}" cy="92.6" r="1.1" fill="#ffffff" opacity="0.9"/>
                <path d="M${cx - 8.6},92.4 Q${cx},87.6 ${cx + 8.6},92.4" stroke="${skinDD}" stroke-width="1.4" fill="none" opacity="0.55"/>
            </g>`;

        els.avatarStage.innerHTML = `
        <svg id="liveAvatarSvg" viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="Brice avatar (human)">
            <defs>
                <radialGradient id="hSkin" cx="50%" cy="38%" r="75%">
                    <stop offset="0%" stop-color="${skinL}"/><stop offset="55%" stop-color="${s.skin}"/><stop offset="100%" stop-color="${skinD}"/>
                </radialGradient>
                <linearGradient id="hHair" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="${shade(s.hairColor, 18)}"/><stop offset="100%" stop-color="${hairD}"/>
                </linearGradient>
                <linearGradient id="hShirt" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="${shade(s.shirt, 10)}"/><stop offset="100%" stop-color="${shade(s.shirt, -14)}"/>
                </linearGradient>
            </defs>
            <rect x="0" y="0" width="200" height="200" fill="${s.background}"/>
            <circle id="avatarPulse" cx="100" cy="100" r="88" fill="none" stroke="#00d2ff" stroke-width="2" opacity="0"/>
            ${hairBack}
            <path d="M56,200 L64,168 Q100,152 136,168 L144,200 Z" fill="url(#hShirt)"/>
            <path d="M86,140 L114,140 L112,166 Q100,171 88,166 Z" fill="${skinD}"/>
            <path d="M88,148 Q100,156 112,148 L112,158 Q100,164 88,158 Z" fill="rgba(0,0,0,0.16)"/>
            <ellipse cx="61.5" cy="96" rx="5.6" ry="10.5" fill="url(#hSkin)"/>
            <ellipse cx="138.5" cy="96" rx="5.6" ry="10.5" fill="url(#hSkin)"/>
            <ellipse cx="100" cy="94" rx="35" ry="47" fill="url(#hSkin)"/>
            <ellipse cx="80" cy="112" rx="9" ry="6" fill="rgba(0,0,0,0.05)"/>
            <ellipse cx="120" cy="112" rx="9" ry="6" fill="rgba(0,0,0,0.05)"/>
            <ellipse cx="100" cy="52" rx="17" ry="9" fill="rgba(255,255,255,0.07)"/>
            ${hairTop}
            <path d="M72,80 Q83,75.4 94,79" stroke="${s.hairColor}" stroke-width="3.6" fill="none" stroke-linecap="round"/>
            <path d="M106,79 Q117,75.4 128,80" stroke="${s.hairColor}" stroke-width="3.6" fill="none" stroke-linecap="round"/>
            ${eye(83)}
            ${eye(117)}
            <path d="M100,96 L96.8,110 Q100,113.4 104,110.6" stroke="${skinDD}" stroke-width="1.6" fill="none" opacity="0.5" stroke-linecap="round"/>
            <path d="M93.4,116.4 Q100,119 106.6,116.4" stroke="${skinDD}" stroke-width="1.3" fill="none" opacity="0.45" stroke-linecap="round"/>
            <g id="avatarMouth">
                <path id="mouthGrin" d="M86,129 Q100,139 114,129 Q100,134.6 86,129 Z" fill="${lip}" style="display:${s.expression === "grin" ? "" : "none"}"/>
                <g id="mouthFlat" style="display:${s.expression === "flat" ? "" : "none"}">
                    <path d="M87,130 Q100,127.6 113,130 Q100,133.4 87,130 Z" fill="${lip}"/>
                    <path d="M87,130 Q100,131.4 113,130" stroke="${lipD}" stroke-width="1.1" fill="none"/>
                </g>
                <ellipse id="mouthOpen" cx="100" cy="130.6" rx="7.6" ry="2" fill="#571f16" style="display:none"/>
            </g>
            ${facial}
            ${glasses}
        </svg>`;
    }

    function startBlink() {
        stopBlink();
        blinkTimer = setInterval(() => {
            const svg = document.getElementById("liveAvatarSvg");
            if (svg) svg.classList.add("blinking");
            document.querySelectorAll(".avatarEye").forEach((eye) => eye.setAttribute("ry", "0.5"));
            setTimeout(() => {
                if (svg) svg.classList.remove("blinking");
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
        modelSpeaking = callActive && (outRms > 0.02 || (simliActive && Date.now() < simliSpeakUntil));
        if (simliActive) outRms = Math.max(outRms, modelSpeaking ? simliRms : 0);

        const mouthOpen = document.getElementById("mouthOpen");
        const mouthFlat = document.getElementById("mouthFlat");
        const mouthGrin = document.getElementById("mouthGrin");
        const pulse = document.getElementById("avatarPulse");
        if (!mouthOpen) {
            // Photo avatar: glow + subtle scale while speaking.
            const photo = document.getElementById("liveHumanImg");
            if (photo) {
                setTalkFrame(outRms, modelSpeaking);
                if (modelSpeaking) {
                    const boost = Math.min(0.05, 0.015 + outRms * 0.12);
                    photo.style.transform = "scale(" + (1 + boost).toFixed(3) + ")";
                    photo.style.boxShadow = "0 0 " + Math.round(18 + outRms * 160) + "px rgba(0,163,255,0.75)";
                    if (photo.parentElement) photo.parentElement.classList.add("speaking");
                    if (callActive) setStatusThrottled("Speaking");
                } else {
                    photo.style.transform = "scale(1)";
                    photo.style.boxShadow = (callActive && micLevel > 0.03) ? "0 0 14px rgba(0,163,255,0.45)" : "none";
                    if (photo.parentElement) photo.parentElement.classList.remove("speaking");
                    if (callActive) setStatusThrottled("Listening");
                }
            }
        } else if (modelSpeaking) {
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
       Any failure falls back to the photo avatar + local audio.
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
            setSimliStatus("Simli couldn't start (" + err.message + ") — using the photo avatar for this call.");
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
        if (els.avatarStyleSelect) els.avatarStyleSelect.value = avatarState.style;
        if (els.hairStyleSelect) els.hairStyleSelect.value = avatarState.hairStyle;
        if (els.glassesSelect) els.glassesSelect.value = avatarState.glasses;
        if (els.facialHairSelect) els.facialHairSelect.value = avatarState.facialHair;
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
        onSelect(els.avatarStyleSelect, "style");
        onSelect(els.hairStyleSelect, "hairStyle");
        onSelect(els.glassesSelect, "glasses");
        onSelect(els.facialHairSelect, "facialHair");
        onSelect(els.expressionSelect, "expression");
        if (els.useLogoToggle) {
            els.useLogoToggle.addEventListener("change", () => {
                avatarState.useLogo = els.useLogoToggle.checked;
                saveAvatarState();
                renderAvatar();
            });
        }
        const luxBtn = $("avatarLuxBtn");
        if (luxBtn) {
            luxBtn.addEventListener("click", () => {
                avatarState = { ...LUX_PRESET };
                saveAvatarState();
                renderAvatar();
                refreshCustomizerSelection();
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
            "liveVoiceSelect", "voicePreviewBtn", "voicePreviewStatus", "avatarStage", "avatarStyleSelect", "hairStyleSelect", "glassesSelect", "simliToggle", "simliKeyInput", "simliFaceInput", "simliStatus", "simliVideo", "simliAudio", "simliWrap",
            "facialHairSelect", "expressionSelect", "useLogoToggle"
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

        renderAvatar();
        bindCustomizer();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
