const AARTI_URLS = {
  "bhasmaarti": "https://shrimahakaleshwar.mp.gov.in/services/bhasmaarti",
  "sandhya-aarti": "https://shrimahakaleshwar.mp.gov.in/services/sandhya-aarti",
  "shayan-aarti": "https://shrimahakaleshwar.mp.gov.in/services/shayan-aarti"
};

const AARTI_SCHEDULE = {
  "bhasmaarti": { hour: 8, title: "Tatkal Bhasmaarti Booking" },
  "sandhya-aarti": { hour: 12, title: "Sandhya Aarti Booking" },
  "shayan-aarti": { hour: 16, title: "Shayan Aarti Booking" }
};
const clearConfirmBox = document.getElementById("clearConfirmBox");
function createEmptyConfig() {
  return {
    aartiType: "bhasmaarti",
    numPersons: 2,
    isRunning: false,
    visitors: []
  };
}

let savedConfig = createEmptyConfig();
let activeSessionKey = null; // CryptoKey (AES-GCM 256)
let activeSaltB64 = null;
let countdownInterval = null;
let pendingImportVault = null;

// Allow content.js to read decrypted RAM-only session state while unlocked
if (chrome.storage.session && typeof chrome.storage.session.setAccessLevel === "function") {
  chrome.storage.session
    .setAccessLevel({ accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS" })
    .catch(() => {});
}

// --- Web Crypto Helpers (PBKDF2 + AES-256-GCM) ---
function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(password, saltBytes) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations: 100000, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

async function exportKeyToB64(key) {
  const raw = await crypto.subtle.exportKey("raw", key);
  return bytesToBase64(new Uint8Array(raw));
}

async function importKeyFromB64(b64) {
  return crypto.subtle.importKey(
    "raw",
    base64ToBytes(b64),
    { name: "AES-GCM" },
    true,
    ["encrypt", "decrypt"]
  );
}

async function encryptAndSaveVault(configObj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainBytes = new TextEncoder().encode(JSON.stringify(configObj));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    activeSessionKey,
    plainBytes
  );

  const vault = {
    salt: activeSaltB64,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf))
  };

  await chrome.storage.local.set({ mahakalVault: vault });
  await chrome.storage.local.remove("mahakalConfig");

  const rawKeyB64 = await exportKeyToB64(activeSessionKey);
  await chrome.storage.session.set({
    mahakalConfig: configObj,
    mahakalSessionKey: rawKeyB64,
    mahakalSalt: activeSaltB64
  });

  return vault;
}

async function decryptVaultWithPassword(vault, password) {
  const saltBytes = base64ToBytes(vault.salt);
  const key = await deriveAesKey(password, saltBytes);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(vault.iv) },
    key,
    base64ToBytes(vault.ciphertext)
  );
  const data = JSON.parse(new TextDecoder().decode(plainBuf));
  return { data, key };
}

// --- DOM References ---
const authView = document.getElementById("authView");
const setupBox = document.getElementById("setupBox");
const unlockBox = document.getElementById("unlockBox");
const settingsView = document.getElementById("settingsView");
const appView = document.getElementById("appView");
const settingsBtn = document.getElementById("settingsBtn");
const lockBtn = document.getElementById("lockBtn");
const biggerTextCheck = document.getElementById("biggerTextCheck");

const aartiSelect = document.getElementById("aartiType");
const numSelect = document.getElementById("numPersons");
const container = document.getElementById("visitorsContainer");
const msgEl = document.getElementById("msg");
const settingsMsgEl = document.getElementById("settingsMsg");

function applyBiggerText(enabled) {
  document.body.classList.toggle("bigger-text", Boolean(enabled));
  if (biggerTextCheck) biggerTextCheck.checked = Boolean(enabled);
}

function showMsg(text, isError = false) {
  if (!msgEl) return;
  msgEl.textContent = text;
  msgEl.style.color = isError ? "#c62828" : "#2e7d32";
}

function showSettingsMsg(text, isError = false) {
  if (!settingsMsgEl) return;
  settingsMsgEl.textContent = text;
  settingsMsgEl.style.color = isError ? "#c62828" : "#2e7d32";
}

