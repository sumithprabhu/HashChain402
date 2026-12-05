import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { keccak256, toHex, type Address, type Hex } from "viem";
import { HashChain } from "@hashchain402/core";
import {
  Errors,
  HEADER_PAYMENT,
  HEADER_REQUIRED,
  HEADER_RESPONSE,
  MemoryHub,
  caip2,
  decodeHeader,
  encodeHeader,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentResponse,
} from "@hashchain402/protocol";
import { ChannelStore, ClaimScheduler, MemoryChainAdapter, hashchain402 } from "../src/index.ts";

const BUYER = "0x1111111111111111111111111111111111111111" as Address;
const SELLER = "0x2222222222222222222222222222222222222222" as Address;
const TOKEN = "0x3333333333333333333333333333333333333333" as Address;
const PRICE = 100n;

function setup(o: { units?: number; maxUnits?: number; ttl?: number; dbPath?: string; policy?: ConstructorParameters<typeof ClaimScheduler>[0]["policy"]; seller?: Address } = {}) {
  const mem = new MemoryHub();
  mem.balances.set(BUYER.toLowerCase(), 10n ** 12n);
  const adapter = new MemoryChainAdapter(mem, SELLER);
  const store = new ChannelStore(o.dbPath ?? ":memory:");
  const scheduler = new ClaimScheduler({ store, adapter, policy: o.policy, now: () => mem.now });
  const app = new Hono();
  app.get(
    "/signal",
    hashchain402({ adapter, store, scheduler, network: caip2(mem.chainId), hub: mem.address, asset: TOKEN, payTo: SELLER, unitPrice: PRICE, units: o.units ?? 1, now: () => mem.now }),
    (c) => c.json({ risk: 0.42 }),
  );
  const maxUnits = o.maxUnits ?? 50;
  const salt = keccak256(toHex("salt"));
  const tag = mem.tagFor(BUYER, o.seller ?? SELLER, TOKEN, salt);
  const chain = new HashChain(keccak256(toHex(`seed-${Math.random()}`)), tag, maxUnits, 16);
  const { channelId } = mem.open(BUYER, { seller: o.seller ?? SELLER, token: TOKEN, unitPrice: PRICE, maxUnits, anchor: chain.anchor, expiry: mem.now + (o.ttl ?? 3600), salt });

  const accepted = async () => decodeHeader<PaymentRequired>((await app.request("/signal")).headers.get(HEADER_REQUIRED)!).accepts[0]!;
  const pay = async (index: number, preimage: Hex = chain.payment(index), id: Hex = channelId) => {
    const pp: PaymentPayload = { x402Version: 2, accepted: await accepted(), payload: { channelId: id, index, preimage } };
    return app.request("/signal", { headers: { [HEADER_PAYMENT]: encodeHeader(pp) } });
  };
  return { mem, adapter, store, scheduler, app, chain, channelId, pay };
}

const errorOf = (r: Response) => decodeHeader<PaymentRequired>(r.headers.get(HEADER_REQUIRED)!).error;

test("unpaid request gets 402 with a base64 x402 v2 PAYMENT-REQUIRED header", async () => {
  const { app, mem } = setup({ units: 3 });
  const r = await app.request("/signal");
  assert.equal(r.status, 402);
  const pr = decodeHeader<PaymentRequired>(r.headers.get(HEADER_REQUIRED)!);
  assert.equal(pr.x402Version, 2);
  assert.equal(pr.error, undefined);
  const a = pr.accepts[0]!;
  assert.deepEqual(
    { scheme: a.scheme, network: a.network, amount: a.amount, asset: a.asset, payTo: a.payTo, maxTimeoutSeconds: a.maxTimeoutSeconds },
    { scheme: "hashchain", network: "eip155:31337", amount: "300", asset: TOKEN, payTo: SELLER, maxTimeoutSeconds: 60 },
  );
  assert.deepEqual(a.extra, { hub: mem.address, unitPrice: "100", minUnits: 100, hash: "keccak256-tagged-v1", paymentFlow: "authorization" });
});

test("valid payments are served, persisted and answered with PAYMENT-RESPONSE", async () => {
  const { pay, store, channelId, chain } = setup();
  for (const i of [1, 2, 3]) {
    const r = await pay(i);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { risk: 0.42 });
    const resp = decodeHeader<PaymentResponse>(r.headers.get(HEADER_RESPONSE)!);
    assert.deepEqual(resp, { success: true, network: "eip155:31337", channelId, index: i, remainingUnits: 50 - i, claimedUnits: 0 });
  }
  const row = store.get(channelId)!;
  assert.equal(row.lastIndex, 3);
  assert.equal(row.lastValue, chain.payment(3));
});

