# Scheme: `hashchain` on `EVM`

## Summary

The `hashchain` scheme on EVM is a **capital-backed** binding using unidirectional hash-chain payment channels held by a `ChannelHub` contract. The buyer locks `unitPrice × maxUnits` of an ERC-20 and commits to the anchor of a keccak256 hash chain bound to that channel. Each request reveals the next chain value off-chain. The seller verifies it locally by hashing and redeems the latest value on-chain whenever it chooses, in incremental claims of at most `MAX_STEPS_PER_CLAIM` steps.

No signature is verified for any payment, by the seller or by the contract. The only on-chain check is keccak256 preimages.

Reference implementation: [`contracts/src/ChannelHub.sol`](../contracts/src/ChannelHub.sol). Off-chain reference: `packages/core` (hash chain), `packages/protocol` (wire format, error codes), `packages/seller` (`hashchain402()` middleware), `packages/buyer` (client).

---

## Networks

| Network | CAIP-2 | Status |
|---|---|---|
| Tachi Signet | `eip155:1413695561` | Deployed (addresses below) |
| Local anvil | `eip155:31337` | Used by the demo and tests |
| Any EVM with Cancun rules and ERC-20s | `eip155:<chainId>` | Works with the viem adapter; not deployed elsewhere |

The Tachi chain ID was confirmed on the live network: a channel opened on Tachi Signet stores a tag computed from `block.chainid`, and a claim built off-chain with chain ID 1413695561 in the tag succeeded ([claim tx](https://signet.tachibtcscan.com/tx/0f9d74069c8ab48717d8e8f701e71b2d918b16b714e15bb6dc382f109d7b28c7)).

### Tachi Signet deployment

| Contract | Address |
|---|---|
| `ChannelHub` | `0xd8232d175930e0ddf72103eb8296afff58e586ac` |
| `MockUSD` (6 decimals, unrestricted mint) | `0x561a05d34e611fc3648ce13c5e4c840b9f897b0e` |
| `PQVault` (optional funding source, see below) | `0x2558ca4823df700567ae032aba3824fe23eaeecc` |

Tachi specifics that affect implementers: transactions are built and Schnorr-signed with `@tachibtc/tachi-sdk-ts` (no `eth_*` JSON-RPC); gas is paid in sats from VTXOs; the per-transaction gas cap is 1,000,000; contracts cannot hold native value (hence ERC-20 only); a reverted transaction is still charged, so clients SHOULD simulate with `evmCall` before broadcasting and MUST check the receipt status rather than the broadcast result. The public RPC rate-limits `evmCall` (about 60 per minute in our experience), so sellers SHOULD cache channel reads.

---

## Hash step and identifiers

Exactly as `ChannelHub` computes them:

```solidity
tag       = keccak256(abi.encode(block.chainid, address(hub), buyer, seller, token, salt))  // channelTag()
H(x)      = keccak256(abi.encodePacked(x, tag))       // 64 bytes: x ‖ tag
channelId = keccak256(abi.encode(tag, anchor))        // channelIdOf()
```

- `buyer` is `msg.sender` of `open` (the buyer's wallet, or the `PQVault` contract when opened through a vault).
- `salt` is chosen by the buyer (the reference client uses 32 random bytes).
- Chain: `h_0 = seed`, `h_(j+1) = H(h_j)`, `anchor = h_n` where `n = maxUnits`. The value for cumulative index `i` is `h_(n−i)`.
- The `extra.hash` identifier for this construction is `keccak256-tagged-v1`.

The buyer computes `tag` off-chain before generating the chain (`ChannelHub.channelTag` is also a public view). Because the tag binds chain ID, hub, buyer, seller, token and salt, a chain value from one channel is useless in any other.

---

## ChannelHub interface

### State

```solidity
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
```

The public getter `channels(channelId)` returns the fields in this order: `(buyer, expiry, seller, maxUnits, token, claimedUnits, unitPrice, tag, tip, closed)`. A channel that does not exist has `buyer == address(0)`.

### Functions

| Function | Caller | Behaviour |
|---|---|---|
| `open(address seller, address token, uint128 unitPrice, uint64 maxUnits, bytes32 anchor, uint40 expiry, bytes32 salt) returns (bytes32 channelId)` | Buyer (must have approved the hub) | Reverts `BadParams` if `seller`, `token` is zero, `unitPrice` or `maxUnits` is zero, or `expiry <= block.timestamp`; `ChannelExists` if the id is taken. Stores the channel with `tip = anchor`, pulls `unitPrice × maxUnits` with `transferFrom` (`TransferFailed` if it returns false), emits `Opened`. |
| `claim(bytes32 channelId, bytes32 preimage, uint64 steps) returns (uint256 amount)` | Anyone | Checks in order: `UnknownChannel`, `ChannelClosed`, `Expired` (if `block.timestamp >= expiry`), `TooManySteps` (if `steps == 0` or `steps > MAX_STEPS_PER_CLAIM`), `ExceedsDeposit` (if `claimedUnits + steps > maxUnits`), `BadPreimage` (if `hashForward(preimage, tag, steps) != tip`). Then sets `tip = preimage`, `claimedUnits += steps`, transfers `steps × unitPrice` to the **seller**, emits `Claimed`. |
| `close(bytes32 channelId, bytes32 preimage, uint64 steps)` | Seller only (`NotSeller`) | If `steps > 0`, performs `claim` first (all claim checks apply, including `Expired`). Then marks the channel closed and refunds `(maxUnits − claimedUnits) × unitPrice` to the buyer; emits `Closed(byBuyer = false)`. Reverts `ChannelClosed` if already closed. With `steps == 0` it works at any time, including after expiry. |
| `reclaim(bytes32 channelId)` | Buyer only (`NotBuyer`) | Reverts `NotExpired` if `block.timestamp < expiry`. Marks closed and refunds the unclaimed remainder to the buyer; emits `Closed(byBuyer = true)`. |
| `channelTag(buyer, seller, token, salt)` | view | The tag above, with this hub's address and `block.chainid`. |
| `channelIdOf(tag, anchor)` | pure | The channel id above. |
| `hashForward(x, tag, steps)` | pure | `H` applied `steps` times (inline assembly, one 64-byte keccak per step). |
| `remainingUnits(channelId)` | view | `maxUnits − claimedUnits`. |

### Events

```solidity
event Opened(bytes32 indexed channelId, address indexed buyer, address indexed seller,
             address token, uint128 unitPrice, uint64 maxUnits, uint40 expiry, bytes32 anchor);
event Claimed(bytes32 indexed channelId, uint64 steps, uint64 claimedUnits, uint256 amount, bytes32 tip);
event Closed(bytes32 indexed channelId, uint256 refunded, bool byBuyer);
```

### Errors

`ChannelExists`, `UnknownChannel`, `ChannelClosed`, `BadParams`, `TooManySteps`, `ExceedsDeposit`, `BadPreimage`, `NotSeller`, `NotBuyer`, `NotExpired`, `Expired`, `TransferFailed`.

### Design notes

- **Claims are permissionless but always pay `seller`.** A preimage seen in a mempool cannot be redirected; anyone who submits it only advances the seller's payment.
- **Fixed expiry, no dispute window.** The seller must claim before `expiry`. There is no top-up; a longer session opens a new channel.
- **No re-entrancy guard.** State is written before the token transfer in `claim` and `_close`. The hub assumes a standard ERC-20 that returns `true`; fee-on-transfer or rebasing tokens are not supported.

---

## 402 response (PaymentRequirements)

```json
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
```

The client maps `payTo` → `seller`, `asset` → `token`, `extra.hub` → the contract to call and the address in the tag, and `extra.unitPrice` → `unitPrice`. It chooses `maxUnits` (reference: `max(1000, extra.minUnits, units for this request)`, shrunk to fit the client's budget policy), `expiry` (reference: now + 3600 s), `salt` and `seed`.

Clients SHOULD enforce a local cap on deposits per seller and per day, so a 402 cannot lock unbounded funds (reference `BudgetPolicy`: `maxDepositPerSeller`, `maxDepositPerDay`).

## Client: payment construction

1. On the first 402 for a seller, compute `tag = channelTag(buyer, seller, token, salt)` (locally, same formula), build the chain, and call `open` (directly, or `PQVault.openChannel`). `channelId = channelIdOf(tag, anchor)`.
2. For each request costing `u = ceil(amount / unitPrice)` units: `index = previousIndex + u`, `preimage = h_(n − index)`. Commit `index` locally **before** sending, so a revealed value is never reused for a different request.
3. Send `PAYMENT-SIGNATURE: base64({ x402Version: 2, resource, accepted, payload: { channelId, index, preimage } })`.
4. If the server answers `invalid_hashchain_evm_channel_expiring` or `invalid_hashchain_evm_unknown_channel`, retire the channel and open a new one on the next request.
5. After `expiry`, call `reclaim(channelId)` (or `PQVault.reclaim`).

The reference `HashChain` keeps a checkpoint every 256 positions, so producing any value costs at most 255 hashes.

## Server: verification and state

Verification follows the generic scheme's steps 0–6 ([scheme_hashchain.md](scheme_hashchain.md#verification)) with these EVM specifics:

- Channel state comes from the `channels` getter. The reference seller caches it in SQLite (`channels` table: `last_index`, `last_value`, `claimed_index`, `expiry`, `tag`, …) and re-reads it when older than 30 s.
- Defaults in the reference `hashchain402()` middleware: expiry margin 120 s beyond `maxTimeoutSeconds`; largest single advance `MAX_STEPS_PER_CLAIM` (4000); `minUnits` advertised as 100.
- The write in step 6 is `UPDATE … SET last_index = index, last_value = preimage WHERE channel_id = ? AND last_index < index`, with SQLite `synchronous = FULL`, before the handler runs.
- When refreshing from chain, local progress is never moved backwards; if the on-chain `claimedUnits` is ahead of the local `last_index` (for example after the database was lost), the row moves forward to the on-chain `tip`.

## Claim and settlement strategy

The reference `ClaimScheduler` claims a channel when any of these holds, one transaction at a time across all channels (one signer, no nonce races):

| Trigger | Default |
|---|---|
| Unclaimed units ≥ `thresholdUnits` | 500 |
| Unclaimed units ≥ `MAX_STEPS_PER_CLAIM − stepsMargin` | 4000 − 400 |
| Within `expiryMarginSeconds` of expiry, with anything unclaimed | 600 s |

A backlog above `MAX_STEPS_PER_CLAIM` is claimed in chunks: for target index `t`, the value is `hashForward(lastValue, tag, lastIndex − t)`, so the seller never needs anything but its latest value. `close` claims all but the last chunk separately and passes the last chunk to `close(channelId, preimage, steps)`.

### Gas

Measured with Foundry on the local EVM (Solidity 0.8.28, Cancun, via-IR, optimizer runs = 1). Tachi applies its own gas schedule, so on-chain receipts can differ.

`claim`, gas used by the call as measured inside `test_GasPerClaimSize` (excludes the 21,000 base and calldata cost):

| Steps | Gas |
|---|---|
| 1 | 31,140 (includes the seller's token balance going from zero to non-zero) |
| 100 | 20,130 |
| 1,000 | 119,130 |
| 4,000 | 449,130 |

That is about 110 gas per hash step ((449,130 − 119,130) / 3,000). `MAX_STEPS_PER_CLAIM = 4000` keeps a claim under half of Tachi's 1,000,000 cap.

From `forge test --gas-report`:

| | Gas |
|---|---|
| `ChannelHub` deployment | 759,595 (3,292 bytes) |
| `open` (median) | 199,554 |
| `claim` (max in tests) | 497,528 |
| `close` (max in tests) | 109,315 |
| `reclaim` (max in tests) | 65,731 |
| `PQVault` deployment | 946,425 (4,437 bytes; Tachi receipt, after adding slip deadlines) |
| `PQVault.execute` (Grant; WOTS verify + Merkle proof of height 3) | 230,888 measured in `test_GasExecuteGrant`; 292,627 max in the gas report |
| `PQVault.openChannel` (max in tests, includes `ChannelHub.open`) | 238,328 |
| `MockUSD` deployment | 345,459 |

The via-IR build with `optimizer_runs = 1` was adopted so both deployments fit under Tachi's 1,000,000 gas per-transaction cap.

Gas reported by Tachi Signet receipts in the live run ([examples/tachi-live/last-run.json](../examples/tachi-live/last-run.json)): `PQVault.execute` (Grant, tree height 6) 278,687; `PQVault.openChannel` (120 units) 237,841; `claim` of 120 steps 87,816; a reverted `openChannel` (`SellerNotAllowed`) 28,409. These are whole-transaction figures under Tachi's schedule and are not directly comparable with the Foundry numbers above.

---

## Delegation (slice rule)

For a channel of length `n`, the value at cumulative index `capIndex` is `v = h_(n − capIndex)`. Its holder computes the payment for any index `i` with `fromIndex < i ≤ capIndex` as:

```
payment(i) = hashForward(v, tag, capIndex − i)
```

It cannot compute any value for `i > capIndex`, because that is a preimage of `v`. The `ChannelHub` test `test_SliceHolderCanSpendUpToCapOnly` claims a 50-unit slice in two claims and shows that the next step back reverts with `BadPreimage`.

Reference behaviour (`HashchainBuyer.delegate(channelId, units)`): `fromIndex = current index`, `capIndex = fromIndex + units`, and the parent's own index jumps to `capIndex`, so the parent's next payment is `capIndex + 1` and parent and child never produce the same index. If the parent resumes before the child has spent the whole slice, the unspent part is skipped (paid for but unused), and the child's later payments are rejected as not advancing. The slice token is JSON, base64url encoded; it contains no key, only `value` and channel parameters. It is a bearer credential.

---

## Optional funding source: `PQVault`

A buyer MAY open channels through `PQVault` instead of from its wallet. The vault is then the channel's `buyer` (and part of the tag), so refunds return to the vault. This does not change the wire protocol or verification.

- Owner key: a Merkle tree of `2^treeHeight` one-time WOTS keys (w = 16, 67 chains, keccak256). Leaf node `keccak256(0x00 ‖ pk)`, inner node `keccak256(0x01 ‖ left ‖ right)`; only the root is stored.
- `execute(Slip s, bytes32[67] sig, bytes32[] proof)`, callable by anyone: rejects `LeafOutOfRange`, `LeafSpent` and, after the slip's deadline `s.expiry`, `SlipExpired`; recovers the WOTS public key for `slipDigest(s) = keccak256(abi.encode("PQVault.Slip.v1", block.chainid, address(vault), s))` with per-leaf key id `keccak256(abi.encode("PQVault.Leaf", address(vault), i))`, checks the Merkle proof (`BadSignature` on mismatch), marks the leaf spent, then applies the slip: `Grant` stores `{budget, expiry, sellerRoot}` for `s.agent` (replacing any previous grant), `Revoke` deletes it, `Withdraw` transfers `s.amount` to `s.agent` (`TransferFailed` if the token transfer fails).
- `openChannel(seller, unitPrice, maxUnits, anchor, expiry, salt, sellerProof)`, called by the agent's ordinary key: requires a grant (`NoGrant`), `block.timestamp <= grant.expiry` (`GrantExpired`), a channel `expiry` no later than the grant's (`ChannelOutlivesGrant`), `seller` in the grant's sorted-pair Merkle allow-list of `keccak256(abi.encodePacked(seller))` (`SellerNotAllowed`), and `unitPrice × maxUnits <= budget` (`OverBudget`). Deducts the deposit from the budget and calls `ChannelHub.open`.
- `reclaim(channelId)`, callable by anyone: calls `ChannelHub.reclaim` and credits the refund back to the agent's budget if its grant is still live.

---

## Error codes

| Code | EVM condition |
|---|---|
| `invalid_hashchain_evm_unknown_channel` | `channels(id).buyer == 0`; or `seller != payTo`; or `token != asset`; or `closed`; or `accepted.extra.hub` differs from the server's hub |
| `invalid_hashchain_evm_bad_preimage` | `hashForward(preimage, tag, index − lastIndex) != lastValue` (same check the contract makes against `tip`) |
| `invalid_hashchain_evm_insufficient_units` | `(index − lastIndex) × unitPrice < amount`, or `index > maxUnits` |
| `invalid_hashchain_evm_channel_expiring` | `expiry − now < maxTimeoutSeconds + margin` |
| `invalid_hashchain_evm_index_not_advancing` | `index <= lastIndex`, or the conditional store write lost to a concurrent request |
| `invalid_payload` | Malformed header or payload, or `index − lastIndex` above the server's per-payment step cap |
| `invalid_scheme`, `invalid_network`, `invalid_x402_version` | Generic x402 envelope checks |

## Security and trust

1. **Seller cannot over-claim.** Every unit paid out requires a hash step proven back to the stored tip, and `claimedUnits` never exceeds `maxUnits`.
2. **Buyer cannot un-pay.** Once the seller holds `h_(n−i)`, it can redeem `i` units until `expiry`.
3. **Replay and cross-channel reuse.** The tip moves forward on every claim; the tag binds each chain to one chain ID, hub, buyer, seller, token and salt (`test_RevertReplayOldPreimage`, `test_RevertCrossChannelReplay`).
4. **Expiry as the escape hatch.** At or after `expiry` the seller can no longer claim and the buyer reclaims the remainder. A seller that misses expiry loses its unclaimed revenue.
5. **Seed secrecy.** The per-channel seed controls the entire deposit of that channel. Leaking it lets anyone spend the channel's remaining deposit on that seller's service (and race the buyer for indexes); it cannot send funds to anyone but the channel's seller or, on refund, its buyer.
6. **RPC trust.** The seller's local verification is only as good as the channel terms it read. A lying RPC could make it accept payments on a channel that does not exist or has expired.

See [SECURITY.md](../SECURITY.md) for keys, spending controls and known limitations.

## Differences from docs/DESIGN.md

The code is authoritative. Where the design draft differs:

- `close` takes `(channelId, preimage, steps)` and can make a final claim; the draft had `close(channelId)`.
- The `Channel` struct is reordered for storage packing and has a `closed` flag.
- `PaymentResponse` also carries `success` and `network`; `remainingUnits` is `maxUnits − index`, not the on-chain remainder.
- Four generic x402 error codes are used in addition to the five scheme codes, and an advance above the per-payment step cap is `invalid_payload`.
- The slice token carries more fields than the draft (`v`, `scheme`, `asset`, `payTo`, `tag`, `unitPrice`, `fromIndex`, `expiry`).
- `PQVault` uses an `execute(slip)` that stores a grant, followed by `openChannel` from the agent's key, instead of the draft's single `openWithSlip`. The one-time signature is plain Winternitz with per-(key, chain, step) domain separation, not WOTS+ with bitmasks.
- `MAX_STEPS_PER_CLAIM = 4000` was kept after measurement (449,130 gas at 4,000 steps).
