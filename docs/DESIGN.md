# Hashchain402 — design

A signature-free, hash-only payment scheme for x402, for AI agents that make many small paid calls.

Status: design draft, 2026-12-05. Written with Claude Code (AI-assisted); see "Submission notes".

---

## 1. Research: what already exists

| Thing | What it does | Per-call proof | Where it runs | Overlap with us |
|---|---|---|---|---|
| x402 `exact` | One signed payment per request, settled on-chain each time | EIP-712 signature | Many chains incl. Hedera | The baseline we improve on |
| x402 `upto` | Authorise a maximum, charge actual usage, single use | Signature | EVM, Solana, XRPL | Low |
| x402 `batch-settlement` (draft, EVM v1.1 Oct 2026) | Deposit into escrow once, sign a cumulative voucher per request, seller claims many in one transaction | EIP-712 ECDSA voucher (Ed25519 on Solana) | Base, Solana, Cloudflare (fiat) | **High.** Already gives "many calls, few transactions" |
| x402 `auth-capture` (draft) | Hold, capture, void, refund | Signature | EVM | Low |
| Stripe/Tempo MPP sessions | Channel on Tempo, signed voucher per request, two on-chain transactions per session | Signed voucher | Tempo | **High**, same shape as batch-settlement |
| PayWord (Rivest and Shamir, 1996) | Hash-chain micropayments | Hash preimage | Paper | This is our mechanism |
| VolgaPay (2021 paper) | Hash-chain channels on a blockchain, several chains of different denominations | Hash preimage | Paper | Academic prior art; no x402, no agents |
| quantum-agent-payments (GitHub) | Keep x402, verify an ML-DSA signature in a smart account | Lattice signature | Design stage only | Different approach to post-quantum |
| quantum-pay (GitHub) | A separate post-quantum coin with channels and a 402 node | ML-DSA | Own chain | Not x402, not EVM |
| tachi-agent-economy (this hackathon) | x402 on Tachi; payment *history* stored as a hash chain | Not a payment proof | Tachi | Uses the words "hash chain" for a log, not for paying |

Findings that shape the design:

- **"1,000 calls, 2 transactions" is not new.** x402 `batch-settlement` and MPP sessions already do it with signed vouchers. We must not pitch batching as the invention.
- **No x402 scheme uses hash chains, and none claims post-quantum security.** Checked in the spec repo: the four schemes are `exact`, `upto`, `batch-settlement`, `auth-capture`. (Network bindings we did not open were not checked.)
- **No project found, at this hackathon or elsewhere, that pays per call by revealing hash preimages over x402.**
- **`batch-settlement` is not deployed on Tachi or Hedera** as far as the spec shows (EVM addresses are given for Base). Tachi's docs mention no x402 pieces at all.
- **Tachi's EVM is live on Signet but non-standard:** custom TypeScript SDK (no `eth_*` JSON-RPC, no MetaMask), Schnorr-signed transactions, Cancun rules, **1,000,000 gas maximum per transaction**, no native value inside contracts (ERC-20 only), failed transactions still charge.
- **Hash-based signature verification on the EVM costs roughly 150k–270k gas** depending on scheme (SPHINCS- about 150k, WOTS+ about 222k, LMS about 270k; different parameter sets, not directly comparable). Full SPHINCS+ at about 11.6M does not fit Tachi's cap.

## 2. Is this meaningful? Honest verdict

Yes, but narrowly, and only if pitched on the right three properties.

**What is genuinely new**

1. **No signature per call.** The agent's wallet key signs once, to open the channel. After that, each payment is a 32-byte value. The key that holds funds is never in the request path.
2. **Budget delegation by handing over one hash.** Give a sub-agent the chain value at position `b` and it can spend up to `b` units and not one more, with no transaction, no key and no policy contract. Sub-agents can re-delegate a smaller slice the same way. Signed-voucher schemes cannot do this without issuing keys.
3. **Hash-only, so post-quantum inside the channel and portable across chains.** The proof is plain keccak256. It verifies identically on Bitcoin-anchored Tachi (Schnorr), Hedera (Ed25519/ECDSA) and any EVM, with no signature-scheme dependency. A quantum attacker who breaks the wallet key cannot forge payments in an open channel.

