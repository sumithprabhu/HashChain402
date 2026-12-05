/**
 * Buyer SDK (DESIGN.md 8.1): paidFetch, channel lifecycle, budget policy, delegation, reclaim.
 *
 *   const buyer = new HashchainBuyer({ chain, budget: { maxDepositPerSeller: 50_000n } });
 *   const res = await buyer.paidFetch("http://seller/signal");
 *
 * Request bodies are sent twice (unpaid probe, then paid retry), so they must be replayable
 * (string, bytes, URLSearchParams, FormData, or a Request, which is cloned).
 */
import fs from "node:fs";
import { toHex, type Address, type Hex } from "viem";
import { HashChain } from "@hashchain402/core";
import {
  Errors,
  HEADER_PAYMENT,
  HEADER_REQUIRED,
  HEADER_RESPONSE,
  KeyedMutex,
  X402_VERSION,
  caip2,
  decodeHeader,
  encodeHeader,
  pickHashchain,
  sameAddress,
  unitsFor,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirements,
  type PaymentResponse,
} from "@hashchain402/protocol";
import { requireBinding, type NameResolver, type PaymentTerms } from "./binding.ts";
import { tagFor, type BuyerChain } from "./chain.ts";
import type { SliceToken } from "./slice.ts";

/** Everything needed to keep paying on a channel. `seed` is secret. */
export interface ChannelState {
  channelId: Hex;
  network: string;
  hub: Address;
  seller: Address;
  token: Address;
  unitPrice: string;
  maxUnits: number;
  expiry: number;
  tag: Hex;
  seed: Hex;
  salt: Hex;
  /** Cumulative units spent or delegated away; the next payment uses index + units. */
  index: number;
  deposit: string;
  openTx: string;
  openedAt: number;
  reclaimed: boolean;
  slices: { fromIndex: number; capIndex: number }[];
  lastResponse?: PaymentResponse;
}

export interface BudgetPolicy {
  /** Cap on deposits locked in not-yet-reclaimed channels to one seller. */
  maxDepositPerSeller?: bigint;
  /** Cap on deposits opened in any trailing 24 h. */
  maxDepositPerDay?: bigint;
}

export type BuyerEvent =
  | { type: "open"; channelId: Hex; seller: Address; units: number; deposit: bigint; txHash: string }
  | { type: "paid"; channelId: Hex; index: number; response: PaymentResponse }
  | { type: "rejected"; channelId: Hex; index: number; error?: string }
  | { type: "reclaim"; channelId: Hex; txHash: string; refunded: bigint };

export class BudgetExceededError extends Error {}

/** `paidFetch` init: a RequestInit plus the payment terms the seller must be paid under. */
export interface PaidRequestInit extends RequestInit {
  /**
   * Seller name (e.g. an ENS name) to bind the payment to: resolved with `BuyerOptions.names`,
   * and the 402 must match the terms it publishes. With a URL input, the URL is fetched as given.
   */
  ens?: string;
  /** Explicit terms to bind to (instead of resolving a name). */
  expect?: PaymentTerms;
}

