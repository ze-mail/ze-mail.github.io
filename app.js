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
const FALLBACK_SUPPORTED_LANGS = ["ar", "en", "ja", "ru", "es", "de", "pt", "fr"];

function safeDetectLang() {
  try {
    if (typeof detectBrowserLanguage === "function") return detectBrowserLanguage();
  } catch (e) {}
  const langs = navigator.languages || [navigator.language || "en"];
  for (const raw of langs) {
    const code = String(raw).toLowerCase().split("-")[0];
    if (FALLBACK_SUPPORTED_LANGS.includes(code)) return code;
  }
  return "en";
}

let currentLang = safeDetectLang();
let smsCountdownInterval = null;
let firebaseClientPromise = null;
let recaptchaVerifierInstance = null;
let activeSmsConfirmation = null;
let activeOldOwnerConfirmation = null;
let activeNewOwnerConfirmation = null;

function getDict() {
  try {
    if (typeof getCurrentDictionary === "function") return getCurrentDictionary(currentLang) || {};
    if (typeof translations === "object" && translations) return translations[currentLang] || translations.en || {};
  } catch (e) {}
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

function showBanner(banner, message) {
  if (!banner) return;
  banner.textContent = message;
  banner.classList.remove("hidden");
}

function hideBanner(banner) {
  if (!banner) return;
  banner.textContent = "";
  banner.classList.add("hidden");
}

function formatRemainingTime(ms) {
  if (ms <= 0) return "00:00:00";
  const totalSec = Math.floor(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function startCountdownTimer(targetElement, resetTimestampMs, templateText, onFinish) {
  if (!targetElement) return;
  if (smsCountdownInterval) clearInterval(smsCountdownInterval);
  const update = () => {
    const diff = resetTimestampMs - Date.now();
    if (diff <= 0) {
      clearInterval(smsCountdownInterval);
      if (onFinish) onFinish();
      return;
    }
    const tpl = templateText || "Available in: {time}";
    targetElement.textContent = tpl.replace("{time}", formatRemainingTime(diff));
  };
  update();
  smsCountdownInterval = setInterval(update, 1000);
}

async function ensureFirebaseAuthClient() {
  if (firebaseClientPromise) return firebaseClientPromise;

  firebaseClientPromise = (async () => {
    const cfgRes = await fetch(`${WORKER_URL}/auth/firebase-config`);
    if (!cfgRes.ok) throw new Error("Failed to load Firebase config");
    const cfg = await cfgRes.json();
    if (!cfg.apiKey) throw new Error("Missing Firebase API key");

    const [appMod, authMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js")
    ]);

    const fbApp = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(cfg);
    const fbAuth = authMod.getAuth(fbApp);
    fbAuth.languageCode = currentLang || "en";

    return { fbAuth, authMod };
  })();

  return firebaseClientPromise;
}

async function getRecaptchaVerifier(fbAuth, authMod) {
  if (recaptchaVerifierInstance) {
    try {
      recaptchaVerifierInstance.clear();
    } catch (e) {}
    recaptchaVerifierInstance = null;
  }

  let container = document.getElementById("zenon-recaptcha-box");
  if (container) container.remove();
  container = document.createElement("div");
  container.id = "zenon-recaptcha-box";
  container.style.display = "none";
  document.body.appendChild(container);

  recaptchaVerifierInstance = new authMod.RecaptchaVerifier(fbAuth, "zenon-recaptcha-box", {
    size: "invisible"
  });
  await recaptchaVerifierInstance.render();
  return recaptchaVerifierInstance;
}

async function sendFirebaseBrowserSms(phoneNumber) {
  const { fbAuth, authMod } = await ensureFirebaseAuthClient();
  const verifier = await getRecaptchaVerifier(fbAuth, authMod);
  try {
    return await authMod.signInWithPhoneNumber(fbAuth, phoneNumber, verifier);
  } catch (err) {
    const code = (err && err.code) || "";
    if (code === "auth/too-many-requests" || code === "auth/quota-exceeded") {
      await fetch(`${WORKER_URL}/auth/report-sms-limit`, { method: "POST" }).catch(() => {});
    }
    throw err;
  }
}

function applyLanguageToPage(lang) {
  currentLang = FALLBACK_SUPPORTED_LANGS.includes(lang) ? lang : "en";
  const dict = getDict();

  document.documentElement.lang = currentLang;
  document.documentElement.dir = dict.dir || (currentLang === "ar" ? "rtl" : "ltr");

  const langSelect = document.getElementById("langSelect");
  if (langSelect) langSelect.value = currentLang;

  for (const [key, value] of Object.entries(dict)) {
    if (key === "dir" || typeof value !== "string") continue;
    const node = document.getElementById(key);
    if (node) {
      node.textContent = value;
    }
  }

  if (document.getElementById("country")) {
    populateCountries(currentLang);
  }
}

function initLanguageSwitcher() {
  const langSelect = document.getElementById("langSelect");
  if (langSelect) {
    langSelect.addEventListener("change", (e) => {
      applyLanguageToPage(e.target.value);
    });
  }
  applyLanguageToPage(currentLang);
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

function populateCountries(lang) {
  const countryEl = document.getElementById("country");
  if (!countryEl) return;
  const prevValue = countryEl.value;
  const dict = getDict();
  let displayNames = null;

  try {
    displayNames = new Intl.DisplayNames([lang], { type: "region" });
  } catch (e) {
    displayNames = null;
  }

  const list = COUNTRY_CODES.map((code) => {
    let label = code;
    if (displayNames) {
      try {
        label = displayNames.of(code) || code;
      } catch (e) {
        label = code;
      }
    }
    const dial = COUNTRY_DIAL_CODES[code];
    return { code, label: `${label} (${dial})` };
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
    if (item.code === prevValue) {
      opt.selected = true;
    }
    countryEl.appendChild(opt);
  }
}

async function storeCredentialsInBrowser(fullEmail, password, displayName) {
  if (!window.PasswordCredential || !navigator.credentials) return;
  try {
    const cred = new window.PasswordCredential({
      id: fullEmail,
      password: password,
      name: displayName
    });
    await navigator.credentials.store(cred);
  } catch (e) {}
}

function initSignupPage() {
  const step1Form = document.getElementById("step1Form");
  if (!step1Form) return;

  const step2Form = document.getElementById("step2Form");
  const pendingSmsView = document.getElementById("pendingSmsView");
  const verifiedSuccessView = document.getElementById("verifiedSuccessView");
  const dotStep1 = document.getElementById("dotStep1");
  const dotStep2 = document.getElementById("dotStep2");
  const dotStep3 = document.getElementById("dotStep3");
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
  const pendingEmailDisplay = document.getElementById("pendingEmailDisplay");
  const smsDispatchStatusText = document.getElementById("smsDispatchStatusText");
  const signupVerifyForm = document.getElementById("smsVerifyForm") || document.getElementById("signupVerifyForm");
  const signupSmsCode = document.getElementById("smsCodeInput") || document.getElementById("signupSmsCode");
  const btnVerifySignupSms = document.getElementById("btnVerifySms") || document.getElementById("btnVerifySignupSms");
  const signupVerifyError = document.getElementById("smsVerifyError") || document.getElementById("signupVerifyError");
  const verifiedEmailDisplay = document.getElementById("verifiedEmailDisplay") || document.getElementById("createdEmailDisplay");

  let registeredAccountEmail = "";

  const today = new Date();
  const maxYear = today.getFullYear() - 14;
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  dob.max = `${maxYear}-${month}-${day}`;

  function setSignupStep(step) {
    [step1Form, step2Form, pendingSmsView, verifiedSuccessView].forEach((v) => v && v.classList.remove("active"));
    if (dotStep1) dotStep1.classList.toggle("active", step >= 1);
    if (dotStep2) dotStep2.classList.toggle("active", step >= 2);
    if (dotStep3) dotStep3.classList.toggle("active", step >= 3);

    if (step === 1 && step1Form) step1Form.classList.add("active");
    if (step === 2 && step2Form) step2Form.classList.add("active");
    if (step === 3 && pendingSmsView) pendingSmsView.classList.add("active");
    if (step === 4 && verifiedSuccessView) verifiedSuccessView.classList.add("active");
  }

  country.addEventListener("change", () => {
    const dial = COUNTRY_DIAL_CODES[country.value];
    if (dial) {
      phone.value = dial + " ";
      phone.placeholder = dial + " ...";
      phone.focus();
    }
  });

  gender.addEventListener("change", () => {
    if (gender.value === "custom") {
      customGenderWrap.classList.remove("hidden");
      customGender.required = true;
    } else {
      customGenderWrap.classList.add("hidden");
      customGender.required = false;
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

    const name = fullName.value.trim();
    const dobVal = dob.value.trim();
    const countryVal = country.value;
    const genderVal = gender.value;
    const customGenderVal = customGender.value.trim();
    const cleanPhone = normalizePhone(phone.value);

    if (!name || !countryVal || !genderVal || (genderVal === "custom" && !customGenderVal)) {
      showBanner(step1Error, dict.errRequired || "All fields are required.");
      return;
    }

    if (!dobVal) {
      showBanner(step1Error, dict.errDobRequired || "Date of birth is required.");
      return;
    }

    if (calculateAge(dobVal) < 14) {
      showBanner(step1Error, dict.errAgeUnder14 || "Minimum age is 14.");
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
      showBanner(step1Error, dict.errPhoneUsed || "Phone number already used.");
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
        showBanner(step1Error, dict.errPhoneUsed || "Phone number already used.");
        return;
      }

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.exists === true || data.used === true) {
          saveToStoredList(USED_PHONES_STORAGE_KEY, cleanPhone);
          showBanner(step1Error, dict.errPhoneUsed || "Phone number already used.");
          return;
        }
      }
      setSignupStep(2);
    } catch (err) {
      setSignupStep(2);
    } finally {
      btnNext.disabled = false;
    }
  });

  btnBack.addEventListener("click", () => {
    hideBanner(step2Error);
    setSignupStep(1);
  });

  step2Form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(step2Error);
    const dict = getDict();

    const localPart = emailUser.value.trim().toLowerCase();
    const passVal = password.value;
    const cleanPhone = normalizePhone(phone.value);
    const fullEmail = `${localPart}@${DOMAIN}`;

    if (getStoredList(USED_PHONES_STORAGE_KEY).includes(cleanPhone)) {
      showBanner(step2Error, dict.errPhoneUsed || "Phone number already used.");
      return;
    }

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
      const nameVal = fullName.value.trim();
      const payload = {
        username: localPart,
        displayName: nameVal,
        password: passVal,
        phone: cleanPhone,
        dob: dob.value,
        country: country.value,
        gender: gender.value === "custom" ? customGender.value.trim() : gender.value
      };

      const res = await fetch(`${WORKER_URL}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok || data.error || data.success === false) {
        const errCode = (data.code || data.error || "").toString().toLowerCase();
        if (errCode.includes("phone") || errCode.includes("الهاتف")) {
          saveToStoredList(USED_PHONES_STORAGE_KEY, cleanPhone);
          showBanner(step2Error, dict.errPhoneUsed || data.error);
        } else if (
          res.status === 409 ||
          errCode.includes("email") ||
          errCode.includes("taken") ||
          errCode.includes("محجوز") ||
          errCode.includes("متوفر")
        ) {
          saveToStoredList(USED_EMAILS_STORAGE_KEY, fullEmail);
          showBanner(step2Error, dict.errEmailTaken || data.error);
        } else {
          showBanner(step2Error, data.error || dict.errNetwork || "Server error");
        }
        return;
      }

      saveToStoredList(USED_PHONES_STORAGE_KEY, cleanPhone);
      saveToStoredList(USED_EMAILS_STORAGE_KEY, fullEmail);
      await storeCredentialsInBrowser(fullEmail, passVal, nameVal);

      registeredAccountEmail = fullEmail;
      if (pendingEmailDisplay) pendingEmailDisplay.textContent = fullEmail;
      if (smsDispatchStatusText && dict.smsStatusScheduled) {
        smsDispatchStatusText.textContent = dict.smsStatusScheduled;
      }
      setSignupStep(3);
    } catch (err) {
      showBanner(step2Error, dict.errNetwork || "Network error");
    } finally {
      btnCreate.disabled = false;
    }
  });

  if (signupVerifyForm) {
    signupVerifyForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(signupVerifyError);
      const dict = getDict();
      const code = (signupSmsCode ? signupSmsCode.value : "").trim();

      if (!code) {
        showBanner(signupVerifyError, dict.errRequired || "Verification code required.");
        return;
      }

      if (btnVerifySignupSms) btnVerifySignupSms.disabled = true;

      try {
        const res = await fetch(`${WORKER_URL}/auth/verify-registration-sms`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: registeredAccountEmail, code })
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success) {
          showBanner(signupVerifyError, data.error || dict.errInvalidCode || "Invalid code");
          return;
        }

        if (verifiedEmailDisplay) verifiedEmailDisplay.textContent = registeredAccountEmail;
        setSignupStep(4);
      } catch (err) {
        showBanner(signupVerifyError, dict.errNetwork || "Network error");
      } finally {
        if (btnVerifySignupSms) btnVerifySignupSms.disabled = false;
      }
    });
  }
}

function initForgotPasswordPage() {
  const lookupForm = document.getElementById("forgotLookupForm");
  if (!lookupForm) return;

  const emailInput = document.getElementById("forgotEmail");
  const methodsView = document.getElementById("forgotMethodsView");
  const resetForm = document.getElementById("forgotResetForm");
  const errorBanner = document.getElementById("forgotError");
  const successBanner = document.getElementById("forgotSuccess");

  const btnMethod2fa = document.getElementById("btnMethod2fa");
  const btnMethodRecoveryEmail = document.getElementById("btnMethodRecoveryEmail");
  const btnMethodSms = document.getElementById("btnMethodSms");
  const smsQuotaTimerText = document.getElementById("smsQuotaTimerText");

  const verifyCodeInput = document.getElementById("forgotVerifyCode");
  const newPassInput = document.getElementById("forgotNewPassword");
  const confirmPassInput = document.getElementById("forgotConfirmPassword");
  const btnConfirmReset = document.getElementById("btnConfirmReset");

  let targetEmail = "";
  let targetPhone = "";
  let selectedMethod = "";

  if (newPassInput) {
    newPassInput.addEventListener("input", () => {
      newPassInput.value = newPassInput.value.replace(/[^A-Za-z0-9@#$_&]/g, "");
    });
  }
  if (confirmPassInput) {
    confirmPassInput.addEventListener("input", () => {
      confirmPassInput.value = confirmPassInput.value.replace(/[^A-Za-z0-9@#$_&]/g, "");
    });
  }

  lookupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errorBanner);
    hideBanner(successBanner);
    const dict = getDict();
    const email = (emailInput ? emailInput.value : "").trim().toLowerCase();

    if (!email) {
      showBanner(errorBanner, dict.errRequired || "Email is required.");
      return;
    }

    const submitBtn = lookupForm.querySelector("button[type='submit']");
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await fetch(`${WORKER_URL}/auth/recovery-options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        showBanner(errorBanner, data.error || dict.errAccountNotFound || "Account not found");
        return;
      }

      targetEmail = email;
      targetPhone = data.phone || "";
      lookupForm.classList.add("hidden");
      if (methodsView) methodsView.classList.remove("hidden");

      const has2fa = Boolean(data.has2fa || data.has2FA);
      const hasRecEmail = Boolean(data.hasRecoveryEmail);
      const hasPhone = Boolean(data.hasPhone);
      const smsExhausted = Boolean(data.smsQuotaExhausted || data.smsLimitExhausted);
      const resetAt = data.quotaResetAt || (Date.now() + (data.msUntilReset || 3600000));

      if (btnMethod2fa) btnMethod2fa.classList.toggle("hidden", !has2fa);
      if (btnMethodRecoveryEmail) btnMethodRecoveryEmail.classList.toggle("hidden", !hasRecEmail);
      if (btnMethodSms) btnMethodSms.classList.toggle("hidden", !hasPhone);

      if (smsExhausted && btnMethodSms) {
        btnMethodSms.disabled = true;
        if (smsQuotaTimerText) {
          smsQuotaTimerText.classList.remove("hidden");
          startCountdownTimer(smsQuotaTimerText, resetAt, dict.smsQuotaWaitLabel || "Available in: {time}", () => {
            btnMethodSms.disabled = false;
            smsQuotaTimerText.classList.add("hidden");
          });
        }
      } else if (btnMethodSms) {
        btnMethodSms.disabled = false;
        if (smsQuotaTimerText) smsQuotaTimerText.classList.add("hidden");
      }
    } catch (err) {
      showBanner(errorBanner, dict.errNetwork || "Network error");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  async function selectRecoveryMethod(method) {
    hideBanner(errorBanner);
    hideBanner(successBanner);
    const dict = getDict();
    selectedMethod = method;

    if (method === "2fa") {
      activeSmsConfirmation = null;
      if (methodsView) methodsView.classList.add("hidden");
      if (resetForm) resetForm.classList.remove("hidden");
      return;
    }

    if (method === "recovery_email") {
      activeSmsConfirmation = null;
      if (btnMethodRecoveryEmail) btnMethodRecoveryEmail.disabled = true;
      try {
        const res = await fetch(`${WORKER_URL}/auth/send-recovery-code`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: targetEmail, method: "recovery_email" })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          showBanner(errorBanner, data.error || dict.errNetwork || "Failed to send email code");
          return;
        }
        if (methodsView) methodsView.classList.add("hidden");
        if (resetForm) resetForm.classList.remove("hidden");
        showBanner(successBanner, dict.recoveryCodeSent || "Code sent to your recovery email.");
      } catch (err) {
        showBanner(errorBanner, dict.errNetwork || "Network error");
      } finally {
        if (btnMethodRecoveryEmail) btnMethodRecoveryEmail.disabled = false;
      }
      return;
    }

    if (method === "sms") {
      if (!targetPhone) {
        showBanner(errorBanner, dict.errPhoneInvalid || "No phone number linked to this account.");
        return;
      }
      if (btnMethodSms) btnMethodSms.disabled = true;
      try {
        activeSmsConfirmation = await sendFirebaseBrowserSms(targetPhone);
        if (methodsView) methodsView.classList.add("hidden");
        if (resetForm) resetForm.classList.remove("hidden");
        showBanner(successBanner, dict.smsSentSuccess || "SMS verification code sent to your phone.");
      } catch (fbErr) {
        const code = (fbErr && fbErr.code) || "";
        if (code.includes("too-many-requests") || code.includes("quota-exceeded")) {
          if (btnMethodSms) btnMethodSms.disabled = true;
          if (smsQuotaTimerText) {
            smsQuotaTimerText.classList.remove("hidden");
            const resetAt = Date.now() + 24 * 60 * 60 * 1000;
            startCountdownTimer(smsQuotaTimerText, resetAt, dict.smsQuotaWaitLabel || "Available in: {time}", () => {
              btnMethodSms.disabled = false;
              smsQuotaTimerText.classList.add("hidden");
            });
          }
          showBanner(errorBanner, dict.errFirebaseLimit || "Daily SMS quota exceeded. Try again later.");
        } else {
          if (btnMethodSms) btnMethodSms.disabled = false;
          showBanner(errorBanner, fbErr.message || dict.errNetwork || "Failed to send SMS");
        }
      }
    }
  }

  if (btnMethod2fa) btnMethod2fa.addEventListener("click", () => selectRecoveryMethod("2fa"));
  if (btnMethodRecoveryEmail) btnMethodRecoveryEmail.addEventListener("click", () => selectRecoveryMethod("recovery_email"));
  if (btnMethodSms) {
    btnMethodSms.addEventListener("click", () => {
      if (!btnMethodSms.disabled) selectRecoveryMethod("sms");
    });
  }

  if (resetForm) {
    resetForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(errorBanner);
      hideBanner(successBanner);
      const dict = getDict();

      const code = verifyCodeInput.value.trim();
      const newPassword = newPassInput.value;
      const confirmPassword = confirmPassInput.value;

      if (!code || !newPassword || !confirmPassword) {
        showBanner(errorBanner, dict.errRequired || "All fields are required.");
        return;
      }

      if (!isValidPassword(newPassword)) {
        showBanner(errorBanner, dict.errPassInvalid || "Invalid password format.");
        return;
      }

      if (newPassword !== confirmPassword) {
        showBanner(errorBanner, dict.errPassMismatch || "Passwords do not match.");
        return;
      }

      if (btnConfirmReset) btnConfirmReset.disabled = true;

      try {
        let firebaseIdToken = "";
        if (selectedMethod === "sms") {
          if (!activeSmsConfirmation) {
            showBanner(errorBanner, dict.errInvalidCode || "Please request an SMS code first.");
            return;
          }
          try {
            const credResult = await activeSmsConfirmation.confirm(code);
            firebaseIdToken = await credResult.user.getIdToken();
          } catch (confirmErr) {
            showBanner(errorBanner, dict.errInvalidCode || "Invalid SMS code.");
            return;
          }
        }

        const res = await fetch(`${WORKER_URL}/auth/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: targetEmail,
            method: selectedMethod,
            code,
            newPassword,
            firebaseIdToken
          })
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success) {
          showBanner(errorBanner, data.error || dict.errInvalidCode || "Failed to reset password.");
          return;
        }

        resetForm.classList.add("hidden");
        showBanner(successBanner, dict.successPasswordReset || "Password updated successfully!");
      } catch (err) {
        showBanner(errorBanner, dict.errNetwork || "Network error");
      } finally {
        if (btnConfirmReset) btnConfirmReset.disabled = false;
      }
    });
  }
}

function initDeleteAccountPage() {
  const authForm = document.getElementById("deleteAuthForm");
  if (!authForm) return;

  const emailInput = document.getElementById("deleteEmail");
  const passInput = document.getElementById("deletePassword");
  const extraForm = document.getElementById("deleteExtraSecurityForm");
  const extraPrompt = document.getElementById("extraSecurityPrompt");
  const securityCodeInput = document.getElementById("deleteSecurityCode");
  const confirmView = document.getElementById("deleteConfirmView");
  const btnCancelDelete = document.getElementById("btnCancelDelete");
  const btnConfirmFinalDelete = document.getElementById("btnConfirmFinalDelete");
  const errorBanner = document.getElementById("deleteError");
  const successBanner = document.getElementById("deleteSuccess");

  let deleteSessionToken = "";
  let requiredExtraMethod = "";

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errorBanner);
    const dict = getDict();

    const email = emailInput.value.trim().toLowerCase();
    const password = passInput.value;

    if (!email || !password) {
      showBanner(errorBanner, dict.errRequired || "Email and password required.");
      return;
    }

    try {
      const res = await fetch(`${WORKER_URL}/auth/delete-init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        showBanner(errorBanner, data.error || dict.errInvalidCredentials || "Invalid email or password.");
        return;
      }

      deleteSessionToken = data.deleteToken;
      authForm.classList.add("hidden");

      if (data.requiresExtraVerification) {
        requiredExtraMethod = data.extraMethod;
        if (extraPrompt) {
          extraPrompt.textContent = data.extraMethod === "2fa"
            ? (dict.promptEnter2faDelete || "Enter 6-digit 2FA code")
            : data.extraMethod === "sms"
              ? (dict.promptEnterSmsDelete || "Enter SMS code sent to your phone")
              : (dict.promptEnterEmailCodeDelete || "Enter code sent to recovery email");
        }
        if (data.extraMethod === "sms" && data.phone) {
          try {
            activeSmsConfirmation = await sendFirebaseBrowserSms(data.phone);
          } catch (smsErr) {
            showBanner(errorBanner, smsErr.message || dict.errNetwork);
            authForm.classList.remove("hidden");
            return;
          }
        }
        if (extraForm) extraForm.classList.remove("hidden");
      } else {
        if (confirmView) confirmView.classList.remove("hidden");
      }
    } catch (err) {
      showBanner(errorBanner, dict.errNetwork || "Network error");
    }
  });

  if (extraForm) {
    extraForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(errorBanner);
      const dict = getDict();
      const code = securityCodeInput.value.trim();

      if (!code) {
        showBanner(errorBanner, dict.errRequired || "Verification code required.");
        return;
      }

      try {
        let firebaseIdToken = "";
        if (requiredExtraMethod === "sms" && activeSmsConfirmation) {
          const cred = await activeSmsConfirmation.confirm(code);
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
        if (!res.ok || !data.success) {
          showBanner(errorBanner, data.error || dict.errInvalidCode || "Invalid verification code.");
          return;
        }
        extraForm.classList.add("hidden");
        if (confirmView) confirmView.classList.remove("hidden");
      } catch (err) {
        showBanner(errorBanner, dict.errInvalidCode || "Invalid verification code.");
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
      hideBanner(errorBanner);
      const dict = getDict();
      btnConfirmFinalDelete.disabled = true;

      try {
        const res = await fetch(`${WORKER_URL}/auth/delete-confirm`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deleteToken: deleteSessionToken })
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success) {
          showBanner(errorBanner, data.error || dict.errInvalidCode || "Failed to delete account.");
          return;
        }

        if (confirmView) confirmView.classList.add("hidden");
        showBanner(successBanner, dict.successSoftDeleted || "Account scheduled for permanent deletion in 15 days.");
      } catch (err) {
        showBanner(errorBanner, dict.errNetwork || "Network error");
      } finally {
        btnConfirmFinalDelete.disabled = false;
      }
    });
  }
}

