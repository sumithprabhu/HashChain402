import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import type { Address } from "viem";
import { Errors, HEADER_REQUIRED, MemoryHub, caip2, decodeHeader, type PaymentRequired } from "@hashchain402/protocol";
import { ChannelStore, ClaimScheduler, MemoryChainAdapter, hashchain402 } from "@hashchain402/seller";
import { BudgetExceededError, HashchainBuyer, MemoryBuyerChain, SliceClient, decodeSliceToken, encodeSliceToken, type BuyerEvent } from "../src/index.ts";

const BUYER = "0x1111111111111111111111111111111111111111" as Address;
const SELLER = "0x2222222222222222222222222222222222222222" as Address;
const TOKEN = "0x3333333333333333333333333333333333333333" as Address;
const URL_ = "http://seller.test/signal";

function world(o: { units?: number; minUnits?: number } = {}) {
  const mem = new MemoryHub();
  mem.balances.set(BUYER.toLowerCase(), 1_000_000n);
  const adapter = new MemoryChainAdapter(mem, SELLER);
  const store = new ChannelStore();
  const scheduler = new ClaimScheduler({ store, adapter, policy: { thresholdUnits: 1_000_000 }, now: () => mem.now });
  const app = new Hono();
  let served = 0;
  app.get(
    "/signal",
    hashchain402({ adapter, store, scheduler, network: caip2(mem.chainId), hub: mem.address, asset: TOKEN, payTo: SELLER, unitPrice: 10n, units: o.units ?? 1, minUnits: o.minUnits ?? 10, now: () => mem.now }),
    (c) => c.json({ n: ++served }),
  );
  app.get("/free", (c) => c.text("free"));
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => app.request(input, init)) as typeof fetch;
  const chain = new MemoryBuyerChain(mem, BUYER);
  return { mem, store, scheduler, app, fetchImpl, chain };
}

test("paidFetch opens one channel on the first 402 and pays every call from it", async () => {
  const w = world();
  const events: BuyerEvent[] = [];
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, onEvent: (e) => events.push(e) });
  for (let i = 1; i <= 25; i++) {
    const r = await buyer.paidFetch(URL_);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { n: i });
  }
  assert.equal(events.filter((e) => e.type === "open").length, 1);
  assert.equal(w.mem.txs.length, 1); // 25 paid calls, one transaction
  assert.equal(buyer.receipts.length, 25);
  const last = buyer.receipts.at(-1)!;
  assert.equal(last.index, 25);
  assert.equal(last.remainingUnits, 75);
  assert.equal(w.mem.balanceOf(BUYER), 1_000_000n - 1000n);

  // non-402 responses pass through untouched
  assert.equal(await (await buyer.paidFetch("http://seller.test/free")).text(), "free");
});

test("multi-unit prices advance the index by the price in units", async () => {
  const w = world({ units: 3 });
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 30 });
  for (let i = 0; i < 10; i++) assert.equal((await buyer.paidFetch(URL_)).status, 200);
  assert.equal(buyer.receipts.at(-1)!.index, 30);
  // channel exhausted: the next call opens a second channel
  assert.equal((await buyer.paidFetch(URL_)).status, 200);
  assert.equal(buyer.channels.size, 2);
});

test("budget policy caps deposits per seller, shrinking or refusing channels", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, budget: { maxDepositPerSeller: 1500n } });
  for (let i = 0; i < 100; i++) assert.equal((await buyer.paidFetch(URL_)).status, 200);
  // second channel is shrunk to the 500 left in the budget (50 units)
  for (let i = 0; i < 50; i++) assert.equal((await buyer.paidFetch(URL_)).status, 200);
  const sizes = [...buyer.channels.values()].map((c) => c.maxUnits);
  assert.deepEqual(sizes, [100, 50]);
  await assert.rejects(buyer.paidFetch(URL_), BudgetExceededError);
  assert.equal(buyer.committedTo(SELLER), 1500n);
});

