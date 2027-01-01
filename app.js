const WORKER_URL = "https://z-mail.charlotte-zenitsu.workers.dev";
const DOMAIN = "zenon.qd.je";

const COUNTRY_DIAL_CODES = {
  EG: "+20", SA: "+966", AE: "+971", KW: "+965", QA: "+974", BH: "+973",
  OM: "+968", JO: "+962", LB: "+961", IQ: "+964", SY: "+963", PS: "+970",
  YE: "+967", DZ: "+213", MA: "+212", TN: "+216", LY: "+218", SD: "+249",
  MR: "+222", SO: "+252", DJ: "+253", KM: "+269", US: "+1", GB: "+44",
  CA: "+1", AU: "+61", NZ: "+64", DE: "+49", FR: "+33", ES: "+34",
  IT: "+39", PT: "+351", NL: "+31", BE: "+32", CH: "+41", AT: "+43",
  SE: "+46", NO: "+47", DK: "+45", FI: "+358", PL: "+48", RU: "+7",
  UA: "+380", TR: "+90", GR: "+30", JP: "+81", KR: "+82", CN: "+86",
  IN: "+91", ID: "+62", MY: "+60", SG: "+65", TH: "+66", VN: "+84",
  PH: "+63", PK: "+92", BD: "+880", BR: "+55", MX: "+52", AR: "+54",
  CL: "+56", CO: "+57", PE: "+51", ZA: "+27", NG: "+234", KE: "+254"
};

let currentLang = detectBrowserLanguage();

function applyPageLanguage(lang) {
  currentLang = SUPPORTED_LANGS.includes(lang) ? lang : "en";
  localStorage.setItem("zenon_ui_lang", currentLang);
  const dict = getCurrentDictionary(currentLang);
  document.documentElement.lang = currentLang;
  document.documentElement.dir = dict.dir;

  const langSelect = document.getElementById("langSelect");
  if (langSelect) langSelect.value = currentLang;

  for (const [key, value] of Object.entries(dict)) {
    if (key === "dir") continue;
    const el = document.getElementById(key);
    if (el && typeof value === "string") {
      el.textContent = value;
    }
  }

  if (document.getElementById("country")) {
    populateCountries(currentLang);
  }
}

function showMsg(id, text) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.classList.remove("hidden");
}

function hideMsg(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = "";
  el.classList.add("hidden");
}