**What is not new or is weak**

- Batching itself (see above).
- The efficiency gain over signed vouchers is small: one hash versus one signature check per request is not something a seller notices.
- "Post-quantum" is partial: opening a channel is still an ordinary transaction, and the chain's own signatures are not post-quantum. The stretch layer in section 9 closes the first gap, not the second.
- Real agent payment volume is tiny today, so this is infrastructure ahead of demand.

**Bounty fit**

| Bounty | Fit | Why |
|---|---|---|
| Tachi ($1,750) | Strong | Their headline ask is agent-to-agent x402 payments with spending limits, receipts and usage-based billing. This is all four, and it brings a payment scheme to a chain that has none |
| ENS ($5,000) | Moderate, optional | Seller's name advertises endpoint, accepted scheme and channel contract per chain; buyer resolves and pays by name. Needs a live demo link |
| Hedera Most Profitable ($7,000) | Only with an outside payer | The seller agent earns and spends, but revenue must come from someone other than us |
| Hedera Smartest DeFi, Uniswap, Bloxchain | None | Not pursued |
| Finalist track | Plausible | One sharp mechanism, real design, spec-shaped contribution, visible rigor |

Realistic outcome: a strong Tachi entry and a credible finalist submission. It is not a route to the Hedera money.

## 3. One-sentence pitch

> A new x402 payment scheme where an agent pays per call by revealing the next value in a hash chain: no signature per request, a spending limit built in, budgets delegated to sub-agents by handing over a single hash, and nothing in the payment path that a quantum computer breaks.

## 4. How the mechanism works

Notation: `H` is keccak256 with a channel-specific tag (section 6.2). The buyer picks a random 32-byte seed `s` and a length `n`.

```
h_0 = s,  h_1 = H(h_0),  ...,  h_n = H(h_(n-1))      anchor = h_n
```

- **Open:** buyer locks `n × unitPrice` in the contract and publishes `anchor`.
- **Pay unit j:** buyer reveals `w_j = h_(n-j)`. The seller holds the last value it accepted and checks that hashing the new value forward the right number of times reproduces it.
- **Pay several units at once:** to go from cumulative index `i` to `i + k`, reveal `h_(n-i-k)`; the seller hashes it `k` times. This gives variable pricing in multiples of the unit.
- **Claim:** the seller submits its latest value and the count `k` since its last claim. The contract hashes `k` times, checks against the stored tip, pays `k × unitPrice`, and stores the new tip.
- **Why it is safe:** the seller cannot produce a value earlier in the chain (that would invert the hash), and the buyer cannot un-reveal a value.

**Delegation.** A value `h_(n-b)` lets its holder compute every later chain value, so it can pay up to cumulative index `b` and no further. Handing `h_(n-b)` to a sub-agent is a budget of `b` units. The sub-agent can hand `h_(n-c)` with `c < b` to its own helper. Authority can only narrow.

Limits of delegation: it is per channel (one seller), and parent and child must not spend on the same channel at the same time. The parent resumes after the child's slice ends.

## 5. Architecture

```
            ┌──────────────────────── buyer side ───────────────────────┐
            │  Agent (LLM loop)                                         │
            │    └─ paidFetch()  ── Buyer SDK ── ChannelManager         │
            │                         │   seed, index, checkpoints      │
            │                         │   delegate(units) → slice token │
            │   Sub-agent ── Buyer SDK (slice mode, no wallet)          │
            └───────────────┬───────────────────────────┬───────────────┘
                 HTTP 402   │                           │ open / reclaim
              PAYMENT-* headers                         ▼
            ┌───────────────▼──────────────┐   ┌────────────────────────┐
            │ Seller middleware            │   │ ChannelHub contract    │
            │  verify 1 hash, serve, store │──▶│ open, claim, close,    │
            │  auto-claim policy           │   │ reclaim (ERC-20)       │
            │ Seller agent (the service)   │   │ Tachi Signet + Hedera  │
            └───────────────┬──────────────┘   └───────────┬────────────┘
                            │ events, state                │
                            ▼                              ▼
                     Dashboard (live demo link)      Block explorers
            ENS name (optional): endpoint, scheme, hub address per chain
```

