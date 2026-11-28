const AARTI_URLS = {
  "bhasmaarti": "https://shrimahakaleshwar.mp.gov.in/services/bhasmaarti",
  "sandhya-aarti": "https://shrimahakaleshwar.mp.gov.in/services/sandhya-aarti",
  "shayan-aarti": "https://shrimahakaleshwar.mp.gov.in/services/shayan-aarti"
};

let savedConfig = {
  aartiType: "bhasmaarti",
  numPersons: 2,
  isRunning: false,
  visitors: []
};

const aartiSelect = document.getElementById("aartiType");
const numSelect = document.getElementById("numPersons");
const container = document.getElementById("visitorsContainer");
const msgEl = document.getElementById("msg");

function showMsg(text, isError = false) {
  msgEl.textContent = text;
  msgEl.style.color = isError ? "#c62828" : "#2e7d32";
}

function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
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
      <div class="visitor-title">Visitor #${i + 1}</div>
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

document.getElementById("saveBtn").addEventListener("click", async () => {
  await collectFormData();
  await chrome.storage.local.set({ mahakalConfig: savedConfig });
  renderVisitorCards();
  showMsg("✓ Visitor details & photos saved!");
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
    await chrome.storage.local.set({ mahakalConfig: savedConfig });

    const targetUrl = AARTI_URLS[savedConfig.aartiType];
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (tab && tab.url && tab.url.includes(savedConfig.aartiType)) {
      // Reset any previous guard flag and inject content.js immediately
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

document.getElementById("stopBtn").addEventListener("click", async () => {
  savedConfig.isRunning = false;
  await chrome.storage.local.set({ mahakalConfig: savedConfig });
  showMsg("⏹ Auto-Booker stopped.", true);
});

aartiSelect.addEventListener("change", () => {
  savedConfig.aartiType = aartiSelect.value;
  renderVisitorCards();
});

numSelect.addEventListener("change", () => {
  savedConfig.numPersons = parseInt(numSelect.value, 10);
  renderVisitorCards();
});

chrome.storage.local.get("mahakalConfig", (res) => {
  if (res.mahakalConfig) {
    savedConfig = { ...savedConfig, ...res.mahakalConfig };
    aartiSelect.value = savedConfig.aartiType;
    numSelect.value = String(savedConfig.numPersons);
    if (savedConfig.isRunning) {
      showMsg("🟢 Currently ARMED & running on portal tab.");
    }
  }
  renderVisitorCards();
});