/**
 * Deploy ChannelHub, MockUSD and PQVault to Tachi Signet and run the quantum-safe grant there.
 *   npx tsx examples/tachi/deploy.ts
 * Keys: TACHI_KEY (hex) or spike/tachi/.key (the funded deploy key, git-ignored).
 * Owner seed for the hash-based key: TACHI_OWNER_SEED or examples/tachi/.owner-seed (created, git-ignored).
 * Writes examples/tachi/deployment.json (public addresses and tx links only).
 */
import fs from "node:fs";
import path from "node:path";
import { encodeDeployData, keccak256, toHex, getContractAddress, type Abi, type Hex } from "viem";
import { OwnerKeyTree, sellerTree } from "@hashchain402/core";
import { TachiAccount } from "@hashchain402/tachi";

const ROOT = path.resolve(import.meta.dirname, "../..");
const HERE = import.meta.dirname;
const art = (f: string, n: string) => JSON.parse(fs.readFileSync(`${ROOT}/contracts/out/${f}/${n}.json`, "utf8")) as { abi: Abi; bytecode: { object: Hex } };

const keyHex = process.env.TACHI_KEY ?? fs.readFileSync(`${ROOT}/spike/tachi/.key`, "utf8").trim();
const seedFile = `${HERE}/.owner-seed`;
if (!process.env.TACHI_OWNER_SEED && !fs.existsSync(seedFile)) fs.writeFileSync(seedFile, keccak256(toHex(crypto.getRandomValues(new Uint8Array(32)))), { mode: 0o600 });
const ownerSeed = (process.env.TACHI_OWNER_SEED ?? fs.readFileSync(seedFile, "utf8").trim()) as Hex;

const acct = new TachiAccount(keyHex);
const out: Record<string, unknown> = { network: "tachi-signet", chainId: 1413695561, deployer: acct.address, txs: {} as Record<string, string> };
const txs = out.txs as Record<string, string>;
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

log(`deployer ${acct.address}, balance ${await acct.balanceSats()} sats`);

async function deploy(name: string, f: string, n: string, args: unknown[] = []) {
  const a = art(f, n);
  const r = await acct.deploy(encodeDeployData({ abi: a.abi, bytecode: a.bytecode.object, args }));
  log(`${name} → ${r.contractAddress}  gas ${r.gasUsed}  ${r.ms} ms  ${r.explorer}`);
  txs[`deploy${name}`] = r.explorer;
  return r.contractAddress!;
}

const hub = await deploy("ChannelHub", "ChannelHub.sol", "ChannelHub");
const usd = await deploy("MockUSD", "MockUSD.sol", "MockUSD");

// Owner one-time keys are bound to the vault address: predict it from the deployer's next EVM nonce.
const nonce = await acct.client.getEvmNonce(acct.pubKey);
const vaultPredicted = getContractAddress({ from: acct.address, nonce: BigInt(nonce) });
const HEIGHT = 6; // 64 one-time owner keys
const tree = new OwnerKeyTree(ownerSeed, vaultPredicted, HEIGHT);
const vault = await deploy("PQVault", "PQVault.sol", "PQVault", [tree.root, HEIGHT, hub, usd]);
if (vault.toLowerCase() !== vaultPredicted.toLowerCase()) throw new Error(`vault address ${vault} != predicted ${vaultPredicted}`);

const usdAbi = art("MockUSD.sol", "MockUSD").abi;
const vaultAbi = art("PQVault.sol", "PQVault").abi;
const r1 = await acct.write(usd, usdAbi, "mint", [vault, 10_000_000n]);
log(`minted 10 mUSD to vault  ${r1.explorer}`);
txs.mint = r1.explorer;

// Quantum-safe grant: the deploy key acts as the agent for this smoke test; it only relays.
const sellers = sellerTree([acct.address]);
const slip = { kind: 0, agent: acct.address, amount: 5_000_000n, expiry: Math.floor(Date.now() / 1000) + 7 * 86_400, sellerRoot: sellers.root, leafIndex: 0 };
const digest = await acct.read<Hex>(vault, vaultAbi, "slipDigest", [slip]);
const { sig, proof } = tree.sign(0, digest);
const r2 = await acct.write(vault, vaultAbi, "execute", [slip, sig, proof]);
log(`hash-signed grant executed  gas ${r2.gasUsed}  ${r2.explorer}`);
txs.grant = r2.explorer;

Object.assign(out, { hub, token: usd, vault, ownerRoot: tree.root, ownerTreeHeight: HEIGHT, leavesUsed: [0] });
fs.writeFileSync(`${HERE}/deployment.json`, JSON.stringify(out, null, 2) + "\n");
log(`wrote examples/tachi/deployment.json`);
