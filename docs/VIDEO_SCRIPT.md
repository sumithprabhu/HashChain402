# Demo video script (target 3:50, hard limits 2:00–4:00)

ETHGlobal rules: 720p or better, recorded on a computer (not a phone), your own voice (no text-to-speech or AI voiceover), no speed-up, no music-over-text, intro under 20 seconds.

Before recording:
- `npm run dashboard`, open http://localhost:3000 in a clean browser window at 1280×720 or larger.
- Open these tabs in advance: home `/`, `/demo` (the ENS panel is at the top: `/demo#ens`), and the Tachi explorer links below. You can use the live site https://hashchain402.vercel.app instead of localhost; its live-run button is disabled, so use Replay there.
- Optional for a live run in the video: `/demo` → "Run live on Tachi" (about 25 s, about 600 test sats). Otherwise use "Replay last real run" — it is the real run from the log and says so.

| Time | Screen | What to say (your own words; this is a guide) |
|---|---|---|
| 0:00–0:15 | Home, hero | "This is Hashchain402: a new x402 payment scheme where AI agents pay per API call by revealing the next value of a hash chain instead of signing a payment. It runs on Bitcoin through Tachi." |
| 0:15–0:45 | Home, scroll to "How it works" | "The problem: with x402 today, every paid call is a signed payment, and the key holding the money signs every one. Batching schemes reduce transactions but still need a signature per call. We use an old idea, PayWord from 1996: the agent hashes a secret n times and locks the last value on-chain with a deposit. Paying one more unit means revealing one step back. The seller checks it with a single hash. No one can compute the next value without breaking keccak256." |
| 0:45–1:05 | Home, SDK code section | "It ships as an SDK. A seller adds one middleware to a route. An agent swaps fetch for paidFetch. And delegate hands a sub-agent a capped budget as a single hash — no key, no transaction." |
| 1:05–1:30 | `/demo#ens` (press Resolve) | "The agent knows the seller only by its ENS name, riskdesk.hashchain402.eth. Your browser reads its records live from Sepolia: the endpoint, the payment scheme, the contract and token on Tachi, and the payTo address. x402 itself never checks who you pay, so the SDK checks every 402 against the name. The genuine offer matches. An impostor that swaps the payment address is refused before any money moves." |
| 1:30–2:35 | `/demo`, scroll to the replay, run or replay | Narrate while it plays: "Here is a real run on Tachi Signet. The owner grants the agent a budget with a hash-based signature, approving the seller by its ENS name. The agent's first call gets a 402, it opens a channel… and now 100 paid calls go through with zero transactions. It hands 20 units to a sub-agent with no wallet; the sub-agent spends them and call 21 is refused. The agent tries to open a channel to a seller the owner never approved, and the vault rejects it on-chain. Finally the seller claims all 120 calls in one transaction: 2 payment transactions instead of 120." |
| 2:35–2:55 | Explorer tabs | Show the grant, the rejected `SellerNotAllowed` transaction and the single claim on signet.tachibtcscan.com. "Everything you saw is on-chain on Tachi." |
| 2:55–3:20 | Home, PQVault card or `/docs/pqvault` | "The owner side is quantum-safe: the vault's owner key is a Merkle tree of one-time Winternitz keys, so granting, revoking and withdrawing need only hashes. A stolen agent key can at most spend the granted budget on approved sellers." |
| 3:20–3:50 | Home, limitations / docs | "Honest limits: it's testnet, not audited, the chain's own transaction signatures are still classical, and it proves payment, not quality of service, and the demo seller's ENS endpoint is a local address because the seller runs on our machine. Next: propose hashchain as an official x402 scheme and add more chains. Docs, spec and code are in the repo. Thanks." |

Explorer links (current deployment, from `examples/tachi-live/last-run.json`):
- Owner grant (hash-signed, seller allow-listed by ENS name): https://signet.tachibtcscan.com/tx/ab90ba6c439e9407ca7fd51bb47fb3ae8c3938dc33eb0ed5256797c58917ce5b
- Channel open: https://signet.tachibtcscan.com/tx/355fff57cd69c2604bb24484eb977dcd4f12220f6b2a965cbdd31c2f395f8e40
- Rejected (`SellerNotAllowed`): https://signet.tachibtcscan.com/tx/22315f1fc1254e06c47e485c8a675bf03e999861f1681d83c486d2882ba70c46
- Claim of 120 units: https://signet.tachibtcscan.com/tx/d687dad825b7abce1f4e7ec8053fdcf601eab39c94e4784812c671e104f8e544
- ENS name on Sepolia: https://sepolia.app.ens.domains/riskdesk.hashchain402.eth

If you press "Run live on Tachi" during recording, the links shown on the page will be the new run's, not these.

Live judging (finalists): 4 minutes of demo + 3 minutes of Q&A. Likely questions and short answers:
- *Why not x402 batch-settlement?* Same transaction savings, but it signs a voucher per call with the money key and cannot hand a sub-agent a budget without a new key. Ours needs no per-call signature and delegates with one hash.
- *What is actually post-quantum?* Per-call payments and every owner decision (grant, revoke, withdraw). Not the chain's own transaction signatures.
- *What stops the seller cheating?* It can only claim values it was given; the contract checks the hash chain. *The buyer?* It cannot un-reveal a value; at most it stops paying, losing the seller one call.
- *Why ENS?* x402 has no discovery and no payee check: whoever answers the URL names the payTo. The name publishes the payTo, network, hub and token; the SDK refuses any 402 that differs, and the owner approves sellers by name.
- *What did you build vs. reuse?* Everything in the repo was built during the hackathon; see the README's build list and AI_USAGE.md.
