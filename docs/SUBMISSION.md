# ETHGlobal submission text (draft — edit before pasting)

Fill in the GitHub URL, the website URL (if hosted) and the video once they exist.

## Project name
Hashchain402

## Short description (one line)
AI agents pay per API call by revealing the next hash — no per-call signature, budgets delegated as one hash, a post-quantum owner key.

## Description
Hashchain402 is a new x402 payment scheme for AI agents, shipped as an SDK plus contracts and live on Tachi Signet (EVM on Bitcoin).

Today an agent paying with x402 signs a payment for every call, and the key holding the money is in the request path. Batching schemes cut transactions but still sign a voucher per call. Hashchain402 uses PayWord-style hash chains instead: the agent locks a deposit and commits to the end of a keccak256 hash chain; each paid call reveals the previous value; the seller verifies it with one hash and settles many calls in one claim.

That gives three properties signed vouchers do not have: no signature per payment, a spending limit built into the deposit, and delegation by handing a sub-agent one hash value — it can pay up to that point and mathematically no further.

On top sits PQVault: the owner's key is a Merkle tree of one-time Winternitz (hash-based, post-quantum) keys. The owner signs grants for agents (budget, expiry, seller allow-list); the agent's ordinary key can only open channels inside that grant, with refunds returning to the vault.

In a live run on Tachi Signet: 120 paid calls over HTTP settled with 2 payment transactions (open + claim) instead of 120; a sub-agent spent its 20-unit slice and was refused on call 21; an attempt to pay an unapproved seller was rejected on-chain.

## How it's made
- Contracts (Solidity 0.8.28, Foundry): `ChannelHub` (hash-chain channels with incremental claims sized to fit Tachi's 1M gas per-transaction cap), `PQVault` (WOTS over keccak256, Merkle owner tree, one-time leaf bitmap, slip deadlines), `WOTS` library. 35 Foundry tests including a 512-run fuzz of fund conservation. Built via-IR with size optimisation because Tachi charges deployment by code size against the 1M gas cap.
- SDK (TypeScript, viem, Hono): seller middleware implementing the x402 v2 `hashchain` scheme with a SQLite channel store and claim scheduler; buyer `paidFetch`, budgets, `delegate()` slices and a wallet-less slice client; packaged as the `hashchain402` npm package with subpath exports and tested from a packed tarball. 35 TypeScript tests.
- Tachi: a Tachi adapter that signs EVM transactions with BIP-340 Schnorr, pays gas from VTXOs, serialises transactions per key and checks receipt status; funding from signet BTC into a TAURUS vault and onto the Tachi ledger (we read UTXOs from a public signet indexer when the shared node's scan was busy).
- Spec: `spec/scheme_hashchain.md` and an EVM binding in the x402 spec format.
- Website (Next.js): landing page, SDK docs, and a demo page that replays the recorded Tachi run or runs it live.
- Built with Claude Code and sub-agents under human direction; see AI_USAGE.md.

## Partner prize: Tachi — Best Agentic App on Bitcoin
How we used Tachi: all contracts are deployed on Tachi Signet and the full agent flow runs there — hash-signed owner grant, an agent opening a channel through the vault, paid HTTP calls, a sub-agent slice, an on-chain rejected action (`SellerNotAllowed`) and a single settlement claim. This covers Tachi's suggested directions: agent-to-agent x402 payments with spending limits, receipts and usage-based billing, and guarded agentic actions with both an allowed and a rejected action.
- Contracts and transactions: see README "What is live on Tachi Signet" (`examples/tachi/deployment.json`, `examples/tachi-live/last-run.json`).
- What the agent does autonomously and what is mocked: README section of that name.
- Security note: SECURITY.md (key custody, spending controls, trusted services, limitations).

Feedback for Tachi (from building): the EVM docs were clear and the SDK worked; friction points were (1) the faucet requires an X post, (2) funding needs several steps (L1 deposit → vault → TxDeposit → ledger transfer to the EVM key) that a single helper would simplify, (3) the shared signet node often answered `scantxoutset` with "Scan already in progress", (4) a `TxDeposit` with fee 0 is rejected ("fee below minimum") though the SDK defaults to 0, and (5) the 1M gas cap includes code deposit, so contracts over ~4.5 KB need size optimisation — worth stating in the docs.

## Links
- GitHub: <add>
- Website / demo: <add if hosted>
- Video: <add>
