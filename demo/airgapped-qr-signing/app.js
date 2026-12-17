(() => {
  const EXPECTED_NETWORK = "Stellar Testnet";
  const AUTHORIZED_SIGNER = {
    alias: "Treasury Cold Key #1",
    scheme: "Ed25519",
    publicKey: "0x7ec21a870fd7aa6458fff6105fb67db526b54187424eb7687c778be9c5e97ade",
  };

  const state = {
    step: 1,
    multiPart: true,
    density: "Standard",
    frameIndex: 0,
    totalFrames: 3,
    scannedFrames: 0,
    torch: false,
    cameraFacing: "environment",
    remainingSeconds: 14 * 60 + 30, // 14m 30s
  };

  const $ = (id) => document.getElementById(id);

  function setStep(step) {
    state.step = step;
    [1, 2, 3].forEach((n) => {
      $(`step${n}`).classList.toggle("hidden", n !== step);
      const pill = document.querySelector(`.step-pill[data-step="${n}"]`);
      pill.classList.toggle("active", n === step);
      pill.classList.toggle("done", n < step);
    });
  }

  // Deterministic high-contrast QR matrix mockup on #FFFFFF canvas
  function drawQrMockup() {
    const canvas = $("qrCanvas");
    const ctx = canvas.getContext("2d");
    const size = canvas.width;
    const modules = state.density === "Dense" ? 29 : 21;
    const cell = Math.floor(size / modules);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#000000";

    const seed = (state.frameIndex + 1) * (state.density === "Dense" ? 31 : 17);
    for (let r = 0; r < modules; r++) {
      for (let c = 0; c < modules; c++) {
        const inFinder =
          (r < 7 && c < 7) ||
          (r < 7 && c >= modules - 7) ||
          (r >= modules - 7 && c < 7);
        const on = inFinder
          ? r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4) ||
            (r >= modules - 7 && (r === modules - 7 || r === modules - 1 || c === 0 || c === 6 || (r >= modules - 5 && r <= modules - 3 && c >= 2 && c <= 4))) ||
            (c >= modules - 7 && (c === modules - 7 || c === modules - 1 || r === 0 || r === 6 || (c >= modules - 5 && c <= modules - 3 && r >= 2 && r <= 4)))
          : ((r * 13 + c * 7 + seed) % 3 === 0);
        if (on) ctx.fillRect(c * cell, r * cell, cell, cell);
      }
    }

    const total = state.multiPart ? state.totalFrames : 1;
    const current = state.multiPart ? state.frameIndex + 1 : 1;
    $("qrFrameLabel").textContent = `Frame ${current} of ${total} • ${state.density}`;
    $("exportProgress").style.width = `${Math.round((current / total) * 100)}%`;
  }

  function updateCountdown() {
    const bar = $("expiryBar");
    const label = $("expiryCountdown");
    if (state.remainingSeconds <= 0) {
      bar.className = "expiry-bar expired";
      label.textContent = "Expired — regenerate payload";
      return;
    }
    const m = Math.floor(state.remainingSeconds / 60);
    const s = state.remainingSeconds % 60;
    label.textContent = `Valid for ${m}m ${String(s).padStart(2, "0")}s`;
    bar.className = state.remainingSeconds <= 120 ? "expiry-bar warn" : "expiry-bar";
  }

  function renderVerification({ ok, signerKey, alias, network, reason }) {
    setStep(3);
    const el = $("verifyResult");
    if (ok) {
      el.innerHTML = `
        <div class="alert success">
          <strong>✓ Cryptographic Signature Verified</strong>
          <div class="kv">
            <span class="k">Signer Alias</span><span class="v">${alias}</span>
            <span class="k">Verifier</span><span class="v">${AUTHORIZED_SIGNER.scheme} (32-byte key)</span>
            <span class="k">Public Key</span><span class="v">${signerKey}</span>
            <span class="k">Network</span><span class="v">${network}</span>
          </div>
        </div>`;
    } else {
      el.innerHTML = `
        <div class="alert error">
          <strong>✕ Verification Failed</strong>
          <p style="margin: 8px 0 0;">${reason}</p>
          <div class="kv">
            <span class="k">Expected Key</span><span class="v">${AUTHORIZED_SIGNER.publicKey}</span>
            <span class="k">Received Key</span><span class="v">${signerKey || "N/A"}</span>
            <span class="k">Network</span><span class="v">${network || EXPECTED_NETWORK}</span>
          </div>
        </div>`;
    }
  }

  // Theme & Reset
  $("themeToggle").onclick = () => {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  };
  $("resetCeremony").onclick = () => {
    state.remainingSeconds = 14 * 60 + 30;
    state.scannedFrames = 0;
    $("scanProgressText").textContent = `Scanned 0 of ${state.totalFrames} frames`;
    updateCountdown();
    setStep(1);
  };

  // Step 1 controls
  $("modeSingle").onclick = () => {
    state.multiPart = false;
    $("modeSingle").classList.add("active");
    $("modeMulti").classList.remove("active");
    drawQrMockup();
  };
  $("modeMulti").onclick = () => {
    state.multiPart = true;
    $("modeMulti").classList.add("active");
    $("modeSingle").classList.remove("active");
    drawQrMockup();
  };
  $("densityStandard").onclick = () => {
    state.density = "Standard";
    $("densityStandard").classList.add("active");
    $("densityDense").classList.remove("active");
    drawQrMockup();
  };
  $("densityDense").onclick = () => {
    state.density = "Dense";
    $("densityDense").classList.add("active");
    $("densityStandard").classList.remove("active");
    drawQrMockup();
  };
  $("toStep2").onclick = () => setStep(2);

  // Step 2 tabs & camera simulation
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll("[data-tab]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      ["camera", "file", "hex"].forEach((t) =>
        $(`tab-${t}`).classList.toggle("hidden", t !== btn.dataset.tab)
      );
    };
  });

  $("simScanFrame").onclick = () => {
    const target = state.multiPart ? state.totalFrames : 1;
    state.scannedFrames = Math.min(target, state.scannedFrames + 1);
    $("scanProgressText").textContent = `Scanned ${state.scannedFrames} of ${target} frames`;
    if (state.scannedFrames >= target) {
      renderVerification({
        ok: state.remainingSeconds > 0,
        signerKey: AUTHORIZED_SIGNER.publicKey,
        alias: AUTHORIZED_SIGNER.alias,
        network: EXPECTED_NETWORK,
        reason: "Signature expired before verification. Regenerate payload and re-sign.",
      });
    }
  };

  $("toggleTorch").onclick = () => {
    state.torch = !state.torch;
    $("toggleTorch").textContent = `Torch: ${state.torch ? "On" : "Off"}`;
  };
  $("switchCamera").onclick = () => {
    state.cameraFacing = state.cameraFacing === "environment" ? "user" : "environment";
    $("switchCamera").textContent = `Camera: ${state.cameraFacing}`;
  };
  $("simCamDenied").onclick = () => {
    $("cameraStatus").innerHTML =
      `<strong style="color:#ef4444">Camera permission denied.</strong><br/>Use "Upload .json File" or "Paste Signature Hex" above.`;
  };

  $("jsonFileInput").onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const ok = data.publicKey === AUTHORIZED_SIGNER.publicKey && data.network === EXPECTED_NETWORK;
      renderVerification({
        ok,
        signerKey: data.publicKey,
        alias: data.alias || "Uploaded JSON Signer",
        network: data.network,
        reason: data.network !== EXPECTED_NETWORK
          ? `Wrong network: signed for "${data.network}", expected "${EXPECTED_NETWORK}".`
          : "Wrong signer key: signature does not match authorized account key.",
      });
    } catch {
      renderVerification({ ok: false, reason: "Invalid JSON file format." });
    }
  };

  $("submitHex").onclick = () => {
    const raw = $("hexInput").value.trim().replace(/^0x/, "");
    const validHex = /^[0-9a-fA-F]{128}$/.test(raw);
    renderVerification({
      ok: validHex && state.remainingSeconds > 0,
      signerKey: AUTHORIZED_SIGNER.publicKey,
      alias: AUTHORIZED_SIGNER.alias,
      network: EXPECTED_NETWORK,
      reason: validHex
        ? "Signature expired before verification."
        : "Expected 128 hex characters (64-byte Ed25519 or P-256 compact signature).",
    });
  };

  // Step 3 diagnostic test buttons
  $("testValid").onclick = () =>
    renderVerification({
      ok: true,
      signerKey: AUTHORIZED_SIGNER.publicKey,
      alias: AUTHORIZED_SIGNER.alias,
      network: EXPECTED_NETWORK,
    });
  $("testWrongKey").onclick = () =>
    renderVerification({
      ok: false,
      signerKey: "0xdeadbeef0000000000000000000000000000000000000000000000000000cafe",
      network: EXPECTED_NETWORK,
      reason: "Wrong signer key: scanned QR was signed by an unauthorized key.",
    });
  $("testWrongNet").onclick = () =>
    renderVerification({
      ok: false,
      signerKey: AUTHORIZED_SIGNER.publicKey,
      network: "Stellar Mainnet",
      reason: `Network mismatch: signed for "Stellar Mainnet", expected "${EXPECTED_NETWORK}".`,
    });
  $("backToStep2").onclick = () => setStep(2);

  document.querySelectorAll(".step-pill").forEach((pill) => {
    pill.onclick = () => setStep(Number(pill.dataset.step));
  });

  // Animate multi-part QR & tick expiration
  setInterval(() => {
    if (state.step === 1 && state.multiPart) {
      state.frameIndex = (state.frameIndex + 1) % state.totalFrames;
      drawQrMockup();
    }
  }, 900);

  setInterval(() => {
    if (state.remainingSeconds > 0) state.remainingSeconds -= 1;
    updateCountdown();
  }, 1000);

  drawQrMockup();
  updateCountdown();
})();
