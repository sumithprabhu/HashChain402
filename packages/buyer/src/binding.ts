/**
 * Payment binding: what a seller's name publishes about where it gets paid, checked against
 * the 402 it actually serves. A hijacked or impersonated endpoint can serve any 402 it likes;
 * a buyer holding the terms from the seller's name refuses to pay one that redirects funds.
 *
 * This module has no resolver of its own. `hashchain402/ens` implements `NameResolver` over
 * ENS; any other naming system can implement it too.
 */
import type { Address } from "viem";
import { HASH_ID, SCHEME, sameAddress, type PaymentRequirements } from "@hashchain402/protocol";

/** Where a seller is paid, as published under its name. */
export interface PaymentTerms {
  /** CAIP-2 network of the ChannelHub, e.g. "eip155:1413695561". */
  network: string;
  /** Address the seller is paid to (channel `seller`). */
  payTo: Address;
  /** ChannelHub the channel must live in. */
  hub: Address;
  /** Token the channel is denominated in. */
  asset: Address;
}

/** A seller name resolved to its paid endpoint and payment terms. */
export interface ResolvedSeller {
  name: string;
  /** Absolute URL of the paid endpoint. */
  endpoint: string;
  /** x402 schemes the seller accepts (must include "hashchain"). */
  schemes: string[];
  terms: PaymentTerms;
}

export interface NameResolver {
  resolveSeller(name: string): Promise<ResolvedSeller>;
}

export const BindingErrors = {
  payTo: "ens_payto_mismatch",
  network: "ens_network_mismatch",
  hub: "ens_hub_mismatch",
  asset: "ens_asset_mismatch",
  scheme: "ens_scheme_not_offered",
} as const;
export type BindingErrorCode = (typeof BindingErrors)[keyof typeof BindingErrors];

/** Thrown by `paidFetch` before any channel is opened or any preimage is revealed. */
export class PaymentBindingError extends Error {
  constructor(
    readonly code: BindingErrorCode,
    readonly sellerName: string | undefined,
    readonly expected: PaymentTerms,
    readonly offered: PaymentRequirements | undefined,
  ) {
    const field = (Object.keys(BindingErrors) as (keyof typeof BindingErrors)[]).find((k) => BindingErrors[k] === code)!;
    const want = field === "scheme" ? SCHEME : expected[field as keyof PaymentTerms];
    const got = !offered ? "nothing" : field === "scheme" ? "no hashchain requirement" : field === "hub" ? offered.extra.hub : offered[field as "payTo" | "network" | "asset"];
    super(`${code}: ${sellerName ?? "the expected terms"} publish ${field} ${want}, the server's 402 asks for ${got}; refusing to pay`);
    this.name = "PaymentBindingError";
  }
}

const isHashchain = (r: PaymentRequirements) => r.scheme === SCHEME && r.extra?.hash === HASH_ID;

/** First field (in order payTo, network, hub, asset) where `r` differs from `t`, or undefined. */
export function termsMismatch(r: PaymentRequirements, t: PaymentTerms): BindingErrorCode | undefined {
  if (!sameAddress(r.payTo, t.payTo)) return BindingErrors.payTo;
  if (r.network !== t.network) return BindingErrors.network;
  if (!sameAddress(r.extra?.hub, t.hub)) return BindingErrors.hub;
  if (!sameAddress(r.asset, t.asset)) return BindingErrors.asset;
  return undefined;
}

/**
 * The hashchain requirements in `accepts` that match `terms` exactly. Throws
 * `PaymentBindingError` when none does (code from the first hashchain requirement offered).
 */
export function requireBinding(accepts: PaymentRequirements[], terms: PaymentTerms, name?: string): PaymentRequirements[] {
  const offered = accepts.filter(isHashchain);
  const ok = offered.filter((r) => !termsMismatch(r, terms));
  if (ok.length) return ok;
  if (!offered.length) throw new PaymentBindingError(BindingErrors.scheme, name, terms, undefined);
  throw new PaymentBindingError(termsMismatch(offered[0]!, terms)!, name, terms, offered[0]);
}