| Component | Language | Responsibility |
|---|---|---|
| `ChannelHub` | Solidity (Cancun) | Holds deposits, verifies hash chains, pays sellers, refunds buyers |
| `MockUSD` | Solidity | Test ERC-20 (Tachi contracts cannot hold native value) |
| `core` | TypeScript | Chain generation with checkpoints, verification, wire encoding. No chain dependencies |
| `seller` | TypeScript | HTTP middleware, channel state store, claim scheduler |
| `buyer` | TypeScript | `paidFetch`, channel lifecycle, delegation, MCP tool wrapper |
| `adapters/tachi` | TypeScript | Deploy, call and read through `@tachibtc/tachi-sdk-ts` |
| `adapters/evm` | TypeScript | viem adapter (Hedera testnet, any standard EVM) |
| `agents/` | TypeScript | Demo seller agent, buyer agent, sub-agent |
| `dashboard` | Web app | Live counters, channel state, explorer links, comparison with plain x402 |
| `spec/` | Markdown | `scheme_hashchain.md` and `scheme_hashchain_evm.md` in the x402 spec's own format |

No facilitator is required: the seller verifies locally. A relayer that submits claims on the seller's behalf is optional.

## 6. Contract design: `ChannelHub`

### 6.1 State

```solidity
struct Channel {
    address buyer;
    address seller;
    address token;
    uint128 unitPrice;     // token atomic units per chain step
    uint64  maxUnits;      // chain length n
    uint64  claimedUnits;  // units paid out so far
    uint40  expiry;        // seller must claim before this
    bytes32 tag;           // domain separator for H
    bytes32 tip;           // last proven chain value; starts at anchor
}
mapping(bytes32 => Channel) public channels;   // channelId => Channel
uint256 public constant MAX_STEPS_PER_CLAIM = 4000;  // tune after measuring gas
```

### 6.2 Hash function and domain separation

```
tag       = keccak256(abi.encode(block.chainid, address(this), buyer, seller, token, salt))
H(x)      = keccak256(abi.encodePacked(x, tag))
channelId = keccak256(abi.encode(tag, anchor))
```

The tag is fixed before the chain is generated, so a chain is bound to one hub, chain, buyer, seller and token. Values from one channel are useless in another.

### 6.3 Functions

| Function | Caller | Effect |
|---|---|---|
| `open(seller, token, unitPrice, maxUnits, anchor, expiry, salt)` | Buyer | Pulls `unitPrice × maxUnits` with `transferFrom`, stores the channel, emits `Opened` |
| `claim(channelId, preimage, k)` | Anyone (pays seller) | Requires `k ≤ MAX_STEPS_PER_CLAIM` and `claimedUnits + k ≤ maxUnits`; hashes `preimage` `k` times and requires equality with `tip`; sets `tip = preimage`, adds `k` to `claimedUnits`, transfers `k × unitPrice` to the seller; emits `Claimed` |
| `close(channelId)` | Seller | Refunds the unclaimed remainder to the buyer immediately; emits `Closed` |
| `reclaim(channelId)` | Buyer | After `expiry`, refunds the unclaimed remainder; emits `Closed` |

Design choices:

- **Incremental claims.** Because `tip` moves, a seller can claim as often as it likes, and each claim costs gas only for the units since the last one. This is what keeps long sessions inside Tachi's 1,000,000 gas cap.
- **Claim is permissionless but always pays the seller**, so a preimage seen in the mempool cannot be stolen.
- **Fixed expiry, no dispute game.** The seller is responsible for claiming before expiry. This is simpler than batch-settlement's withdraw delay and enough for a first version.
- **No top-up.** A longer session opens a new channel.

