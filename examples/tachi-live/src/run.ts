/**
 * Live end-to-end run of x402 scheme `hashchain` + PQVault on Tachi Signet, over real HTTP on localhost.
 *
 *   import { runLiveDemo } from "./run.ts";
 *   const summary = await runLiveDemo({ calls: 100 }, (e) => console.log(JSON.stringify(e)));
 *
 * Roles (one secp256k1 key = one Tachi EVM account, gas paid in sats):
 *  - relayer: the funded deploy key (spike/tachi/.key or TACHI_KEY). Funds the other keys and
 *    relays the owner's hash-signed grant; it has no authority of its own.
 *  - owner:   a hash-based (WOTS + Merkle) key from examples/tachi/.owner-seed. Signs one Grant per run.
 *  - agent:   opens a channel through PQVault inside its grant and pays per call with preimages.
 *  - sub-agent: no wallet at all; pays from a delegated slice token.
 *  - seller:  serves GET /signal/btc-risk behind hashchain402 and claims once at the end.
 *
 * ENS (Sepolia): the seller is known by its ENS name (examples/ens/ens.json, registered by
 * examples/ens/src/register.ts). The run resolves it from Sepolia; the owner's grant allow-list
 * is built from the name, the seller listens on the endpoint the name publishes (a loopback URL:
 * the demo seller runs on the machine running the demo), the agent calls the name, and a
 * spoofed 402 that redirects payTo is refused before anything is paid.
 *
 * Seller and agent keys are generated once into examples/tachi-live/.keys.json (0600, git-ignored).
 * Events never contain private keys or seeds.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { createPublicClient, decodeErrorResult, http, keccak256, toHex, type Address, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { OwnerKeyTree } from "@hashchain402/core";
import { HEADER_REQUIRED, caip2, decodeHeader, encodeHeader, mockUsdAbi, pqVaultAbi, type PaymentRequired } from "@hashchain402/protocol";
import { ChannelStore, ClaimScheduler, hashchain402, serve, type ClaimEvent } from "@hashchain402/seller";
import { HashchainBuyer, PaymentBindingError, SliceClient, encodeSliceToken } from "@hashchain402/buyer";
import { EnsSellerResolver, sellerTreeFromNames } from "@hashchain402/ens";
import { TACHI_SIGNET, TachiAccount, TachiChainAdapter, TachiVaultBuyerChain, readChannelTachi, type TxResult } from "@hashchain402/tachi";

const ROOT = path.resolve(import.meta.dirname, "../../..");

// ------------------------------------------------------------------ public types

export type LiveEventType = "setup" | "grant" | "open" | "pay" | "slice" | "refused" | "claim" | "rejected" | "summary" | "error";

/** One NDJSON line. `tx` is an explorer URL; `gas` is gas used by that tx. */
export interface LiveEvent {
  t: string;
  type: LiveEventType;
  msg: string;
  tx?: string;
  gas?: number;
  data?: Record<string, unknown>;
}

export interface LiveDemoOptions {
  /** Paid calls made by the agent itself. Default 100. */
  calls?: number;
  /** Units delegated to the wallet-less sub-agent (it makes this many calls, then one more that is refused). Default 20. */
  sliceUnits?: number;
  /** Token atomic units per call. Default 100 (mUSD has 6 decimals). */
  unitPrice?: bigint | number;
  /** Channel size in units. Default calls + sliceUnits (raised to the seller's minimum of 100). */
  channelUnits?: number;
  /** Budget the owner grants the agent, token atomic units. Default 50 000. */
  grantBudget?: bigint | number;
  /** Broadcast the deliberately rejected PQVault.openChannel (seller not allow-listed). Default true. */
  rejectedAction?: boolean;
  /** Gas limit for the rejected tx (it is not simulated). Default 300 000 (≈300 sats at most). */
  rejectedGasLimit?: bigint;
  /** Top a role key up when its balance is below this many sats. Default 10 000. */
  minSats?: number;
  /** ...to this many sats. Default 30 000. */
  topUpSats?: number;
  /** Emit one "pay" event per this many calls. Default 10. */
  payBatch?: number;
  /** Paths (defaults are the repo files described in the header). */
  keysPath?: string;
  deploymentPath?: string;
  ownerSeedPath?: string;
  deployKeyPath?: string;
  rpc?: string;
  /** Seller ENS name on Sepolia. Default: HASHCHAIN402_ENS_NAME, else the first seller in examples/ens/ens.json. */
  ensName?: string;
  /** Sepolia RPC for ENS resolution. Default SEPOLIA_RPC or publicnode. */
  ensRpc?: string;
  /** Send the agent one spoofed 402 (payTo swapped) and check it is refused. Default true. */
  ensSpoofCheck?: boolean;
}

