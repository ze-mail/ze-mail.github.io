const WORKER_URL = "https://z-mail.charlotte-zenitsu.workers.dev";
const DOMAIN = "zenon.qd.je";
const USED_PHONES_STORAGE_KEY = "zenon_registered_phones_v1";
const USED_EMAILS_STORAGE_KEY = "zenon_registered_emails_v1";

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

const COUNTRY_CODES = Object.keys(COUNTRY_DIAL_CODES);
let currentLang = typeof detectBrowserLanguage === "function" ? detectBrowserLanguage() : "en";
let firebaseAuthInstance = null;
let firebaseSdkPromise = null;
let activeConfirmationResult = null;
let transferOldConfirmation = null;
let transferNewConfirmation = null;
let recaptchaVerifierInstance = null;

function getDict() {
  if (typeof getCurrentDictionary === "function") {
    return getCurrentDictionary(currentLang);
  }
  return {};
}

function getStoredList(key) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function saveToStoredList(key, value) {
  try {
    const list = getStoredList(key);
    if (!list.includes(value)) {
      list.push(value);
      localStorage.setItem(key, JSON.stringify(list));
    }
  } catch (e) {}
}

function showBanner(el, msg) {
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
}

function hideBanner(el) {
  if (!el) return;
  el.textContent = "";
  el.classList.add("hidden");
}

function normalizePhone(raw) {
  let cleaned = (raw || "").replace(/[\s\-().]/g, "").trim();
  if (cleaned.startsWith("00")) {
    cleaned = "+" + cleaned.slice(2);
  }
  return cleaned;
}

function isValidPhoneForCountry(phone, countryCode) {
  const dialCode = COUNTRY_DIAL_CODES[countryCode];
  if (!dialCode || !phone.startsWith(dialCode)) return false;
  const subscriberDigits = phone.slice(dialCode.length);
  if (!/^[0-9]{6,12}$/.test(subscriberDigits)) return false;
  if (countryCode === "EG" && subscriberDigits.startsWith("0")) return false;
  return true;
}

function isValidLocalPart(localPart) {
  if (!/^[a-z0-9.]+$/.test(localPart)) return false;
  if (localPart.startsWith(".") || localPart.endsWith(".") || localPart.includes("..")) return false;
  const lettersCount = (localPart.match(/[a-z]/g) || []).length;
  if (lettersCount < 3) return false;
  const dotsCount = (localPart.match(/\./g) || []).length;
  if (dotsCount > 2) return false;
  return true;
}

function isValidPassword(pass) {
  return /^[A-Za-z0-9@#$_&]{6,}$/.test(pass);
}

function calculateAge(dobString) {
  if (!dobString) return -1;
  const parts = dobString.split("-");
  if (parts.length !== 3) return -1;
  const birthYear = parseInt(parts[0], 10);
  const birthMonth = parseInt(parts[1], 10);
  const birthDay = parseInt(parts[2], 10);
  if (isNaN(birthYear) || isNaN(birthMonth) || isNaN(birthDay)) return -1;
  const today = new Date();
  let age = today.getFullYear() - birthYear;
  const currentMonth = today.getMonth() + 1;
  const currentDay = today.getDate();
  if (currentMonth < birthMonth || (currentMonth === birthMonth && currentDay < birthDay)) {
    age--;
  }
  return age;
}

function formatCountdown(ms) {
  if (!ms || ms <= 0) return "00:00:00";
  const totalSec = Math.floor(ms / 1000);
  const hrs = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const mins = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${hrs}:${mins}:${secs}`;
}

async function ensureFirebaseAuth() {
  if (firebaseAuthInstance) return firebaseAuthInstance;
  if (firebaseSdkPromise) return firebaseSdkPromise;

  firebaseSdkPromise = (async () => {
    const cfgRes = await fetch(`${WORKER_URL}/auth/firebase-config`);
    if (!cfgRes.ok) throw new Error("Failed to load Firebase config");
    const cfg = await cfgRes.json();

    const [{ initializeApp, getApps }, { getAuth, RecaptchaVerifier, signInWithPhoneNumber }] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js")
    ]);

    const app = getApps().length ? getApps()[0] : initializeApp({
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain,
      projectId: cfg.projectId
    });

    const auth = getAuth(app);
    auth.languageCode = currentLang;
    firebaseAuthInstance = { auth, RecaptchaVerifier, signInWithPhoneNumber };
    return firebaseAuthInstance;
  })();

  return firebaseSdkPromise;
}

function getRecaptchaContainer() {
  let box = document.getElementById("zenon-recaptcha-container");
  if (!box) {
    box = document.createElement("div");
    box.id = "zenon-recaptcha-container";
    box.style.display = "none";
    document.body.appendChild(box);
  }
  return box;
}

async function sendFirebaseSmsCode(phoneNumber) {
  const fb = await ensureFirebaseAuth();
  if (recaptchaVerifierInstance) {
    try { recaptchaVerifierInstance.clear(); } catch (e) {}
    recaptchaVerifierInstance = null;
  }
  const container = getRecaptchaContainer();
  container.innerHTML = "";
  recaptchaVerifierInstance = new fb.RecaptchaVerifier(fb.auth, container, {
    size: "invisible"
  });
  return await fb.signInWithPhoneNumber(fb.auth, phoneNumber, recaptchaVerifierInstance);
}

async function reportFirebaseQuotaExhausted() {
  try {
    const res = await fetch(`${WORKER_URL}/auth/report-sms-limit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" }
    });
    return await res.json().catch(() => ({}));
  } catch (e) {
    return {};
  }
}

