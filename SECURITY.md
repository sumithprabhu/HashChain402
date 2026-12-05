# Security note

Hashchain402 is hackathon code. It is **not audited** and runs **on testnets only** (Tachi Signet, local anvil), with a mock token that anyone can mint. Do not use it with real funds.

This note covers what Tachi asks for: key custody, spending controls, trusted services and known limitations. The scheme's own security properties are in [spec/scheme_hashchain_evm.md](spec/scheme_hashchain_evm.md#security-and-trust).

## Threat model

Updated from [docs/DESIGN.md](docs/DESIGN.md) section 10 to match the code.

| Risk | Outcome | Handling in the code |
|---|---|---|
| Seller takes payment, does not deliver | Buyer loses the price of the request in flight | The seller stores the payment before serving (`hashchain402()` step 6). The buyer can stop paying; the rest comes back at close or expiry. Delivery is not proven. |
| Buyer replays an old value | Rejected | `index_not_advancing` in the middleware; the conditional SQLite write; on-chain the tip has moved (`test_RevertReplayOldPreimage`) |
| Two requests race with the same index | One is served, the other rejected | Per-channel mutex and conditional write (test 29 in `npm test`) |
| Seller claims more than it was paid | Not possible without inverting keccak256 | `ChannelHub.claim` hashes back to the stored tip; `ExceedsDeposit` caps at `maxUnits` |
| Value from one channel used in another | Rejected | Tag binds chain ID, hub, buyer, seller, token, salt (`test_RevertCrossChannelReplay`) |
| Claim preimage seen in the mempool | Nothing to steal | `claim` is permissionless but always pays the channel's seller (`test_ClaimIsPermissionlessButPaysSeller`) |
| Seller loses its database | Loses unclaimed revenue only if the buyer stops paying | Store resyncs from the on-chain tip; the next payment re-proves all unclaimed units (test 35) |
| Seller misses expiry | Buyer reclaims everything unclaimed | Scheduler claims within 600 s of expiry; claims revert at or after `expiry` |
| Buyer's channel seed leaks | Whoever has it can spend that channel's remaining deposit on that seller | Fresh random seed and salt per channel; never reused |
| Slice holder tries to overspend | Cannot compute values beyond its cap | Hash preimage resistance (`test_SliceHolderCanSpendUpToCapOnly`, buyer test 4) |
| Parent and sub-agent spend concurrently | Index conflicts, wasted calls | `delegate()` moves the parent past the slice; if the parent resumes early the slice's unused part is skipped |
| A 402 asks the buyer to lock a huge deposit | Bounded by local policy | `BudgetPolicy.maxDepositPerSeller`, `maxDepositPerDay`; PQVault grant budget |
| Agent key stolen (vault mode) | Attacker can spend the remaining grant, only on allow-listed sellers, before grant expiry | PQVault checks; owner revokes with a new WOTS-signed slip |
| Owner WOTS slip tampered with | Rejected | Signature is over the whole slip (`test_RevertTamperedSlip`) |
| WOTS leaf reused on-chain | Rejected | Spent-leaf bitmap (`test_RevertLeafReuse`) |
| Claim or open reverts on Tachi | Gas is still charged | `TachiAccount` simulates with `evmCall` first and checks the receipt status (the live run broadcasts one reverting call on purpose, to show an on-chain rejection) |
| Quantum attacker | Cannot forge in-channel payments or owner slips (keccak256 preimage resistance) | Can still forge the chain's classical transaction signatures: see limitations |

## Key custody