test("delegate hands a slice to a wallet-less sub-agent, which is refused past its cap", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100 });
  for (let i = 0; i < 5; i++) await buyer.paidFetch(URL_);
  const [ch] = buyer.channels.values();
  const token = buyer.delegate(ch!.channelId, 4);
  assert.deepEqual({ fromIndex: token.fromIndex, capIndex: token.capIndex }, { fromIndex: 5, capIndex: 9 });

  // the token survives serialisation
  const wire = encodeSliceToken(token);
  assert.deepEqual(decodeSliceToken(wire), token);
  const sub = new SliceClient(wire, { fetch: w.fetchImpl });
  for (let i = 0; i < 4; i++) assert.equal((await sub.paidFetch(URL_)).status, 200);
  assert.equal(sub.remainingUnits, 0);
  const refused = await sub.paidFetch(URL_);
  assert.equal(refused.status, 402);
  assert.equal(w.store.get(ch!.channelId)!.lastIndex, 9);

  // the parent resumes after the slice
  const r = await buyer.paidFetch(URL_);
  assert.equal(r.status, 200);
  assert.equal(buyer.receipts.at(-1)!.index, 10);
  assert.throws(() => buyer.delegate(ch!.channelId, 1000), RangeError);
});

test("parent resuming early skips the unused part of a slice; the slice then stops working", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100 });
  await buyer.paidFetch(URL_);
  const [ch] = buyer.channels.values();
  const sub = new SliceClient(buyer.delegate(ch!.channelId, 10), { fetch: w.fetchImpl });
  assert.equal((await sub.paidFetch(URL_)).status, 200); // uses 1 of 10
  assert.equal((await buyer.paidFetch(URL_)).status, 200); // parent pays index 12
  const late = await sub.paidFetch(URL_);
  assert.equal(late.status, 402);
  assert.equal(decodeHeader<PaymentRequired>(late.headers.get(HEADER_REQUIRED)!).error, Errors.indexNotAdvancing);
});

test("reclaimExpired refunds the unclaimed remainder of expired channels only", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, channelTtlSeconds: 1000 });
  for (let i = 0; i < 30; i++) await buyer.paidFetch(URL_);
  await w.scheduler.flush(); // seller claims 30 units = 300
  assert.deepEqual(await buyer.reclaimExpired(), []);
  w.mem.now += 1001;
  const before = w.mem.balanceOf(BUYER);
  const res = await buyer.reclaimExpired();
  assert.equal(res.length, 1);
  assert.equal(res[0]!.refunded, 700n);
  assert.equal(w.mem.balanceOf(BUYER) - before, 700n);
  assert.deepEqual(await buyer.reclaimExpired(), []);
});

test("buyer state can be persisted and resumed from a file", async () => {
  const w = world();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hc402-buyer-"));
  const statePath = path.join(dir, "buyer.json");
  const b1 = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, statePath });
  for (let i = 0; i < 3; i++) await b1.paidFetch(URL_);
  assert.equal(fs.statSync(statePath).mode & 0o777, 0o600);
  const b2 = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, statePath });
  assert.equal((await b2.paidFetch(URL_)).status, 200);
  assert.equal(b2.receipts[0]!.index, 4);
  assert.equal(w.mem.txs.length, 1);
  fs.rmSync(dir, { recursive: true });
});

test("a channel the seller refuses as expiring is retired and a new one opened", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, channelTtlSeconds: 1000, expiryMarginSeconds: 0 });
  await buyer.paidFetch(URL_);
  w.mem.now += 1000 - 100; // buyer thinks 100 s is enough, seller wants 60 + 120
  const r = await buyer.paidFetch(URL_);
  assert.equal(r.status, 402);
  assert.equal((await buyer.paidFetch(URL_)).status, 200);
  assert.equal(buyer.channels.size, 2);
});
