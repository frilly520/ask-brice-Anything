/* =====================================================
   ASK BRICE - LAYERED 2D AVATAR RIG (canvas, vanilla JS)
   Base portrait (preset / illustrated / custom upload)
   + blink layer + multi-viseme mouth layer, composited
   on one <canvas>. No libraries. Drawn by live.js's
   requestAnimationFrame loop from the Gemini Live
   playback AnalyserNode, so the mouth locks to the
   voice that is actually coming out of the speakers.
===================================================== */
(function (global) {
    "use strict";

    var SIZE = 512;
    var STORAGE_KEY = "askbrice_avatar_v3";
    var IMAGE_KEY = "askbrice_avatar_custom_image";
    var OLD_STORAGE_KEY = "askbrice_avatar_v2";

    var SKIN_TONES = ["#ffe0bd", "#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#5c3836"];
    var HAIR_COLORS = ["#111111", "#3b2a1a", "#7a4a21", "#b5521c", "#c0c0c0", "#ffd700"];
    var SHIRT_COLORS = ["#00a3ff", "#202227", "#2589ff", "#2e9e5b", "#ffd700", "#7a3cff", "#f2f2f2"];
    var BG_COLORS = ["#151619", "#202227", "#0e2438", "#0f2a3a", "#3a2f10", "#101010"];

    var PRESET_SRC = {
        brice: (global.BRICE_PORTRAIT_DATA || "assets/avatar-brice.jpg"),
        human: "assets/live-human.jpg",
        logo: "assets/brain-logo.png"
    };

    // Mouth/eye calibration measured on each preset portrait,
    // so the rig lands on the face with zero manual alignment.
    var PRESET_CALIBRATION = {
        brice: {
            mouth: { x: 0.494, y: 0.723, scale: 0.88 },
            eyes: { x: 0.492, y: 0.491, scale: 1.15, spacing: 0.198 },
            portraitZoom: 1, portraitX: 0, portraitY: 0
        },
        human: {
            mouth: { x: 0.5, y: 0.632, scale: 1 },
            eyes: { x: 0.5, y: 0.412, scale: 1, spacing: 0.168 },
            portraitZoom: 1, portraitX: 0, portraitY: 0
        },
        illustrated: {
            mouth: { x: 0.5, y: 0.65, scale: 1 },
            eyes: { x: 0.5, y: 0.42, scale: 1, spacing: 0.168 },
            portraitZoom: 1, portraitX: 0, portraitY: 0
        },
        logo: {
            mouth: { x: 0.5, y: 0.66, scale: 1 },
            eyes: { x: 0.5, y: 0.42, scale: 1, spacing: 0.2 },
            portraitZoom: 1, portraitX: 0, portraitY: 0
        }
    };

    function defaults() {
        return {
            preset: "brice",           // brice | human | illustrated | custom | logo
            skin: SKIN_TONES[2],
            hairStyle: "flat",         // none | flat | mohawk | mullet (illustrated)
            hairColor: HAIR_COLORS[0],
            glasses: "none",           // none | round | square | seventies (illustrated)
            facialHair: "none",        // none | toothbrush | mustache | beard (illustrated)
            shirt: SHIRT_COLORS[0],
            background: "#101010",
            expression: "flat",        // flat | grin (rest mouth)
            lipColor: "#a06a5c",
            mouthOverlay: true,
            drawEyes: false,           // illustrated always draws eyes; photos only blink
            showGuides: false,
            portraitZoom: 1,
            portraitX: 0,              // fraction of canvas, -0.5..0.5
            portraitY: 0,
            mouth: { x: 0.494, y: 0.723, scale: 0.88 },
            eyes: { x: 0.492, y: 0.491, scale: 1.15, spacing: 0.198 },
            calibrations: {}   // per-preset alignment the user dialed in
        };
    }

    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function lerp(a, b, t) { return a + (b - a) * t; }

    function shade(hex, pct) {
        var n = parseInt(String(hex).slice(1), 16);
        if (isNaN(n)) return hex;
        var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
        var t = pct < 0 ? 0 : 255, p = Math.abs(pct) / 100;
        r = Math.round((t - r) * p) + r;
        g = Math.round((t - g) * p) + g;
        b = Math.round((t - b) * p) + b;
        return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
    }

    /* -------------------------------------------------
       Viseme classification from live audio features.
       rms = overall level, mid = vowel band energy,
       high = sibilant band energy (all 0..1-ish).
       Returns target mouth shape; the rig interpolates
       toward it with fast attack / smooth release.
    ------------------------------------------------- */
    function classifyViseme(f) {
        var rms = f.rms || 0, mid = f.mid || 0, high = f.high || 0;
        if (!f.speaking || rms < 0.016) {
            return { name: "rest", open: 0, width: 1, round: 0 };
        }
        var level = clamp((rms - 0.016) / 0.16, 0, 1);      // 0..1 loudness
        var sibilant = clamp(high / (mid + high + 0.0001), 0, 1);
        // Rounded vowel ("oo"/"oh") only when the spectrum is
        // overwhelmingly low/mid with almost no highs. Ordinary
        // vowels also have strong mids - calling them all "O"
        // is exactly the bad-dub look. When in doubt, just open.
        if (mid > 0.16 && sibilant < 0.16 && level > 0.30 && level < 0.78) {
            return { name: "round_o", open: 0.30 + level * 0.25, width: 0.62, round: 0.75 };
        }
        // Sibilant / wide vowel ("ee"/"ss"): highs dominate, mouth spreads.
        if (sibilant > 0.58) {
            return { name: "wide_open", open: 0.16 + level * 0.30, width: 1.28, round: 0 };
        }
        if (level < 0.30) return { name: "small_open", open: 0.14 + level * 0.40, width: 0.92, round: 0.05 };
        if (level < 0.68) return { name: "mid_open", open: 0.32 + level * 0.35, width: 1.02, round: 0.08 };
        return { name: "wide_open", open: 0.58 + level * 0.30, width: 1.14, round: 0.03 };
    }

    function migrate(old) {
        var s = defaults();
        if (!old || typeof old !== "object") return s;
        if (old.style === "photo") s.preset = "brice";
        else if (old.style === "character" || old.style === "human") s.preset = "illustrated";
        if (old.useLogo) s.preset = "logo";
        ["skin", "hairStyle", "hairColor", "glasses", "facialHair", "shirt", "background", "expression"]
            .forEach(function (k) { if (old[k]) s[k] = old[k]; });
        return s;
    }

    function loadState() {
        try {
            var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
            if (saved && typeof saved === "object") {
                var s = defaults();
                Object.keys(s).forEach(function (k) { if (saved[k] !== undefined) s[k] = saved[k]; });
                s.mouth = Object.assign(defaults().mouth, saved.mouth || {});
                s.eyes = Object.assign(defaults().eyes, saved.eyes || {});
                return s;
            }
            var old = JSON.parse(localStorage.getItem(OLD_STORAGE_KEY) || "null");
            if (old) return migrate(old);
        } catch (e) { /* fresh defaults */ }
        return defaults();
    }

    function createRig(stage) {
        // Older Chrome on low-spec hardware may lack roundRect.
        if (typeof CanvasRenderingContext2D !== "undefined" && !CanvasRenderingContext2D.prototype.roundRect) {
            CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) {
                this.rect(x, y, w, h);
                return this;
            };
        }
        var state = loadState();
        var canvas = document.createElement("canvas");
        canvas.width = SIZE; canvas.height = SIZE;
        canvas.className = "avatarCanvas";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", "Brice avatar");
        canvas.title = "Drag the mouth or eyes to align them; drag elsewhere to pan the portrait";
        stage.innerHTML = "";
        stage.appendChild(canvas);
        var ctx = canvas.getContext("2d");

        var images = {};               // preset/custom Image objects
        var customImageData = "";
        try { customImageData = localStorage.getItem(IMAGE_KEY) || ""; } catch (e) {}
        if (state.preset === "custom" && !customImageData) state.preset = "brice";

        var illustratedCache = null, illustratedKey = "";
        var sampleCanvas = document.createElement("canvas");
        sampleCanvas.width = SIZE; sampleCanvas.height = SIZE;
        var sampleKey = "", eyelidColors = ["#c68642", "#c68642"];

        var mouth = { open: 0, width: 1, round: 0, alpha: 0.95, name: "rest" };
        var nextBlinkAt = performance.now() + 1800 + Math.random() * 3000;
        var blinkStart = 0;
        var lastDrawAt = performance.now();
        var saveTimer = null;
        var visemeLabelEl = null;

        function rememberCalibration() {
            if (!state.calibrations) state.calibrations = {};
            state.calibrations[state.preset] = {
                mouth: Object.assign({}, state.mouth),
                eyes: Object.assign({}, state.eyes),
                portraitZoom: state.portraitZoom,
                portraitX: state.portraitX,
                portraitY: state.portraitY
            };
        }
        function applyCalibration(preset) {
            var cal = (state.calibrations && state.calibrations[preset]) || PRESET_CALIBRATION[preset];
            if (!cal) return;  // custom upload: keep whatever alignment is dialed in
            state.mouth = Object.assign({}, cal.mouth);
            state.eyes = Object.assign({}, cal.eyes);
            state.portraitZoom = cal.portraitZoom;
            state.portraitX = cal.portraitX;
            state.portraitY = cal.portraitY;
        }
        function save() {
            rememberCalibration();
            clearTimeout(saveTimer);
            saveTimer = setTimeout(function () {
                try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
            }, 120);
        }

        function loadImage(key, src) {
            if (!src) return;
            var img = new Image();
            img.onload = function () { sampleKey = ""; draw(performance.now(), {}); };
            img.src = src;
            images[key] = img;
        }
        loadImage("brice", PRESET_SRC.brice);
        // Photoreal mouth patches for the Brice preset (same face,
        // mouth small/mid/wide/round). Blended by audio openness so
        // his real mouth moves - no drawn lips on a real face.
        var mouthPatches = {}, mouthPatchMasked = {};
        if (global.BRICE_MOUTH_PATCHES) {
            ["small", "mid", "wide", "round"].forEach(function (name) {
                var img = new Image();
                img.onload = function () { mouthPatchMasked[name] = maskPatch(img); };
                img.src = global.BRICE_MOUTH_PATCHES[name];
                mouthPatches[name] = img;
            });
        }
        var lifePatches = {}, lifePatchMasked = {};
        if (global.BRICE_LIFE_PATCHES) {
            Object.keys(global.BRICE_LIFE_PATCHES).forEach(function (name) {
                var img = new Image();
                img.onload = function () { lifePatchMasked[name] = maskPatch(img); };
                img.src = global.BRICE_LIFE_PATCHES[name].data;
                lifePatches[name] = img;
            });
        }
        var nextBrowAt = performance.now() + 4000 + Math.random() * 5000;
        var browStart = 0;
        function maskPatch(img) {
            var c = document.createElement("canvas");
            c.width = img.naturalWidth; c.height = img.naturalHeight;
            var g = c.getContext("2d");
            g.drawImage(img, 0, 0);
            g.globalCompositeOperation = "destination-in";
            var cx = c.width / 2, cy = c.height * 0.44;
            var grad = g.createRadialGradient(cx, cy, c.width * 0.18, cx, cy, c.width * 0.52);
            grad.addColorStop(0, "rgba(0,0,0,1)");
            grad.addColorStop(0.72, "rgba(0,0,0,1)");
            grad.addColorStop(1, "rgba(0,0,0,0)");
            g.save();
            g.translate(cx, cy); g.scale(1, c.height / c.width); g.translate(-cx, -cy);
            g.fillStyle = grad;
            g.fillRect(0, -c.height, c.width, c.height * 3);
            g.restore();
            return c;
        }
        loadImage("human", PRESET_SRC.human);
        loadImage("logo", PRESET_SRC.logo);
        if (customImageData) loadImage("custom", customImageData);

        /* ---------- illustrated preset (offscreen, cached) ---------- */
        function illustratedBase() {
            var key = [state.skin, state.hairStyle, state.hairColor, state.facialHair, state.shirt].join("|");
            if (illustratedCache && key === illustratedKey) return illustratedCache;
            var c = document.createElement("canvas");
            c.width = SIZE; c.height = SIZE;
            var g = c.getContext("2d");
            var skin = state.skin, skinL = shade(skin, 20), skinD = shade(skin, -18), skinDD = shade(skin, -34);
            var hair = state.hairColor;

            function ellipse(x, y, rx, ry, fill) {
                g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
                g.fillStyle = fill; g.fill();
            }
            function path(points, fill) {
                g.beginPath();
                g.moveTo(points[0][0], points[0][1]);
                for (var i = 1; i < points.length; i++) {
                    var p = points[i];
                    if (p.length === 2) g.lineTo(p[0], p[1]);
                    else g.quadraticCurveTo(p[0], p[1], p[2], p[3]);
                }
                g.closePath(); g.fillStyle = fill; g.fill();
            }

            // Mullet back layer, behind shoulders.
            if (state.hairStyle === "mullet") {
                var hg = g.createLinearGradient(0, 60, 0, 430);
                hg.addColorStop(0, shade(hair, 14)); hg.addColorStop(1, shade(hair, -28));
                path([[150, 120], [142, 400], [256, 438, 370, 400], [362, 120], [256, 58, 150, 120]], hg);
            }
            // Shoulders / shirt with folds.
            var sg = g.createLinearGradient(0, 400, 0, 512);
            sg.addColorStop(0, shade(state.shirt, 12)); sg.addColorStop(1, shade(state.shirt, -20));
            path([[92, 512], [118, 438], [256, 402, 394, 438], [420, 512]], sg);
            g.strokeStyle = "rgba(0,0,0,0.18)"; g.lineWidth = 5; g.lineCap = "round";
            [[168, 452, 158, 512], [344, 452, 354, 512], [216, 438, 212, 512], [296, 438, 300, 512]].forEach(function (l) {
                g.beginPath(); g.moveTo(l[0], l[1]); g.lineTo(l[2], l[3]); g.stroke();
            });
            path([[214, 424], [256, 452, 298, 424], [286, 408], [256, 428, 226, 408]], shade(state.shirt, -26));
            // Neck + jaw shadow.
            path([[222, 348], [290, 348], [286, 424], [256, 438, 226, 424]], skinD);
            ellipse(256, 392, 34, 16, "rgba(0,0,0,0.20)");
            // Ears.
            ellipse(158, 248, 17, 30, skinD); ellipse(354, 248, 17, 30, skinD);
            ellipse(160, 250, 8, 17, skinDD); ellipse(352, 250, 8, 17, skinDD);
            // Face.
            var fg = g.createRadialGradient(256, 190, 60, 256, 260, 240);
            fg.addColorStop(0, skinL); fg.addColorStop(0.55, skin); fg.addColorStop(1, skinD);
            ellipse(256, 246, 99, 128, fg);
            ellipse(204, 300, 30, 20, "rgba(0,0,0,0.05)");
            ellipse(308, 300, 30, 20, "rgba(0,0,0,0.05)");
            ellipse(256, 150, 52, 26, "rgba(255,255,255,0.08)");
            // Freckles.
            g.fillStyle = "rgba(90,50,30,0.28)";
            [[214, 282], [230, 290], [282, 290], [298, 282], [246, 296], [266, 296], [222, 268], [290, 268]]
                .forEach(function (p) { g.beginPath(); g.arc(p[0], p[1], 2.1, 0, Math.PI * 2); g.fill(); });
            // Hair top.
            var hairGrad = g.createLinearGradient(0, 70, 0, 210);
            hairGrad.addColorStop(0, shade(hair, 20)); hairGrad.addColorStop(1, shade(hair, -22));
            if (state.hairStyle === "flat" || state.hairStyle === "mullet") {
                path([[158, 208], [156, 118, 256, 104], [356, 118, 354, 208], [330, 150, 282, 140], [216, 132, 158, 208]], hairGrad);
                g.strokeStyle = "rgba(255,255,255,0.14)"; g.lineWidth = 4;
                [[196, 132, 256, 118], [214, 120, 292, 116], [188, 152, 240, 134]].forEach(function (l) {
                    g.beginPath(); g.moveTo(l[0], l[1]);
                    g.quadraticCurveTo((l[0] + l[2]) / 2, Math.min(l[1], l[3]) - 10, l[2], l[3]); g.stroke();
                });
            } else if (state.hairStyle === "mohawk") {
                g.globalAlpha = 0.32;
                path([[158, 208], [156, 118, 256, 104], [356, 118, 354, 208], [330, 150, 282, 140], [216, 132, 158, 208]], hairGrad);
                g.globalAlpha = 1;
                path([[228, 150], [236, 34, 256, 26], [276, 34, 284, 150], [256, 132, 228, 150]], hairGrad);
            }
            // Brows + nose.
            g.strokeStyle = hair; g.lineWidth = 10; g.lineCap = "round";
            g.beginPath(); g.moveTo(182, 196); g.quadraticCurveTo(213, 184, 244, 194); g.stroke();
            g.beginPath(); g.moveTo(268, 194); g.quadraticCurveTo(299, 184, 330, 196); g.stroke();
            g.strokeStyle = skinDD; g.lineWidth = 4.5; g.globalAlpha = 0.55;
            g.beginPath(); g.moveTo(256, 226); g.lineTo(246, 276);
            g.quadraticCurveTo(256, 286, 268, 278); g.stroke();
            g.globalAlpha = 1;
            ellipse(242, 282, 5, 3.4, "rgba(0,0,0,0.22)");
            ellipse(270, 282, 5, 3.4, "rgba(0,0,0,0.22)");
            // Facial hair (mouth area left clear for the rig layer).
            if (state.facialHair === "toothbrush") {
                g.fillStyle = hair;
                g.beginPath(); g.roundRect(232, 300, 48, 18, 5); g.fill();
            } else if (state.facialHair === "mustache") {
                path([[208, 310], [256, 292, 304, 310], [282, 328, 256, 318], [230, 328, 208, 310]], hair);
            } else if (state.facialHair === "beard") {
                path([[166, 240], [172, 348, 256, 380], [340, 348, 346, 240], [338, 326, 300, 348],
                      [282, 330, 256, 334], [230, 330, 212, 348], [174, 326, 166, 240]], hair);
                g.globalAlpha = 0.16; g.fillStyle = "#ffffff";
                for (var i = 0; i < 26; i++) {
                    var bx = 190 + (i * 53) % 132, by = 330 + (i * 29) % 34;
                    g.fillRect(bx, by, 2, 7);
                }
                g.globalAlpha = 1;
            }
            illustratedCache = c; illustratedKey = key;
            return c;
        }

        function coverTransform(img) {
            var scale = Math.max(SIZE / img.naturalWidth, SIZE / img.naturalHeight) * state.portraitZoom;
            var w = img.naturalWidth * scale, h = img.naturalHeight * scale;
            return {
                x: (SIZE - w) / 2 + state.portraitX * SIZE,
                y: (SIZE - h) / 2 + state.portraitY * SIZE,
                w: w, h: h, scale: scale
            };
        }
        function drawCover(g, img) {
            var tr = coverTransform(img);
            g.drawImage(img, tr.x, tr.y, tr.w, tr.h);
        }

        function refreshEyelidSample(baseImg) {
            var key = [state.preset, state.eyes.x, state.eyes.y, state.eyes.scale, state.eyes.spacing,
                       state.portraitZoom, state.portraitX, state.portraitY, customImageData.length].join("|");
            if (key === sampleKey) return;
            sampleKey = key;
            if (state.preset === "illustrated" || !baseImg || !baseImg.naturalWidth) {
                eyelidColors = [state.skin, state.skin];
                return;
            }
            try {
                var sg = sampleCanvas.getContext("2d");
                sg.clearRect(0, 0, SIZE, SIZE);
                drawCover(sg, baseImg);
                eyelidColors = [-1, 1].map(function (side) {
                    var ex = (state.eyes.x + side * state.eyes.spacing / 2) * SIZE;
                    var ey = state.eyes.y * SIZE - 20 * state.eyes.scale;
                    var d = sg.getImageData(clamp(Math.round(ex), 0, SIZE - 1), clamp(Math.round(ey), 0, SIZE - 1), 1, 1).data;
                    return "rgb(" + d[0] + "," + d[1] + "," + d[2] + ")";
                });
            } catch (e) { eyelidColors = [state.skin, state.skin]; }
        }

        function drawEye(cx, cy, scale, blinkAmt, drawn) {
            var w = 30 * scale, h = 15 * scale * (1 - blinkAmt * 0.92);
            if (drawn) {
                ctx.beginPath(); ctx.ellipse(cx, cy, w / 2, Math.max(1.2, h / 2), 0, 0, Math.PI * 2);
                ctx.fillStyle = "#f6f2ea"; ctx.fill();
                if (blinkAmt < 0.75) {
                    ctx.save();
                    ctx.beginPath(); ctx.ellipse(cx, cy, w / 2, Math.max(1.2, h / 2), 0, 0, Math.PI * 2); ctx.clip();
                    ctx.beginPath(); ctx.arc(cx, cy + 1, 7.4 * scale, 0, Math.PI * 2);
                    ctx.fillStyle = "#4a3220"; ctx.fill();
                    ctx.beginPath(); ctx.arc(cx, cy + 1, 3.6 * scale, 0, Math.PI * 2);
                    ctx.fillStyle = "#0d0a08"; ctx.fill();
                    ctx.beginPath(); ctx.arc(cx + 2.6 * scale, cy - 2.4 * scale, 1.8 * scale, 0, Math.PI * 2);
                    ctx.fillStyle = "rgba(255,255,255,0.92)"; ctx.fill();
                    ctx.restore();
                }
                ctx.beginPath();
                ctx.ellipse(cx, cy, w / 2, Math.max(1.2, h / 2), 0, Math.PI * 1.08, Math.PI * 1.92);
                ctx.strokeStyle = "rgba(20,14,10,0.65)"; ctx.lineWidth = 2.4 * scale; ctx.stroke();
            } else if (blinkAmt > 0.02) {
                // Photo/custom: soft eyelid in sampled skin colour + lash line.
                ctx.save();
                ctx.globalAlpha = blinkAmt;
                ctx.shadowColor = eyelidColors[cx < SIZE / 2 ? 0 : 1];
                ctx.shadowBlur = 7 * scale;
                ctx.beginPath(); ctx.ellipse(cx, cy - 1, w / 2 + 1, 9.5 * scale, 0, 0, Math.PI * 2);
                ctx.fillStyle = eyelidColors[cx < SIZE / 2 ? 0 : 1]; ctx.fill();
                ctx.shadowBlur = 0;
                ctx.beginPath();
                ctx.ellipse(cx, cy + 2 * scale, w / 2, 8 * scale, 0, Math.PI * 0.12, Math.PI * 0.88);
                ctx.strokeStyle = "rgba(25,16,12,0.8)"; ctx.lineWidth = 2.6 * scale; ctx.stroke();
                ctx.restore();
            }
        }

        function drawGlasses() {
            if (state.preset !== "illustrated" || state.glasses === "none") return;
            var cy = state.eyes.y * SIZE, sp = state.eyes.spacing * SIZE / 2, cx = state.eyes.x * SIZE;
            ctx.save();
            ctx.strokeStyle = "#0b0b0d";
            ctx.fillStyle = "rgba(200,225,255,0.07)";
            var lw = state.glasses === "seventies" ? 11 : 6;
            ctx.lineWidth = lw;
            [-1, 1].forEach(function (side) {
                var ex = cx + side * sp;
                ctx.beginPath();
                if (state.glasses === "round") ctx.arc(ex, cy, 40, 0, Math.PI * 2);
                else ctx.roundRect(ex - 42, cy - (state.glasses === "seventies" ? 42 : 34),
                                   84, state.glasses === "seventies" ? 84 : 68, state.glasses === "seventies" ? 24 : 8);
                ctx.fill(); ctx.stroke();
            });
            ctx.beginPath(); ctx.moveTo(cx - sp + 42, cy - 6); ctx.lineTo(cx + sp - 42, cy - 6); ctx.stroke();
            ctx.restore();
        }

        function drawLifePatch(name, alpha, baseImg) {
            if (alpha <= 0.01 || !baseImg || !lifePatchMasked[name]) return;
            var rect = global.BRICE_LIFE_PATCHES[name].rect;
            var tr = coverTransform(baseImg);
            ctx.save();
            ctx.globalAlpha = clamp(alpha, 0, 1);
            ctx.drawImage(lifePatchMasked[name],
                tr.x + rect.x * tr.w, tr.y + rect.y * tr.h,
                rect.w * tr.w, rect.h * tr.h);
            ctx.restore();
        }

        // Brice preset: crossfade photoreal mouth patches of the same
        // face. Openness picks small->mid->wide, roundness fades in
        // the pursed-O patch. Outside the mouth the patches are the
        // identical portrait, so nothing else ghosts or shifts.
        function drawBriceMouth(baseImg) {
            var o = mouth.open;
            if (o < 0.02 || !baseImg) return;
            var rect = global.BRICE_MOUTH_PATCHES.rect;
            var tr = coverTransform(baseImg);
            var cal = PRESET_CALIBRATION.brice;
            var k = state.mouth.scale / cal.mouth.scale;
            var mcx = state.mouth.x * SIZE, mcy = state.mouth.y * SIZE;
            var pw = rect.w * tr.w * k, ph = rect.h * tr.h * k;
            var px = tr.x + rect.x * tr.w + (state.mouth.x - cal.mouth.x) * SIZE;
            var py = tr.y + rect.y * tr.h + (state.mouth.y - cal.mouth.y) * SIZE;
            px = mcx + (px - mcx) * k; py = mcy + (py - mcy) * k;

            var roundW = clamp(mouth.round, 0, 1) * clamp(o * 1.7, 0, 1);
            var layers = [];
            if (o <= 0.25) layers.push(["small", o / 0.25]);
            else if (o <= 0.55) { var t1 = (o - 0.25) / 0.30; layers.push(["small", 1 - t1], ["mid", t1]); }
            else { var t2 = clamp((o - 0.55) / 0.40, 0, 1); layers.push(["mid", 1 - t2], ["wide", t2]); }
            ctx.save();
            layers.forEach(function (layer) {
                var c = mouthPatchMasked[layer[0]];
                if (!c || layer[1] <= 0.01) return;
                ctx.globalAlpha = clamp(layer[1] * (1 - roundW), 0, 1);
                ctx.drawImage(c, px, py, pw, ph);
            });
            if (roundW > 0.01 && mouthPatchMasked.round) {
                ctx.globalAlpha = roundW;
                ctx.drawImage(mouthPatchMasked.round, px, py, pw, ph);
            }
            ctx.restore();
        }

        // Other photo presets: jaw-drop warp of the portrait's own
        // pixels - lower face slides down, the lip band stretches,
        // a soft dark interior opens. Still no drawn cartoon lips.
        var warpCache = null, warpKey = "";
        function drawWarpMouth(baseImg) {
            var o = mouth.open;
            if (o < 0.02 || !baseImg || !baseImg.naturalWidth) return;
            var s = state.mouth.scale;
            var cx = state.mouth.x * SIZE, cy = state.mouth.y * SIZE;
            var openPx = o * 30 * s;
            var key = [state.preset, state.portraitZoom, state.portraitX, state.portraitY,
                       state.mouth.x, state.mouth.y, s, customImageData.length].join("|");
            if (key !== warpKey) {
                warpKey = key;
                var c = document.createElement("canvas");
                c.width = SIZE; c.height = SIZE;
                var g = c.getContext("2d");
                drawCover(g, baseImg);
                warpCache = c;
            }
            var rx = 105 * s, ry = 120 * s;
            ctx.save();
            // Stretched lip band filling the opening.
            ctx.beginPath(); ctx.ellipse(cx, cy + openPx / 2, rx * 0.82, ry * 0.55 + openPx, 0, 0, Math.PI * 2); ctx.clip();
            ctx.drawImage(warpCache, cx - rx, cy - 7 * s, rx * 2, 14 * s,
                          cx - rx, cy - 7 * s, rx * 2, 14 * s + openPx);
            // Soft dark mouth interior.
            var ig = ctx.createRadialGradient(cx, cy + openPx * 0.55, 2, cx, cy + openPx * 0.5, rx * 0.62);
            ig.addColorStop(0, "rgba(38,10,8," + (0.82 * o) + ")");
            ig.addColorStop(0.7, "rgba(58,18,14," + (0.55 * o) + ")");
            ig.addColorStop(1, "rgba(58,18,14,0)");
            ctx.fillStyle = ig;
            ctx.beginPath(); ctx.ellipse(cx, cy + openPx * 0.5, rx * 0.62, 6 * s + openPx * 0.62, 0, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
            // Lower face (jaw/chin) slides down over the band's bottom.
            ctx.save();
            ctx.beginPath(); ctx.ellipse(cx, cy + ry * 0.62 + openPx, rx, ry * 0.78, 0, 0, Math.PI * 2); ctx.clip();
            ctx.globalAlpha = clamp(o * 2.2, 0, 1);
            ctx.drawImage(warpCache, cx - rx, cy + 4 * s, rx * 2, ry * 1.5,
                          cx - rx, cy + 4 * s + openPx, rx * 2, ry * 1.5);
            ctx.restore();
        }

        function drawMouth(now, baseImg) {
            if (!state.mouthOverlay) return;
            // Real faces get real mouths. The drawn viseme mouth is
            // only for the illustrated character and the logo.
            if (state.preset === "brice" && global.BRICE_MOUTH_PATCHES) { drawBriceMouth(baseImg); return; }
            if ((state.preset === "human" || state.preset === "custom") && baseImg) { drawWarpMouth(baseImg); return; }
            var cx = state.mouth.x * SIZE, cy = state.mouth.y * SIZE, s = state.mouth.scale;
            var open = mouth.open, round = mouth.round;
            var w = 96 * s * mouth.width * (1 - round * 0.34);
            var h = (5 + 58 * open) * s * (1 + round * 0.22);
            var lip = state.lipColor, lipD = shade(lip, -26), lipL = shade(lip, 18);
            ctx.save();
            ctx.globalAlpha = mouth.alpha;

            if (open < 0.045) {
                // Rest / closed lips (flat or grin).
                var lift = state.expression === "grin" ? 13 * s : 3 * s;
                ctx.beginPath();
                ctx.moveTo(cx - w / 2, cy - lift * 0.35);
                ctx.quadraticCurveTo(cx - w * 0.18, cy - 7 * s, cx, cy - 3.5 * s);
                ctx.quadraticCurveTo(cx + w * 0.18, cy - 7 * s, cx + w / 2, cy - lift * 0.35);
                ctx.quadraticCurveTo(cx, cy + lift + 7 * s, cx - w / 2, cy - lift * 0.35);
                var lg = ctx.createLinearGradient(0, cy - 8 * s, 0, cy + 14 * s);
                lg.addColorStop(0, lipL); lg.addColorStop(0.55, lip); lg.addColorStop(1, lipD);
                ctx.fillStyle = lg; ctx.fill();
                ctx.beginPath();
                ctx.moveTo(cx - w / 2, cy - lift * 0.35);
                ctx.quadraticCurveTo(cx, cy + lift * 0.45, cx + w / 2, cy - lift * 0.35);
                ctx.strokeStyle = lipD; ctx.lineWidth = 2.2 * s; ctx.stroke();
                ctx.restore();
                return;
            }

            // Open mouth: lip rim, dark interior, teeth, tongue.
            function mouthPath(scaleW, scaleH, dy) {
                ctx.beginPath();
                ctx.moveTo(cx - w * scaleW / 2, cy + dy);
                ctx.quadraticCurveTo(cx - w * scaleW * 0.28, cy - h * scaleH * 0.62 + dy, cx, cy - h * scaleH * 0.5 + dy);
                ctx.quadraticCurveTo(cx + w * scaleW * 0.28, cy - h * scaleH * 0.62 + dy, cx + w * scaleW / 2, cy + dy);
                ctx.quadraticCurveTo(cx + w * scaleW * 0.30, cy + h * scaleH * 0.66 + dy, cx, cy + h * scaleH * 0.58 + dy);
                ctx.quadraticCurveTo(cx - w * scaleW * 0.30, cy + h * scaleH * 0.66 + dy, cx - w * scaleW / 2, cy + dy);
                ctx.closePath();
            }
            mouthPath(1.1, 1.14, 0);
            var og = ctx.createLinearGradient(0, cy - h * 0.6, 0, cy + h * 0.7);
            og.addColorStop(0, lipL); og.addColorStop(0.5, lip); og.addColorStop(1, lipD);
            ctx.fillStyle = og; ctx.fill();

            mouthPath(0.94, 0.94, 1.5 * s);
            var ig = ctx.createRadialGradient(cx, cy + h * 0.18, 4, cx, cy, w * 0.55);
            ig.addColorStop(0, "#7a2d22"); ig.addColorStop(0.55, "#4c1712"); ig.addColorStop(1, "#2b0c0a");
            ctx.fillStyle = ig; ctx.fill();

            ctx.save();
            mouthPath(0.94, 0.94, 1.5 * s); ctx.clip();
            if (open > 0.14) {  // upper teeth
                ctx.fillStyle = "#f7f3e8";
                ctx.beginPath();
                ctx.roundRect(cx - w * 0.34, cy - h * 0.52, w * 0.68, h * 0.34, 5 * s);
                ctx.fill();
                ctx.strokeStyle = "rgba(0,0,0,0.14)"; ctx.lineWidth = 1.4 * s;
                [-0.17, 0, 0.17].forEach(function (fx) {
                    ctx.beginPath(); ctx.moveTo(cx + w * fx, cy - h * 0.5);
                    ctx.lineTo(cx + w * fx, cy - h * 0.2); ctx.stroke();
                });
            }
            if (open > 0.42) {  // tongue
                ctx.beginPath();
                ctx.ellipse(cx, cy + h * 0.52, w * 0.30, h * 0.30, 0, 0, Math.PI * 2);
                ctx.fillStyle = "#b5524c"; ctx.fill();
                ctx.beginPath();
                ctx.ellipse(cx, cy + h * 0.44, w * 0.20, h * 0.16, 0, 0, Math.PI * 2);
                ctx.fillStyle = "rgba(255,160,150,0.45)"; ctx.fill();
            }
            ctx.restore();

            ctx.beginPath();
            ctx.ellipse(cx - w * 0.2, cy - h * 0.52, w * 0.16, 2.6 * s, -0.15, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(255,255,255,0.28)"; ctx.fill();
            ctx.restore();
        }

        function drawGuides() {
            if (!state.showGuides) return;
            ctx.save();
            ctx.strokeStyle = "rgba(0,210,255,0.9)"; ctx.fillStyle = "rgba(0,210,255,0.95)";
            ctx.lineWidth = 1.6; ctx.font = "600 15px system-ui, sans-serif";
            function cross(x, y, label) {
                ctx.beginPath();
                ctx.moveTo(x - 18, y); ctx.lineTo(x + 18, y);
                ctx.moveTo(x, y - 18); ctx.lineTo(x, y + 18); ctx.stroke();
                ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.stroke();
                ctx.fillText(label, x + 22, y - 10);
            }
            cross(state.mouth.x * SIZE, state.mouth.y * SIZE, "mouth");
            var sp = state.eyes.spacing * SIZE / 2;
            cross(state.eyes.x * SIZE - sp, state.eyes.y * SIZE, "eye");
            cross(state.eyes.x * SIZE + sp, state.eyes.y * SIZE, "eye");
            ctx.restore();
        }

        /* ---------- main draw ---------- */
        function draw(now, audio) {
            audio = audio || {};
            var dt = clamp((now - lastDrawAt) / 1000, 0.001, 0.1);
            lastDrawAt = now;

            // Mouth interpolation: fast attack, smooth release.
            var target = classifyViseme(audio);
            var attack = 1 - Math.exp(-dt / 0.012);
            var release = 1 - Math.exp(-dt / 0.070);
            mouth.open = lerp(mouth.open, target.open, target.open > mouth.open ? attack : release);
            var shapeT = 1 - Math.exp(-dt / 0.030);
            mouth.width = lerp(mouth.width, target.width, shapeT);
            mouth.round = lerp(mouth.round, target.round, shapeT);
            mouth.alpha = lerp(mouth.alpha, target.name === "rest" ? 0.94 : 1, shapeT);
            if (target.name !== mouth.name) {
                mouth.name = target.name;
                if (visemeLabelEl) visemeLabelEl.textContent = "Mouth: " + target.name.replace("_", " ");
            }

            // Blink scheduling: every 3-6s, ~160ms lid travel.
            if (now >= nextBlinkAt && !blinkStart) blinkStart = now;
            var blinkAmt = 0;
            if (blinkStart) {
                var bt = (now - blinkStart) / 160;
                if (bt >= 1) { blinkStart = 0; nextBlinkAt = now + 3000 + Math.random() * 3000; }
                else blinkAmt = bt < 0.45 ? bt / 0.45 : 1 - (bt - 0.45) / 0.55;
            }

            // Background.
            var bg = ctx.createRadialGradient(256, 210, 60, 256, 256, 380);
            bg.addColorStop(0, shade(state.background, 16));
            bg.addColorStop(1, shade(state.background, -22));
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, SIZE, SIZE);

            // Idle breathing / sway + speaking bob (whole portrait+rig).
            var t = now / 1000;
            var breathe = 1 + Math.sin(t * 1.7) * 0.006;
            var swayX = Math.sin(t * 0.9) * 2.2;
            var swayY = Math.cos(t * 1.25) * 1.8 - mouth.open * 2.4;
            var tilt = Math.sin(t * 0.7) * 0.006 + (audio.speaking ? Math.sin(t * 6.5) * 0.004 * mouth.open : 0);

            ctx.save();
            ctx.translate(SIZE / 2 + swayX, SIZE / 2 + swayY);
            ctx.rotate(tilt);
            ctx.scale(breathe, breathe);
            ctx.translate(-SIZE / 2, -SIZE / 2);

            var baseImg = images[state.preset];
            if (state.preset === "illustrated") {
                ctx.drawImage(illustratedBase(), 0, 0);
                refreshEyelidSample(null);
            } else if (baseImg && baseImg.naturalWidth) {
                drawCover(ctx, baseImg);
                refreshEyelidSample(baseImg);
            } else {
                // Image still loading: illustrated placeholder, zero blank wait.
                ctx.drawImage(illustratedBase(), 0, 0);
            }

            var isBrice = state.preset === "brice" && global.BRICE_LIFE_PATCHES;
            if (isBrice && baseImg && baseImg.naturalWidth) {
                // Slow idle head sway: crossfade real tilt frames.
                var sway = Math.sin(t * 0.38);
                drawLifePatch("tiltLeft", clamp(-sway, 0, 1) * 0.5, baseImg);
                drawLifePatch("tiltRight", clamp(sway, 0, 1) * 0.5, baseImg);
                // Occasional brow raise (emphasis / listening).
                if (now >= nextBrowAt && !browStart) browStart = now;
                if (browStart) {
                    var bt2 = (now - browStart) / 950;
                    if (bt2 >= 1) { browStart = 0; nextBrowAt = now + 5000 + Math.random() * 7000; }
                    else drawLifePatch("brow", Math.sin(bt2 * Math.PI) * 0.65, baseImg);
                }
            }

            var eyeCx = state.eyes.x * SIZE, eyeCy = state.eyes.y * SIZE;
            var sp = state.eyes.spacing * SIZE / 2;
            var drawnEyes = state.preset === "illustrated" || state.drawEyes;
            if (!(isBrice && lifePatchMasked.blink)) {
                drawEye(eyeCx - sp, eyeCy, state.eyes.scale, blinkAmt, drawnEyes);
                drawEye(eyeCx + sp, eyeCy, state.eyes.scale, blinkAmt, drawnEyes);
            }
            drawGlasses();
            drawMouth(now, baseImg);
            if (isBrice) drawLifePatch("blink", blinkAmt, baseImg);
            ctx.restore();

            // Speaking/listening ring.
            var ringAlpha = audio.speaking ? 0.55 + mouth.open * 0.45
                : (audio.listening ? 0.3 + 0.22 * Math.sin(now / 220) : 0.14);
            ctx.save();
            ctx.globalAlpha = clamp(ringAlpha, 0, 1);
            ctx.strokeStyle = audio.speaking ? "#ff3b30" : "#00d2ff";
            ctx.lineWidth = audio.speaking ? 4 : 2.5;
            ctx.beginPath();
            ctx.roundRect(7, 7, SIZE - 14, SIZE - 14, 26);
            ctx.stroke();
            ctx.restore();

            drawGuides();
        }

        /* ---------- drag-to-align ---------- */
        var drag = null;
        function canvasPos(ev) {
            var r = canvas.getBoundingClientRect();
            return {
                x: (ev.clientX - r.left) / r.width * SIZE,
                y: (ev.clientY - r.top) / r.height * SIZE
            };
        }
        canvas.addEventListener("pointerdown", function (ev) {
            var p = canvasPos(ev);
            var mx = state.mouth.x * SIZE, my = state.mouth.y * SIZE;
            var ex = state.eyes.x * SIZE, ey = state.eyes.y * SIZE;
            var dMouth = Math.hypot(p.x - mx, p.y - my);
            var dEyes = Math.hypot(p.x - ex, p.y - ey);
            var kind = dMouth < 72 && dMouth <= dEyes ? "mouth" : (dEyes < 82 ? "eyes" : "portrait");
            drag = { kind: kind, startX: p.x, startY: p.y,
                     mouth: { x: state.mouth.x, y: state.mouth.y },
                     eyes: { x: state.eyes.x, y: state.eyes.y },
                     portraitX: state.portraitX, portraitY: state.portraitY };
            canvas.setPointerCapture(ev.pointerId);
            ev.preventDefault();
        });
        canvas.addEventListener("pointermove", function (ev) {
            if (!drag) return;
            var p = canvasPos(ev);
            var dx = (p.x - drag.startX) / SIZE, dy = (p.y - drag.startY) / SIZE;
            if (drag.kind === "mouth") {
                state.mouth.x = clamp(drag.mouth.x + dx, 0.15, 0.85);
                state.mouth.y = clamp(drag.mouth.y + dy, 0.2, 0.95);
            } else if (drag.kind === "eyes") {
                state.eyes.x = clamp(drag.eyes.x + dx, 0.15, 0.85);
                state.eyes.y = clamp(drag.eyes.y + dy, 0.1, 0.85);
            } else {
                state.portraitX = clamp(drag.portraitX + dx, -0.5, 0.5);
                state.portraitY = clamp(drag.portraitY + dy, -0.5, 0.5);
            }
            sampleKey = "";
            syncControls();
            draw(performance.now(), {});
        });
        ["pointerup", "pointercancel"].forEach(function (type) {
            canvas.addEventListener(type, function () { if (drag) { drag = null; save(); } });
        });

        /* ---------- controls ---------- */
        var SLIDERS = [
            ["avatarMouthX", function () { return state.mouth.x * 100; }, function (v) { state.mouth.x = v / 100; }],
            ["avatarMouthY", function () { return state.mouth.y * 100; }, function (v) { state.mouth.y = v / 100; }],
            ["avatarMouthScale", function () { return state.mouth.scale * 100; }, function (v) { state.mouth.scale = v / 100; }],
            ["avatarEyeX", function () { return state.eyes.x * 100; }, function (v) { state.eyes.x = v / 100; }],
            ["avatarEyeY", function () { return state.eyes.y * 100; }, function (v) { state.eyes.y = v / 100; }],
            ["avatarEyeScale", function () { return state.eyes.scale * 100; }, function (v) { state.eyes.scale = v / 100; }],
            ["avatarEyeSpacing", function () { return state.eyes.spacing * 1000; }, function (v) { state.eyes.spacing = v / 1000; }],
            ["avatarPortraitZoom", function () { return state.portraitZoom * 100; }, function (v) { state.portraitZoom = v / 100; }]
        ];
        var SELECTS = [
            ["avatarStyleSelect", "preset"], ["hairStyleSelect", "hairStyle"],
            ["glassesSelect", "glasses"], ["facialHairSelect", "facialHair"],
            ["expressionSelect", "expression"]
        ];
        var TOGGLES = [
            ["avatarGuidesToggle", "showGuides"], ["avatarDrawEyesToggle", "drawEyes"],
            ["avatarMouthToggle", "mouthOverlay"]
        ];
        var SWATCHES = [
            ["skinSwatches", SKIN_TONES, "skin"], ["hairColorSwatches", HAIR_COLORS, "hairColor"],
            ["shirtSwatches", SHIRT_COLORS, "shirt"], ["bgSwatches", BG_COLORS, "background"]
        ];

        function buildSwatches() {
            SWATCHES.forEach(function (cfg) {
                var box = document.getElementById(cfg[0]);
                if (!box) return;
                box.innerHTML = "";
                cfg[1].forEach(function (color) {
                    var b = document.createElement("button");
                    b.type = "button";
                    b.className = "avatarSwatch" + (state[cfg[2]] === color ? " selected" : "");
                    b.style.background = color;
                    b.title = color;
                    b.setAttribute("aria-label", color);
                    b.addEventListener("click", function () {
                        state[cfg[2]] = color;
                        save(); buildSwatches(); draw(performance.now(), {});
                    });
                    box.appendChild(b);
                });
            });
        }

        function syncControls() {
            SLIDERS.forEach(function (cfg) {
                var el = document.getElementById(cfg[0]);
                if (el) el.value = Math.round(cfg[1]());
                var out = document.getElementById(cfg[0] + "Val");
                if (out) out.textContent = Math.round(cfg[1]()) + (cfg[0] === "avatarEyeSpacing" ? "" : "%");
            });
            SELECTS.forEach(function (cfg) {
                var el = document.getElementById(cfg[0]);
                if (el) el.value = state[cfg[1]];
            });
            TOGGLES.forEach(function (cfg) {
                var el = document.getElementById(cfg[0]);
                if (el) el.checked = !!state[cfg[1]];
            });
            var lip = document.getElementById("avatarLipColor");
            if (lip) lip.value = state.lipColor;
        }

        function setUploadStatus(text) {
            var el = document.getElementById("avatarUploadStatus");
            if (el) el.textContent = text || "";
        }

        function handleUpload(file) {
            if (!file) return;
            if (!/^image\//.test(file.type)) { setUploadStatus("That file is not an image."); return; }
            var reader = new FileReader();
            reader.onerror = function () { setUploadStatus("Could not read that image."); };
            reader.onload = function () {
                var img = new Image();
                img.onerror = function () { setUploadStatus("Could not decode that image."); };
                img.onload = function () {
                    // Downscale before localStorage so a phone photo fits the quota.
                    var max = 768;
                    var scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
                    var c = document.createElement("canvas");
                    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
                    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
                    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
                    var data = file.type === "image/png" ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.87);
                    customImageData = data;
                    loadImage("custom", data);
                    state.preset = "custom";
                    sampleKey = "";
                    var stored = true;
                    try { localStorage.setItem(IMAGE_KEY, data); } catch (e) { stored = false; }
                    save(); syncControls(); draw(performance.now(), {});
                    setUploadStatus(stored
                        ? "Custom portrait saved on this device. Drag the mouth/eyes or use the sliders to align them."
                        : "Portrait loaded for this session, but it is too big to save on this device.");
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        }

        function bindControls() {
            visemeLabelEl = document.getElementById("avatarVisemeLabel");
            buildSwatches();
            syncControls();
            SLIDERS.forEach(function (cfg) {
                var el = document.getElementById(cfg[0]);
                if (!el) return;
                el.addEventListener("input", function () {
                    cfg[2](Number(el.value));
                    sampleKey = "";
                    syncControls(); save(); draw(performance.now(), {});
                });
            });
            SELECTS.forEach(function (cfg) {
                var el = document.getElementById(cfg[0]);
                if (!el) return;
                el.addEventListener("change", function () {
                    if (cfg[1] === "preset" && el.value === "custom" && !customImageData) {
                        var up = document.getElementById("avatarUploadInput");
                        setUploadStatus("Upload a portrait first — then it becomes your custom avatar.");
                        if (up) up.click();
                        el.value = state.preset;
                        return;
                    }
                    if (cfg[1] === "preset") {
                        rememberCalibration();
                        state.preset = el.value;
                        applyCalibration(el.value);
                    } else {
                        state[cfg[1]] = el.value;
                    }
                    sampleKey = "";
                    save(); draw(performance.now(), {});
                });
            });
            TOGGLES.forEach(function (cfg) {
                var el = document.getElementById(cfg[0]);
                if (!el) return;
                el.addEventListener("change", function () {
                    state[cfg[1]] = el.checked;
                    save(); draw(performance.now(), {});
                });
            });
            var lip = document.getElementById("avatarLipColor");
            if (lip) lip.addEventListener("input", function () {
                state.lipColor = lip.value; save(); draw(performance.now(), {});
            });
            var upload = document.getElementById("avatarUploadInput");
            if (upload) upload.addEventListener("change", function () {
                handleUpload(upload.files && upload.files[0]);
                upload.value = "";
            });
            var removeBtn = document.getElementById("avatarRemoveCustomBtn");
            if (removeBtn) removeBtn.addEventListener("click", function () {
                customImageData = "";
                delete images.custom;
                try { localStorage.removeItem(IMAGE_KEY); } catch (e) {}
                if (state.preset === "custom") { state.preset = "brice"; applyCalibration("brice"); }
                sampleKey = "";
                save(); syncControls(); draw(performance.now(), {});
                setUploadStatus("Custom portrait removed from this device.");
            });
            var calibBtn = document.getElementById("avatarCalibResetBtn");
            if (calibBtn) calibBtn.addEventListener("click", function () {
                if (state.calibrations) delete state.calibrations[state.preset];
                var cal = PRESET_CALIBRATION[state.preset] || PRESET_CALIBRATION.brice;
                state.mouth = Object.assign({}, cal.mouth);
                state.eyes = Object.assign({}, cal.eyes);
                state.portraitZoom = cal.portraitZoom; state.portraitX = cal.portraitX; state.portraitY = cal.portraitY;
                sampleKey = "";
                save(); syncControls(); draw(performance.now(), {});
            });
            var luxBtn = document.getElementById("avatarLuxBtn");
            if (luxBtn) luxBtn.addEventListener("click", function () {
                Object.assign(state, {
                    preset: "illustrated", skin: SKIN_TONES[1], hairStyle: "mullet",
                    hairColor: "#111111", glasses: "seventies", facialHair: "toothbrush",
                    shirt: "#f2f2f2", background: "#101010", expression: "flat",
                    mouth: { x: 0.5, y: 0.65, scale: 1 }, eyes: { x: 0.5, y: 0.42, scale: 1, spacing: 0.168 }
                });
                sampleKey = "";
                save(); buildSwatches(); syncControls(); draw(performance.now(), {});
            });
            var resetBtn = document.getElementById("avatarResetBtn");
            if (resetBtn) resetBtn.addEventListener("click", function () {
                state = defaults();
                sampleKey = "";
                save(); buildSwatches(); syncControls(); draw(performance.now(), {});
            });
        }

        draw(performance.now(), {});

        return {
            draw: draw,
            bindControls: bindControls,
            render: function () { draw(performance.now(), {}); },
            getState: function () { return state; }
        };
    }

    var api = { create: createRig, classifyViseme: classifyViseme, defaults: defaults, migrate: migrate };
    global.BriceAvatarRig = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