| Key / secret | Where it lives | What it can do | What it cannot do |
|---|---|---|---|
| **Tachi EVM key** (secp256k1, Schnorr) | `spike/tachi/.key`, git-ignored, mode 0600; or `TACHI_KEY` env | Sign Tachi transactions; pays gas from its VTXOs; funds other keys' gas by ledger transfer. In `examples/tachi` it is deployer, agent and seller at once; in `examples/tachi-live` it only deploys, funds gas and relays owner slips | Spend vault funds outside a grant; alter a WOTS-signed slip |
| **Signet BTC wallet mnemonic** | `spike/tachi/.mnemonic`, git-ignored, mode 0600 | Spend the signet BTC used to fund Tachi gas | Anything on Tachi's EVM |
| **Owner WOTS seed** (PQVault) | `examples/tachi/.owner-seed`, git-ignored, mode 0600; or `TACHI_OWNER_SEED`. The demo derives a throwaway seed in memory | Derive all `2^h` one-time keys; sign grant, revoke and withdraw slips | Nothing once all leaves are used |
| **Agent key** (ordinary EVM key) | Anvil dev key in the demo; `examples/tachi-live/.keys.json` (git-ignored, mode 0600) in the live run; the Tachi EVM key in the smoke test | Open channels through `PQVault.openChannel` inside its grant, or directly from its own balance; call `reclaim` | Change its grant, withdraw from the vault, open to sellers outside the allow-list |
| **Per-channel seed** | Buyer process memory; optionally the buyer's `statePath` JSON file (written with mode 0600) | Pay the channel's seller up to the whole deposit | Pay anyone else; touch other channels |
| **Slice token** | Handed to the sub-agent as JSON (base64url) | Pay indexes `fromIndex+1 … capIndex` on one channel | Anything beyond `capIndex`; it contains no key |
| **Seller key** | Anvil dev key in the demo; `examples/tachi-live/.keys.json` in the live run; Tachi EVM key in the smoke test | Submit claims and `close` (claims can be sent by anyone, but always pay the seller) | Take more than proven units |

**WOTS one-time rule.** Each leaf of the owner tree must sign exactly one message. `PQVault` refuses to execute a second slip with a used leaf (on-chain bitmap), but that does not protect the key: if the owner signs two different slips with the same leaf off-chain, an observer of both can forge further signatures for that leaf, and if neither was executed yet, can execute a forged one. The owner tool must therefore track used leaves itself. `examples/tachi/deploy.ts` and `examples/tachi-live` record `leavesUsed` in `examples/tachi/deployment.json` (leaves 0 and 1 used so far on the current deployment); there is no general-purpose owner wallet that enforces this. Every slip carries a deadline (`expiry`): `execute` rejects it afterwards with `SlipExpired`, so a leaked, unexecuted slip goes stale.

## Spending controls