function applyGlobalLanguage(lang) {
  if (typeof SUPPORTED_LANGS !== "undefined" && SUPPORTED_LANGS.includes(lang)) {
    currentLang = lang;
  } else {
    currentLang = "en";
  }
  const dict = getDict();
  document.documentElement.lang = currentLang;
  document.documentElement.dir = dict.dir || "ltr";

  const langSelect = document.getElementById("langSelect");
  if (langSelect) langSelect.value = currentLang;

  Object.keys(dict).forEach((key) => {
    if (key === "dir") return;
    const node = document.getElementById(key);
    if (node && typeof dict[key] === "string") {
      if (node.tagName === "INPUT" || node.tagName === "TEXTAREA") {
        if (node.placeholder) node.placeholder = dict[key];
      } else {
        node.textContent = dict[key];
      }
    }
  });

  if (document.getElementById("country")) {
    populateCountries(currentLang);
  }
}

function populateCountries(lang) {
  const countryEl = document.getElementById("country");
  if (!countryEl) return;
  const prevValue = countryEl.value;
  const dict = getDict();
  let displayNames = null;
  try {
    displayNames = new Intl.DisplayNames([lang], { type: "region" });
  } catch (e) {}

  const list = COUNTRY_CODES.map((code) => {
    let label = code;
    if (displayNames) {
      try { label = displayNames.of(code) || code; } catch (e) {}
    }
    return { code, label: `${label} (${COUNTRY_DIAL_CODES[code]})` };
  }).sort((a, b) => a.label.localeCompare(b.label, lang));

  countryEl.innerHTML = "";
  const placeholderOpt = document.createElement("option");
  placeholderOpt.value = "";
  placeholderOpt.disabled = true;
  placeholderOpt.selected = !prevValue;
  placeholderOpt.textContent = dict.optSelectCountry || "Select country";
  countryEl.appendChild(placeholderOpt);

  for (const item of list) {
    const opt = document.createElement("option");
    opt.value = item.code;
    opt.textContent = item.label;
    if (item.code === prevValue) opt.selected = true;
    countryEl.appendChild(opt);
  }
}