function initRecoverAccountPage() {
  const choiceView = document.getElementById("recoverChoiceView");
  if (!choiceView) return;

  const btnChooseTheft = document.getElementById("btnChooseTheft");
  const btnChooseDeleted = document.getElementById("btnChooseDeleted");
  const theftFlowView = document.getElementById("theftFlowView");
  const deletedFlowView = document.getElementById("deletedFlowView");
  const errorBanner = document.getElementById("recoverError");
  const successBanner = document.getElementById("recoverSuccess");

  const theftSendSmsForm = document.getElementById("theftSendSmsForm");
  const theftEmail = document.getElementById("theftEmail");
  const theftCompleteForm = document.getElementById("theftCompleteForm");
  const theftSmsCode = document.getElementById("theftSmsCode");
  const theftNewPass = document.getElementById("theftNewPass");
  const theftNewCloudPass = document.getElementById("theftNewCloudPass");

  const deletedLookupForm = document.getElementById("deletedLookupForm");
  const deletedEmail = document.getElementById("deletedEmail");
  const deletedMethodsBox = document.getElementById("deletedMethodsBox");
  const btnDeleted2fa = document.getElementById("btnDeleted2fa");
  const btnDeletedRecoveryEmail = document.getElementById("btnDeletedRecoveryEmail");
  const btnDeletedPassword = document.getElementById("btnDeletedPassword");
  const deletedVerifyForm = document.getElementById("deletedVerifyForm");
  const deletedSecretInput = document.getElementById("deletedSecretInput");

  let deletedVerifyMethod = "";

  btnChooseTheft.addEventListener("click", () => {
    hideBanner(errorBanner);
    choiceView.classList.add("hidden");
    if (theftFlowView) theftFlowView.classList.remove("hidden");
  });

  btnChooseDeleted.addEventListener("click", () => {
    hideBanner(errorBanner);
    choiceView.classList.add("hidden");
    if (deletedFlowView) deletedFlowView.classList.remove("hidden");
  });

  if (theftNewPass) {
    theftNewPass.addEventListener("input", () => {
      theftNewPass.value = theftNewPass.value.replace(/[^A-Za-z0-9@#$_&]/g, "");
    });
  }
  if (theftNewCloudPass) {
    theftNewCloudPass.addEventListener("input", () => {
      theftNewCloudPass.value = theftNewCloudPass.value.replace(/[^A-Za-z0-9@#$_&]/g, "");
    });
  }

  if (theftSendSmsForm) {
    theftSendSmsForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(errorBanner);
      const dict = getDict();
      const email = theftEmail.value.trim().toLowerCase();

      if (!email) {
        showBanner(errorBanner, dict.errRequired || "Email is required.");
        return;
      }

      try {
        const res = await fetch(`${WORKER_URL}/auth/recovery-options`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email })
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success || !data.phone) {
          showBanner(errorBanner, data.error || dict.errAccountNotFound || "Account or phone not found.");
          return;
        }

        try {
          activeSmsConfirmation = await sendFirebaseBrowserSms(data.phone);
        } catch (fbErr) {
          showBanner(errorBanner, fbErr.message || dict.errNetwork || "Failed to send SMS");
          return;
        }

        theftSendSmsForm.classList.add("hidden");
        if (theftCompleteForm) theftCompleteForm.classList.remove("hidden");
        showBanner(successBanner, dict.smsSentSuccess || "SMS code sent to your phone.");
      } catch (err) {
        showBanner(errorBanner, dict.errNetwork || "Network error");
      }
    });
  }

  if (theftCompleteForm) {
    theftCompleteForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(errorBanner);
      hideBanner(successBanner);
      const dict = getDict();

      const email = theftEmail.value.trim().toLowerCase();
      const smsCode = theftSmsCode.value.trim();
      const newPassword = theftNewPass.value;
      const newCloudPassword = theftNewCloudPass.value;

      if (!smsCode || !newPassword || !newCloudPassword) {
        showBanner(errorBanner, dict.errRequired || "All fields required.");
        return;
      }

      if (!isValidPassword(newPassword) || !isValidPassword(newCloudPassword)) {
        showBanner(errorBanner, dict.errPassInvalid || "Invalid password format.");
        return;
      }

      try {
        if (!activeSmsConfirmation) {
          showBanner(errorBanner, dict.errInvalidCode || "Request SMS code first.");
          return;
        }
        const credResult = await activeSmsConfirmation.confirm(smsCode);
        const firebaseIdToken = await credResult.user.getIdToken();

        const res = await fetch(`${WORKER_URL}/auth/recover-theft`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, newPassword, newCloudPassword, firebaseIdToken })
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success) {
          showBanner(errorBanner, data.error || dict.errInvalidCode || "Recovery failed.");
          return;
        }

        theftCompleteForm.classList.add("hidden");
        showBanner(successBanner, dict.successTheftRecovered || "Account recovered and secured!");
      } catch (err) {
        showBanner(errorBanner, err.message || dict.errInvalidCode || "Invalid SMS code.");
      }
    });
  }

  if (deletedLookupForm) {
    deletedLookupForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(errorBanner);
      const dict = getDict();
      const email = deletedEmail.value.trim().toLowerCase();

      if (!email) {
        showBanner(errorBanner, dict.errRequired || "Email is required.");
        return;
      }

      try {
        const res = await fetch(`${WORKER_URL}/auth/recover-deletion-check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email })
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success) {
          showBanner(errorBanner, dict.errNotInTrash || data.error || "Account is not in soft deletion folder.");
          return;
        }

        deletedLookupForm.classList.add("hidden");
        if (deletedMethodsBox) deletedMethodsBox.classList.remove("hidden");
        if (btnDeleted2fa) btnDeleted2fa.classList.toggle("hidden", !(data.has2fa || data.has2FA));
        if (btnDeletedRecoveryEmail) btnDeletedRecoveryEmail.classList.toggle("hidden", !data.hasRecoveryEmail);
        if (btnDeletedPassword) btnDeletedPassword.classList.remove("hidden");
      } catch (err) {
        showBanner(errorBanner, dict.errNetwork || "Network error");
      }
    });
  }

  async function chooseDeletedMethod(method) {
    hideBanner(errorBanner);
    const dict = getDict();
    deletedVerifyMethod = method;
    if (method === "recovery_email") {
      await fetch(`${WORKER_URL}/auth/send-recovery-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: deletedEmail.value.trim().toLowerCase(), method: "recovery_email" })
      }).catch(() => {});
      showBanner(successBanner, dict.recoveryCodeSent || "Code sent to recovery email.");
    }
    if (deletedMethodsBox) deletedMethodsBox.classList.add("hidden");
    if (deletedVerifyForm) deletedVerifyForm.classList.remove("hidden");
  }

  if (btnDeleted2fa) btnDeleted2fa.addEventListener("click", () => chooseDeletedMethod("2fa"));
  if (btnDeletedRecoveryEmail) btnDeletedRecoveryEmail.addEventListener("click", () => chooseDeletedMethod("recovery_email"));
  if (btnDeletedPassword) btnDeletedPassword.addEventListener("click", () => chooseDeletedMethod("password"));

  if (deletedVerifyForm) {
    deletedVerifyForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(errorBanner);
      hideBanner(successBanner);
      const dict = getDict();
      const secret = deletedSecretInput.value.trim();

      if (!secret) {
        showBanner(errorBanner, dict.errRequired || "Verification input required.");
        return;
      }

      try {
        const res = await fetch(`${WORKER_URL}/auth/recover-deletion-confirm`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: deletedEmail.value.trim().toLowerCase(),
            method: deletedVerifyMethod,
            code: secret
          })
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.success) {
          showBanner(errorBanner, data.error || dict.errInvalidCode || "Invalid credentials.");
          return;
        }

        deletedVerifyForm.classList.add("hidden");
        showBanner(successBanner, dict.successDeletedRecovered || "Account restored successfully!");
      } catch (err) {
        showBanner(errorBanner, dict.errNetwork || "Network error");
      }
    });
  }
}

