# Hashchain402

An x402 payment scheme in which an AI agent pays for each HTTP call by revealing the next value of a keccak256 hash chain, so there is no signature per payment, and a capped budget can be handed to a sub-agent as a single hash.

Built for ETHGlobal "Agentic Markets" (December 2026). Design and research notes: [docs/DESIGN.md](docs/DESIGN.md). Scheme spec: [spec/scheme_hashchain.md](spec/scheme_hashchain.md), [spec/scheme_hashchain_evm.md](spec/scheme_hashchain_evm.md). Security note: [SECURITY.md](SECURITY.md). AI usage: [AI_USAGE.md](AI_USAGE.md).

## What you get

Hashchain402 is a protocol, delivered as an SDK and contracts. It is not a hosted service: a seller adds one middleware, an agent swaps `fetch` for `paidFetch`, and the contracts settle.

| Layer | What it is | Where |
|---|---|---|
| Protocol | The `hashchain` x402 scheme, written in the x402 spec format | [spec/](spec/) |
| Contracts | `ChannelHub` (hash-chain channels) and `PQVault` (budgets granted by a hash-based, post-quantum owner key), live on Tachi Signet | [contracts/](contracts/) |
| SDK | npm package `hashchain402`: `hashchain402/seller` (middleware), `hashchain402/buyer` (`paidFetch`, `delegate`), `hashchain402/tachi`, `/core`, `/protocol`. Not on npm yet; build it from [packages/sdk](packages/sdk) | [packages/sdk/README.md](packages/sdk/README.md), [API.md](packages/sdk/API.md) |
| Website | Landing page, live demo (`/demo`) and SDK docs (`/docs`) | [apps/dashboard](apps/dashboard) |

## The problem

Agents make many small paid calls. Plain x402 `exact` settles every call on-chain. x402 `batch-settlement` and Stripe/Tempo MPP sessions fix that with a deposit and a signed voucher per call, settled in batches. That works, but:

- the key that controls the money (or a delegated signer key) signs every request, so it sits in the request path;
- giving a sub-agent a smaller budget means issuing it a key or deploying a policy;
- every per-call proof depends on an elliptic-curve signature.

## How it works

PayWord (Rivest and Shamir, 1996) applied to x402. The buyer picks a secret seed and hashes it `n` times. The last value (the anchor) goes on-chain with a deposit of `n × unitPrice`. Paying `k` more units means revealing the value `k` steps further back. The seller checks it by hashing forward `k` times. It cannot compute values it was not given, because that would mean inverting keccak256.

```
 OWNER (cold, hash-based key)          AGENT (hot, ordinary key)            SELLER
 Merkle root of 2^h WOTS keys
        │
        │ 1. Grant slip signed with one WOTS leaf:
        │    budget, expiry, seller allow-list
        ▼
 ┌──────────────┐  2. openChannel(seller, price, n,   ┌──────────────┐
 │   PQVault    │◀──── anchor, expiry, salt, proof) ───│ buyer SDK    │
 │ checks grant │                                      │ seed → h_1 … │
 └──────┬───────┘                                      │ h_n = anchor │
        │ 3. ChannelHub.open: deposit n × unitPrice    └──────┬───────┘
        ▼                                                     │
 ┌──────────────┐                                             │ 4. per call (HTTP, no tx):
 │  ChannelHub  │                                             │    PAYMENT-SIGNATURE =
 │ tip = anchor │                                             │    {channelId, index i,
 └──────▲───────┘                                             │     preimage h_(n-i)}
        │ 6. claim(preimage, k): hash k times == tip?        ▼
        │    pay k × unitPrice to seller            ┌──────────────────┐
        └───────────────────────────────────────────│ seller middleware│
                                                    │ 5. hash forward, │
                                                    │ store, serve     │
                                                    └──────────────────┘

 Delegation: agent ── slice token {value h_(n-b), ...} ──▶ sub-agent (no wallet)
             the sub-agent can pay any index up to b and no further.
```