function initSignupPage() {
  const step1Form = document.getElementById("step1Form");
  if (!step1Form) return;

  const step2Form = document.getElementById("step2Form");
  const smsPendingView = document.getElementById("smsPendingView");
  const successView = document.getElementById("successView");
  const dotStep1 = document.getElementById("dotStep1");
  const dotStep2 = document.getElementById("dotStep2");
  const fullName = document.getElementById("fullName");
  const dob = document.getElementById("dob");
  const country = document.getElementById("country");
  const gender = document.getElementById("gender");
  const customGenderWrap = document.getElementById("customGenderWrap");
  const customGender = document.getElementById("customGender");
  const phone = document.getElementById("phone");
  const step1Error = document.getElementById("step1Error");
  const emailUser = document.getElementById("emailUser");
  const password = document.getElementById("password");
  const togglePassBtn = document.getElementById("togglePassBtn");
  const step2Error = document.getElementById("step2Error");
  const btnNext = document.getElementById("btnNext");
  const btnBack = document.getElementById("btnBack");
  const btnCreate = document.getElementById("btnCreate");
  const smsVerifyForm = document.getElementById("smsVerifyForm");
  const smsCodeInput = document.getElementById("smsCodeInput");
  const smsVerifyError = document.getElementById("smsVerifyError");
  const btnVerifySms = document.getElementById("btnVerifySms");
  const createdEmailDisplay = document.getElementById("createdEmailDisplay");

  let registeredUid = "";
  let registeredEmail = "";

  const today = new Date();
  const maxYear = today.getFullYear() - 14;
  dob.max = `${maxYear}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  function showStep(view) {
    [step1Form, step2Form, smsPendingView, successView].forEach((v) => v && v.classList.remove("active"));
    if (view) view.classList.add("active");
    if (view === step1Form) {
      dotStep1.classList.add("active");
      dotStep2.classList.remove("active");
    } else {
      dotStep1.classList.add("active");
      dotStep2.classList.add("active");
    }
  }

  country.addEventListener("change", () => {
    const dial = COUNTRY_DIAL_CODES[country.value];
    if (dial) {
      phone.value = dial + " ";
      phone.focus();
    }
  });

  gender.addEventListener("change", () => {
    if (gender.value === "custom") {
      customGenderWrap.classList.remove("hidden");
    } else {
      customGenderWrap.classList.add("hidden");
      customGender.value = "";
    }
  });

  emailUser.addEventListener("input", () => {
    let val = emailUser.value.toLowerCase().replace(/[^a-z0-9.]/g, "");
    const parts = val.split(".");
    if (parts.length > 3) {
      val = parts.slice(0, 3).join(".") + parts.slice(3).join("");
    }
    emailUser.value = val;
  });

  password.addEventListener("input", () => {
    password.value = password.value.replace(/[^A-Za-z0-9@#$_&]/g, "");
  });

  if (togglePassBtn) {
    togglePassBtn.addEventListener("click", () => {
      password.type = password.type === "password" ? "text" : "password";
    });
  }

  step1Form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(step1Error);
    const dict = getDict();

    const nameVal = fullName.value.trim();
    const dobVal = dob.value.trim();
    const countryVal = country.value;
    const genderVal = gender.value;
    const customGenderVal = customGender.value.trim();
    const cleanPhone = normalizePhone(phone.value);

    if (!nameVal || !countryVal || !genderVal || (genderVal === "custom" && !customGenderVal)) {
      showBanner(step1Error, dict.errRequired || "All fields are required.");
      return;
    }
    if (!dobVal) {
      showBanner(step1Error, dict.errDobRequired || "Date of birth is required.");
      return;
    }
    if (calculateAge(dobVal) < 14) {
      showBanner(step1Error, dict.errAgeUnder14 || "You must be at least 14 years old.");
      return;
    }
    const expectedDial = COUNTRY_DIAL_CODES[countryVal];
    if (!cleanPhone.startsWith(expectedDial)) {
      showBanner(step1Error, (dict.errPhoneDialCode || "Phone must start with {code}").replace("{code}", expectedDial));
      return;
    }
    if (!isValidPhoneForCountry(cleanPhone, countryVal)) {
      showBanner(step1Error, dict.errPhoneInvalid || "Invalid phone number.");
      return;
    }
    if (getStoredList(USED_PHONES_STORAGE_KEY).includes(cleanPhone)) {
      showBanner(step1Error, dict.errPhoneUsed || "This phone number is already used.");
      return;
    }

    btnNext.disabled = true;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(`${WORKER_URL}/auth/check-phone`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: cleanPhone }),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (res.status === 409) {
        saveToStoredList(USED_PHONES_STORAGE_KEY, cleanPhone);
        showBanner(step1Error, dict.errPhoneUsed || "This phone number is already used.");
        return;
      }
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.used || data.exists) {
          saveToStoredList(USED_PHONES_STORAGE_KEY, cleanPhone);
          showBanner(step1Error, dict.errPhoneUsed || "This phone number is already used.");
          return;
        }
      }
      showStep(step2Form);
    } catch (err) {
      showStep(step2Form);
    } finally {
      btnNext.disabled = false;
    }
  });

  btnBack.addEventListener("click", () => {
    hideBanner(step2Error);
    showStep(step1Form);
  });

  step2Form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(step2Error);
    const dict = getDict();

    const localPart = emailUser.value.trim().toLowerCase();
    const passVal = password.value;
    const cleanPhone = normalizePhone(phone.value);
    const fullEmail = `${localPart}@${DOMAIN}`;

    if (!isValidLocalPart(localPart)) {
      showBanner(step2Error, dict.errEmailInvalid || "Invalid email address.");
      return;
    }
    if (getStoredList(USED_EMAILS_STORAGE_KEY).includes(fullEmail)) {
      showBanner(step2Error, dict.errEmailTaken || "This address is unavailable.");
      return;
    }
    if (!isValidPassword(passVal)) {
      showBanner(step2Error, dict.errPassInvalid || "Invalid password.");
      return;
    }

    btnCreate.disabled = true;
    try {
      const res = await fetch(`${WORKER_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: localPart,
          displayName: fullName.value.trim(),
          password: passVal,
          dob: dob.value,
          country: country.value,
          gender: gender.value === "custom" ? customGender.value.trim() : gender.value,
          phone: cleanPhone
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        const errMsg = (data.error || "").toLowerCase();
        if (errMsg.includes("phone") || errMsg.includes("الهاتف")) {
          saveToStoredList(USED_PHONES_STORAGE_KEY, cleanPhone);
          showBanner(step2Error, dict.errPhoneUsed || data.error);
        } else if (res.status === 409 || errMsg.includes("taken") || errMsg.includes("exists") || errMsg.includes("محجوز")) {
          saveToStoredList(USED_EMAILS_STORAGE_KEY, fullEmail);
          showBanner(step2Error, dict.errEmailTaken || data.error);
        } else {
          showBanner(step2Error, data.error || dict.errNetwork || "Server error");
        }
        return;
      }

      saveToStoredList(USED_PHONES_STORAGE_KEY, cleanPhone);
      saveToStoredList(USED_EMAILS_STORAGE_KEY, fullEmail);
      registeredUid = data.user?.uid || "";
      registeredEmail = fullEmail;

      if (window.PasswordCredential && navigator.credentials) {
        try {
          const cred = new window.PasswordCredential({
            id: fullEmail,
            password: passVal,
            name: fullName.value.trim()
          });
          await navigator.credentials.store(cred);
        } catch (e) {}
      }

      if (smsPendingView) {
        showStep(smsPendingView);
      } else {
        createdEmailDisplay.textContent = fullEmail;
        showStep(successView);
      }
    } catch (err) {
      showBanner(step2Error, dict.errNetwork || "Network error");
    } finally {
      btnCreate.disabled = false;
    }
  });

  if (smsVerifyForm) {
    smsVerifyForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(smsVerifyError);
      const dict = getDict();
      const code = smsCodeInput.value.trim();
      if (!code) return;

      btnVerifySms.disabled = true;
      try {
        const res = await fetch(`${WORKER_URL}/auth/verify-registration-sms`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            uid: registeredUid,
            email: registeredEmail,
            code
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) {
          showBanner(smsVerifyError, data.error || dict.errInvalidCode || "Invalid code");
          return;
        }
        if (createdEmailDisplay) createdEmailDisplay.textContent = registeredEmail;
        showStep(successView);
      } catch (err) {
        showBanner(smsVerifyError, dict.errNetwork || "Network error");
      } finally {
        btnVerifySms.disabled = false;
      }
    });
  }
}

