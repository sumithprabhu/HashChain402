/**
 * End-to-end on a local anvil chain: TypeScript signs and pays, the real contracts verify.
 *   anvil &  then  npx tsx test/e2e-local.ts
 * Flow: owner (hash-based key) grants an agent a budget → agent opens a channel via the vault
 * → 300 paid calls verified off-chain → a 50-unit slice is spent by a sub-agent
 * → seller claims on-chain → rejected actions are shown.
 */
import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, http, keccak256, toHex, getContractAddress, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { HashChain, OwnerKeyTree, channelIdOf, channelTag, sellerTree, slicePayment, verifyAdvance } from "../src/index.ts";

const OUT = path.resolve(import.meta.dirname, "../../../contracts/out");
const art = (f: string, n: string) => JSON.parse(fs.readFileSync(`${OUT}/${f}/${n}.json`, "utf8")) as { abi: Abi; bytecode: { object: Hex } };

// anvil default keys
const K = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
] as const;
const deployer = privateKeyToAccount(K[0]);
const agent = privateKeyToAccount(K[1]);
const seller = privateKeyToAccount(K[2]);

const pub = createPublicClient({ chain: foundry, transport: http() });
const wallet = (a: typeof deployer) => createWalletClient({ account: a, chain: foundry, transport: http() });

async function deploy(f: string, n: string, args: unknown[] = []): Promise<Address> {
  const a = art(f, n);
  const hash = await wallet(deployer).deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
  const r = await pub.waitForTransactionReceipt({ hash });
  return r.contractAddress!;
}

