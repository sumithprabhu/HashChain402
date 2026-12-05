# hashchain402

Pay-per-call HTTP for AI agents. `hashchain402` implements the x402 v2 payment scheme `hashchain`: a buyer locks a deposit in a `ChannelHub` channel once, then pays each request by revealing the next preimage of a keccak256 hash chain. No signature per payment, no transaction per payment; the seller settles many calls in one `claim`. Optional `PQVault` funding lets an owner grant an agent a budget with a hash-based (post-quantum) one-time signature.

```sh
npm install hashchain402 viem hono      # hono only for sellers
```

Node 22.13 or newer (the seller store uses the built-in `node:sqlite`; run with `--disable-warning=ExperimentalWarning` to silence its warning). ESM only.

| Import | Contents |
| --- | --- |
| `hashchain402` | everything in `/core` and `/protocol` |
| `hashchain402/core` | hash chain, slices, WOTS one-time signatures, owner key tree, seller allow-list tree |
| `hashchain402/protocol` | x402 wire types and headers, contract ABIs (`channelHubAbi`, `pqVaultAbi`, `mockUsdAbi`), channel reads, in-memory hub |
| `hashchain402/seller` | `hashchain402()` Hono middleware, `ChannelStore`, `ClaimScheduler`, `ViemChainAdapter`, `serve` |
| `hashchain402/buyer` | `HashchainBuyer` (`paidFetch`, `delegate`, `reclaimExpired`), `DirectBuyerChain`, `VaultBuyerChain`, `SliceClient` |
| `hashchain402/tachi` | Tachi (Bitcoin L2) account, seller adapter and buyer chains. Needs the optional peers `@tachibtc/tachi-sdk-ts`, `@tachibtc/taurus-vault-core`, `@noble/curves` |

`/seller` and `/buyer` never load the Tachi packages.

## Seller

```ts
import { Hono } from "hono";
import { caip2 } from "hashchain402";
import { ChannelStore, ClaimScheduler, ViemChainAdapter, hashchain402, serve } from "hashchain402/seller";

const store = new ChannelStore("./seller.db");
const adapter = new ViemChainAdapter({ publicClient, walletClient, hub }); // walletClient = the seller's key
const scheduler = new ClaimScheduler({ store, adapter }); // claims at 500 unclaimed units, near expiry, or on flush()
scheduler.start();
const app = new Hono();
app.get("/quote", hashchain402({ adapter, store, scheduler, network: caip2(chainId), hub, asset: usdc, payTo: walletClient.account.address, unitPrice: 1000n }), (c) => c.json({ quote: 42 }));
await serve(app.fetch, { port: 3000 }); // or export app.fetch to any fetch-compatible server
```

## Buyer

```ts
import { DirectBuyerChain, HashchainBuyer } from "hashchain402/buyer";

const buyer = new HashchainBuyer({
  chain: new DirectBuyerChain({ publicClient, walletClient, hub }), // wallet holds the token and gas
  unitsPerChannel: 1000,                                           // channel size opened on the first 402
  budget: { maxDepositPerSeller: 5_000_000n },
  statePath: "./buyer-channels.json",                              // holds channel seeds: keep private
});
const res = await buyer.paidFetch("http://localhost:3000/quote"); // 402 → open channel → pay → 200
console.log(await res.json(), buyer.receipts.at(-1));
await buyer.reclaimExpired(); // later: refund unspent deposits of expired channels
```

To fund channels from a PQVault grant instead of the agent's wallet, use `new VaultBuyerChain({ publicClient, walletClient, hub, vault, token, sellerProof })`.

## Delegation

A parent agent can hand a sub-agent a bounded budget on an open channel. The token is plain JSON with no keys: one chain value that pays indexes up to `capIndex` and nothing beyond.

```ts
import { SliceClient, encodeSliceToken } from "hashchain402/buyer";

const channelId = [...buyer.channels.keys()][0];
const token = encodeSliceToken(buyer.delegate(channelId, 30)); // 30 units; the parent skips past them
// ...send `token` to the sub-agent...
const sub = new SliceClient(token);
await sub.paidFetch("http://localhost:3000/quote"); // call 31 gets the seller's 402 back unchanged
```

## Contracts

`ChannelHub` (channels and claims), `PQVault` (owner key = Merkle tree of WOTS one-time keys; grants budgets to agents) and `MockUSD` (test token). ABIs are exported as `channelHubAbi`, `pqVaultAbi`, `mockUsdAbi`. Solidity sources and Foundry tests are in `contracts/` of the source repository; deploy them on your chain and pass the hub address to both sides.

## Docs

- Full API reference: [API.md](./API.md) (shipped in this package)
- Scheme spec: [scheme_hashchain.md](https://github.com/sumithprabhu/HashChain402/blob/main/spec/scheme_hashchain.md) and [scheme_hashchain_evm.md](https://github.com/sumithprabhu/HashChain402/blob/main/spec/scheme_hashchain_evm.md)
- Design notes: [DESIGN.md](https://github.com/sumithprabhu/HashChain402/blob/main/docs/DESIGN.md); security notes: [SECURITY.md](https://github.com/sumithprabhu/HashChain402/blob/main/SECURITY.md)
- End-to-end examples: `examples/quickstart` (direct channel, 5 calls, one claim) and `examples/local-demo` (PQVault, delegation, reclaim)

## License

MIT
