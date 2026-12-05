import type { Address, Hex } from "viem";
import type { MemoryHub } from "@hashchain402/protocol";
import type { ChainAdapter } from "./adapter.ts";

/** ChainAdapter over an in-memory MemoryHub (tests and offline development). */
export class MemoryChainAdapter implements ChainAdapter {
  reads = 0;
  constructor(
    readonly hub: MemoryHub,
    readonly seller: Address,
  ) {}
  async readChannel(channelId: Hex) {
    this.reads++;
    return this.hub.read(channelId);
  }
  async claim(channelId: Hex, preimage: Hex, steps: number) {
    return this.hub.claim(channelId, preimage, steps);
  }
  async close(channelId: Hex, preimage: Hex = `0x${"00".repeat(32)}`, steps = 0) {
    return this.hub.close(this.seller, channelId, preimage, steps);
  }
  explorerTx(txHash: string) {
    return `memory://tx/${txHash}`;
  }
}