function showSetupView(hasLegacyData = false) {
  appView.classList.add("hidden");
  settingsView.classList.add("hidden");
  settingsBtn.classList.add("hidden");
  lockBtn.classList.add("hidden");
  authView.classList.remove("hidden");
  unlockBox.classList.add("hidden");
  setupBox.classList.remove("hidden");
  document.getElementById("setupErr").textContent = "";
  if (hasLegacyData) {
    document.getElementById("setupDesc").textContent =
      "Existing visitor details found! Set a master password to encrypt and protect them locally.";
  }
  document.getElementById("newPass").focus();
}

function showUnlockView() {
  appView.classList.add("hidden");
  settingsView.classList.add("hidden");
  settingsBtn.classList.add("hidden");
  lockBtn.classList.add("hidden");
  authView.classList.remove("hidden");
  setupBox.classList.add("hidden");
  unlockBox.classList.remove("hidden");
  document.getElementById("unlockErr").textContent = "";
  document.getElementById("confirmResetBox").classList.add("hidden");
  document.getElementById("unlockPass").value = "";
  document.getElementById("unlockPass").focus();
}

function showSettingsView() {
  authView.classList.add("hidden");
  appView.classList.add("hidden");
  settingsView.classList.remove("hidden");
  settingsBtn.classList.remove("hidden");
  settingsBtn.classList.add("active");
  lockBtn.classList.remove("hidden");
  document.getElementById("importPassBox").classList.add("hidden");
  document.getElementById("importPassInput").value = "";
  pendingImportVault = null;
  showSettingsMsg("");
}

function showAppView() {
  if (clearConfirmBox) clearConfirmBox.classList.add("hidden");
  authView.classList.add("hidden");
  settingsView.classList.add("hidden");
  appView.classList.remove("hidden");
  settingsBtn.classList.remove("hidden");
  settingsBtn.classList.remove("active");
  lockBtn.classList.remove("hidden");

  aartiSelect.value = savedConfig.aartiType || "bhasmaarti";
  numSelect.value = String(savedConfig.numPersons || 2);
  renderVisitorCards();

  if (savedConfig.isRunning) {
    showMsg("🟢 Currently ARMED & running on portal tab.");
  } else {
    showMsg("");
  }

  updatePopupCountdown();
  if (!countdownInterval) {
    countdownInterval = setInterval(updatePopupCountdown, 1000);
  }
}

// --- Countdown Logic ---
function formatSlotDateTime(dateObj, prefix = "Opens") {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dayName = days[dateObj.getDay()];
  const dayNum = dateObj.getDate();
  const monthName = months[dateObj.getMonth()];

  let hours = dateObj.getHours();
  const ampm = hours >= 12 ? "pm" : "am";
  hours = hours % 12 || 12;
  const mins = String(dateObj.getMinutes()).padStart(2, "0");

  return `${prefix} ${dayName}, ${dayNum} ${monthName}, ${hours}:${mins} ${ampm} IST`;
}