function formatDurationMs(ms) {
  if (!ms || ms <= 0) return "00:00:00";
  const totalSec = Math.floor(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function normalizePhone(raw) {
  let cleaned = (raw || "").replace(/[\s\-().]/g, "").trim();
  if (cleaned.startsWith("00")) cleaned = "+" + cleaned.slice(2);
  return cleaned;
}

function calculateAge(dobString) {
  if (!dobString) return -1;
  const parts = dobString.split("-");
  if (parts.length !== 3) return -1;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  const now = new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) {
    age--;
  }
  return age;
}

function populateCountries(lang) {
  const countryEl = document.getElementById("country");
  if (!countryEl) return;
  const prev = countryEl.value;
  const dict = getCurrentDictionary(lang);
  let displayNames = null;
  try {
    displayNames = new Intl.DisplayNames([lang], { type: "region" });
  } catch (e) {}

  const items = Object.keys(COUNTRY_DIAL_CODES).map((code) => {
    let label = code;
    if (displayNames) {
      try { label = displayNames.of(code) || code; } catch (e) {}
    }
    return { code, label: `${label} (${COUNTRY_DIAL_CODES[code]})` };
  }).sort((a, b) => a.label.localeCompare(b.label, lang));

  countryEl.innerHTML = "";
  const def = document.createElement("option");
  def.value = "";
  def.disabled = true;
  def.selected = !prev;
  def.textContent = dict.optSelectCountry;
  countryEl.appendChild(def);

  for (const item of items) {
    const opt = document.createElement("option");
    opt.value = item.code;
    opt.textContent = item.label;
    if (item.code === prev) opt.selected = true;
    countryEl.appendChild(opt);
  }
}

async function storeBrowserCreds(email, password, name) {
  if (!window.PasswordCredential || !navigator.credentials) return;
  try {
    const cred = new window.PasswordCredential({ id: email, password, name });
    await navigator.credentials.store(cred);
  } catch (e) {}
}

function initSignupPage() {
  const step1Form = document.getElementById("step1Form");
  if (!step1Form) return;

  const dobEl = document.getElementById("dob");
  const today = new Date();
  dobEl.max = `${today.getFullYear() - 14}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  const countryEl = document.getElementById("country");
  const phoneEl = document.getElementById("phone");
  const genderEl = document.getElementById("gender");
  const customWrap = document.getElementById("customGenderWrap");
  const emailUserEl = document.getElementById("emailUser");
  const passEl = document.getElementById("password");
  const step2Form = document.getElementById("step2Form");
  const step3View = document.getElementById("step3VerifyView");

  let registeredEmail = "";

  countryEl.addEventListener("change", () => {
    const dial = COUNTRY_DIAL_CODES[countryEl.value];
    if (dial) {
      phoneEl.value = dial + " ";
      phoneEl.focus();
    }
  });

  genderEl.addEventListener("change", () => {
    if (genderEl.value === "custom") customWrap.classList.remove("hidden");
    else customWrap.classList.add("hidden");
  });

  emailUserEl.addEventListener("input", () => {
    let val = emailUserEl.value.toLowerCase().replace(/[^a-z0-9.]/g, "");
    const parts = val.split(".");
    if (parts.length > 3) val = parts.slice(0, 3).join(".") + parts.slice(3).join("");
    emailUserEl.value = val;
  });

  passEl.addEventListener("input", () => {
    passEl.value = passEl.value.replace(/[^A-Za-z0-9@#$_&]/g, "");
  });

  const toggleBtn = document.getElementById("togglePassBtn");
  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      passEl.type = passEl.type === "password" ? "text" : "password";
    });
  }

  step1Form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("step1Error");
    const dict = getCurrentDictionary(currentLang);
    const name = document.getElementById("fullName").value.trim();
    const dob = dobEl.value;
    const country = countryEl.value;
    const gender = genderEl.value;
    const customGender = document.getElementById("customGender").value.trim();
    const cleanPhone = normalizePhone(phoneEl.value);

    if (!name || !country || !gender || (gender === "custom" && !customGender)) {
      showMsg("step1Error", dict.errRequired);
      return;
    }
    if (!dob) {
      showMsg("step1Error", dict.errDobRequired);
      return;
    }
    if (calculateAge(dob) < 14) {
      showMsg("step1Error", dict.errAgeUnder14);
      return;
    }
    const dial = COUNTRY_DIAL_CODES[country];
    if (!cleanPhone.startsWith(dial)) {
      showMsg("step1Error", dict.errPhoneDialCode.replace("{code}", dial));
      return;
    }
    const subDigits = cleanPhone.slice(dial.length);
    if (!/^[0-9]{6,12}$/.test(subDigits) || (country === "EG" && subDigits.startsWith("0"))) {
      showMsg("step1Error", dict.errPhoneInvalid);
      return;
    }

    const btnNext = document.getElementById("btnNext");
    btnNext.disabled = true;
    btnNext.textContent = dict.btnChecking;

    try {
      const res = await fetch(`${WORKER_URL}/auth/check-phone`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: cleanPhone })
      });
      if (res.status === 409) {
        showMsg("step1Error", dict.errPhoneUsed);
        return;
      }
      step1Form.classList.add("hidden");
      step2Form.classList.remove("hidden");
      document.getElementById("dotStep2").classList.add("active");
    } catch (err) {
      step1Form.classList.add("hidden");
      step2Form.classList.remove("hidden");
      document.getElementById("dotStep2").classList.add("active");
    } finally {
      btnNext.disabled = false;
      btnNext.textContent = dict.btnNext;
    }
  });

  document.getElementById("btnBack").addEventListener("click", () => {
    hideMsg("step2Error");
    step2Form.classList.add("hidden");
    step1Form.classList.remove("hidden");
    document.getElementById("dotStep2").classList.remove("active");
  });

  step2Form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("step2Error");
    const dict = getCurrentDictionary(currentLang);
    const localPart = emailUserEl.value.trim().toLowerCase();
    const password = passEl.value;
    const cleanPhone = normalizePhone(phoneEl.value);
    const fullEmail = `${localPart}@${DOMAIN}`;

    const letters = (localPart.match(/[a-z]/g) || []).length;
    const dots = (localPart.match(/\./g) || []).length;
    if (!/^[a-z0-9.]+$/.test(localPart) || localPart.startsWith(".") || localPart.endsWith(".") || localPart.includes("..") || letters < 3 || dots > 2) {
      showMsg("step2Error", dict.errEmailInvalid);
      return;
    }
    if (!/^[A-Za-z0-9@#$_&]{6,}$/.test(password)) {
      showMsg("step2Error", dict.errPassInvalid);
      return;
    }

    const btnCreate = document.getElementById("btnCreate");
    btnCreate.disabled = true;
    btnCreate.textContent = dict.btnCreating;

    try {
      const fullName = document.getElementById("fullName").value.trim();
      const res = await fetch(`${WORKER_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: fullName,
          dob: dobEl.value,
          country: countryEl.value,
          gender: genderEl.value === "custom" ? document.getElementById("customGender").value.trim() : genderEl.value,
          phone: cleanPhone,
          username: localPart,
          email: fullEmail,
          password
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        if (data.code === "phone_used") showMsg("step2Error", dict.errPhoneUsed);
        else if (res.status === 409 || data.code === "email_taken") showMsg("step2Error", dict.errEmailTaken);
        else showMsg("step2Error", data.error || dict.errNetwork);
        return;
      }

      registeredEmail = fullEmail;
      localStorage.setItem("zenon_pending_verify_email", fullEmail);
      await storeBrowserCreds(fullEmail, password, fullName);

      step2Form.classList.add("hidden");
      step3View.classList.remove("hidden");
      document.getElementById("dotStep3").classList.add("active");
      document.getElementById("createdEmailDisplay").textContent = fullEmail;
      document.getElementById("smsScheduleNotice").textContent = dict.smsScheduledMsg;
    } catch (err) {
      showMsg("step2Error", dict.errNetwork);
    } finally {
      btnCreate.disabled = false;
      btnCreate.textContent = dict.btnCreate;
    }
  });

  const savedPending = localStorage.getItem("zenon_pending_verify_email");
  if (savedPending) {
    registeredEmail = savedPending;
  }

  document.getElementById("btnCheckSmsStatus").addEventListener("click", async () => {
    if (!registeredEmail) return;
    hideMsg("step3Error");
    const dict = getCurrentDictionary(currentLang);
    try {
      const res = await fetch(`${WORKER_URL}/auth/sms-status?email=${encodeURIComponent(registeredEmail)}`);
      const data = await res.json();
      if (data.deleted) {
        localStorage.removeItem("zenon_pending_verify_email");
        showMsg("step3Error", dict.errNotInTrash);
      } else if (data.smsSent) {
        const notice = document.getElementById("smsScheduleNotice");
        notice.className = "status-banner success";
        notice.textContent = dict.smsDispatchedMsg;
      } else {
        document.getElementById("smsScheduleNotice").textContent = dict.smsScheduledMsg;
      }
    } catch (e) {}
  });

  document.getElementById("verifyPhoneForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("step3Error");
    hideMsg("step3Success");
    const dict = getCurrentDictionary(currentLang);
    const code = document.getElementById("smsVerifyCode").value.trim();
    if (!code || !registeredEmail) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/verify-phone`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: registeredEmail, code })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("step3Error", data.error || dict.errNetwork);
        return;
      }
      localStorage.removeItem("zenon_pending_verify_email");
      showMsg("step3Success", dict.smsVerifiedSuccess);
      document.getElementById("verifyPhoneForm").classList.add("hidden");
    } catch (err) {
      showMsg("step3Error", dict.errNetwork);
    }
  });
}

function initForgotPage() {
  const emailForm = document.getElementById("forgotEmailForm");
  if (!emailForm) return;

  let targetEmail = "";
  let selectedMethod = "";
  let timerInterval = null;

  emailForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("forgotError");
    const dict = getCurrentDictionary(currentLang);
    targetEmail = document.getElementById("forgotEmail").value.trim().toLowerCase();
    if (!targetEmail) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/recovery-options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("forgotError", data.error || dict.errNetwork);
        return;
      }

      emailForm.classList.add("hidden");
      document.getElementById("forgotMethodsView").classList.remove("hidden");

      const btn2fa = document.getElementById("btnMethod2fa");
      const btnRecEmail = document.getElementById("btnMethodRecoveryEmail");
      const btnSms = document.getElementById("btnMethodSms");
      const smsNote = document.getElementById("smsLimitNote");

      if (!data.has2fa) btn2fa.disabled = true;
      if (!data.hasRecoveryEmail) btnRecEmail.disabled = true;

      if (data.smsLimitExhausted) {
        btnSms.disabled = true;
        btnSms.classList.add("disabled-gray");
        smsNote.classList.remove("hidden");
        let rem = data.remainingMs || 3600000;
        smsNote.textContent = dict.smsLimitRemaining.replace("{time}", formatDurationMs(rem));
        if (timerInterval) clearInterval(timerInterval);
        timerInterval = setInterval(() => {
          rem -= 1000;
          if (rem <= 0) {
            clearInterval(timerInterval);
            btnSms.disabled = false;
            btnSms.classList.remove("disabled-gray");
            smsNote.classList.add("hidden");
          } else {
            smsNote.textContent = dict.smsLimitRemaining.replace("{time}", formatDurationMs(rem));
          }
        }, 1000);
      }
    } catch (err) {
      showMsg("forgotError", dict.errNetwork);
    }
  });

  async function selectResetMethod(method) {
    hideMsg("forgotError");
    selectedMethod = method;
    try {
      const res = await fetch(`${WORKER_URL}/auth/send-reset-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail, method })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("forgotError", data.error || "Error");
        return;
      }
      document.getElementById("forgotMethodsView").classList.add("hidden");
      document.getElementById("forgotVerifyResetForm").classList.remove("hidden");
    } catch (e) {}
  }

  document.getElementById("btnMethod2fa").addEventListener("click", () => selectResetMethod("2fa"));
  document.getElementById("btnMethodRecoveryEmail").addEventListener("click", () => selectResetMethod("recovery_email"));
  document.getElementById("btnMethodSms").addEventListener("click", () => selectResetMethod("sms"));

  document.getElementById("forgotVerifyResetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("forgotError");
    const dict = getCurrentDictionary(currentLang);
    const code = document.getElementById("forgotCode").value.trim();
    const newPassword = document.getElementById("newPassword").value;
    const confirmPass = document.getElementById("confirmNewPassword").value;

    if (!/^[A-Za-z0-9@#$_&]{6,}$/.test(newPassword)) {
      showMsg("forgotError", dict.errPassInvalid);
      return;
    }
    if (newPassword !== confirmPass) {
      showMsg("forgotError", dict.errPassMismatch);
      return;
    }

    try {
      const res = await fetch(`${WORKER_URL}/auth/confirm-reset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail, method: selectedMethod, code, newPassword })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("forgotError", data.error || dict.errNetwork);
        return;
      }
      document.getElementById("forgotVerifyResetForm").classList.add("hidden");
      showMsg("forgotSuccess", dict.resetSuccessMsg);
    } catch (err) {
      showMsg("forgotError", dict.errNetwork);
    }
  });
}

function initDeletePage() {
  const authForm = document.getElementById("deleteAuthForm");
  if (!authForm) return;

  let deleteSessionToken = "";
  let targetEmail = "";

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("deleteError");
    const dict = getCurrentDictionary(currentLang);
    targetEmail = document.getElementById("deleteEmail").value.trim().toLowerCase();
    const password = document.getElementById("deletePassword").value;
    if (!targetEmail || !password) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/delete-init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail, password })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("deleteError", data.error || dict.errNetwork);
        return;
      }

      deleteSessionToken = data.deleteToken;
      authForm.classList.add("hidden");

      if (data.requiresExtraSecurity) {
        document.getElementById("extraSecurityPrompt").textContent = data.promptText;
        document.getElementById("deleteExtraSecurityForm").classList.remove("hidden");
      } else {
        document.getElementById("deleteConfirmView").classList.remove("hidden");
      }
    } catch (err) {
      showMsg("deleteError", dict.errNetwork);
    }
  });

  document.getElementById("deleteExtraSecurityForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("deleteError");
    const code = document.getElementById("deleteSecurityCode").value.trim();
    if (!code) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/delete-verify-extra`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail, deleteToken: deleteSessionToken, code })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("deleteError", data.error || "Invalid code");
        return;
      }
      document.getElementById("deleteExtraSecurityForm").classList.add("hidden");
      document.getElementById("deleteConfirmView").classList.remove("hidden");
    } catch (err) {}
  });

  document.getElementById("btnCancelDelete").addEventListener("click", () => {
    window.location.href = "../";
  });

  document.getElementById("btnConfirmFinalDelete").addEventListener("click", async () => {
    hideMsg("deleteError");
    const dict = getCurrentDictionary(currentLang);
    try {
      const res = await fetch(`${WORKER_URL}/auth/delete-confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail, deleteToken: deleteSessionToken })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("deleteError", data.error || dict.errNetwork);
        return;
      }
      document.getElementById("deleteConfirmView").classList.add("hidden");
      showMsg("deleteSuccess", dict.deleteSuccessMsg);
    } catch (err) {
      showMsg("deleteError", dict.errNetwork);
    }
  });
}

function initRecoverPage() {
  const choiceView = document.getElementById("recoverChoiceView");
  if (!choiceView) return;

  const theftEmailForm = document.getElementById("theftEmailForm");
  const theftVerifyForm = document.getElementById("theftVerifyForm");
  const deletedEmailForm = document.getElementById("deletedEmailForm");
  const deletedMethodsView = document.getElementById("deletedMethodsView");
  const deletedVerifyForm = document.getElementById("deletedVerifyForm");

  let activeEmail = "";
  let deletedMethod = "";

  document.getElementById("btnChooseTheft").addEventListener("click", () => {
    hideMsg("recoverError");
    choiceView.classList.add("hidden");
    theftEmailForm.classList.remove("hidden");
  });

  document.getElementById("btnChooseDeleted").addEventListener("click", () => {
    hideMsg("recoverError");
    choiceView.classList.add("hidden");
    deletedEmailForm.classList.remove("hidden");
  });

  document.getElementById("btnBackFromTheft").addEventListener("click", () => {
    theftEmailForm.classList.add("hidden");
    choiceView.classList.remove("hidden");
  });

  document.getElementById("btnBackFromDeleted").addEventListener("click", () => {
    deletedEmailForm.classList.add("hidden");
    choiceView.classList.remove("hidden");
  });

  theftEmailForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("recoverError");
    const dict = getCurrentDictionary(currentLang);
    activeEmail = document.getElementById("theftEmail").value.trim().toLowerCase();
    if (!activeEmail) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/recover-theft-sms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: activeEmail })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        if (data.smsLimitExhausted) {
          const note = document.getElementById("theftSmsLimitNote");
          note.classList.remove("hidden");
          note.textContent = dict.smsLimitRemaining.replace("{time}", formatDurationMs(data.remainingMs));
        }
        showMsg("recoverError", data.error || dict.errNetwork);
        return;
      }
      theftEmailForm.classList.add("hidden");
      theftVerifyForm.classList.remove("hidden");
    } catch (err) {
      showMsg("recoverError", dict.errNetwork);
    }
  });

  theftVerifyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("recoverError");
    const dict = getCurrentDictionary(currentLang);
    const code = document.getElementById("theftSmsCode").value.trim();
    const newPassword = document.getElementById("theftNewPass").value;
    const newCloudPassword = document.getElementById("theftCloudPass").value;

    if (!/^[A-Za-z0-9@#$_&]{6,}$/.test(newPassword) || !/^[A-Za-z0-9@#$_&]{6,}$/.test(newCloudPassword)) {
      showMsg("recoverError", dict.errPassInvalid);
      return;
    }

    try {
      const res = await fetch(`${WORKER_URL}/auth/recover-theft-complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: activeEmail, code, newPassword, newCloudPassword })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("recoverError", data.error || dict.errNetwork);
        return;
      }
      theftVerifyForm.classList.add("hidden");
      showMsg("recoverSuccess", dict.theftRecoverSuccess);
    } catch (err) {
      showMsg("recoverError", dict.errNetwork);
    }
  });

  deletedEmailForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("recoverError");
    const dict = getCurrentDictionary(currentLang);
    activeEmail = document.getElementById("deletedEmail").value.trim().toLowerCase();
    if (!activeEmail) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/check-trash`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: activeEmail })
      });
      const data = await res.json();
      if (!res.ok || !data.inTrash) {
        showMsg("recoverError", dict.errNotInTrash);
        return;
      }
      deletedEmailForm.classList.add("hidden");
      deletedMethodsView.classList.remove("hidden");
    } catch (err) {
      showMsg("recoverError", dict.errNetwork);
    }
  });

  function chooseTrashMethod(m) {
    deletedMethod = m;
    deletedMethodsView.classList.add("hidden");
    deletedVerifyForm.classList.remove("hidden");
  }

  document.getElementById("btnDeletedMethodPass").addEventListener("click", () => chooseTrashMethod("password"));
  document.getElementById("btnDeletedMethod2fa").addEventListener("click", () => chooseTrashMethod("2fa"));
  document.getElementById("btnDeletedMethodRecoveryEmail").addEventListener("click", () => chooseTrashMethod("recovery_email"));

  deletedVerifyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("recoverError");
    const dict = getCurrentDictionary(currentLang);
    const secret = document.getElementById("deletedSecretInput").value.trim();
    if (!secret) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/restore-deleted`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: activeEmail, method: deletedMethod, secret })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("recoverError", data.notInTrash ? dict.errNotInTrash : (data.error || dict.errNetwork));
        return;
      }
      deletedVerifyForm.classList.add("hidden");
      showMsg("recoverSuccess", dict.deletedRecoverSuccess);
    } catch (err) {
      showMsg("recoverError", dict.errNetwork);
    }
  });
}