### 6.4 Gas

Estimates, to be replaced with measured numbers from the test suite:

- `open`: one storage write set plus a token transfer.
- `claim`: fixed overhead plus roughly 100–150 gas per hash step. 4,000 steps should sit well under 1,000,000 gas; the constant is set after measuring.

### 6.5 Tests (Foundry)

- Open, pay, claim, close: happy path with exact balances.
- Claim with a wrong preimage, a wrong `k`, `k` above the cap, and beyond `maxUnits`: all revert.
- Two incremental claims equal one large claim.
- Reclaim before expiry reverts; after expiry refunds exactly the remainder.
- Cross-channel replay of a preimage reverts.
- Fuzz: random seeds, lengths and claim splits conserve funds.
- Gas report for `claim` at 1, 100, 1,000 and 4,000 steps.

## 7. Wire protocol: x402 scheme `hashchain`

Follows the x402 v2 objects and header names.

**402 response, `PAYMENT-REQUIRED` header (base64 JSON), one entry in `accepts`:**

```json
{
  "scheme": "hashchain",
  "network": "eip155:1413695561",
  "amount": "1000",
  "asset": "0x<MockUSD>",
  "payTo": "0x<seller>",
  "maxTimeoutSeconds": 60,
  "extra": {
    "hub": "0x<ChannelHub>",
    "unitPrice": "100",
    "minUnits": 100,
    "hash": "keccak256-tagged-v1",
    "paymentFlow": "authorization"
  }
}
```

`amount` must be a multiple of `unitPrice`. Network is CAIP-2: Tachi Signet's chain ID is `0x54434849` (1413695561 in decimal, to be confirmed against the live node); Hedera testnet is `eip155:296`.

**Paid request, `PAYMENT-SIGNATURE` header (base64 JSON):**

```json
{
  "x402Version": 2,
  "accepted": { "...the chosen requirements..." },
  "payload": {
    "channelId": "0x…",
    "index": 37,
    "preimage": "0x…"
  }
}
```

`index` is the cumulative number of units paid on this channel. The header keeps its standard name although it carries no signature.

**Seller verification, in order:**

1. Load the channel (cached; refresh from chain on first sight and before serving if the cache is older than a threshold).
2. Channel exists, `seller` and `token` match, expiry is at least `maxTimeoutSeconds` plus a safety margin away.
3. `index > lastIndex` and `(index − lastIndex) × unitPrice ≥ amount`.
4. `index ≤ maxUnits`.
5. Hashing `preimage` forward `index − lastIndex` times equals the stored last value.
6. Persist `(index, preimage)` durably, then serve.

**200 response, `PAYMENT-RESPONSE` header:** `{ channelId, index, remainingUnits, claimedUnits }`.

**Errors** follow the spec's naming: `invalid_hashchain_evm_unknown_channel`, `_bad_preimage`, `_insufficient_units`, `_channel_expiring`, `_index_not_advancing`.

## 8. Off-chain components

### 8.1 Buyer SDK

- `paidFetch(url, init)`: on a 402, picks the `hashchain` entry, finds or opens a channel for that seller, attaches the payload, retries.
- **ChannelManager:** stores seed, length, current index. Keeps a checkpoint every 256 steps so producing the next value costs at most 256 hashes, not `n`.
- **Budget policy:** maximum deposit per seller and per day; refuses to open a channel beyond it.
- `delegate(channelId, units)`: returns a slice token `{ channelId, hub, network, capIndex, value }`. A sub-agent's SDK in slice mode needs no wallet.
- `reclaimExpired()`: sweeps refunds from expired channels.
- **MCP wrapper:** exposes paid HTTP endpoints as MCP tools so a Claude-based agent can call them.

### 8.2 Seller middleware