function initReviewAccountPage() {
  const reviewForm = document.getElementById("reviewForm");
  if (!reviewForm) return;

  const reviewEmail = document.getElementById("reviewEmail");
  const btnSubmitReview = document.getElementById("btnSubmitReview");
  const errorBanner = document.getElementById("reviewError");
  const successBanner = document.getElementById("reviewSuccess");

  reviewForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errorBanner);
    hideBanner(successBanner);
    const dict = getDict();
    const email = reviewEmail.value.trim().toLowerCase();

    if (!email) {
      showBanner(errorBanner, dict.errRequired || "Email is required.");
      return;
    }

    if (btnSubmitReview) btnSubmitReview.disabled = true;

    try {
      const res = await fetch(`${WORKER_URL}/auth/request-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        showBanner(errorBanner, data.error || dict.errAccountNotFound || "Account not found.");
        return;
      }

      reviewForm.reset();
      showBanner(successBanner, dict.successReviewSubmitted || "Review request sent to developer.");
    } catch (err) {
      showBanner(errorBanner, dict.errNetwork || "Network error");
    } finally {
      if (btnSubmitReview) btnSubmitReview.disabled = false;
    }
  });
}

function initTransferOwnershipPage() {
  const initForm = document.getElementById("transferInitForm");
  if (!initForm) return;

  const emailInput = document.getElementById("transferEmail");
  const newPhoneInput = document.getElementById("transferNewPhone");
  const verifyForm = document.getElementById("transferVerifyForm");
  const oldCodeInput = document.getElementById("oldOwnerSmsCode");
  const newCodeInput = document.getElementById("newOwnerSmsCode");
  const btnStart = document.getElementById("btnStartTransfer");
  const btnConfirm = document.getElementById("btnConfirmTransfer");
  const errorBanner = document.getElementById("transferError");
  const successBanner = document.getElementById("transferSuccess");

  let targetEmail = "";
  let cleanNewPhone = "";

  initForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner(errorBanner);
    hideBanner(successBanner);
    const dict = getDict();

    targetEmail = emailInput.value.trim().toLowerCase();
    cleanNewPhone = normalizePhone(newPhoneInput.value);

    if (!targetEmail || !cleanNewPhone) {
      showBanner(errorBanner, dict.errRequired || "All fields are required.");
      return;
    }

    if (!/^\+[0-9]{8,15}$/.test(cleanNewPhone)) {
      showBanner(errorBanner, dict.errPhoneInvalid || "Enter valid international phone number.");
      return;
    }

    if (btnStart) btnStart.disabled = true;

    try {
      const res = await fetch(`${WORKER_URL}/auth/transfer-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: targetEmail, newPhone: cleanNewPhone })
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        if (data.code === "SMS_LIMIT") {
          const msg = (dict.errTransferQuotaExhausted || "Unavailable today. Return after {time}").replace(
            "{time}",
            formatRemainingTime(data.msUntilReset || 3600000)
          );
          showBanner(errorBanner, msg);
        } else if (data.code === "PHONE_IN_USE") {
          showBanner(errorBanner, dict.errTransferNewPhoneUsed || "Phone number already used in another account.");
        } else {
          showBanner(errorBanner, data.error || dict.errAccountNotFound || "Account not found.");
        }
        return;
      }

      try {
        activeOldOwnerConfirmation = await sendFirebaseBrowserSms(data.oldPhone);
        activeNewOwnerConfirmation = await sendFirebaseBrowserSms(cleanNewPhone);
      } catch (fbErr) {
        showBanner(errorBanner, fbErr.message || dict.errNetwork || "Failed to send SMS.");
        return;
      }

      initForm.classList.add("hidden");
      if (verifyForm) verifyForm.classList.remove("hidden");
      showBanner(successBanner, dict.transferCodesSent || "SMS codes sent to old and new numbers.");
    } catch (err) {
      showBanner(errorBanner, dict.errNetwork || "Network error");
    } finally {
      if (btnStart) btnStart.disabled = false;
    }
  });

  if (verifyForm) {
    verifyForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideBanner(errorBanner);
      hideBanner(successBanner);
      const dict = getDict();

      const oldCode = oldCodeInput.value.trim();
      const newCode = newCodeInput.value.trim();

      if (!oldCode || !newCode) {
        showBanner(errorBanner, dict.errRequired || "Both verification codes are required.");
        return;
      }

      if (btnConfirm) btnConfirm.disabled = true;

      try {
        if (!activeOldOwnerConfirmation || !activeNewOwnerConfirmation) {
          showBanner(errorBanner, dict.errInvalidCode || "Request SMS codes first.");
          return;
        }

        const oldCred = await activeOldOwnerConfirmation.confirm(oldCode);
        const oldIdToken = await oldCred.user.getIdToken();

        const newCred = await activeNewOwnerConfirmation.confirm(newCode);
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

        if (!res.ok || !data.success) {
          showBanner(errorBanner, data.error || dict.errInvalidCode || "Transfer failed.");
          return;
        }

        verifyForm.classList.add("hidden");
        showBanner(successBanner, dict.successTransferComplete || "Account ownership transferred!");
      } catch (err) {
        showBanner(errorBanner, err.message || dict.errInvalidCode || "Invalid SMS codes.");
      } finally {
        if (btnConfirm) btnConfirm.disabled = false;
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  fetch(WORKER_URL, { method: "GET" }).catch(() => {});
  initLanguageSwitcher();
  initSignupPage();
  initForgotPasswordPage();
  initDeleteAccountPage();
  initRecoverAccountPage();
  initReviewAccountPage();
  initTransferOwnershipPage();
});
