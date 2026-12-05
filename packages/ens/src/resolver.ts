/**
 * Resolve hashchain402 sellers from ENS (works with ENSv2 names on Sepolia and mainnet: all
 * reads go through the chain's ENS Universal Resolver, which viem ≥ 2.35 configures).
 *
 *   const names = new EnsSellerResolver({ client: createPublicClient({ chain: sepolia, transport: http() }) });
 *   const buyer = new HashchainBuyer({ chain, names });
 *   await buyer.paidFetch("riskdesk.hashchain402.eth");
 */
import {
  decodeFunctionResult,
  encodeFunctionData,
  getChainContractAddress,
  parseAbi,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { getEnsAddress, getEnsText, namehash, normalize, packetToBytes } from "viem/ens";
import type { NameResolver, ResolvedSeller } from "@hashchain402/buyer";
import { EnsKeys, TEXT_KEYS, decodeSellerRecords, payToCoinType } from "./records.ts";

/** The three ENS reads a seller lookup needs. */
export interface EnsReader {
  text(name: string, key: string): Promise<string | null>;
  /** ENSIP-24 data record. */
  data(name: string, key: string): Promise<Hex | null>;
  addr(name: string, coinType: bigint): Promise<Address | null>;
}

const dataAbi = parseAbi(["function data(bytes32 node, string key) view returns (bytes)"]);
const urAbi = parseAbi([
  "function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)",
  "error ResolverNotFound(bytes name)",
  "error ResolverNotContract(bytes name, address resolver)",
  "error UnsupportedResolverProfile(bytes4 selector)",
  "error ResolverError(bytes errorData)",
]);
/** viem's local batch-gateway marker (CCIP-Read handled in-process). */
const LOCAL_BATCH_GATEWAY = "x-batch-gateway:true";

/** EnsReader over a viem PublicClient (its chain must have an ensUniversalResolver, or pass one). */
export function viemEnsReader(client: PublicClient, o: { universalResolver?: Address } = {}): EnsReader {
  const ur = () => o.universalResolver ?? getChainContractAddress({ chain: client.chain!, contract: "ensUniversalResolver" });
  return {
    text: (name, key) => getEnsText(client, { name, key, universalResolverAddress: o.universalResolver }),
    addr: (name, coinType) => getEnsAddress(client, { name, coinType, universalResolverAddress: o.universalResolver }),
    async data(name, key) {
      try {
        const [res] = await client.readContract({
          address: ur(),
          abi: urAbi,
          functionName: "resolveWithGateways",
          args: [toHex(packetToBytes(name)), encodeFunctionData({ abi: dataAbi, functionName: "data", args: [namehash(name), key] }), [LOCAL_BATCH_GATEWAY]],
        });
        if (res === "0x") return null;
        const v = decodeFunctionResult({ abi: dataAbi, functionName: "data", data: res });
        return v === "0x" ? null : v;
      } catch (e) {
        const msg = String((e as Error).message);
        if (/ResolverNotFound|ResolverNotContract|UnsupportedResolverProfile|ResolverError/.test(msg)) return null;
        throw e;
      }
    },
  };
}

export type EnsSeller = ResolvedSeller & { context?: string };

export interface EnsSellerResolverOptions {
  /** viem client for the chain the names live on (Sepolia or mainnet). */
  client?: PublicClient;
  /** Or any reader (tests, other transports). */
  reader?: EnsReader;
  /** Cache resolutions this long. Default 5 minutes; 0 disables. */
  ttlMs?: number;
  now?: () => number;
}

/** NameResolver over ENS records (see records.ts for the record layout). Caches with a TTL. */
export class EnsSellerResolver implements NameResolver {
  private readonly reader: EnsReader;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, { at: number; value: Promise<EnsSeller> }>();

  constructor(o: EnsSellerResolverOptions) {
    if (!o.reader && !o.client) throw new Error("EnsSellerResolver needs a client or a reader");
    this.reader = o.reader ?? viemEnsReader(o.client!);
    this.ttlMs = o.ttlMs ?? 5 * 60_000;
    this.now = o.now ?? Date.now;
  }

  resolveSeller(name: string): Promise<EnsSeller> {
    const key = normalize(name);
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    const value = this.lookup(key);
    if (this.ttlMs > 0) {
      this.cache.set(key, { at: this.now(), value });
      value.catch(() => this.cache.delete(key)); // never cache a failure
    }
    return value;
  }

  /** Drop cached resolutions (one name, or all). */
  invalidate(name?: string) {
    if (name) this.cache.delete(normalize(name));
    else this.cache.clear();
  }

  private async lookup(name: string): Promise<EnsSeller> {
    const [texts, paymentPreference] = await Promise.all([
      Promise.all(TEXT_KEYS.map(async (k) => [k, await this.reader.text(name, k)] as const)).then(Object.fromEntries) as Promise<Record<string, string | null>>,
      this.reader.data(name, EnsKeys.paymentPreference),
    ]);
    const payTo = texts[EnsKeys.hub] ? await this.reader.addr(name, payToCoinType(name, texts[EnsKeys.hub])) : null;
    return decodeSellerRecords(name, { texts, paymentPreference, payTo });
  }
}