function updatePopupCountdown() {
  const slotCard = document.getElementById("slotCard");
  const slotLabel = document.getElementById("slotLabel");
  const slotTitle = document.getElementById("slotTitle");
  const slotTimer = document.getElementById("slotTimer");
  const slotMeta = document.getElementById("slotMeta");
  if (!slotCard || !slotTimer) return;

  const aarti = aartiSelect ? aartiSelect.value : "bhasmaarti";
  const { hour, title } = AARTI_SCHEDULE[aarti] || AARTI_SCHEDULE["bhasmaarti"];
  const now = new Date();
  const h = now.getHours();
  const m = now.getMinutes();

  slotTitle.textContent = title;

  // Active 10-minute booking window
  if (h === hour && m < 10) {
    const openedAt = new Date(now);
    openedAt.setHours(hour, 0, 0, 0);
    slotCard.className = "slot-card open";
    slotLabel.textContent = "Current slot";
    slotTimer.textContent = "OPEN NOW";
    slotMeta.textContent = formatSlotDateTime(openedAt, "Opened");
    return;
  }

  const target = new Date(now);
  target.setHours(hour, 0, 0, 0);
  if (now >= target) target.setDate(target.getDate() + 1);

  const totalSeconds = Math.max(0, Math.floor((target - now) / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hrs = String(Math.floor((totalSeconds % 86400) / 3600)).padStart(2, "0");
  const mins = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
  const secs = String(totalSeconds % 60).padStart(2, "0");

  slotLabel.textContent = "Next slot";
  slotTimer.textContent = days > 0 ? `${days}d ${hrs}:${mins}:${secs}` : `${hrs}:${mins}:${secs}`;
  slotMeta.textContent = formatSlotDateTime(target, "Opens");
  slotCard.className = totalSeconds <= 10 ? "slot-card urgent" : "slot-card";
}

// --- Visitor Form Rendering & Collection ---
function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
function snapshotCurrentInputs() {
  const count = parseInt(numSelect.value, 10);
  for (let i = 0; i < count; i++) {
    const existing = savedConfig.visitors[i] || {};
    savedConfig.visitors[i] = {
      ...existing,
      name: document.getElementById(`name_${i}`)?.value.trim() ?? existing.name ?? "",
      relationship: document.getElementById(`rel_${i}`)?.value ?? existing.relationship ?? "Self",
      age: document.getElementById(`age_${i}`)?.value.trim() ?? existing.age ?? "",
      gender: document.getElementById(`gender_${i}`)?.value ?? existing.gender ?? "Male",
      idType: document.getElementById(`idType_${i}`)?.value ?? existing.idType ?? "Aadhaar Card",
      idNumber: document.getElementById(`idNum_${i}`)?.value.trim() ?? existing.idNumber ?? ""
    };
  }
}

function renderVisitorCards() {
  const count = parseInt(numSelect.value, 10);
  const aarti = aartiSelect.value;
  const isBhasma = aarti === "bhasmaarti";

  container.innerHTML = "";

  for (let i = 0; i < count; i++) {
    const v = savedConfig.visitors[i] || {};
    const card = document.createElement("div");
    card.className = "visitor-card";

    const specificFieldsHtml = isBhasma
      ? `
        <div class="field-group">
          <label>Relationship *</label>
          <select id="rel_${i}">
            ${["Self", "Wife", "Husband", "Father", "Mother", "Son", "Daughter", "Brother", "Sister", "Friends"]
              .map((r) => `<option value="${r}" ${v.relationship === r ? "selected" : ""}>${r}</option>`)
              .join("")}
          </select>
        </div>`
      : `
        <div class="grid-2">
          <div class="field-group">
            <label>Age *</label>
            <input type="number" id="age_${i}" min="1" max="120" value="${v.age || ""}" placeholder="e.g. 35" />
          </div>
          <div class="field-group">
            <label>Gender *</label>
            <select id="gender_${i}">
              ${["Male", "Female", "Other"]
                .map((g) => `<option value="${g}" ${v.gender === g ? "selected" : ""}>${g}</option>`)
                .join("")}
            </select>
          </div>
        </div>`;

    card.innerHTML = `
      <div class="visitor-card-header">
        <div class="visitor-title">Visitor #${i + 1}</div>
        <button type="button" class="visitor-del-btn" data-index="${i}" title="Delete Visitor #${i + 1}">🗑</button>
      </div>
      <div class="grid-2">
        <div class="field-group">
          <label>Full Name *</label>
          <input type="text" id="name_${i}" value="${v.name || ""}" placeholder="Full Name" />
        </div>
        <div class="field-group">
          <label>Face Photo *</label>
          <input type="file" id="photo_${i}" accept="image/*" style="font-size:11px;" />
          <div class="photo-status" id="photoStatus_${i}">${v.photoDataUrl ? "✓ Photo saved" : ""}</div>
        </div>
      </div>
      ${specificFieldsHtml}
      <div class="grid-2">
        <div class="field-group">
          <label>ID Proof Type *</label>
          <select id="idType_${i}">
            <option value="Aadhaar Card" ${v.idType === "Aadhaar Card" ? "selected" : ""}>Aadhaar Card</option>
            <option value="Passport" ${v.idType === "Passport" ? "selected" : ""}>Passport</option>
          </select>
        </div>
        <div class="field-group">
          <label>ID Proof Number *</label>
          <input type="text" id="idNum_${i}" value="${v.idNumber || ""}" placeholder="Enter ID Number" />
        </div>
      </div>
    `;

    card.querySelector(".visitor-del-btn").addEventListener("click", async () => {
      snapshotCurrentInputs();
      savedConfig.visitors.splice(i, 1);

      const currentCount = parseInt(numSelect.value, 10);
      if (currentCount > 1) {
        const nextCount = currentCount - 1;
        savedConfig.numPersons = nextCount;
        numSelect.value = String(nextCount);
      }

      if (activeSessionKey) {
        await encryptAndSaveVault(savedConfig);
      }

      renderVisitorCards();
      showMsg(`🗑 Removed Visitor #${i + 1}.`);
    });

    container.appendChild(card);
  }
}

async function collectFormData() {
  const count = parseInt(numSelect.value, 10);
  const visitors = [];

  for (let i = 0; i < count; i++) {
    const prev = savedConfig.visitors[i] || {};
    const fileInput = document.getElementById(`photo_${i}`);
    let photoDataUrl = prev.photoDataUrl || "";
    let photoName = prev.photoName || `visitor_${i + 1}.jpg`;

    if (fileInput && fileInput.files && fileInput.files[0]) {
      photoDataUrl = await fileToDataURL(fileInput.files[0]);
      photoName = fileInput.files[0].name;
    }

    visitors.push({
      name: (document.getElementById(`name_${i}`)?.value || "").trim(),
      relationship: document.getElementById(`rel_${i}`)?.value || prev.relationship || "Self",
      age: (document.getElementById(`age_${i}`)?.value || prev.age || "").trim(),
      gender: document.getElementById(`gender_${i}`)?.value || prev.gender || "Male",
      idType: document.getElementById(`idType_${i}`)?.value || "Aadhaar Card",
      idNumber: (document.getElementById(`idNum_${i}`)?.value || "").trim(),
      photoDataUrl,
      photoName
    });
  }

  for (let i = count; i < savedConfig.visitors.length; i++) {
    visitors.push(savedConfig.visitors[i]);
  }

  savedConfig.aartiType = aartiSelect.value;
  savedConfig.numPersons = count;
  savedConfig.visitors = visitors;
}

// --- Settings (Display, Export / Import) Handlers ---
biggerTextCheck.addEventListener("change", async () => {
  const enabled = biggerTextCheck.checked;
  applyBiggerText(enabled);
  await chrome.storage.local.set({ mahakalUiPrefs: { biggerText: enabled } });
});

settingsBtn.addEventListener("click", async () => {
  if (!settingsView.classList.contains("hidden")) {
    showAppView();
  } else {
    await collectFormData();
    showSettingsView();
  }
});

document.getElementById("backToAppBtn").addEventListener("click", () => {
  showAppView();
});

document.getElementById("exportBtn").addEventListener("click", async () => {
  try {
    const vault = await encryptAndSaveVault(savedConfig);
    const payload = {
      app: "MahakalAartiAutoBooker",
      version: 1,
      encrypted: true,
      exportedAt: new Date().toISOString(),
      vault
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);

    const a = document.createElement("a");
    a.href = url;
    a.download = `mahakal-backup-${dateStamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    showSettingsMsg("✓ Encrypted backup exported!");
  } catch (err) {
    showSettingsMsg("Export failed: " + err.message, true);
  }
});

const importFileInput = document.getElementById("importFileInput");

document.getElementById("importBtn").addEventListener("click", () => {
  importFileInput.value = "";
  importFileInput.click();
});

importFileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const vault = parsed.vault || (parsed.salt && parsed.iv && parsed.ciphertext ? parsed : null);

    if (!vault || !vault.salt || !vault.iv || !vault.ciphertext) {
      showSettingsMsg("Invalid backup file format.", true);
      return;
    }

    pendingImportVault = vault;
    document.getElementById("importFileName").textContent = `Selected: ${file.name}`;
    document.getElementById("importPassInput").value = "";
    document.getElementById("importPassBox").classList.remove("hidden");
    document.getElementById("importPassInput").focus();
    showSettingsMsg("");
  } catch (err) {
    showSettingsMsg("Could not read JSON file.", true);
  }
});

async function handleConfirmImport() {
  if (!pendingImportVault) return;
  const pwd = document.getElementById("importPassInput").value;
  if (!pwd) {
    showSettingsMsg("Enter the master password for this backup.", true);
    return;
  }

  try {
    const { data } = await decryptVaultWithPassword(pendingImportVault, pwd);
    savedConfig = {
      ...createEmptyConfig(),
      ...data,
      isRunning: false
    };

    await encryptAndSaveVault(savedConfig);

    pendingImportVault = null;
    document.getElementById("importPassBox").classList.add("hidden");
    document.getElementById("importPassInput").value = "";

    const restoredCount = savedConfig.visitors?.length || 0;
    showSettingsMsg(`✓ Imported ${restoredCount} visitor(s) successfully!`);
  } catch (err) {
    showSettingsMsg("Incorrect password for this backup file.", true);
  }
}

document.getElementById("confirmImportBtn").addEventListener("click", handleConfirmImport);
document.getElementById("importPassInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleConfirmImport();
});

document.getElementById("cancelImportBtn").addEventListener("click", () => {
  pendingImportVault = null;
  document.getElementById("importPassBox").classList.add("hidden");
  document.getElementById("importPassInput").value = "";
  showSettingsMsg("");
});

// --- Auth Event Handlers ---
document.getElementById("setPassBtn").addEventListener("click", async () => {
  const p1 = document.getElementById("newPass").value;
  const p2 = document.getElementById("confirmPass").value;
  const errEl = document.getElementById("setupErr");

  if (!p1 || p1.length < 4) {
    errEl.textContent = "Password must be at least 4 characters.";
    return;
  }
  if (p1 !== p2) {
    errEl.textContent = "Passwords do not match.";
    return;
  }

  errEl.textContent = "";
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  activeSaltB64 = bytesToBase64(saltBytes);
  activeSessionKey = await deriveAesKey(p1, saltBytes);

  const legacy = await chrome.storage.local.get("mahakalConfig");
  savedConfig = legacy.mahakalConfig
    ? { ...createEmptyConfig(), ...legacy.mahakalConfig }
    : createEmptyConfig();

  await encryptAndSaveVault(savedConfig);
  showAppView();
  showMsg("🔐 Master password set & data encrypted!");
});

async function handleUnlock() {
  const pwd = document.getElementById("unlockPass").value;
  const errEl = document.getElementById("unlockErr");

  if (!pwd) {
    errEl.textContent = "Please enter your master password.";
    return;
  }

  try {
    const { mahakalVault } = await chrome.storage.local.get("mahakalVault");
    const { data, key } = await decryptVaultWithPassword(mahakalVault, pwd);
    savedConfig = { ...createEmptyConfig(), ...data };
    activeSessionKey = key;
    activeSaltB64 = mahakalVault.salt;

    const rawKeyB64 = await exportKeyToB64(key);
    await chrome.storage.session.set({
      mahakalConfig: savedConfig,
      mahakalSessionKey: rawKeyB64,
      mahakalSalt: activeSaltB64
    });

    showAppView();
  } catch (e) {
    errEl.textContent = "Incorrect master password.";
  }
}

document.getElementById("unlockBtn").addEventListener("click", handleUnlock);
document.getElementById("unlockPass").addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleUnlock();
});

document.getElementById("forgotBtn").addEventListener("click", () => {
  document.getElementById("confirmResetBox").classList.toggle("hidden");
});

document.getElementById("cancelResetBtn").addEventListener("click", () => {
  document.getElementById("confirmResetBox").classList.add("hidden");
});

document.getElementById("confirmResetBtn").addEventListener("click", async () => {
  await chrome.storage.local.remove(["mahakalVault", "mahakalConfig"]);
  await chrome.storage.session.clear();
  savedConfig = createEmptyConfig();
  activeSessionKey = null;
  activeSaltB64 = null;
  pendingImportVault = null;
  document.getElementById("newPass").value = "";
  document.getElementById("confirmPass").value = "";
  showSetupView(false);
});

lockBtn.addEventListener("click", async () => {
  await chrome.storage.session.clear();
  savedConfig = createEmptyConfig();
  activeSessionKey = null;
  activeSaltB64 = null;
  pendingImportVault = null;
  showUnlockView();
});

// --- Main App Action Handlers ---
document.getElementById("saveBtn").addEventListener("click", async () => {
  await collectFormData();
  await encryptAndSaveVault(savedConfig);
  renderVisitorCards();
  showMsg("✓ Encrypted & saved!");
});

document.getElementById("startBtn").addEventListener("click", async () => {
  try {
    await collectFormData();
    const activeVisitors = savedConfig.visitors.slice(0, savedConfig.numPersons);

    for (let i = 0; i < activeVisitors.length; i++) {
      if (!activeVisitors[i].name || !activeVisitors[i].idNumber || !activeVisitors[i].photoDataUrl) {
        showMsg(`Please complete Name, ID Number, and Photo for Visitor #${i + 1}.`, true);
        return;
      }
    }

    savedConfig.isRunning = true;
    await encryptAndSaveVault(savedConfig);

    const targetUrl = AARTI_URLS[savedConfig.aartiType];
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (tab && tab.url && tab.url.includes(savedConfig.aartiType)) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => { window.__mahakalAutoBookerRunning = false; }
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"]
      });
      showMsg("✓ Injected & running! Check bottom-left of page.");
    } else if (tab) {
      await chrome.tabs.update(tab.id, { url: targetUrl });
      showMsg("🚀 Navigating to booking page...");
    } else {
      await chrome.tabs.create({ url: targetUrl });
    }
  } catch (err) {
    showMsg("Error: " + err.message, true);
    console.error(err);
  }
});
document.getElementById("clearDetailsBtn").addEventListener("click", () => {
  clearConfirmBox.classList.toggle("hidden");
});

