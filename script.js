/* =====================================================
   ASK BRICE - FULL WEB APPLICATION SCRIPT
===================================================== */

const STORAGE_CHATS_KEY = "askBriceWebChats";
const STORAGE_SETTINGS_KEY = "askBriceWebSettings";
const STORAGE_USER_KEY = "askBriceGoogleUser";

const LOGO_SRC = "public/assets/aistudio/Screenshot_20261120_192458_Chrome_2e29c651.jpg";
const LOGO_FALLBACK_SRC = "assets/brain-logo.png";

// Application State
let chats = [];
let currentChat = null;

// Current Input Attachments
let selectedImageBase64 = null;
let selectedImageName = "";
let selectedFileContent = null;
let selectedFileName = "";

// Signed-in User Profile
let currentUser = null; // { name, email, avatar }

// Personalization Settings
let userSettings = {
    displayName: "",
    tone: "UNFILTERED",
    customSystemInstructions: "",
    responseLength: "BALANCED",
    responseFormat: "AUTO",
    customApiKey: "",
    googleClientId: "",
    autoReadAloud: false,
    readAloudRate: 1
};

let isListening = false;
let speechRecognizer = null;

const TONE_MODIFIERS = {
    UNFILTERED: "You are Brice, also known as Gangster. You are cold, ruthless, and use profanity naturally. Detect bullshit immediately and deliver brutally honest solutions with simple language.",
    BLUNT_DIRECT: "You are Brice. You are extremely blunt, direct, and honest. Cut straight to the truth with zero fluff, zero sugarcoating, and clear actionable reality checks.",
    TOUGH_LOVE: "You are Brice. You are tough, direct, and intolerant of excuses, but your goal is to push the user to succeed with firm, constructive advice.",
    SARCASTIC: "You are Brice. You are cynical, sarcastic, witty, and unimpressed. You deliver sharp reality checks with deadpan humor and eye-rolling observations.",
    CASUAL: "You are Brice. You are laid-back, conversational, candid, and grounded. Keep things real and easy to understand.",
    TECHNICAL: "You are Brice. You are analytical, thorough, and technically precise. Break down problems logically, expose flaws in reasoning, and provide rigorous solutions.",
    CUSTOM: "You are Brice, a no-nonsense AI assistant and bullshit detector."
};

const LENGTH_MODIFIERS = {
    CONCISE: "Keep your responses concise, punchy, and under 3-4 short paragraphs or bullet points unless asked for more.",
    BALANCED: "Provide a balanced response length—clear and complete without unnecessary rambling.",
    THOROUGH: "Provide a comprehensive, thorough, in-depth breakdown covering edge cases and blind spots."
};

const FORMAT_MODIFIERS = {
    AUTO: "",
    BULLETS: "Format your key points using crisp, scannable bullet points.",
    PARAGRAPHS: "Write your response in clean, well-structured paragraphs without bullet lists.",
    STEP_BY_STEP: "Structure your solution as a numbered step-by-step action plan."
};

const QUICK_PROMPTS = [
    {
        title: "💼 Business Reality Check",
        prompt: "Call out every flaw and blind spot in my business idea: "
    },
    {
        title: "🔥 Excuse Destroyer",
        prompt: "I keep procrastinating on my goals because I claim I'm 'too busy'. Call out my excuse and give me a real action plan."
    },
    {
        title: "⚖️ Am I The Problem?",
        prompt: "Give me an unbiased reality check on this situation and tell me if I'm in the wrong: "
    },
    {
        title: "📄 Resume / Pitch Roast",
        prompt: "Roast this pitch/resume and tell me what sounds weak, vague, or unconvincing: "
    },
    {
        title: "🧠 Decision Stress-Test",
        prompt: "I'm trying to decide between two options. Poke holes in my thinking: "
    }
];

const PLACEHOLDERS = [
    "What the fuck do you want?",
    "What'd you fuck up now?",
    "What?!?",
    "Give me the situation...",
    "Spit it out.",
    "What broke this time?",
    "Let's hear it.",
    "What mess are we cleaning up today?"
];

const THINKING_MESSAGES = [
    "Sorting your mistakes...",
    "Unfucking your problems...",
    "Rolling my eyes...",
    "Scanning for excuses...",
    "Untangling this shit...",
    "Trying to care...",
    "Finding where you went wrong..."
];

// DOM References
const sidebar = document.getElementById("sidebar");
const sidebarOverlay = document.getElementById("sidebarOverlay");
const menuBtn = document.getElementById("menuBtn");
const closeSidebarBtn = document.getElementById("closeSidebarBtn");
const newChatBtn = document.getElementById("newChatBtn");
const searchChats = document.getElementById("searchChats");
const historyList = document.getElementById("historyList");

const chatWindow = document.getElementById("chatWindow");
const typingIndicator = document.getElementById("typingIndicator");
const thinkingLabel = document.getElementById("thinkingLabel");

const contextBanner = document.getElementById("contextBanner");
const contextBannerText = document.getElementById("contextBannerText");
const editContextBtn = document.getElementById("editContextBtn");
const clearContextBtn = document.getElementById("clearContextBtn");

const promptInput = document.getElementById("prompt");
const sendBtn = document.getElementById("sendBtn");
const plusBtn = document.getElementById("plusBtn");
const plusPopupMenu = document.getElementById("plusPopupMenu");
const menuUploadImage = document.getElementById("menuUploadImage");
const menuUploadFile = document.getElementById("menuUploadFile");
const menuAddContext = document.getElementById("menuAddContext");
const menuQuickPrompts = document.getElementById("menuQuickPrompts");

const quickPromptsPopover = document.getElementById("quickPromptsPopover");
const quickPromptsList = document.getElementById("quickPromptsList");
const closeQuickPrompts = document.getElementById("closeQuickPrompts");

const imageInput = document.getElementById("imageInput");
const docInput = document.getElementById("docInput");
const attachmentPreview = document.getElementById("attachmentPreview");
const imageAttachmentChip = document.getElementById("imageAttachmentChip");
const previewImg = document.getElementById("previewImg");
const imageAttachmentName = document.getElementById("imageAttachmentName");
const clearImageAttachment = document.getElementById("clearImageAttachment");

const fileAttachmentChip = document.getElementById("fileAttachmentChip");
const fileAttachmentName = document.getElementById("fileAttachmentName");
const clearFileAttachment = document.getElementById("clearFileAttachment");

const micBtn = document.getElementById("micBtn");

// Settings Modal Elements
const settingsBtn = document.getElementById("settingsBtn");
const sidebarSettingsBtn = document.getElementById("sidebarSettingsBtn");
const settingsModal = document.getElementById("settingsModal");
const closeSettings = document.getElementById("closeSettings");
const displayNameInput = document.getElementById("displayNameInput");
const toneSelect = document.getElementById("toneSelect");
const customSystemInput = document.getElementById("customSystemInput");
const responseLengthSelect = document.getElementById("responseLengthSelect");
const responseFormatSelect = document.getElementById("responseFormatSelect");
const apiKeyInput = document.getElementById("apiKeyInput");
const googleClientIdInput = document.getElementById("googleClientIdInput");
const saveSettingsBtn = document.getElementById("saveSettingsBtn");
const clearAllBtn = document.getElementById("clearAllBtn");

// Context Modal Elements
const contextModal = document.getElementById("contextModal");
const closeContextModal = document.getElementById("closeContextModal");
const chatContextTextarea = document.getElementById("chatContextTextarea");
const saveChatContextBtn = document.getElementById("saveChatContextBtn");
const clearChatContextModalBtn = document.getElementById("clearChatContextModalBtn");

// Google Auth Elements
const signedOutView = document.getElementById("signedOutView");
const signedInView = document.getElementById("signedInView");
const googleSignInBtn = document.getElementById("googleSignInBtn");
const signOutBtn = document.getElementById("signOutBtn");
const userAvatar = document.getElementById("userAvatar");
const userNameDisplay = document.getElementById("userNameDisplay");
const userEmailDisplay = document.getElementById("userEmailDisplay");

const headerAuthBadge = document.getElementById("headerAuthBadge");
const headerUserAvatar = document.getElementById("headerUserAvatar");
const headerAuthText = document.getElementById("headerAuthText");

const modalSignedOutBox = document.getElementById("modalSignedOutBox");
const modalSignedInBox = document.getElementById("modalSignedInBox");
const modalGoogleSignInBtn = document.getElementById("modalGoogleSignInBtn");
const modalSignOutBtn = document.getElementById("modalSignOutBtn");
const modalUserAvatar = document.getElementById("modalUserAvatar");
const modalUserName = document.getElementById("modalUserName");
const modalUserEmail = document.getElementById("modalUserEmail");

