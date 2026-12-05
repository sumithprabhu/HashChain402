import { Callout, DocLink, H2, Table } from "@/components/docs/Doc";
import { repoFile } from "@/lib/site";

export default function Introduction() {
  return (
    <>
      <p className="lead">
        Hashchain402 is a new <a href="https://www.x402.org/">x402</a> payment scheme, <code>hashchain</code>, shipped as a TypeScript SDK plus Solidity contracts. An AI agent pays for each HTTP call by
        revealing the next value of a keccak256 hash chain instead of signing a payment.
      </p>
      <Callout kind="warn" title="Status">
        <p>
          Hackathon code: testnet only, not audited, with a mock token. It is live on Tachi Signet (an EVM on Bitcoin) and runs locally on anvil. It is not a hosted service; you install the SDK and run your own
          seller and agents.
        </p>
      </Callout>

      <H2 id="what">What you get</H2>
      <ul>
        <li>
          <strong>No signature per call.</strong> The funding key signs once, to open a channel. Each payment is one 32-byte hash preimage, checked by hashing forward.
        </li>
        <li>
          <strong>A spending limit built in.</strong> A channel holds a fixed deposit of <code>maxUnits × unitPrice</code>; nobody can be paid more than that.
        </li>
        <li>
          <strong>Delegation by one hash.</strong> The chain value at cumulative index <code>b</code> lets its holder pay every index up to <code>b</code> and nothing beyond. Hand it to a sub-agent and it has
          a capped budget, with no key and no transaction.
        </li>
        <li>
          <strong>A post-quantum owner vault.</strong> <code>PQVault</code> holds the funds. Its owner key is a Merkle tree of one-time Winternitz (WOTS) keys, so owner decisions (grant, revoke, withdraw)
          rely only on keccak256.
        </li>
      </ul>

      <H2 id="why">Why</H2>
      <p>
        Agents make many small paid calls. Plain x402 <code>exact</code> settles every call on-chain. x402 <code>batch-settlement</code> and MPP-style sessions fix that with a deposit and a signed voucher per call.
        That works, but:
      </p>
      <ul>
        <li>the key that controls the money (or a delegated signer key) signs every request, so it sits in the request path;</li>
        <li>giving a sub-agent a smaller budget means issuing it a key or deploying a policy;</li>
        <li>every per-call proof depends on an elliptic-curve signature.</li>
      </ul>
      <p>
        Hashchain402 applies PayWord (Rivest and Shamir, 1996) to x402. Batching many calls into few transactions is not new; what is new here is no per-call signature, delegation by handing over one hash,
        and an authority path (owner grant → channel → payment) that uses only hash-based checks inside the contracts. The efficiency difference per request (one hash versus one signature check) is small.
      </p>

      <H2 id="compare">How it compares</H2>
      <Table
        head={["", "x402 exact", "batch-settlement / MPP sessions", "hashchain"]}
        rows={[
          ["On-chain transactions for 1,000 calls", "1,000", "A few (deposit, claims)", "A few (open, claims)"],
          ["Per-call proof", "EIP-712 signature", "Signed cumulative voucher", "32-byte hash preimage"],
          ["Key that controls funds in the request path", "Yes", "Yes, or a delegated signer key", "No (the seed is per channel)"],
          ["Capped budget for a sub-agent", "New key or policy", "New signer key or policy", "Hand over one hash"],
          ["Per-call proof depends on a signature scheme", "Yes", "Yes", "No, keccak256 only"],
          ["Price per call", "Any amount", "Any amount up to a ceiling", "Multiples of a fixed unit"],
          ["On-chain claim cost", "n/a", "Roughly constant per claim", "Grows with units since last claim (about 110 gas per step)"],
          ["Multi-channel batch claim, facilitator", "Yes", "Yes", "No (seller verifies locally; one channel per claim)"],
        ]}
      />

      <H2 id="packages">What is in the SDK</H2>
      <p>
        One package, <code>hashchain402</code>, with a subpath per layer. In the repository each layer is also a workspace package (<code>packages/*</code>).
      </p>
      <Table
        head={["Import", "Contents"]}
        rows={[
          [<code key="a">hashchain402/core</code>, <>Hash chain with checkpoints (<code>HashChain</code>), <code>verifyAdvance</code>, slices, WOTS signer, <code>OwnerKeyTree</code>, <code>sellerTree</code></>],
          [<code key="a">hashchain402/protocol</code>, <>x402 v2 wire types and header codec, error codes, generated ABIs, viem channel reader, an in-memory hub for tests</>],
          [<code key="a">hashchain402/seller</code>, <><code>hashchain402()</code> Hono middleware, SQLite <code>ChannelStore</code>, <code>ClaimScheduler</code>, <code>ChainAdapter</code> (viem)</>],
          [<code key="a">hashchain402/buyer</code>, <><code>HashchainBuyer.paidFetch</code>, budget policy, <code>delegate()</code>, <code>SliceClient</code>, <code>reclaimExpired()</code>, direct and vault buyer chains</>],
          [<code key="a">hashchain402/tachi</code>, <><code>TachiAccount</code> (Schnorr signing, sats gas, receipts), seller adapter and buyer chains for Tachi</>],
        ]}
      />
      <p>
        Contracts (Foundry, Solidity 0.8.28): <code>ChannelHub</code> (channels), <code>PQVault</code> (hash-signed owner grants), the <code>WOTS</code> library and <code>MockUSD</code> (test token).
      </p>

      <H2 id="next">Next</H2>
      <ul>
        <li>
          <DocLink href="/docs/quickstart">Quickstart</DocLink>: run the local demo, or pay an in-memory seller in one file.
        </li>
        <li>
          <DocLink href="/docs/concepts">Concepts</DocLink>: hash chain, channel, payment, claim, slice, grant, vault.
        </li>
        <li>
          Research notes written before the code: <a href={repoFile("docs/DESIGN.md")}>docs/DESIGN.md</a>.
        </li>
      </ul>
    </>
  );
}
