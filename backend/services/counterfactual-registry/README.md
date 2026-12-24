# counterfactual-registry (#257)

Registry of counterfactual smart accounts plus signer-to-account reverse lookup. Node builtins only.

- `canonicalize` / `deploySalt` mirror `account-factory` `normalize_params` and `compute_account_deploy_salt` (`latch.factory.account.v2`, sorted signers, u32 BE lengths, sha256).
- `register` (`POST /v1/accounts/counterfactual`) re-simulates `get_account_address` through `FactoryPort` and rejects mismatches; rate limited per client.
- `discover` (`POST /v1/accounts/discover`) merges indexed (deployed) and counterfactual records per `signerHash`.
- `onAccountCreated` flips records to `deployed` (wire to the indexer's `AccountCreated`).

Not done offline: the contract address itself (factory + salt + network id, strkey) is behind `FactoryPort`; delegated signers need `keyData` as the hex Address XDR; secp256k1/P-256 are WebAuthn/other kinds the factory does not yet distinguish (only `Ed25519`/`WebAuthn` exist). HTTP routes, PostgreSQL adapter and the `account_signers` schema are not included.
