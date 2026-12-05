import CodeBlock from "@/components/CodeBlock";
import ContractsTable from "@/components/ContractsTable";
import { H2, H3, Table } from "@/components/docs/Doc";
import { repoTree } from "@/lib/site";

const c = (s: string) => <code key={s}>{s}</code>;

export default function ContractsDoc() {
  return (
    <>
      <p className="lead">
        Foundry, Solidity 0.8.28, Cancun, via-IR with <code>optimizer_runs = 1</code> so every deployment fits Tachi&apos;s 1,000,000 gas per-transaction cap. Sources and tests:{" "}
        <a href={repoTree("contracts")}>contracts/</a>. ABIs ship in the SDK as <code>channelHubAbi</code>, <code>pqVaultAbi</code> and <code>mockUsdAbi</code> (<code>hashchain402/protocol</code>).
      </p>

      <H2 id="addresses">Addresses on Tachi Signet</H2>
      <ContractsTable />

      <H2 id="channelhub">ChannelHub</H2>
      <CodeBlock
        lang="sol"
        code={`
struct Channel {
    address buyer;
    uint40  expiry;        // claims revert at or after this; buyer may reclaim from then on
    address seller;
    uint64  maxUnits;      // chain length n
    address token;
    uint64  claimedUnits;  // units already paid out
    uint128 unitPrice;     // token atomic units per chain step
    bytes32 tag;
    bytes32 tip;           // last proven chain value; starts at the anchor
    bool    closed;
}
mapping(bytes32 => Channel) public channels;
uint256 public constant MAX_STEPS_PER_CLAIM = 4000;
`}
      />
      <H3 id="channelhub-functions">Functions</H3>
      <Table
        head={["Function", "Caller", "Behaviour"]}
        rows={[
          [
            c("open(seller, token, unitPrice, maxUnits, anchor, expiry, salt) → channelId"),
            "Buyer (approved the hub)",
            <>Reverts {c("BadParams")} on zero seller/token/price/units or past expiry, {c("ChannelExists")} if the id is taken. Stores the channel with tip = anchor, pulls the deposit, emits {c("Opened")}.</>,
          ],
          [
            c("claim(channelId, preimage, steps) → amount"),
            "Anyone",
            <>Checks {c("UnknownChannel")}, {c("ChannelClosed")}, {c("Expired")}, {c("TooManySteps")} (0 or over 4,000), {c("ExceedsDeposit")}, {c("BadPreimage")}. Moves the tip, pays steps × unitPrice to the <strong>seller</strong>, emits {c("Claimed")}.</>,
          ],
          [c("close(channelId, preimage, steps)"), "Seller only", <>Optional final claim, then refunds the unclaimed deposit to the buyer; emits {c("Closed")} with byBuyer = false. {c("NotSeller")} otherwise.</>],
          [c("reclaim(channelId)"), "Buyer only", <>At or after expiry, refunds the unclaimed remainder; emits {c("Closed")} with byBuyer = true. {c("NotBuyer")}, {c("NotExpired")}.</>],
          [c("channelTag(buyer, seller, token, salt)"), "view", "keccak256(abi.encode(block.chainid, hub, buyer, seller, token, salt))."],
          [c("channelIdOf(tag, anchor)"), "pure", "keccak256(abi.encode(tag, anchor))."],
          [c("hashForward(x, tag, steps)"), "pure", "The step function applied steps times (inline assembly, one 64-byte keccak per step)."],
          [c("remainingUnits(channelId)"), "view", "maxUnits − claimedUnits."],
        ]}
      />
      <H3 id="channelhub-events">Events</H3>
      <CodeBlock
        lang="sol"
        code={`
event Opened(bytes32 indexed channelId, address indexed buyer, address indexed seller,
             address token, uint128 unitPrice, uint64 maxUnits, uint40 expiry, bytes32 anchor);
event Claimed(bytes32 indexed channelId, uint64 steps, uint64 claimedUnits, uint256 amount, bytes32 tip);
event Closed(bytes32 indexed channelId, uint256 refunded, bool byBuyer);
`}
      />
      <H3 id="channelhub-errors">Errors</H3>
      <p className="chips">
        {["ChannelExists", "UnknownChannel", "ChannelClosed", "BadParams", "TooManySteps", "ExceedsDeposit", "BadPreimage", "NotSeller", "NotBuyer", "NotExpired", "Expired", "TransferFailed"].map(c)}
      </p>
      <p>
        Design notes: claims are permissionless but always pay the channel&apos;s seller, so a preimage seen in a mempool cannot be redirected. Fixed expiry, no dispute window, no top-up. No re-entrancy guard
        (state is written before transfers); the hub expects a standard ERC-20 that returns <code>true</code>, so fee-on-transfer and rebasing tokens are not supported.
      </p>

      <H2 id="pqvault">PQVault</H2>
      <p>
        Constructor <code>(bytes32 ownerRoot, uint8 treeHeight, ChannelHub hub, IERC20 token)</code>; it approves the hub for the token once.
      </p>
      <H3 id="pqvault-functions">Functions</H3>
      <Table
        head={["Function", "Caller", "Behaviour"]}
        rows={[
          [c("execute(Slip s, bytes32[67] sig, bytes32[] proof)"), "Anyone (relayer)", <>Verifies a WOTS-signed owner slip against the owner root and applies it: Grant, Revoke or Withdraw. Emits {c("SlipExecuted")}.</>],
          [c("openChannel(seller, unitPrice, maxUnits, anchor, expiry, salt, sellerProof) → channelId"), "Agent named in a grant", <>Opens a ChannelHub channel with the vault as buyer, inside the grant. Emits {c("ChannelOpened")}.</>],
          [c("reclaim(channelId)"), "Anyone", "Reclaims an expired channel into the vault and credits the refund to the agent's live grant."],
          [c("slipDigest(Slip s)"), "view", 'keccak256(abi.encode("PQVault.Slip.v1", block.chainid, address(this), s)).'],
          [c("leafKeyId(i)"), "view", 'keccak256(abi.encode("PQVault.Leaf", address(this), i)).'],
          [c("isLeafSpent(i)"), "view", "Spent-leaf bitmap."],
          [c("grants(agent)"), "view", "{ budget, expiry, sellerRoot } (remaining budget)."],
          [c("channelAgent(channelId)"), "view", "The agent that opened a vault channel."],
          [<>{c("ownerRoot")}, {c("treeHeight")}, {c("hub")}, {c("token")}</>, "view", "Immutables."],
        ]}
      />
      <H3 id="pqvault-events">Events</H3>
      <CodeBlock
        lang="sol"
        code={`
event SlipExecuted(uint32 indexed leafIndex, Kind kind, address indexed agent, uint256 amount);
event ChannelOpened(bytes32 indexed channelId, address indexed agent, address indexed seller, uint256 deposit);
`}
      />
      <H3 id="pqvault-errors">Errors</H3>
      <p className="chips">
        {["LeafSpent", "LeafOutOfRange", "BadSignature", "BadMerkleProof", "NoGrant", "GrantExpired", "OverBudget", "SellerNotAllowed", "SlipExpired", "ChannelOutlivesGrant", "TransferFailed"].map(c)}
      </p>

      <H2 id="others">WOTS and MockUSD</H2>
      <p>
        <code>WOTS</code> is the library <code>PQVault</code> uses to recover a one-time public key from a 67-element signature (w = 16, keccak256). <code>MockUSD</code> is a 6-decimal test ERC-20 with a public{" "}
        <code>mint(to, amount)</code>: anyone can mint. Channels on Tachi use it because Tachi contracts cannot hold native value.
      </p>

      <H2 id="gas">Gas</H2>
      <p>Foundry measurements on the local EVM (Tachi applies its own gas schedule, so receipts there differ):</p>
      <Table
        head={["Operation", "Gas"]}
        rows={[
          ["claim, 1 step (seller balance zero → non-zero)", "31,140"],
          ["claim, 100 steps", "20,130"],
          ["claim, 1,000 steps", "119,130"],
          ["claim, 4,000 steps", "449,130"],
          ["open (median)", "199,554"],
          ["PQVault.execute (Grant, tree height 3)", "230,888"],
          ["PQVault.openChannel (max in tests)", "238,328"],
          ["ChannelHub deployment", "759,595"],
        ]}
      />
      <p>
        About 110 gas per hash step. Tachi Signet receipts from the live run: <code>PQVault.execute</code> (Grant, height 6) 278,687; <code>openChannel</code> (120 units) 237,841; claim of 120 steps 87,816; a
        reverted <code>openChannel</code> (<code>SellerNotAllowed</code>) 28,409.
      </p>
    </>
  );
}
