/**
 * Delegated budgets. A slice token carries the chain value at cumulative index `capIndex`;
 * its holder can pay any index in (fromIndex, capIndex] and nothing beyond, without a wallet
 * or the channel seed.
 */
import type { Address, Hex } from "viem";
import { slicePayment } from "@hashchain402/core";
import {
  HEADER_PAYMENT,
  HEADER_REQUIRED,
  HEADER_RESPONSE,
  KeyedMutex,
  X402_VERSION,
  decodeHeader,
  encodeHeader,
  pickHashchain,
  sameAddress,
  unitsFor,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentResponse,
} from "@hashchain402/protocol";

/** Serialisable (plain JSON) delegation token. */
export interface SliceToken {
  v: 1;
  scheme: "hashchain";
  network: string;
  hub: Address;
  asset: Address;
  payTo: Address;
  channelId: Hex;
  tag: Hex;
  unitPrice: string;
  /** Payments start at fromIndex + 1. */
  fromIndex: number;
  /** Highest cumulative index the holder can pay. */
  capIndex: number;
  /** Chain value at capIndex. */
  value: Hex;
  expiry: number;
}

export const encodeSliceToken = (t: SliceToken) => Buffer.from(JSON.stringify(t), "utf8").toString("base64url");
export const decodeSliceToken = (s: string) => JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as SliceToken;

export interface SliceClientEvent {
  type: "paid" | "exhausted" | "rejected";
  index?: number;
  error?: string;
}

/**
 * A sub-agent's client: pays from a slice, holds no keys. When the slice cannot cover a
 * request it returns the seller's 402 unchanged (it cannot produce the next preimage).
 */
export class SliceClient {
  readonly token: SliceToken;
  /** Cumulative index paid so far. */
  index: number;
  readonly responses: PaymentResponse[] = [];
  private readonly fetchImpl: typeof fetch;
  private readonly lock = new KeyedMutex();

  constructor(
    token: SliceToken | string,
    private readonly o: { fetch?: typeof fetch; onEvent?: (e: SliceClientEvent) => void } = {},
  ) {
    this.token = typeof token === "string" ? decodeSliceToken(token) : token;
    this.index = this.token.fromIndex;
    this.fetchImpl = o.fetch ?? fetch;
  }

  get remainingUnits() {
    return this.token.capIndex - this.index;
  }

  paidFetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> =>
    this.lock.run("slice", async () => {
      const t = this.token;
      const first = await this.fetchImpl(input instanceof Request ? input.clone() : input, init);
      const h = first.status === 402 ? first.headers.get(HEADER_REQUIRED) : null;
      if (!h) return first;
      const pr = decodeHeader<PaymentRequired>(h);
      const req = pickHashchain(pr, (r) => r.network === t.network && sameAddress(r.extra.hub, t.hub) && sameAddress(r.payTo, t.payTo) && sameAddress(r.asset, t.asset));
      if (!req) return first;
      const index = this.index + unitsFor(req);
      if (index > t.capIndex) {
        this.o.onEvent?.({ type: "exhausted", index });
        return first;
      }
      const preimage = slicePayment({ channelId: t.channelId, tag: t.tag, fromIndex: t.fromIndex, capIndex: t.capIndex, value: t.value }, index);
      this.index = index;
      const payment: PaymentPayload = { x402Version: X402_VERSION, resource: pr.resource, accepted: req, payload: { channelId: t.channelId, index, preimage } };
      const headers = new Headers(init?.headers);
      headers.set(HEADER_PAYMENT, encodeHeader(payment));
      const res = await this.fetchImpl(input instanceof Request ? input.clone() : input, { ...init, headers });
      const r = res.headers.get(HEADER_RESPONSE);
      if (r) {
        this.responses.push(decodeHeader<PaymentResponse>(r));
        this.o.onEvent?.({ type: "paid", index });
      } else {
        const e = res.headers.get(HEADER_REQUIRED);
        this.o.onEvent?.({ type: "rejected", index, error: e ? decodeHeader<PaymentRequired>(e).error : `HTTP ${res.status}` });
      }
      return res;
    });
}
