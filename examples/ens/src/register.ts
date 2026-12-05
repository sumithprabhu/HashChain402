/**
 * Register the demo's ENS names on Sepolia (ENSv2) and publish the seller's payment records.
 *
 *   npm run ens:register                     # hashchain402.eth + riskdesk.hashchain402.eth
 *   npm run ens:register -- --parent foo --seller riskdesk --endpoint http://127.0.0.1:4020/signal/btc-risk
 *
 * Idempotent: every step checks chain state first, so re-running only fixes what differs.
 * Steps (all from the key in examples/ens/.key, which is never printed):
 *  1. deploy an owned PermissionedResolver (VerifiableFactory proxy, ens-cli's salt)
 *  2. register <parent>.eth through the ENSv2 ETHRegistrar: commit, wait 60 s, register,
 *     paying the registrar's test token (MockUSDC on Sepolia, open mint; ETH is not accepted)
 *  3. give <parent>.eth a UserRegistry subregistry and register <seller>.<parent>.eth in it
 *  4. write the records (packages/ens/src/records.ts) in one resolver multicall
 * The seller's payTo is the address of the seller key in examples/tachi-live/.keys.json; hub and
 * token come from examples/tachi/deployment.json. Writes examples/ens/ens.json.
 */
import fs from "node:fs";
import path from "node:path";
import {
  concat,
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  getContractAddress,
  http,
  keccak256,
  toHex,
  zeroAddress,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { labelhash, normalize, packetToBytes } from "viem/ens";
import { TACHI_SIGNET } from "@hashchain402/tachi";
import { EnsKeys, encodeSellerRecords, viemEnsReader } from "@hashchain402/ens";
import {
  ALL_ROLES,
  ENS_APP,
  ENS_JSON,
  EXPLORER,
  OWNER_ROLES,
  ROOT,
  RPC,
  Status,
  V2,
  erc20Abi,
  factoryAbi,
  ownedResolverSalt,
  readEnsDeployment,
  registrarAbi,
  registryAbi,
  resolverAbi,
  userRegistrySalt,
  type EnsDeployment,
} from "./sepolia.ts";

const argv = process.argv.slice(2);
const arg = (n: string, d: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1]! : d;
};
const parentLabel = normalize(arg("parent", process.env.ENS_PARENT ?? "hashchain402"));
const sellerLabel = normalize(arg("seller", "riskdesk"));
const endpoint = arg("endpoint", "http://127.0.0.1:4020/signal/btc-risk");
const DURATION = 365n * 86_400n;
const parentName = `${parentLabel}.eth`;
const sellerName = `${sellerLabel}.${parentName}`;

const keyFile = path.join(ROOT, "examples/ens/.key");
const raw = fs.readFileSync(keyFile, "utf8").trim();
const account = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as Hex);
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
const owner = account.address;

const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "examples/tachi/deployment.json"), "utf8")) as { hub: Address; token: Address };
const keys = JSON.parse(fs.readFileSync(path.join(ROOT, "examples/tachi-live/.keys.json"), "utf8")) as { seller: string };
const payTo = privateKeyToAccount((keys.seller.startsWith("0x") ? keys.seller : `0x${keys.seller}`) as Hex).address;

const prev = readEnsDeployment();
const txs: { step: string; tx: string }[] = prev?.parent === parentName ? [...prev.txs] : [];
const log = (s: string) => console.log(s);

