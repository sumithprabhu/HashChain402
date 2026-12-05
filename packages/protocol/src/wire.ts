/**
 * x402 v2 wire objects for the `hashchain` scheme (DESIGN.md section 7).
 *
 * Headers (x402 v2 names):
 *   PAYMENT-REQUIRED   seller → buyer on 402, base64(JSON PaymentRequired)
 *   PAYMENT-SIGNATURE  buyer → seller on the paid retry, base64(JSON PaymentPayload)
 *                      (keeps its standard name although it carries no signature)
 *   PAYMENT-RESPONSE   seller → buyer on success, base64(JSON PaymentResponse)
 */
import type { Address, Hex } from "viem";

export const X402_VERSION = 2;
export const SCHEME = "hashchain";
export const HASH_ID = "keccak256-tagged-v1";

export const HEADER_REQUIRED = "PAYMENT-REQUIRED";
export const HEADER_PAYMENT = "PAYMENT-SIGNATURE";
export const HEADER_RESPONSE = "PAYMENT-RESPONSE";

/** Error codes. The five scheme-specific ones are from DESIGN.md section 7; the generic ones are x402's own. */
export const Errors = {
  unknownChannel: "invalid_hashchain_evm_unknown_channel",
  badPreimage: "invalid_hashchain_evm_bad_preimage",
  insufficientUnits: "invalid_hashchain_evm_insufficient_units",
  channelExpiring: "invalid_hashchain_evm_channel_expiring",
  indexNotAdvancing: "invalid_hashchain_evm_index_not_advancing",
  invalidPayload: "invalid_payload",
  invalidScheme: "invalid_scheme",
  invalidNetwork: "invalid_network",
  invalidVersion: "invalid_x402_version",
} as const;
export type ErrorCode = (typeof Errors)[keyof typeof Errors];

export interface HashchainExtra {
  hub: Address;
  /** Token atomic units per chain step, decimal string. */
  unitPrice: string;
  /** Smallest channel (in units) the seller will accept being opened for it. */
  minUnits: number;
  hash: typeof HASH_ID;
  paymentFlow?: string;
}

export interface PaymentRequirements {
  scheme: typeof SCHEME;
  /** CAIP-2, e.g. "eip155:31337". */
  network: string;
  /** Price of this request in token atomic units, decimal string. A multiple of extra.unitPrice. */
  amount: string;
  asset: Address;
  payTo: Address;
  maxTimeoutSeconds: number;
  extra: HashchainExtra;
}

export interface ResourceInfo {
  url: string;
  description?: string;
  mimeType?: string;
}

export interface PaymentRequired {
  x402Version: number;
  error?: string;
  resource?: ResourceInfo;
  accepts: PaymentRequirements[];
}

export interface HashchainPayload {
  channelId: Hex;
  /** Cumulative number of units paid on this channel, including this payment. */
  index: number;
  /** Chain value at cumulative `index` (position maxUnits - index). */
  preimage: Hex;
}

export interface PaymentPayload {
  x402Version: number;
  resource?: ResourceInfo;
  accepted: PaymentRequirements;
  payload: HashchainPayload;
}

export interface PaymentResponse {
  success: boolean;
  network: string;
  channelId: Hex;
  index: number;
  /** Units still payable on the channel after this payment (maxUnits - index). */
  remainingUnits: number;
  /** Units the seller has already claimed on-chain. */
  claimedUnits: number;
}

export function encodeHeader(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

export function decodeHeader<T>(value: string): T {
  return JSON.parse(Buffer.from(value, "base64").toString("utf8")) as T;
}

export const caip2 = (chainId: number | bigint) => `eip155:${chainId}`;

export function chainIdFromCaip2(network: string): number {
  const m = /^eip155:(\d+)$/.exec(network);
  if (!m) throw new Error(`not an eip155 CAIP-2 network: ${network}`);
  return Number(m[1]);
}

/** Units a requirement costs: amount / unitPrice, rounded up. */
export function unitsFor(req: PaymentRequirements): number {
  const unit = BigInt(req.extra.unitPrice);
  const amount = BigInt(req.amount);
  return Number((amount + unit - 1n) / unit);
}

/** Pick the hashchain requirement from a 402, optionally filtered. */
export function pickHashchain(pr: PaymentRequired, filter?: (r: PaymentRequirements) => boolean): PaymentRequirements | undefined {
  return pr.accepts.find((r) => r.scheme === SCHEME && r.extra?.hash === HASH_ID && (!filter || filter(r)));
}

export const sameAddress = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