async function send(acct: typeof deployer, address: Address, abi: Abi, functionName: string, args: unknown[]) {
  const { request } = await pub.simulateContract({ account: acct, address, abi, functionName, args });
  const hash = await wallet(acct).writeContract(request);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${functionName} reverted`);
  return r;
}

async function expectRevert(label: string, p: Promise<unknown>) {
  try {
    await p;
    throw new Error(`EXPECTED REVERT but succeeded: ${label}`);
  } catch (e) {
    const msg = (e as Error).message;
    if (msg.startsWith("EXPECTED")) throw e;
    const m = msg.match(/reverted with the following reason:\s*\n?\s*(.+)|Error: (\w+)\(/);
    console.log(`  rejected  ${label}  →  ${m?.[1] ?? m?.[2] ?? "revert"}`);
  }
}

const hubA = art("ChannelHub.sol", "ChannelHub");
const usdA = art("MockUSD.sol", "MockUSD");
const vaultA = art("PQVault.sol", "PQVault");

console.log("deploy");
const hub = await deploy("ChannelHub.sol", "ChannelHub");
const usd = await deploy("MockUSD.sol", "MockUSD");

// The owner's one-time keys are bound to the vault address, so predict it first.
const nonce = await pub.getTransactionCount({ address: deployer.address });
const vaultAddr = getContractAddress({ from: deployer.address, nonce: BigInt(nonce) });
const ownerSeed = keccak256(toHex("owner seed — keep offline"));
const HEIGHT = 4;
const tree = new OwnerKeyTree(ownerSeed, vaultAddr, HEIGHT);
const vault = await deploy("PQVault.sol", "PQVault", [tree.root, HEIGHT, hub, usd]);
if (vault.toLowerCase() !== vaultAddr.toLowerCase()) throw new Error("vault address prediction failed");
await send(deployer, usd, usdA.abi, "mint", [vault, 1_000_000n]);
console.log(`  hub ${hub}\n  vault ${vault} (owner root ${tree.root.slice(0, 18)}…, ${1 << HEIGHT} one-time keys)`);

// ---- 1. owner grants the agent a budget with a hash-based signature
const sellers = sellerTree([seller.address, "0x000000000000000000000000000000000000dEaD"]);
const block = await pub.getBlock();
const slip = { kind: 0, agent: agent.address, amount: 50_000n, expiry: Number(block.timestamp) + 86_400, sellerRoot: sellers.root, leafIndex: 0 };
const digest = (await pub.readContract({ address: vault, abi: vaultA.abi, functionName: "slipDigest", args: [slip] })) as Hex;
const { sig, proof } = tree.sign(0, digest);
const rGrant = await send(deployer, vault, vaultA.abi, "execute", [slip, sig, proof]); // relayed by anyone
console.log(`1. grant signed with WOTS leaf 0 → executed, gas ${rGrant.gasUsed}`);

const tampered = { ...slip, amount: 900_000n, leafIndex: 1 };
await expectRevert("slip with budget raised after signing", send(deployer, vault, vaultA.abi, "execute", [tampered, sig, tree.proof(1)]));
await expectRevert("reusing one-time leaf 0", send(deployer, vault, vaultA.abi, "execute", [slip, sig, proof]));

// ---- 2. agent opens a hash-chain channel through the vault
const UNITS = 400;
const PRICE = 100n;
const salt = keccak256(toHex("session-1"));
const tag = channelTag({ chainId: BigInt(foundry.id), hub, buyer: vault, seller: seller.address, token: usd, salt });
const chain = new HashChain(keccak256(toHex("agent secret seed")), tag, UNITS);
const expiry = Number(block.timestamp) + 3600;
const rOpen = await send(agent, vault, vaultA.abi, "openChannel", [seller.address, PRICE, BigInt(UNITS), chain.anchor, expiry, salt, sellers.proof(seller.address)]);
const channelId = channelIdOf(tag, chain.anchor);
console.log(`2. channel opened ${channelId.slice(0, 18)}…, deposit ${PRICE * BigInt(UNITS)}, gas ${rOpen.gasUsed}`);

await expectRevert("agent opens channel to non-allow-listed seller", send(agent, vault, vaultA.abi, "openChannel", ["0x000000000000000000000000000000000000bEEF", PRICE, 1n, chain.anchor, expiry, salt, []]));
await expectRevert("agent exceeds granted budget", send(agent, vault, vaultA.abi, "openChannel", [seller.address, PRICE, 10_000n, keccak256("0x01"), expiry, salt, sellers.proof(seller.address)]));

// ---- 3. 300 paid calls, each verified by the seller with one hash, no transactions
let last = { index: 0, value: chain.anchor };
const t0 = performance.now();
for (let i = 1; i <= 300; i++) {
  const preimage = chain.payment(i);
  if (!verifyAdvance({ tag, lastIndex: last.index, lastValue: last.value, index: i, preimage, maxUnits: UNITS })) throw new Error(`call ${i} rejected`);
  last = { index: i, value: preimage };
}
console.log(`3. 300 paid calls verified off-chain in ${(performance.now() - t0).toFixed(0)} ms, 0 transactions, 0 signatures`);

// ---- 4. delegate 50 units to a sub-agent by handing over one hash
const slice = { channelId, tag, fromIndex: 300, capIndex: 350, value: chain.payment(350) };
for (let i = 301; i <= 350; i++) {
  const preimage = slicePayment(slice, i);
  if (!verifyAdvance({ tag, lastIndex: last.index, lastValue: last.value, index: i, preimage, maxUnits: UNITS })) throw new Error(`slice call ${i} rejected`);
  last = { index: i, value: preimage };
}
let overspend = "blocked";
try { slicePayment(slice, 351); overspend = "ALLOWED"; } catch { /* cannot compute */ }
console.log(`4. sub-agent spent its 50-unit slice; unit 351 ${overspend} (needs a preimage it does not have)`);

// ---- 5. seller claims everything in one transaction
const before = (await pub.readContract({ address: usd, abi: usdA.abi, functionName: "balanceOf", args: [seller.address] })) as bigint;
const rClaim = await send(seller, hub, hubA.abi, "claim", [channelId, last.value, BigInt(last.index)]);
const after = (await pub.readContract({ address: usd, abi: usdA.abi, functionName: "balanceOf", args: [seller.address] })) as bigint;
console.log(`5. seller claimed ${last.index} units in one tx → +${after - before} mUSD, gas ${rClaim.gasUsed}`);

await expectRevert("seller forges a claim for one more unit", send(seller, hub, hubA.abi, "claim", [channelId, keccak256("0xbad0"), 1n]));

const rem = await pub.readContract({ address: hub, abi: hubA.abi, functionName: "remainingUnits", args: [channelId] });
console.log(`   remaining ${rem} units refundable to the vault at close/expiry`);
console.log("\nE2E OK: 350 paid calls, 3 transactions (grant, open, claim), every authority check hash-based.");
