# WebAuthn Passkey Browser Extension Demo

Chrome/Chromium Manifest V3 prototype for zero-jargon passkey onboarding and backup. It also
demonstrates passkey registration and Soroban auth payload hash signing for
`latch-verifiers/webauthn-verifier`.

## Loading in Chrome

1. Open `chrome://extensions/` and enable **Developer mode**.
2. Click **Load unpacked** and select `demo/webauthn-passkey/`.
3. Click the extension icon and complete the three-step account setup.
4. Use **Prototype controls** to preview cancelled, unsupported, duplicate, and offline states.
5. Open the technical details in the popup to inspect the generated credential and sample auth hash.

See [UX_SPEC.md](UX_SPEC.md) for the annotated flow, edge-case screens, and think-aloud review
template.