test("replay of an accepted payment is rejected (index_not_advancing)", async () => {
  const { pay } = setup();
  assert.equal((await pay(1)).status, 200);
  assert.equal((await pay(2)).status, 200);
  for (const i of [2, 1]) {
    const r = await pay(i);
    assert.equal(r.status, 402);
    assert.equal(errorOf(r), Errors.indexNotAdvancing);
  }
});

test("skipped index: claiming index 3 with the preimage for 2 fails; a genuine skip pays 2 units", async () => {
  const { pay, chain, store, channelId } = setup();
  assert.equal((await pay(1)).status, 200);
  const bad = await pay(3, chain.payment(2));
  assert.equal(bad.status, 402);
  assert.equal(errorOf(bad), Errors.badPreimage);
  // Overpaying by revealing further down the chain is valid and advances by 2.
  assert.equal((await pay(3)).status, 200);
  assert.equal(store.get(channelId)!.lastIndex, 3);
});

test("wrong preimage is rejected (bad_preimage) and state does not move", async () => {
  const { pay, store, channelId } = setup();
  const r = await pay(1, keccak256(toHex("guess")));
  assert.equal(r.status, 402);
  assert.equal(errorOf(r), Errors.badPreimage);
  assert.equal(store.get(channelId)!.lastIndex, 0);
});

test("overspend beyond the deposit is rejected (insufficient_units)", async () => {
  const { pay, chain } = setup({ maxUnits: 5 });
  for (let i = 1; i <= 5; i++) assert.equal((await pay(i)).status, 200);
  // The buyer has no value for index 6; whatever it sends, index > maxUnits is refused first.
  const r = await pay(6, keccak256(chain.payment(5)));
  assert.equal(r.status, 402);
  assert.equal(errorOf(r), Errors.insufficientUnits);
});

test("advance smaller than the price is rejected (insufficient_units)", async () => {
  const { pay } = setup({ units: 3 });
  const r = await pay(2);
  assert.equal(r.status, 402);
  assert.equal(errorOf(r), Errors.insufficientUnits);
  assert.equal((await pay(3)).status, 200);
});

test("unknown channel and channel for another seller are rejected (unknown_channel)", async () => {
  const { pay, chain } = setup();
  const r = await pay(1, chain.payment(1), keccak256(toHex("nope")));
  assert.equal(r.status, 402);
  assert.equal(errorOf(r), Errors.unknownChannel);

  const other = setup({ seller: "0x4444444444444444444444444444444444444444" });
  const r2 = await other.pay(1);
  assert.equal(errorOf(r2), Errors.unknownChannel);
});

test("channel close to expiry is rejected (channel_expiring)", async () => {
  const { pay } = setup({ ttl: 100 });
  const r = await pay(1);
  assert.equal(r.status, 402);
  assert.equal(errorOf(r), Errors.channelExpiring);
});

test("malformed header, wrong version and wrong network are rejected", async () => {
  const { app, chain, channelId, mem } = setup();
  const bad = await app.request("/signal", { headers: { [HEADER_PAYMENT]: "not base64 json" } });
  assert.equal(errorOf(bad), Errors.invalidPayload);
  const accepted = decodeHeader<PaymentRequired>((await app.request("/signal")).headers.get(HEADER_REQUIRED)!).accepts[0]!;
  const send = (pp: unknown) => app.request("/signal", { headers: { [HEADER_PAYMENT]: encodeHeader(pp) } });
  const payload = { channelId, index: 1, preimage: chain.payment(1) };
  assert.equal(errorOf(await send({ x402Version: 1, accepted, payload })), Errors.invalidVersion);
  assert.equal(errorOf(await send({ x402Version: 2, accepted: { ...accepted, network: "eip155:1" }, payload })), Errors.invalidNetwork);
  assert.equal(errorOf(await send({ x402Version: 2, accepted, payload: { ...payload, index: 1.5 } })), Errors.invalidPayload);
  assert.equal(mem.txs.length, 1); // only the open
});

test("concurrent payments on one channel are serialised: exactly one of two equal indexes wins", async () => {
  const { pay } = setup();
  const rs = await Promise.all([pay(1), pay(1), pay(2)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 200, 402]);
});

test("state survives a restart (SQLite file)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hc402-"));
  const dbPath = path.join(dir, "seller.db");
  const s = setup({ dbPath });
  assert.equal((await s.pay(1)).status, 200);
  assert.equal((await s.pay(2)).status, 200);
  s.store.close();
  const reopened = new ChannelStore(dbPath);
  const row = reopened.get(s.channelId)!;
  assert.equal(row.lastIndex, 2);
  assert.equal(row.lastValue, s.chain.payment(2));
  reopened.close();
  fs.rmSync(dir, { recursive: true });
});

