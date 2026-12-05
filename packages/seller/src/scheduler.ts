/**
 * Claim scheduler (DESIGN.md 8.2). Submits ChannelHub.claim for a channel when
 *  - unclaimed units reach `thresholdUnits`, or
 *  - unclaimed steps approach MAX_STEPS_PER_CLAIM (`maxStepsPerClaim - stepsMargin`), or
 *  - the channel is within `expiryMarginSeconds` of expiry and has anything unclaimed
 *    (claims revert at or after expiry, after which the buyer can reclaim).
 *
 * Claims are sent strictly one at a time across all channels (one signer, no nonce races).
 * A claim never needs more than the stored last preimage: the value at any lower index is
 * obtained by hashing it forward, so backlogs larger than MAX_STEPS_PER_CLAIM are claimed
 * in several chunks.
 */
import type { Hex } from "viem";
import { hashForward } from "@hashchain402/core";
import { MAX_STEPS_PER_CLAIM } from "@hashchain402/protocol";
import type { ChainAdapter } from "./adapter.ts";
import type { ChannelRow, ChannelStore } from "./store.ts";

export interface ClaimPolicy {
  /** Claim once this many units are unclaimed. Default 500. */
  thresholdUnits: number;
  /** ChannelHub.MAX_STEPS_PER_CLAIM. Default 4000. */
  maxStepsPerClaim: number;
  /** Claim when unclaimed steps reach maxStepsPerClaim - stepsMargin. Default 400. */
  stepsMargin: number;
  /** Claim everything once expiry is this close. Default 600 s. */
  expiryMarginSeconds: number;
}

export type ClaimReason = "threshold" | "max-steps" | "expiry" | "manual" | "close";

export interface ClaimEvent {
  channelId: Hex;
  reason: ClaimReason;
  steps: number;
  toIndex: number;
  txHash: string;
  explorer: string;
}

export const defaultClaimPolicy: ClaimPolicy = {
  thresholdUnits: 500,
  maxStepsPerClaim: MAX_STEPS_PER_CLAIM,
  stepsMargin: 400,
  expiryMarginSeconds: 600,
};

export class ClaimScheduler {
  readonly policy: ClaimPolicy;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly pending = new Set<string>();
  private timer?: NodeJS.Timeout;
  private readonly nowSec: () => number;

  constructor(
    private readonly o: {
      store: ChannelStore;
      adapter: ChainAdapter;
      policy?: Partial<ClaimPolicy>;
      /** Unix seconds. Default: wall clock. */
      now?: () => number;
      onClaim?: (e: ClaimEvent) => void;
      onError?: (channelId: Hex, err: unknown) => void;
    },
  ) {
    this.policy = { ...defaultClaimPolicy, ...o.policy };
    this.nowSec = o.now ?? (() => Math.floor(Date.now() / 1000));
  }

  /** Why this channel should be claimed now, or null. */
  reason(row: ChannelRow, now = this.nowSec()): ClaimReason | null {
    const unclaimed = row.lastIndex - row.claimedIndex;
    if (row.closed || unclaimed <= 0 || now >= row.expiry) return null;
    if (row.expiry - now <= this.policy.expiryMarginSeconds) return "expiry";
    if (unclaimed >= this.policy.maxStepsPerClaim - this.policy.stepsMargin) return "max-steps";
    if (unclaimed >= this.policy.thresholdUnits) return "threshold";
    return null;
  }

  /** Called by the middleware after each accepted payment. Never blocks the response. */
  notify(channelId: Hex) {
    const row = this.o.store.get(channelId);
    const why = row && this.reason(row);
    if (why) void this.claim(channelId, why).catch(() => {});
  }

  /** Check every channel once (expiry-driven claims need this, since they are time based). */
  async tick() {
    const jobs = this.o.store.list().flatMap((row) => {
      const why = this.reason(row);
      return why ? [this.claim(row.channelId, why).catch(() => null)] : [];
    });
    await Promise.all(jobs);
  }