function initForgotPage() {
  const emailForm = document.getElementById("forgotEmailForm");
  if (!emailForm) return;

  const emailInput = document.getElementById("forgotEmail");
  const optionsBox = document.getElementById("recoveryOptionsBox");
  const resetForm = document.getElementById("resetPasswordForm");
  const errBanner = document.getElementById("forgotError");
  const successBanner = document.getElementById("forgotSuccess");

  const btnMethod2FA = document.getElementById("btnMethod2FA");
  const btnMethodRecoveryEmail = document.getElementById("btnMethodRecoveryEmail");
  const btnMethodSMS = document.getElementById("btnMethodSMS");
  const smsLimitCountdown = document.getElementById("smsLimitCountdown");

  const resetCodeInput = document.getElementById("resetCode");
  const newPassInput = document.getElementById("newPassword");
  const confirmPassInput = document.getElementById("confirmNewPassword");
  const btnConfirmReset = document.getElementById("btnConfirmReset");

  let targetEmail = "";
  let targetPhone = "";
  let selectedMethod = "";
  let countdownTimer = null;

  function startSmsCountdown(ms) {
    if (!smsLimitCountdown) return;
    smsLimitCountdown.classList.remove("hidden");
    let remaining = ms;
    const dict = getDict();
    const update = () => {
      if (remaining <= 0) {
        clearInterval(countdownTimer);
        smsLimitCountdown.classList.add("hidden");
        if (btnMethodSMS) {
          btnMethodSMS.disabled = false;
          btnMethodSMS.classList.remove("m3-btn-disabled");
        }
        return;
      }
      const prefix = dict.smsLimitRemaining || "Available in: ";
      smsLimitCountdown.textContent = `${prefix}${formatCountdown(remaining)}`;
      remaining -= 1000;
    };
    update();
    clearInterval(countdownTimer);
    countdownTimer = setInterval(update, 1000);
  }

  emailForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    hideBanner(successBanner);
    const dict = getDict();

    targetEmail = emailInput.value.trim().toLowerCase();
    if (!targetEmail) return;

    try {
      const res = await fetch(`${WORKER_URL}/auth/recovery-options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showBanner(errBanner, data.error || dict.errAccountNotFound || "Account not found");
        return;
      }

      targetPhone = data.phone || "";
      emailForm.classList.add("hidden");
      optionsBox.classList.remove("hidden");

      if (btnMethod2FA) btnMethod2FA.classList.toggle("hidden", !data.has2FA);
      if (btnMethodRecoveryEmail) btnMethodRecoveryEmail.classList.toggle("hidden", !data.hasRecoveryEmail);

      if (btnMethodSMS) {
        if (!data.hasPhone) {
          btnMethodSMS.classList.add("hidden");
        } else {
          btnMethodSMS.classList.remove("hidden");
          if (data.smsLimitExhausted) {
            btnMethodSMS.disabled = true;
            btnMethodSMS.classList.add("m3-btn-disabled");
            startSmsCountdown(data.msUntilReset || 3600000);
          } else {
            btnMethodSMS.disabled = false;
            btnMethodSMS.classList.remove("m3-btn-disabled");
          }
        }
      }
    } catch (err) {
      showBanner(errBanner, dict.errNetwork || "Network error");
    }
  });

  if (btnMethod2FA) {
    btnMethod2FA.addEventListener("click", () => {
      hideBanner(errBanner);
      selectedMethod = "2fa";
      activeConfirmationResult = null;
      optionsBox.classList.add("hidden");
      resetForm.classList.remove("hidden");
    });
  }

  if (btnMethodRecoveryEmail) {
    btnMethodRecoveryEmail.addEventListener("click", async () => {
      hideBanner(errBanner);
      const dict = getDict();
      selectedMethod = "recovery_email";
      activeConfirmationResult = null;
      btnMethodRecoveryEmail.disabled = true;

      try {
        const res = await fetch(`${WORKER_URL}/auth/send-recovery-code`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: targetEmail, method: "recovery_email" })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) {
          showBanner(errBanner, data.error || dict.errNetwork);
          return;
        }
        optionsBox.classList.add("hidden");
        resetForm.classList.remove("hidden");
        showBanner(successBanner, dict.recoveryCodeSent || "Verification code sent.");
      } catch (err) {
        showBanner(errBanner, dict.errNetwork || "Network error");
      } finally {
        btnMethodRecoveryEmail.disabled = false;
      }
    });
  }

  if (btnMethodSMS) {
    btnMethodSMS.addEventListener("click", async () => {
      hideBanner(errBanner);
      const dict = getDict();
      if (!targetPhone) {
        showBanner(errBanner, dict.errPhoneInvalid || "No phone linked to this account.");
        return;
      }
      selectedMethod = "sms";
      btnMethodSMS.disabled = true;

      try {
        activeConfirmationResult = await sendFirebaseSmsCode(targetPhone);
        optionsBox.classList.add("hidden");
        resetForm.classList.remove("hidden");
        showBanner(successBanner, dict.smsSentSuccess || "SMS code sent to your phone.");
      } catch (err) {
        const code = (err && err.code) || "";
        if (code.includes("too-many-requests") || code.includes("quota-exceeded")) {
          const limitInfo = await reportFirebaseQuotaExhausted();
          btnMethodSMS.disabled = true;
          btnMethodSMS.classList.add("m3-btn-disabled");
          startSmsCountdown(limitInfo.msUntilReset || 3600000);
          showBanner(errBanner, dict.errFirebaseLimit || "Daily SMS quota reached. Try again later.");
        } else {
          btnMethodSMS.disabled = false;
          showBanner(errBanner, err.message || dict.errNetwork || "Failed to send SMS.");
        }
      }
    });
  }

  resetForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    hideBanner(successBanner);
    const dict = getDict();

    const code = resetCodeInput.value.trim();
    const newPass = newPassInput.value;
    const confirmPass = confirmPassInput.value;

    if (!isValidPassword(newPass)) {
      showBanner(errBanner, dict.errPassInvalid || "Invalid password format.");
      return;
    }
    if (newPass !== confirmPass) {
      showBanner(errBanner, dict.errPassMismatch || "Passwords do not match.");
      return;
    }

    btnConfirmReset.disabled = true;
    try {
      let firebaseIdToken = "";
      if (selectedMethod === "sms") {
        if (!activeConfirmationResult) {
          showBanner(errBanner, dict.errInvalidCode || "Please request SMS code first.");
          return;
        }
        const userCred = await activeConfirmationResult.confirm(code);
        firebaseIdToken = await userCred.user.getIdToken();
      }

      const res = await fetch(`${WORKER_URL}/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: targetEmail,
          method: selectedMethod,
          code,
          firebaseIdToken,
          newPassword: newPass
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showBanner(errBanner, data.error || dict.errInvalidCode || "Failed to reset password.");
        return;
      }

      resetForm.classList.add("hidden");
      showBanner(successBanner, dict.passwordResetSuccess || "Password updated successfully!");
    } catch (err) {
      showBanner(errBanner, err.message || dict.errInvalidCode || "Invalid verification code.");
    } finally {
      btnConfirmReset.disabled = false;
    }
  });
}

