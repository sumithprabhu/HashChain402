import CodeBlock from "@/components/CodeBlock";
import { Callout, H2, Table } from "@/components/docs/Doc";
import { repoFile } from "@/lib/site";

export default function ProtocolDoc() {
  return (
    <>
      <p className="lead">
        A summary of the <code>hashchain</code> scheme for x402 v2 and its EVM binding. The full texts are{" "}
        <a href={repoFile("spec/scheme_hashchain.md")}>spec/scheme_hashchain.md</a> and <a href={repoFile("spec/scheme_hashchain_evm.md")}>spec/scheme_hashchain_evm.md</a> (draft-1, written to match the
        reference implementation; the code is authoritative).
      </p>

      <H2 id="summary">Summary</H2>
      <p>
        A capital-backed scheme: the client pays for each request by revealing the next value of a one-way hash chain whose end (the anchor) it committed to on-chain together with a deposit. No signature is
        produced or verified per request. Value moves later, when the server redeems its latest value on-chain. Prices are whole multiples of a fixed <code>unitPrice</code>; there is no dynamic pricing within a
        request.
      </p>

      <H2 id="headers">Headers</H2>
      <Table
        head={["Header", "Direction", "Body"]}
        rows={[
          [<code key="h">PAYMENT-REQUIRED</code>, "seller → buyer, on 402", "base64(JSON PaymentRequired)"],
          [<code key="h">PAYMENT-SIGNATURE</code>, "buyer → seller, paid retry", "base64(JSON PaymentPayload); keeps its x402 v2 name although it carries no signature"],
          [<code key="h">PAYMENT-RESPONSE</code>, "seller → buyer, on success", "base64(JSON PaymentResponse)"],
        ]}
      />

      <H2 id="requirements">PaymentRequirements</H2>
      <CodeBlock
        lang="json"
        code={`
{
  "scheme": "hashchain",
  "network": "eip155:1413695561",
  "amount": "100",
  "asset": "0x561a05d34e611fc3648ce13c5e4c840b9f897b0e",
  "payTo": "0x<seller>",
  "maxTimeoutSeconds": 60,
  "extra": {
    "hub": "0xd8232d175930e0ddf72103eb8296afff58e586ac",
    "unitPrice": "100",
    "minUnits": 100,
    "hash": "keccak256-tagged-v1",
    "paymentFlow": "authorization"
  }
}
`}
      />
      <p>
        The client pays <code>ceil(amount / unitPrice)</code> units. Clients must ignore offers with an unknown <code>extra.hash</code>. <code>minUnits</code> is advisory.
      </p>

      <H2 id="payload">PaymentPayload and PaymentResponse</H2>
      <CodeBlock
        lang="json"
        code={`
{
  "x402Version": 2,
  "resource": { "url": "http://seller/v1/btc-risk" },
  "accepted": { "...": "the PaymentRequirements the client chose" },
  "payload": { "channelId": "0x<bytes32>", "index": 37, "preimage": "0x<bytes32>" }
}
`}
      />
      <CodeBlock lang="json" code={`{ "success": true, "network": "eip155:1413695561", "channelId": "0x…", "index": 37, "remainingUnits": 963, "claimedUnits": 0 }`} />
      <p>
        <code>index</code> is the cumulative number of units paid on the channel, including this payment; <code>preimage</code> is the chain value at chain position <code>n − index</code>. There is no separate
        deposit payload: the client opens the channel with an ordinary transaction before its first paid request.
      </p>

      <H2 id="verification">Verification</H2>
      <ol start={0}>
        <li>
          <strong>Envelope</strong>: base64 JSON, 32-byte hex fields, positive safe-integer index, version 2, scheme, network, hub.
        </li>
        <li>
          <strong>Load the channel</strong>: cached, re-read when older than a threshold (reference: 30 s).
        </li>
        <li>
          <strong>Channel terms</strong>: seller = <code>payTo</code>, token = <code>asset</code>, not closed; <code>expiry − now ≥ maxTimeoutSeconds + margin</code> (reference margin 120 s).
        </li>
        <li>
          <strong>Advance</strong>: <code>index &gt; lastIndex</code> and <code>(index − lastIndex) × unitPrice ≥ amount</code>.
        </li>
        <li>
          <strong>Within the deposit</strong>: <code>index ≤ maxUnits</code>; optionally cap the advance per request (reference: 4,000).
        </li>
        <li>
          <strong>Preimage</strong>: hashing forward <code>index − lastIndex</code> times yields <code>lastValue</code>.
        </li>
        <li>
          <strong>Persist, then serve</strong>: durably store <code>(index, preimage)</code>, conditional on <code>lastIndex</code> still being lower; only then run the handler.
        </li>
      </ol>
      <p>Servers must process payments for one channel one at a time.</p>

      <H2 id="evm">EVM binding</H2>
      <CodeBlock
        lang="sol"
        code={`
tag       = keccak256(abi.encode(block.chainid, address(hub), buyer, seller, token, salt))  // channelTag()
H(x)      = keccak256(abi.encodePacked(x, tag))       // 64 bytes: x ‖ tag
channelId = keccak256(abi.encode(tag, anchor))        // channelIdOf()
`}
      />
      <p>
        <code>buyer</code> is <code>msg.sender</code> of <code>open</code>: the buyer&apos;s wallet, or the <code>PQVault</code> when opened through a vault. Networks: Tachi Signet{" "}
        <code>eip155:1413695561</code> (deployed), local anvil <code>eip155:31337</code>, any EVM with Cancun rules and ERC-20s via the viem adapter (not deployed elsewhere).
      </p>

      <H2 id="double-spend">Double-spend prevention</H2>
      <ul>
        <li>Replay of an accepted value fails the advance check, and on-chain cannot hash forward to the stored tip.</li>
        <li>Forging a later payment requires a keccak256 preimage.</li>
        <li>Cross-channel reuse is prevented by the tag.</li>
        <li>Over-claiming is bounded by the contract: it pays only for steps proven back to its tip and never beyond <code>maxUnits</code>.</li>
        <li>Two parties spending from overlapping index ranges conflict; only the first accepted value counts, so clients must not overlap (the reference buyer moves past every slice it delegates).</li>
      </ul>

      <H2 id="settlement">Expiry and redemption</H2>
      <p>
        Every channel has an absolute expiry. The seller can close at any time; at or after expiry, redemptions are rejected and the buyer can reclaim the unclaimed deposit. Redemption is incremental and
        permissionless; networks with per-transaction gas caps cap the steps per redemption. A seller that loses its state resumes from the on-chain tip: the client&apos;s next payment re-proves every unredeemed
        unit.
      </p>

      <H2 id="trust">Trust model</H2>
      <ul>
        <li>The buyer risks at most the price of the request in flight.</li>
        <li>The seller is guaranteed payment for every value it accepted, provided it redeems before expiry. It trusts its chain RPC for channel terms.</li>
        <li>No facilitator is needed. A relayer may submit redemptions; it cannot redirect funds.</li>
      </ul>

      <H2 id="errors">Error codes</H2>
      <Table
        head={["Code", "Meaning"]}
        rows={[
          [<code key="c">invalid_hashchain_evm_unknown_channel</code>, "Channel does not exist, is closed, names a different seller or asset, or is on a different hub"],
          [<code key="c">invalid_hashchain_evm_bad_preimage</code>, "Preimage does not hash forward to the last accepted value"],
          [<code key="c">invalid_hashchain_evm_insufficient_units</code>, "Advance pays less than amount, or index exceeds maxUnits"],
          [<code key="c">invalid_hashchain_evm_channel_expiring</code>, "Channel expires within maxTimeoutSeconds plus the safety margin"],
          [<code key="c">invalid_hashchain_evm_index_not_advancing</code>, "Index not greater than the last accepted one (replay or lost race)"],
          [<code key="c">invalid_payload</code>, "Malformed header or payload, or advance above the per-payment step cap"],
          [<code key="c">invalid_scheme</code>, "accepted.scheme is not hashchain"],
          [<code key="c">invalid_network</code>, "accepted.network is not the server's network"],
          [<code key="c">invalid_x402_version</code>, "x402Version is not 2"],
        ]}
      />
      <p>
        In the SDK these are the values of <code>Errors</code> in <code>hashchain402/protocol</code>.
      </p>
      <Callout kind="note">
        <p>
          Related x402 schemes: <code>batch-settlement</code> (deferred settlement with signed cumulative vouchers) and <code>exact</code> (one on-chain transfer per request).
        </p>
      </Callout>
    </>
  );
}
