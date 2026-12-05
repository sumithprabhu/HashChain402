import CodeBlock from "@/components/CodeBlock";
import { Callout, DocLink, H2 } from "@/components/docs/Doc";

function ChainDiagram() {
  const cells = ["h₀ = seed", "h₁", "…", "h₉₇", "h₉₈", "h₉₉", "h₁₀₀ = anchor"];
  return (
    <figure className="diagram">
      <svg viewBox="0 0 700 120" role="img" aria-label="A hash chain of length 100: the seed h0 is hashed forward to the anchor h100. Payment index 1 reveals h99, index 2 reveals h98.">
        {cells.map((c, i) => {
          const x = 10 + i * 98;
          const hot = i === 5 || i === 4;
          return (
            <g key={c}>
              {i > 0 && (
                <path d={`M${x - 16} 50 h12`} className="dg-line" strokeWidth="2" markerEnd="url(#arr)" />
              )}
              <rect x={x} y="30" width="80" height="40" rx="9" className={i === 6 ? "dg-ink" : hot ? "dg-hot" : "dg-box"} />
              <text x={x + 40} y="55" textAnchor="middle" className={i === 6 ? "dg-text-inv" : "dg-text"}>
                {c}
              </text>
            </g>
          );
        })}
        <defs>
          <marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M0 0 L8 4 L0 8 z" className="dg-fill" />
          </marker>
        </defs>
        <text x="10" y="100" className="dg-small">
          H(x) = keccak256(x ‖ tag) →
        </text>
        <text x="460" y="22" className="dg-small">
          index 2 ← index 1 (revealed backwards)
        </text>
      </svg>
    </figure>
  );
}

export default function Concepts() {
  return (
    <>
      <p className="lead">Seven ideas cover the whole system. The wire protocol only needs the first five; the grant and the vault are an optional funding path.</p>

      <H2 id="hash-chain">Hash chain</H2>
      <p>
        The buyer picks a secret 32-byte seed <code>s</code> and a length <code>n</code>, and hashes forward. Each step is keyed by a channel <em>tag</em>, so a value from one channel is useless in any other.
      </p>
      <CodeBlock
        lang="text"
        code={`
h_0 = s,   h_(j+1) = H(h_j),   anchor = h_n
H(x) = keccak256(abi.encodePacked(x, tag))
tag  = keccak256(abi.encode(chainId, hub, buyer, seller, token, salt))
`}
      />
      <ChainDiagram />
      <p>
        In the SDK, <code>HashChain</code> (in <code>hashchain402/core</code>) builds the chain and keeps a checkpoint every 256 positions, so producing any value costs at most 255 hashes.
      </p>

      <H2 id="channel">Channel</H2>
      <p>
        A channel is a deposit of <code>maxUnits × unitPrice</code> of one ERC-20, locked in <code>ChannelHub</code> together with the anchor. It names one buyer and one seller and has an absolute{" "}
        <code>expiry</code>. Its id is <code>keccak256(abi.encode(tag, anchor))</code>. The buyer SDK opens one automatically on the first 402 from a seller.
      </p>

      <H2 id="payment">Payment</H2>
      <p>
        To have paid a cumulative total of <code>i</code> units (the <em>index</em>), the buyer reveals <code>h_(n−i)</code>. It sends{" "}
        <code>{`{ channelId, index, preimage }`}</code> in the x402 <code>PAYMENT-SIGNATURE</code> header (the header keeps its standard name although it carries no signature). The seller hashes the preimage
        forward <code>index − lastIndex</code> times; if it lands on the last value it accepted, the payment is good. It stores the new value durably, then serves.
      </p>
      <p>Because each value implies every earlier one, the seller only keeps the latest value per channel.</p>

      <H2 id="claim">Claim</H2>
      <p>
        Settlement is deferred. Whenever it likes, the seller calls <code>ChannelHub.claim(channelId, preimage, steps)</code>; the contract hashes <code>steps</code> times, compares with its stored tip, pays{" "}
        <code>steps × unitPrice</code> to the seller and moves the tip. At most 4,000 steps per claim (<code>MAX_STEPS_PER_CLAIM</code>), so a claim fits Tachi&apos;s 1,000,000 gas cap; larger backlogs are claimed in
        chunks. Claims are permissionless but always pay the channel&apos;s seller.
      </p>
      <p>
        <strong>Close and reclaim.</strong> The seller can <code>close</code> early (optional final claim, refund the rest to the buyer). At or after <code>expiry</code> claims revert and the buyer can{" "}
        <code>reclaim</code> everything unclaimed.
      </p>

      <H2 id="slice">Slice (delegation)</H2>
      <p>
        Whoever holds the value at cumulative index <code>b</code> can compute the payment for every index up to <code>b</code> (hash it forward) and nothing beyond (that would need a preimage). So a budget can be
        handed to a sub-agent as one value. A slice covers the half-open range <code>(fromIndex, capIndex]</code>.
      </p>
      <p>
        <code>HashchainBuyer.delegate(channelId, units)</code> returns a <code>SliceToken</code> (plain JSON, base64url with <code>encodeSliceToken</code>) and moves the parent&apos;s own index past the slice, so
        parent and child never spend the same index. The sub-agent pays with <code>SliceClient</code>: no wallet, no seed, no key.
      </p>
      <Callout kind="warn">
        <p>A slice token is a bearer credential: anyone who copies it can spend it, up to its cap.</p>
      </Callout>

      <H2 id="grant">Grant</H2>
      <p>
        A grant is the owner&apos;s permission for one agent key: a budget, an expiry and a Merkle root of allowed sellers. The owner signs it as a <em>slip</em> with one one-time key; anyone can relay it to{" "}
        <code>PQVault.execute</code>. The agent&apos;s ordinary key can then open channels with <code>PQVault.openChannel</code>, only inside that grant: to allow-listed sellers, within budget, before the grant
        expires, and with the vault as the channel&apos;s buyer, so refunds go back to the vault.
      </p>

      <H2 id="vault">Vault (PQVault)</H2>
      <p>
        <code>PQVault</code> holds the owner&apos;s funds. Its owner key is a Merkle tree of <code>2^h</code> Winternitz one-time keys (WOTS, w = 16, 67 chains, keccak256); only the root is stored. Every owner
        decision (grant, revoke, withdraw) is signed with one unused leaf, and the vault refuses a spent leaf. Because those checks are hash-only, a quantum computer that breaks elliptic-curve keys cannot forge an
        owner decision. See <DocLink href="/docs/pqvault">PQVault</DocLink>.
      </p>

      <H2 id="roles">Who holds what</H2>
      <ul>
        <li>
          <strong>Owner</strong>: the WOTS seed (cold). Signs slips.
        </li>
        <li>
          <strong>Agent</strong>: an ordinary EVM key (opens channels inside its grant) and each channel&apos;s seed (pays).
        </li>
        <li>
          <strong>Sub-agent</strong>: a slice token only.
        </li>
        <li>
          <strong>Seller</strong>: an EVM key to claim and close, and a local SQLite store of the latest value per channel.
        </li>
      </ul>
    </>
  );
}