function initReviewPage() {
  const form = document.getElementById("reviewAccountForm");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("reviewError");
    hideMsg("reviewSuccess");
    const dict = getCurrentDictionary(currentLang);
    const email = document.getElementById("reviewEmail").value.trim().toLowerCase();
    if (!email) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/request-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("reviewError", data.error || dict.errNetwork);
        return;
      }
      form.classList.add("hidden");
      showMsg("reviewSuccess", dict.reviewSentSuccess);
    } catch (err) {
      showMsg("reviewError", dict.errNetwork);
    }
  });
}

function initTransferPage() {
  const initForm = document.getElementById("transferInitForm");
  if (!initForm) return;

  let transferEmail = "";
  let transferNewPhone = "";

  initForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("transferError");
    const dict = getCurrentDictionary(currentLang);
    transferEmail = document.getElementById("transferEmail").value.trim().toLowerCase();
    transferNewPhone = normalizePhone(document.getElementById("transferNewPhone").value);
    if (!transferEmail || !transferNewPhone) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/transfer-init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: transferEmail, newPhone: transferNewPhone })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        if (data.code === "new_phone_used") {
          showMsg("transferError", dict.errNewPhoneUsed);
        } else if (data.smsLimitExhausted) {
          showMsg("transferError", dict.errTransferLimit.replace("{time}", formatDurationMs(data.remainingMs)));
        } else {
          showMsg("transferError", data.error || dict.errNetwork);
        }
        return;
      }

      initForm.classList.add("hidden");
      document.getElementById("transferVerifyForm").classList.remove("hidden");
    } catch (err) {
      showMsg("transferError", dict.errNetwork);
    }
  });

  document.getElementById("transferVerifyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    hideMsg("transferError");
    const dict = getCurrentDictionary(currentLang);
    const oldCode = document.getElementById("oldOwnerSmsCode").value.trim();
    const newCode = document.getElementById("newOwnerSmsCode").value.trim();
    if (!oldCode || !newCode) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/transfer-confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: transferEmail, newPhone: transferNewPhone, oldCode, newCode })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        showMsg("transferError", data.error || dict.errNetwork);
        return;
      }
      document.getElementById("transferVerifyForm").classList.add("hidden");
      showMsg("transferSuccess", dict.transferSuccessMsg);
    } catch (err) {
      showMsg("transferError", dict.errNetwork);
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const langSelect = document.getElementById("langSelect");
  if (langSelect) {
    langSelect.addEventListener("change", (e) => applyPageLanguage(e.target.value));
  }
  applyPageLanguage(currentLang);
  initSignupPage();
  initForgotPage();
  initDeletePage();
  initRecoverPage();
  initReviewPage();
  initTransferPage();
});
