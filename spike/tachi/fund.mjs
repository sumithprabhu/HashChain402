// Idempotent, resumable: signet BTC (p2wpkh wallet) -> TAURUS vault -> Tachi VTXO -> owned by the EVM key.
// Progress lives in state.json (no secrets). Re-run any time; each step is skipped once recorded.
//
//   node fund.mjs                 run / resume the pipeline
//   node fund.mjs --verify        no broadcasts: build+sign sample TxDeposit / transfer and decode them on the daemon
//   WAIT_CONF_MIN=60 node fund.mjs   how long to wait for the L1 confirmation this run (default 20 min)
import fs from "node:fs";
import { WalletAggregator, BitcoinCoreRpcClient } from "@tachibtc/taurus-wallet-aggregator";
import {
  createVault, verifyVaultP2tr, depositToVault, buildTachiTxDeposit, vtxoIdFromDeposit, signTachiTx,
  encodeTachiTx, decodeTachiTx, broadcastVtxoToTachiMempool, waitForVtxoCommit, getAccountNonce,
  decodeTachiTxOnDaemon, registerVault, buildTachiTxLedgerTransfer, waitForTachiTxCommit, getTachiTx,
} from "@tachibtc/taurus-vault-core";
import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync } from "@scure/bip39";
import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";
import { Transaction } from "bitcoinjs-lib";

const BASE = "https://rpc-signet.tachibtc.com";
const BROADCAST = { url: `${BASE}/tachi_txBroadcastSync`, timeoutMs: 20_000 };
const ESPLORA = ["https://btc-signet.xverse.app", "https://mempool.space/signet/api"];
const STATE = "state.json";
const VERIFY = process.argv.includes("--verify");
const L1_FEE_RATE = Number(process.env.FEE_RATE || 2); // sat/vB
const L1_HEADROOM = 3_000n; // sats left in the wallet for the L1 fee
const WAIT_CONF_MS = Number(process.env.WAIT_CONF_MIN || 20) * 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = (o) => JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : Buffer.isBuffer(v) ? v.toString("hex") : v), 2);
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : {};
const save = () => fs.writeFileSync(STATE, j(state) + "\n");
const log = (...a) => console.log(...a);

// ---- keys (never persisted) ----
const mnemonic = fs.readFileSync(".mnemonic", "utf8").trim();
const evmSk = Buffer.from(fs.readFileSync(fs.existsSync(".evmkey") ? ".evmkey" : ".key", "utf8").trim(), "hex");
const evmXOnly = Buffer.from(schnorr.getPublicKey(evmSk));
// Tachi's shared Bitcoin node is often busy ("Scan already in progress"). Serve the two calls the
// wallet needs (UTXO scan, broadcast) from a public Esplora indexer on the same signet chain;
// everything else still goes to the Tachi node.
const ESPLORA_URL = "https://mempool.space/signet/api";
let watchAddrs = [];
class EsploraBackedRpc extends BitcoinCoreRpcClient {
  async call(method, params = []) {
    if (method === "scantxoutset" && params[0] === "start") {
      const tip = Number(await (await fetch(`${ESPLORA_URL}/blocks/tip/height`)).text());
      const unspents = [];
      for (const a of watchAddrs) {
        const utxos = await (await fetch(`${ESPLORA_URL}/address/${a}/utxo`)).json();
        for (const u of utxos) {
          if (!u.status.confirmed) continue;
          const tx = await (await fetch(`${ESPLORA_URL}/tx/${u.txid}`)).json();
          unspents.push({ txid: u.txid, vout: u.vout, scriptPubKey: tx.vout[u.vout].scriptpubkey, desc: `addr(${a})`, amount: u.value / 1e8, height: u.status.block_height, coinbase: false });
        }
      }
      return { success: true, height: tip, unspents, total_amount: unspents.reduce((s, u) => s + u.amount, 0) };
    }
    if (method === "sendrawtransaction") {
      const r = await fetch(`${ESPLORA_URL}/tx`, { method: "POST", body: params[0] });
      const t = await r.text();
      if (!r.ok) throw new Error(`esplora broadcast failed: ${t}`);
      return t;
    }
    return super.call(method, params);
  }
}
const rpc = new EsploraBackedRpc({ url: `${BASE}/` });
const agg = WalletAggregator.fromMnemonic(mnemonic, { network: "signet", rpc });
const wallet = agg.addAccount({ addressType: "p2wpkh" });
watchAddrs = [wallet.receiveAddress, wallet.changeAddress];