export interface LiveTx {
  step: string;
  tx: string;
  gas?: number;
  status: 0 | 1;
  ms?: number;
  from: Address;
}

export interface LiveSummary {
  network: string;
  chainId: number;
  contracts: { hub: Address; token: Address; vault: Address };
  addresses: { relayer: Address; seller: Address; agent: Address; unlistedSeller: Address };
  endpoint: string;
  /** What the seller's ENS name resolved to, and the spoofed-402 check. */
  ens: { name: string; endpoint: string; payTo: Address; network: string; hub: Address; asset: Address; spoofRefused: string | null };
  channelId: Hex;
  channelUnits: number;
  ownerLeaf: number;
  paidCalls: number;
  agentCalls: number;
  subAgentCalls: number;
  refusedCalls: number;
  onchainTxs: LiveTx[];
  /** Txs in the payment path (open + claims), excluding setup (grant) and the rejected demo tx. */
  paymentPathTxs: number;
  /** What per-call x402 "exact" would have needed: one tx per paid call. */
  perCallX402Txs: number;
  unitsClaimed: number;
  sellerTokenBalance: string;
  sellerTokenEarned: string;
  satsSpent: { total: number; relayer: number; seller: number; agent: number };
  httpMsPerCall: number;
  wallMs: number;
}

// ------------------------------------------------------------------ helpers

interface Deployment {
  hub: Address;
  token: Address;
  vault: Address;
  ownerRoot: Hex;
  ownerTreeHeight: number;
  leavesUsed: number[];
  [k: string]: unknown;
}

const UNLISTED_SELLER = "0x000000000000000000000000000000000000dEaD" as Address;
/** payTo an impostor endpoint puts in its 402. */
const IMPOSTOR_PAYTO = "0x00000000000000000000000000000000000BAd02" as Address;
const DEFAULT_ENS_NAME = "riskdesk.hashchain402.eth";

function ensNameFrom(file: string): string {
  if (process.env.HASHCHAIN402_ENS_NAME) return process.env.HASHCHAIN402_ENS_NAME;
  if (fs.existsSync(file)) {
    const d = JSON.parse(fs.readFileSync(file, "utf8")) as { sellers?: { name: string }[] };
    if (d.sellers?.[0]?.name) return d.sellers[0].name;
  }
  return DEFAULT_ENS_NAME;
}
const randomKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");

function loadKeys(file: string): { seller: string; agent: string; created: boolean } {
  if (fs.existsSync(file)) {
    const k = JSON.parse(fs.readFileSync(file, "utf8")) as { seller: string; agent: string };
    return { ...k, created: false };
  }
  const k = { seller: randomKey(), agent: randomKey() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(k, null, 2) + "\n", { mode: 0o600 });
  return { ...k, created: true };
}

const short = (a: string) => `${a.slice(0, 10)}…`;

let running = false;

// ------------------------------------------------------------------ main

/**
 * Run the whole flow live on Tachi Signet. Resolves with the summary (also emitted as the last
 * "summary" event). Throws (after emitting an "error" event) on failure. Only one run at a time
 * per process: a concurrent call throws immediately.
 */
