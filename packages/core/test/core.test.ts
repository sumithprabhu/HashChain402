import { test } from "node:test";
import assert from "node:assert/strict";
import { keccak256, toHex } from "viem";
import { HashChain, hashForward, slicePayment, verifyAdvance, wotsPublicKey, wotsRecoverPk, wotsSign, digits } from "../src/index.ts";

const tag = keccak256(toHex("tag"));
const seed = keccak256(toHex("seed"));

test("chain positions and checkpoints agree with naive hashing", () => {
  const c = new HashChain(seed, tag, 1000, 64);
  assert.equal(c.anchor, hashForward(seed, tag, 1000));
  for (const pos of [0, 1, 63, 64, 65, 500, 999, 1000]) assert.equal(c.at(pos), hashForward(seed, tag, pos));
});

test("seller verifies sequential and batched advances", () => {
  const c = new HashChain(seed, tag, 100);
  let lastIndex = 0;
  let lastValue = c.anchor;
  for (const index of [1, 2, 5, 40, 100]) {
    const preimage = c.payment(index);
    assert.ok(verifyAdvance({ tag, lastIndex, lastValue, index, preimage, maxUnits: 100 }));
    lastIndex = index;
    lastValue = preimage;
  }
});

test("seller rejects replay, wrong index and overspend", () => {
  const c = new HashChain(seed, tag, 100);
  const p5 = c.payment(5);
  assert.ok(!verifyAdvance({ tag, lastIndex: 5, lastValue: p5, index: 5, preimage: p5, maxUnits: 100 }));
  assert.ok(!verifyAdvance({ tag, lastIndex: 0, lastValue: c.anchor, index: 6, preimage: p5, maxUnits: 100 }));
  assert.ok(!verifyAdvance({ tag, lastIndex: 0, lastValue: c.anchor, index: 101, preimage: c.at(0), maxUnits: 100 }));
});

test("slice holder pays up to its cap without the seed", () => {
  const c = new HashChain(seed, tag, 500);
  const slice = { channelId: "0x" as const, tag, fromIndex: 10, capIndex: 60, value: c.payment(60) };
  for (const i of [11, 30, 60]) assert.equal(slicePayment(slice as never, i), c.payment(i));
  assert.throws(() => slicePayment(slice as never, 61));
});

test("WOTS sign/recover round trip and tamper detection", () => {
  const keyId = keccak256(toHex("leaf-0"));
  const pk = wotsPublicKey(seed, keyId);
  const msg = keccak256(toHex("grant agent 50 mUSD"));
  const sig = wotsSign(seed, keyId, msg);
  assert.equal(sig.length, 67);
  assert.equal(wotsRecoverPk(msg, sig, keyId), pk);
  assert.notEqual(wotsRecoverPk(keccak256(toHex("grant agent 900 mUSD")), sig, keyId), pk);
});

test("WOTS checksum digits match the Solidity vector", () => {
  const d = digits(("0x" + "00".repeat(32)) as `0x${string}`);
  assert.deepEqual(d.slice(64), [3, 12, 0]);
});