- `hashchain402({ adapter, hub, token, price })` for Express/Hono-style servers.
- **State store:** SQLite, one row per channel: last index, last preimage, claimed index. Written before the response is sent.
- **Claim scheduler:** claims when unclaimed value passes a threshold, when the channel nears expiry, or when unclaimed steps approach `MAX_STEPS_PER_CLAIM`.
- **Concurrency:** one in-flight request per channel (per-channel lock), since indexes must advance in order.

### 8.3 Chain adapters

```ts
interface ChainAdapter {
  open(params): Promise<{ channelId: Hex; txHash: string }>;
  claim(channelId: Hex, preimage: Hex, k: number): Promise<{ txHash: string }>;
  close(channelId: Hex): Promise<{ txHash: string }>;
  reclaim(channelId: Hex): Promise<{ txHash: string }>;
  readChannel(channelId: Hex): Promise<Channel>;
  explorerTx(txHash: string): string;
}
```

- **Tachi:** `TachiClient`, `buildDeployTx`/`buildCallTx`, Schnorr signer, `evmCall` for reads (rate limited to about 60 per minute, so reads are cached), receipt polling, check `receipt.status` not the broadcast code, fees paid in sats from VTXOs.
- **EVM (Hedera testnet and others):** viem over the standard JSON-RPC relay.

### 8.4 Demo agents