  start(intervalMs = 15_000) {
    this.stop();
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Claim everything unclaimed on a channel (in chunks if needed). Resolves with the claims made. */
  claim(channelId: Hex, reason: ClaimReason = "manual"): Promise<ClaimEvent[]> {
    const key = channelId.toLowerCase();
    if (this.pending.has(key)) return this.idle().then(() => []);
    this.pending.add(key);
    return this.enqueue(async () => {
      try {
        const out: ClaimEvent[] = [];
        for (;;) {
          const row = this.o.store.get(channelId);
          if (!row || row.closed || row.lastIndex <= row.claimedIndex) return out;
          // Policy-triggered claims stop once the policy is satisfied, so payments arriving
          // while a claim is in flight do not cause a stream of tiny claims. Manual claims drain.
          if (out.length > 0 && reason !== "manual" && !this.reason(row)) return out;
          if (this.nowSec() >= row.expiry) throw new Error(`channel ${channelId} expired with ${row.lastIndex - row.claimedIndex} units unclaimed`);
          const { target, value, steps } = this.chunk(row);
          const { txHash } = await this.o.adapter.claim(row.channelId, value, steps);
          this.o.store.markClaimed(row.channelId, target, { kind: "claim", steps, txHash, at: Date.now() });
          const e = { channelId: row.channelId, reason, steps, toIndex: target, txHash, explorer: this.o.adapter.explorerTx(txHash) };
          out.push(e);
          this.o.onClaim?.(e);
        }
      } catch (err) {
        await this.resync(channelId);
        this.o.onError?.(channelId, err);
        throw err;
      } finally {
        this.pending.delete(key);
      }
    });
  }

  /** Claim every channel with unclaimed units. */
  async flush(): Promise<ClaimEvent[]> {
    const rows = this.o.store.list().filter((r) => !r.closed && r.lastIndex > r.claimedIndex);
    const all = await Promise.all(rows.map((r) => this.claim(r.channelId, "manual")));
    return all.flat();
  }

  /** Final claim plus ChannelHub.close: the buyer is refunded the unspent deposit immediately. */
  close(channelId: Hex): Promise<{ txHash: string; claimed: ClaimEvent[] }> {
    return this.enqueue(async () => {
      const claimed: ClaimEvent[] = [];
      let row = this.o.store.get(channelId);
      if (!row) throw new Error(`unknown channel ${channelId}`);
      // Claim all but the last chunk on their own, the last chunk rides along with close.
      while (row.lastIndex - row.claimedIndex > this.policy.maxStepsPerClaim) {
        const { target, value, steps } = this.chunk(row);
        const { txHash } = await this.o.adapter.claim(row.channelId, value, steps);
        this.o.store.markClaimed(row.channelId, target, { kind: "claim", steps, txHash, at: Date.now() });
        claimed.push({ channelId: row.channelId, reason: "close", steps, toIndex: target, txHash, explorer: this.o.adapter.explorerTx(txHash) });
        row = this.o.store.get(channelId)!;
      }
      const steps = row.lastIndex - row.claimedIndex;
      const { txHash } = await this.o.adapter.close(row.channelId, row.lastValue, steps);
      if (steps > 0) this.o.store.markClaimed(row.channelId, row.lastIndex, { kind: "close", steps, txHash, at: Date.now() });
      this.o.store.markClosed(row.channelId);
      return { txHash, claimed };
    });
  }

  /** Resolves when every queued claim has finished. */
  async idle() {
    for (;;) {
      const q = this.queue;
      await q.catch(() => {});
      if (q === this.queue) return;
    }
  }

  private chunk(row: ChannelRow) {
    const target = Math.min(row.lastIndex, row.claimedIndex + this.policy.maxStepsPerClaim);
    const value = hashForward(row.lastValue, row.tag, row.lastIndex - target);
    return { target, value, steps: target - row.claimedIndex };
  }

  private async resync(channelId: Hex) {
    try {
      const ch = await this.o.adapter.readChannel(channelId);
      if (ch) this.o.store.syncFromChain(ch, Date.now());
    } catch {
      /* best effort */
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.catch(() => {}).then(fn);
    this.queue = run;
    return run;
  }
}