// ---- 1. vault (deterministic; persisted params let us rebuild it without the validators fetch) ----
let vault;
if (state.vault) {
  vault = await createVault({ network: "signet", userWallet: wallet, nodePubkeys: state.vault.nodePubkeys, csvBlocks: state.vault.csvBlocks });
  if (vault.p2tr.address !== state.vault.address) throw new Error(`vault rebuild mismatch: ${vault.p2tr.address} != ${state.vault.address}`);
} else {
  vault = await createVault({ network: "signet", userWallet: wallet, validators: { endpoint: `${BASE}/tachi_validators` } });
  state.vault = {
    address: vault.p2tr.address, output: vault.p2tr.output.toString("hex"),
    nodePubkeys: vault.nodeKeys.map((k) => k.compressedHex ?? k.pubkeyHex),
    csvBlocks: vault.p2tr.exitLeaf?.csvBlocks ?? 1008,
    userKey: { compressedHex: vault.userKey.compressedHex, xOnly: vault.userKey.xOnly.toString("hex"), descriptor: vault.userKey.descriptor },
  };
  save();
}
verifyVaultP2tr(vault.p2tr);
const userXOnly = Buffer.from(vault.userKey.xOnly);
log(`vault ${vault.p2tr.address} (user key ${userXOnly.toString("hex")}, ${vault.nodeKeys.length} quorum keys)`);

// vault user-key signer: m/84'/1'/0'/0/0 derived locally, checked against the vault's committed key
const hd = HDKey.fromMasterSeed(mnemonicToSeedSync(mnemonic)).derive(vault.userKey.descriptor?.path ?? "m/84'/1'/0'/0/0");
const userSk = hd.privateKey;
if (Buffer.from(hd.publicKey).toString("hex") !== vault.userKey.compressedHex) throw new Error("derived user key != vault user key");
const userSigner = {
  publicKey: Buffer.from(secp256k1.getPublicKey(userSk, true)),
  signSchnorr: (h) => Buffer.from(schnorr.sign(h, userSk)),
  sign: () => { throw new Error("ecdsa not supported"); },
};

async function decodeAndShow(label, tx) {
  const d = await decodeTachiTxOnDaemon(tx, { baseUrl: BASE });
  log(`  daemon decode ${label}: type=${d.type} fee=${d.feeSats} nonce=${d.nonce} vin=${d.vin.length} vout=${j(d.vout.map((o) => ({ owner: o.owner, amount: o.amountSats })))}`);
  return d;
}

if (VERIFY) {
  log("--verify: building sample txs, nothing is broadcast");
  const n = await getAccountNonce(userXOnly, { baseUrl: BASE });
  const dep = await signTachiTx(buildTachiTxDeposit({ userXOnly, amountSats: 100_000n, nonce: n }), userSigner);
  await decodeAndShow("TxDeposit(sample)", dep);
  log(`  sample deposit vtxoId would be ${vtxoIdFromDeposit(dep).toString("hex")}`);
  const xfer = await signTachiTx(buildTachiTxLedgerTransfer({ senderXOnly: userXOnly, inputs: [{ vtxoId: vtxoIdFromDeposit(dep), valueSats: 100_000n }], to: evmXOnly, amountSats: 99_999n, feeSats: 1n, nonce: n }), userSigner);
  await decodeAndShow("ledger transfer(sample)", xfer);
  process.exit(0);
}