- **Per-call proof:** one 32-byte value. Verification is `index − lastIndex` keccak256 steps.
- **Delegation:** the value at cumulative index `b` lets its holder pay every index up to `b` and nothing beyond. The SDK's `delegate(channelId, units)` returns a JSON slice token; `SliceClient` pays from it with no wallet.
- **Settlement:** the seller calls `claim(channelId, preimage, k)` whenever it likes; the contract hashes `k` times, compares with the stored tip, pays `k × unitPrice`, moves the tip. At most 4,000 steps per claim so a claim fits Tachi's 1,000,000 gas transaction cap.
- **Close / refund:** the seller can `close` early (refunds the rest to the buyer); after `expiry` the buyer `reclaim`s whatever was not claimed.
- **PQVault (optional funding path):** the owner's key is a Merkle tree of one-time Winternitz (WOTS, w = 16, keccak256) keys. Every owner decision (grant, revoke, withdraw) is signed with one unused leaf. The agent's ordinary key can then only open channels inside that grant, with the vault as buyer, so refunds go back to the vault.

## What is live on Tachi Signet

Chain ID 1413695561 (CAIP-2 `eip155:1413695561`). From [examples/tachi/deployment.json](examples/tachi/deployment.json) and [examples/tachi/smoke-result.json](examples/tachi/smoke-result.json):

