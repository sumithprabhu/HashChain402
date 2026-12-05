import type { Account, Address, Chain, Hex, PublicClient, Transport, WalletClient } from "viem";
import { channelHubAbi, readChannelViem, type OnchainChannel } from "@hashchain402/protocol";

/**
 * Everything the seller needs from a chain. Kept deliberately small so a non-viem backend
 * (Tachi via @tachibtc/tachi-sdk-ts) can implement it.
 *
 * Contract for implementers:
 * - `readChannel` returns null when the channel does not exist (ChannelHub returns buyer == 0).
 *   It may be called on the request path, so it should be fast; the middleware caches the
 *   result in its store for `cacheTtlMs`, so implementers need not cache themselves.
 * - `claim` and `close` must resolve only once the transaction is included AND succeeded
 *   (check the receipt status, not just the broadcast result) and must throw otherwise.
 *   The scheduler marks units as claimed only after `claim` resolves.
 * - `claim` is only ever called one transaction at a time per scheduler (no concurrent
 *   nonces), with `steps <= MAX_STEPS_PER_CLAIM` (4000).
 * - `explorerTx` is pure: it maps a tx hash to a human-viewable URL (or the hash itself).
 */
export interface ChainAdapter {
  readChannel(channelId: Hex): Promise<OnchainChannel | null>;
  /** ChannelHub.claim(channelId, preimage, steps) */
  claim(channelId: Hex, preimage: Hex, steps: number): Promise<{ txHash: string }>;
  /** ChannelHub.close(channelId, preimage, steps): optional final claim, then refund the rest to the buyer. */
  close(channelId: Hex, preimage?: Hex, steps?: number): Promise<{ txHash: string }>;
  explorerTx(txHash: string): string;
}

const ZERO32 = `0x${"00".repeat(32)}` as Hex;

/** ChainAdapter over viem for any standard EVM JSON-RPC (anvil, Hedera relay, ...). */
export class ViemChainAdapter implements ChainAdapter {
  constructor(
    private readonly o: {
      publicClient: PublicClient;
      walletClient: WalletClient<Transport, Chain, Account>;
      hub: Address;
      /** e.g. "https://hashscan.io/testnet/transaction/" — the tx hash is appended. */
      explorerTxBase?: string;
    },
  ) {}

  readChannel(channelId: Hex) {
    return readChannelViem(this.o.publicClient, this.o.hub, channelId);
  }

  async claim(channelId: Hex, preimage: Hex, steps: number) {
    return this.send("claim", [channelId, preimage, BigInt(steps)]);
  }

  async close(channelId: Hex, preimage: Hex = ZERO32, steps = 0) {
    return this.send("close", [channelId, preimage, BigInt(steps)]);
  }

  explorerTx(txHash: string) {
    return this.o.explorerTxBase ? `${this.o.explorerTxBase}${txHash}` : txHash;
  }

  private async send(functionName: "claim" | "close", args: readonly [Hex, Hex, bigint]) {
    const { publicClient: pub, walletClient: wallet, hub } = this.o;
    const { request } = await pub.simulateContract({ account: wallet.account, address: hub, abi: channelHubAbi, functionName, args });
    const hash = await wallet.writeContract(request);
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${functionName} reverted in ${hash}`);
    return { txHash: hash as string };
  }
}
