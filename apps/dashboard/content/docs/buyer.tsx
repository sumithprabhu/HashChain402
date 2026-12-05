import CodeBlock from "@/components/CodeBlock";
import { Callout, DocLink, H2, Table } from "@/components/docs/Doc";

export default function BuyerGuide() {
  return (
    <>
      <p className="lead">
        An agent swaps <code>fetch</code> for <code>paidFetch</code>. On a 402 that offers <code>hashchain</code>, the SDK reuses or opens a channel within its budget and retries with a payment. It can hand a
        capped slice to a sub-agent and reclaim what is left after expiry.
      </p>

      <H2 id="paidfetch">paidFetch</H2>
      <CodeBlock
        title="agent.ts"
        code={`
import { DirectBuyerChain, HashchainBuyer } from "hashchain402/buyer";

const buyer = new HashchainBuyer({
  chain: new DirectBuyerChain({ publicClient, walletClient, hub }), // the wallet holds the token and gas
  unitsPerChannel: 1000,                                           // channel size opened on the first 402
  budget: { maxDepositPerSeller: 5_000_000n },
  statePath: "./buyer-channels.json",                              // holds channel seeds: keep private
});

const res = await buyer.paidFetch("http://localhost:3000/quote"); // 402 → open channel → pay → 200
console.log(await res.json(), buyer.receipts.at(-1));
`}
      />
      <ul>
        <li>Non-402 responses, and 402s with no payable <code>hashchain</code> offer for this chain&apos;s network and hub, are returned unchanged.</li>
        <li>
          The request body is sent twice (unpaid probe, then paid retry), so it must be replayable: string, bytes, <code>URLSearchParams</code>, <code>FormData</code>, or a <code>Request</code> (cloned).
        </li>
        <li>One payment at a time per seller and asset, so indexes arrive in order and a channel is never opened twice.</li>
        <li>The index is committed locally before sending: a revealed preimage is never reused for another request.</li>
        <li>
          A channel the seller answers with <code>channel_expiring</code> or <code>unknown_channel</code> is retired; the next call opens a new one.
        </li>
        <li>
          <code>paidFetch</code> is a bound property, safe to pass around as a plain function.
        </li>
      </ul>

      <H2 id="options">Options</H2>
      <Table
        head={["Option", "Default", "Meaning"]}
        rows={[
          [<code key="k">chain</code>, "required", <>Funding source: <code>DirectBuyerChain</code>, <code>VaultBuyerChain</code>, <code>MemoryBuyerChain</code>, or a Tachi chain.</>],
          [<code key="k">budget</code>, "no limits", <>A <code>BudgetPolicy</code>; see below.</>],
          [<code key="k">unitsPerChannel</code>, "1000", <>Channel size, raised to the seller&apos;s <code>minUnits</code> and the request&apos;s units.</>],
          [<code key="k">channelTtlSeconds</code>, "3600", "Channel lifetime (expiry = chain time + this)."],
          [<code key="k">expiryMarginSeconds</code>, "180", <>Stop using a channel this long (beyond the seller&apos;s <code>maxTimeoutSeconds</code>) before expiry.</>],
          [<code key="k">fetch</code>, "global fetch", "Fetch implementation."],
          [<code key="k">statePath</code>, "memory only", "JSON file persisting channel state (mode 0600). Contains seeds: never commit it."],
          [<code key="k">onEvent</code>, "none", <>Lifecycle events: <code>open</code>, <code>paid</code>, <code>rejected</code>, <code>reclaim</code>.</>],
        ]}
      />

      <H2 id="budgets">Budgets</H2>
      <p>
        A 402 must not be able to make the agent lock an unbounded deposit. <code>BudgetPolicy</code> caps deposits locally:
      </p>
      <ul>
        <li>
          <code>maxDepositPerSeller</code>: deposits locked in not-yet-reclaimed channels to one seller.
        </li>
        <li>
          <code>maxDepositPerDay</code>: deposits opened in any trailing 24 hours.
        </li>
      </ul>
      <p>
        A new channel shrinks to fit the remaining room; if it cannot cover even this request, <code>paidFetch</code> throws <code>BudgetExceededError</code>. <code>committedTo(seller)</code> reports what is
        locked toward a seller. These caps are enforced by the SDK only; the on-chain caps are the channel deposit and, in vault mode, the PQVault grant.
      </p>

      <H2 id="funding">Funding sources</H2>
      <Table
        head={["Chain", "Buyer of record", "Opens with"]}
        rows={[
          [<code key="c">DirectBuyerChain</code>, "The agent's wallet", <>Approves the hub if needed, then <code>ChannelHub.open</code></>],
          [<code key="c">VaultBuyerChain</code>, "The PQVault", <><code>PQVault.openChannel</code> inside the owner&apos;s grant; refunds return to the vault</>],
          [<code key="c">TachiDirectBuyerChain</code>, "The agent's Tachi key", <><code>ChannelHub.open</code> on Tachi</>],
          [<code key="c">TachiVaultBuyerChain</code>, "The PQVault", <><code>PQVault.openChannel</code> on Tachi</>],
          [<code key="c">MemoryBuyerChain</code>, "Any address", <>A <code>MemoryHub</code> (tests)</>],
        ]}
      />
      <CodeBlock
        code={`
import { sellerTree } from "hashchain402/core";
import { VaultBuyerChain } from "hashchain402/buyer";

const allowList = sellerTree([SELLER]); // the same list whose root the owner put in the grant
const chain = new VaultBuyerChain({ publicClient, walletClient, hub, vault, token, sellerProof: (s) => allowList.proof(s) });
`}
      />

      <H2 id="delegate">Delegate a budget</H2>
      <p>Hand a sub-agent part of an open channel. The token is plain JSON with no keys: one chain value that pays indexes up to its cap and nothing beyond.</p>
      <CodeBlock
        code={`
import { SliceClient, encodeSliceToken } from "hashchain402/buyer";

const channelId = [...buyer.channels.keys()][0]!;
const token = encodeSliceToken(buyer.delegate(channelId, 30)); // 30 units; the parent skips past them
// ...send \`token\` to the sub-agent...

const sub = new SliceClient(token);           // no wallet, no seed
await sub.paidFetch("http://localhost:3000/quote");
sub.remainingUnits;                           // capIndex - index
// call 31 gets the seller's 402 back unchanged
`}
      />
      <p>
        <code>delegate</code> sets <code>fromIndex</code> to the current index, <code>capIndex = fromIndex + units</code>, and moves the parent to <code>capIndex</code>, so the parent&apos;s next payment is{" "}
        <code>capIndex + 1</code>. If the parent resumes before the sub-agent has spent the whole slice, the unspent part is skipped (paid for but unused) and the sub-agent&apos;s later payments are rejected as not
        advancing. <code>SliceClient</code> pays only offers matching the token&apos;s network, hub, payee and asset, and emits <code>paid</code>, <code>exhausted</code> and <code>rejected</code> events.
      </p>
      <Callout kind="warn">
        <p>
          Slice tokens are bearer credentials. Send them over a private channel. A sub-agent cannot re-delegate with <code>SliceClient</code> (the scheme allows narrower re-delegation; the reference client does not
          expose it).
        </p>
      </Callout>

      <H2 id="reclaim">Reclaim</H2>
      <CodeBlock
        code={`
const refunds = await buyer.reclaimExpired(); // [{ channelId, txHash, refunded }]
`}
      />
      <p>
        After a channel&apos;s <code>expiry</code> the seller can no longer claim; <code>reclaimExpired()</code> sends <code>reclaim</code> for every expired channel and returns the unclaimed remainder. In vault
        mode the refund lands in the vault and is credited back to the agent&apos;s grant if it is still live. See also <DocLink href="/docs/pqvault">PQVault</DocLink>.
      </p>
    </>
  );
}
