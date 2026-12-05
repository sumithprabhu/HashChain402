/**
 * ERC-7930 interoperable addresses (v1), the entry format of ENSIP-31 `payment-preference`:
 *
 *   version (2 bytes, 0x0001) | chainType (2 bytes, 0x0000 = eip155) | chainRefLen (1) | chainRef
 *   | addrLen (1) | address
 *
 * A token is its contract address on a chain; a chain's native asset has addrLen 0.
 * Only eip155 entries are decoded; others are kept as `{ chainType, raw }`.
 */
import { getAddress, toHex, hexToBytes, type Address, type Hex } from "viem";

export interface InteropAddress {
  /** CAIP-2 namespace + reference, e.g. "eip155:1413695561". */
  network: string;
  chainId: number;
  /** Token contract, or undefined for the chain's native asset. */
  address?: Address;
}

const EIP155 = 0x0000;

function minimalBytes(n: number): number[] {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`bad chain id ${n}`);
  const out: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) out.unshift(v % 256);
  return out.length ? out : [0];
}

/** Encode one eip155 interoperable address. */
export function encodeInteropAddress(chainId: number, address?: Address): Hex {
  const ref = minimalBytes(chainId);
  const addr = address ? [...hexToBytes(address)] : [];
  return toHex(Uint8Array.from([0x00, 0x01, 0x00, 0x00, ref.length, ...ref, addr.length, ...addr]));
}

/** Concatenate entries (ENSIP-31 `payment-preference` value). */
export const encodeInteropList = (entries: { chainId: number; address?: Address }[]): Hex =>
  `0x${entries.map((e) => encodeInteropAddress(e.chainId, e.address).slice(2)).join("")}` as Hex;

/** Decode a concatenation of interoperable addresses. Non-eip155 entries are skipped. */
export function decodeInteropList(value: Hex): InteropAddress[] {
  const b = hexToBytes(value);
  const out: InteropAddress[] = [];
  let i = 0;
  const need = (n: number) => {
    if (i + n > b.length) throw new Error(`truncated ERC-7930 list at byte ${i}`);
  };
  while (i < b.length) {
    need(5);
    const version = (b[i]! << 8) | b[i + 1]!;
    if (version !== 1) throw new Error(`unsupported ERC-7930 version ${version}`);
    const chainType = (b[i + 2]! << 8) | b[i + 3]!;
    const refLen = b[i + 4]!;
    i += 5;
    need(refLen + 1);
    const ref = b.slice(i, i + refLen);
    i += refLen;
    const addrLen = b[i]!;
    i += 1;
    need(addrLen);
    const addr = b.slice(i, i + addrLen);
    i += addrLen;
    if (chainType !== EIP155) continue;
    if (addrLen !== 0 && addrLen !== 20) throw new Error(`eip155 address of ${addrLen} bytes`);
    let chainId = 0;
    for (const x of ref) chainId = chainId * 256 + x;
    out.push({ network: `eip155:${chainId}`, chainId, address: addrLen ? getAddress(toHex(addr)) : undefined });
  }
  return out;
}
