import { test } from "node:test";
import assert from "node:assert/strict";
import { HASH_ID, chainIdFromCaip2, caip2, channelHubAbi, decodeHeader, encodeHeader, pickHashchain, unitsFor, type PaymentRequired, type PaymentRequirements } from "../src/index.ts";

const req = (over: object = {}): PaymentRequirements => ({
  scheme: "hashchain" as const,
  network: "eip155:31337",
  amount: "300",
  asset: "0x3333333333333333333333333333333333333333" as const,
  payTo: "0x2222222222222222222222222222222222222222" as const,
  maxTimeoutSeconds: 60,
  extra: { hub: "0x00000000000000000000000000000000000000AB" as const, unitPrice: "100", minUnits: 100, hash: HASH_ID },
  ...over,
});

test("headers round-trip as base64 JSON", () => {
  const pr: PaymentRequired = { x402Version: 2, accepts: [req()] };
  const h = encodeHeader(pr);
  assert.match(h, /^[A-Za-z0-9+/]+=*$/);
  assert.deepEqual(decodeHeader(h), pr);
});

test("pickHashchain ignores other schemes; unitsFor rounds up", () => {
  const pr = { x402Version: 2, accepts: [{ ...req(), scheme: "exact" } as never, req()] };
  assert.equal(pickHashchain(pr)?.scheme, "hashchain");
  assert.equal(unitsFor(req()), 3);
  assert.equal(unitsFor(req({ amount: "301" })), 4);
});

test("CAIP-2 helpers", () => {
  assert.equal(caip2(1413695561), "eip155:1413695561");
  assert.equal(chainIdFromCaip2("eip155:296"), 296);
  assert.throws(() => chainIdFromCaip2("solana:abc"));
});

test("generated ABI matches the ChannelHub getter layout readChannelViem relies on", () => {
  const getter = channelHubAbi.find((x) => x.type === "function" && x.name === "channels");
  assert.ok(getter && "outputs" in getter);
  assert.deepEqual(getter.outputs.map((o) => o.name), ["buyer", "expiry", "seller", "maxUnits", "token", "claimedUnits", "unitPrice", "tag", "tip", "closed"]);
});
