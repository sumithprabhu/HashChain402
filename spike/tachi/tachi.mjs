// Reusable Tachi Signet EVM helpers.
// Key: hex x-only-capable secp256k1 private key from .evmkey (if present) else .key.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { schnorr } from "@noble/curves/secp256k1.js";
import {
  TachiClient, buildDeployTx, buildCallTx, signEVMTx, evmTxHash,
  evmAddressFromPubKey, maxGasFeeSats, refundVtxoId, MAX_GAS_PER_EVM_CALL,
} from "@tachibtc/tachi-sdk-ts";

const DIR = path.dirname(fileURLToPath(import.meta.url));
export const BASE_URL = process.env.TACHI_RPC || "https://rpc-signet.tachibtc.com";
export const EXPLORER = "https://signet.tachibtcscan.com/tx/";
export const client = new TachiClient({ baseUrl: BASE_URL });

const keyFile = fs.existsSync(path.join(DIR, ".evmkey")) ? ".evmkey" : ".key";
const sk = Uint8Array.from(Buffer.from(fs.readFileSync(path.join(DIR, keyFile), "utf8").trim(), "hex"));
export const pubKey = Buffer.from(schnorr.getPublicKey(sk)).toString("hex"); // x-only, 32 bytes
export const signer = (sigHash) => schnorr.sign(sigHash, sk);
export const me = evmAddressFromPubKey(pubKey); // msg.sender
export const GAS_PRICE = 1n; // millisats per gas (daemon min_gas_price = 1)

const strip0x = (h) => (h.startsWith("0x") ? h.slice(2) : h);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Spendable (unspent, unlocked) VTXOs owned by our key, largest first. */
export async function listVtxos(owner = pubKey) {
  const { vtxos } = await client.getAddressVtxos(owner);
  return (vtxos || []).filter((v) => !v.spent && !v.locked).sort((a, b) => b.amount - a.amount);
}

/** Pick one VTXO that covers `needSats` (+1 sat so change is non-zero). */
export async function pickVtxo(needSats) {
  const vs = await listVtxos();
  const v = vs.find((x) => BigInt(x.amount) > needSats);
  if (!v) {
    const total = vs.reduce((s, x) => s + x.amount, 0);
    throw new Error(`No spendable VTXO owned by ${pubKey} covering ${needSats} sats (have ${vs.length} vtxos, ${total} sats total). Run fund.mjs.`);
  }
  return v;
}

async function estimateGas(req) {
  const sim = await client.evmCall(req);
  if (sim.status !== undefined && sim.status !== 1) throw new Error(`evmCall simulation failed: ${JSON.stringify(sim)}`);
  let g = BigInt(Math.ceil(sim.gas_used * 1.2)) + 5000n;
  if (g > MAX_GAS_PER_EVM_CALL) g = MAX_GAS_PER_EVM_CALL;
  return { gasLimit: g, sim };
}

async function waitReceipt(hash, { timeoutMs = 120_000, intervalMs = 1500 } = {}) {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await client.getEvmReceipt(hash);
      return { receipt: r, ms: Date.now() - t0 };
    } catch (e) { lastErr = e; }
    await sleep(intervalMs);
  }
  throw new Error(`receipt for ${hash} not found after ${timeoutMs}ms: ${lastErr?.message}`);
}

async function sendTx(kind, params, gasLimit) {
  const fee = (gasLimit * GAS_PRICE + 999n) / 1000n;
  const vtxo = await pickVtxo(fee);
  const nonce = await client.getEvmNonce(pubKey);
  const change = BigInt(vtxo.amount) - fee;
  const common = {
    inputs: [vtxo.id], outputs: [{ owner: pubKey, amount: change }],
    pubKey, nonce, gasLimit, gasPrice: GAS_PRICE,
  };
  const tx = kind === "deploy" ? buildDeployTx({ ...common, ...params }) : buildCallTx({ ...common, ...params });
  const signed = await signEVMTx(tx, signer);
  const hash = await evmTxHash(signed);
  const t0 = Date.now();
  const res = await client.sendEvmTx(signed);
  const code = res?.result?.code ?? res?.code;
  if (code !== 0 && code !== undefined) throw new Error(`sendEvmTx rejected: code=${code} log=${res?.result?.log ?? res?.log}`);
  if (res?.error) throw new Error(`sendEvmTx error: ${JSON.stringify(res.error)}`);
  const { receipt, ms } = await waitReceipt(hash);
  const out = {
    hash, explorer: EXPLORER + hash, receipt, nonce, gasLimit, maxFeeSats: maxGasFeeSats(signed),
    inputVtxo: vtxo.id, refundVtxo: await refundVtxoId(signed), submitToReceiptMs: Date.now() - t0, pollMs: ms,
  };
  if (receipt.status !== 1) {
    const err = new Error(`${kind} failed: status=${receipt.status} error=${receipt.error} (inputs were still spent, gas charged)`);
    err.result = out; throw err;
  }
  return out;
}

/** Deploy init code (hex). Returns { contractAddress, hash, explorer, receipt, ... }. */
export async function sendDeploy(initCodeHex) {
  const initCode = strip0x(initCodeHex);
  const { gasLimit } = await estimateGas({ from: me, data: "0x" + initCode });
  const r = await sendTx("deploy", { initCode }, gasLimit);
  return { contractAddress: r.receipt.contract_address, ...r };
}

/** State-changing call. `to` 0x address, `data` 0x calldata. */
export async function sendCall(to, data) {
  const { gasLimit } = await estimateGas({ from: me, to, data });
  return sendTx("call", { to: strip0x(to), data: strip0x(data) }, gasLimit);
}

/** Read-only call; returns 0x return data. */
export async function read(to, data) {
  const r = await client.evmCall({ from: me, to, data });
  if (r.status !== undefined && r.status !== 1) throw new Error(`evmCall failed: ${JSON.stringify(r)}`);
  const rd = r.return_data ?? "";
  return rd.startsWith("0x") ? rd : "0x" + rd;
}

export { estimateGas, waitReceipt };