function initDeletePage() {
  const authForm = document.getElementById("deleteAuthForm");
  if (!authForm) return;

  const emailInput = document.getElementById("deleteEmail");
  const passInput = document.getElementById("deletePassword");
  const extraForm = document.getElementById("deleteExtraSecurityForm");
  const extraPrompt = document.getElementById("extraSecurityPrompt");
  const extraCodeInput = document.getElementById("deleteSecurityCode");
  const confirmView = document.getElementById("deleteConfirmView");
  const btnCancelDelete = document.getElementById("btnCancelDelete");
  const btnConfirmFinalDelete = document.getElementById("btnConfirmFinalDelete");
  const errBanner = document.getElementById("deleteError");
  const successBanner = document.getElementById("deleteSuccess");

  let deleteSessionToken = "";
  let extraMethod = "";

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    const dict = getDict();

    try {
      const res = await fetch(`${WORKER_URL}/auth/delete-init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailInput.value.trim().toLowerCase(),
          password: passInput.value
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showBanner(errBanner, data.error || dict.errInvalidCredentials || "Invalid credentials.");
        return;
      }

      deleteSessionToken = data.deleteToken;
      authForm.classList.add("hidden");

      if (data.requiresExtraVerification) {
        extraMethod = data.extraMethod;
        if (extraPrompt) extraPrompt.textContent = data.promptMessage || "";
        if (extraMethod === "sms" && data.phone) {
          activeConfirmationResult = await sendFirebaseSmsCode(data.phone);
        }
        extraForm.classList.remove("hidden");
      } else {
        confirmView.classList.remove("hidden");
      }
    } catch (err) {
      showBanner(errBanner, err.message || dict.errNetwork || "Network error");
    }
  });

  if (extraForm) {
    extraForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(errBanner);
      const dict = getDict();
      const code = extraCodeInput.value.trim();

      try {
        let firebaseIdToken = "";
        if (extraMethod === "sms" && activeConfirmationResult) {
          const cred = await activeConfirmationResult.confirm(code);
          firebaseIdToken = await cred.user.getIdToken();
        }

        const res = await fetch(`${WORKER_URL}/auth/delete-verify-extra`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            deleteToken: deleteSessionToken,
            code,
            firebaseIdToken
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) {
          showBanner(errBanner, data.error || dict.errInvalidCode || "Invalid code.");
          return;
        }
        extraForm.classList.add("hidden");
        confirmView.classList.remove("hidden");
      } catch (err) {
        showBanner(errBanner, err.message || dict.errInvalidCode || "Invalid verification code.");
      }
    });
  }

  if (btnCancelDelete) {
    btnCancelDelete.addEventListener("click", () => {
      window.location.href = "../";
    });
  }

  if (btnConfirmFinalDelete) {
    btnConfirmFinalDelete.addEventListener("click", async () => {
      hideBanner(errBanner);
      const dict = getDict();
      btnConfirmFinalDelete.disabled = true;

      try {
        const res = await fetch(`${WORKER_URL}/auth/delete-confirm`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deleteToken: deleteSessionToken })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) {
          showBanner(errBanner, data.error || dict.errNetwork);
          return;
        }
        confirmView.classList.add("hidden");
        showBanner(successBanner, dict.deleteScheduledSuccess || "Account moved to 15-day soft deletion.");
      } catch (err) {
        showBanner(errBanner, dict.errNetwork || "Network error");
      } finally {
        btnConfirmFinalDelete.disabled = false;
      }
    });
  }
}

function initRecoverPage() {
  const choiceView = document.getElementById("recoverChoiceView");
  if (!choiceView) return;

  const btnChooseTheft = document.getElementById("btnChooseTheft");
  const btnChooseDeletion = document.getElementById("btnChooseDeletion");
  const theftFlow = document.getElementById("recoverTheftFlow");
  const deletionFlow = document.getElementById("recoverDeletionFlow");
  const errBanner = document.getElementById("recoverError");
  const successBanner = document.getElementById("recoverSuccess");

  const theftSendSmsForm = document.getElementById("theftSendSmsForm");
  const theftEmail = document.getElementById("theftEmail");
  const theftVerifyForm = document.getElementById("theftVerifyForm");
  const theftSmsCode = document.getElementById("theftSmsCode");
  const theftNewPass = document.getElementById("theftNewPassword");
  const theftNewCloudPass = document.getElementById("theftNewCloudPassword");

  const deletionCheckForm = document.getElementById("deletionCheckForm");
  const deletionEmail = document.getElementById("deletionEmail");
  const deletionMethodsBox = document.getElementById("deletionMethodsBox");
  const deletionVerifyForm = document.getElementById("deletionVerifyForm");
  const deletionVerifyCode = document.getElementById("deletionVerifyCode");

  let selectedDeletionMethod = "";

  btnChooseTheft.addEventListener("click", () => {
    hideBanner(errBanner);
    choiceView.classList.add("hidden");
    theftFlow.classList.remove("hidden");
  });

  btnChooseDeletion.addEventListener("click", () => {
    hideBanner(errBanner);
    choiceView.classList.add("hidden");
    deletionFlow.classList.remove("hidden");
  });

  theftSendSmsForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    const dict = getDict();
    const email = theftEmail.value.trim().toLowerCase();

    try {
      const res = await fetch(`${WORKER_URL}/auth/recovery-options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error || !data.phone) {
        showBanner(errBanner, data.error || dict.errAccountNotFound || "Account or phone not found.");
        return;
      }

      activeConfirmationResult = await sendFirebaseSmsCode(data.phone);
      theftSendSmsForm.classList.add("hidden");
      theftVerifyForm.classList.remove("hidden");
      showBanner(successBanner, dict.smsSentSuccess || "SMS code sent.");
    } catch (err) {
      const code = (err && err.code) || "";
      if (code.includes("too-many-requests") || code.includes("quota-exceeded")) {
        await reportFirebaseQuotaExhausted();
        showBanner(errBanner, dict.errFirebaseLimit || "Daily SMS limit reached.");
      } else {
        showBanner(errBanner, err.message || dict.errNetwork);
      }
    }
  });

  theftVerifyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    hideBanner(successBanner);
    const dict = getDict();

    const code = theftSmsCode.value.trim();
    const newPass = theftNewPass.value;
    const newCloudPass = theftNewCloudPass.value;

    if (!isValidPassword(newPass) || !isValidPassword(newCloudPass)) {
      showBanner(errBanner, dict.errPassInvalid || "Invalid password format.");
      return;
    }

    try {
      if (!activeConfirmationResult) {
        showBanner(errBanner, dict.errInvalidCode || "Request SMS code first.");
        return;
      }
      const cred = await activeConfirmationResult.confirm(code);
      const firebaseIdToken = await cred.user.getIdToken();

      const res = await fetch(`${WORKER_URL}/auth/recover-theft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: theftEmail.value.trim().toLowerCase(),
          firebaseIdToken,
          newPassword: newPass,
          newCloudPassword: newCloudPass
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showBanner(errBanner, data.error || dict.errNetwork);
        return;
      }

      theftVerifyForm.classList.add("hidden");
      showBanner(successBanner, dict.theftRecoverSuccess || "Account secured and recovered!");
    } catch (err) {
      showBanner(errBanner, err.message || dict.errInvalidCode);
    }
  });

  deletionCheckForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    const dict = getDict();
    const email = deletionEmail.value.trim().toLowerCase();

    try {
      const res = await fetch(`${WORKER_URL}/auth/recover-deletion-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showBanner(errBanner, dict.errNotInSoftDelete || data.error || "Account is not in the 15-day soft deletion folder.");
        return;
      }

      deletionCheckForm.classList.add("hidden");
      deletionMethodsBox.classList.remove("hidden");
    } catch (err) {
      showBanner(errBanner, dict.errNetwork || "Network error");
    }
  });

  document.querySelectorAll(".del-method-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      hideBanner(errBanner);
      const dict = getDict();
      selectedDeletionMethod = btn.getAttribute("data-method");
      const email = deletionEmail.value.trim().toLowerCase();

      if (selectedDeletionMethod === "recovery_email") {
        await fetch(`${WORKER_URL}/auth/send-recovery-code`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, method: "recovery_email" })
        });
        showBanner(successBanner, dict.recoveryCodeSent || "Code sent to recovery email.");
      }

      deletionMethodsBox.classList.add("hidden");
      deletionVerifyForm.classList.remove("hidden");
    });
  });

  deletionVerifyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    hideBanner(successBanner);
    const dict = getDict();

    try {
      const res = await fetch(`${WORKER_URL}/auth/recover-deletion-confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: deletionEmail.value.trim().toLowerCase(),
          method: selectedDeletionMethod,
          code: deletionVerifyCode.value.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showBanner(errBanner, data.error || dict.errInvalidCode);
        return;
      }
      deletionVerifyForm.classList.add("hidden");
      showBanner(successBanner, dict.deletionRecoverSuccess || "Account restored successfully!");
    } catch (err) {
      showBanner(errBanner, dict.errNetwork || "Network error");
    }
  });
}

function initReviewPage() {
  const reviewForm = document.getElementById("reviewForm");
  if (!reviewForm) return;

  const reviewEmail = document.getElementById("reviewEmail");
  const errBanner = document.getElementById("reviewError");
  const successBanner = document.getElementById("reviewSuccess");
  const btnSubmitReview = document.getElementById("btnSubmitReview");

  reviewForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    hideBanner(successBanner);
    const dict = getDict();

    btnSubmitReview.disabled = true;
    try {
      const res = await fetch(`${WORKER_URL}/auth/request-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: reviewEmail.value.trim().toLowerCase() })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showBanner(errBanner, data.error || dict.errAccountNotFound);
        return;
      }
      reviewForm.reset();
      showBanner(successBanner, dict.reviewSentSuccess || "Review request and activity report sent to developer.");
    } catch (err) {
      showBanner(errBanner, dict.errNetwork || "Network error");
    } finally {
      btnSubmitReview.disabled = false;
    }
  });
}