async function send(step: string, to: Address, data: Hex): Promise<Hash> {
  const hash = await wallet.sendTransaction({ to, data });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${step} reverted: ${EXPLORER}/tx/${hash}`);
  txs.push({ step, tx: `${EXPLORER}/tx/${hash}` });
  log(`  ✓ ${step}  gas ${r.gasUsed}  ${EXPLORER}/tx/${hash}`);
  return hash;
}

/** Address of a VerifiableFactory proxy deployed by `owner` with `salt` (ens-cli's formula). */
async function proxyAddress(salt: bigint): Promise<Address> {
  const logic = await pub.readContract({ address: V2.verifiableFactory, abi: factoryAbi, functionName: "proxyLogic" });
  const outer = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [owner, salt]));
  const bytecode = concat(["0x3d604d80600a3d3981f3363d3d373d3d3d363d73", logic, "0x5af43d82803e903d91602b57fd5bf3", outer]);
  return getContractAddress({ bytecode, from: V2.verifiableFactory, opcode: "CREATE2", salt: outer });
}

async function deployProxy(step: string, impl: Address, salt: bigint, init: Hex): Promise<Address> {
  const addr = await proxyAddress(salt);
  const code = await pub.getCode({ address: addr });
  if (code && code !== "0x") {
    log(`  = ${step}: already at ${addr}`);
    return addr;
  }
  await send(step, V2.verifiableFactory, encodeFunctionData({ abi: factoryAbi, functionName: "deployProxy", args: [impl, salt, init] }));
  return addr;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const bal = await pub.getBalance({ address: owner });
  log(`owner ${owner} (${Number(bal) / 1e18} Sepolia ETH); ${parentName} + ${sellerName}`);
  log(`seller payTo ${payTo} on ${TACHI_SIGNET.caip2}; hub ${dep.hub}; asset ${dep.token}; endpoint ${endpoint}`);

  // 1. resolver
  const resolver = await deployProxy(
    "deploy PermissionedResolver (owned)",
    V2.permissionedResolverImpl,
    ownedResolverSalt(owner),
    encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: owner, roleBitmap: ALL_ROLES }], []] }),
  );

  // 2. parent name
  const labelId = BigInt(labelhash(parentLabel));
  let state = await pub.readContract({ address: V2.ethRegistry, abi: registryAbi, functionName: "getState", args: [labelId] });
  if (state.status === Status.REGISTERED) {
    if (getAddress(state.latestOwner) !== owner) throw new Error(`${parentName} is registered to ${state.latestOwner}, not ${owner}`);
    log(`  = ${parentName} already registered to owner, expires ${new Date(Number(state.expiry) * 1000).toISOString()}`);
  } else {
    if (!(await pub.readContract({ address: V2.ethRegistrar, abi: registrarAbi, functionName: "isAvailable", args: [parentLabel] }))) throw new Error(`${parentName} is not available`);
    const [base, premium] = await pub.readContract({ address: V2.ethRegistrar, abi: registrarAbi, functionName: "getRegisterPrice", args: [parentLabel, DURATION, V2.mockUsdc] });
    const price = base + premium;
    log(`  ${parentName} costs ${Number(price) / 1e6} MockUSDC for 1 year`);
    const secret = toHex(crypto.getRandomValues(new Uint8Array(32)));
    const zero32 = `0x${"0".repeat(64)}` as Hex;
    const commitment = await pub.readContract({
      address: V2.ethRegistrar,
      abi: registrarAbi,
      functionName: "makeCommitment",
      args: [parentLabel, owner, secret, zeroAddress, resolver, DURATION, zero32],
    });
    const ch = await send(`commit ${parentName}`, V2.ethRegistrar, encodeFunctionData({ abi: registrarAbi, functionName: "commit", args: [commitment] }));
    const committedAt = (await pub.getBlock({ blockNumber: (await pub.getTransactionReceipt({ hash: ch })).blockNumber })).timestamp;
    if ((await pub.readContract({ address: V2.mockUsdc, abi: erc20Abi, functionName: "balanceOf", args: [owner] })) < price) {
      await send(`mint ${Number(price) / 1e6} MockUSDC (open test-token mint)`, V2.mockUsdc, encodeFunctionData({ abi: erc20Abi, functionName: "mint", args: [owner, price] }));
    }
    if ((await pub.readContract({ address: V2.mockUsdc, abi: erc20Abi, functionName: "allowance", args: [owner, V2.ethRegistrar] })) < price) {
      await send("approve ETHRegistrar for MockUSDC", V2.mockUsdc, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [V2.ethRegistrar, price] }));
    }
    log("  waiting for the 60 s commitment age…");
    while ((await pub.getBlock()).timestamp < committedAt + 65n) await sleep(5000);
    await send(
      `register ${parentName} (1 year, MockUSDC)`,
      V2.ethRegistrar,
      encodeFunctionData({ abi: registrarAbi, functionName: "register", args: [parentLabel, owner, secret, zeroAddress, resolver, DURATION, V2.mockUsdc, zero32] }),
    );
    state = await pub.readContract({ address: V2.ethRegistry, abi: registryAbi, functionName: "getState", args: [labelId] });
  }

  // 3. subregistry + seller subname
  let subregistry = await pub.readContract({ address: V2.ethRegistry, abi: registryAbi, functionName: "getSubregistry", args: [parentLabel] });
  if (subregistry === zeroAddress) {
    subregistry = await deployProxy(
      `deploy UserRegistry for ${parentName}`,
      V2.userRegistryImpl,
      userRegistrySalt(parentName),
      encodeFunctionData({ abi: registryAbi, functionName: "initialize", args: [[{ account: owner, roleBitmap: ALL_ROLES }]] }),
    );
    await send(`set subregistry of ${parentName}`, V2.ethRegistry, encodeFunctionData({ abi: registryAbi, functionName: "setSubregistry", args: [state.tokenId, subregistry] }));
  } else log(`  = ${parentName} subregistry ${subregistry}`);
  const sub = await pub.readContract({ address: subregistry, abi: registryAbi, functionName: "getState", args: [BigInt(labelhash(sellerLabel))] });
  if (sub.status === Status.REGISTERED) log(`  = ${sellerName} already registered`);
  else
    await send(
      `register ${sellerName}`,
      subregistry,
      encodeFunctionData({ abi: registryAbi, functionName: "register", args: [sellerLabel, owner, zeroAddress, resolver, OWNER_ROLES, state.expiry] }),
    );

  // 4. records (only those that differ from what resolves now)
  const reader = viemEnsReader(pub);
  const seller = encodeSellerRecords({
    endpoint,
    context:
      "hashchain402 demo seller: BTC risk signal, paid per call with x402 scheme `hashchain` (hash-chain preimages over a ChannelHub channel on Tachi Signet). " +
      "The endpoint is the loopback address of the machine running `npm run demo:tachi`, which starts this seller there; payTo, hub and token are the live Tachi deployment. " +
      "Buyers refuse any 402 whose payTo, network, hub or asset differ from these records. https://hashchain402.vercel.app",
    terms: { network: TACHI_SIGNET.caip2, payTo, hub: dep.hub, asset: dep.token },
  });
  seller.addresses.push({ coinType: 60n, address: payTo });
  const parent = {
    texts: {
      [EnsKeys.context]: `hashchain402: x402 sellers paid per call with hash-chain preimages. Seller names under ${parentName} publish their endpoint and payment terms (agent-endpoint[x402], x402-schemes, x402-hashchain-hub, ENSIP-31 payment-preference, addr for the settlement chain).`,
      url: "https://hashchain402.vercel.app",
    } as Record<string, string>,
    data: {} as Record<string, Hex>,
    addresses: [{ coinType: 60n, address: owner }],
  };
  const calls: Hex[] = [];
  const changes: string[] = [];
  for (const [name, rec] of [
    [parentName, parent],
    [sellerName, seller],
  ] as const) {
    const dns = toHex(packetToBytes(name));
    for (const [k, v] of Object.entries(rec.texts)) {
      if ((await reader.text(name, k)) === v) continue;
      calls.push(encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns, k, v] }));
      changes.push(`${name} text ${k}`);
    }
    for (const [k, v] of Object.entries(rec.data)) {
      if ((await reader.data(name, k))?.toLowerCase() === v.toLowerCase()) continue;
      calls.push(encodeFunctionData({ abi: resolverAbi, functionName: "setData", args: [dns, k, v] }));
      changes.push(`${name} data ${k}`);
    }
    for (const { coinType, address } of rec.addresses) {
      const cur = await reader.addr(name, coinType);
      if (cur && getAddress(cur) === address) continue;
      calls.push(encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dns, coinType, address] }));
      changes.push(`${name} addr(${coinType})`);
    }
  }
  if (calls.length) {
    log(`  writing ${calls.length} records: ${changes.join(", ")}`);
    await send(`set ${calls.length} records (resolver multicall)`, resolver, encodeFunctionData({ abi: resolverAbi, functionName: "multicall", args: [calls] }));
  } else log("  = records up to date");

  const out: EnsDeployment = {
    network: "sepolia",
    owner,
    parent: parentName,
    sellers: [{ name: sellerName, payTo, endpoint }],
    resolver,
    subregistry,
    expiry: Number(state.expiry),
    txs,
  };
  fs.writeFileSync(ENS_JSON, JSON.stringify(out, null, 2) + "\n");
  const spent = bal - (await pub.getBalance({ address: owner }));
  log(`done; ${Number(spent) / 1e18} ETH of gas this run. ${ENS_APP}/${sellerName}  → ${path.relative(process.cwd(), ENS_JSON)}`);
}

await main();
