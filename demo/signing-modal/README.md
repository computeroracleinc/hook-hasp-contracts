# Human-readable Signing Modal Prototype

Standalone browser prototype for issue 266. It shows the four-zone signing sheet, four realistic
scenarios, verified/unverified contract cues, signing modes, and accessible approval states.

## Run

Open `demo/signing-modal/index.html` in a browser. Use **Prototype scenario** to switch among:

- Simple transfer
- Gasless sponsored swap
- 5-step batch transfer
- High-risk smart-account upgrade

The confirm button demonstrates the biometric or hardware-wallet waiting state. Reject shows a
non-destructive rejection state.

See [SIGNING_MODAL_UX.md](../../docs/SIGNING_MODAL_UX.md) for the annotated layout and security
review checklist.
