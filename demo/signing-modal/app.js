const scenarios = {
  transfer: {
    network: "Mainnet",
    accountName: "Everyday account",
    accountAddress: "GABC...7XQ",
    signingMethod: "Passkey",
    mode: "single",
    modeLabel: "Immediate execution",
    impact: [{ type: "negative", text: "-100.00 USDC" }],
    actions: [{
      title: "Send 100.00 USDC to Sofia",
      contract: "USDC",
      verified: true,
      detail: "The USDC contract will send 100.00 USDC from your account to Sofia.",
    }],
    risk: {
      level: "safe",
      title: "Routine transfer",
      text: "This request moves assets only. It does not change account controls.",
    },
    confirmLabel: "Approve",
    waitingLabel: "Waiting for Face ID...",
    rawXdr: "AAAAAgAAA...simple-transfer",
    authHash: "4f3b...a91d",
  },
  swap: {
    network: "Testnet",
    accountName: "DeFi account",
    accountAddress: "GDEF...2MK",
    signingMethod: "Passkey",
    mode: "single",
    modeLabel: "Immediate execution",
    impact: [
      { type: "negative", text: "-100.00 USDC" },
      { type: "positive", text: "+412.50 XLM" },
      { type: "negative", text: "-0.05 USDC gasless fee" },
    ],
    actions: [{
      title: "Use Fee Forwarder to swap 100 USDC",
      contract: "Fee Forwarder",
      verified: true,
      detail: "The forwarder will approve the token and then call the selected swap.",
      children: [
        {
          title: "Approve 100 USDC for this swap",
          contract: "USDC",
          verified: true,
          detail: "This approval is limited to the 100 USDC requested by this transaction.",
        },
        {
          title: "Swap 100 USDC for at least 412.50 XLM",
          contract: "DeFi Swap",
          verified: false,
          detail: "This target contract is not in your verified list. Check its address before approving.",
        },
      ],
    }],
    risk: {
      level: "safe",
      title: "Sponsored fee",
      text: "A fee forwarder pays the network fee. The maximum fee shown here is 0.05 USDC.",
    },
    confirmLabel: "Approve swap",
    waitingLabel: "Waiting for Face ID...",
    rawXdr: "AAAAAgAAA...gasless-swap",
    authHash: "9ab1...34cf",
  },
  batch: {
    network: "Mainnet",
    accountName: "Payroll account",
    accountAddress: "GHIJ...9PL",
    signingMethod: "Hardware wallet",
    mode: "multisig",
    modeLabel: "Partial signature",
    impact: [{ type: "negative", text: "-5,000.00 USDC" }],
    actions: [{
      title: "Send 5 payroll transfers",
      contract: "USDC",
      verified: true,
      detail: "Five separate recipients will receive 1,000 USDC each.",
      children: [
        { title: "Send 1,000 USDC to Payroll 1", contract: "USDC", verified: true, detail: "Recipient 1" },
        { title: "Send 1,000 USDC to Payroll 2", contract: "USDC", verified: true, detail: "Recipient 2" },
        { title: "Send 1,000 USDC to Payroll 3", contract: "USDC", verified: true, detail: "Recipient 3" },
        { title: "Send 1,000 USDC to Payroll 4", contract: "USDC", verified: true, detail: "Recipient 4" },
        { title: "Send 1,000 USDC to Payroll 5", contract: "USDC", verified: true, detail: "Recipient 5" },
      ],
    }],
    risk: {
      level: "safe",
      title: "2 of 3 signatures required",
      text: "Submitting your signature does not execute the batch. It waits for one more approval.",
    },
    confirmLabel: "Submit my signature",
    waitingLabel: "Waiting for hardware wallet...",
    rawXdr: "AAAAAgAAA...batch-payroll",
    authHash: "cc17...58e2",
  },
  upgrade: {
    network: "Mainnet",
    accountName: "Treasury account",
    accountAddress: "GKLM...4RT",
    signingMethod: "Passkey",
    mode: "single",
    modeLabel: "Immediate execution",
    impact: [{ type: "neutral", text: "No asset movement" }],
    actions: [{
      title: "Upgrade this account's code",
      contract: "Smart Account",
      verified: true,
      detail: "This replaces the account's current code with a new version.",
      children: [
        {
          title: "Remove old recovery signer",
          contract: "Smart Account",
          verified: true,
          detail: "The old signer will no longer be able to approve transactions.",
        },
        {
          title: "Set approval threshold to 2",
          contract: "Smart Account",
          verified: true,
          detail: "Two approved signatures will be required for future requests.",
        },
      ],
    }],
    risk: {
      level: "danger",
      title: "Dangerous account change",
      text: "This request changes who can approve transactions and how the account works. It is not a routine transfer.",
    },
    confirmLabel: "Approve account change",
    waitingLabel: "Waiting for Face ID...",
    rawXdr: "AAAAAgAAA...self-upgrade",
    authHash: "f812...0bd3",
  },
};

