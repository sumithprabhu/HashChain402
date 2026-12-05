/**
 * What a hashchain402 seller publishes under its ENS name, and how it is read back.
 *
 * | Record                                   | Standard        | Value                                                   |
 * | ---------------------------------------- | --------------- | ------------------------------------------------------- |
 * | text `agent-endpoint[x402]`              | ENSIP-26        | URL of the paid endpoint (x402 over HTTP)                |
 * | text `agent-context`                     | ENSIP-26        | free text: what the agent sells                          |
 * | text `x402-schemes`                      | this package    | comma-separated x402 schemes accepted; has `hashchain`   |
 * | text `x402-hashchain-hub`                | this package    | CAIP-10 of the ChannelHub: `eip155:<chainId>:<hub>`      |
 * | data `payment-preference`                | ENSIP-31        | ERC-7930 list; an entry on the hub's chain = the token   |
 * | addr(coinType of the hub's chain)        | ENSIP-9/11/19   | payTo: the address channels are opened to                |
 *
 * ENSIP-26 lists `mcp`, `a2a` and `web` and allows further protocol values; `x402` is used
 * for an HTTP endpoint that answers 402 with x402 payment requirements. ENSIP-31 names the
 * asset and chain; the recipient is the name's address for that chain, as ENSIP-31 says
 * ("resolved separately for the selected chain"). The scheme and the ChannelHub have no
 * standard record, hence the two `x402-*` text keys.
 */
import { getAddress, isAddress, toCoinType, type Address, type Hex } from "viem";
import type { PaymentTerms, ResolvedSeller } from "@hashchain402/buyer";
import { decodeInteropList, encodeInteropList } from "./erc7930.ts";

export const EnsKeys = {
  endpoint: "agent-endpoint[x402]",
  context: "agent-context",
  schemes: "x402-schemes",
  hub: "x402-hashchain-hub",
  /** ENSIP-24 data record (ENSIP-31). */
  paymentPreference: "payment-preference",
} as const;

export const TEXT_KEYS = [EnsKeys.endpoint, EnsKeys.context, EnsKeys.schemes, EnsKeys.hub] as const;

/** What a seller publishes. */
export interface SellerRecord {
  endpoint: string;
  context?: string;
  /** Default ["hashchain"]. */
  schemes?: string[];
  terms: PaymentTerms;
}

/** Records to write: text records, ENSIP-24 data records, and ENSIP-9/11 addresses. */
export interface EncodedRecords {
  texts: Record<string, string>;
  data: Record<string, Hex>;
  addresses: { coinType: bigint; address: Address }[];
}

/** Everything read for one name, before validation. */
export interface RawRecords {
  texts: Partial<Record<string, string | null>>;
  paymentPreference: Hex | null;
  /** addr for the coinType of the hub's chain (or null if unset / not looked up). */
  payTo: Address | null;
}

export class EnsRecordError extends Error {
  constructor(
    readonly ensName: string,
    message: string,
  ) {
    super(`${ensName}: ${message}`);
    this.name = "EnsRecordError";
  }
}

const eip155 = (network: string) => {
  const m = /^eip155:(\d+)$/.exec(network);
  if (!m) throw new Error(`not an eip155 CAIP-2 network: ${network}`);
  return Number(m[1]);
};

/** CAIP-10 `eip155:<chainId>:<address>` → parts. */
export function parseCaip10(v: string): { network: string; chainId: number; address: Address } {
  const m = /^(eip155:(\d+)):(0x[0-9a-fA-F]{40})$/.exec(v.trim());
  if (!m) throw new Error(`not an eip155 CAIP-10 account id: ${v}`);
  return { network: m[1]!, chainId: Number(m[2]), address: getAddress(m[3]!) };
}

export function encodeSellerRecords(r: SellerRecord): EncodedRecords {
  const chainId = eip155(r.terms.network);
  const url = new URL(r.endpoint);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`endpoint must be http(s): ${r.endpoint}`);
  const schemes = r.schemes ?? ["hashchain"];
  const texts: Record<string, string> = {
    [EnsKeys.endpoint]: r.endpoint,
    [EnsKeys.schemes]: schemes.join(","),
    [EnsKeys.hub]: `${r.terms.network}:${getAddress(r.terms.hub)}`,
  };
  if (r.context) texts[EnsKeys.context] = r.context;
  return {
    texts,
    data: { [EnsKeys.paymentPreference]: encodeInteropList([{ chainId, address: getAddress(r.terms.asset) }]) },
    addresses: [{ coinType: toCoinType(chainId), address: getAddress(r.terms.payTo) }],
  };
}

/** The coinType whose address is the payTo, given the hub record (step 1 of a lookup). */
export function payToCoinType(name: string, hubText: string | null | undefined): bigint {
  if (!hubText) throw new EnsRecordError(name, `no ${EnsKeys.hub} text record`);
  return toCoinType(parseCaip10(hubText).chainId);
}

/** Validate what was read and build the seller. Throws EnsRecordError naming the bad record. */
export function decodeSellerRecords(name: string, raw: RawRecords): ResolvedSeller & { context?: string } {
  const t = (k: string) => raw.texts[k] ?? null;
  const endpoint = t(EnsKeys.endpoint);
  if (!endpoint) throw new EnsRecordError(name, `no ${EnsKeys.endpoint} text record`);
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new EnsRecordError(name, `${EnsKeys.endpoint} is not a URL: ${endpoint}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new EnsRecordError(name, `${EnsKeys.endpoint} must be http(s): ${endpoint}`);

  const schemes = (t(EnsKeys.schemes) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!schemes.includes("hashchain")) throw new EnsRecordError(name, `${EnsKeys.schemes} does not include hashchain (${schemes.join(",") || "unset"})`);

  const hubText = t(EnsKeys.hub);
  if (!hubText) throw new EnsRecordError(name, `no ${EnsKeys.hub} text record`);
  let hub: ReturnType<typeof parseCaip10>;
  try {
    hub = parseCaip10(hubText);
  } catch (e) {
    throw new EnsRecordError(name, `${EnsKeys.hub}: ${(e as Error).message}`);
  }

  if (!raw.paymentPreference || raw.paymentPreference === "0x") throw new EnsRecordError(name, `no ${EnsKeys.paymentPreference} data record (ENSIP-31)`);
  let prefs: ReturnType<typeof decodeInteropList>;
  try {
    prefs = decodeInteropList(raw.paymentPreference);
  } catch (e) {
    throw new EnsRecordError(name, `${EnsKeys.paymentPreference}: ${(e as Error).message}`);
  }
  const asset = prefs.find((p) => p.chainId === hub.chainId && p.address)?.address;
  if (!asset) throw new EnsRecordError(name, `${EnsKeys.paymentPreference} has no token on ${hub.network}, the hub's chain`);

  if (!raw.payTo || !isAddress(raw.payTo) || BigInt(raw.payTo) === 0n) throw new EnsRecordError(name, `no address for ${hub.network} (coinType ${toCoinType(hub.chainId)})`);

  const context = t(EnsKeys.context) ?? undefined;
  return {
    name,
    endpoint,
    schemes,
    terms: { network: hub.network, payTo: getAddress(raw.payTo), hub: hub.address, asset },
    ...(context ? { context } : {}),
  };
}
