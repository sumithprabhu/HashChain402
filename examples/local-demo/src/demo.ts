/**
 * Local end-to-end demo of x402 scheme `hashchain` against anvil.
 *
 *   npm run demo                      # spawns its own anvil on a free port, needs `anvil` on PATH
 *   RPC_URL=http://127.0.0.1:8545 npm run demo   # or use an anvil you started yourself
 *
 * 1. Deploy ChannelHub, MockUSD, PQVault (owner key = Merkle tree of WOTS one-time keys).
 * 2. Owner grants the buyer agent a budget with a hash-based signature (PQVault.execute).
 * 3. Seller serves a toy "BTC risk signal" over HTTP at 1 unit per call (hashchain402 middleware).
 * 4. Buyer agent makes 200 paid calls; its SDK opens one channel through the vault on the first 402.
 * 5. Buyer delegates a 30-unit slice to a sub-agent with no wallet; call 31 is refused with a 402.
 * 6. Seller's scheduler claims on-chain; the buyer reclaims the unspent rest after expiry.
 */
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { createPublicClient, createTestClient, createWalletClient, getContractAddress, http, keccak256, toHex, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { OwnerKeyTree, sellerTree } from "@hashchain402/core";
import { HEADER_PAYMENT, HEADER_REQUIRED, caip2, channelHubAbi, decodeHeader, encodeHeader, mockUsdAbi, pqVaultAbi, type PaymentRequired } from "@hashchain402/protocol";
import { ChannelStore, ClaimScheduler, ViemChainAdapter, hashchain402, serve, type ClaimEvent } from "@hashchain402/seller";
import { HashchainBuyer, SliceClient, VaultBuyerChain, encodeSliceToken } from "@hashchain402/buyer";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const OUT = path.join(ROOT, "contracts/out");

// anvil's well-known dev keys (public, local chain only)
const DEV_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
] as const;

const UNIT_PRICE = 100n; // mUSD atomic units (6 decimals) per call → 0.0001 mUSD
const PARENT_CALLS = 200;
const SLICE_UNITS = 30;
const fmt = (x: bigint) => `${(Number(x) / 1e6).toFixed(4)} mUSD`;

// ------------------------------------------------------------------ anvil

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

