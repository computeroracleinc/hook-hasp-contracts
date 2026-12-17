# Usability Testing Protocol & Heuristic Evaluation Rubric

**Scope:** Hook-Hasp Studio prototypes and releases (smart account onboarding, gasless payments, spending limits, session keys, multisig, and signer-rotation security).  
**Session Duration:** 45 minutes per participant.  
**Target Benchmarks:** `>= 85%` unassisted task completion rate, `< 10%` critical error rate, `>= 4.0 / 5.0` average confidence rating, and `>= 75` System Usability Scale (SUS) score.

---

## 1. Pre-Session Screening Criteria

Recruit **6–10 participants** per test cycle, split evenly:
- **50% Web3 Newcomers:** Have never used a self-custody crypto wallet, Soroban, or Stellar XDR; comfortable with modern mobile/web fintech apps (e.g., Apple Pay, Revolut, Venmo).
- **50% Existing Stellar / DeFi Users:** Have used at least one Stellar wallet or EVM/DeFi dApp in the past 6 months.

**Exclusion Criteria:** Contributors to `hook-hasp-contracts` or anyone who has seen the prototype in the last 30 days.

---

## 2. 45-Minute Facilitator Guide & Session Timeline

| Block | Duration | Activity |
| :--- | :--- | :--- |
| **1. Welcome & Consent** | 5 min | Explain think-aloud protocol, confirm screen/audio recording consent, and emphasize that *the product is being tested, not the user*. |
| **2. Warm-up** | 3 min | Ask 2–3 baseline questions about how they currently pay online or manage account security (e.g., FaceID/TouchID, 2FA). |
| **3. Core Tasks (1–6)** | 27 min | ~4.5 min average per task. Moderator reads scenario, observes silently, and logs metrics. |
| **4. SUS Questionnaire** | 5 min | Participant completes the 10-item System Usability Scale independently. |
| **5. Debrief** | 5 min | Ask open-ended follow-ups on the most confusing or reassuring moments. |

### Non-Leading Moderator Prompts
- *"What are you looking at right now, and what do you expect to happen if you click that?"*
- *"Can you tell me what you think that message means in your own words?"*
- *"If you were doing this at home without me here, what would you do next?"*
- **Avoid:** *"Click the Sign button"*, *"That's the fee forwarder"*, or *"You need to approve the policy first."*

---

## 3. Task Benchmark Matrix & 6-Task Script

Log **Time-on-Task (sec)**, **Completion** (`Unassisted` / `Assisted` / `Failed`), **Errors** (wrong clicks, dead-ends, or misunderstanding), and **Confidence (1–5)** for each task.

| # | Task Scenario (Read Aloud to Participant) | Target Time | Target Completion | Key Success Criteria |
| :--- | :--- | :--- | :--- | :--- |
| **1** | **"Set up a new account using your device's passkey (FaceID/TouchID/PIN) and copy your receive address so a friend can send you funds."** | `<= 90s` | `>= 95%` | Passkey created without seed-phrase confusion; receive address copied to clipboard. |
| **2** | **"Send $10 USDC to `@alex` (or the test recipient). Notice you have $0 XLM in this account."** | `<= 120s` | `>= 85%` | Participant completes gasless transfer via fee forwarder without stalling on "0 XLM". |
| **3** | **"Set a daily spending limit of $100, then try sending $150 to see what happens."** | `<= 150s` | `>= 85%` | Limit configured; $150 attempt is blocked with a clear, non-jargon explanation. |
| **4** | **"Connect to the demo dApp, grant it a 1-hour session key, and then revoke that permission immediately."** | `<= 120s` | `>= 85%` | Session key minted with 1h expiry and visibly revoked in the active sessions list. |
| **5** | **"Your teammate started a 2-of-3 multisig transfer. Find the pending proposal and add your approval."** | `<= 120s` | `>= 85%` | Participant locates pending proposal, reviews details, and co-signs with passkey. |
| **6** | **"Check your account activity. If you see a signer rotation you didn't request, cancel it."** | `<= 90s` | `>= 90%` | Participant identifies the unauthorized pending signer rotation and cancels it. |

---

## 4. System Usability Scale (SUS) Scoring Worksheet

Rate each statement from **1 (Strongly Disagree)** to **5 (Strongly Agree)**:

1. I think that I would like to use this system frequently.
2. I found the system unnecessarily complex.
3. I thought the system was easy to use.
4. I think that I would need the support of a technical person to be able to use this system.
5. I found the various functions in this system were well integrated.
6. I thought there was too much inconsistency in this system.
7. I would imagine that most people would learn to use this system very quickly.
8. I found the system very cumbersome to use.
9. I felt very confident using the system.
10. I needed to learn a lot of things before I could get going with this system.

**Scoring Formula:**
- Odd items (1, 3, 5, 7, 9): `score - 1`
- Even items (2, 4, 6, 8, 10): `5 - score`
- **Total SUS Score** = `(Sum of adjusted scores) * 2.5` (Range: 0–100; **Target: `>= 75`**).

---

## 5. Nielsen Heuristic Evaluation Rubric

Evaluators score each heuristic **0 (No problem)** to **4 (Usability catastrophe)** after reviewing the prototype:

| Heuristic | Passkey / Smart Account Focus | Severity (0–4) | Notes |
| :--- | :--- | :--- | :--- |
| **1. Visibility of system status** | Clear states for passkey signing, gasless relay, and pending multisig/timelocks. | | |
| **2. Match between system & real world** | Plain fintech language ("Daily limit", "Gasless") instead of raw XDR/Soroban terms. | | |
| **3. User control & freedom** | Easy cancellation of pending signer rotations and immediate session-key revocation. | | |
| **4. Consistency & standards** | Uniform action labels, address formatting, and confirmation modals. | | |
| **5. Error prevention** | Guardrails before irreversible actions (e.g., removing the last signer). | | |
| **6. Recognition rather than recall** | Active session keys, limits, and pending proposals are visible without digging. | | |
| **7. Flexibility & efficiency of use** | Fast passkey re-auth for frequent actions; clear shortcuts for power users. | | |
| **8. Aesthetic & minimalist design** | No developer-only hashes/raw calldata exposed by default. | | |
| **9. Help users recognize & recover from errors** | Actionable error messages (e.g., "$150 exceeds your $100 daily limit") instead of contract error codes. | | |
| **10. Help & documentation** | Concise inline tooltips for concepts like session keys and 2-of-3 multisig. | | |

---

## 6. Severity-Ranked Issue-Logging Template

Log every usability finding below and open a corresponding GitHub issue using `.github/ISSUE_TEMPLATE/bug_report.yml` (or `feature_request.yml`) with the `ui/ux` label.

| Finding ID | Severity (`P0`–`P3`) | Task # / Heuristic | Observed Behavior & User Quote | Impacted Cohort | GitHub Issue |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `UX-001` | `P1` | Task 2 / H2 | *Example: User hesitated at "Fee Forwarder" label, thought it cost extra.* | Web3 Newcomer | `#TBD` |

**Severity Definitions:**
- **P0 (Blocker):** Prevents task completion or risks loss of funds/custody.
- **P1 (Major):** Causes significant delay, confusion, or requires moderator intervention.
- **P2 (Minor):** Causes brief hesitation; user recovers independently.
- **P3 (Cosmetic):** Visual polish or copy tweak with no functional impact.
