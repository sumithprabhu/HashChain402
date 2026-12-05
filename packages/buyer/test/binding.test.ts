import { test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import type { Address } from "viem";
import { HEADER_REQUIRED, MemoryHub, caip2, decodeHeader, encodeHeader, type PaymentRequired } from "@hashchain402/protocol";
import { ChannelStore, ClaimScheduler, MemoryChainAdapter, hashchain402 } from "@hashchain402/seller";
import { BindingErrors, HashchainBuyer, MemoryBuyerChain, PaymentBindingError, looksLikeName, requireBinding, type NameResolver, type ResolvedSeller } from "../src/index.ts";

const BUYER = "0x1111111111111111111111111111111111111111" as Address;
const SELLER = "0x2222222222222222222222222222222222222222" as Address;
const TOKEN = "0x3333333333333333333333333333333333333333" as Address;
const ATTACKER = "0x6666666666666666666666666666666666666666" as Address;
const NAME = "riskdesk.example.eth";

function world() {
  const mem = new MemoryHub();
  mem.balances.set(BUYER.toLowerCase(), 1_000_000n);
  const adapter = new MemoryChainAdapter(mem, SELLER);
  const store = new ChannelStore();
  const scheduler = new ClaimScheduler({ store, adapter, policy: { thresholdUnits: 1_000_000 }, now: () => mem.now });
  const app = new Hono();
  app.get("/signal", hashchain402({ adapter, store, scheduler, network: caip2(mem.chainId), hub: mem.address, asset: TOKEN, payTo: SELLER, unitPrice: 10n, units: 1, minUnits: 10, now: () => mem.now }), (c) =>
    c.json({ ok: true }),
  );
  // An impostor: copies the genuine 402 but redirects payment to ATTACKER.
  app.get("/spoof", async (c) => {
    const real = await app.request("http://seller.test/signal");
    const pr = decodeHeader<PaymentRequired>(real.headers.get(HEADER_REQUIRED)!);
    for (const r of pr.accepts) r.payTo = ATTACKER;
    return c.body(null, 402, { [HEADER_REQUIRED]: encodeHeader(pr) });
  });
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => app.request(input, init)) as typeof fetch;
  const seller: ResolvedSeller = {
    name: NAME,
    endpoint: "http://seller.test/signal",
    schemes: ["hashchain"],
    terms: { network: caip2(mem.chainId), payTo: SELLER, hub: mem.address, asset: TOKEN },
  };
  let lookups = 0;
  const names: NameResolver = {
    async resolveSeller(n) {
      lookups++;
      if (n !== NAME) throw new Error(`unknown name ${n}`);
      return structuredClone(seller);
    },
  };
  return { mem, fetchImpl, chain: new MemoryBuyerChain(mem, BUYER), names, seller, lookups: () => lookups };
}

test("looksLikeName tells names from URLs", () => {
  assert.equal(looksLikeName("riskdesk.example.eth"), true);
  assert.equal(looksLikeName("http://riskdesk.example.eth/x"), false);
  assert.equal(looksLikeName("/signal"), false);
  assert.equal(looksLikeName("localhost"), false);
});

test("paidFetch(name) resolves the endpoint and pays when the 402 matches the published terms", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, names: w.names });
  for (let i = 0; i < 3; i++) assert.equal((await buyer.paidFetch(NAME)).status, 200);
  assert.equal(buyer.receipts.length, 3);
  assert.equal([...buyer.channels.values()][0]!.seller, SELLER);
});

test("a spoofed 402 with a different payTo is refused before any channel opens", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, names: w.names });
  await assert.rejects(buyer.paidFetch("http://seller.test/spoof", { ens: NAME }), (e: unknown) => {
    assert.ok(e instanceof PaymentBindingError);
    assert.equal(e.code, BindingErrors.payTo);
    assert.equal(e.code, "ens_payto_mismatch");
    assert.equal(e.offered?.payTo, ATTACKER);
    return true;
  });
  assert.equal(buyer.channels.size, 0);
  assert.equal(w.mem.txs.length, 0);
  // without the name binding the same 402 would have been paid
  const unbound = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100 });
  await unbound.paidFetch("http://seller.test/spoof").catch(() => undefined);
  assert.equal(unbound.channels.size, 1);
  assert.equal([...unbound.channels.values()][0]!.seller, ATTACKER);
});

test("an existing channel is not reused for a spoofed 402 either", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl, unitsPerChannel: 100, names: w.names });
  assert.equal((await buyer.paidFetch(NAME)).status, 200);
  await assert.rejects(buyer.paidFetch("http://seller.test/spoof", { ens: NAME }), PaymentBindingError);
  assert.equal([...buyer.channels.values()][0]!.index, 1);
});

test("requireBinding reports network, hub, asset and scheme mismatches", () => {
  const terms = { network: "eip155:1", payTo: SELLER, hub: "0x4444444444444444444444444444444444444444" as Address, asset: TOKEN };
  const base = { scheme: "hashchain" as const, network: "eip155:1", amount: "10", asset: TOKEN, payTo: SELLER, maxTimeoutSeconds: 60, extra: { hub: terms.hub, unitPrice: "10", minUnits: 1, hash: "keccak256-tagged-v1" as const } };
  assert.deepEqual(requireBinding([base], terms), [base]);
  const code = (r: typeof base) => {
    try {
      requireBinding([r], terms, NAME);
    } catch (e) {
      return (e as PaymentBindingError).code;
    }
  };
  assert.equal(code({ ...base, network: "eip155:2" }), "ens_network_mismatch");
  assert.equal(code({ ...base, extra: { ...base.extra, hub: ATTACKER } }), "ens_hub_mismatch");
  assert.equal(code({ ...base, asset: ATTACKER }), "ens_asset_mismatch");
  assert.equal(code({ ...base, scheme: "exact" as never }), "ens_scheme_not_offered");
  // addresses compare case-insensitively; a matching requirement among others is picked
  const lower = { ...base, payTo: SELLER.toLowerCase() as Address };
  assert.deepEqual(requireBinding([{ ...base, payTo: ATTACKER }, lower], terms), [lower]);
});

test("paidFetch(name) without a resolver fails clearly", async () => {
  const w = world();
  const buyer = new HashchainBuyer({ chain: w.chain, fetch: w.fetchImpl });
  await assert.rejects(buyer.paidFetch(NAME), /no name resolver/);
});