// ---- 2. L1 deposit into the vault ----
if (!state.l1Deposit) {
  // fast pre-check via esplora (the shared node's scantxoutset is often busy)
  for (const e of ESPLORA) {
    try {
      const a = await (await fetch(`${e}/address/${wallet.receiveAddress}`)).json();
      const conf = a.chain_stats.funded_txo_sum - a.chain_stats.spent_txo_sum;
      const unconf = a.mempool_stats.funded_txo_sum - a.mempool_stats.spent_txo_sum;
      log(`esplora (${e}): ${wallet.receiveAddress} confirmed ${conf} sats, mempool ${unconf} sats`);
      if (conf === 0 && a.chain_stats.tx_count === 0) {
        log(`\nNo confirmed signet BTC at ${wallet.receiveAddress} yet${unconf ? " (unconfirmed funds in mempool — wait for a block)" : ""}. Fund it and re-run: node fund.mjs`);
        process.exit(0);
      }
      break;
    } catch {}
  }
  for (let i = 0; ; i++) {
    try { await wallet.sync(); break; } catch (e) {
      if (i >= 8 || !/Scan already in progress|timed out|-8/.test(String(e?.message))) throw e;
      log(`wallet.sync: ${e.message} — retrying in 15s`); await sleep(15_000);
    }
  }
  const bal = wallet.balance;
  log(`wallet ${wallet.receiveAddress}: confirmed ${bal.confirmed} sats, unconfirmed ${bal.unconfirmed} sats`);
  if (bal.confirmed === 0n) {
    log(`\nNo confirmed signet BTC at ${wallet.receiveAddress} yet. Fund it and re-run: node fund.mjs`);
    process.exit(0);
  }
  const amount = bal.confirmed - L1_HEADROOM;
  if (amount < 10_000n) { log(`balance too small to deposit (${bal.confirmed} sats)`); process.exit(1); }
  if (amount < 100_000n) log(`warning: only ${amount} sats available (< 100k target), depositing anyway`);
  const res = await depositToVault({ vault, userWallet: wallet, rpc, amountSats: amount, feeRateSatVb: L1_FEE_RATE, skipSync: true });
  const tx = Transaction.fromHex(res.rawTxHex);
  const vout = tx.outs.findIndex((o) => Buffer.from(o.script).toString("hex") === state.vault.output);
  state.l1Deposit = { txid: res.txid, vout, amountSats: res.amountSats.toString(), feeSats: res.feeSats.toString(), rawTxHex: res.rawTxHex };
  save();
  log(`L1 deposit broadcast: ${res.txid}:${vout} amount ${res.amountSats} fee ${res.feeSats}`);
}

// ---- 3. wait for L1 confirmation ----
async function l1Status(txid) {
  for (const e of ESPLORA) {
    try { const r = await fetch(`${e}/tx/${txid}/status`); if (r.ok) return await r.json(); } catch {}
  }
  return null;
}
if (!state.l1Deposit.confirmedHeight) {
  const t0 = Date.now();
  for (;;) {
    const s = await l1Status(state.l1Deposit.txid);
    if (s?.confirmed) { state.l1Deposit.confirmedHeight = s.block_height; save(); break; }
    if (Date.now() - t0 > WAIT_CONF_MS) {
      log(`L1 deposit ${state.l1Deposit.txid} not confirmed yet (signet ~10 min blocks). Re-run later: node fund.mjs`);
      process.exit(0);
    }
    log(`waiting for L1 confirmation of ${state.l1Deposit.txid} ...`);
    await sleep(30_000);
  }
}
log(`L1 deposit confirmed at signet height ${state.l1Deposit.confirmedHeight}`);

// ---- 4. TxDeposit: onboard the amount onto the Tachi ledger (sign ONCE, cache bytes) ----
async function broadcastCached(hex) {
  return broadcastVtxoToTachiMempool(Buffer.from(hex, "hex"), { ...BROADCAST, treatDuplicateAsAccepted: true });
}
const DEPOSIT_FEE = 1n; // daemon rejects fee 0 with 'fee below minimum'
if (!state.tachiDeposit) {
  const nonce = await getAccountNonce(userXOnly, { baseUrl: BASE });
  const signed = await signTachiTx(buildTachiTxDeposit({ userXOnly, amountSats: BigInt(state.l1Deposit.amountSats) - DEPOSIT_FEE, nonce, feeSats: DEPOSIT_FEE }), userSigner);
  state.tachiDeposit = { hex: encodeTachiTx(signed).toString("hex"), vtxoId: vtxoIdFromDeposit(signed).toString("hex"), amountSats: String(BigInt(state.l1Deposit.amountSats) - DEPOSIT_FEE) };
  save(); // cached BEFORE broadcast: retries resend these exact bytes
  await decodeAndShow("TxDeposit", signed);
}
if (!state.tachiDeposit.committed) {
  const b = await broadcastCached(state.tachiDeposit.hex);
  state.tachiDeposit.hash = b.tendermintTxHash; save();
  log(`TxDeposit accepted to mempool: ${b.tendermintTxHash}`);
  await waitForVtxoCommit(Buffer.from(state.tachiDeposit.vtxoId, "hex"), { baseUrl: BASE, overallTimeoutMs: 120_000 });
  state.tachiDeposit.committed = true; save();
}
log(`deposit VTXO ${state.tachiDeposit.vtxoId} (${state.tachiDeposit.amountSats} sats) owned by vault user key`);

