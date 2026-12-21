const view = document.getElementById("view");
const liveRegion = document.getElementById("live-region");
const statePreview = document.getElementById("state-preview");
const stepIndicators = [...document.querySelectorAll(".step")];
const signSample = document.getElementById("sign-sample");
const technicalOutput = document.getElementById("technical-output");

let step = 1;
let accountName = "";
let deviceLabel = "";
let credentialId = null;
let accountAddress = "";

const escapeHtml = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function toHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function setStep(nextStep) {
  step = nextStep;
  stepIndicators.forEach((indicator, index) => {
    indicator.classList.toggle("active", index < step);
  });
  render();
}

function announce(message) {
  liveRegion.textContent = "";
  window.setTimeout(() => {
    liveRegion.textContent = message;
  }, 0);
}

function render() {
  if (step === 1) {
    view.innerHTML = `
      <h1>Make your account yours</h1>
      <p>Use your device's Face ID, Touch ID, or security key. No seed phrase to save.</p>
      <label for="account-name">Account name</label>
      <input id="account-name" maxlength="40" value="${escapeHtml(accountName)}"
        placeholder="e.g. My Everyday Account" autocomplete="off" />
      <div class="notice">
        Before you continue, your device will ask you to confirm with Face ID, Touch ID,
        or your security key.
      </div>
      <button id="create-passkey">Create my passkey</button>
    `;
    document.getElementById("account-name").addEventListener("input", (event) => {
      accountName = event.target.value;
    });
    document.getElementById("create-passkey").addEventListener("click", createPasskey);
    return;
  }

  if (step === 2) {
    view.innerHTML = `
      <h1>Your account is ready</h1>
      <p>Give this device a name so you can recognize it later.</p>
      <label for="device-label">This device</label>
      <input id="device-label" maxlength="40" value="${escapeHtml(deviceLabel)}"
        placeholder="e.g. Alex's iPhone" autocomplete="off" />
      <div class="address-card">
        <span>Your smart account</span>
        <code>${escapeHtml(accountAddress)}</code>
      </div>
      <div class="sync"><span class="sync-dot"></span> Passkeys can sync through your device password manager</div>
      <button id="continue-security">Continue to account security</button>
    `;
    document.getElementById("device-label").addEventListener("input", (event) => {
      deviceLabel = event.target.value;
    });
    document.getElementById("continue-security").addEventListener("click", () => {
      deviceLabel = document.getElementById("device-label").value.trim() || "This device";
      setStep(3);
    });
    return;
  }

  view.innerHTML = `
    <h1>Protect your account</h1>
    <p>A second passkey or recovery guardian makes it easier to get back in if you lose this device.</p>
    <div class="security-card">
      <strong>Account Security Score: 60%</strong>
      Your first passkey is active. Add a backup to reach 100%.
    </div>
    <button id="add-backup">Add a second passkey</button>
    <button id="add-guardian" class="secondary">Add a recovery guardian</button>
    <button id="later" class="secondary">Remind me later</button>
  `;
  document.getElementById("add-backup").addEventListener("click", () => {
    showSuccess("Second passkey setup is ready to begin.");
  });
  document.getElementById("add-guardian").addEventListener("click", () => {
    showSuccess("Recovery guardian setup is ready to begin.");
  });
  document.getElementById("later").addEventListener("click", () => {
    showSuccess("We will keep this reminder in your account checklist.");
  });
}

function showError(title, message, retryLabel = "Try again") {
  view.innerHTML = `
    <div class="notice error">
      <strong>${escapeHtml(title)}</strong>
      ${escapeHtml(message)}
    </div>
    <button id="retry">${escapeHtml(retryLabel)}</button>
    <button id="back" class="secondary">Back to account setup</button>
  `;
  document.getElementById("retry").addEventListener("click", () => {
    statePreview.value = "";
    setStep(1);
  });
  document.getElementById("back").addEventListener("click", () => setStep(1));
  announce(`${title}. ${message}`);
}