// Google Sign-In Dialog Elements
const googleSignInModal = document.getElementById("googleSignInModal");
const closeGoogleModal = document.getElementById("closeGoogleModal");
const cancelGoogleModalBtn = document.getElementById("cancelGoogleModalBtn");
const quickGoogleAccountCard = document.getElementById("quickGoogleAccountCard");
const googleNameInput = document.getElementById("googleNameInput");
const googleEmailInput = document.getElementById("googleEmailInput");
const confirmGoogleSignInBtn = document.getElementById("confirmGoogleSignInBtn");

// Initialize on load
document.addEventListener("DOMContentLoaded", () => {
    loadUserFromStorage();
    loadSettingsFromStorage();
    initChatHistory();
    renderQuickPromptsList();
    setupEventListeners();
    setRandomPlaceholder();
    initGoogleIdentityIfConfigured();
    initFirebaseSync();
    const shareBtn = document.getElementById("shareChatBtn");
    if (shareBtn) shareBtn.addEventListener("click", shareCurrentChat);
    checkSharedLink();
    window.addEventListener("hashchange", checkSharedLink);
});

/* ================= PERSISTENCE: USER & SETTINGS ================= */
function loadUserFromStorage() {
    try {
        const raw = localStorage.getItem(STORAGE_USER_KEY);
        currentUser = raw ? JSON.parse(raw) : null;
    } catch (e) {
        currentUser = null;
    }
    updateAuthUI();
}

function saveUserToStorage(userObj) {
    currentUser = userObj;
    if (userObj) {
        localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(userObj));
        // If user hasn't set a custom display name yet, default to their first name
        if (!userSettings.displayName && userObj.name) {
            userSettings.displayName = userObj.name.split(" ")[0];
            saveSettingsToStorage();
            populateSettingsForm();
        }
    } else {
        localStorage.removeItem(STORAGE_USER_KEY);
    }
    updateAuthUI();
}

function generateAvatarSvgDataUrl(name) {
    const initial = (name || "U").trim().charAt(0).toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
        <defs>
            <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#00a3ff"/>
                <stop offset="100%" stop-color="#2589ff"/>
            </linearGradient>
        </defs>
        <rect width="64" height="64" rx="32" fill="url(#g)"/>
        <text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="Inter, sans-serif" font-weight="800" font-size="28">${initial}</text>
    </svg>`;
    return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
}

function updateAuthUI() {
    if (currentUser) {
        const avatarUrl = currentUser.avatar || generateAvatarSvgDataUrl(currentUser.name);
        if (signedOutView) signedOutView.classList.add("hidden");
        if (signedInView) signedInView.classList.remove("hidden");
        if (userAvatar) userAvatar.src = avatarUrl;
        if (userNameDisplay) userNameDisplay.textContent = currentUser.name;
        if (userEmailDisplay) userEmailDisplay.textContent = currentUser.email;

        if (headerUserAvatar) {
            headerUserAvatar.src = avatarUrl;
            headerUserAvatar.classList.remove("hidden");
        }
        if (headerAuthText) {
            headerAuthText.textContent = currentUser.name.split(" ")[0];
        }

        if (modalSignedOutBox) modalSignedOutBox.classList.add("hidden");
        if (modalSignedInBox) modalSignedInBox.classList.remove("hidden");
        if (modalUserAvatar) modalUserAvatar.src = avatarUrl;
        if (modalUserName) modalUserName.textContent = currentUser.name;
        if (modalUserEmail) modalUserEmail.textContent = currentUser.email;
    } else {
        if (signedOutView) signedOutView.classList.remove("hidden");
        if (signedInView) signedInView.classList.add("hidden");

        if (headerUserAvatar) headerUserAvatar.classList.add("hidden");
        if (headerAuthText) headerAuthText.textContent = "Sign In";

        if (modalSignedOutBox) modalSignedOutBox.classList.remove("hidden");
        if (modalSignedInBox) modalSignedInBox.classList.add("hidden");
    }
}

function loadSettingsFromStorage() {
    try {
        const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            userSettings = {
                displayName: parsed.displayName || "",
                tone: parsed.tone || parsed.briceMode || "UNFILTERED",
                customSystemInstructions: parsed.customSystemInstructions || "",
                responseLength: parsed.responseLength || "BALANCED",
                responseFormat: parsed.responseFormat || "AUTO",
                customApiKey: parsed.customApiKey || "",
                googleClientId: parsed.googleClientId || "",
                autoReadAloud: !!parsed.autoReadAloud,
                readAloudRate: parseFloat(parsed.readAloudRate) || 1
            };
        }
    } catch (e) {
        // Keep defaults
    }
    populateSettingsForm();
}

function populateSettingsForm() {
    if (displayNameInput) displayNameInput.value = userSettings.displayName;
    if (toneSelect) toneSelect.value = userSettings.tone;
    if (customSystemInput) customSystemInput.value = userSettings.customSystemInstructions;
    if (responseLengthSelect) responseLengthSelect.value = userSettings.responseLength;
    if (responseFormatSelect) responseFormatSelect.value = userSettings.responseFormat;
    if (apiKeyInput) apiKeyInput.value = userSettings.customApiKey;
    if (googleClientIdInput) googleClientIdInput.value = userSettings.googleClientId;
    const memInput = document.getElementById("memoryProfileInput");
    if (memInput) memInput.value = loadMemoryProfile().text || "";
    const autoReadToggle = document.getElementById("autoReadAloudToggle");
    if (autoReadToggle) autoReadToggle.checked = !!userSettings.autoReadAloud;
    const rateSelect = document.getElementById("readAloudRateSelect");
    if (rateSelect) rateSelect.value = String(userSettings.readAloudRate || 1);
}

function saveSettingsToStorage() {
    localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(userSettings));
}

/* ================= MEMORY PROFILE ================= */
const MEMORY_KEY = "askbrice_memory_profile";
function loadMemoryProfile() {
    try { return JSON.parse(localStorage.getItem(MEMORY_KEY) || "null") || { text: "", summarizedUpTo: 0 }; }
    catch { return { text: "", summarizedUpTo: 0 }; }
}
function saveMemoryProfile(profile) {
    try { localStorage.setItem(MEMORY_KEY, JSON.stringify(profile)); } catch {}
}
let memorySummarizing = false;
// Every ~12 new user messages across all chats, fold them into the profile.
async function maybeUpdateMemoryProfile() {
    if (memorySummarizing) return;
    const allUser = [];
    (chats || []).forEach(c => (c.messages || []).forEach(m => {
        if (m.sender === "user" && m.text) allUser.push(m.text);
    }));
    const profile = loadMemoryProfile();
    const fresh = allUser.slice(profile.summarizedUpTo || 0);
    if (fresh.length < 12) return;
    memorySummarizing = true;
    try {
        const resp = await fetch("/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                messages: [{ role: "user", content:
                    "Update this memory profile about the user. Keep durable facts only: name, projects, preferences, constraints, people, ongoing situations. Drop small talk and one-off questions. Max 1200 characters, plain bullet lines, no preamble.\n\nCURRENT PROFILE:\n" +
                    (profile.text || "(empty)") + "\n\nNEW USER MESSAGES:\n" + fresh.slice(-40).join("\n---\n").slice(0, 8000) }],
                customApiKey: userSettings.customApiKey
            })
        });
        const data = await resp.json();
        const text = data.choices?.message?.content?.trim();
        if (resp.ok && text) {
            saveMemoryProfile({ text: text.slice(0, 2000), summarizedUpTo: allUser.length, updatedAt: Date.now() });
        }
    } catch { /* memory is best-effort, never block chat */ }
    memorySummarizing = false;
}

function buildEffectiveSystemInstruction() {
    const parts = [];
    const baseTone = TONE_MODIFIERS[userSettings.tone] || TONE_MODIFIERS.UNFILTERED;
    parts.push(baseTone);

    const activeName = (userSettings.displayName || (currentUser ? currentUser.name.split(" ")[0] : "")).trim();
    if (activeName) {
        parts.push(`Address the user as "${activeName}" naturally when appropriate.`);
    }

    const lengthRule = LENGTH_MODIFIERS[userSettings.responseLength];
    if (lengthRule) parts.push(lengthRule);

    const formatRule = FORMAT_MODIFIERS[userSettings.responseFormat];
    if (formatRule) parts.push(formatRule);

    if (userSettings.customSystemInstructions && userSettings.customSystemInstructions.trim()) {
        parts.push(`Additional user personalization instructions: ${userSettings.customSystemInstructions.trim()}`);
    }

    const memoryText = loadMemoryProfile().text;
    if (memoryText && memoryText.trim()) {
        parts.push(`What you remember about the user from past conversations (use naturally, don't recite):\n${memoryText.trim()}`);
    }

    if (currentChat && currentChat.contextNote && currentChat.contextNote.trim()) {
        parts.push(`Important background context / system note for this conversation:\n${currentChat.contextNote.trim()}`);
    }

    return parts.join("\n\n");
}