| What | Address / transaction |
|---|---|
| `ChannelHub` | `0xd8232d175930e0ddf72103eb8296afff58e586ac` — [deploy tx](https://signet.tachibtcscan.com/tx/b8c9d323133d937d0162e0dc6fcdc50fc9842e0d2158bf17b1fd090ce2ef95fe) |
| `MockUSD` (test token, anyone can mint) | `0x561a05d34e611fc3648ce13c5e4c840b9f897b0e` — [deploy tx](https://signet.tachibtcscan.com/tx/551ac4f1a69454d74ea6bfc69938fb261f9f6ae07667e70f9507c6123c19675a) |
| `PQVault` (owner tree height 6 = 64 one-time keys, root `0x65ff11fc…874c`) | `0x2558ca4823df700567ae032aba3824fe23eaeecc` — [deploy tx](https://signet.tachibtcscan.com/tx/812391f508f617e8708fb4dd6926880cbde78d350518d72ba093bdc7f8d4ab9c) |
| Mint 10 mUSD to the vault | [tx](https://signet.tachibtcscan.com/tx/8a71aa14f310c49a257916698e271d6de7807cd442e7fab52314abaf51826b9a) |
| WOTS-signed grant (leaf 0) to the agent | [tx](https://signet.tachibtcscan.com/tx/34c34b09ca10e7aa2c1cc1e06c64db0658d3bcc64ac387e4401c4ed3972c1330) |
| Channel `0x8a6f5643…453b` opened through the vault | [tx](https://signet.tachibtcscan.com/tx/8094fec2e52624f576919e7a5e1b96caaab85cd34b92803076a62f0b94cf15a4) |
| 120 off-chain payments settled in one claim | [tx](https://signet.tachibtcscan.com/tx/0f9d74069c8ab48717d8e8f701e71b2d918b16b714e15bb6dc382f109d7b28c7) |

Deployer: `0xc5567b4af3dfd4ce319bc548295bad17f1b7c819`. The smoke test also sends a forged one-unit claim; it is rejected by the contract during simulation (`evmCall`) and never broadcast, because Tachi charges gas for reverted transactions. In this smoke test one key plays deployer, agent and seller.

**Live run with separate keys** ([examples/tachi-live/last-run.json](examples/tachi-live/last-run.json), `npm run demo:tachi`): relayer, agent and seller are separate Tachi accounts; the owner signs with a hash-based key; the sub-agent has no wallet. Payments go over HTTP on localhost to the `hashchain402` seller.

| Step | Transaction | Gas on Tachi |
|---|---|---|
| Owner grant, WOTS leaf 1 of 64, relayed by a key with no authority | [tx](https://signet.tachibtcscan.com/tx/85050fc76c595835ffa1cf075cd2fbc4a126d11a4a330c536c5a5b416f1b6d6e) | 278,687 |
| Agent's first call gets a 402; it opens a 120-unit channel through the vault | [tx](https://signet.tachibtcscan.com/tx/d5a831cae599909fd20f30ed23b78f054290e549e9e819f09a4d1d4f1e51cf2a) | 237,841 |
| 100 paid calls by the agent, 20 by a sub-agent from a slice token; sub-agent call 21 refused with 402 | none (off-chain) | 0 |
| Rejected action: agent tries `openChannel` to a seller outside the allow-list; reverts `SellerNotAllowed` (broadcast on purpose, status 0) | [tx](https://signet.tachibtcscan.com/tx/51e98daedcf8808c882cf2a5dd142733804642ff1778fa25ea90214309045e24) | 28,409 |
| Seller claims all 120 units in one transaction | [tx](https://signet.tachibtcscan.com/tx/fa2cba7643e43e4754268d89d650eed21c98f86ce720defad26b3a808ade9aa0) | 87,816 |

Summary recorded by that run: 120 paid calls, 2 payment-path transactions (open, claim) instead of 120 for per-call x402, 634 sats of gas in total, about 1.3 ms per HTTP call on localhost.

## What the agent does on its own, and what is mocked

Autonomous (code, no human step): on a 402 the buyer SDK picks the `hashchain` offer, opens a channel within its budget policy (through the PQVault grant when configured), pays each call, retires channels the seller refuses, delegates slices, and reclaims expired channels. The seller middleware verifies and records each payment, and its scheduler claims on-chain by threshold, before `MAX_STEPS_PER_CLAIM`, and before expiry.

Mocked or off-chain: the token is `MockUSD` (no value, anyone can mint); the seller service is a toy "BTC risk signal" on a local HTTP server; the "agents" are scripted TypeScript, not an LLM loop (no LLM or MCP wrapper is in the repo); payment state lives in the seller's local SQLite file and the buyer's memory or JSON file; the owner's WOTS seed is a local file.

## Run it

Requirements: Node 22.13+ (uses the built-in `node:sqlite`), Foundry (`forge`, `anvil`).

```sh
npm install
(cd contracts && forge build)   # ABIs/bytecode into contracts/out (needed by the demo and Tachi scripts)
npm test                        # 35 TypeScript tests (node --test): core, protocol, seller, buyer
(cd contracts && forge test)    # 35 Foundry tests: 20 ChannelHub, 15 PQVault/WOTS
npm run demo                    # spawns anvil on a free port, runs the demo, stops anvil
# or against your own anvil:  anvil &  RPC_URL=http://127.0.0.1:8545 npm run demo
npm run quickstart              # the SDK as a consumer uses it: seller + agent, 5 paid calls, one claim
npm run dashboard               # website on http://localhost:3000 (home, /demo, /docs)
npm run build:sdk               # build the hashchain402 package into packages/sdk/dist
```

The local demo deploys the contracts on anvil, has the owner grant the agent a budget with a WOTS signature, serves a toy paid endpoint, makes 200 paid calls through one vault-opened channel, hands a 30-unit slice to a wallet-less sub-agent (call 31 is refused with a 402, a forged payment gets `invalid_hashchain_evm_bad_preimage`), lets the seller claim, and reclaims the rest after expiry. One run printed: 230 paid calls, 6 on-chain transactions (grant, open, 3 claims, reclaim), 0 signatures per payment.

If `contracts/` ABIs change, regenerate `packages/protocol/src/abi.ts` with `node packages/protocol/scripts/gen-abi.cjs`.

### Tachi Signet scripts

Tachi has its own SDK (no `eth_*` JSON-RPC), Schnorr-signed transactions, gas paid in sats from VTXOs, and a 1,000,000 gas cap per transaction.

```sh
# 1. Funding (one-time, needs signet BTC from a faucet): spike/tachi
cd spike/tachi && npm install
node keygen.mjs        # creates .key (Tachi EVM key, git-ignored), prints EVM address
node wallet.mjs        # creates .mnemonic (signet BTC wallet, git-ignored), prints the faucet address
node fund.mjs          # resumable: signet BTC -> TAURUS vault -> Tachi VTXO -> owned by the EVM key
cd ../..

# 2. Deploy ChannelHub, MockUSD, PQVault and run a WOTS-signed grant (writes examples/tachi/deployment.json)
npx tsx examples/tachi/deploy.ts          # key from TACHI_KEY or spike/tachi/.key
# 3. Open a channel via the vault, pay 120 units off-chain, claim once, try a forged claim
npx tsx examples/tachi/channel-smoke.ts   # writes examples/tachi/smoke-result.json
# 4. Full live run: grant, HTTP payments, slice, rejected action, claim (writes examples/tachi-live/last-run.json)
npm run demo:tachi                         # options: -- --calls 50 --slice 10 --no-reject --json
```

The live run creates separate agent and seller keys in `examples/tachi-live/.keys.json` (git-ignored) and funds their gas from the deploy key. Each run uses one more owner leaf; used leaves are listed in `examples/tachi/deployment.json`.

## Repo layout

| Path | What |
|---|---|
| `contracts/src` | `ChannelHub` (channels), `PQVault` (hash-signed owner grants), `WOTS` (library), `MockUSD` (test token). Foundry, Solidity 0.8.28, Cancun, via-IR |
| `contracts/test` | Foundry tests incl. fuzzed fund conservation and gas measurements |
| `packages/core` | Hash chain with checkpoints, `verifyAdvance`, slices, WOTS signer, owner key tree, seller allow-list tree |
| `packages/protocol` | x402 v2 wire types and header codec, error codes, generated ABIs, viem channel reader, in-memory hub for tests |
| `packages/seller` | `hashchain402()` Hono middleware, SQLite channel store, claim scheduler, `ChainAdapter` (viem) |
| `packages/buyer` | `HashchainBuyer.paidFetch`, budget policy, `delegate()`, `SliceClient`, `reclaimExpired()`, direct and vault buyer chains |
| `packages/sdk` | The publishable `hashchain402` npm package: bundles the packages above behind subpath exports; [API.md](packages/sdk/API.md) lists every export |
| `packages/tachi` | Tachi account (Schnorr signing, VTXO gas, receipts), seller adapter and buyer chains for Tachi |
| `examples/quickstart` | Minimal seller + agent using only `hashchain402/...` imports (`npm run quickstart`) |
| `examples/local-demo` | End-to-end demo on anvil (`npm run demo`) |
| `examples/tachi` | Tachi Signet deploy and smoke scripts, with their recorded results |
| `examples/tachi-live` | Live run on Tachi Signet over HTTP with separate keys (`npm run demo:tachi`), with its recorded event log |
| `spike/tachi` | First Tachi experiments and the signet BTC → Tachi funding pipeline |
| `spec/` | x402 scheme spec (`hashchain`) and EVM binding |
| `docs/DESIGN.md` | Research, design and build plan written before the code |

`apps/dashboard` is the website (Next.js): a landing page, SDK docs at `/docs`, and the demo at `/demo`. The demo replays the last real Tachi run from `examples/tachi-live/last-run.json` and lists the live contracts. Its **Run live on Tachi** button calls `/api/run`, which runs `runLiveDemo` against Tachi Signet and streams the events; it needs the Tachi keys (env vars `TACHI_KEY`, `TACHI_OWNER_SEED`, `TACHI_SELLER_KEY`, `TACHI_AGENT_KEY`, or the git-ignored key files), allows one run at a time with a 60 s cool-down, and falls back to replay when keys are missing. Run it with `npm run dashboard`.

## How it compares

| | x402 `exact` | x402 `batch-settlement` / MPP sessions | `hashchain` (this) |
|---|---|---|---|
| On-chain transactions for 1,000 calls | 1,000 | A few (deposit, claims) | A few (open, claims) |
| Per-call proof | EIP-712 signature | Signed cumulative voucher | 32-byte hash preimage |
| Key that controls funds in the request path | Yes | Yes, or a delegated signer key | No (the seed is per channel) |
| Capped budget for a sub-agent | New key or policy | New signer key or policy | Hand over one hash |
| Per-call proof depends on a signature scheme | Yes | Yes | No, keccak256 only |
| Price per call | Any amount | Any amount up to a ceiling (dynamic pricing) | Multiples of a fixed unit |
| On-chain claim cost | n/a | Roughly constant per claim | Grows with units since last claim (about 110 gas per step) |
| Multi-channel batch claim, facilitator | Yes | Yes | No (seller verifies locally; one channel per claim) |

Batching many calls into few transactions is not new; `batch-settlement` and MPP already do it. What is new here: no per-call signature, delegation by handing over one hash, and an authority path (owner grant → channel → payment) that uses only hash-based checks inside the contracts. The efficiency difference per request (one hash versus one signature check) is small.

## Limitations

- Not audited. Testnet only. The token is a mock.
- One buyer and one seller per channel; the deposit is locked until close or expiry. No top-up.
- Prices are multiples of a fixed unit price.
- The seller must be online to claim before expiry; claims revert at or after `expiry`, and the buyer can then reclaim everything unclaimed.
- Proves payment, not delivery: the seller records a payment before it serves, so a dishonest seller can keep the price of one request.
- Parent and sub-agent must not spend on the same channel at the same time. The SDK avoids this by moving the parent past the slice.
- "Post-quantum" is partial. Payments and owner grants use only keccak256, but every transaction is still signed with the chain's classical key (Schnorr on Tachi), the agent key that opens channels is classical, and WOTS keys are one-time (the vault refuses a used leaf, but signing two different slips with the same leaf off-chain leaks the key).
- The seller trusts its RPC for channel state (existence, deposit, expiry, tag); the payment check itself is local.
- Claim cost grows linearly with units since the last claim (max 4,000 steps per claim).
- Details: [SECURITY.md](SECURITY.md).

## Prize tracks

- **Tachi — Best Agentic App on Bitcoin:** targeted. Contracts deployed on Tachi Signet; a live run with separate agent, sub-agent and seller roles, a hash-signed spending grant, an on-chain rejected action and one settlement claim (links above); Tachi adapters in `packages/tachi`.
- **ENS:** planned, not started. No ENS code in the repo.
- **Hedera:** planned, not started. The viem adapter targets any standard EVM JSON-RPC, but nothing has been deployed to Hedera.

## AI usage

The project was designed and built with Claude Code (Anthropic), using sub-agents. The human team member chose the idea, directed and reviewed the work, and did the faucet and funding steps. Effectively all code and documentation was AI-generated under that direction. [docs/DESIGN.md](docs/DESIGN.md) is the planning and spec artifact the build followed. Details: [AI_USAGE.md](AI_USAGE.md).

## What was built during the hackathon

Everything. The repository started empty; the first commit is dated 2026-12-05 and every commit is from the hackathon. In order (`git log`):

1. Design doc and `ChannelHub` with 20 Foundry tests.
2. `PQVault` and the `WOTS` library with 13 tests.
3. `core` TypeScript library (hash chain, WOTS signer, owner key tree) and a local end-to-end script.
4. Tachi Signet spike: funding pipeline (signet BTC → TAURUS vault → VTXO) and deploy scripts.
5. `protocol` package (x402 v2 wire format, errors, ABIs) and `seller` middleware with SQLite store and claim scheduler.
6. `buyer` SDK: `paidFetch`, budgets, delegation slices, reclaim.
7. Local anvil demo.
8. Tachi adapters, deploy to Tachi Signet, funding via a public signet indexer when Tachi's node scan was busy, and the on-chain smoke test.
9. Live Tachi Signet run with separate keys over HTTP (`examples/tachi-live`).
10. These documents (README, spec, security note, AI usage).
11. `PQVault` fixes from review (slip deadlines, channels bounded by the grant) and a redeploy to Tachi Signet.
12. The `hashchain402` npm package (`packages/sdk`), tested from a packed tarball in a separate project, and `examples/quickstart`.
13. The website: landing page, `/demo`, and ten pages of SDK docs.
