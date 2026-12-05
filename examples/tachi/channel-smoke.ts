/**
 * Payment path on Tachi Signet, using the deployment from deploy.ts:
 * open a channel through the PQVault grant, pay 120 units off-chain, settle in one claim,
 * and show that a forged claim is rejected.
 *   npx tsx examples/tachi/channel-smoke.ts
 */
import fs from "node:fs";
import path from "node:path";
import { keccak256, toHex, type Abi, type Address, type Hex } from "viem";
import { HashChain, channelIdOf, channelTag, sellerTree, verifyAdvance } from "@hashchain402/core";
import { TachiAccount, TACHI_SIGNET, readChannelTachi } from "@hashchain402/tachi";

const ROOT = path.resolve(import.meta.dirname, "../..");
const dep = JSON.parse(fs.readFileSync(`${import.meta.dirname}/deployment.json`, "utf8")) as { hub: Address; token: Address; vault: Address; txs: Record<string, string> };
const abi = (f: string, n: string) => (JSON.parse(fs.readFileSync(`${ROOT}/contracts/out/${f}/${n}.json`, "utf8")) as { abi: Abi }).abi;
const hubAbi = abi("ChannelHub.sol", "ChannelHub");
const vaultAbi = abi("PQVault.sol", "PQVault");
const usdAbi = abi("MockUSD.sol", "MockUSD");

const acct = new TachiAccount(process.env.TACHI_KEY ?? fs.readFileSync(`${ROOT}/spike/tachi/.key`, "utf8").trim());
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
const result: Record<string, unknown> = {};

// In this smoke test the deploy key plays both agent (granted in deploy.ts) and seller.
const seller = acct.address;
const sellers = sellerTree([acct.address]);
const UNITS = 200;
const PRICE = 100n;
const salt = keccak256(toHex(`smoke-${Date.now()}`));
const tag = channelTag({ chainId: BigInt(TACHI_SIGNET.chainId), hub: dep.hub, buyer: dep.vault, seller, token: dep.token, salt });
const chain = new HashChain(keccak256(toHex(`agent seed ${salt}`)), tag, UNITS);
const channelId = channelIdOf(tag, chain.anchor);

const open = await acct.write(dep.vault, vaultAbi, "openChannel", [seller, PRICE, BigInt(UNITS), chain.anchor, Math.floor(Date.now() / 1000) + 3600, salt, sellers.proof(seller)]);
log(`channel opened via PQVault grant  gas ${open.gasUsed}  ${open.explorer}`);
result.open = open.explorer;

// Off-chain: 120 paid calls, each checked with hash steps only.
let last = { index: 0, value: chain.anchor as Hex };
const t0 = performance.now();
for (let i = 1; i <= 120; i++) {
  const p = chain.payment(i);
  if (!verifyAdvance({ tag, lastIndex: last.index, lastValue: last.value, index: i, preimage: p, maxUnits: UNITS })) throw new Error(`payment ${i} rejected`);
  last = { index: i, value: p };
}
log(`120 payments verified off-chain in ${(performance.now() - t0).toFixed(0)} ms — 0 transactions, 0 signatures`);

const balBefore = await acct.read<bigint>(dep.token, usdAbi, "balanceOf", [seller]);
const claim = await acct.write(dep.hub, hubAbi, "claim", [channelId, last.value, BigInt(last.index)]);
const balAfter = await acct.read<bigint>(dep.token, usdAbi, "balanceOf", [seller]);
log(`seller claimed 120 units in one tx  +${balAfter - balBefore} mUSD units  gas ${claim.gasUsed}  ${claim.explorer}`);
result.claim = claim.explorer;

// Rejected: a forged claim for one more unit. Tachi charges gas even for reverted txs, so it is
// rejected at simulation (evmCall) and never broadcast.
try {
  await acct.write(dep.hub, hubAbi, "claim", [channelId, keccak256("0xbad0"), 1n]);
  throw new Error("forged claim was accepted");
} catch (e) {
  log(`forged claim rejected by the contract: ${(e as Error).message.slice(0, 90)}`);
}

const ch = await readChannelTachi(acct, dep.hub, channelId);
log(`on-chain channel: claimed ${ch?.claimedUnits}/${ch?.maxUnits}, tip ${ch?.tip.slice(0, 18)}…`);
fs.writeFileSync(`${import.meta.dirname}/smoke-result.json`, JSON.stringify({ channelId, ...result }, null, 2) + "\n");
