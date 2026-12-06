/**
 * hashchain402 quickstart: one seller, one buyer, a direct channel, five paid calls, one claim.
 * Uses only the published package entry points (hashchain402, hashchain402/seller, hashchain402/buyer).
 *
 *   npm run quickstart                                   # in this repo (spawns anvil, needs Foundry)
 *   RPC_URL=http://127.0.0.1:8545 npm run quickstart     # or against an anvil you started
 *   CONTRACTS_OUT=/path/to/contracts/out node quickstart.ts   # outside the repo (forge build output)
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { Hono } from "hono";
import { createPublicClient, createWalletClient, http, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { caip2, channelHubAbi, mockUsdAbi } from "hashchain402";
import { ChannelStore, ClaimScheduler, ViemChainAdapter, hashchain402, serve } from "hashchain402/seller";
import { DirectBuyerChain, HashchainBuyer } from "hashchain402/buyer";

const OUT = process.env.CONTRACTS_OUT ?? path.resolve(import.meta.dirname, "../../../contracts/out");
const CALLS = 5;
const UNIT_PRICE = 1_000n; // token atomic units per call

// anvil's public dev keys (local chain only): deployer, buyer, seller
const deployer = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const buyerAcct = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const sellerAcct = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");

// ---------------------------------------------------------------- local chain
let anvil: ChildProcess | undefined;
async function startChain(): Promise<string> {
  if (process.env.RPC_URL) return process.env.RPC_URL;
  const port = await new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
  anvil = spawn("anvil", ["--port", String(port), "--silent"], { stdio: "ignore" });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' });
      if (r.ok) return url;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("anvil did not start (install Foundry or set RPC_URL)");
}
process.on("exit", () => anvil?.kill());

const rpc = await startChain();
const transport = http(rpc);
const publicClient = createPublicClient({ chain: foundry, transport, pollingInterval: 50 });
const walletOf = (account: typeof deployer) => createWalletClient({ account, chain: foundry, transport, pollingInterval: 50 });

async function deploy(name: string): Promise<Address> {
  const file = path.join(OUT, `${name}.sol`, `${name}.json`);
  // Fresh clone: build the contracts once (needs Foundry), as `npm run demo` does.
  if (!fs.existsSync(file) && !process.env.CONTRACTS_OUT) execFileSync("forge", ["build"], { cwd: path.resolve(OUT, ".."), stdio: "inherit" });
  const a = JSON.parse(fs.readFileSync(file, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
  const hash = await walletOf(deployer).deployContract({ abi: a.abi, bytecode: a.bytecode.object });
  return (await publicClient.waitForTransactionReceipt({ hash })).contractAddress!;
}
const hub = await deploy("ChannelHub");
const usd = await deploy("MockUSD");
await publicClient.waitForTransactionReceipt({
  hash: await walletOf(deployer).writeContract({ address: usd, abi: mockUsdAbi, functionName: "mint", args: [buyerAcct.address, 1_000_000_000n] }),
});
console.log(`chain    ${rpc}  hub ${hub}  token ${usd}`);

// ---------------------------------------------------------------- seller
const store = new ChannelStore(":memory:"); // use a file path in production
const adapter = new ViemChainAdapter({ publicClient, walletClient: walletOf(sellerAcct), hub });
const scheduler = new ClaimScheduler({ store, adapter });
const app = new Hono();
app.get(
  "/quote",
  hashchain402({ adapter, store, scheduler, network: caip2(foundry.id), hub, asset: usd, payTo: sellerAcct.address, unitPrice: UNIT_PRICE }),
  (c) => c.json({ quote: Math.round(Math.random() * 1e6) / 100 }),
);
const server = await serve(app.fetch);
console.log(`seller   ${server.url}/quote  (${UNIT_PRICE} units of token per call)`);

// ---------------------------------------------------------------- buyer
const buyer = new HashchainBuyer({
  chain: new DirectBuyerChain({ publicClient, walletClient: walletOf(buyerAcct), hub }),
  unitsPerChannel: 100,
  onEvent: (e) => {
    if (e.type === "open") console.log(`buyer    402 → opened channel ${e.channelId.slice(0, 12)}… for ${e.units} units (deposit ${e.deposit})`);
  },
});
for (let i = 1; i <= CALLS; i++) {
  const res = await buyer.paidFetch(`${server.url}/quote`);
  if (res.status !== 200) throw new Error(`call ${i}: HTTP ${res.status} ${await res.text()}`);
  const receipt = buyer.receipts.at(-1)!;
  console.log(`call ${i}   ${res.status} ${JSON.stringify(await res.json())}  paid index ${receipt.index}, ${receipt.remainingUnits} units left`);
}

// ---------------------------------------------------------------- settle
const claims = await scheduler.flush();
for (const c of claims) console.log(`claim    ${c.steps} units → index ${c.toIndex}  tx ${c.txHash}`);
const channelId = [...buyer.channels.keys()][0] as Hex;
const onchain = await publicClient.readContract({ address: hub, abi: channelHubAbi, functionName: "channels", args: [channelId] });
const sellerBalance = await publicClient.readContract({ address: usd, abi: mockUsdAbi, functionName: "balanceOf", args: [sellerAcct.address] });
console.log(`settled  claimedUnits ${onchain[5]}, seller balance ${sellerBalance}`);

await server.close();
store.close();
if (onchain[5] !== BigInt(CALLS) || sellerBalance !== BigInt(CALLS) * UNIT_PRICE) {
  console.error("QUICKSTART FAILED");
  process.exit(1);
}
console.log("QUICKSTART OK");
process.exit(0);
