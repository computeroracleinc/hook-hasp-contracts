# Passkey Onboarding & Backup UX

## Goal

Move a first-time user from the landing page to a funded smart account in under 60 seconds,
without exposing cryptographic terms in the primary interface.

## Three-step flow

### 1. Account name and passkey creation

- Heading: **Make your account yours**
- Explanation: **Use your device's Face ID, Touch ID, or security key. No seed phrase to save.**
- Account name field with a short example.
- Pre-prompt notice: **Before you continue, your device will ask you to confirm with Face ID,
  Touch ID, or your security key.**
- Primary action: **Create my passkey**
- Waiting state: **Waiting for your device...**

The prompt is only triggered after the user has named the account and read the pre-prompt cue.

### 2. Device labeling and address reveal

- Heading: **Your account is ready**
- Device label field, pre-filled by the user.
- A clear smart-account address card.
- Sync indicator: **Passkeys can sync through your device password manager**
- Primary action: **Continue to account security**

The address shown by the prototype is derived from the newly created credential for demonstration.
Production integration must replace it with the factory-derived counterfactual account address.

### 3. Progressive backup

- Heading: **Protect your account**
- Security score: **Account Security Score: 60%**
- Primary action: **Add a second passkey**
- Secondary action: **Add a recovery guardian**
- Low-friction action: **Remind me later**

The backup prompt is intentionally deferred until the account exists. It remains available through
the account security checklist when the user chooses to continue later.

## Edge-case screens

| State | Heading | Recovery action |
|---|---|---|
| Cancelled prompt | **You cancelled the prompt** | Try again without creating anything |
| Unsupported browser | **This browser can't create a passkey here** | Use a supported browser or trusted device |
| Duplicate credential | **A passkey already exists** | Use the existing passkey or another device |
| Offline | **You're offline** | Reconnect and retry |

The prototype controls menu lets reviewers preview all four states. Real browser errors map to the
same screens.

## Accessibility and trust cues

- All controls are keyboard reachable and have visible focus styles.
- Status changes are announced through an accessible live region.
- Error states explain what happened and what the user can do next.
- The account address is displayed in a dedicated, high-contrast card.
- Password-manager sync is presented as a capability, not as a guarantee.

## Internal walkthrough

1. Open the extension popup.
2. Enter an account name and select **Create my passkey**.
3. Confirm the device prompt.
4. Label the device and continue.
5. Review the 60% security score and choose a backup action.
6. Use the prototype controls to inspect cancelled, unsupported, duplicate, and offline states.

## Think-aloud review template

Use three participants who have not seen the prototype. Ask them to complete the happy path without
help, then answer:

- Can you explain where your passkey lives?
- What happens if you lose this device?
- Which action would you choose for backup?
- Did any step feel unclear or slower than expected?

Record completion time and any hesitation. The target is a median completion time under 60 seconds.
