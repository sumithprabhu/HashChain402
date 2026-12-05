import { test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { getAddress, toCoinType, type Address, type Hex } from "viem";
import { HEADER_REQUIRED, MemoryHub, caip2, decodeHeader, encodeHeader, type PaymentRequired } from "@hashchain402/protocol";
import { ChannelStore, ClaimScheduler, MemoryChainAdapter, hashchain402 } from "@hashchain402/seller";
import { HashchainBuyer, MemoryBuyerChain, PaymentBindingError } from "@hashchain402/buyer";
import { sellerTree } from "@hashchain402/core";
import {
  EnsKeys,
  EnsRecordError,
  EnsSellerResolver,
  decodeInteropList,
  decodeSellerRecords,
  encodeInteropAddress,
  encodeInteropList,
  encodeSellerRecords,
  sellerTreeFromNames,
  type EnsReader,
} from "../src/index.ts";

const SELLER = "0x2222222222222222222222222222222222222222" as Address;
const TOKEN = getAddress("0x561a05d34e611fc3648ce13c5e4c840b9f897b0e");
const HUB = getAddress("0xd8232d175930e0ddf72103eb8296afff58e586ac");
const TACHI = "eip155:1413695561";
const NAME = "riskdesk.hashchain402.eth";

test("ERC-7930 encoding matches the ENSIP-31 example and round-trips", () => {
  // ENSIP-31: USDC on Ethereum, USDC on Base, native ETH on Ethereum
  const example = "0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb480001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda0291300010000010100" as Hex;
  const list = decodeInteropList(example);
  assert.deepEqual(list, [
    { network: "eip155:1", chainId: 1, address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" },
    { network: "eip155:8453", chainId: 8453, address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" },
    { network: "eip155:1", chainId: 1, address: undefined },
  ]);
  assert.equal(encodeInteropList(list), example);
  // Tachi Signet's 4-byte chain id
  // Tachi Signet: 4-byte chain reference 0x54434849 (1413695561), 20-byte token
  assert.equal(encodeInteropAddress(1413695561, TOKEN), `0x0001000004544348491${"4"}${TOKEN.slice(2).toLowerCase()}`);
  assert.deepEqual(decodeInteropList(encodeInteropAddress(1413695561, TOKEN)), [{ network: TACHI, chainId: 1413695561, address: TOKEN }]);
  assert.throws(() => decodeInteropList("0x0001000001"), /truncated/);
});

function published() {
  return encodeSellerRecords({ endpoint: "https://seller.example/signal", context: "BTC risk", terms: { network: TACHI, payTo: SELLER, hub: HUB, asset: TOKEN } });
}

/** Mock ENS: records per name, counting lookups. */
function mockReader(records: Record<string, ReturnType<typeof published>>) {
  let reads = 0;
  const reader: EnsReader = {
    async text(name, key) {
      reads++;
      return records[name]?.texts[key] ?? null;
    },
    async data(name, key) {
      reads++;
      return records[name]?.data[key] ?? null;
    },
    async addr(name, coinType) {
      reads++;
      return records[name]?.addresses.find((a) => a.coinType === coinType)?.address ?? null;
    },
  };
  return { reader, reads: () => reads };
}

test("seller records encode to ENSIP-26 / ENSIP-31 / ENSIP-11 records and decode back", () => {
  const r = published();
  assert.equal(r.texts[EnsKeys.endpoint], "https://seller.example/signal");
  assert.equal(r.texts[EnsKeys.schemes], "hashchain");
  assert.equal(r.texts[EnsKeys.hub], `${TACHI}:${HUB}`);
  assert.equal(r.addresses[0]!.coinType, toCoinType(1413695561));
  assert.equal(r.addresses[0]!.coinType, 0x80000000n | 1413695561n);
  const s = decodeSellerRecords(NAME, { texts: r.texts, paymentPreference: r.data[EnsKeys.paymentPreference]!, payTo: SELLER });
  assert.deepEqual(s, { name: NAME, endpoint: "https://seller.example/signal", schemes: ["hashchain"], terms: { network: TACHI, payTo: SELLER, hub: HUB, asset: TOKEN }, context: "BTC risk" });
});

test("decode names the missing or bad record", () => {
  const r = published();
  const base = { texts: r.texts as Record<string, string | null>, paymentPreference: r.data[EnsKeys.paymentPreference]!, payTo: SELLER };
  const err = (raw: Partial<typeof base>) => {
    try {
      decodeSellerRecords(NAME, { ...base, ...raw });
    } catch (e) {
      assert.ok(e instanceof EnsRecordError);
      return e.message;
    }
    return "no error";
  };
  assert.match(err({ texts: { ...r.texts, [EnsKeys.endpoint]: null } }), /agent-endpoint\[x402\]/);
  assert.match(err({ texts: { ...r.texts, [EnsKeys.endpoint]: "ftp://x" } }), /http/);
  assert.match(err({ texts: { ...r.texts, [EnsKeys.schemes]: "exact" } }), /does not include hashchain/);
  assert.match(err({ texts: { ...r.texts, [EnsKeys.hub]: "0xabc" } }), /CAIP-10/);
  assert.match(err({ paymentPreference: null as never }), /payment-preference/);
  assert.match(err({ paymentPreference: encodeInteropList([{ chainId: 1, address: TOKEN }]) }), /no token on eip155:1413695561/);
  assert.match(err({ payTo: null as never }), /no address for eip155:1413695561/);
});

test("EnsSellerResolver caches with a TTL, normalises names and never caches failures", async () => {
  let now = 0;
  const m = mockReader({ [NAME]: published() });
  const res = new EnsSellerResolver({ reader: m.reader, ttlMs: 1000, now: () => now });
  const a = await res.resolveSeller("RiskDesk.HashChain402.eth");
  assert.equal(a.terms.payTo, SELLER);
  const n = m.reads();
  await res.resolveSeller(NAME);
  assert.equal(m.reads(), n); // cached
  now = 1000;
  await res.resolveSeller(NAME);
  assert.equal(m.reads(), 2 * n); // expired → re-read
  await assert.rejects(res.resolveSeller("nobody.hashchain402.eth"), EnsRecordError);
  const before = m.reads();
  await assert.rejects(res.resolveSeller("nobody.hashchain402.eth"), EnsRecordError);
  assert.ok(m.reads() > before);
});

test("buyer + ENS: pays the published seller, refuses a spoofed payTo with ens_payto_mismatch", async () => {
  const BUYER = "0x1111111111111111111111111111111111111111" as Address;
  const mem = new MemoryHub();
  mem.balances.set(BUYER.toLowerCase(), 1_000_000n);
  const adapter = new MemoryChainAdapter(mem, SELLER);
  const store = new ChannelStore();
  const scheduler = new ClaimScheduler({ store, adapter, policy: { thresholdUnits: 1_000_000 }, now: () => mem.now });
  const app = new Hono();
  const mw = hashchain402({ adapter, store, scheduler, network: caip2(mem.chainId), hub: mem.address, asset: TOKEN, payTo: SELLER, unitPrice: 10n, units: 1, minUnits: 10, now: () => mem.now });
  app.get("/signal", mw, (c) => c.json({ ok: true }));
  app.get("/hijacked", async (c) => {
    const pr = decodeHeader<PaymentRequired>((await app.request("http://seller.example/signal")).headers.get(HEADER_REQUIRED)!);
    pr.accepts[0]!.payTo = "0x6666666666666666666666666666666666666666";
    return c.body(null, 402, { [HEADER_REQUIRED]: encodeHeader(pr) });
  });
  const rec = encodeSellerRecords({ endpoint: "http://seller.example/signal", terms: { network: caip2(mem.chainId), payTo: SELLER, hub: mem.address, asset: TOKEN } });
  const names = new EnsSellerResolver({ reader: mockReader({ [NAME]: rec }).reader });
  const buyer = new HashchainBuyer({ chain: new MemoryBuyerChain(mem, BUYER), fetch: ((i: string | URL | Request, init?: RequestInit) => app.request(i, init)) as typeof fetch, unitsPerChannel: 100, names });
  assert.equal((await buyer.paidFetch(NAME)).status, 200);
  await assert.rejects(buyer.paidFetch("http://seller.example/hijacked", { ens: NAME }), (e: unknown) => e instanceof PaymentBindingError && e.code === "ens_payto_mismatch");
  assert.equal(mem.txs.length, 1); // only the genuine channel open
});

test("sellerTreeFromNames builds the PQVault allow-list from names", async () => {
  const OTHER = "0x7777777777777777777777777777777777777777" as Address;
  const other = encodeSellerRecords({ endpoint: "https://b.example/x", terms: { network: TACHI, payTo: OTHER, hub: HUB, asset: TOKEN } });
  const names = new EnsSellerResolver({ reader: mockReader({ [NAME]: published(), "b.hashchain402.eth": other }).reader });
  const t = await sellerTreeFromNames(names, [NAME, "b.hashchain402.eth"], { network: TACHI, hub: HUB, asset: TOKEN });
  const direct = sellerTree([SELLER, OTHER]);
  assert.equal(t.root, direct.root);
  assert.deepEqual(t.proof(OTHER), direct.proof(OTHER));
  assert.equal(t.addressOf("b.hashchain402.eth"), OTHER);
  await assert.rejects(sellerTreeFromNames(names, [NAME], { network: "eip155:1" }), /settles with network/);
});