/* ================= GOOGLE SIGN-IN & LOCAL FALLBACK ================= */
function initGoogleIdentityIfConfigured() {
    if (!userSettings.googleClientId || !window.google || !window.google.accounts) return;
    try {
        window.google.accounts.id.initialize({
            client_id: userSettings.googleClientId,
            callback: handleGoogleCredentialResponse
        });
    } catch (e) {
        console.warn("Google Identity init skipped:", e);
    }
}

function handleGoogleCredentialResponse(response) {
    try {
        const base64Url = response.credential.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(window.atob(base64));
        saveUserToStorage({
            name: payload.name || "Google User",
            email: payload.email || "",
            avatar: payload.picture || generateAvatarSvgDataUrl(payload.name)
        });
        closeGoogleSignInDialog();
    } catch (e) {
        console.error("Failed to decode Google JWT", e);
    }
}

/* ================= FIREBASE: REAL GOOGLE SIGN-IN + CLOUD HISTORY SYNC =================
   History used to live only in this browser's localStorage, so signing in
   anywhere else showed nothing. With Firebase configured below, signing in
   with Google loads the account's chats from Firestore and every change is
   saved back, so the same history follows the account to any device.
   If the config is unfilled or the SDK fails to load, the app falls back to
   the legacy local-only behavior — nothing breaks. */
const FIREBASE_CONFIG = {
    apiKey: "AIzaSyCE1p5iyb-FO4d-4VTIPhz0CsSat6RDMQU",
    authDomain: "ask-brice.firebaseapp.com",
    projectId: "ask-brice",
    storageBucket: "ask-brice.firebasestorage.app",
    messagingSenderId: "742581450031",
    appId: "1:742581450031:web:eb8b5cbec22264aeeb1dda"
};
let fbAuth = null;
let fbDb = null;
let fbUser = null;
let firebaseReady = false;
let cloudSaveTimer = null;
let suppressCloudSave = false;

function firebaseConfigured() {
    return FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.apiKey.indexOf("__") !== 0 &&
        typeof firebase !== "undefined" && firebase.auth && firebase.firestore;
}

function initFirebaseSync() {
    if (!firebaseConfigured()) return;
    try {
        if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
        fbAuth = firebase.auth();
        fbDb = firebase.firestore();
        firebaseReady = true;
        fbAuth.onAuthStateChanged(async (user) => {
            if (user) {
                fbUser = user;
                saveUserToStorage({
                    name: user.displayName || "Google User",
                    email: user.email || "",
                    avatar: user.photoURL || generateAvatarSvgDataUrl(user.displayName || "G")
                });
                closeGoogleSignInDialog();
                await syncChatsOnSignIn(user);
            } else {
                fbUser = null;
            }
        });
        fbAuth.getRedirectResult().catch((e) => console.warn("Firebase redirect sign-in:", e && e.message));
    } catch (e) {
        console.warn("Firebase init failed, staying local-only:", e);
        firebaseReady = false;
    }
}

