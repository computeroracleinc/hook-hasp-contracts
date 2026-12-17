# GitHub Repository Rulesets

This directory stores the version-controlled GitHub Repository Ruleset specification for `hook-hasp-contracts`.

## `main-branch-ruleset.json`

Defines the `main-branch-protection` ruleset targeting `~DEFAULT_BRANCH` (`main`) with `enforcement: "active"`:

- **Disallow branch deletion & force-push:** Enforces `deletion` and `non_fast_forward` rules so history on `main` cannot be rewritten or deleted.
- **Linear commit history:** Enforces `required_linear_history` and restricts PR merges to `["squash"]` only.
- **Cryptographically signed commits:** Enforces `required_signatures` on all commits landing on `main`.
- **Pull request & CODEOWNERS review gates:**
  - Requires at least 1 approving review (`required_approving_review_count: 1`).
  - Requires review from `.github/CODEOWNERS` domain owners (`require_code_owner_review: true`).
  - Dismisses stale approvals on new pushes (`dismiss_stale_reviews_on_push: true`) and requires approval after the last push (`require_last_push_approval: true`).
  - Requires all review threads to be resolved (`required_review_thread_resolution: true`).
- **Zero bypass actors:** Sets `"bypass_actors": []` so repository admins/owners cannot accidentally bypass squash-merge or status-check rules (addressing the bypass observation documented in `docs/OSS_READINESS_CHECKLIST.md`).
- **Non-strict status check policy:** Keeps `strict_required_status_checks_policy: false` so concurrent PRs are not unnecessarily invalidated whenever an unrelated PR merges to `main` (see `docs/OSS_READINESS_CHECKLIST.md`).
- **Required status checks:** Lists all CI jobs across `.github/workflows/rust.yml` (all 21 workspace crates in `build-and-test`, plus `changes`, `fmt`, `discover-workspace`, `wasm-build`, and `verifier-benchmarks`), `security-malware.yml`, `typos.yml`, `wasm-size-benchmark.yml`, `abi-generate.yml`, and `codeql.yml`.

## Applying or Updating the Ruleset

### Option 1: GitHub CLI (`gh api`)

Create the ruleset for the first time:

```bash
gh api repos/computeroracleinc/hook-hasp-contracts/rulesets \
  --method POST \
  --input .github/rulesets/main-branch-ruleset.json
```

Or update an existing ruleset (replace `<RULESET_ID>` with the ID returned by `gh api repos/computeroracleinc/hook-hasp-contracts/rulesets`):

```bash
gh api repos/computeroracleinc/hook-hasp-contracts/rulesets/<RULESET_ID> \
  --method PUT \
  --input .github/rulesets/main-branch-ruleset.json
```

### Option 2: GitHub Repository Settings UI

1. Navigate to **Settings -> Rules -> Rulesets**.
2. Click **New ruleset -> Import a ruleset**.
3. Upload `.github/rulesets/main-branch-ruleset.json` and save.

## Maintenance Note

Whenever a new crate is added to `[workspace].members` in `Cargo.toml` or a new CI job is added in `.github/workflows/`, update `required_status_checks` in `main-branch-ruleset.json` to keep branch protection synchronized with CI.