// ---- 5. registerVault (TxVaultOpen), paid from the deposit VTXO, fee 0, change to the user key ----
if (process.env.SKIP_REGISTER) log("SKIP_REGISTER set: not registering the vault (TxVaultOpen); it only affects discoverability");
else if (!state.vaultOpen?.committed) {
  if (state.vaultOpen?.hash) {
    const s = await getTachiTx(state.vaultOpen.hash, { baseUrl: BASE });
    if (s.committed) { state.vaultOpen.committed = true; save(); }
    else if (s.found && s.code === 0) { await waitForTachiTxCommit(state.vaultOpen.hash, { baseUrl: BASE, overallTimeoutMs: 120_000 }); state.vaultOpen.committed = true; save(); }
  }
  if (!state.vaultOpen?.committed) {
    const amt = BigInt(state.tachiDeposit.amountSats);
    const reg = await registerVault({
      vault,
      outpoint: { fundingTxid: Buffer.from(state.l1Deposit.txid, "hex").reverse(), fundingVout: state.l1Deposit.vout },
      userSigner,
      inputs: [{ vtxoId: Buffer.from(state.tachiDeposit.vtxoId, "hex") }],
      outputs: [{ owner: userXOnly, amount: amt }],
      feeSats: 0n,
      broadcast: BROADCAST,
      account: { baseUrl: BASE },
      confirm: { baseUrl: BASE, overallTimeoutMs: 120_000 },
    });
    state.vaultOpen = { vaultId: reg.vaultIdHex, hash: reg.broadcast.tendermintTxHash, committed: !!reg.commit?.committed };
    save();
  }
}
if (state.vaultOpen?.committed) log(`vault registered: vaultId ${state.vaultOpen.vaultId} (tx ${state.vaultOpen.hash})`);

// ---- 6. ledger transfer: everything owned by the vault user key -> EVM key ----
async function free(owner) {
  const r = await fetch(`${BASE}/tachi_addressVtxos?address=${owner}`); const b = await r.json();
  return (b.vtxos || []).filter((v) => !v.spent && !v.locked);
}
if (userXOnly.equals(evmXOnly)) log("EVM key == vault user key; no transfer needed");
else if (!state.evmTransfer?.committed) {
  if (!state.evmTransfer) {
    const inputs = (await free(userXOnly.toString("hex"))).map((v) => ({ vtxoId: Buffer.from(v.id, "hex"), valueSats: BigInt(v.amount) }));
    if (!inputs.length) throw new Error("no free VTXO owned by the vault user key to transfer");
    const total = inputs.reduce((s, i) => s + i.valueSats, 0n);
    const fe = await (await fetch(`${BASE}/tachi_feeEstimate`)).json();
    const feeSats = BigInt(Math.max(1, fe.recommended_fee_sat || 1));
    const nonce = await getAccountNonce(userXOnly, { baseUrl: BASE });
    const signed = await signTachiTx(buildTachiTxLedgerTransfer({ senderXOnly: userXOnly, inputs, to: evmXOnly, amountSats: total - feeSats, feeSats, nonce }), userSigner);
    state.evmTransfer = { hex: encodeTachiTx(signed).toString("hex"), amountSats: (total - feeSats).toString(), feeSats: feeSats.toString(), to: evmXOnly.toString("hex") };
    save();
    await decodeAndShow("ledger transfer", signed);
  }
  const b = await broadcastCached(state.evmTransfer.hex);
  state.evmTransfer.hash = b.tendermintTxHash; save();
  await waitForTachiTxCommit(b.tendermintTxHash, { baseUrl: BASE, overallTimeoutMs: 120_000 });
  state.evmTransfer.committed = true; save();
  log(`transferred ${state.evmTransfer.amountSats} sats to EVM key (tx ${b.tendermintTxHash})`);
}

// ---- 7. report ----
const evmHex = evmXOnly.toString("hex");
const vs = await free(evmHex);
log(`\nSpendable VTXOs owned by EVM key ${evmHex}:`);
for (const v of vs) log(`  ${v.id}  ${v.amount} sats  owner ${v.owner}`);
log(`total ${vs.reduce((s, v) => s + v.amount, 0)} sats`);
log(`query: new TachiClient({ baseUrl: "${BASE}" }).getAddressVtxos("${evmHex}")`);