export async function runLiveDemo(opts: LiveDemoOptions = {}, onEvent: (e: LiveEvent) => void = () => {}): Promise<LiveSummary> {
  if (running) throw new Error("a live demo run is already in progress");
  running = true;
  const emit = (type: LiveEventType, msg: string, extra: Omit<LiveEvent, "t" | "type" | "msg"> = {}) => {
    try {
      onEvent({ t: new Date().toISOString(), type, msg, ...extra });
    } catch {
      /* a listener error must not break the run */
    }
  };
  const cleanup: (() => Promise<void> | void)[] = [];
  try {
    return await run(opts, emit, cleanup);
  } catch (e) {
    emit("error", (e as Error).message.split("\n")[0]!.slice(0, 400));
    throw e;
  } finally {
    for (const f of cleanup.reverse()) {
      try {
        await f();
      } catch {
        /* best effort */
      }
    }
    running = false;
  }
}

async function run(
  opts: LiveDemoOptions,
  emit: (type: LiveEventType, msg: string, extra?: Omit<LiveEvent, "t" | "type" | "msg">) => void,
  cleanup: (() => Promise<void> | void)[],
): Promise<LiveSummary> {
  const t0 = Date.now();
  const calls = opts.calls ?? 100;
  const sliceUnits = opts.sliceUnits ?? 20;
  const unitPrice = BigInt(opts.unitPrice ?? 100);
  const channelUnits = Math.max(opts.channelUnits ?? calls + sliceUnits, 100);
  const grantBudget = BigInt(opts.grantBudget ?? 50_000);
  const minSats = opts.minSats ?? 10_000;
  const topUpSats = opts.topUpSats ?? 30_000;
  const payBatch = opts.payBatch ?? 10;
  const rpc = opts.rpc ?? TACHI_SIGNET.rpc;
  const keysPath = opts.keysPath ?? path.join(ROOT, "examples/tachi-live/.keys.json");
  const deploymentPath = opts.deploymentPath ?? path.join(ROOT, "examples/tachi/deployment.json");
  const ownerSeedPath = opts.ownerSeedPath ?? path.join(ROOT, "examples/tachi/.owner-seed");
  const deployKeyPath = opts.deployKeyPath ?? path.join(ROOT, "spike/tachi/.key");
  if (channelUnits < calls + sliceUnits) throw new Error(`channelUnits ${channelUnits} < calls + sliceUnits ${calls + sliceUnits}`);
  if (unitPrice * BigInt(channelUnits) > grantBudget) throw new Error(`grant budget ${grantBudget} cannot fund a ${channelUnits}-unit channel at ${unitPrice}`);

  const dep = JSON.parse(fs.readFileSync(deploymentPath, "utf8")) as Deployment;
  const ownerSeed = (process.env.TACHI_OWNER_SEED ?? fs.readFileSync(ownerSeedPath, "utf8").trim()) as Hex;
  const relayer = new TachiAccount(process.env.TACHI_KEY ?? fs.readFileSync(deployKeyPath, "utf8").trim(), rpc);
  const keys = loadKeys(keysPath);
  const sellerAcct = new TachiAccount(keys.seller, rpc);
  const agentAcct = new TachiAccount(keys.agent, rpc);
  const roleOf = (a: TachiAccount) => (a === relayer ? "relayer" : a === sellerAcct ? "seller" : "agent");

  // Every committed tx, by hash, with its gas (adapters only return hashes).
  const txs: LiveTx[] = [];
  const byHash = new Map<string, TxResult>();
  for (const a of [relayer, sellerAcct, agentAcct]) {
    a.onTx = (r) => {
      byHash.set(r.hash, r);
    };
  }
  const record = (step: string, r: TxResult, from: TachiAccount) => {
    const t: LiveTx = { step, tx: r.explorer, gas: r.gasUsed, status: r.status ?? 1, ms: r.ms, from: from.address };
    txs.push(t);
    return t;
  };

  // ---------------------------------------------------------------- a. keys and gas
  emit("setup", `Tachi Signet (chain ${TACHI_SIGNET.chainId}); hub ${short(dep.hub)} vault ${short(dep.vault)} mUSD ${short(dep.token)}`, {
    data: { network: TACHI_SIGNET.caip2, rpc, hub: dep.hub, token: dep.token, vault: dep.vault, ownerRoot: dep.ownerRoot, ownerTreeHeight: dep.ownerTreeHeight },
  });
  emit("setup", `keys: relayer ${short(relayer.address)}, seller ${short(sellerAcct.address)}, agent ${short(agentAcct.address)}${keys.created ? " (seller/agent keys generated)" : ""}`, {
    data: { relayer: relayer.address, seller: sellerAcct.address, agent: agentAcct.address, keysCreated: keys.created },
  });
  const before: Record<string, number> = {};
  for (const a of [relayer, sellerAcct, agentAcct]) before[roleOf(a)] = await a.balanceSats();
  for (const a of [sellerAcct, agentAcct]) {
    const bal = before[roleOf(a)]!;
    if (bal >= minSats) continue;
    const amount = topUpSats - bal;
    const r = await relayer.transferSats(a.pubKey, amount);
    // wait until the new VTXO is visible to the key's own view
    for (let i = 0; i < 20 && (await a.balanceSats()) < topUpSats; i++) await new Promise((res) => setTimeout(res, 1500));
    emit("setup", `funded ${roleOf(a)} with ${amount} sats for gas (ledger transfer from relayer)`, { data: { role: roleOf(a), address: a.address, amountSats: amount, ledgerTx: r.hash } });
  }
  const start: Record<string, number> = {};
  for (const a of [relayer, sellerAcct, agentAcct]) start[roleOf(a)] = await a.balanceSats();
  emit("setup", `balances (sats): relayer ${start.relayer}, seller ${start.seller}, agent ${start.agent}`, { data: { balancesSats: start } });

  // ---------------------------------------------------------------- a2. seller identity from ENS (Sepolia)
  const ensName = opts.ensName ?? ensNameFrom(path.join(ROOT, "examples/ens/ens.json"));
  const names = new EnsSellerResolver({ client: createPublicClient({ chain: sepolia, transport: http(opts.ensRpc ?? process.env.SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com") }) });
  const named = await names.resolveSeller(ensName);
  emit("setup", `ENS: ${ensName} resolved on Sepolia → ${named.endpoint}, payTo ${short(named.terms.payTo)} on ${named.terms.network} (hub ${short(named.terms.hub)}, asset ${short(named.terms.asset)})`, {
    data: { ens: ensName, endpoint: named.endpoint, schemes: named.schemes, ...named.terms, app: `https://sepolia.app.ens.domains/${ensName}` },
  });
  const stale: string[] = [];
  if (named.terms.payTo.toLowerCase() !== sellerAcct.address.toLowerCase()) stale.push(`payTo ${named.terms.payTo} ≠ seller key ${sellerAcct.address}`);
  if (named.terms.network !== TACHI_SIGNET.caip2) stale.push(`network ${named.terms.network}`);
  if (named.terms.hub.toLowerCase() !== dep.hub.toLowerCase()) stale.push(`hub ${named.terms.hub} ≠ ${dep.hub}`);
  if (named.terms.asset.toLowerCase() !== dep.token.toLowerCase()) stale.push(`asset ${named.terms.asset} ≠ ${dep.token}`);
  if (stale.length) throw new Error(`${ensName} does not publish this deployment (${stale.join("; ")}); run npm run ens:register`);
  const published = new URL(named.endpoint);
  if (!["127.0.0.1", "localhost"].includes(published.hostname) || !published.port) {
    throw new Error(`${ensName} publishes ${named.endpoint}; the live run starts the seller locally, so it needs a loopback URL with a port`);
  }

  // ---------------------------------------------------------------- b. owner grant (hash-based signature)
  const tree = new OwnerKeyTree(ownerSeed, dep.vault, dep.ownerTreeHeight);
  if (tree.root.toLowerCase() !== dep.ownerRoot.toLowerCase()) throw new Error("owner seed does not match the deployed vault's owner root");
  const used = new Set(dep.leavesUsed ?? []);
  let leaf = -1;
  for (let i = 0; i < 1 << dep.ownerTreeHeight; i++) {
    if (used.has(i)) continue;
    if (await relayer.read<boolean>(dep.vault, pqVaultAbi as never, "isLeafSpent", [BigInt(i)])) {
      used.add(i); // spent by some earlier run that did not record it
      continue;
    }
    leaf = i;
    break;
  }
  const saveLeaves = () => {
    const fresh = JSON.parse(fs.readFileSync(deploymentPath, "utf8")) as Deployment;
    fresh.leavesUsed = [...new Set([...(fresh.leavesUsed ?? []), ...used])].sort((a, b) => a - b);
    fs.writeFileSync(deploymentPath, JSON.stringify(fresh, null, 2) + "\n");
  };
  if (leaf < 0) {
    saveLeaves();
    throw new Error(`all ${1 << dep.ownerTreeHeight} owner one-time keys are spent; deploy a new vault`);
  }
  // The allow-list the owner signs is built from the seller's name, not a pasted address.
  const allowed = await sellerTreeFromNames(names, [ensName], { network: TACHI_SIGNET.caip2, hub: dep.hub, asset: dep.token });
  const slip = { kind: 0, agent: agentAcct.address, amount: grantBudget, expiry: Math.floor(Date.now() / 1000) + 86_400, sellerRoot: allowed.root, leafIndex: leaf };
  const digest = await relayer.read<Hex>(dep.vault, pqVaultAbi as never, "slipDigest", [slip]);
  const { sig, proof } = tree.sign(leaf, digest);
  const g = await relayer.write(dep.vault, pqVaultAbi as never, "execute", [slip, sig, proof]);
  used.add(leaf);
  saveLeaves();
  record("owner grant (PQVault.execute, WOTS-signed, relayed)", g, relayer);
  emit("grant", `owner granted agent ${grantBudget} mUSD units, allow-list = [${ensName}]; one-time hash-based key leaf ${leaf} of ${1 << dep.ownerTreeHeight}`, {
    tx: g.explorer,
    gas: g.gasUsed,
    data: { leaf, agent: agentAcct.address, budget: grantBudget.toString(), sellerRoot: allowed.root, allowedSellers: [sellerAcct.address], allowedNames: [ensName], expiry: slip.expiry, signatureWords: sig.length, ms: g.ms },
  });

  // ---------------------------------------------------------------- c. seller HTTP server
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "hashchain402-tachi-live-"));
  cleanup.push(() => fs.rmSync(dbDir, { recursive: true, force: true }));
  const store = new ChannelStore(path.join(dbDir, "seller.db"));
  cleanup.push(() => store.close());
  const adapter = new TachiChainAdapter(sellerAcct, dep.hub);
  const claims: ClaimEvent[] = [];
  const claimErrors: string[] = [];
  const scheduler = new ClaimScheduler({
    store,
    adapter,
    // Claim once at the end (flush); only a very large backlog triggers an earlier threshold claim.
    policy: { thresholdUnits: 2_000 },
    onClaim: (e) => {
      claims.push(e);
      const r = byHash.get(e.txHash);
      if (r) record(`seller claim of ${e.steps} units (${e.reason})`, r, sellerAcct);
      emit("claim", `seller claimed ${e.steps} units in one tx (${e.reason === "manual" ? "end of run" : e.reason}) → index ${e.toIndex}`, {
        tx: e.explorer,
        gas: r?.gasUsed,
        data: { channelId: e.channelId, steps: e.steps, toIndex: e.toIndex, reason: e.reason, amount: (unitPrice * BigInt(e.steps)).toString(), ms: r?.ms },
      });
    },
    onError: (_id, err) => claimErrors.push((err as Error).message),
  });
  cleanup.push(() => scheduler.stop());

  const app = new Hono();
  let tick = 0;
  app.get(
    published.pathname,
    hashchain402({
      adapter,
      store,
      scheduler,
      network: TACHI_SIGNET.caip2,
      hub: dep.hub,
      asset: dep.token,
      payTo: sellerAcct.address,
      unitPrice,
      units: 1,
      minUnits: 100,
      // Tachi evmCall reads are rate-limited; the seller's own store is authoritative between claims.
      cacheTtlMs: 10 * 60_000,
      description: "BTC risk signal",
      mimeType: "application/json",
    }),
    (c) => {
      tick++;
      const score = Math.round(50 + 35 * Math.sin(tick / 17) + 10 * Math.sin(tick / 3));
      return c.json({ asset: "BTC", riskScore: score, regime: score > 70 ? "risk-off" : score < 30 ? "risk-on" : "neutral", seq: tick });
    },
  );
  // Listen where the name says the seller is.
  const server = await serve(app.fetch, { hostname: published.hostname, port: Number(published.port) });
  cleanup.push(() => server.close());
  const endpoint = `${server.url}${published.pathname}`;
  const sellerTokenBefore = await sellerAcct.read<bigint>(dep.token, mockUsdAbi as never, "balanceOf", [sellerAcct.address]);
  emit("setup", `seller serving ${endpoint} at ${unitPrice} mUSD units per call (scheme hashchain, ${caip2(TACHI_SIGNET.chainId)})`, {
    data: { endpoint, unitPrice: unitPrice.toString(), payTo: sellerAcct.address, sellerTokenBalance: sellerTokenBefore.toString() },
  });

  // ---------------------------------------------------------------- d. buyer agent
  const chain = new TachiVaultBuyerChain(agentAcct, dep.hub, dep.vault, dep.token, (s) => allowed.proof(s));
  const buyer = new HashchainBuyer({
    chain,
    names,
    unitsPerChannel: channelUnits,
    channelTtlSeconds: 3600,
    budget: { maxDepositPerSeller: grantBudget },
    onEvent: (e) => {
      if (e.type !== "open") return;
      const r = byHash.get(e.txHash);
      if (r) record(`channel open via PQVault.openChannel (${e.units} units)`, r, agentAcct);
      emit("open", `first call got HTTP 402 → agent opened one channel for ${e.units} units (deposit ${e.deposit} mUSD units) through the vault`, {
        tx: r?.explorer ?? TACHI_SIGNET.explorerTx + e.txHash,
        gas: r?.gasUsed,
        data: { channelId: e.channelId, units: e.units, deposit: e.deposit.toString(), seller: e.seller, buyer: dep.vault, ms: r?.ms },
      });
    },
  });

  let agentPaid = 0;
  let batchStart = performance.now();
  let httpMs = 0;
  let paidAfterOpen = 0;
  const regimes: Record<string, number> = {};
  for (let i = 1; i <= calls; i++) {
    const c0 = performance.now();
    const r = await buyer.paidFetch(ensName); // endpoint and payment terms from ENS
    if (r.status !== 200) throw new Error(`agent call ${i} failed: HTTP ${r.status} ${await r.text()}`);
    const body = (await r.json()) as { regime: string };
    regimes[body.regime] = (regimes[body.regime] ?? 0) + 1;
    agentPaid++;
    if (i > 1) {
      httpMs += performance.now() - c0; // call 1 includes the on-chain open
      paidAfterOpen++;
    }
    if (i % payBatch === 0 || i === calls) {
      const n = i % payBatch === 0 ? payBatch : i % payBatch;
      const ms = Math.round(performance.now() - batchStart);
      const ch = [...buyer.channels.values()][0]!;
      emit("pay", `agent paid calls ${i - n + 1}-${i} (${n} preimages, 0 txs) in ${ms} ms`, {
        data: { from: i - n + 1, to: i, count: n, paidTotal: agentPaid, ms, index: ch.index, remainingUnits: ch.maxUnits - ch.index, includesOpen: i - n + 1 === 1 },
      });
      batchStart = performance.now();
    }
  }
  const channel = [...buyer.channels.values()][0]!;

  // ENS binding: an impostor endpoint serves the genuine 402 with payTo swapped. The agent,
  // holding the terms from the seller's name, refuses before opening or paying anything.
  let spoofRefused: string | null = null;
  if (opts.ensSpoofCheck ?? true) {
    const impostor = new Hono();
    impostor.all("*", async (c) => {
      const real = await fetch(endpoint);
      const pr = decodeHeader<PaymentRequired>(real.headers.get(HEADER_REQUIRED)!);
      await real.body?.cancel();
      for (const r of pr.accepts) r.payTo = IMPOSTOR_PAYTO;
      return c.body(null, 402, { [HEADER_REQUIRED]: encodeHeader(pr) });
    });
    const fake = await serve(impostor.fetch);
    cleanup.push(() => fake.close());
    const spoofUrl = `${fake.url}${published.pathname}`;
    const indexBefore = channel.index;
    const channelsBefore = buyer.channels.size;
    try {
      await buyer.paidFetch(spoofUrl, { ens: ensName });
      throw new Error("spoofed 402 was paid");
    } catch (e) {
      if (!(e instanceof PaymentBindingError)) throw e;
      spoofRefused = e.code;
    }
    if (channel.index !== indexBefore || buyer.channels.size !== channelsBefore) throw new Error("spoofed 402 moved channel state");
    // Emitted as "setup" (not "refused", which the dashboard reads as the sub-agent's slice refusal).
    emit("setup", `ENS check: impostor endpoint ${spoofUrl} served a 402 with payTo ${short(IMPOSTOR_PAYTO)} → agent refused (${spoofRefused}): ${ensName} publishes payTo ${short(named.terms.payTo)}; no channel opened, no preimage revealed`, {
      data: { kind: "ens-refused", code: spoofRefused, ens: ensName, expectedPayTo: named.terms.payTo, offeredPayTo: IMPOSTOR_PAYTO, url: spoofUrl, channelIndex: channel.index },
    });
  }

  // delegation: one hash value = a bounded budget for a sub-agent with no wallet
  const token = buyer.delegate(channel.channelId, sliceUnits);
  const wire = encodeSliceToken(token);
  emit("slice", `agent delegated ${sliceUnits} units (indexes ${token.fromIndex + 1}..${token.capIndex}) to a sub-agent as a ${wire.length}-char token, no keys inside`, {
    data: { fromIndex: token.fromIndex, capIndex: token.capIndex, units: sliceUnits, tokenChars: wire.length },
  });
  const sub = new SliceClient(wire);
  let subPaid = 0;
  let refused = 0;
  const s0 = performance.now();
  for (let call = 1; call <= sliceUnits + 1; call++) {
    const r = await sub.paidFetch(endpoint);
    if (r.status === 200) {
      subPaid++;
      await r.body?.cancel();
      continue;
    }
    const h = r.headers.get(HEADER_REQUIRED);
    const pr = h ? decodeHeader<PaymentRequired>(h) : undefined;
    refused++;
    emit("slice", `sub-agent paid ${subPaid} calls from the slice in ${Math.round(performance.now() - s0)} ms`, { data: { paid: subPaid, ms: Math.round(performance.now() - s0) } });
    emit("refused", `sub-agent call ${call} → HTTP ${r.status}: slice exhausted, it cannot compute the preimage for index ${token.capIndex + 1}`, {
      data: { call, status: r.status, error: pr?.error ?? null, capIndex: token.capIndex },
    });
    await r.body?.cancel();
    break;
  }
  if (subPaid !== sliceUnits || refused !== 1) throw new Error(`slice check failed: paid ${subPaid}/${sliceUnits}, refused ${refused}`);

  // ---------------------------------------------------------------- e. rejected action, on-chain
  if (opts.rejectedAction ?? true) {
    const salt = keccak256(toHex(`rejected-${Date.now()}`));
    const r = await agentAcct.write(
      dep.vault,
      pqVaultAbi as never,
      "openChannel",
      [UNLISTED_SELLER, unitPrice, 100n, keccak256(salt), Math.floor(Date.now() / 1000) + 3600, salt, []],
      { force: true, gasLimit: opts.rejectedGasLimit ?? 300_000n },
    );
    let reason = r.error ?? "reverted";
    if (r.returnData && r.returnData !== "0x") {
      try {
        reason = decodeErrorResult({ abi: pqVaultAbi, data: r.returnData }).errorName;
      } catch {
        /* keep the receipt's text */
      }
    }
    record(`REJECTED: agent openChannel to unlisted seller (${reason})`, r, agentAcct);
    if (r.status !== 0) throw new Error("openChannel to an unlisted seller unexpectedly succeeded");
    emit("rejected", `vault refused the agent: openChannel to a seller outside the owner's allow-list reverted on-chain (${reason}); gas charged, no funds moved`, {
      tx: r.explorer,
      gas: r.gasUsed,
      data: { status: 0, reason, seller: UNLISTED_SELLER, agent: agentAcct.address, ms: r.ms },
    });
  }

  // ---------------------------------------------------------------- f. settle and summarise
  await scheduler.idle();
  await scheduler.flush();
  if (claimErrors.length) throw new Error(`claim failed: ${claimErrors[0]}`);
  const onchain = await readChannelTachi(sellerAcct, dep.hub, channel.channelId);
  const unitsClaimed = onchain?.claimedUnits ?? 0;
  const sellerTokenAfter = await sellerAcct.read<bigint>(dep.token, mockUsdAbi as never, "balanceOf", [sellerAcct.address]);

  const end: Record<string, number> = {};
  for (const a of [relayer, sellerAcct, agentAcct]) end[roleOf(a)] = await a.balanceSats();
  // Funding transfers only move sats between roles: the network cost is the drop in the sum.
  const funded = start.seller! - before.seller! + (start.agent! - before.agent!);
  const spent = {
    total: before.relayer! + before.seller! + before.agent! - (end.relayer! + end.seller! + end.agent!),
    relayer: before.relayer! - end.relayer! - funded,
    seller: start.seller! - end.seller!,
    agent: start.agent! - end.agent!,
  };

  const paidCalls = agentPaid + subPaid;
  const paymentPathTxs = txs.filter((t) => t.step.startsWith("channel open") || t.step.startsWith("seller claim")).length;
  const summary: LiveSummary = {
    network: TACHI_SIGNET.caip2,
    chainId: TACHI_SIGNET.chainId,
    contracts: { hub: dep.hub, token: dep.token, vault: dep.vault },
    addresses: { relayer: relayer.address, seller: sellerAcct.address, agent: agentAcct.address, unlistedSeller: UNLISTED_SELLER },
    endpoint,
    ens: { name: ensName, endpoint: named.endpoint, ...named.terms, spoofRefused },
    channelId: channel.channelId,
    channelUnits: channel.maxUnits,
    ownerLeaf: leaf,
    paidCalls,
    agentCalls: agentPaid,
    subAgentCalls: subPaid,
    refusedCalls: refused,
    onchainTxs: txs,
    paymentPathTxs,
    perCallX402Txs: paidCalls,
    unitsClaimed,
    sellerTokenBalance: sellerTokenAfter.toString(),
    sellerTokenEarned: (sellerTokenAfter - sellerTokenBefore).toString(),
    satsSpent: spent,
    httpMsPerCall: paidAfterOpen ? Math.round((httpMs / paidAfterOpen) * 10) / 10 : 0,
    wallMs: Date.now() - t0,
  };
  if (unitsClaimed !== paidCalls || sellerTokenAfter - sellerTokenBefore !== BigInt(paidCalls) * unitPrice) {
    throw new Error(`settlement check failed: claimed ${unitsClaimed}, paid ${paidCalls}, seller earned ${sellerTokenAfter - sellerTokenBefore}`);
  }
  emit(
    "summary",
    `${paidCalls} paid calls (agent ${agentPaid}, sub-agent ${subPaid}), ${refused} refused; ${paymentPathTxs} payment txs vs ${paidCalls} for per-call x402; ` +
      `seller claimed ${unitsClaimed} units = ${sellerTokenAfter - sellerTokenBefore} mUSD units; ${spent.total} sats of gas; ${(summary.wallMs / 1000).toFixed(1)} s`,
    { data: summary as unknown as Record<string, unknown> },
  );
  return summary;
}