function showSuccess(message) {
  view.innerHTML = `
    <h1>You're all set</h1>
    <p>${escapeHtml(message)}</p>
    <button id="review">Review account security</button>
  `;
  document.getElementById("review").addEventListener("click", () => setStep(3));
  announce(message);
}

async function createPasskey() {
  const nameInput = document.getElementById("account-name");
  accountName = nameInput.value.trim();
  if (!accountName) {
    nameInput.setAttribute("aria-invalid", "true");
    announce("Enter an account name.");
    nameInput.focus();
    return;
  }

  if (!navigator.onLine) {
    showError("You're offline", "Reconnect to the internet, then try again.", "Try when online");
    return;
  }

  if (!window.isSecureContext || !navigator.credentials?.create) {
    showError(
      "This browser can't create a passkey here",
      "Use a supported browser on a secure page, or open this setup from a trusted device."
    );
    return;
  }

  const button = document.getElementById("create-passkey");
  button.disabled = true;
  button.textContent = "Waiting for your device...";

  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "Latch Smart Account" },
        user: {
          id: userId,
          name: `${accountName.toLowerCase().replace(/\s+/g, "-")}@latch.local`,
          displayName: accountName,
        },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "required",
        },
      },
    });

    credentialId = credential.rawId;
    accountAddress = await createDemoAddress(credentialId);
    signSample.disabled = false;
    technicalOutput.textContent = "Passkey created. Sample signing is ready.";
    setStep(2);
  } catch (error) {
    if (error.name === "InvalidStateError") {
      showError(
        "A passkey already exists",
        "This device already has a passkey for this account. Use it or choose another device."
      );
    } else if (error.name === "NotAllowedError") {
      showError(
        "You cancelled the prompt",
        "Nothing was created. You can try again whenever you're ready."
      );
    } else {
      showError(
        "We couldn't create your passkey",
        "Check that your browser is up to date and try again."
      );
    }

  }
}

signSample.addEventListener("click", async () => {
  if (!credentialId) {
    technicalOutput.textContent = "Create a passkey first.";
    return;
  }

  signSample.disabled = true;
  technicalOutput.textContent = "Waiting for your device...";

  try {
    const authHash = crypto.getRandomValues(new Uint8Array(32));
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: authHash,
        allowCredentials: [{ id: credentialId, type: "public-key" }],
        userVerification: "required",
      },
    });
    const response = assertion.response;
    technicalOutput.textContent = JSON.stringify(
      {
        status: "signed",
        authHashHex: toHex(authHash),
        authenticatorDataHex: toHex(response.authenticatorData),
        clientDataJSON: new TextDecoder().decode(response.clientDataJSON),
        derSignatureHex: toHex(response.signature),
      },
      null,
      2
    );
  } catch (error) {
    technicalOutput.textContent = `Signing error: ${error.message}`;
  } finally {
    signSample.disabled = false;
  }
});

async function createDemoAddress(rawId) {
  const digest = await crypto.subtle.digest("SHA-256", rawId);
  const bytes = [...new Uint8Array(digest)];
  const suffix = bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 55);
  return `C${suffix}`;
}

statePreview.addEventListener("change", () => {
  const preview = statePreview.value;
  if (!preview) {
    setStep(1);
  } else if (preview === "cancelled") {
    showError("You cancelled the prompt", "Nothing was created. You can try again whenever you're ready.");
  } else if (preview === "unsupported") {
    showError(
      "This browser can't create a passkey here",
      "Use a supported browser on a secure page, or open this setup from a trusted device."
    );
  } else if (preview === "duplicate") {
    showError(
      "A passkey already exists",
      "This device already has a passkey for this account. Use it or choose another device."
    );
  } else {
    showError("You're offline", "Reconnect to the internet, then try again.", "Try when online");
  }
});

render();