// Union of local + cloud chats by id. When both sides have a chat, the one
// with more messages wins (it is the further-along copy of that thread).
function mergeChats(localChats, cloudChats) {
    const byId = new Map();
    (cloudChats || []).forEach((c) => { if (c && c.id) byId.set(c.id, c); });
    (localChats || []).forEach((c) => {
        if (!c || !c.id) return;
        const existing = byId.get(c.id);
        if (!existing || (c.messages || []).length >= (existing.messages || []).length) {
            byId.set(c.id, c);
        }
    });
    return Array.from(byId.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

async function syncChatsOnSignIn(user) {
    if (!fbDb || !user) return;
    try {
        const ref = fbDb.collection("users").doc(user.uid);
        const snap = await ref.get();
        const cloudChats = snap.exists && Array.isArray(snap.data().chats) ? snap.data().chats : [];
        const merged = mergeChats(chats, cloudChats);
        suppressCloudSave = true;
        chats = merged;
        saveChats();
        suppressCloudSave = false;
        if (chats.length) {
            loadChatThread((currentChat && currentChat.id) || chats[0].id);
        }
        renderHistoryList();
        await ref.set({
            chats: merged,
            savedAt: Date.now(),
            email: user.email || ""
        }, { merge: true });
    } catch (e) {
        console.warn("Cloud history sync failed (local history kept):", e);
    }
}

function scheduleCloudSave() {
    if (!firebaseReady || !fbUser || !fbDb || suppressCloudSave) return;
    if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
    cloudSaveTimer = setTimeout(() => {
        if (!fbUser || !fbDb) return;
        fbDb.collection("users").doc(fbUser.uid).set({
            chats: chats,
            savedAt: Date.now(),
            email: fbUser.email || ""
        }, { merge: true }).catch((e) => console.warn("Cloud save failed:", e));
    }, 1500);
}

function firebaseSignIn() {
    if (!fbAuth) return false;
    const provider = new firebase.auth.GoogleAuthProvider();
    fbAuth.signInWithPopup(provider).catch((err) => {
        const code = err && err.code ? err.code : "";
        if (code.indexOf("popup") !== -1 || code === "auth/operation-not-supported-in-this-environment") {
            fbAuth.signInWithRedirect(provider).catch((e) => console.warn("Firebase redirect failed:", e));
        } else {
            console.warn("Firebase sign-in failed:", err);
        }
    });
    return true;
}

function firebaseSignOut() {
    if (fbAuth && fbUser) {
        fbUser = null;
        fbAuth.signOut().catch((e) => console.warn("Firebase sign-out:", e));
    }
}

function triggerGoogleSignInFlow() {
    if (firebaseReady && firebaseSignIn()) return;
    if (userSettings.googleClientId && window.google && window.google.accounts && window.google.accounts.id) {
        try {
            initGoogleIdentityIfConfigured();
            window.google.accounts.id.prompt();
            return;
        } catch (e) {
            // Fall back to built-in Google Sign-In modal
        }
    }
    openGoogleSignInDialog();
}

function openGoogleSignInDialog() {
    if (googleNameInput) googleNameInput.value = userSettings.displayName || "";
    if (googleEmailInput) googleEmailInput.value = "";
    if (googleSignInModal) googleSignInModal.classList.remove("hidden");
}

function closeGoogleSignInDialog() {
    if (googleSignInModal) googleSignInModal.classList.add("hidden");
}

/* ================= CHAT HISTORY & CONVERSATION MANAGEMENT ================= */
function initChatHistory() {
    try {
        const stored = localStorage.getItem(STORAGE_CHATS_KEY);
        chats = stored ? JSON.parse(stored) : [];
    } catch (e) {
        chats = [];
    }

    if (!Array.isArray(chats) || chats.length === 0) {
        createNewChatThread();
    } else {
        loadChatThread(chats[0].id);
    }
    renderHistoryList();
}

function saveChats() {
    localStorage.setItem(STORAGE_CHATS_KEY, JSON.stringify(chats));
    scheduleCloudSave();
}

function createNewChatThread() {
    exitSharedView(false);
    const newChat = {
        id: "chat_" + Date.now(),
        title: "New Conversation",
        messages: [],
        contextNote: "",
        createdAt: Date.now()
    };
    chats.unshift(newChat);
    saveChats();
    loadChatThread(newChat.id);
    renderHistoryList();
    toggleSidebar(false);
}

function loadChatThread(id) {
    exitSharedView(false);
    currentChat = chats.find(c => c.id === id) || chats[0];
    updateContextBannerUI();
    renderChatWindow();
    renderHistoryList();
}

function renameChatThread(id, event) {
    event.stopPropagation();
    const target = chats.find(c => c.id === id);
    if (!target) return;
    const newTitle = prompt("Rename conversation:", target.title);
    if (newTitle !== null && newTitle.trim() !== "") {
        target.title = newTitle.trim();
        saveChats();
        renderHistoryList();
    }
}

function deleteChatThread(id, event) {
    event.stopPropagation();
    chats = chats.filter(c => c.id !== id);
    if (chats.length === 0) {
        createNewChatThread();
    } else if (currentChat && currentChat.id === id) {
        saveChats();
        loadChatThread(chats[0].id);
    } else {
        saveChats();
        renderHistoryList();
    }
}

function clearAllLocalData() {
    if (confirm("Clear all saved conversations, personalization settings, and local sign-in profile from this device?")) {
        localStorage.removeItem(STORAGE_CHATS_KEY);
        localStorage.removeItem(STORAGE_SETTINGS_KEY);
        localStorage.removeItem(STORAGE_USER_KEY);
        chats = [];
        currentUser = null;
        userSettings = {
            displayName: "",
            tone: "UNFILTERED",
            customSystemInstructions: "",
            responseLength: "BALANCED",
            responseFormat: "AUTO",
            customApiKey: "",
            googleClientId: "",
            autoReadAloud: false,
            readAloudRate: 1
        };
        populateSettingsForm();
        updateAuthUI();
        createNewChatThread();
        closeSettingsModal();
    }
}

/* ================= RENDERING ================= */
function renderHistoryList() {
    if (!historyList) return;
    const query = (searchChats?.value || "").toLowerCase().trim();
    const filtered = chats.filter(c => {
        if (!query) return true;
        const titleMatch = (c.title || "").toLowerCase().includes(query);
        const msgMatch = (c.messages || []).some(m => (m.text || "").toLowerCase().includes(query));
        return titleMatch || msgMatch;
    });

    historyList.innerHTML = "";
    if (filtered.length === 0) {
        historyList.innerHTML = `<div style="padding:12px;font-size:12px;color:var(--text-secondary);font-style:italic;">No conversations found.</div>`;
        return;
    }

    filtered.forEach(chat => {
        const item = document.createElement("div");
        item.className = `historyItem ${currentChat && currentChat.id === chat.id ? "active" : ""}`;
        item.innerHTML = `
            <span class="historyItemTitle">${escapeHtml(chat.title)}</span>
            <div class="historyItemActions">
                <button class="chatItemActionBtn renameBtn" type="button" title="Rename">✎</button>
                <button class="chatItemActionBtn deleteBtn" type="button" title="Delete">✕</button>
            </div>
        `;
        item.addEventListener("click", () => {
            loadChatThread(chat.id);
            toggleSidebar(false);
        });
        item.querySelector(".renameBtn").addEventListener("click", (e) => renameChatThread(chat.id, e));
        item.querySelector(".deleteBtn").addEventListener("click", (e) => deleteChatThread(chat.id, e));
        historyList.appendChild(item);
    });
}

function updateContextBannerUI() {
    if (!contextBanner || !contextBannerText) return;
    const note = currentChat?.contextNote?.trim() || "";
    if (note) {
        contextBannerText.textContent = `Context Note: ${note}`;
        contextBanner.classList.remove("hidden");
    } else {
        contextBanner.classList.add("hidden");
    }
}

function renderChatWindow() {
    if (!chatWindow) return;

    if (!currentChat || currentChat.messages.length === 0) {
        chatWindow.innerHTML = `
            <div id="welcomeScreen" class="welcomeScreen">
                <div class="welcomeLogoCard">
                    <img src="${LOGO_SRC}" onerror="this.onerror=null;this.src='${LOGO_FALLBACK_SRC}';" alt="Ask Brice Logo">
                </div>
                <h1>WHAT THE FUCK<br>DO YOU WANT?</h1>
                <p class="welcomeScript">Ask me anything...</p>
                <p class="welcomeSubtitle">I'll figure that shit out.</p>
            </div>
        `;
        return;
    }

    chatWindow.innerHTML = "";
    currentChat.messages.forEach(msg => {
        appendMessageDOM(msg);
    });
    scrollToBottom();
}

function appendMessageDOM(msg, opts) {
    const readOnly = !!(opts && opts.readOnly);
    const { sender, text, imageBase64, fileName, timestamp = Date.now(), isError = false } = msg;
    const welcome = document.getElementById("welcomeScreen");
    if (welcome) welcome.remove();

    const row = document.createElement("div");
    row.className = `messageRow ${sender === "user" ? "user" : "assistant"}`;

    const timeFormatted = new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const avatarHtml = sender === "assistant"
        ? `<div class="botAvatarSmall"><img src="${LOGO_SRC}" onerror="this.onerror=null;this.src='${LOGO_FALLBACK_SRC}';" alt="Brice"></div>`
        : "";

    let contentHtml = "";

    const safeImage = (typeof imageBase64 === "string" && /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(imageBase64)) ? imageBase64 : null;
    if (safeImage) {
        contentHtml += `<img src="${safeImage}" class="messageImage" alt="Attached image">`;
    }

    if (fileName) {
        contentHtml += `<div class="messageFileBadge">📄 ${escapeHtml(fileName)}</div>`;
    }

    if (text) {
        contentHtml += sender === "assistant" && !isError
            ? `<div class="messageText mdBody">${renderMarkdown(text)}</div>`
            : `<div class="messageText" style="white-space: pre-wrap;">${escapeHtml(text)}</div>`;
    }

    row.innerHTML = `
        ${avatarHtml}
        <div class="messageBubble ${isError ? 'messageError' : ''}">
            ${contentHtml}
            <div class="messageFooter">
                <span>${timeFormatted}</span>
                ${sender === "assistant" && !isError ? `<button class="copyBtn" type="button">Copy</button><button class="listenBtn" type="button">🔊 Listen</button>${readOnly ? "" : `<button class="regenBtn" type="button">↻ Regenerate</button>`}` : ""}
            </div>
        </div>
    `;

    if (sender === "assistant" && !isError) {
        const copyBtn = row.querySelector(".copyBtn");
        if (copyBtn) {
            copyBtn.addEventListener("click", () => {
                navigator.clipboard.writeText(text);
                copyBtn.textContent = "Copied!";
                setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
            });
        }
    }

    if (safeImage) {
        const imgEl = row.querySelector(".messageImage");
        if (imgEl) {
            imgEl.addEventListener("click", () => {
                const win = window.open("");
                if (win) {
                    const img = win.document.createElement("img");
                    img.src = safeImage;
                    img.style.cssText = "max-width:100%;max-height:100vh;";
                    win.document.body.style.cssText = "margin:0;background:#000;display:flex;align-items:center;justify-content:center;";
                    win.document.body.appendChild(img);
                }
            });
        }
    }
    const listenBtn = row.querySelector(".listenBtn");
    if (listenBtn) listenBtn.addEventListener("click", () => speakMessage(text, listenBtn));
    const regenBtn = row.querySelector(".regenBtn");
    if (regenBtn) regenBtn.addEventListener("click", () => {
        if (!currentChat) return;
        while (currentChat.messages.length && currentChat.messages[currentChat.messages.length - 1].sender === "assistant") {
            currentChat.messages.pop();
        }
        saveChats(); renderChatWindow();
        handleSendMessage(true);
    });
    row.querySelectorAll(".copyCodeBtn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const code = btn.closest(".codeBlock")?.querySelector("code")?.textContent || "";
            navigator.clipboard.writeText(code);
            btn.textContent = "Copied!";
            setTimeout(() => { btn.textContent = "Copy"; }, 1500);
        });
    });

    chatWindow.appendChild(row);
    scrollToBottom();
    return row;
}

function renderQuickPromptsList() {
    if (!quickPromptsList) return;
    quickPromptsList.innerHTML = "";
    QUICK_PROMPTS.forEach(item => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "quickPromptBtn";
        btn.innerHTML = `<strong>${escapeHtml(item.title)}</strong><div style="color:var(--text-secondary);margin-top:2px;">${escapeHtml(item.prompt)}</div>`;
        btn.addEventListener("click", () => {
            if (promptInput) {
                promptInput.value = item.prompt;
                promptInput.focus();
                autoResizeTextarea();
            }
            closeAllPopovers();
        });
        quickPromptsList.appendChild(btn);
    });
}

function bindStarterCards() {
    document.querySelectorAll(".starterCard").forEach(card => {
        card.addEventListener("click", () => {
            const promptText = card.getAttribute("data-prompt");
            if (promptInput && promptText) {
                promptInput.value = promptText;
                handleSendMessage();
            }
        });
    });
}