const scenarioSelect = document.getElementById("scenario-select");
const networkBadge = document.getElementById("network-badge");
const executionMode = document.getElementById("execution-mode");
const accountName = document.getElementById("account-name");
const accountAddress = document.getElementById("account-address");
const signingMethod = document.getElementById("signing-method");
const netImpact = document.getElementById("net-impact");
const actionTree = document.getElementById("action-tree");
const riskZone = document.getElementById("risk-zone");
const riskContent = document.getElementById("risk-content");
const expiryTimer = document.getElementById("expiry-timer");
const rawXdr = document.getElementById("raw-xdr");
const authHash = document.getElementById("auth-hash");
const signingStatus = document.getElementById("signing-status");
const confirmButton = document.getElementById("confirm-button");
const rejectButton = document.getElementById("reject-button");

let currentScenario = scenarios.transfer;
let expiresAt = Date.now() + 5 * 60 * 1000;

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderAction(action, nested = false) {
  const children = action.children
    ? `<div class="action-children">${action.children.map((child) => renderAction(child, true)).join("")}</div>`
    : "";
  const badgeClass = action.verified ? "contract-badge" : "contract-badge unverified";
  const badgeText = action.verified ? "Verified contract" : "Unverified contract";

  return `
    <details class="action-card${nested ? " nested" : ""}">
      <summary>
        <span class="action-label">
          <span class="action-title">${escapeHtml(action.title)}</span>
          <span class="contract-name">${escapeHtml(action.contract)}</span>
        </span>
        <span class="${badgeClass}">${badgeText}</span>
      </summary>
      <p class="action-detail">${escapeHtml(action.detail)}</p>
      ${children}
    </details>
  `;
}

function renderScenario() {
  currentScenario = scenarios[scenarioSelect.value];
  expiresAt = Date.now() + 5 * 60 * 1000;

  networkBadge.textContent = currentScenario.network;
  networkBadge.classList.toggle("testnet", currentScenario.network === "Testnet");
  executionMode.textContent = currentScenario.modeLabel;
  executionMode.classList.toggle("multisig", currentScenario.mode === "multisig");
  accountName.textContent = currentScenario.accountName;
  accountAddress.textContent = currentScenario.accountAddress;
  signingMethod.textContent = currentScenario.signingMethod;

  netImpact.innerHTML = currentScenario.impact
    .map((item) => `<span class="impact-pill ${item.type}">${escapeHtml(item.text)}</span>`)
    .join("");
  actionTree.innerHTML = currentScenario.actions.map((action) => renderAction(action)).join("");

  const danger = currentScenario.risk.level === "danger";
  riskZone.classList.toggle("danger", danger);
  riskContent.innerHTML = `
    <div class="risk-callout${danger ? " danger" : ""}">
      <strong>${escapeHtml(currentScenario.risk.title)}</strong>
      ${escapeHtml(currentScenario.risk.text)}
    </div>
  `;

  rawXdr.textContent = currentScenario.rawXdr;
  authHash.textContent = currentScenario.authHash;
  confirmButton.textContent = currentScenario.confirmLabel;
  confirmButton.disabled = false;
  rejectButton.disabled = false;
  signingStatus.textContent = "";
  signingStatus.className = "signing-status";
  updateTimer();
}

function updateTimer() {
  const remaining = Math.max(0, expiresAt - Date.now());
  const minutes = Math.floor(remaining / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000);
  expiryTimer.textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function beginSigning() {
  confirmButton.disabled = true;
  rejectButton.disabled = true;
  confirmButton.textContent = currentScenario.waitingLabel;
  signingStatus.className = "signing-status waiting";
  signingStatus.textContent = currentScenario.waitingLabel;

  window.setTimeout(() => {
    signingStatus.className = "signing-status";
    signingStatus.textContent =
      currentScenario.mode === "multisig"
        ? "Your signature was submitted. The request is waiting for another approval."
        : "Approval ready. The transaction can now be submitted.";
    confirmButton.textContent = currentScenario.confirmLabel;
    confirmButton.disabled = false;
    rejectButton.disabled = false;
  }, 1400);
}

scenarioSelect.addEventListener("change", renderScenario);
confirmButton.addEventListener("click", beginSigning);
rejectButton.addEventListener("click", () => {
  signingStatus.className = "signing-status";
  signingStatus.textContent = "Request rejected. Nothing was submitted.";
});

window.setInterval(updateTimer, 1000);
renderScenario();
