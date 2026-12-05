/**
 * hashchain402(): Hono middleware for the x402 v2 `hashchain` scheme (DESIGN.md section 7).
 *
 *   app.get("/signal", hashchain402({ adapter, store, network, hub, asset, payTo, unitPrice }), handler)
 *
 * Unpaid request  → 402, PAYMENT-REQUIRED: base64(JSON PaymentRequired).
 * Paid request    → PAYMENT-SIGNATURE: base64(JSON PaymentPayload) is verified in the order of
 *                   section 7, the new (index, preimage) is written to SQLite, then the handler
 *                   runs and PAYMENT-RESPONSE is set on its response.
 * Payments on one channel are serialised (one in flight per channel).
 */
import type { Context, MiddlewareHandler } from "hono";
import type { Address, Hex } from "viem";
import { verifyAdvance } from "@hashchain402/core";
import {
  Errors,
  HASH_ID,
  HEADER_PAYMENT,
  HEADER_REQUIRED,
  HEADER_RESPONSE,
  MAX_STEPS_PER_CLAIM,
  SCHEME,
  X402_VERSION,
  decodeHeader,
  encodeHeader,
  sameAddress,
  type ErrorCode,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirements,
  type PaymentResponse,
} from "@hashchain402/protocol";
import type { ChainAdapter } from "./adapter.ts";
import { KeyedMutex } from "@hashchain402/protocol";
import type { ClaimScheduler } from "./scheduler.ts";
import type { ChannelRow, ChannelStore } from "./store.ts";

export interface Hashchain402Options {
  adapter: ChainAdapter;
  store: ChannelStore;
  /** CAIP-2 network, e.g. "eip155:31337". */
  network: string;
  hub: Address;
  /** ERC-20 the channel must be denominated in. */
  asset: Address;
  /** Seller address: channels must name it as seller. */
  payTo: Address;
  /** Token atomic units per chain step. */
  unitPrice: bigint;
  /** Units charged per request (fixed, or computed per request). Default 1. */
  units?: number | ((c: Context) => number);
  /** Smallest channel the seller advertises it will accept being opened (advisory). Default 100. */
  minUnits?: number;
  maxTimeoutSeconds?: number;
  /** Extra time, beyond maxTimeoutSeconds, a channel must have before expiry so the seller can still claim. Default 120. */
  expiryMarginSeconds?: number;
  /** Re-read the channel from chain when the cached copy is older than this. Default 30 000 ms. */
  cacheTtlMs?: number;
  /** Largest single advance accepted (bounds hashing work per request). Default MAX_STEPS_PER_CLAIM. */
  maxStepsPerPayment?: number;
  scheduler?: ClaimScheduler;
  description?: string;
  mimeType?: string;
  /** Unix seconds; default wall clock. */
  now?: () => number;
}

class Reject extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

