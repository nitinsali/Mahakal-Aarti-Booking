(async function () {
  if (window.__mahakalAutoBookerRunning) return;
  window.__mahakalAutoBookerRunning = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const { mahakalConfig } = await chrome.storage.local.get("mahakalConfig");
  if (!mahakalConfig || !mahakalConfig.isRunning) {
    window.__mahakalAutoBookerRunning = false;
    return;
  }

  const { aartiType, numPersons, visitors } = mahakalConfig;
  const activeVisitors = visitors.slice(0, numPersons);

  // Render floating status pill immediately so user sees it is active
  document.getElementById("mab_badge")?.remove();
  const badge = document.createElement("div");
  badge.id = "mab_badge";
  badge.style.cssText =
    "position:fixed;bottom:14px;left:14px;z-index:2147483647;background:#1a1a1a;color:#00ff88;" +
    "padding:10px 14px;border-radius:8px;font-family:monospace;font-size:12px;" +
    "box-shadow:0 4px 16px rgba(0,0,0,0.4);display:flex;align-items:center;gap:10px;";
  badge.innerHTML = `<span id="mab_status">⏳ Mahakal Auto-Booker active...</span>
    <button id="mab_stop" style="background:#c62828;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-weight:bold;">Stop</button>`;
  document.body.appendChild(badge);

  const setStatus = (msg) => {
    const el = document.getElementById("mab_status");
    if (el) el.textContent = msg;
    console.log("[MahakalAutoBooker]", msg);
  };

  document.getElementById("mab_stop").onclick = async () => {
    mahakalConfig.isRunning = false;
    window.__mahakalAutoBookerRunning = false;
    await chrome.storage.local.set({ mahakalConfig });
    badge.remove();
  };

  function dataUrlToFile(dataUrl, filename) {
    const [header, base64] = dataUrl.split(",");
    const mime = header.match(/data:(.*?);base64/)?.[1] || "image/jpeg";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], filename, { type: mime });
  }

  function setAngularInput(el, value) {
    if (!el || value === undefined || value === null || value === "") return;
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }

  function setAngularSelect(selectEl, targetText) {
    if (!selectEl || !targetText) return false;
    const target = String(targetText).trim().toLowerCase();
    const options = Array.from(selectEl.options);
    const idx = options.findIndex(
      (opt) =>
        (opt.value || "").trim().toLowerCase() === target ||
        (opt.text || "").trim().toLowerCase() === target
    );
    if (idx === -1) return false;

    if (selectEl.selectedIndex !== idx || selectEl.value !== options[idx].value) {
      selectEl.focus();
      options.forEach((opt, i) => (opt.selected = i === idx));
      selectEl.selectedIndex = idx;
      selectEl.value = options[idx].value;
      selectEl.dispatchEvent(new Event("input", { bubbles: true }));
      selectEl.dispatchEvent(new Event("change", { bubbles: true }));
      selectEl.dispatchEvent(new Event("blur", { bubbles: true }));
    }
    return true;
  }

  function setAngularFile(fileInput, file) {
    if (!fileInput || !file) return;
    const dt = new DataTransfer();
    dt.items.add(file);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function isOnPaymentScreen() {
    const url = window.location.href.toLowerCase();
    const keywords = ["payment", "payu", "razorpay", "billdesk", "ccavenue", "easebuzz", "gateway"];
    if (keywords.some((k) => url.includes(k))) return true;
    return /Pay Now|Proceed to Pay|Make Payment|Payment Summary|Payable Amount/i.test(
      document.body.innerText || ""
    );
  }

  function isSlotClosed() {
    const text = document.body.innerText || "";
    return /will start from|will be open on|Please visit after|Quota .* is now full/i.test(text);
  }

  function isOpeningWindowNow() {
    const d = new Date();
    const h = d.getHours();
    const m = d.getMinutes();
    const s = d.getSeconds();

    if (aartiType === "bhasmaarti") {
      return (h === 7 && m === 59 && s >= 57) || (h === 8 && m <= 20);
    }
    if (aartiType === "sandhya-aarti") {
      return (h === 11 && m === 59 && s >= 57) || (h === 12 && m <= 20);
    }
    if (aartiType === "shayan-aarti") {
      return (h === 15 && m === 59 && s >= 57) || (h === 16 && m <= 20);
    }
    return true;
  }

  // Wait up to 5 seconds for Angular to mount the form or closed banner
  for (let w = 0; w < 10; w++) {
    if (document.querySelector('select[formcontrolname="no_of_persons"]') || isSlotClosed()) break;
    await sleep(500);
  }

  if (window.location.href.toLowerCase().includes("login")) {
    setStatus("🔑 Complete OTP login; auto-booker will resume automatically...");
    window.__mahakalAutoBookerRunning = false;
    return;
  }

  // PHASE 1: If slot is closed, wait until opening time and hard-reload
  if (isSlotClosed() || !document.querySelector('select[formcontrolname="no_of_persons"]')) {
    while (!isOpeningWindowNow()) {
      const state = await chrome.storage.local.get("mahakalConfig");
      if (!state.mahakalConfig?.isRunning) return;
      setStatus(`⏳ Armed for ${aartiType.toUpperCase()} — waiting for opening time (${new Date().toLocaleTimeString()})...`);
      await sleep(1000);
    }
    setStatus("🔄 Refreshing page to unlock form...");
    await sleep(900);
    window.location.reload();
    return;
  }

  // PHASE 2: Form is open -> Autofill & Submit Retry Loop
  setStatus("🟢 Form open! Filling visitor details...");

  const visitorFiles = activeVisitors.map((v, idx) =>
    dataUrlToFile(v.photoDataUrl, v.photoName || `visitor_${idx + 1}.jpg`)
  );

  async function fillForm() {
    const numSelect = document.querySelector('select[formcontrolname="no_of_persons"]');
    if (!numSelect) return false;

    const selectedOpt = numSelect.options[numSelect.selectedIndex];
    if (!selectedOpt || !selectedOpt.text.includes(String(activeVisitors.length))) {
      setAngularSelect(numSelect, String(activeVisitors.length));
      await sleep(600);
    }

    const rows = document.querySelectorAll('div[formarrayname="visitors_basic_details"] > div.visitor_row');
    if (rows.length < activeVisitors.length) return false;

    for (let i = 0; i < activeVisitors.length; i++) {
      const row = rows[i];
      const v = activeVisitors[i];

      // 1. Name
      const nameInput = row.querySelector('input[formcontrolname="full_name"]');
      if (nameInput && v.name && nameInput.value !== v.name) setAngularInput(nameInput, v.name);

      // 2. Photo
      const uploadBox = row.querySelector(".photo-upload-box");
      if (uploadBox && !uploadBox.classList.contains("has-image")) {
        const fileInput = row.querySelector('input[type="file"]');
        if (fileInput) setAngularFile(fileInput, visitorFiles[i]);
      }

      // 3. Conditional fields
      if (aartiType === "bhasmaarti") {
        const relSelect = row.querySelector('select[formcontrolname="relationship_id"]');
        if (relSelect && v.relationship) setAngularSelect(relSelect, v.relationship);
      } else {
        const ageInput = row.querySelector('input[formcontrolname*="age" i]');
        if (ageInput && v.age && ageInput.value !== String(v.age)) setAngularInput(ageInput, String(v.age));

        const genderSelect = row.querySelector('select[formcontrolname="gender"]');
        if (genderSelect && v.gender) setAngularSelect(genderSelect, v.gender);
      }

      // 4. ID Proof Type
      const idTypeSelect = row.querySelector('select[formcontrolname="id_proof_type_id"]');
      if (idTypeSelect && v.idType) setAngularSelect(idTypeSelect, v.idType);

      // 5. ID Proof Number
      const idNumInput = row.querySelector('input[formcontrolname="id_proof_number"]');
      if (idNumInput && v.idNumber && idNumInput.value !== v.idNumber) setAngularInput(idNumInput, v.idNumber);
    }

    for (let t = 0; t < 30; t++) {
      if (document.querySelectorAll(".photo-upload-box.has-image").length >= activeVisitors.length) return true;
      await sleep(400);
    }
    return false;
  }

  let attempt = 0;
  while (true) {
    const state = await chrome.storage.local.get("mahakalConfig");
    if (!state.mahakalConfig?.isRunning) {
      window.__mahakalAutoBookerRunning = false;
      break;
    }

    if (isOnPaymentScreen()) {
      setStatus("✅ Payment Screen reached! Disarming auto-booker.");
      mahakalConfig.isRunning = false;
      window.__mahakalAutoBookerRunning = false;
      await chrome.storage.local.set({ mahakalConfig });
      break;
    }

    attempt++;
    setStatus(`🚀 Attempt #${attempt} (${aartiType})...`);

    const ready = await fillForm();
    if (ready) {
      const continueBtn = Array.from(document.querySelectorAll('button[type="submit"]')).find(
        (b) => b.textContent.trim() === "Continue"
      );
      if (continueBtn && !continueBtn.disabled) {
        continueBtn.click();
      }
    }

    await sleep(1200);
    const extraBtn = Array.from(document.querySelectorAll("button")).find((b) =>
      /Confirm|Proceed to Pay|Pay Now/i.test(b.textContent)
    );
    if (extraBtn && !extraBtn.disabled && extraBtn.offsetParent !== null) {
      extraBtn.click();
    }

    await sleep(1200);
  }
})();