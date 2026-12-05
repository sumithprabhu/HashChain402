import { Callout, H2, Table } from "@/components/docs/Doc";
import { repoFile } from "@/lib/site";

export default function SecurityDoc() {
  return (
    <>
      <Callout kind="warn" title="Hackathon code">
        <p>
          Not audited. Testnets only (Tachi Signet, local anvil), with a mock token anyone can mint. Do not use it with real funds. Full note: <a href={repoFile("SECURITY.md")}>SECURITY.md</a>.
        </p>
      </Callout>

      <H2 id="threats">Threat model</H2>
      <Table
        head={["Risk", "Outcome", "Handling"]}
        rows={[
          ["Seller takes payment, does not deliver", "Buyer loses the price of the request in flight", "The seller stores the payment before serving; the buyer can stop paying and recovers the rest at close or expiry. Delivery is not proven."],
          ["Buyer replays an old value", "Rejected", "index_not_advancing in the middleware; conditional SQLite write; on-chain the tip has moved"],
          ["Two requests race with the same index", "One served, the other rejected", "Per-channel mutex and conditional write"],
          ["Seller claims more than it was paid", "Not possible without inverting keccak256", "claim hashes back to the stored tip; ExceedsDeposit caps at maxUnits"],
          ["Value from one channel used in another", "Rejected", "The tag binds chain id, hub, buyer, seller, token, salt"],
          ["Claim preimage seen in the mempool", "Nothing to steal", "claim is permissionless but always pays the channel's seller"],
          ["Seller loses its database", "Loses unclaimed revenue only if the buyer stops paying", "The store resyncs from the on-chain tip; the next payment re-proves all unclaimed units"],
          ["Seller misses expiry", "Buyer reclaims everything unclaimed", "The scheduler claims within 600 s of expiry; claims revert at or after expiry"],
          ["Buyer's channel seed leaks", "Holder can spend that channel's remaining deposit on that seller", "Fresh random seed and salt per channel, never reused"],
          ["Slice holder tries to overspend", "Cannot compute values beyond its cap", "Hash preimage resistance"],
          ["Parent and sub-agent spend concurrently", "Index conflicts, wasted calls", "delegate() moves the parent past the slice"],
          ["A 402 asks for a huge deposit", "Bounded by local policy", "BudgetPolicy caps; PQVault grant budget"],
          ["Agent key stolen (vault mode)", "Attacker can spend the remaining grant on allow-listed sellers before grant expiry", "PQVault checks; owner revokes with a new WOTS-signed slip"],
          ["Owner slip tampered with", "Rejected", "The WOTS signature covers the whole slip"],
          ["WOTS leaf reused on-chain", "Rejected", "Spent-leaf bitmap"],
          ["Quantum attacker", "Cannot forge payments or owner slips", "Can still forge the chain's classical transaction signatures (see below)"],
        ]}
      />

      <H2 id="keys">Key custody</H2>
      <Table
        head={["Key", "Can", "Cannot"]}
        rows={[
          ["Owner WOTS seed (PQVault)", "Derive all 2^h one-time keys; sign grant, revoke and withdraw slips", "Anything once all leaves are used"],
          ["Agent key (ordinary EVM key)", "Open channels inside its grant (or from its own balance); reclaim", "Change its grant, withdraw from the vault, pay sellers outside the allow-list"],
          ["Per-channel seed", "Pay the channel's seller up to the whole deposit", "Pay anyone else; touch other channels"],
          ["Slice token", "Pay indexes fromIndex+1 … capIndex on one channel", "Anything beyond capIndex; it contains no key"],
          ["Seller key", "Submit claims and close", "Take more than the proven units"],
          ["Relayer / deployer key", "Relay owner slips; pay gas", "Spend vault funds outside a grant; alter a signed slip"],
        ]}
      />
      <p>
        <strong>WOTS one-time rule.</strong> Each owner leaf must sign exactly one message. The vault refuses a spent leaf, but signing two different slips with the same leaf off-chain leaks enough to forge
        further signatures for it. The owner tool must track used leaves; the repository&apos;s scripts record them in <code>examples/tachi/deployment.json</code>, and there is no general-purpose owner wallet yet.
        Every slip carries a deadline (<code>expiry</code>); after it, <code>execute</code> reverts with <code>SlipExpired</code>.
      </p>

      <H2 id="controls">Spending controls</H2>
      <Table
        head={["Control", "Enforced by"]}
        rows={[
          ["Deposit cap per channel (unitPrice × maxUnits)", "Contract (ChannelHub.open)"],
          ["Per-request price", "Seller middleware"],
          ["Max deposit per seller, per day", "Buyer SDK only (BudgetPolicy)"],
          ["Grant budget, refunds credited back while live", "Contract (PQVault)"],
          ["Seller allow-list (Merkle proof)", "Contract (PQVault.openChannel)"],
          ["Grant expiry; channels may not outlive the grant", "Contract (GrantExpired, ChannelOutlivesGrant)"],
          ["Revoke", "Contract (WOTS-signed Revoke slip)"],
          ["Channel expiry", "Contract (claims stop, buyer can reclaim)"],
          ["Slice cap", "Mathematics: hash preimage resistance"],
          ["Claim size, 4,000 steps max", "Contract (MAX_STEPS_PER_CLAIM)"],
        ]}
      />
      <p>Gaps: a revoke stops new channels but leaves open ones spendable until they close or expire; a new grant replaces the old one rather than adding to it; per-seller and per-day caps are SDK-only.</p>

      <H2 id="trusted">Trusted services</H2>
      <p>
        <strong>No service is involved in verifying a payment.</strong> The seller checks each payment locally with keccak256; no facilitator, no signature service, no oracle. The chain RPC is trusted for channel
        terms (deposit, tag, tip, expiry) and transaction inclusion: a lying RPC could make a seller serve against a channel that does not exist. On Tachi, the TAURUS vault and validators are trusted for gas funds
        only; payments are in MockUSD, not BTC.
      </p>

      <H2 id="limitations">Known limitations</H2>
      <ul>
        <li>
          <strong>Post-quantum coverage is partial.</strong> Per-call payments, their redemption and owner slips are hash-only. Every transaction on Tachi is Schnorr-signed (ECDSA elsewhere); the agent key that
          opens channels and the seller key that claims are classical.
        </li>
        <li>
          <strong>WOTS keys are one-time.</strong> The tree holds <code>2^h</code> decisions (64 on the Signet deployment). When they run out, a new vault is needed.
        </li>
        <li>
          <strong>Delivery is not proven.</strong> The scheme proves payment only.
        </li>
        <li>
          <strong>One buyer and one seller per channel</strong>, fixed unit price, no top-up, deposit locked until close or expiry.
        </li>
        <li>
          <strong>Seller liveness.</strong> The seller must claim before expiry or lose unclaimed revenue.
        </li>
        <li>
          <strong>Claim gas grows</strong> with units since the last claim (about 110 gas per step; 449,130 gas for 4,000 steps in tests).
        </li>
        <li>
          <strong>Token assumptions.</strong> Standard ERC-20 returning <code>true</code>; fee-on-transfer and rebasing tokens break accounting. No re-entrancy guard (state is written before transfers).
        </li>
        <li>
          <strong>Tachi charges gas for reverted transactions.</strong> The SDK simulates first, but a state change between simulation and inclusion can still cost gas.
        </li>
        <li>
          <strong>Slice tokens are bearer credentials.</strong> Anyone who copies one can spend it.
        </li>
      </ul>

      <H2 id="mocked">What is mocked</H2>
      <ul>
        <li>The token is MockUSD (no value, anyone can mint).</li>
        <li>The seller in the demos is a toy &quot;BTC risk signal&quot;; its output is a deterministic pseudo-random walk.</li>
        <li>The agents are scripted TypeScript; no LLM is in the loop.</li>
        <li>Owner key management is a seed file and a script, not a wallet.</li>
      </ul>
    </>
  );
}