test("scheduler claims a backlog larger than MAX_STEPS_PER_CLAIM in chunks", async () => {
  const s = setup({ maxUnits: 30, policy: { thresholdUnits: 1000, maxStepsPerClaim: 4, stepsMargin: -100 } });
  for (let i = 1; i <= 10; i++) assert.equal((await s.pay(i)).status, 200);
  await s.scheduler.idle();
  assert.equal(s.store.claims().length, 0);
  await s.scheduler.flush();
  assert.deepEqual(s.store.claims().map((c) => c.steps), [4, 4, 2]);
  assert.equal(s.mem.read(s.channelId)!.claimedUnits, 10);
  assert.equal(s.mem.balanceOf(SELLER), 1000n);
});

test("scheduler claims at the threshold, near max steps, and before expiry", async () => {
  const s = setup({ maxUnits: 30, policy: { thresholdUnits: 5, maxStepsPerClaim: 100, stepsMargin: 0, expiryMarginSeconds: 600 } });
  for (let i = 1; i <= 5; i++) assert.equal((await s.pay(i)).status, 200);
  await s.scheduler.idle();
  assert.deepEqual(s.store.claims().map((c) => c.steps), [5]);
  assert.equal(s.mem.read(s.channelId)!.claimedUnits, 5);
  assert.equal(s.mem.balanceOf(SELLER), 500n);
  assert.equal(s.scheduler.reason({ ...s.store.get(s.channelId)!, lastIndex: 5 + 100 }), "max-steps");

  // below threshold: nothing; near expiry: tick claims the remainder
  for (let i = 6; i <= 7; i++) assert.equal((await s.pay(i)).status, 200);
  await s.scheduler.idle();
  assert.equal(s.mem.read(s.channelId)!.claimedUnits, 5);
  s.mem.now += 3600 - 500;
  await s.scheduler.tick();
  assert.equal(s.mem.read(s.channelId)!.claimedUnits, 7);
});

test("payments arriving during an in-flight claim do not trigger a stream of tiny claims", async () => {
  const s = setup({ maxUnits: 50, policy: { thresholdUnits: 10 } });
  const realClaim = s.adapter.claim.bind(s.adapter);
  s.adapter.claim = async (...a) => {
    await new Promise((r) => setTimeout(r, 20)); // a slow chain
    return realClaim(...a);
  };
  for (let i = 1; i <= 25; i++) {
    assert.equal((await s.pay(i)).status, 200);
    await new Promise((r) => setTimeout(r, 5)); // steady trickle of calls
  }
  await s.scheduler.idle();
  const steps = s.store.claims().map((c) => c.steps);
  assert.ok(steps.every((k) => k >= 10), `claims ${steps}`);
  assert.ok(steps.length <= 2, `claims ${steps}`);
});

test("scheduler close settles and refunds the buyer", async () => {
  const s = setup({ maxUnits: 10 });
  for (let i = 1; i <= 3; i++) await s.pay(i);
  const before = s.mem.balanceOf(BUYER);
  await s.scheduler.close(s.channelId);
  assert.equal(s.mem.balanceOf(SELLER), 300n);
  assert.equal(s.mem.balanceOf(BUYER) - before, 700n);
  const r = await s.pay(4);
  assert.equal(errorOf(r), Errors.unknownChannel); // closed
});

test("seller restarted without its DB resumes from the on-chain tip", async () => {
  const s = setup({ maxUnits: 20 });
  for (let i = 1; i <= 4; i++) await s.pay(i);
  await s.scheduler.flush();
  // fresh store, same chain
  const store = new ChannelStore();
  const app = new Hono();
  app.get("/signal", hashchain402({ adapter: s.adapter, store, network: "eip155:31337", hub: s.mem.address, asset: TOKEN, payTo: SELLER, unitPrice: PRICE, now: () => s.mem.now }), (c) => c.text("ok"));
  const accepted = decodeHeader<PaymentRequired>((await app.request("/signal")).headers.get(HEADER_REQUIRED)!).accepts[0]!;
  const send = (i: number) => app.request("/signal", { headers: { [HEADER_PAYMENT]: encodeHeader({ x402Version: 2, accepted, payload: { channelId: s.channelId, index: i, preimage: s.chain.payment(i) } }) } });
  assert.equal(errorOf(await send(4)), Errors.indexNotAdvancing);
  assert.equal((await send(5)).status, 200);
});
