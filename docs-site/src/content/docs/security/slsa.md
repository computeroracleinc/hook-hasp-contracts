---
title: SLSA Compliance
description: Supply-chain security levels for Hook-Hasp build artifacts.
---

> Full document: [`docs/SLSA_COMPLIANCE_ASSESSMENT.md`](https://github.com/computeroracleinc/hook-hasp-contracts/blob/main/docs/SLSA_COMPLIANCE_ASSESSMENT.md)

Hook-Hasp targets **SLSA Level 2** for all WASM artifacts:

- Builds are hermetic and reproducible via `scripts/build-reproducible.sh`.
- Provenance attestations are generated and attached to GitHub Release assets.
- Supply-chain dependencies are audited via `cargo deny` (see `deny.toml`).

Verify a build locally:

```bash
./scripts/build-reproducible.sh
sha256sum target/wasm32-unknown-unknown/release/*.wasm
```

Compare the hash against the value published in the GitHub Release attestation.
