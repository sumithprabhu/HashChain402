# Demo video script (target 3:30, hard limits 2:00–4:00)

ETHGlobal rules: 720p or better, recorded on a computer (not a phone), your own voice (no text-to-speech or AI voiceover), no speed-up, no music-over-text, intro under 20 seconds.

Before recording:
- `npm run dashboard`, open http://localhost:3000 in a clean browser window at 1280×720 or larger.
- Open these tabs in advance: home `/`, `/demo`, `/docs/buyer`, and the Tachi explorer links below.
- Optional for a live run in the video: `/demo` → "Run live on Tachi" (about 25 s, about 600 test sats). Otherwise use "Replay last real run" — it is the real run from the log and says so.

| Time | Screen | What to say (your own words; this is a guide) |
|---|---|---|
| 0:00–0:15 | Home, hero | "This is Hashchain402: a new x402 payment scheme where AI agents pay per API call by revealing the next value of a hash chain instead of signing a payment. It runs on Bitcoin through Tachi." |
| 0:15–0:45 | Home, scroll to "How it works" | "The problem: with x402 today, every paid call is a signed payment, and the key holding the money signs every one. Batching schemes reduce transactions but still need a signature per call. We use an old idea, PayWord from 1996: the agent hashes a secret n times and locks the last value on-chain with a deposit. Paying one more unit means revealing one step back. The seller checks it with a single hash. No one can compute the next value without breaking keccak256." |
| 0:45–1:10 | Home, SDK code section | "It ships as an SDK. A seller adds one middleware to a route. An agent swaps fetch for paidFetch. And delegate hands a sub-agent a capped budget as a single hash — no key, no transaction." |
| 1:10–2:20 | `/demo`, run or replay | Narrate while it plays: "Here is a real run on Tachi Signet. The owner grants the agent a budget with a hash-based signature. The agent's first call gets a 402, it opens a channel… and now 100 paid calls go through with zero transactions. It hands 20 units to a sub-agent with no wallet; the sub-agent spends them and call 21 is refused. The agent tries to open a channel to a seller the owner never approved, and the vault rejects it on-chain. Finally the seller claims all 120 calls in one transaction: 2 payment transactions instead of 120." |
| 2:20–2:45 | Explorer tabs | Show the grant, the rejected `SellerNotAllowed` transaction and the single claim on signet.tachibtcscan.com. "Everything you saw is on-chain on Tachi." |
| 2:45–3:10 | Home, PQVault card or `/docs/pqvault` | "The owner side is quantum-safe: the vault's owner key is a Merkle tree of one-time Winternitz keys, so granting, revoking and withdrawing need only hashes. A stolen agent key can at most spend the granted budget on approved sellers." |
| 3:10–3:30 | Home, limitations / docs | "Honest limits: it's testnet, not audited, the chain's own transaction signatures are still classical, and it proves payment, not quality of service. Next: propose hashchain as an official x402 scheme and add more chains. Docs, spec and code are in the repo. Thanks." |

Explorer links (current deployment, from `examples/tachi-live/last-run.json` and `examples/tachi/deployment.json`):
- Owner grant (hash-signed): https://signet.tachibtcscan.com/tx/85050fc76c595835ffa1cf075cd2fbc4a126d11a4a330c536c5a5b416f1b6d6e
- Channel open: https://signet.tachibtcscan.com/tx/d5a831cae599909fd20f30ed23b78f054290e549e9e819f09a4d1d4f1e51cf2a
- Rejected (`SellerNotAllowed`): https://signet.tachibtcscan.com/tx/51e98daedcf8808c882cf2a5dd142733804642ff1778fa25ea90214309045e24
- Claim of 120 units: https://signet.tachibtcscan.com/tx/fa2cba7643e43e4754268d89d650eed21c98f86ce720defad26b3a808ade9aa0

If you press "Run live on Tachi" during recording, the links shown on the page will be the new run's, not these.

Live judging (finalists): 4 minutes of demo + 3 minutes of Q&A. Likely questions and short answers:
- *Why not x402 batch-settlement?* Same transaction savings, but it signs a voucher per call with the money key and cannot hand a sub-agent a budget without a new key. Ours needs no per-call signature and delegates with one hash.
- *What is actually post-quantum?* Per-call payments and every owner decision (grant, revoke, withdraw). Not the chain's own transaction signatures.
- *What stops the seller cheating?* It can only claim values it was given; the contract checks the hash chain. *The buyer?* It cannot un-reveal a value; at most it stops paying, losing the seller one call.
- *What did you build vs. reuse?* Everything in the repo was built during the hackathon; see the README's build list and AI_USAGE.md.
