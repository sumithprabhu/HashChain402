import CodeBlock from "@/components/CodeBlock";
import { Callout, DocLink, H2, Table } from "@/components/docs/Doc";

export default function PQVaultDoc() {
  return (
    <>
      <p className="lead">
        <code>PQVault</code> is an optional funding source. It holds the owner&apos;s tokens; the owner&apos;s key is a tree of hash-based one-time keys, and agents can only spend inside grants the owner signed.
        It changes nothing in the wire protocol: the vault simply becomes the channel&apos;s buyer.
      </p>

      <H2 id="owner-key">The owner key tree</H2>
      <p>
        The owner key is a Merkle tree of <code>2^height</code> Winternitz one-time signature keys (WOTS, w = 16, 67 chains, keccak256). Leaf node <code>keccak256(0x00 ‖ pk)</code>, inner node{" "}
        <code>keccak256(0x01 ‖ left ‖ right)</code>; the vault stores only the root and the height. Each leaf&apos;s key id is <code>keccak256(abi.encode(&quot;PQVault.Leaf&quot;, vault, i))</code>, so the vault
        address must be known (predicted from deployer and nonce) before the tree is built.
      </p>
      <CodeBlock
        code={`
import { OwnerKeyTree } from "hashchain402/core";

const tree = new OwnerKeyTree(ownerSeed, predictedVaultAddress, 6); // 2^6 = 64 one-time keys
tree.root;                // constructor argument: new PQVault(tree.root, 6, hub, token)
tree.sign(leaf, digest);  // { sig: Hex[67], proof: Hex[6] }
`}
      />
      <p>The Tachi Signet vault uses height 6: 64 owner decisions in total.</p>

      <H2 id="slips">Slips</H2>
      <p>
        Every owner decision is a <em>slip</em>, signed with one unused leaf and executed by anyone with <code>execute(slip, sig, proof)</code>; only the signature matters, so a key with no authority can relay
        it.
      </p>
      <CodeBlock
        lang="sol"
        code={`
enum Kind { Grant, Revoke, Withdraw }

struct Slip {
    Kind kind;
    address agent;        // Grant/Revoke: the agent; Withdraw: recipient
    uint256 amount;       // Grant: budget; Withdraw: amount
    uint40 expiry;        // every slip: deadline to execute it; Grant: also last moment the agent may use it
    bytes32 sellerRoot;   // Grant: Merkle root of allowed seller addresses
    uint32 leafIndex;     // which one-time key signed this slip
}
`}
      />
      <p>
        The signed digest is <code>slipDigest(s) = keccak256(abi.encode(&quot;PQVault.Slip.v1&quot;, block.chainid, address(vault), s))</code>, bound to the chain, the vault and the leaf. <code>execute</code>{" "}
        rejects <code>LeafOutOfRange</code>, <code>LeafSpent</code> and <code>SlipExpired</code> (past the slip&apos;s deadline, so a leaked, unexecuted slip goes stale), recovers the WOTS public key, checks the
        Merkle proof (<code>BadSignature</code> on mismatch), marks the leaf spent and applies the slip.
      </p>

      <H2 id="grant">Grant</H2>
      <CodeBlock
        code={`
import { OwnerKeyTree, sellerTree } from "hashchain402/core";
import { pqVaultAbi } from "hashchain402/protocol";

const allowed = sellerTree([seller]);
const slip = { kind: 0 /* Grant */, agent, amount: 50_000n, expiry: now + 86_400, sellerRoot: allowed.root, leafIndex: 0 };
const digest = await publicClient.readContract({ address: vault, abi: pqVaultAbi, functionName: "slipDigest", args: [slip] });
const { sig, proof } = tree.sign(0, digest);
await walletClient.writeContract({ address: vault, abi: pqVaultAbi, functionName: "execute", args: [slip, sig, proof] }); // anyone may relay
`}
      />
      <p>
        A grant stores <code>{`{ budget, expiry, sellerRoot }`}</code> for the agent, replacing any earlier grant. The agent&apos;s ordinary key then calls{" "}
        <code>openChannel(seller, unitPrice, maxUnits, anchor, expiry, salt, sellerProof)</code>, which requires:
      </p>
      <Table
        head={["Check", "Error"]}
        rows={[
          ["The agent has a grant", <code key="e">NoGrant</code>],
          ["The grant has not expired", <code key="e">GrantExpired</code>],
          ["The channel does not outlive the grant", <code key="e">ChannelOutlivesGrant</code>],
          ["The seller is in the grant's allow-list (sorted-pair Merkle proof)", <code key="e">SellerNotAllowed</code>],
          ["unitPrice × maxUnits fits the remaining budget", <code key="e">OverBudget</code>],
        ]}
      />
      <p>
        The deposit is deducted from the budget and <code>ChannelHub.open</code> is called with the vault as buyer. In the SDK, <code>VaultBuyerChain</code> (or <code>TachiVaultBuyerChain</code>) does this for
        you; see the <DocLink href="/docs/buyer#funding">agent guide</DocLink>.
      </p>
      <Callout kind="note" title="Seen on Tachi Signet">
        <p>
          The live run broadcasts one rejected action on purpose: the agent tries <code>openChannel</code> to a seller outside its allow-list and the vault reverts with <code>SellerNotAllowed</code>.{" "}
          <DocLink href="/demo">Replay it</DocLink>.
        </p>
      </Callout>

      <H2 id="revoke">Revoke</H2>
      <p>
        A <code>Revoke</code> slip (<code>kind: 1</code>) deletes the agent&apos;s grant. No new channels can be opened under it. Channels already open are not touched: they stay spendable until they are closed or
        expire, and their refunds return to the vault.
      </p>

      <H2 id="withdraw">Withdraw</H2>
      <p>
        A <code>Withdraw</code> slip (<code>kind: 2</code>) transfers <code>amount</code> of the vault&apos;s token to <code>agent</code> (the recipient). Fails with <code>TransferFailed</code> if the token
        transfer fails.
      </p>

      <H2 id="reclaim">Reclaim</H2>
      <p>
        <code>PQVault.reclaim(channelId)</code>, callable by anyone, reclaims an expired channel. The refund lands in the vault (the channel&apos;s buyer) and is credited back to the opening agent&apos;s budget if
        its grant is still live.
      </p>

      <H2 id="limits">Limits</H2>
      <ul>
        <li>
          <strong>One-time keys.</strong> Each leaf must sign exactly one message. The vault refuses a spent leaf on-chain, but if the owner signs two different slips with the same leaf off-chain, an observer of
          both can forge further signatures for that leaf. The owner tool must track used leaves itself; the repo&apos;s scripts record them in <code>examples/tachi/deployment.json</code>, and there is no
          general-purpose owner wallet yet.
        </li>
        <li>
          <strong>Finite decisions.</strong> The tree holds <code>2^h</code> decisions; when they run out, a new vault is needed.
        </li>
        <li>
          <strong>Partial post-quantum coverage.</strong> Slips are hash-only, but the agent key that opens channels and every transaction signature are classical. A quantum attacker who breaks the agent key can
          spend the remaining grant on allow-listed sellers before it expires; one who breaks the relayer key cannot forge owner slips.
        </li>
        <li>
          <strong>Grants replace, not add.</strong> A new grant for the same agent overwrites the old one.
        </li>
      </ul>
    </>
  );
}