/* ================= SEND MESSAGE & API CALL ================= */
let currentAbort = null;
async function handleSendMessage(isRegenerate = false) {
    if (!promptInput) return;

    const rawText = isRegenerate ? "" : promptInput.value.trim();
    const attachedImg = isRegenerate ? null : selectedImageBase64;
    const attachedFileText = isRegenerate ? null : selectedFileContent;
    const attachedFileLabel = isRegenerate ? null : selectedFileName;

    if (!isRegenerate && !rawText && !attachedImg && !attachedFileText) return;
    if (isRegenerate && (!currentChat || !currentChat.messages.length)) return;

    // Immediately clear input box and reset height so bottom bar stays clean
    promptInput.value = "";
    promptInput.style.height = "";
    clearImageSelection();
    clearFileSelection();
    closeAllPopovers();
    setRandomPlaceholder();

    if (!currentChat) createNewChatThread();

    // Update conversation title on first message
    if (!isRegenerate && currentChat.messages.length === 0) {
        const titleSeed = rawText || attachedFileLabel || "Image Analysis";
        currentChat.title = titleSeed.length > 26 ? titleSeed.substring(0, 24) + "..." : titleSeed;
    }

    if (!isRegenerate) {
        const userMsg = {
            sender: "user",
            text: rawText,
            imageBase64: attachedImg,
            fileName: attachedFileLabel || null,
            fileContent: attachedFileText || null,
            timestamp: Date.now()
        };
        currentChat.messages.push(userMsg);
        saveChats();
        renderHistoryList();
        appendMessageDOM(userMsg);
    }

    // Show thinking indicator
    if (thinkingLabel) thinkingLabel.textContent = getRandomThinking();
    if (typingIndicator) typingIndicator.classList.remove("hidden");
    scrollToBottom();

    // Build API messages history
    const apiMessages = currentChat.messages.filter(m => !m.isError).map(m => {
        const parts = [];
        if (m.imageBase64) {
            parts.push({ type: "image_url", image_url: { url: m.imageBase64 } });
        }
        let combinedText = m.text || "";
        if (m.fileContent) {
            combinedText += `\n\n[Attached File: ${m.fileName || "document"}]\n${m.fileContent}`;
        }
        if (combinedText.trim()) {
            parts.push({ type: "text", text: combinedText.trim() });
        }
        return {
            role: m.sender === "user" ? "user" : "assistant",
            content: parts.length === 1 && parts[0].type === "text" ? parts[0].text : parts
        };
    });

    currentAbort = new AbortController();
    if (sendBtn) { sendBtn.textContent = "■"; sendBtn.title = "Stop"; }
    try {
        const response = await fetch("/api/chat", {
            signal: currentAbort.signal,
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                messages: apiMessages,
                systemInstruction: buildEffectiveSystemInstruction(),
                customApiKey: userSettings.customApiKey,
                stream: true
            })
        });

        let reply = "";
        const isStream = response.ok && (response.headers.get("content-type") || "").includes("text/event-stream") && response.body;
        if (isStream) {
            // Token-by-token: placeholder bubble fills as chunks land.
            if (typingIndicator) typingIndicator.classList.add("hidden");
            const botMsg = { sender: "assistant", text: "…", timestamp: Date.now() };
            const row = appendMessageDOM(botMsg);
            const textEl = row?.querySelector(".messageText");
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buf = "";
            const handleLine = (line) => {
                if (!line.startsWith("data:")) return;
                const raw = line.slice(5).trim();
                if (!raw || raw === "[DONE]") return;
                try {
                    const chunk = JSON.parse(raw);
                    if (chunk.text) {
                        reply += chunk.text;
                        if (textEl) textEl.textContent = reply;
                        scrollToBottom();
                    }
                } catch { /* ignore partial */ }
            };
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                buf += decoder.decode(value, { stream: true });
                let nl;
                while ((nl = buf.indexOf("\n")) >= 0) {
                    handleLine(buf.slice(0, nl).trim());
                    buf = buf.slice(nl + 1);
                }
            }
            if (buf.trim()) handleLine(buf.trim());
            botMsg.text = reply || "Brice remained silent.";
            currentChat.messages.push(botMsg);
            saveChats();
            renderChatWindow();
            maybeUpdateMemoryProfile();
            if (userSettings.autoReadAloud) speakMessage(reply, null);
        } else {
            const data = await response.json();
            if (!response.ok) {
                throw new Error(data.error?.message || "API request failed");
            }
            reply = data.choices?.message?.content || data.choices?.[0]?.message?.content || "Brice remained silent.";
            if (typingIndicator) typingIndicator.classList.add("hidden");
            const botMsg = { sender: "assistant", text: reply, timestamp: Date.now() };
            currentChat.messages.push(botMsg);
            saveChats();
            appendMessageDOM(botMsg);
            maybeUpdateMemoryProfile();
            if (userSettings.autoReadAloud) speakMessage(reply, null);
        }

    } catch (err) {
        if (typingIndicator) typingIndicator.classList.add("hidden");
        if (err && err.name === "AbortError") { renderChatWindow(); return; }
        const friendly = (err instanceof TypeError)
            ? "Connection failed — the server didn't answer in time. Check your connection and try again."
            : err.message;
        const errorText = `⚠️ ${friendly}`;
        const errorMsg = {
            sender: "assistant",
            text: errorText,
            timestamp: Date.now(),
            isError: true
        };
        currentChat.messages.push(errorMsg);
        saveChats();
        appendMessageDOM(errorMsg);
    } finally {
        currentAbort = null;
        if (sendBtn) { sendBtn.innerHTML = sendBtn.dataset.icon || "➤"; sendBtn.title = "Send Message"; }
    }
}

/* ================= + POPUP MENU & ATTACHMENTS ================= */
function togglePlusMenu(forceState) {
    if (!plusPopupMenu || !plusBtn) return;
    if (quickPromptsPopover) quickPromptsPopover.classList.add("hidden");

    const shouldOpen = forceState !== undefined ? forceState : plusPopupMenu.classList.contains("hidden");
    if (shouldOpen) {
        plusPopupMenu.classList.remove("hidden");
        plusBtn.classList.add("active");
    } else {
        plusPopupMenu.classList.add("hidden");
        plusBtn.classList.remove("active");
    }
}

function closeAllPopovers() {
    if (plusPopupMenu) plusPopupMenu.classList.add("hidden");
    if (quickPromptsPopover) quickPromptsPopover.classList.add("hidden");
    if (plusBtn) plusBtn.classList.remove("active");
}

function handleImageSelection(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        selectedImageBase64 = event.target.result;
        selectedImageName = file.name;
        if (previewImg) previewImg.src = selectedImageBase64;
        if (imageAttachmentName) imageAttachmentName.textContent = file.name;
        if (imageAttachmentChip) imageAttachmentChip.classList.remove("hidden");
        updateAttachmentContainerVisibility();
    };
    reader.readAsDataURL(file);
}

function clearImageSelection() {
    selectedImageBase64 = null;
    selectedImageName = "";
    if (imageInput) imageInput.value = "";
    if (imageAttachmentChip) imageAttachmentChip.classList.add("hidden");
    updateAttachmentContainerVisibility();
}

function handleDocFileSelection(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        selectedFileContent = String(event.target.result || "").slice(0, 60000);
        selectedFileName = file.name;
        if (fileAttachmentName) fileAttachmentName.textContent = file.name;
        if (fileAttachmentChip) fileAttachmentChip.classList.remove("hidden");
        updateAttachmentContainerVisibility();
    };
    reader.readAsText(file);
}

function clearFileSelection() {
    selectedFileContent = null;
    selectedFileName = "";
    if (docInput) docInput.value = "";
    if (fileAttachmentChip) fileAttachmentChip.classList.add("hidden");
    updateAttachmentContainerVisibility();
}

function updateAttachmentContainerVisibility() {
    if (!attachmentPreview) return;
    const hasImg = Boolean(selectedImageBase64);
    const hasFile = Boolean(selectedFileContent);
    if (hasImg || hasFile) {
        attachmentPreview.classList.remove("hidden");
    } else {
        attachmentPreview.classList.add("hidden");
    }
}