function initTransferPage() {
  const initForm = document.getElementById("transferInitForm");
  if (!initForm) return;

  const emailInput = document.getElementById("transferEmail");
  const newPhoneInput = document.getElementById("transferNewPhone");
  const verifyForm = document.getElementById("transferVerifyForm");
  const oldCodeInput = document.getElementById("oldOwnerSmsCode");
  const newCodeInput = document.getElementById("newOwnerSmsCode");
  const errBanner = document.getElementById("transferError");
  const successBanner = document.getElementById("transferSuccess");
  const btnStartTransfer = document.getElementById("btnStartTransfer");
  const btnConfirmTransfer = document.getElementById("btnConfirmTransfer");

  let targetEmail = "";
  let cleanNewPhone = "";

  initForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    hideBanner(successBanner);
    const dict = getDict();

    targetEmail = emailInput.value.trim().toLowerCase();
    cleanNewPhone = normalizePhone(newPhoneInput.value);

    if (!targetEmail || !cleanNewPhone.startsWith("+")) {
      showBanner(errBanner, dict.errPhoneInvalid || "Enter valid email and international phone number.");
      return;
    }

    btnStartTransfer.disabled = true;
    try {
      const checkRes = await fetch(`${WORKER_URL}/auth/transfer-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail, newPhone: cleanNewPhone })
      });
      const checkData = await checkRes.json().catch(() => ({}));

      if (!checkRes.ok || checkData.error) {
        if (checkData.code === "PHONE_IN_USE") {
          showBanner(errBanner, dict.errTransferPhoneInUse || "Cannot transfer: this phone number is already used.");
        } else if (checkData.code === "SMS_LIMIT") {
          const timeStr = formatCountdown(checkData.msUntilReset || 3600000);
          showBanner(errBanner, (dict.errTransferSmsLimit || "Action unavailable today. Return after {time}").replace("{time}", timeStr));
        } else {
          showBanner(errBanner, checkData.error || dict.errAccountNotFound);
        }
        return;
      }

      transferOldConfirmation = await sendFirebaseSmsCode(checkData.oldPhone);
      transferNewConfirmation = await sendFirebaseSmsCode(cleanNewPhone);

      initForm.classList.add("hidden");
      verifyForm.classList.remove("hidden");
      showBanner(successBanner, dict.transferCodesSent || "SMS codes sent to both old and new phone numbers.");
    } catch (err) {
      const code = (err && err.code) || "";
      if (code.includes("too-many-requests") || code.includes("quota-exceeded")) {
        const limitInfo = await reportFirebaseQuotaExhausted();
        const timeStr = formatCountdown(limitInfo.msUntilReset || 3600000);
        showBanner(errBanner, (dict.errTransferSmsLimit || "Action unavailable today. Return after {time}").replace("{time}", timeStr));
      } else {
        showBanner(errBanner, err.message || dict.errNetwork);
      }
    } finally {
      btnStartTransfer.disabled = false;
    }
  });

  verifyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errBanner);
    hideBanner(successBanner);
    const dict = getDict();

    btnConfirmTransfer.disabled = true;
    try {
      if (!transferOldConfirmation || !transferNewConfirmation) {
        showBanner(errBanner, dict.errInvalidCode || "Request codes first.");
        return;
      }

      const oldCred = await transferOldConfirmation.confirm(oldCodeInput.value.trim());
      const oldIdToken = await oldCred.user.getIdToken();

      const newCred = await transferNewConfirmation.confirm(newCodeInput.value.trim());
      const newIdToken = await newCred.user.getIdToken();

      const res = await fetch(`${WORKER_URL}/auth/transfer-confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: targetEmail,
          newPhone: cleanNewPhone,
          oldIdToken,
          newIdToken
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        showBanner(errBanner, data.error || dict.errNetwork);
        return;
      }

      verifyForm.classList.add("hidden");
      showBanner(successBanner, dict.transferSuccess || "Ownership transferred to new phone number!");
    } catch (err) {
      showBanner(errBanner, err.message || dict.errInvalidCode);
    } finally {
      btnConfirmTransfer.disabled = false;
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  fetch(WORKER_URL, { method: "GET" }).catch(() => {});

  const langSelect = document.getElementById("langSelect");
  if (langSelect) {
    langSelect.addEventListener("change", (e) => {
      applyGlobalLanguage(e.target.value);
    });
  }

  applyGlobalLanguage(currentLang);
  initSignupPage();
  initForgotPage();
  initDeletePage();
  initRecoverPage();
  initReviewPage();
  initTransferPage();
});