/** A scheme-less "label.label" string: a name to resolve, not a URL. */
export const looksLikeName = (s: string) => !s.includes("://") && /^[^\s/:?#]+\.[^\s/:?#]+$/.test(s);

export interface BuyerOptions {
  chain: BuyerChain;
  budget?: BudgetPolicy;
  /** Channel size to open (units), raised to the seller's minUnits. Default 1000. */
  unitsPerChannel?: number;
  /** Channel lifetime. Default 3600 s. */
  channelTtlSeconds?: number;
  /** Stop using a channel this long (beyond the seller's maxTimeoutSeconds) before expiry. Default 180 s. */
  expiryMarginSeconds?: number;
  fetch?: typeof fetch;
  /** Optional JSON file to persist channel state (contains seeds: keep private, never commit). */
  statePath?: string;
  /** Resolves seller names for `paidFetch(name)` / `{ ens: name }` (e.g. `EnsSellerResolver` from hashchain402/ens). */
  names?: NameResolver;
  onEvent?: (e: BuyerEvent) => void;
}

const DAY = 86_400;
const randomHex32 = () => toHex(crypto.getRandomValues(new Uint8Array(32)));

export class HashchainBuyer {
  readonly channels = new Map<string, ChannelState>();
  readonly receipts: PaymentResponse[] = [];
  private readonly chains = new Map<string, HashChain>();
  private readonly lock = new KeyedMutex();
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly o: BuyerOptions) {
    this.fetchImpl = o.fetch ?? fetch;
    if (o.statePath && fs.existsSync(o.statePath)) {
      for (const s of JSON.parse(fs.readFileSync(o.statePath, "utf8")) as ChannelState[]) this.channels.set(s.channelId, s);
    }
  }

  /**
   * fetch() that pays 402 `hashchain` challenges from a channel, opening one if needed.
   *
   * `input` may be a seller name ("riskdesk.example.eth"): the endpoint and payment terms are
   * resolved with `names`, and a 402 whose payTo, network, hub or asset differ from the
   * published terms throws `PaymentBindingError` before anything is paid. `init.ens` does the
   * same check for a URL input; `init.expect` binds to explicit terms.
   */
  paidFetch = async (input: string | URL | Request, init?: PaidRequestInit): Promise<Response> => {
    const { ens, expect, ...reqInit } = init ?? {};
    let name = ens;
    if (typeof input === "string" && looksLikeName(input)) name = input;
    let terms = expect;
    if (name) {
      if (!this.o.names) throw new Error(`paidFetch(${name}): no name resolver configured (BuyerOptions.names)`);
      const seller = await this.o.names.resolveSeller(name);
      terms = seller.terms;
      if (input === name) input = seller.endpoint;
    }
    init = reqInit;
    const target = input;
    const send = (i?: RequestInit) => this.fetchImpl(target instanceof Request ? target.clone() : target, i);
    const first = await send(init);
    const h = first.status === 402 ? first.headers.get(HEADER_REQUIRED) : null;
    if (!h) return first;
    const pr = decodeHeader<PaymentRequired>(h);
    const bound = terms ? requireBinding(pr.accepts, terms, name) : undefined;
    const chain = this.o.chain;
    const req = pickHashchain(
      pr,
      (r) => (!bound || bound.includes(r)) && r.network === caip2(chain.chainId) && sameAddress(r.extra.hub, chain.hub) && (!chain.token || sameAddress(r.asset, chain.token)),
    );
    if (!req) return first;
    const units = unitsFor(req);

    // One payment at a time per seller: keeps indexes arriving in order and avoids double opens.
    return this.lock.run(`${req.payTo}:${req.asset}`.toLowerCase(), async () => {
      const ch = await this.channelFor(req, units);
      const index = ch.index + units;
      const preimage = this.hashChain(ch).payment(index);
      ch.index = index; // committed before sending: a revealed preimage is never reused
      this.save();
      const payment: PaymentPayload = { x402Version: X402_VERSION, resource: pr.resource, accepted: req, payload: { channelId: ch.channelId, index, preimage } };
      const headers = new Headers(init?.headers);
      headers.set(HEADER_PAYMENT, encodeHeader(payment));
      const res = await send({ ...init, headers });
      const r = res.headers.get(HEADER_RESPONSE);
      if (r) {
        const response = decodeHeader<PaymentResponse>(r);
        ch.lastResponse = response;
        this.receipts.push(response);
        this.save();
        this.o.onEvent?.({ type: "paid", channelId: ch.channelId, index, response });
      } else {
        const e = res.headers.get(HEADER_REQUIRED);
        const error = e ? decodeHeader<PaymentRequired>(e).error : undefined;
        // A channel the seller no longer accepts is retired so the next call opens a new one.
        if (error === Errors.channelExpiring || error === Errors.unknownChannel) ch.index = ch.maxUnits;
        this.o.onEvent?.({ type: "rejected", channelId: ch.channelId, index, error });
      }
      return res;
    });
  };

  /**
   * Hand `units` of an open channel to a sub-agent. The parent skips past the slice: its next
   * payment is at capIndex + 1, so parent and child never spend the same index.
   */
  delegate(channelId: Hex, units: number): SliceToken {
    const ch = this.channels.get(channelId);
    if (!ch || ch.reclaimed) throw new Error(`no open channel ${channelId}`);
    if (!Number.isInteger(units) || units < 1 || ch.index + units > ch.maxUnits) {
      throw new RangeError(`cannot delegate ${units} units: ${ch.maxUnits - ch.index} left on channel`);
    }
    const fromIndex = ch.index;
    const capIndex = ch.index + units;
    const value = this.hashChain(ch).payment(capIndex);
    ch.index = capIndex;
    ch.slices.push({ fromIndex, capIndex });
    this.save();
    return {
      v: 1,
      scheme: "hashchain",
      network: ch.network,
      hub: ch.hub,
      asset: ch.token,
      payTo: ch.seller,
      channelId: ch.channelId,
      tag: ch.tag,
      unitPrice: ch.unitPrice,
      fromIndex,
      capIndex,
      value,
      expiry: ch.expiry,
    };
  }

  /** Reclaim the unclaimed remainder of every expired channel. */
  async reclaimExpired(): Promise<{ channelId: Hex; txHash: string; refunded: bigint }[]> {
    const now = await this.o.chain.now();
    const out: { channelId: Hex; txHash: string; refunded: bigint }[] = [];
    for (const ch of this.channels.values()) {
      if (ch.reclaimed || now < ch.expiry) continue;
      const on = await this.o.chain.readChannel(ch.channelId);
      if (!on || on.closed) {
        ch.reclaimed = true;
        continue;
      }
      const refunded = on.unitPrice * BigInt(on.maxUnits - on.claimedUnits);
      const { txHash } = await this.o.chain.reclaim(ch.channelId);
      ch.reclaimed = true;
      out.push({ channelId: ch.channelId, txHash, refunded });
      this.o.onEvent?.({ type: "reclaim", channelId: ch.channelId, txHash, refunded });
    }
    this.save();
    return out;
  }

  /** Deposits currently locked toward a seller (channels not reclaimed). */
  committedTo(seller: Address): bigint {
    let sum = 0n;
    for (const c of this.channels.values()) if (!c.reclaimed && sameAddress(c.seller, seller)) sum += BigInt(c.deposit);
    return sum;
  }

  private openedSince(t: number): bigint {
    let sum = 0n;
    for (const c of this.channels.values()) if (c.openedAt >= t) sum += BigInt(c.deposit);
    return sum;
  }

  private async channelFor(req: PaymentRequirements, units: number): Promise<ChannelState> {
    const chain = this.o.chain;
    const now = await chain.now();
    const margin = req.maxTimeoutSeconds + (this.o.expiryMarginSeconds ?? 180);
    for (const c of this.channels.values()) {
      if (
        !c.reclaimed &&
        c.network === req.network &&
        sameAddress(c.hub, req.extra.hub) &&
        sameAddress(c.seller, req.payTo) &&
        sameAddress(c.token, req.asset) &&
        c.unitPrice === req.extra.unitPrice &&
        c.index + units <= c.maxUnits &&
        c.expiry - now > margin
      ) return c;
    }
    return this.open(req, units, now);
  }

  private async open(req: PaymentRequirements, units: number, now: number): Promise<ChannelState> {
    const chain = this.o.chain;
    const unitPrice = BigInt(req.extra.unitPrice);
    let size = Math.max(this.o.unitsPerChannel ?? 1000, req.extra.minUnits ?? 0, units);
    const { maxDepositPerSeller, maxDepositPerDay } = this.o.budget ?? {};
    let room: bigint | undefined;
    if (maxDepositPerSeller !== undefined) room = maxDepositPerSeller - this.committedTo(req.payTo);
    if (maxDepositPerDay !== undefined) {
      const day = maxDepositPerDay - this.openedSince(Math.floor(Date.now() / 1000) - DAY);
      room = room === undefined || day < room ? day : room;
    }
    if (room !== undefined && unitPrice * BigInt(size) > room) {
      size = Number(room / unitPrice); // shrink the channel to what the budget allows
      if (size < units) throw new BudgetExceededError(`budget allows ${room} more to ${req.payTo}, a channel for this request needs ${unitPrice * BigInt(units)}`);
    }

    const seed = randomHex32();
    const salt = randomHex32();
    const tag = tagFor(chain, req.payTo, req.asset, salt);
    const hc = new HashChain(seed, tag, size);
    const expiry = now + (this.o.channelTtlSeconds ?? 3600);
    const { channelId, txHash } = await chain.open({ seller: req.payTo, token: req.asset, unitPrice, maxUnits: size, anchor: hc.anchor, expiry, salt });
    const deposit = unitPrice * BigInt(size);
    const ch: ChannelState = {
      channelId,
      network: req.network,
      hub: req.extra.hub,
      seller: req.payTo,
      token: req.asset,
      unitPrice: req.extra.unitPrice,
      maxUnits: size,
      expiry,
      tag,
      seed,
      salt,
      index: 0,
      deposit: deposit.toString(),
      openTx: txHash,
      openedAt: Math.floor(Date.now() / 1000),
      reclaimed: false,
      slices: [],
    };
    this.channels.set(channelId, ch);
    this.chains.set(channelId, hc);
    this.save();
    this.o.onEvent?.({ type: "open", channelId, seller: req.payTo, units: size, deposit, txHash });
    return ch;
  }

  private hashChain(ch: ChannelState): HashChain {
    let hc = this.chains.get(ch.channelId);
    if (!hc) this.chains.set(ch.channelId, (hc = new HashChain(ch.seed, ch.tag, ch.maxUnits)));
    return hc;
  }

  private save() {
    if (!this.o.statePath) return;
    fs.writeFileSync(this.o.statePath, JSON.stringify([...this.channels.values()], null, 2), { mode: 0o600 });
  }
}