/* ================= VOICE INPUT ================= */
function toggleSpeechRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        alert("Speech recognition is not supported in this browser.");
        return;
    }

    if (isListening) {
        if (speechRecognizer) speechRecognizer.stop();
        return;
    }

    speechRecognizer = new SpeechRecognition();
    speechRecognizer.continuous = false;
    speechRecognizer.interimResults = true;

    speechRecognizer.onstart = () => {
        isListening = true;
        if (micBtn) micBtn.classList.add("listening");
    };

    let dictationBase = promptInput ? promptInput.value : "";
    speechRecognizer.onresult = (event) => {
        let transcript = "";
        for (const result of event.results) transcript += result[0].transcript;
        if (promptInput) {
            promptInput.value = (dictationBase ? dictationBase + " " : "") + transcript;
            autoResizeTextarea();
        }
    };

    speechRecognizer.onerror = () => {
        isListening = false;
        if (micBtn) micBtn.classList.remove("listening");
    };

    speechRecognizer.onend = () => {
        isListening = false;
        if (micBtn) micBtn.classList.remove("listening");
    };

    speechRecognizer.start();
}

/* ================= SIDEBAR & MODALS ================= */
function toggleSidebar(forceState) {
    if (!sidebar || !sidebarOverlay) return;
    const isOpen = forceState !== undefined ? forceState : !sidebar.classList.contains("open");
    if (isOpen) {
        sidebar.classList.add("open");
        sidebarOverlay.classList.add("open");
    } else {
        sidebar.classList.remove("open");
        sidebarOverlay.classList.remove("open");
    }
}

function openSettingsModal() {
    populateSettingsForm();
    if (settingsModal) settingsModal.classList.remove("hidden");
}

function closeSettingsModal() {
    if (settingsModal) settingsModal.classList.add("hidden");
}

function openContextModal() {
    if (chatContextTextarea) {
        chatContextTextarea.value = currentChat?.contextNote || "";
    }
    if (contextModal) contextModal.classList.remove("hidden");
}

function closeContextModalDialog() {
    if (contextModal) contextModal.classList.add("hidden");
}

/* ================= UTILITIES & EVENT LISTENERS ================= */
function setRandomPlaceholder() {
    if (!promptInput) return;
    promptInput.placeholder = PLACEHOLDERS[Math.floor(Math.random() * PLACEHOLDERS.length)];
}

function getRandomThinking() {
    return THINKING_MESSAGES[Math.floor(Math.random() * THINKING_MESSAGES.length)];
}

function scrollToBottom() {
    if (chatWindow) {
        chatWindow.scrollTop = chatWindow.scrollHeight;
    }
}

function autoResizeTextarea() {
    if (!promptInput) return;
    if (!promptInput.value) {
        // Empty box stays exactly one line tall, so a long placeholder
        // can never wrap and peek out as a clipped second line.
        promptInput.style.height = "";
        promptInput.style.overflowY = "hidden";
        return;
    }
    promptInput.style.height = "auto";
    const h = Math.min(promptInput.scrollHeight, 120);
    promptInput.style.height = h + "px";
    promptInput.style.overflowY = h >= 120 ? "auto" : "hidden";
}

/* ================= MARKDOWN (escape-first, no libs) ================= */
// Renders assistant replies: code blocks, inline code, bold/italic,
// headings, lists, blockquotes, hr, http(s) links. Input is HTML-escaped
// BEFORE any markup is generated, so model output can never inject HTML.
function renderMarkdown(text) {
    const codeBlocks = [];
    let src = String(text || "").replace(/```(\w*)\n?([\s\S]*?)```/g, (m, lang, code) => {
        codeBlocks.push({ lang, code: code.replace(/\n$/, "") });
        return "\u0000CODE" + (codeBlocks.length - 1) + "\u0000";
    });
    src = escapeHtml(src);
    const inline = (t) => t
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*([^\s*][^*\n]*?)\*/g, "$1<em>$2</em>")
        .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,
            '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    const lines = src.split("\n");
    const out = [];
    let listType = null;
    const closeList = () => { if (listType) { out.push(listType === "ul" ? "</ul>" : "</ol>"); listType = null; } };
    for (const rawLine of lines) {
        const line = rawLine;
        const codeMatch = line.trim().match(/^\u0000CODE(\d+)\u0000$/);
        if (codeMatch) {
            closeList();
            const b = codeBlocks[Number(codeMatch[1])];
            out.push(`<div class="codeBlock"><div class="codeBlockBar"><span>${escapeHtml(b.lang || "code")}</span><button class="copyCodeBtn" type="button">Copy</button></div><pre><code>${escapeHtml(b.code)}</code></pre></div>`);
            continue;
        }
        const heading = line.match(/^(#{1,4})\s+(.*)$/);
        const ul = line.match(/^\s*[-*]\s+(.*)$/);
        const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
        if (heading) { closeList(); const n = heading[1].length + 2; out.push(`<h${n} class="mdH">${inline(heading[2])}</h${n}>`); }
        else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { closeList(); out.push("<hr class=\"mdHr\">"); }
        else if (ul) { if (listType !== "ul") { closeList(); out.push("<ul class=\"mdList\">"); listType = "ul"; } out.push(`<li>${inline(ul[1])}</li>`); }
        else if (ol) { if (listType !== "ol") { closeList(); out.push("<ol class=\"mdList\">"); listType = "ol"; } out.push(`<li>${inline(ol[1])}</li>`); }
        else if (/^&gt;\s?/.test(line)) { closeList(); out.push(`<blockquote class="mdQuote">${inline(line.replace(/^&gt;\s?/, ""))}</blockquote>`); }
        else if (line.trim() === "") { closeList(); }
        else { closeList(); out.push(`<p class="mdP">${inline(line)}</p>`); }
    }
    closeList();
    return out.join("");
}

function escapeHtml(text) {
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return String(text || "").replace(/[&<>"']/g, m => map[m]);
}

function setupEventListeners() {
    // Expandable Top-Left Menu
    if (menuBtn) menuBtn.addEventListener("click", () => toggleSidebar());
    if (closeSidebarBtn) closeSidebarBtn.addEventListener("click", () => toggleSidebar(false));
    if (sidebarOverlay) sidebarOverlay.addEventListener("click", () => toggleSidebar(false));
    if (newChatBtn) newChatBtn.addEventListener("click", createNewChatThread);
    if (searchChats) searchChats.addEventListener("input", renderHistoryList);

    // + Menu Button & Options
    if (plusBtn) {
        plusBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            togglePlusMenu();
        });
    }

    if (menuUploadImage) {
        menuUploadImage.addEventListener("click", () => {
            closeAllPopovers();
            if (imageInput) imageInput.click();
        });
    }

    if (menuUploadFile) {
        menuUploadFile.addEventListener("click", () => {
            closeAllPopovers();
            if (docInput) docInput.click();
        });
    }

    if (menuAddContext) {
        menuAddContext.addEventListener("click", () => {
            closeAllPopovers();
            openContextModal();
        });
    }

    if (menuQuickPrompts) {
        menuQuickPrompts.addEventListener("click", (e) => {
            e.stopPropagation();
            if (plusPopupMenu) plusPopupMenu.classList.add("hidden");
            if (quickPromptsPopover) quickPromptsPopover.classList.remove("hidden");
        });
    }

    if (closeQuickPrompts) {
        closeQuickPrompts.addEventListener("click", closeAllPopovers);
    }

    // Close pop-ups when clicking outside
    document.addEventListener("click", (e) => {
        if (plusPopupMenu && !plusPopupMenu.classList.contains("hidden")) {
            if (!plusPopupMenu.contains(e.target) && e.target !== plusBtn && !plusBtn.contains(e.target)) {
                closeAllPopovers();
            }
        }
        if (quickPromptsPopover && !quickPromptsPopover.classList.contains("hidden")) {
            if (!quickPromptsPopover.contains(e.target)) {
                closeAllPopovers();
            }
        }
    });

    // File Inputs & Chips
    if (imageInput) imageInput.addEventListener("change", handleImageSelection);
    if (docInput) docInput.addEventListener("change", handleDocFileSelection);
    if (clearImageAttachment) clearImageAttachment.addEventListener("click", clearImageSelection);
    if (clearFileAttachment) clearFileAttachment.addEventListener("click", clearFileSelection);

    // Context Modal & Banner
    if (closeContextModal) closeContextModal.addEventListener("click", closeContextModalDialog);
    if (editContextBtn) editContextBtn.addEventListener("click", openContextModal);
    if (clearContextBtn) {
        clearContextBtn.addEventListener("click", () => {
            if (currentChat) {
                currentChat.contextNote = "";
                saveChats();
                updateContextBannerUI();
            }
        });
    }
    if (clearChatContextModalBtn) {
        clearChatContextModalBtn.addEventListener("click", () => {
            if (chatContextTextarea) chatContextTextarea.value = "";
            if (currentChat) {
                currentChat.contextNote = "";
                saveChats();
                updateContextBannerUI();
            }
            closeContextModalDialog();
        });
    }
    if (saveChatContextBtn) {
        saveChatContextBtn.addEventListener("click", () => {
            if (!currentChat) createNewChatThread();
            currentChat.contextNote = (chatContextTextarea?.value || "").trim();
            saveChats();
            updateContextBannerUI();
            closeContextModalDialog();
        });
    }

    // Send & Input Box
    if (sendBtn) {
        sendBtn.dataset.icon = sendBtn.innerHTML;
        sendBtn.addEventListener("click", () => {
            if (currentAbort) { currentAbort.abort(); return; }
            handleSendMessage();
        });
    }
    if (micBtn) micBtn.addEventListener("click", toggleSpeechRecognition);

    if (promptInput) {
        promptInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSendMessage();
            }
        });
        promptInput.addEventListener("input", autoResizeTextarea);
    }

    // Settings Modal
    if (settingsBtn) settingsBtn.addEventListener("click", openSettingsModal);
    if (sidebarSettingsBtn) {
        sidebarSettingsBtn.addEventListener("click", () => {
            toggleSidebar(false);
            openSettingsModal();
        });
    }
    if (closeSettings) closeSettings.addEventListener("click", closeSettingsModal);
    if (settingsModal) {
        settingsModal.addEventListener("click", (e) => {
            if (e.target === settingsModal) closeSettingsModal();
        });
    }

    if (saveSettingsBtn) {
        saveSettingsBtn.addEventListener("click", () => {
            userSettings.displayName = (displayNameInput?.value || "").trim();
            userSettings.tone = toneSelect?.value || "UNFILTERED";
            userSettings.customSystemInstructions = (customSystemInput?.value || "").trim();
            userSettings.responseLength = responseLengthSelect?.value || "BALANCED";
            userSettings.responseFormat = responseFormatSelect?.value || "AUTO";
            userSettings.customApiKey = (apiKeyInput?.value || "").trim();
            userSettings.googleClientId = (googleClientIdInput?.value || "").trim();
            userSettings.autoReadAloud = !!document.getElementById("autoReadAloudToggle")?.checked;
            userSettings.readAloudRate = parseFloat(document.getElementById("readAloudRateSelect")?.value) || 1;
            if (!userSettings.autoReadAloud) stopSpeaking();
            const memInput = document.getElementById("memoryProfileInput");
            if (memInput) {
                const prof = loadMemoryProfile();
                prof.text = memInput.value.trim().slice(0, 2000);
                saveMemoryProfile(prof);
            }
            saveSettingsToStorage();
            renderChatWindow();
            initGoogleIdentityIfConfigured();
            closeSettingsModal();
        });
    }

    if (clearAllBtn) clearAllBtn.addEventListener("click", clearAllLocalData);
    const clearMemoryBtn = document.getElementById("clearMemoryBtn");
    if (clearMemoryBtn) clearMemoryBtn.addEventListener("click", () => {
        const allUser = [];
        (chats || []).forEach(c => (c.messages || []).forEach(m => { if (m.sender === "user" && m.text) allUser.push(m.text); }));
        saveMemoryProfile({ text: "", summarizedUpTo: allUser.length, updatedAt: Date.now() });
        const memInput = document.getElementById("memoryProfileInput");
        if (memInput) memInput.value = "";
    });

    // Google Sign-In & Sign-Out
    if (googleSignInBtn) googleSignInBtn.addEventListener("click", triggerGoogleSignInFlow);
    if (modalGoogleSignInBtn) modalGoogleSignInBtn.addEventListener("click", triggerGoogleSignInFlow);
    if (headerAuthBadge) {
        headerAuthBadge.addEventListener("click", () => {
            if (currentUser) {
                openSettingsModal();
            } else {
                triggerGoogleSignInFlow();
            }
        });
    }

    if (signOutBtn) {
        signOutBtn.addEventListener("click", () => {
            firebaseSignOut();
            saveUserToStorage(null);
        });
    }
    if (modalSignOutBtn) {
        modalSignOutBtn.addEventListener("click", () => {
            firebaseSignOut();
            saveUserToStorage(null);
        });
    }

    if (closeGoogleModal) closeGoogleModal.addEventListener("click", closeGoogleSignInDialog);
    if (cancelGoogleModalBtn) cancelGoogleModalBtn.addEventListener("click", closeGoogleSignInDialog);
    if (googleSignInModal) {
        googleSignInModal.addEventListener("click", (e) => {
            if (e.target === googleSignInModal) closeGoogleSignInDialog();
        });
    }

    if (quickGoogleAccountCard) {
        quickGoogleAccountCard.addEventListener("click", () => {
            saveUserToStorage({
                name: "Brice Alday",
                email: "aldaybrice@gmail.com",
                avatar: generateAvatarSvgDataUrl("Brice Alday")
            });
            closeGoogleSignInDialog();
            renderChatWindow();
        });
    }

    if (confirmGoogleSignInBtn) {
        confirmGoogleSignInBtn.addEventListener("click", () => {
            const nameVal = (googleNameInput?.value || "").trim() || "Brice User";
            const emailVal = (googleEmailInput?.value || "").trim() || `${nameVal.toLowerCase().replace(/\s+/g, '.')}@gmail.com`;
            saveUserToStorage({
                name: nameVal,
                email: emailVal,
                avatar: generateAvatarSvgDataUrl(nameVal)
            });
            closeGoogleSignInDialog();
            renderChatWindow();
        });
    }
}


