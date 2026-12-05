/**
 * One Tachi key = one EVM account. Gas is paid in sats from VTXOs this key owns.
 * Transactions from one account are serialised (each consumes a whole VTXO and an EVM nonce).
 */
import { schnorr, secp256k1 } from "@noble/curves/secp256k1.js";
import {
  TachiClient,
  buildCallTx,
  buildDeployTx,
  evmAddressFromPubKey,
  evmTxHash,
  signEVMTx,
  MAX_GAS_PER_EVM_CALL,
} from "@tachibtc/tachi-sdk-ts";
import { broadcastTachiTx, buildTachiTxLedgerTransfer, getAccountNonce, signTachiTx, waitForTachiTxCommit } from "@tachibtc/taurus-vault-core";
import { decodeFunctionResult, encodeFunctionData, type Abi, type Address, type Hex } from "viem";

export const TACHI_SIGNET = {
  rpc: "https://rpc-signet.tachibtc.com",
  explorerTx: "https://signet.tachibtcscan.com/tx/",
  chainId: 1413695561,
  caip2: "eip155:1413695561",
} as const;

const GAS_PRICE = 1n; // millisats per gas; daemon minimum
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const strip0x = (h: string) => (h.startsWith("0x") ? h.slice(2) : h);
const hexOf = (b: Uint8Array) => Buffer.from(b).toString("hex");

export interface TxResult {
  hash: string;
  explorer: string;
  gasUsed?: number;
  contractAddress?: Address;
  ms: number;
  /** Receipt status: 1 success, 0 reverted (only returned, not thrown, for `force` writes). */
  status?: 0 | 1;
  /** Revert reason from the receipt, when status is 0. */
  error?: string;
  /** Revert payload from the receipt, when status is 0 (decode with viem's decodeErrorResult). */
  returnData?: Hex;
}

export interface WriteOptions {
  /**
   * Skip the evmCall simulation and broadcast with `gasLimit` even if the call reverts.
   * A reverted tx is still committed on Tachi (gas charged, nonce used), so it is visible on
   * the explorer; the result then has status 0 instead of throwing.
   */
  force?: boolean;
  /** Gas limit for a forced write. Default 300 000. */
  gasLimit?: bigint;
}

/** Called after every committed EVM transaction of an account (success or forced revert). */
export type TxListener = (r: TxResult & { kind: "deploy" | "call"; to?: Address; functionName?: string }) => void;

export class TachiAccount {
  readonly client: TachiClient;
  readonly pubKey: string; // x-only, 32 bytes hex
  readonly address: Address;
  private readonly sk: Uint8Array;
  private queue: Promise<unknown> = Promise.resolve();
  /** Optional observer of committed transactions (e.g. to record gas per step). */
  onTx?: TxListener;

  constructor(privateKeyHex: string, readonly rpc: string = TACHI_SIGNET.rpc) {
    this.sk = Uint8Array.from(Buffer.from(strip0x(privateKeyHex), "hex"));
    this.pubKey = hexOf(schnorr.getPublicKey(this.sk));
    this.address = evmAddressFromPubKey(this.pubKey) as Address;
    this.client = new TachiClient({ baseUrl: rpc });
  }

  private signer = (sigHash: Uint8Array) => schnorr.sign(sigHash, this.sk);

