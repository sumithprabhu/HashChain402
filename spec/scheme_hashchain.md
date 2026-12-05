# Scheme: `hashchain`

## Summary

`hashchain` is a capital-backed payment scheme in which the client pays for each request by revealing the next value of a one-way hash chain whose end (the anchor) it committed to on-chain together with a deposit. It is PayWord (Rivest and Shamir, 1996) carried over x402 v2.

No signature is produced or verified per request. The payment proof is a single 32-byte value; the resource server verifies it by hashing forward and comparing with the last value it accepted. Value moves later, when the server redeems its latest value on-chain.

`hashchain` is a form of deferred settlement, like [`batch-settlement`](https://github.com/x402-foundation/x402/tree/main/specs/schemes/batch-settlement). It differs in the commitment: a hash preimage instead of a signed voucher. This gives three properties:

1. **No signing key in the request path.** The funding key signs once, to open the channel. Each payment is a hash value derived from a per-channel secret seed.
2. **Delegation by one value.** The chain value at cumulative index `b` lets its holder pay any index up to `b` and nothing beyond. Handing it to another party delegates a capped budget with no transaction and no key.
3. **Signature-scheme independence.** The per-request proof and its redemption rely only on the preimage resistance of the hash function.

The scheme does **not** support dynamic pricing within a request. Prices are whole multiples of a fixed `unitPrice`.

## Protocol behavior

Verification confirms that the revealed value advances the channel by at least the price of the request. Settlement (in the x402 sense) stores the value; it does not broadcast a transaction. The commitment identifier is the pair (`channelId`, `index`).

Because each new value implies every earlier one (hashing it forward reproduces them), the server only needs to keep the latest value per channel. Redeeming the latest value redeems everything before it.

## Commitment format

Let `H` be the network binding's tagged hash step, bound to one channel. The client picks a secret 32-byte seed `s` and a length `n`:

```
h_0 = s,  h_(j+1) = H(h_j),   anchor = h_n
```

- The client deposits `n × unitPrice` and publishes `anchor` when it opens the channel.
- To have paid a cumulative total of `i` units, the client reveals `h_(n−i)`. `i` is called the **index**.
- To pay `k` units on top of index `i`, the client reveals `h_(n−i−k)` with index `i + k`.

Position `n − i` is the chain position; index `i` is what the wire carries.

## PaymentRequirements

```json
{
  "scheme": "hashchain",
  "network": "eip155:1413695561",
  "amount": "100",
  "asset": "0x<token>",
  "payTo": "0x<seller>",
  "maxTimeoutSeconds": 60,
  "extra": {
    "hub": "0x<ChannelHub>",
    "unitPrice": "100",
    "minUnits": 100,
    "hash": "keccak256-tagged-v1",
    "paymentFlow": "authorization"
  }
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `amount` | string | yes | Price of this request in token atomic units. SHOULD be a multiple of `extra.unitPrice`. The client pays `ceil(amount / unitPrice)` units. |
| `payTo` | string | yes | Seller. Channels MUST name this address as seller. |
| `asset` | string | yes | Token the channel MUST be denominated in. |
| `maxTimeoutSeconds` | number | yes | Also used as part of the expiry margin (see Expiry). |
| `extra.hub` | string | yes | Address of the channel contract. |
| `extra.unitPrice` | string | yes | Token atomic units per chain step. |
| `extra.minUnits` | number | yes | Smallest channel, in units, the seller advertises. Advisory: the reference seller does not enforce it. |
| `extra.hash` | string | yes | Hash construction identifier. This version: `keccak256-tagged-v1`. Clients MUST ignore offers with an unknown value. |
| `extra.paymentFlow` | string | optional | Always `"authorization"` in the reference implementation. Informational. |

## PaymentPayload

Sent in the `PAYMENT-SIGNATURE` header as base64 JSON. The header keeps its x402 v2 name although it carries no signature.

```json
{
  "x402Version": 2,
  "resource": { "url": "http://seller/v1/btc-risk" },
  "accepted": { "...the PaymentRequirements the client chose..." },
  "payload": {
    "channelId": "0x<bytes32>",
    "index": 37,
    "preimage": "0x<bytes32>"
  }
}
```

| Field | Description |
|---|---|
| `payload.channelId` | 32-byte channel identifier (network binding defines its derivation). |
| `payload.index` | Cumulative units paid on this channel, including this payment. Positive safe integer. |
| `payload.preimage` | Chain value at cumulative `index` (chain position `n − index`). |

There is no separate deposit payload. The client opens the channel with an ordinary on-chain transaction before its first paid request.

## PaymentResponse

Sent in the `PAYMENT-RESPONSE` header (base64 JSON) on success:

```json
{ "success": true, "network": "eip155:1413695561", "channelId": "0x…", "index": 37, "remainingUnits": 963, "claimedUnits": 0 }
```

`remainingUnits` is `maxUnits − index` (units the client can still pay). `claimedUnits` is the seller's latest known on-chain claimed count.

## Verification

The resource server (or its facilitator) MUST perform these checks in order and MUST NOT serve the request if any fails. On failure it responds 402 with a fresh `PAYMENT-REQUIRED` whose `error` field carries the code.

0. **Envelope.** The header decodes as base64 JSON; `payload.channelId` and `payload.preimage` are 32-byte hex; `payload.index` is a positive safe integer (`invalid_payload`). `x402Version` is 2 (`invalid_x402_version`). `accepted.scheme` is `hashchain` (`invalid_scheme`). `accepted.network` is the server's network (`invalid_network`). If `accepted.extra.hub` is present it equals the server's hub (`invalid_hashchain_evm_unknown_channel`).
1. **Load the channel.** Use the cached state; read it from the chain on first sight or when the cached copy is older than a threshold (reference: 30 s). Missing channel: `…_unknown_channel`.
2. **Channel terms.** `seller == payTo` and `token == asset`, and the channel is not closed (`…_unknown_channel`). `expiry − now ≥ maxTimeoutSeconds + margin` (reference margin: 120 s) (`…_channel_expiring`).
3. **Advance.** `index > lastIndex` (`…_index_not_advancing`), and `(index − lastIndex) × unitPrice ≥ amount` (`…_insufficient_units`).
4. **Within the deposit.** `index ≤ maxUnits` (`…_insufficient_units`). The server MAY also cap `index − lastIndex` to bound hashing work per request (reference: `MAX_STEPS_PER_CLAIM`, error `invalid_payload`).
5. **Preimage.** Hashing `preimage` forward `index − lastIndex` times with the channel's step function yields `lastValue` (`…_bad_preimage`).
6. **Persist, then serve.** Durably store `(index, preimage)` as the new `(lastIndex, lastValue)`, conditional on `lastIndex` still being lower than `index`. Only then run the handler. If the conditional write fails (a concurrent request won), reject with `…_index_not_advancing`.

`lastIndex` and `lastValue` start at the channel's on-chain `claimedUnits` and `tip` (the anchor for a new channel). A client MAY advance by more than the price; the extra units are simply paid.

Servers MUST process payments for one channel one at a time (per-channel lock), since each check depends on the previous accepted value.

## Double-spend prevention

- **Replay of an accepted value** fails step 3 (`index` does not advance) and, on-chain, cannot hash forward to the stored tip.
- **Forging a later payment** requires computing a preimage of a known value, which is infeasible for a preimage-resistant hash.
- **Cross-channel reuse** is prevented by the binding's domain separation: each channel's hash step is keyed by a tag bound to the contract, chain, buyer, seller, token and a salt.
- **Over-claiming** is bounded by the contract: it pays only for steps proven back to its stored tip and never beyond `maxUnits`.
- **Concurrent spenders on one channel** (for example parent and sub-agent) can produce conflicting values for the same index; only the first one accepted counts. Clients MUST NOT let two parties spend from overlapping index ranges. The reference buyer moves its own index past every slice it delegates.

## Delegation (slices)

A holder of `v = h_(n−b)` (the value at cumulative index `b`) can compute the value for every index `i ≤ b` as `H^(b−i)(v)` and nothing for `i > b`. A slice handed to a delegate covers the half-open range `(fromIndex, capIndex]`:

```json
{ "v": 1, "scheme": "hashchain", "network": "…", "hub": "0x…", "asset": "0x…", "payTo": "0x…",
  "channelId": "0x…", "tag": "0x…", "unitPrice": "100",
  "fromIndex": 200, "capIndex": 230, "value": "0x<h at index 230>", "expiry": 1765000000 }
```

The delegate pays exactly like the owner of the channel. A delegate can re-delegate a narrower slice the same way (authority only narrows); the reference `SliceClient` does not expose re-delegation. The slice token is a bearer credential: whoever holds `value` can spend up to `capIndex`.

## Expiry

Every channel has an absolute `expiry`. The seller can close the channel at any time, refunding the unclaimed deposit to the buyer. At or after `expiry`, redemptions are rejected and the buyer can reclaim the unclaimed deposit. Servers MUST stop accepting payments when less than `maxTimeoutSeconds` plus a safety margin remains, so they can still redeem. Revealed values do not expire on their own; they become worthless once the channel is closed.

## Redemption

The seller (or anyone, on its behalf) submits the latest value and the number of steps since the last redemption to the channel contract. The contract hashes forward, compares with its stored tip, pays `steps × unitPrice` to the seller and stores the new tip. Redemption is incremental: a seller may redeem as often as it likes. Networks with per-transaction gas limits cap the steps per redemption; larger backlogs are redeemed in several transactions, each using a value obtained by hashing the latest one forward.

If the seller loses its local state, it resumes from the on-chain tip. The next payment from the client re-proves every unredeemed unit, because its value hashes forward to the on-chain tip. Revenue is lost only if the client never pays again before expiry.

## Trust model

Capital-backed. The trust anchor is the buyer's deposit, locked in the channel contract.

- The **buyer** risks at most the price of the request in flight: the server stores the payment before serving, and can withhold the response. The buyer stops paying and recovers the remainder at close or expiry.
- The **seller** is guaranteed payment for every value it accepted, provided it redeems before expiry. Its verification is local; it trusts its chain RPC for the channel's terms (deposit, tag, tip, expiry).
- No facilitator is needed. A relayer may submit redemptions; it cannot redirect funds.

## Error codes

| Code | Meaning |
|---|---|
| `invalid_hashchain_evm_unknown_channel` | Channel does not exist, is closed, names a different seller or asset, or is on a different hub |
| `invalid_hashchain_evm_bad_preimage` | Preimage does not hash forward to the last accepted value in `index − lastIndex` steps |
| `invalid_hashchain_evm_insufficient_units` | Advance pays less than `amount`, or `index` exceeds the channel's `maxUnits` |
| `invalid_hashchain_evm_channel_expiring` | Channel expires within `maxTimeoutSeconds` plus the safety margin |
| `invalid_hashchain_evm_index_not_advancing` | `index` is not greater than the last accepted index (replay or lost race) |
| `invalid_payload` | Header not base64 JSON, malformed fields, or advance larger than the server's per-payment step cap |
| `invalid_scheme` | `accepted.scheme` is not `hashchain` |
| `invalid_network` | `accepted.network` is not the server's network |
| `invalid_x402_version` | `x402Version` is not 2 |

The `_evm_` codes are defined by the EVM binding; another binding would use its own prefix.

## Appendix

### Network requirements

Every `hashchain` network binding MUST specify:

1. The hash step and its domain separation (what the tag binds to).
2. Channel identifier derivation.
3. The channel contract's open, redeem, close and reclaim rules, including the maximum steps per redemption.
4. The CAIP-2 identifiers it applies to.

### Related schemes

[`batch-settlement`](https://github.com/x402-foundation/x402/tree/main/specs/schemes/batch-settlement): deferred settlement with signed cumulative vouchers. [`exact`](https://github.com/x402-foundation/x402/tree/main/specs/schemes/exact): one on-chain transfer per request.

### Version history

| Version | Date | Changes |
|---|---|---|
| draft-1 | 2026-12-05 | First version, written to match the reference implementation in this repository |
