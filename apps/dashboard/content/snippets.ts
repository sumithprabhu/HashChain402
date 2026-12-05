/**
 * Code snippets shared by the landing page and the docs. Every name here exists in packages/*;
 * import paths use the `hashchain402` package subpaths (packages/sdk).
 */

/** Once the package is on npm (not yet published). hono is only needed by sellers. */
export const INSTALL = `npm install hashchain402 viem hono`;

/** Until then: build and pack the SDK from the repository, then install the tarball. */
export const INSTALL_FROM_REPO = `
git clone https://github.com/sumithprabhu/HashChain402.git && cd HashChain402
npm install
cd packages/sdk && npm run build && npm pack   # writes hashchain402-0.1.0.tgz
# in your project:
npm install /path/to/hashchain402/packages/sdk/hashchain402-0.1.0.tgz viem hono
`;

export const MEMORY_SNIPPET = `
import { Hono } from "hono";
import { MemoryHub, caip2 } from "hashchain402/protocol";
import { ChannelStore, ClaimScheduler, MemoryChainAdapter, hashchain402 } from "hashchain402/seller";
import { HashchainBuyer, MemoryBuyerChain } from "hashchain402/buyer";

const BUYER = "0x1111111111111111111111111111111111111111";
const SELLER = "0x2222222222222222222222222222222222222222";
const TOKEN = "0x3333333333333333333333333333333333333333";

// An in-memory ChannelHub: same checks and hashing as the contract, no real funds
const hub = new MemoryHub();
hub.balances.set(BUYER.toLowerCase(), 1_000_000n);

// Seller: one middleware on one route
const adapter = new MemoryChainAdapter(hub, SELLER);
const store = new ChannelStore(); // ":memory:" SQLite
const scheduler = new ClaimScheduler({ store, adapter });
const app = new Hono();
app.get(
  "/signal",
  hashchain402({ adapter, store, scheduler, network: caip2(hub.chainId), hub: hub.address, asset: TOKEN, payTo: SELLER, unitPrice: 10n }),
  (c) => c.json({ ok: true }),
);

// Agent: fetch is routed straight into the Hono app
const buyer = new HashchainBuyer({
  chain: new MemoryBuyerChain(hub, BUYER),
  fetch: ((input, init) => app.request(input, init)) as typeof fetch,
  unitsPerChannel: 100,
});
for (let i = 0; i < 25; i++) await buyer.paidFetch("http://seller.test/signal");

console.log(buyer.receipts.at(-1)); // { index: 25, remainingUnits: 75, ... }
console.log(hub.txs.length);         // 1: only the channel open
await scheduler.flush();             // one claim settles all 25 calls
console.log(hub.txs.length);         // 2
`;

export const SELLER_SNIPPET = `
import { Hono } from "hono";
import { hashchain402, ChannelStore, ClaimScheduler } from "hashchain402/seller";
import { TachiAccount, TachiChainAdapter, TACHI_SIGNET } from "hashchain402/tachi";

const seller = new TachiAccount(process.env.SELLER_KEY!);
const adapter = new TachiChainAdapter(seller, HUB);
const store = new ChannelStore("payments.db");
const scheduler = new ClaimScheduler({ store, adapter });
scheduler.start(); // claims on-chain by threshold and before expiry

const app = new Hono();
app.get(
  "/signal",
  hashchain402({ adapter, store, scheduler, network: TACHI_SIGNET.caip2, hub: HUB, asset: MUSD, payTo: seller.address, unitPrice: 100n }),
  (c) => c.json({ riskScore: 42 }),
);
`;

export const AGENT_SNIPPET = `
import { HashchainBuyer, SliceClient, encodeSliceToken } from "hashchain402/buyer";
import { sellerTree } from "hashchain402/core";
import { TachiAccount, TachiVaultBuyerChain } from "hashchain402/tachi";

const agent = new TachiAccount(process.env.AGENT_KEY!);
const allowList = sellerTree([SELLER]); // same list the owner put in the grant
const chain = new TachiVaultBuyerChain(agent, HUB, VAULT, MUSD, (s) => allowList.proof(s));
const buyer = new HashchainBuyer({ chain, budget: { maxDepositPerSeller: 50_000n } });

// First call: 402 → opens a channel inside the owner's grant → pays with a hash → 200
const res = await buyer.paidFetch("https://seller.example/signal");

// Give a sub-agent 20 calls: one hash value, no wallet, no key
const { channelId } = buyer.receipts.at(-1)!;
const token = encodeSliceToken(buyer.delegate(channelId, 20));
const sub = new SliceClient(token);
await sub.paidFetch("https://seller.example/signal");
`;