| Control | Enforced by | Where |
|---|---|---|
| Deposit cap per channel | Contract: the buyer can never lose more than `unitPrice × maxUnits` | `ChannelHub.open` |
| Per-request price | Seller middleware: advance must pay at least `amount` | `hashchain402()` |
| Max deposit per seller, per day | Buyer SDK, local only | `BudgetPolicy` in `packages/buyer` |
| Grant budget | Contract: each `openChannel` deducts its deposit; refunds credited back while the grant is live | `PQVault` |
| Seller allow-list | Contract: Merkle proof of the seller address | `PQVault.openChannel` |
| Grant expiry | Contract: no new channels after it, and no channel may outlive it | `PQVault.openChannel` (`GrantExpired`, `ChannelOutlivesGrant`) |
| Revoke | Contract: a WOTS-signed `Revoke` slip deletes the grant | `PQVault.execute` |
| Channel expiry | Contract: claims stop and the buyer can reclaim at `expiry` | `ChannelHub` |
| Slice cap | Mathematics: a slice holder cannot compute values beyond `capIndex` | Hash chain |
| Claim size | Contract: at most 4,000 steps per claim (fits Tachi's 1,000,000 gas cap) | `ChannelHub.MAX_STEPS_PER_CLAIM` |

Gaps in these controls:

- A revoke stops new channels but does not touch channels already open; those stay spendable until they are closed or expire.
- `PQVault.openChannel` rejects a channel that would expire after the grant (`ChannelOutlivesGrant`), so budget cannot be parked beyond the grant. A grant revoked early does not shorten channels already open; they run to their own expiry.
- A `Grant` slip replaces any earlier grant for the same agent rather than adding to it.
- The per-seller and per-day caps are enforced only by the buyer SDK, not on-chain.

## Trusted services

| Service | Used for | Trusted for |
|---|---|---|
| Tachi Signet RPC (`https://rpc-signet.tachibtc.com`) | Sending transactions, receipts, `evmCall` reads of channel state | Correct channel state (deposit, tag, tip, expiry) and transaction inclusion. A lying RPC could make a seller serve against a non-existent channel |
| Tachi TAURUS vault and Tachi validators | Bridging signet BTC into VTXOs that pay gas | Gas funds only. Payments are in MockUSD, not BTC |
| Public signet indexer (`mempool.space/signet/api`) | `spike/tachi/fund.mjs` UTXO scan and broadcast, used because Tachi's shared node scan was busy | Funding only |
| Block explorer (`signet.tachibtcscan.com`) | Links for humans | Nothing |

**No service is involved in verifying a payment.** The seller checks each payment locally with keccak256 against state it holds; no facilitator, no signature service, no oracle. The chain RPC is used to learn channel terms (cached for 30 s) and to submit claims.

## What is mocked or off-chain

- **Token:** `MockUSD` (6 decimals). Anyone can mint any amount. Channels on Tachi are denominated in it because Tachi contracts cannot hold native value.
- **Seller service:** a toy "BTC risk signal" endpoint on a local HTTP server (`examples/local-demo`). Its output is a deterministic pseudo-random walk, not real market data.
- **Agents:** scripted TypeScript; no LLM is in the loop.
- **Payment state:** off-chain by design. The seller's latest values are in a local SQLite file; the buyer's seeds are in memory or a local JSON file.
- **Tachi runs:** in `examples/tachi/channel-smoke.ts` one key acts as deployer, agent and seller and the 120 payments are verified in-process. `examples/tachi-live` uses separate keys and real HTTP, but buyer, sub-agent and seller all run in one process on localhost.
- **Owner key management:** a seed file and a script, not a wallet.
- **Timekeeping on Tachi:** the buyer uses wall-clock time for expiries because the SDK exposes no block-timestamp read.

## Known limitations

- **Not audited; testnet only.** Tests: 35 Foundry tests (including a 512-run fuzz of fund conservation) and 35 TypeScript tests, all passing at the time of writing. No formal review.
- **Post-quantum coverage is partial.** Per-call payments, their redemption and PQVault owner slips are hash-only. But every transaction on Tachi is Schnorr-signed and on other EVMs ECDSA-signed; the agent key that opens channels and the seller key that claims are classical. A quantum attacker who breaks the agent key can spend the remaining grant on allow-listed sellers; one who breaks the deployer/relayer key can block or reorder its transactions but cannot forge owner slips.
- **WOTS keys are one-time.** The tree holds `2^h` decisions (64 on the Signet deployment, three used so far). When they run out, a new vault is needed. Off-chain leaf tracking is the owner's job (see above).
- **Delivery is not proven.** The scheme proves payment only.
- **One buyer, one seller per channel**, fixed unit price, no top-up, deposit locked until close or expiry.
- **Seller liveness.** The seller must claim before expiry or lose unclaimed revenue.
- **Claim gas grows** with units since the last claim (about 110 gas per step; 449,130 gas for 4,000 steps in tests).
- **Token assumptions.** `ChannelHub` expects a standard ERC-20 that returns `true`; fee-on-transfer and rebasing tokens break its accounting. There is no re-entrancy guard (state is written before transfers).
- **Tachi charges gas for reverted transactions.** The code simulates first, but a state change between simulation and inclusion can still cost gas.
- **Slice tokens are bearer credentials.** Anyone who copies one can spend it.