export function hashchain402(opts: Hashchain402Options): MiddlewareHandler {
  const lock = new KeyedMutex();
  const nowSec = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const maxTimeoutSeconds = opts.maxTimeoutSeconds ?? 60;
  const expiryMargin = opts.expiryMarginSeconds ?? 120;
  const cacheTtlMs = opts.cacheTtlMs ?? 30_000;
  const maxSteps = opts.maxStepsPerPayment ?? MAX_STEPS_PER_CLAIM;

  const requirements = (c: Context): PaymentRequirements => {
    const units = typeof opts.units === "function" ? opts.units(c) : (opts.units ?? 1);
    return {
      scheme: SCHEME,
      network: opts.network,
      amount: (opts.unitPrice * BigInt(units)).toString(),
      asset: opts.asset,
      payTo: opts.payTo,
      maxTimeoutSeconds,
      extra: { hub: opts.hub, unitPrice: opts.unitPrice.toString(), minUnits: opts.minUnits ?? 100, hash: HASH_ID, paymentFlow: "authorization" },
    };
  };

  const paymentRequired = (c: Context, req: PaymentRequirements, error?: Reject) => {
    const body: PaymentRequired = {
      x402Version: X402_VERSION,
      ...(error ? { error: error.code } : {}),
      resource: { url: c.req.url, description: opts.description, mimeType: opts.mimeType },
      accepts: [req],
    };
    c.header(HEADER_REQUIRED, encodeHeader(body));
    return c.json({ ...body, ...(error ? { message: error.message } : {}) }, 402);
  };

  /** Section 7 steps 1-5. Returns the channel row the payment advances. */
  async function verify(req: PaymentRequirements, p: PaymentPayload["payload"]): Promise<ChannelRow> {
    // 1. load (cached; refresh from chain on first sight or when stale)
    let row = opts.store.get(p.channelId);
    if (!row || Date.now() - row.refreshedAt > cacheTtlMs) {
      const ch = await opts.adapter.readChannel(p.channelId);
      if (!ch) throw new Reject(Errors.unknownChannel, "channel does not exist on the hub");
      row = opts.store.syncFromChain(ch, Date.now());
    }
    // 2. right seller and token, open, not about to expire
    if (!sameAddress(row.seller, opts.payTo) || !sameAddress(row.token, opts.asset)) {
      throw new Reject(Errors.unknownChannel, "channel is not payable to this seller in this asset");
    }
    if (row.closed) throw new Reject(Errors.unknownChannel, "channel is closed");
    if (row.expiry - nowSec() < maxTimeoutSeconds + expiryMargin) {
      throw new Reject(Errors.channelExpiring, `channel expires at ${row.expiry}, too soon to accept payment`);
    }
    // 3. index advances and pays at least `amount`
    if (p.index <= row.lastIndex) throw new Reject(Errors.indexNotAdvancing, `index ${p.index} <= last accepted ${row.lastIndex}`);
    const paid = BigInt(p.index - row.lastIndex) * row.unitPrice;
    if (paid < BigInt(req.amount)) throw new Reject(Errors.insufficientUnits, `advance pays ${paid}, request costs ${req.amount}`);
    // 4. within the deposit
    if (p.index > row.maxUnits) throw new Reject(Errors.insufficientUnits, `index ${p.index} beyond channel size ${row.maxUnits}`);
    if (p.index - row.lastIndex > maxSteps) throw new Reject(Errors.invalidPayload, `advance of ${p.index - row.lastIndex} exceeds ${maxSteps} steps`);
    // 5. preimage hashes forward to the stored last value
    if (!verifyAdvance({ tag: row.tag, lastIndex: row.lastIndex, lastValue: row.lastValue, index: p.index, preimage: p.preimage, maxUnits: row.maxUnits })) {
      throw new Reject(Errors.badPreimage, `preimage does not hash to the last accepted value in ${p.index - row.lastIndex} steps`);
    }
    return row;
  }

  return async (c, next) => {
    const req = requirements(c);
    const header = c.req.header(HEADER_PAYMENT);
    if (!header) return paymentRequired(c, req);

    let pp: PaymentPayload;
    try {
      pp = decodeHeader<PaymentPayload>(header);
      const p = pp.payload;
      if (!p || typeof p.channelId !== "string" || !HEX32.test(p.channelId) || typeof p.preimage !== "string" || !HEX32.test(p.preimage) || !Number.isSafeInteger(p.index) || p.index < 1) {
        throw new Reject(Errors.invalidPayload, "payload must be { channelId: bytes32, index: positive integer, preimage: bytes32 }");
      }
      if (pp.x402Version !== X402_VERSION) throw new Reject(Errors.invalidVersion, `x402Version must be ${X402_VERSION}`);
      if (pp.accepted?.scheme !== SCHEME) throw new Reject(Errors.invalidScheme, `scheme must be ${SCHEME}`);
      if (pp.accepted.network !== opts.network) throw new Reject(Errors.invalidNetwork, `network must be ${opts.network}`);
      if (pp.accepted.extra?.hub && !sameAddress(pp.accepted.extra.hub, opts.hub)) throw new Reject(Errors.unknownChannel, "channel is on a different hub");
    } catch (e) {
      return paymentRequired(c, req, e instanceof Reject ? e : new Reject(Errors.invalidPayload, "PAYMENT-SIGNATURE is not base64 JSON"));
    }

    const p = { ...pp.payload, channelId: pp.payload.channelId.toLowerCase() as Hex };
    return lock.run(p.channelId, async () => {
      let row: ChannelRow;
      try {
        row = await verify(req, p);
      } catch (e) {
        if (e instanceof Reject) return paymentRequired(c, req, e);
        throw e;
      }
      // 6. persist durably, then serve
      if (!opts.store.recordPayment(p.channelId, p.index, p.preimage)) {
        return paymentRequired(c, req, new Reject(Errors.indexNotAdvancing, "index already used"));
      }
      opts.scheduler?.notify(p.channelId);
      await next();
      const after = opts.store.get(p.channelId) ?? row;
      const resp: PaymentResponse = {
        success: true,
        network: opts.network,
        channelId: p.channelId,
        index: p.index,
        remainingUnits: row.maxUnits - p.index,
        claimedUnits: after.claimedIndex,
      };
      c.header(HEADER_RESPONSE, encodeHeader(resp));
    });
  };
}