  /** Run `fn` after every earlier transaction of this account has finished. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async vtxos() {
    const { vtxos } = await this.client.getAddressVtxos(this.pubKey);
    return (vtxos ?? []).filter((v: { spent?: boolean; locked?: boolean }) => !v.spent && !v.locked).sort((a: { amount: number }, b: { amount: number }) => b.amount - a.amount) as { id: string; amount: number }[];
  }

  async balanceSats(): Promise<number> {
    return (await this.vtxos()).reduce((s, v) => s + v.amount, 0);
  }

  // ------------------------------------------------------------------ reads

  async call(to: Address, data: Hex): Promise<Hex> {
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.client.evmCall({ from: this.address, to, data });
        if (r.status !== undefined && r.status !== 1) throw new Error(`evmCall reverted: ${r.error ?? JSON.stringify(r)}`);
        const rd = (r.return_data ?? "") as string;
        return (rd.startsWith("0x") ? rd : `0x${rd}`) as Hex;
      } catch (e) {
        // The public RPC rate-limits evmCall (~60/min/IP); back off and retry.
        if (attempt < 4 && /429|rate/i.test(String((e as Error).message))) {
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw e;
      }
    }
  }

  async read<T = unknown>(to: Address, abi: Abi, functionName: string, args: readonly unknown[] = []): Promise<T> {
    const data = encodeFunctionData({ abi, functionName, args } as never);
    const out = await this.call(to, data);
    return decodeFunctionResult({ abi, functionName, data: out } as never) as T;
  }

  // ------------------------------------------------------------------ writes

  deploy(initCode: Hex): Promise<TxResult> {
    return this.serial(async () => {
      const r = await this.sendTx("deploy", { initCode: strip0x(initCode) }, { from: this.address, data: initCode });
      this.onTx?.({ ...r, kind: "deploy" });
      return r;
    });
  }

  write(to: Address, abi: Abi, functionName: string, args: readonly unknown[] = [], opts: WriteOptions = {}): Promise<TxResult> {
    const data = encodeFunctionData({ abi, functionName, args } as never);
    return this.serial(async () => {
      const r = await this.sendTx("call", { to: strip0x(to), data: strip0x(data) }, { from: this.address, to, data }, opts);
      this.onTx?.({ ...r, kind: "call", to, functionName });
      return r;
    });
  }

  /** Move sats on the Tachi ledger to another key (funds other agents' gas). */
  transferSats(toPubKey: string, amountSats: number): Promise<{ hash: string }> {
    return this.serial(async () => {
      const vs = await this.vtxos();
      const fee = 1n;
      let total = 0n;
      const inputs: { vtxoId: string; valueSats: bigint }[] = [];
      for (const v of vs) {
        inputs.push({ vtxoId: v.id, valueSats: BigInt(v.amount) });
        total += BigInt(v.amount);
        if (total >= BigInt(amountSats) + fee) break;
      }
      if (total < BigInt(amountSats) + fee) throw new Error(`insufficient sats: have ${total}, need ${amountSats + 1}`);
      const sender = Buffer.from(this.pubKey, "hex");
      const nonce = await getAccountNonce(sender, { baseUrl: this.rpc } as never);
      const tx = buildTachiTxLedgerTransfer({
        senderXOnly: sender,
        inputs: inputs.map((i) => ({ vtxoId: Buffer.from(strip0x(i.vtxoId), "hex"), valueSats: i.valueSats })),
        to: Buffer.from(strip0x(toPubKey), "hex"),
        amountSats: BigInt(amountSats),
        feeSats: fee,
        nonce,
      });
      const taprootSigner = {
        publicKey: Buffer.from(secp256k1.getPublicKey(this.sk, true)),
        signSchnorr: (h: Uint8Array) => Buffer.from(schnorr.sign(h, this.sk)),
        sign: () => {
          throw new Error("ecdsa not supported");
        },
      };
      const signed = await signTachiTx(tx, taprootSigner as never);
      const b = await broadcastTachiTx(signed, { url: `${this.rpc}/tachi_txBroadcastSync` } as never);
      await waitForTachiTxCommit(b.tendermintTxHash, { baseUrl: this.rpc, overallTimeoutMs: 120_000 } as never);
      return { hash: b.tendermintTxHash };
    });
  }

  private async sendTx(kind: "deploy" | "call", params: Record<string, string>, sim: { from: Address; to?: Address; data: Hex }, opts: WriteOptions = {}): Promise<TxResult> {
    let gasLimit: bigint;
    if (opts.force) {
      gasLimit = opts.gasLimit ?? 300_000n;
      if (gasLimit > MAX_GAS_PER_EVM_CALL) gasLimit = MAX_GAS_PER_EVM_CALL;
    } else {
      const s = await this.client.evmCall(sim);
      if (s.status !== undefined && s.status !== 1) throw new Error(`${kind} would revert: ${s.error ?? JSON.stringify(s)}`);
      gasLimit = BigInt(Math.ceil(s.gas_used * 1.2)) + 5000n;
    }
    if (gasLimit > MAX_GAS_PER_EVM_CALL) gasLimit = MAX_GAS_PER_EVM_CALL;

    const fee = (gasLimit * GAS_PRICE + 999n) / 1000n;
    const vtxo = (await this.vtxos()).find((v) => BigInt(v.amount) > fee);
    if (!vtxo) throw new Error(`account ${this.address} has no VTXO covering ${fee} sats of gas`);
    const nonce = await this.client.getEvmNonce(this.pubKey);
    const common = { inputs: [vtxo.id], outputs: [{ owner: this.pubKey, amount: BigInt(vtxo.amount) - fee }], pubKey: this.pubKey, nonce, gasLimit, gasPrice: GAS_PRICE };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tx = kind === "deploy" ? buildDeployTx({ ...common, ...params } as any) : buildCallTx({ ...common, ...params } as any);
    const signed = await signEVMTx(tx, this.signer);
    const hash = await evmTxHash(signed);
    const t0 = Date.now();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = (await this.client.sendEvmTx(signed)) as any;
    const code = res?.result?.code ?? res?.code;
    if (code !== 0 && code !== undefined) throw new Error(`${kind} rejected at broadcast: code=${code} ${res?.result?.log ?? res?.log ?? ""}`);

    for (;;) {
      if (Date.now() - t0 > 180_000) throw new Error(`no receipt for ${hash} after 180s`);
      try {
        const r = await this.client.getEvmReceipt(hash);
        if (r.status !== 1 && opts.force) {
          return { hash, explorer: TACHI_SIGNET.explorerTx + hash, gasUsed: r.gas_used, ms: Date.now() - t0, status: 0, error: r.error, returnData: r.return_data ? ((r.return_data.startsWith("0x") ? r.return_data : `0x${r.return_data}`) as Hex) : undefined };
        }
        if (r.status !== 1) throw Object.assign(new Error(`${kind} failed on-chain (status ${r.status}): ${r.error ?? ""} — gas was still charged`), { onchain: true });
        return { hash, explorer: TACHI_SIGNET.explorerTx + hash, gasUsed: r.gas_used, contractAddress: r.contract_address as Address | undefined, ms: Date.now() - t0, status: 1 };
      } catch (e) {
        if ((e as { onchain?: boolean }).onchain) throw e;
        await sleep(1500);
      }
    }
  }
}
