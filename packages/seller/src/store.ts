/**
 * Seller channel state: SQLite through Node's built-in `node:sqlite` (available without a flag
 * since Node 22.13; it prints an ExperimentalWarning, silence it with
 * `--disable-warning=ExperimentalWarning`). One row per channel. Every write is synchronous
 * and durable (WAL + synchronous=FULL) before the caller continues, so a payment is on disk
 * before the paid response is produced.
 */
import { DatabaseSync } from "node:sqlite";
import type { Address, Hex } from "viem";
import type { OnchainChannel } from "@hashchain402/protocol";

export interface ChannelRow {
  channelId: Hex;
  buyer: Address;
  seller: Address;
  token: Address;
  unitPrice: bigint;
  maxUnits: number;
  expiry: number;
  tag: Hex;
  closed: boolean;
  /** Highest cumulative index accepted, and the preimage that proved it. */
  lastIndex: number;
  lastValue: Hex;
  /** Units already claimed on-chain. */
  claimedIndex: number;
  /** ms timestamp of the last on-chain read. */
  refreshedAt: number;
}

export interface ClaimLog {
  channelId: Hex;
  kind: "claim" | "close";
  steps: number;
  toIndex: number;
  txHash: string;
  at: number;
}

type Raw = Record<string, string | number | null>;

const fromRaw = (r: Raw): ChannelRow => ({
  channelId: r.channel_id as Hex,
  buyer: r.buyer as Address,
  seller: r.seller as Address,
  token: r.token as Address,
  unitPrice: BigInt(r.unit_price as string),
  maxUnits: Number(r.max_units),
  expiry: Number(r.expiry),
  tag: r.tag as Hex,
  closed: Number(r.closed) === 1,
  lastIndex: Number(r.last_index),
  lastValue: r.last_value as Hex,
  claimedIndex: Number(r.claimed_index),
  refreshedAt: Number(r.refreshed_at),
});

export class ChannelStore {
  private readonly db: DatabaseSync;

  /** `path` is a file path, or ":memory:" for tests. */
  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS channels (
        channel_id    TEXT PRIMARY KEY,
        buyer         TEXT NOT NULL,
        seller        TEXT NOT NULL,
        token         TEXT NOT NULL,
        unit_price    TEXT NOT NULL,
        max_units     INTEGER NOT NULL,
        expiry        INTEGER NOT NULL,
        tag           TEXT NOT NULL,
        closed        INTEGER NOT NULL DEFAULT 0,
        last_index    INTEGER NOT NULL,
        last_value    TEXT NOT NULL,
        claimed_index INTEGER NOT NULL,
        refreshed_at  INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS claims (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id TEXT NOT NULL,
        kind       TEXT NOT NULL,
        steps      INTEGER NOT NULL,
        to_index   INTEGER NOT NULL,
        tx_hash    TEXT NOT NULL,
        at         INTEGER NOT NULL
      );
    `);
  }

  get(channelId: Hex): ChannelRow | undefined {
    const r = this.db.prepare("SELECT * FROM channels WHERE channel_id = ?").get(channelId.toLowerCase()) as Raw | undefined;
    return r ? fromRaw(r) : undefined;
  }

  list(): ChannelRow[] {
    return (this.db.prepare("SELECT * FROM channels ORDER BY channel_id").all() as Raw[]).map(fromRaw);
  }

  /**
   * Insert or refresh a channel from its on-chain state. Off-chain progress is never moved
   * backwards; on-chain progress (someone claimed further than we know) moves it forwards.
   */
  syncFromChain(ch: OnchainChannel, nowMs: number): ChannelRow {
    const id = ch.channelId.toLowerCase();
    const existing = this.get(id as Hex);
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO channels (channel_id, buyer, seller, token, unit_price, max_units, expiry, tag, closed,
             last_index, last_value, claimed_index, refreshed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(id, ch.buyer, ch.seller, ch.token, ch.unitPrice.toString(), ch.maxUnits, ch.expiry, ch.tag, ch.closed ? 1 : 0,
          ch.claimedUnits, ch.tip, ch.claimedUnits, nowMs);
    } else {
      const ahead = ch.claimedUnits > existing.lastIndex;
      this.db
        .prepare(
          `UPDATE channels SET closed = ?, expiry = ?, refreshed_at = ?,
             claimed_index = MAX(claimed_index, ?),
             last_index = ?, last_value = ?
           WHERE channel_id = ?`,
        )
        .run(ch.closed ? 1 : 0, ch.expiry, nowMs, ch.claimedUnits,
          ahead ? ch.claimedUnits : existing.lastIndex, ahead ? ch.tip : existing.lastValue, id);
    }
    return this.get(id as Hex)!;
  }

  /** Durably record an accepted payment. Returns false if the index did not advance (lost a race). */
  recordPayment(channelId: Hex, index: number, preimage: Hex): boolean {
    const r = this.db
      .prepare("UPDATE channels SET last_index = ?, last_value = ? WHERE channel_id = ? AND last_index < ?")
      .run(index, preimage, channelId.toLowerCase(), index);
    return Number(r.changes) === 1;
  }

  markClaimed(channelId: Hex, toIndex: number, log: Omit<ClaimLog, "channelId" | "toIndex">) {
    const id = channelId.toLowerCase();
    this.db.prepare("UPDATE channels SET claimed_index = MAX(claimed_index, ?) WHERE channel_id = ?").run(toIndex, id);
    this.db
      .prepare("INSERT INTO claims (channel_id, kind, steps, to_index, tx_hash, at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, log.kind, log.steps, toIndex, log.txHash, log.at);
  }

  markClosed(channelId: Hex) {
    this.db.prepare("UPDATE channels SET closed = 1 WHERE channel_id = ?").run(channelId.toLowerCase());
  }

  claims(channelId?: Hex): ClaimLog[] {
    const rows = (channelId
      ? this.db.prepare("SELECT * FROM claims WHERE channel_id = ? ORDER BY id").all(channelId.toLowerCase())
      : this.db.prepare("SELECT * FROM claims ORDER BY id").all()) as Raw[];
    return rows.map((r) => ({
      channelId: r.channel_id as Hex,
      kind: r.kind as "claim" | "close",
      steps: Number(r.steps),
      toIndex: Number(r.to_index),
      txHash: r.tx_hash as string,
      at: Number(r.at),
    }));
  }

  close() {
    this.db.close();
  }
}
