# multisig-aggregator

Partial-signature aggregator (issue #248). Stores proposals, verifies each signature before persisting it, tracks M-of-N or weighted quorum, expires by ledger, and exposes assembled output. It never holds or requests private keys.

- Verification via `node:crypto`: Ed25519, P-256 and secp256k1 (64-byte r||s over the payload hash) and WebAuthn (P-256 over `authData || sha256(clientDataJSON)`, challenge must equal base64url payload hash).
- Errors carry HTTP-style status: 400 invalid/expired, 403 non-member, 404 unknown proposal, 409 duplicate/not-ready.
- Ports: `ProposalStore`, `SignerSetSource` (live signer set/threshold snapshot, to be backed by Soroban RPC), `LedgerClock`.

Not done: HTTP routes (the class methods map 1:1 to the four endpoints), real Soroban canonical auth-payload hashing and final auth-entry XDR assembly (needs stellar SDK; the hash here is sha256 of the supplied auth entry bytes), an RPC-backed `SignerSetSource`, auto-detection of execution via the indexer, and tests mirroring `client/test/multisig-workflow.test.ts` over HTTP. Tests use synthetic generated keys only. Nothing has been run.