document.getElementById("cancelClearDetailsBtn").addEventListener("click", () => {
  clearConfirmBox.classList.add("hidden");
});

document.getElementById("confirmClearDetailsBtn").addEventListener("click", async () => {
  savedConfig.visitors = [];
  savedConfig.isRunning = false;
  await encryptAndSaveVault(savedConfig);
  clearConfirmBox.classList.add("hidden");
  renderVisitorCards();
  showMsg("🗑 Saved visitor details & photos deleted.");
});

document.getElementById("stopBtn").addEventListener("click", async () => {
  savedConfig.isRunning = false;
  await chrome.storage.session.set({ mahakalConfig: savedConfig });
  showMsg("⏹ Auto-Booker stopped.", true);
});

aartiSelect.addEventListener("change", () => {
  savedConfig.aartiType = aartiSelect.value;
  renderVisitorCards();
  updatePopupCountdown();
});

numSelect.addEventListener("change", () => {
  savedConfig.numPersons = parseInt(numSelect.value, 10);
  renderVisitorCards();
});

// --- Startup Initialization ---
(async function initPopup() {
  const { mahakalUiPrefs } = await chrome.storage.local.get("mahakalUiPrefs");
  applyBiggerText(Boolean(mahakalUiPrefs?.biggerText));

  const sessionData = await chrome.storage.session.get([
    "mahakalConfig",
    "mahakalSessionKey",
    "mahakalSalt"
  ]);

  if (sessionData.mahakalConfig && sessionData.mahakalSessionKey && sessionData.mahakalSalt) {
    try {
      activeSessionKey = await importKeyFromB64(sessionData.mahakalSessionKey);
      activeSaltB64 = sessionData.mahakalSalt;
      savedConfig = { ...createEmptyConfig(), ...sessionData.mahakalConfig };
      showAppView();
      return;
    } catch (e) {
      await chrome.storage.session.clear();
    }
  }

  const localData = await chrome.storage.local.get(["mahakalVault", "mahakalConfig"]);
  if (localData.mahakalVault) {
    showUnlockView();
  } else {
    showSetupView(Boolean(localData.mahakalConfig));
  }
})();