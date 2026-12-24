# Air-Gapped QR Transaction Signing UX

Interactive 3-step prototype for offline hardware/cold-device signing ceremonies:

1. **Export Payload**: Always renders QR codes on a `#FFFFFF` quiet zone (in both dark and light themes) with `Single QR` / `Multi-Part`, `Standard` / `Dense` controls, frame progress, and a persistent expiration countdown (`Valid for 14m 30s`).
2. **Scan Signed QR**: Camera viewfinder with corner alignment guides, multi-frame progress (`Scanned X of Y frames`), torch/camera-switch controls, camera-permission-denied state, and fallback tabs for **Upload `.json` File** and **Paste Signature Hex** (64-byte Ed25519 / P-256).
3. **Cryptographic Verification Feedback**: Displays matched signer key + alias or diagnostic errors for wrong key, network mismatch, or expired payload.

Open `demo/airgapped-qr-signing/index.html` in any browser to test.
