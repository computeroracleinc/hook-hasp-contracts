# Human-readable Soroban Signing Modal UX

## Design objective

Present a transaction's net effect and authorization hierarchy before approval, so a user can
make an informed decision without interpreting hashes or raw JSON.

## Four-zone layout

### 1. Header and network context

- High-contrast **Mainnet** or **Testnet** badge.
- Smart-account name and address.
- Active signing method icon or label.
- Immediate execution or partial signature mode.

### 2. Net balance impact

- Green positive deltas and red negative deltas.
- A neutral pill for requests with no asset movement.
- Gasless fees are shown separately from transfer and swap amounts.

### 3. Action breakdown tree

- Plain-English action cards.
- Collapsible nested sub-invocations.
- Verified contract badge for known targets.
- Amber **Unverified contract** warning for unknown targets.
- Each action explains the exact effect before expansion.

### 4. Risk and technical footer

- A high-contrast callout for privileged account mutations.
- Signature expiration timer.
- Expandable **Inspect raw XDR & auth hash** drawer.
- Keyboard-accessible reject and confirm controls.
- Biometric or hardware-wallet waiting spinner.

## Scenario matrix

| Scenario | Net impact | Contract trust | Signing mode |
|---|---|---|---|
| Simple transfer | -100.00 USDC | Verified USDC contract | Immediate execution |
| Gasless sponsored swap | -100 USDC, +412.50 XLM, -0.05 USDC fee | Verified forwarder and USDC; unverified swap | Immediate execution |
| 5-step batch transfer | -5,000.00 USDC | Verified USDC contract | Partial signature, 2 of 3 |
| High-risk self-upgrade | No asset movement | Verified smart-account calls | Immediate execution |

The high-risk scenario makes upgrade, signer removal, and threshold changes visually distinct from
routine transfers. It uses a red callout and explicit account-control language.

## Interaction states

- **Ready:** Reject and confirm controls are enabled.
- **Waiting:** Confirm and reject are disabled while a spinner announces the signing method.
- **Submitted:** A partial signature explains that another approval is still required.
- **Rejected:** A live status confirms that nothing was submitted.
- **Expired:** The timer reaches zero and the request must be recreated.

## Security review checklist

1. Compare the displayed target, function, recipient, and amount with the simulated authorization
   tree.
2. Verify that an unverified target cannot be shown with a verified badge.
3. Confirm that upgrade, signer removal, and threshold changes use the danger treatment.
4. Ensure a gasless fee never obscures the signed target or the maximum fee.
5. Confirm that partial signatures never imply immediate execution.
6. Exercise keyboard-only confirm and reject controls.
7. Verify that the raw XDR drawer is optional and never required to understand the net effect.

## Prototype walkthrough

1. Open `demo/signing-modal/index.html`.
2. Select each scenario from the prototype control.
3. Expand the action cards to inspect nested calls.
4. Compare the network badge, signing mode, and net impact.
5. Select confirm to observe the waiting spinner.
6. Select reject to observe the non-destructive rejection state.
7. Open the raw XDR drawer for power-user inspection.