let anvil: ChildProcess | undefined;
async function startChain(): Promise<string> {
  if (process.env.RPC_URL) return process.env.RPC_URL;
  const port = await freePort();
  anvil = spawn("anvil", ["--port", String(port), "--silent"], { stdio: "ignore" });
  anvil.on("error", (e) => {
    console.error(`could not start anvil (${e.message}); install Foundry or set RPC_URL`);
    process.exit(1);
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
      if (r.ok) return url;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("anvil did not start");
}
const stopChain = () => anvil?.kill();
process.on("exit", stopChain);

function artifact(file: string, name: string) {
  const p = path.join(OUT, file, `${name}.json`);
  if (!fs.existsSync(p)) execFileSync("forge", ["build"], { cwd: path.join(ROOT, "contracts"), stdio: "inherit" });
  return JSON.parse(fs.readFileSync(p, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
}

// ------------------------------------------------------------------ main

const rpc = await startChain();
const transport = http(rpc);
const pub = createPublicClient({ chain: foundry, transport, pollingInterval: 50 });
const testClient = createTestClient({ chain: foundry, mode: "anvil", transport });
const [deployer, agent, sellerAcct] = DEV_KEYS.map((k) => privateKeyToAccount(k)) as [ReturnType<typeof privateKeyToAccount>, ReturnType<typeof privateKeyToAccount>, ReturnType<typeof privateKeyToAccount>];
const walletOf = (account: typeof deployer) => createWalletClient({ account, chain: foundry, transport, pollingInterval: 50 });

const paymentTxs: { what: string; hash: string }[] = [];

async function deploy(file: string, name: string, args: unknown[] = []): Promise<Address> {
  const a = artifact(file, name);
  const hash = await walletOf(deployer).deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
  return (await pub.waitForTransactionReceipt({ hash })).contractAddress!;
}

console.log(`chain        ${rpc} (anvil, chain id ${foundry.id})`);
const hub = await deploy("ChannelHub.sol", "ChannelHub");
const usd = await deploy("MockUSD.sol", "MockUSD");
const vaultPredicted = getContractAddress({ from: deployer.address, nonce: BigInt(await pub.getTransactionCount({ address: deployer.address })) });
const HEIGHT = 4;
const ownerTree = new OwnerKeyTree(keccak256(toHex(`demo owner seed ${Date.now()}`)), vaultPredicted, HEIGHT);
const vault = await deploy("PQVault.sol", "PQVault", [ownerTree.root, HEIGHT, hub, usd]);
if (vault.toLowerCase() !== vaultPredicted.toLowerCase()) throw new Error("vault address prediction failed");
await pub.waitForTransactionReceipt({ hash: await walletOf(deployer).writeContract({ address: usd, abi: mockUsdAbi, functionName: "mint", args: [vault, 1_000_000n] }) });
console.log(`contracts    hub ${hub}  mUSD ${usd}  vault ${vault}`);
console.log(`             vault funded with ${fmt(1_000_000n)}; owner key = ${1 << HEIGHT} WOTS one-time keys under root ${ownerTree.root.slice(0, 14)}…`);

// ---- owner grant, signed with a hash-based one-time key, relayed by anyone
const allowed = sellerTree([sellerAcct.address, "0x000000000000000000000000000000000000dEaD"]);
const now0 = Number((await pub.getBlock()).timestamp);
const slip = { kind: 0, agent: agent.address, amount: 50_000n, expiry: now0 + 86_400, sellerRoot: allowed.root, leafIndex: 0 };
const digest = (await pub.readContract({ address: vault, abi: pqVaultAbi, functionName: "slipDigest", args: [slip] })) as Hex;
const { sig, proof } = ownerTree.sign(0, digest);
const grantHash = await walletOf(deployer).writeContract({ address: vault, abi: pqVaultAbi, functionName: "execute", args: [slip, sig as never, proof] });
if ((await pub.waitForTransactionReceipt({ hash: grantHash })).status !== "success") throw new Error("grant failed");
paymentTxs.push({ what: "owner grant (PQVault.execute, WOTS-signed)", hash: grantHash });
console.log(`grant        owner → agent ${agent.address.slice(0, 10)}…: budget ${fmt(slip.amount)}, 1 allow-listed seller, signed with WOTS leaf 0`);

// ---- seller
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "hashchain402-demo-"));
const store = new ChannelStore(path.join(dbDir, "seller.db"));
const adapter = new ViemChainAdapter({ publicClient: pub, walletClient: walletOf(sellerAcct), hub });
const claims: ClaimEvent[] = [];
const scheduler = new ClaimScheduler({
  store,
  adapter,
  policy: { thresholdUnits: 100 },
  onClaim: (e) => {
    claims.push(e);
    paymentTxs.push({ what: `seller claim of ${e.steps} units (${e.reason})`, hash: e.txHash });
    console.log(`  [seller]   claimed ${e.steps} units → index ${e.toIndex} (${e.reason}) tx ${e.txHash.slice(0, 12)}…`);
  },
  onError: (id, err) => console.error(`  [seller]   claim failed on ${id.slice(0, 10)}…: ${(err as Error).message.split("\n")[0]}`),
});
scheduler.start(2_000);

const app = new Hono();
let tick = 0;
app.get(
  "/v1/btc-risk",
  hashchain402({ adapter, store, scheduler, network: caip2(foundry.id), hub, asset: usd, payTo: sellerAcct.address, unitPrice: UNIT_PRICE, units: 1, minUnits: 100, description: "BTC risk signal", mimeType: "application/json" }),
  (c) => {
    // toy signal: deterministic pseudo-random walk
    tick++;
    const score = Math.round(50 + 35 * Math.sin(tick / 17) + 10 * Math.sin(tick / 3));
    return c.json({ asset: "BTC", riskScore: score, regime: score > 70 ? "risk-off" : score < 30 ? "risk-on" : "neutral", seq: tick });
  },
);
const server = await serve(app.fetch);
const endpoint = `${server.url}/v1/btc-risk`;
console.log(`seller       ${endpoint}  price 1 unit = ${fmt(UNIT_PRICE)} per call, scheme hashchain`);

// ---- buyer agent: 200 paid calls through one channel opened via the vault
const buyer = new HashchainBuyer({
  chain: new VaultBuyerChain({ publicClient: pub, walletClient: walletOf(agent), hub, vault, token: usd, sellerProof: (s) => allowed.proof(s) }),
  unitsPerChannel: 300,
  channelTtlSeconds: 3600,
  budget: { maxDepositPerSeller: 40_000n },
  onEvent: (e) => {
    if (e.type === "open") {
      paymentTxs.push({ what: `channel open via PQVault.openChannel (${e.units} units)`, hash: e.txHash });
      console.log(`  [buyer]    402 → opened channel ${e.channelId.slice(0, 12)}… for ${e.units} units (deposit ${fmt(e.deposit)}) via vault`);
    }
    if (e.type === "reclaim") paymentTxs.push({ what: `buyer reclaim after expiry (+${fmt(e.refunded)} to vault)`, hash: e.txHash });
  },
});

console.log(`\nbuyer agent  making ${PARENT_CALLS} paid calls…`);
const t0 = performance.now();
const regimes: Record<string, number> = {};
let parentPaid = 0;
for (let i = 0; i < PARENT_CALLS; i++) {
  const r = await buyer.paidFetch(endpoint);
  if (r.status !== 200) throw new Error(`call ${i + 1} failed: ${r.status} ${await r.text()}`);
  const sig = (await r.json()) as { regime: string };
  regimes[sig.regime] = (regimes[sig.regime] ?? 0) + 1;
  parentPaid++;
}
const ms = performance.now() - t0;
const channel = [...buyer.channels.values()][0]!;
console.log(`  [buyer]    ${parentPaid} calls paid in ${ms.toFixed(0)} ms (${(ms / parentPaid).toFixed(1)} ms/call incl. 402 probe); regimes seen ${JSON.stringify(regimes)}`);

// ---- delegation: one hash = a 30-unit budget for a sub-agent with no wallet
const token = buyer.delegate(channel.channelId, SLICE_UNITS);
const wire = encodeSliceToken(token);
console.log(`\ndelegate     slice of ${SLICE_UNITS} units (indexes ${token.fromIndex + 1}..${token.capIndex}) → token ${wire.length} chars, no keys inside`);
const sub = new SliceClient(wire);
let subPaid = 0;
let refusal: { call: number; status: number; error?: string } | undefined;
for (let call = 1; call <= SLICE_UNITS + 1; call++) {
  const r = await sub.paidFetch(endpoint);
  if (r.status === 200) {
    subPaid++;
    await r.body?.cancel();
    continue;
  }
  const pr = decodeHeader<PaymentRequired>(r.headers.get(HEADER_REQUIRED)!);
  refusal = { call, status: r.status, error: pr.error };
  break;
}
console.log(`  [sub]      ${subPaid} calls paid; call ${refusal?.call} → HTTP ${refusal?.status} (slice exhausted: it cannot compute the preimage for index ${token.capIndex + 1})`);
// and guessing does not help: the seller rejects a made-up preimage
const accepted = decodeHeader<PaymentRequired>((await fetch(endpoint)).headers.get(HEADER_REQUIRED)!).accepts[0]!;
const forged = await fetch(endpoint, {
  headers: { [HEADER_PAYMENT]: encodeHeader({ x402Version: 2, accepted, payload: { channelId: token.channelId, index: token.capIndex + 1, preimage: keccak256(token.value) } }) },
});
console.log(`  [sub]      forged payment for index ${token.capIndex + 1} → HTTP ${forged.status} ${decodeHeader<PaymentRequired>(forged.headers.get(HEADER_REQUIRED)!).error}`);

// ---- settlement
await scheduler.idle();
await scheduler.flush();
scheduler.stop();
const onchain = await pub.readContract({ address: hub, abi: channelHubAbi, functionName: "channels", args: [channel.channelId] });
const unitsClaimed = Number(onchain[5]);
const sellerBal = await pub.readContract({ address: usd, abi: mockUsdAbi, functionName: "balanceOf", args: [sellerAcct.address] });

// ---- buyer reclaims the unspent deposit after expiry (time travel on anvil)
await testClient.increaseTime({ seconds: 3601 });
await testClient.mine({ blocks: 1 });
const reclaimed = await buyer.reclaimExpired();
const vaultBal = await pub.readContract({ address: usd, abi: mockUsdAbi, functionName: "balanceOf", args: [vault] });
const grant = await pub.readContract({ address: vault, abi: pqVaultAbi, functionName: "grants", args: [agent.address] });

await server.close();
store.close();
fs.rmSync(dbDir, { recursive: true, force: true });

const paidCalls = parentPaid + subPaid;
console.log(`\n================ summary ================`);
console.log(`paid calls               ${paidCalls}  (buyer agent ${parentPaid}, sub-agent ${subPaid}); refused: sub-agent call ${refusal?.call} with HTTP ${refusal?.status}`);
console.log(`on-chain transactions    ${paymentTxs.length}  (vs ${paidCalls} for per-call x402 "exact")`);
for (const t of paymentTxs) console.log(`  - ${t.what}  ${t.hash.slice(0, 18)}…`);
console.log(`units claimed            ${unitsClaimed} of ${channel.maxUnits} (in ${claims.length} claim tx)`);
console.log(`seller balance           ${fmt(sellerBal)}  (= ${unitsClaimed} × ${fmt(UNIT_PRICE)})`);
console.log(`refund to vault          ${fmt(reclaimed.reduce((a, r) => a + r.refunded, 0n))}; vault balance ${fmt(vaultBal)}; agent grant left ${fmt(grant[0])}`);
console.log(`signatures per payment   0 (each payment is one keccak256 preimage)`);
if (paidCalls !== PARENT_CALLS + SLICE_UNITS || unitsClaimed !== paidCalls || sellerBal !== BigInt(paidCalls) * UNIT_PRICE || refusal?.call !== SLICE_UNITS + 1) {
  console.error("DEMO CHECK FAILED");
  process.exit(1);
}
console.log("DEMO OK");
stopChain();
process.exit(0);
