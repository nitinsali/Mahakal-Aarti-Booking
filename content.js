(async function () {
  if (window.__mahakalAutoBookerRunning) return;
  window.__mahakalAutoBookerRunning = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // --- Safe Chrome Storage Wrappers (prevents "Extension context invalidated") ---
  function isContextValid() {
    return Boolean(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);
  }

  async function safeStorageGet(key) {
    if (!isContextValid() || !chrome.storage?.session) return null;
    try {
      return await chrome.storage.session.get(key);
    } catch (e) {
      return null;
    }
  }

  async function safeStorageSet(obj) {
    if (!isContextValid() || !chrome.storage?.session) return false;
    try {
      await chrome.storage.session.set(obj);
      return true;
    } catch (e) {
      return false;
    }
  }

  const initialData = await safeStorageGet("mahakalConfig");
  const mahakalConfig = initialData?.mahakalConfig;
  if (!mahakalConfig || !mahakalConfig.isRunning) {
    window.__mahakalAutoBookerRunning = false;
    return;
  }

  const { aartiType, numPersons, visitors } = mahakalConfig;
  const activeVisitors = visitors.slice(0, numPersons);

  // --- Audio & Voice Alert Engine ---
  let audioCtx = null;

  function ensureAudioUnlocked() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!audioCtx) audioCtx = new AudioContextClass();
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  document.addEventListener("click", ensureAudioUnlocked, { once: true });
  document.addEventListener("keydown", ensureAudioUnlocked, { once: true });

  function playBellTone(frequency = 880, durationSec = 0.45) {
    try {
      const ctx = ensureAudioUnlocked();
      if (!ctx) return;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(frequency, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.35, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + durationSec);
    } catch (e) {
      console.warn("[MahakalAutoBooker] Audio playback blocked until page interaction:", e);
    }
  }

  function speakAlert(message) {
    try {
      if (!("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(message);
      utter.rate = 1.05;
      utter.volume = 1.0;
      window.speechSynthesis.speak(utter);
    } catch (e) {
      console.warn("[MahakalAutoBooker] Speech alert failed:", e);
    }
  }

  function startFiveSecondAlert() {
    speakAlert("Attention. Aarti booking opening in 5 seconds.");
    for (let i = 0; i < 5; i++) {
      setTimeout(() => {
        const isFinalRing = i === 4;
        playBellTone(isFinalRing ? 1320 : 880, isFinalRing ? 0.8 : 0.45);
      }, i * 1000);
    }
  }

  // Floating status badge with live countdown, sound test, and stop button
  document.getElementById("mab_badge")?.remove();
  const badge = document.createElement("div");
  badge.id = "mab_badge";
  badge.style.cssText =
    "position:fixed;bottom:14px;left:14px;z-index:2147483647;background:#1a1a1a;color:#00ff88;" +
    "padding:10px 14px;border-radius:8px;font-family:monospace;font-size:12px;" +
    "box-shadow:0 4px 16px rgba(0,0,0,0.4);display:flex;align-items:center;gap:10px;";
  badge.innerHTML = `<span id="mab_status">⏳ Mahakal Auto-Booker active...</span>
    <button id="mab_sound" title="Click once to enable and test alert sound" style="background:#1976d2;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-weight:bold;">🔊 Test</button>
    <button id="mab_stop" style="background:#c62828;color:#fff;border:none;padding:4px 8px;border-radius:4px;cursor:pointer;font-weight:bold;">Stop</button>`;
  document.body.appendChild(badge);

  const setStatus = (msg) => {
    const el = document.getElementById("mab_status");
    if (el) el.textContent = msg;
    console.log("[MahakalAutoBooker]", msg);
  };

  document.getElementById("mab_sound").onclick = () => {
    ensureAudioUnlocked();
    playBellTone(880, 0.5);
    speakAlert("Alert sound enabled.");
  };

  document.getElementById("mab_stop").onclick = async () => {
    mahakalConfig.isRunning = false;
    window.__mahakalAutoBookerRunning = false;
    await safeStorageSet({ mahakalConfig });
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
        (opt.text || "").trim().toLowerCase() === target ||
        (opt.value || "").trim().toLowerCase() === target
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
    return selectEl.selectedIndex === idx && selectEl.value !== "0: 0" && selectEl.value !== "";
  }

  function setAngularFile(fileInput, file) {
    if (!fileInput || !file) return;
    const dt = new DataTransfer();
    dt.items.add(file);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function isFormReady() {
    const numSelect = document.querySelector('select[formcontrolname="no_of_persons"]');
    return Boolean(numSelect && numSelect.offsetParent !== null);
  }

  function isOnPaymentScreen() {
    const url = window.location.href.toLowerCase();
    const keywords = ["payment", "payu", "razorpay", "billdesk", "ccavenue", "easebuzz", "gateway"];
    if (keywords.some((k) => url.includes(k))) return true;
    return /Pay Now|Proceed to Pay|Make Payment|Payment Summary|Payable Amount/i.test(
      document.body.innerText || ""
    );
  }

  function isOpeningWindowNow() {
    const d = new Date();
    const h = d.getHours();
    const m = d.getMinutes();
    const s = d.getSeconds();

    if (aartiType === "bhasmaarti") {
      return (h === 7 && m === 59 && s >= 57) || (h === 8 && m <= 10);
    }
    if (aartiType === "sandhya-aarti") {
      return (h === 11 && m === 59 && s >= 57) || (h === 12 && m <= 10);
    }
    if (aartiType === "shayan-aarti") {
      return (h === 15 && m === 59 && s >= 57) || (h === 16 && m <= 10);
    }
    return true;
  }

  function getCountdownToOpening() {
    const schedule = {
      "bhasmaarti": { hour: 8, label: "8:00 AM" },
      "sandhya-aarti": { hour: 12, label: "12:00 PM" },
      "shayan-aarti": { hour: 16, label: "4:00 PM" }
    };

    const { hour, label } = schedule[aartiType] || { hour: 8, label: "8:00 AM" };
    const now = new Date();
    const target = new Date(now);
    target.setHours(hour, 0, 0, 0);

    if (now >= target) {
      target.setDate(target.getDate() + 1);
    }

    const totalSeconds = Math.max(0, Math.floor((target - now) / 1000));
    const hrs = String(Math.floor(totalSeconds / 3600)).padStart(2, "0");
    const mins = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0");
    const secs = String(totalSeconds % 60).padStart(2, "0");

    return { text: `${hrs}:${mins}:${secs}`, label, totalSeconds };
  }

  // Wait up to 8 seconds for Angular to mount <form> on initial load
  for (let w = 0; w < 16; w++) {
    if (isFormReady()) break;
    await sleep(500);
  }

  if (window.location.href.toLowerCase().includes("login")) {
    setStatus("🔑 Complete OTP login; auto-booker will resume automatically...");
    window.__mahakalAutoBookerRunning = false;
    return;
  }

  // PHASE 1: Reload ONLY if <form> (no_of_persons) is still absent
  if (!isFormReady()) {
    let alertTriggered = false;

    while (!isOpeningWindowNow()) {
      const state = await safeStorageGet("mahakalConfig");
      if (!state || !state.mahakalConfig?.isRunning) {
        window.__mahakalAutoBookerRunning = false;
        if (!state) badge.remove();
        return;
      }

      const { text, label, totalSeconds } = getCountdownToOpening();

      if (totalSeconds <= 5 && totalSeconds >= 1 && !alertTriggered) {
        alertTriggered = true;
        startFiveSecondAlert();
      }

      setStatus(`⏳ ${aartiType.toUpperCase()} starts at ${label} — Countdown: ${text}`);
      await sleep(1000);
    }

    setStatus("🔔 Slot opening now — checking if form mounts before reload...");
    for (let check = 0; check < 7; check++) {
      if (isFormReady()) break;
      await sleep(500);
    }

    if (!isFormReady()) {
      setStatus("🔄 Reloading page for unlocked form...");
      window.location.reload();
      return;
    }
  }

  // PHASE 2: Form is open -> Autofill & Verify All Fields Before Clicking Continue
  setStatus("🟢 Form open! Populating visitor details...");

  const visitorFiles = activeVisitors.map((v, idx) =>
    dataUrlToFile(v.photoDataUrl, v.photoName || `visitor_${idx + 1}.jpg`)
  );

  async function fillAndVerifyForm() {
    const numSelect = document.querySelector('select[formcontrolname="no_of_persons"]');
    if (!numSelect) return false;

    for (let w = 0; w < 15; w++) {
      if (numSelect.options.length > 1) break;
      await sleep(200);
    }

    const selectedOpt = numSelect.options[numSelect.selectedIndex];
    if (!selectedOpt || selectedOpt.text.trim() !== String(activeVisitors.length)) {
      setAngularSelect(numSelect, String(activeVisitors.length));
      for (let w = 0; w < 20; w++) {
        const currentRows = document.querySelectorAll('div[formarrayname="visitors_basic_details"] > div.visitor_row');
        if (currentRows.length >= activeVisitors.length) break;
        await sleep(200);
      }
    }

    const rows = document.querySelectorAll('div[formarrayname="visitors_basic_details"] > div.visitor_row');
    if (rows.length < activeVisitors.length) return false;

    let allDropdownsValid = true;

    for (let i = 0; i < activeVisitors.length; i++) {
      const row = rows[i];
      const v = activeVisitors[i];

      // 1. Name
      const nameInput = row.querySelector('input[formcontrolname="full_name"]');
      if (nameInput && v.name && nameInput.value !== v.name) {
        setAngularInput(nameInput, v.name);
      }

      // 2. Photo
      const uploadBox = row.querySelector(".photo-upload-box");
      if (uploadBox && !uploadBox.classList.contains("has-image")) {
        const fileInput = row.querySelector('input[type="file"]');
        if (fileInput) setAngularFile(fileInput, visitorFiles[i]);
      }

      // 3. Conditional fields: Relationship (Bhasmaarti) vs Age + Gender (Sandhya / Shayan)
      if (aartiType === "bhasmaarti") {
        const relSelect = row.querySelector('select[formcontrolname="relationship_id"]');
        if (relSelect) {
          for (let rWait = 0; rWait < 15; rWait++) {
            if (relSelect.options.length > 1) break;
            await sleep(200);
          }
          const relOk = setAngularSelect(relSelect, v.relationship || "Self");
          if (!relOk) allDropdownsValid = false;
        }
      } else {
        const ageInput = row.querySelector('input[formcontrolname*="age" i]');
        if (ageInput && v.age && ageInput.value !== String(v.age)) {
          setAngularInput(ageInput, String(v.age));
        }

        const genderSelect = row.querySelector('select[formcontrolname="gender"]');
        if (genderSelect && v.gender) {
          const genOk = setAngularSelect(genderSelect, v.gender);
          if (!genOk) allDropdownsValid = false;
        }
      }

      // 4. ID Proof Type
      const idTypeSelect = row.querySelector('select[formcontrolname="id_proof_type_id"]');
      if (idTypeSelect) {
        for (let idWait = 0; idWait < 15; idWait++) {
          if (idTypeSelect.options.length > 1) break;
          await sleep(200);
        }
        const idOk = setAngularSelect(idTypeSelect, v.idType || "Aadhaar Card");
        if (!idOk) allDropdownsValid = false;
      }

      // 5. ID Proof Number
      const idNumInput = row.querySelector('input[formcontrolname="id_proof_number"]');
      if (idNumInput && v.idNumber && idNumInput.value !== v.idNumber) {
        setAngularInput(idNumInput, v.idNumber);
      }
    }

    let photosUploaded = false;
    for (let t = 0; t < 35; t++) {
      if (document.querySelectorAll(".photo-upload-box.has-image").length >= activeVisitors.length) {
        photosUploaded = true;
        break;
      }
      await sleep(400);
    }

    return photosUploaded && allDropdownsValid;
  }

  let attempt = 0;
  while (true) {
    const state = await safeStorageGet("mahakalConfig");
    if (!state || !state.mahakalConfig?.isRunning) {
      window.__mahakalAutoBookerRunning = false;
      if (!state) badge.remove();
      break;
    }

    if (isOnPaymentScreen()) {
      setStatus("✅ Payment Screen reached! Disarming auto-booker.");
      playBellTone(1320, 0.8);
      speakAlert("Payment screen reached. Please complete payment now.");
      mahakalConfig.isRunning = false;
      window.__mahakalAutoBookerRunning = false;
      await safeStorageSet({ mahakalConfig });
      break;
    }

    attempt++;
    setStatus(`🚀 Attempt #${attempt} (${aartiType}) — filling & verifying...`);

    const ready = await fillAndVerifyForm();
    if (ready) {
      await sleep(300);

      const continueBtn =
        document.querySelector('button[type="submit"][name="send"]') ||
        document.querySelector(".button_wrap button.btn-primary") ||
        Array.from(document.querySelectorAll("button")).find(
          (b) => b.textContent.trim().toLowerCase() === "continue" && b.offsetParent !== null
        );

      if (continueBtn && !continueBtn.disabled) {
        setStatus(`🖱️ Clicking Continue (Attempt #${attempt})...`);
        continueBtn.scrollIntoView({ behavior: "instant", block: "center" });
        continueBtn.focus();
        continueBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
        continueBtn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
        continueBtn.click();

        if (continueBtn.type === "submit") {
          const parentForm = continueBtn.closest("form");
          if (parentForm && typeof parentForm.requestSubmit === "function") {
            parentForm.requestSubmit(continueBtn);
          }
        }
      }
    } else {
      setStatus(`⏳ Attempt #${attempt}: Waiting for photo upload / dropdowns to finish...`);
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