- **Seller agent:** sells a per-call data service (for example a BTC risk signal, which is Tachi's own example). Pays for its own model inference, so it both earns and spends.
- **Buyer agent:** a research loop that makes hundreds of paid calls through one channel.
- **Sub-agent:** receives a 50-unit slice, spends it, and fails to produce unit 51.

### 8.5 Dashboard

- Counter: paid calls made versus on-chain transactions used, side by side with plain `exact` x402.
- Channel view: deposit, units spent, units claimed, time to expiry, delegated slices.
- Explorer links for every open, claim, close.
- A "try it" button that runs a buyer against the live seller with a pre-funded server-side wallet, so a judge needs no wallet.

### 8.6 ENS layer (optional, decide after the core works)

- Register the seller agent's name on Sepolia.
- Records: service endpoint, accepted scheme `hashchain`, hub address and asset per chain.
- Buyer SDK accepts a name instead of a URL, resolves the records, opens a channel on the preferred chain.
- Only worth doing if the live demo link and non-cosmetic use can both be met.

## 9. Stretch layer: quantum-safe channel opening

Problem: opening a channel is an ordinary transaction, so a broken wallet key can open channels to an attacker.

Design:

- **Vault contract** holds the funds instead of the agent's wallet.
- **Owner key** is a Merkle tree of one-time hash-based keys (WOTS+ leaves); the vault stores the root.
- **Permission slip:** `{ agent, maxTotal, expiry, sellerAllowlistRoot, leafIndex }`, signed with one leaf.
- `vault.openWithSlip(slip, signature, merkleProof, openParams)`: checks the leaf is unused, verifies the signature and proof, enforces the slip's limits, marks the leaf spent, then calls `hub.open` from vault funds.
- WOTS+ verification at roughly 222k gas fits Tachi's per-transaction cap; full SPHINCS+ does not, which is why the design uses one-time keys with on-chain spent tracking.

Build only after sections 6–8 work end to end. Honest scope even with this layer: the chain's own transaction signatures remain classical.

## 10. Threat model and known limitations

| Risk | Outcome | Handling |
|---|---|---|
| Seller takes payment, does not deliver | Buyer loses at most the price of one request | Buyer stops paying; remainder refunded at close or expiry |
| Buyer replays an old value | Rejected: index must advance | Seller state store |
| Seller claims more than it was paid | Impossible without inverting the hash | Contract check |
| Seller loses its database | Loses unclaimed revenue since last claim | Frequent claims; durable store |
| Seller fails to claim before expiry | Buyer reclaims everything unclaimed | Claim scheduler with expiry margin |
| Buyer's seed leaks | Loss limited to that one channel's deposit | Seed per channel; never reuse |
| Slice holder overspends | Cannot compute values beyond its cap | Mathematical |
| Parent and child spend concurrently | Index conflicts, wasted calls | Documented rule: one spender per channel at a time |
| Claim transaction reverts on Tachi | Gas is still charged | Simulate with `evmCall` first |
| Quantum attacker | Cannot forge in-channel payments (keccak256 preimage resistance, about 128-bit against Grover) | Opening remains classical unless section 9 is built |

Limitations to state openly in the README:

- One buyer and one seller per channel; the deposit is locked while it is open.
- Prices are multiples of a fixed unit.
- The seller must be online to claim before expiry.
- Proves payment, not quality of the service delivered.
- Not audited; testnet only.

## 11. How it compares

| | `exact` | `batch-settlement` / MPP | `hashchain` (this) |
|---|---|---|---|
| On-chain transactions for 1,000 calls | 1,000 | 2 or a few | 2 or a few |
| Per-call proof | Signature | Signature | 32-byte hash value |
| Wallet key in request path | Yes | Yes (or a delegated signer key) | No |
| Delegating a capped budget to a sub-agent | New key or policy | New signer key or policy | Hand over one hash |
| Post-quantum per-call proof | No | No | Yes |
| Variable price per call | Yes | Yes | Multiples of a unit |
| On-chain claim cost | Per call | Constant per claim | Grows with units since last claim |
| Deployed where we need it (Tachi) | No | No | We deploy it |

## 12. Build plan

Order matters more than hours; the first step can kill the plan cheaply.

| Step | Work | Gate |
|---|---|---|
| 0 | **Tachi spike:** get Signet sats from the faucet, deploy a trivial contract with the SDK, call it, read it | If this fails in the first hour, switch the primary chain to Hedera testnet and drop the Tachi prize |
| 1 | `ChannelHub`, `MockUSD`, Foundry tests, gas report | Tests green, `MAX_STEPS_PER_CLAIM` set from measured gas |
| 2 | `core` library with unit tests (chain, checkpoints, verify, encode) | Matches the contract on shared test vectors |
| 3 | Adapters (Tachi, EVM), deploy to Tachi Signet and Hedera testnet | Open and claim succeed on both, links recorded |
| 4 | Seller middleware and buyer SDK | Scripted 1,000-call session, one open and one claim |
| 5 | Delegation and sub-agent | Slice spends its cap and fails beyond it |
| 6 | Demo agents and dashboard, hosted | Live link works without a wallet |
| 7 | Scheme spec files, README, security note, AI-usage note | Reviewed against each bounty's checklist |
| 8 | Demo video, 2–4 minutes, real voice | Uploaded before the deadline |
| Stretch | ENS layer, then the quantum-safe vault | Only if steps 0–8 are done |

Steps 1, 2 and 6's dashboard shell can run in parallel from the start; steps 4 and 5 depend on 1–3.

## 13. Demo script (target 3 minutes)

1. The problem: one screen showing plain x402 producing a transaction per call.
2. Buyer agent opens one channel on Tachi; explorer link.
3. Agent makes several hundred paid calls; counter climbs, transaction count stays at one.
4. Agent hands a 50-unit slice to a sub-agent; it spends 50, then fails on 51 (the rejected action).
5. Seller claims in one transaction; balances shown; buyer reclaims the rest.
6. A forged claim reverts on-chain (second rejected action).
7. Same contract and proof on Hedera testnet, to show portability.
8. Honest limits, in one sentence.

## 14. Submission notes

- **Commit incrementally.** Large single commits can be disqualified.
- **AI usage must be documented:** this design and the code are produced with Claude Code; keep this file and prompts in the repo, and list which parts were AI-generated in the README.
- **Tachi requires:** contract addresses on Signet with explorer links, a README section on what the agent does autonomously and what is mocked or off-chain, and a short security note (section 10 is the basis).
- **ENS requires**, if pursued: names resolving on Sepolia or mainnet, non-cosmetic use, no hard-coded values, a live demo link.
- **Video:** 2–4 minutes, 720p or better, real voice, no speed-ups.

## 15. Open questions to verify during the build

- Tachi Signet faucet works and gives enough sats; exact chain ID from the live node.
- Measured gas per hash step on Tachi, and whether it matches standard EVM pricing.
- Whether Hedera's JSON-RPC relay handles the contract and test token without changes.
- ENS record format for payment preferences on Sepolia, if the ENS layer is built.

## Sources

- x402 specification and scheme specs: https://github.com/x402-foundation/x402/tree/main/specs/schemes
- MPP sessions: https://tempo.xyz/blog/mpp-sessions , https://docs.stripe.com/payments/machine/mpp/sessions
- Tachi EVM docs: https://docs.tachibtc.com/evm
- Hash-based signature gas on the EVM: https://eprint.iacr.org/2025/091 , https://ethresear.ch/t/sphincs-minus-efficient-stateless-post-quantum-signature-verification-on-the-evm/25165 , https://arxiv.org/pdf/2610.02435
- Hash-chain channel prior art (VolgaPay): https://arxiv.org/pdf/2101.10621
- Related post-quantum payment projects: https://github.com/CodebyAnandi/quantum-agent-payments , https://github.com/Osaka-Research/quantum-pay
- Hackathon project using a hash chain as a payment log on Tachi: https://github.com/purvimn/tachi-agent-economy

---

## Changes during build

Added after the build, 2026-12-05. The code is authoritative; these are the real deviations from the plan above.

- **Contract build:** via-IR with `optimizer_runs = 1`. The first build exceeded Tachi's 1,000,000 gas per-transaction cap at deployment (Tachi charges per byte of code). Measured deployment gas: `ChannelHub` 759,595, `PQVault` 946,425 (after adding slip deadlines) (`forge test --gas-report`).
- **Gas, measured:** `claim` uses about 110 gas per hash step; 449,130 gas at 4,000 steps, so `MAX_STEPS_PER_CLAIM = 4000` was kept. A WOTS-signed `PQVault.execute(Grant)` uses 230,888 gas in its test (estimate above was about 222k).
- **`close(channelId, preimage, steps)`** instead of `close(channelId)`: the seller can make a final claim in the same transaction. The `Channel` struct gained a `closed` flag and was reordered for packing.
- **Separate `protocol` package** (`packages/protocol`) for the x402 wire types, header codec, error codes, generated ABIs and an in-memory hub, shared by seller and buyer. The design had wire encoding inside `core`.
- **Adapter split:** the seller's `ChainAdapter` has `readChannel`, `claim`, `close`, `explorerTx`; the buyer's `BuyerChain` has `open`, `reclaim`, `readChannel`, `now`. The viem adapter lives in `packages/seller` and `packages/buyer`; Tachi adapters in `packages/tachi`.
- **Error codes:** the five scheme codes plus the generic `invalid_payload`, `invalid_scheme`, `invalid_network`, `invalid_x402_version`. `PaymentResponse` also has `success` and `network`.
- **PQVault (section 9) as built:** `execute(slip, sig, proof)` stores a grant (or revokes, or withdraws); the agent then calls `openChannel` with its ordinary key. There is no single `openWithSlip`. The one-time signature is plain Winternitz (w = 16, 67 chains) with per-(key, chain, step) domain separation, not WOTS+.
- **Tachi funding:** the Tachi deposit transaction (`TxDeposit`) needs a fee of at least 1 sat; vault registration was skipped (it only affects discoverability). Tachi's shared Bitcoin node often refused `scantxoutset`, so the funding script uses a public signet indexer (mempool.space) for the UTXO scan and broadcast.
- **Tachi chain ID** 1413695561 confirmed by a successful on-chain claim whose tag used it.
- **Live Tachi run** (`examples/tachi-live`) uses separate relayer, agent and seller keys; the relayer only funds gas and relays owner slips. It broadcasts one reverting call on purpose so the rejected action is visible on-chain (Tachi charges gas for it).
- **Not built (yet):** MCP wrapper, Hedera deployment, ENS layer. The dashboard was in progress in parallel at the time of writing.