/* ================= READ ALOUD (speechSynthesis, free/on-device) ================= */
let speakingBtn = null;
let speechSession = 0;

function stripMarkdownForSpeech(text) {
    return String(text || "")
        .replace(/```[\s\S]*?```/g, " (code block skipped) ")
        .replace(/`([^`]*)`/g, "$1")
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/^>\s?/gm, "")
        .replace(/^\s*[-*+]\s+/gm, "")
        .replace(/^\s*\d+[.)]\s+/gm, "")
        .replace(/(\*\*|__)(.*?)\1/g, "$2")
        .replace(/(\*|_)(.*?)\1/g, "$2")
        .replace(/~~(.*?)~~/g, "$1")
        .replace(/^\s*(-{3,}|\*{3,})\s*$/gm, "")
        .replace(/https?:\/\/\S+/g, "link")
        .replace(/\s+/g, " ")
        .trim();
}

function chunkForSpeech(text, maxLen) {
    const chunks = [];
    let rest = text;
    while (rest.length > maxLen) {
        let cut = -1;
        const windowText = rest.slice(0, maxLen);
        const sentenceEnd = Math.max(windowText.lastIndexOf(". "), windowText.lastIndexOf("! "), windowText.lastIndexOf("? "));
        if (sentenceEnd > maxLen * 0.4) cut = sentenceEnd + 1;
        else {
            const space = windowText.lastIndexOf(" ");
            cut = space > 0 ? space : maxLen;
        }
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
    }
    if (rest) chunks.push(rest);
    return chunks.filter(Boolean);
}

function pickSpeechVoice() {
    try {
        const voices = window.speechSynthesis.getVoices() || [];
        const english = voices.filter(v => /^en([-_]|$)/i.test(v.lang || ""));
        const pool = english.length ? english : voices;
        const preferred = [/natural/i, /google us english/i, /microsoft.*(aria|guy|christopher|eric)/i, /samantha/i, /daniel/i, /en[-_]US/i];
        for (const re of preferred) {
            const hit = pool.find(v => re.test(v.name + " " + v.lang));
            if (hit) return hit;
        }
        return pool[0] || null;
    } catch { return null; }
}

function resetSpeakingBtn() {
    if (speakingBtn) {
        speakingBtn.textContent = "🔊 Listen";
        speakingBtn.classList.remove("speaking");
        speakingBtn = null;
    }
}

function stopSpeaking() {
    speechSession++;
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch { /* noop */ }
    resetSpeakingBtn();
}

function speakMessage(text, btn) {
    if (!("speechSynthesis" in window)) {
        alert("Read aloud isn't supported in this browser.");
        return;
    }
    if (btn && speakingBtn === btn) { stopSpeaking(); return; }
    stopSpeaking();
    const clean = stripMarkdownForSpeech(text);
    if (!clean) return;
    const session = speechSession;
    const chunks = chunkForSpeech(clean, 180);
    const voice = pickSpeechVoice();
    const rate = Math.min(2, Math.max(0.5, parseFloat(userSettings.readAloudRate) || 1));
    if (btn) {
        speakingBtn = btn;
        btn.textContent = "⏹ Stop";
        btn.classList.add("speaking");
    }
    chunks.forEach((chunk, i) => {
        const utter = new SpeechSynthesisUtterance(chunk);
        if (voice) utter.voice = voice;
        utter.lang = (voice && voice.lang) || "en-US";
        utter.rate = rate;
        if (i === chunks.length - 1) {
            utter.onend = () => { if (session === speechSession) resetSpeakingBtn(); };
            utter.onerror = () => { if (session === speechSession) resetSpeakingBtn(); };
        }
        window.speechSynthesis.speak(utter);
    });
    // Chrome sometimes starts paused after cancel(); nudge it.
    try { window.speechSynthesis.resume(); } catch { /* noop */ }
}

if ("speechSynthesis" in window) {
    // Voice list often loads async; warm it up.
    window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
}

/* ================= SHARE LINKS (chat encoded in URL hash, no backend) ================= */
const SHARE_MAX_ENCODED = 24000;
let sharedView = null; // { title, messages, truncated }

function bytesToBase64Url(bytes) {
    let bin = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(str) {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - str.length % 4) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

async function encodeSharePayload(payload) {
    const json = JSON.stringify(payload);
    const raw = new TextEncoder().encode(json);
    if (typeof CompressionStream !== "undefined") {
        try {
            const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"));
            const buf = await new Response(stream).arrayBuffer();
            return "c" + bytesToBase64Url(new Uint8Array(buf));
        } catch { /* fall through to plain */ }
    }
    return "u" + bytesToBase64Url(raw);
}

async function decodeSharePayload(encoded) {
    if (!encoded || encoded.length > SHARE_MAX_ENCODED * 2) throw new Error("Share link too large.");
    const kind = encoded[0];
    const bytes = base64UrlToBytes(encoded.slice(1));
    let json;
    if (kind === "c") {
        if (typeof DecompressionStream === "undefined") throw new Error("This browser can't open compressed share links. Try Chrome or Safari 16.4+.");
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        json = await new Response(stream).text();
    } else if (kind === "u") {
        json = new TextDecoder().decode(bytes);
    } else {
        throw new Error("Unrecognized share link.");
    }
    const payload = JSON.parse(json);
    if (!payload || !Array.isArray(payload.m)) throw new Error("Invalid share link.");
    const messages = payload.m.slice(0, 200).map(m => ({
        sender: m && m.s === "u" ? "user" : "assistant",
        text: String((m && m.t) || "").slice(0, 20000),
        timestamp: Number(m && m.ts) || Date.now()
    })).filter(m => m.text);
    if (!messages.length) throw new Error("Shared chat is empty.");
    return {
        title: String(payload.title || "Shared chat").slice(0, 120),
        messages,
        truncated: !!payload.trunc
    };
}

async function buildShareUrl(chat) {
    let msgs = (chat.messages || []).filter(m => !m.isError && (m.text || "").trim());
    if (!msgs.length) throw new Error("Nothing to share yet — send a message first.");
    let truncated = false;
    for (;;) {
        const payload = {
            v: 1,
            title: chat.title || "Ask Brice chat",
            trunc: truncated || undefined,
            m: msgs.map(m => ({ s: m.sender === "user" ? "u" : "a", t: m.text, ts: m.timestamp }))
        };
        const encoded = await encodeSharePayload(payload);
        if (encoded.length <= SHARE_MAX_ENCODED) {
            return { url: location.origin + location.pathname + "#share=" + encoded, truncated };
        }
        if (msgs.length <= 1) {
            throw new Error("This chat is too long to fit in a share link. Start a new chat with just the part you want to share.");
        }
        // Drop the oldest quarter and retry; newest context matters most.
        msgs = msgs.slice(Math.max(1, Math.floor(msgs.length / 4)));
        truncated = true;
    }
}

async function shareCurrentChat() {
    if (sharedView) { alert("You're viewing a shared chat. Import it first if you want to re-share it."); return; }
    if (!currentChat) return;
    const btn = document.getElementById("shareChatBtn");
    const label = btn ? btn.textContent : "";
    try {
        const { url, truncated } = await buildShareUrl(currentChat);
        const shareData = { title: "Ask Brice — " + (currentChat.title || "chat"), text: "Check out this Ask Brice chat:", url };
        if (navigator.share) {
            try { await navigator.share(shareData); return; }
            catch (e) { if (e && e.name === "AbortError") return; /* fall through to clipboard */ }
        }
        await navigator.clipboard.writeText(url);
        if (btn) {
            btn.textContent = truncated ? "🔗 Copied (trimmed)!" : "🔗 Link copied!";
            setTimeout(() => { btn.textContent = label; }, 2200);
        }
        if (truncated) alert("Chat was long, so the link includes the most recent part of the conversation.");
    } catch (e) {
        alert(e.message || "Couldn't create a share link.");
    }
}

function setComposerEnabled(enabled) {
    [promptInput, sendBtn, plusBtn, micBtn].forEach(el => { if (el) el.disabled = !enabled; });
    if (promptInput) promptInput.placeholder = enabled ? "What's on your mind?" : "Shared chat — read only. Import it to continue the conversation.";
}

function exitSharedView(rerender) {
    if (!sharedView) return;
    sharedView = null;
    const banner = document.getElementById("sharedBanner");
    if (banner) banner.remove();
    if (location.hash.startsWith("#share=")) {
        history.replaceState(null, "", location.pathname + location.search);
    }
    setComposerEnabled(true);
    stopSpeaking();
    if (rerender !== false) renderChatWindow();
}

function showSharedView(shared) {
    sharedView = shared;
    stopSpeaking();
    let banner = document.getElementById("sharedBanner");
    if (banner) banner.remove();
    banner = document.createElement("div");
    banner.id = "sharedBanner";
    banner.className = "sharedBanner";
    const label = document.createElement("span");
    label.className = "sharedBannerText";
    label.textContent = "🔗 Shared chat (read-only)" + (shared.truncated ? " — most recent part only" : "") + ": " + shared.title;
    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.className = "sharedBannerBtn";
    importBtn.textContent = "Import to my chats";
    importBtn.addEventListener("click", () => {
        const imported = {
            id: "chat_" + Date.now(),
            title: shared.title,
            messages: shared.messages.map(m => ({ ...m })),
            contextNote: "",
            createdAt: Date.now()
        };
        chats.unshift(imported);
        saveChats();
        exitSharedView(false);
        loadChatThread(imported.id);
        toggleSidebar(false);
    });
    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "sharedBannerBtn secondary";
    dismissBtn.textContent = "Dismiss";
    dismissBtn.addEventListener("click", () => exitSharedView(true));
    banner.append(label, importBtn, dismissBtn);
    const main = document.querySelector(".appMain");
    if (main) main.prepend(banner);
    chatWindow.innerHTML = "";
    shared.messages.forEach(msg => appendMessageDOM(msg, { readOnly: true }));
    setComposerEnabled(false);
    scrollToBottom();
}

async function checkSharedLink() {
    const match = location.hash.match(/^#share=(.+)$/);
    if (!match) return;
    try {
        const shared = await decodeSharePayload(decodeURIComponent(match[1]));
        showSharedView(shared);
    } catch (e) {
        alert("Couldn't open that share link: " + (e.message || "invalid link"));
        history.replaceState(null, "", location.pathname + location.search);
    }
}

/* Lazy-load Live Talk (avatar data is ~500KB): only on first tap. */
(function () {
    let loading = null;
    const loadScript = (src) => new Promise((resolve, reject) => {
        const el = document.createElement("script");
        el.src = src; el.onload = resolve; el.onerror = reject;
        document.body.appendChild(el);
    });
    document.addEventListener("DOMContentLoaded", () => {
        const btn = document.getElementById("liveTalkBtn");
        if (!btn) return;
        btn.addEventListener("click", async () => {
            if (window.__liveTalkLoaded) return; // live.js handles clicks now
            if (loading) return;
            const label = btn.textContent;
            btn.textContent = "Loading…";
            loading = (async () => {
                await loadScript("avatar-brice-data.js");
                await loadScript("avatar-rig.js");
                await loadScript("live.js");
            })();
            try {
                await loading;
                window.__liveTalkLoaded = true;
                btn.textContent = label;
                btn.click(); // live.js open handler
            } catch (e) {
                btn.textContent = label;
                loading = null;
                alert("Live Talk failed to load. Check your connection and try again.");
            }
        });
    });
})();
