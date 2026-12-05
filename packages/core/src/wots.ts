import { concat, encodeAbiParameters, encodePacked, keccak256, numberToHex, pad, type Address, type Hex } from "viem";

/** Mirrors contracts/src/WOTS.sol exactly (w = 16, 67 chains, keccak256). */
const W = 16;
const L1 = 64;
const L = 67;

function f(x: Hex, keyId: Hex, chain: number, stepIdx: number): Hex {
  return keccak256(concat([x, keyId, pad(numberToHex(chain), { size: 32 }), pad(numberToHex(stepIdx), { size: 32 })]));
}

export function digits(digest: Hex): number[] {
  const hex = digest.slice(2).padStart(64, "0");
  const d: number[] = [];
  let csum = 0;
  for (let i = 0; i < L1; i++) {
    const x = parseInt(hex[i]!, 16);
    d.push(x);
    csum += W - 1 - x;
  }
  d.push((csum >> 8) & 0xf, (csum >> 4) & 0xf, csum & 0xf);
  return d;
}

function secretAt(seed: Hex, keyId: Hex, chain: number): Hex {
  return keccak256(encodePacked(["string", "bytes32", "bytes32", "uint256"], ["WOTS-SK", seed, keyId, BigInt(chain)]));
}

export function wotsPublicKey(seed: Hex, keyId: Hex): Hex {
  const ends: Hex[] = [];
  for (let i = 0; i < L; i++) {
    let x = secretAt(seed, keyId, i);
    for (let s = 0; s < W - 1; s++) x = f(x, keyId, i, s);
    ends.push(x);
  }
  return keccak256(concat(ends));
}

export function wotsSign(seed: Hex, keyId: Hex, digest: Hex): Hex[] {
  const d = digits(digest);
  const sig: Hex[] = [];
  for (let i = 0; i < L; i++) {
    let x = secretAt(seed, keyId, i);
    for (let s = 0; s < d[i]!; s++) x = f(x, keyId, i, s);
    sig.push(x);
  }
  return sig;
}

export function wotsRecoverPk(digest: Hex, sig: Hex[], keyId: Hex): Hex {
  const d = digits(digest);
  const ends = sig.map((v, i) => {
    let x = v;
    for (let s = d[i]!; s < W - 1; s++) x = f(x, keyId, i, s);
    return x;
  });
  return keccak256(concat(ends));
}

// ------------------------------------------------------------------ owner key tree

/** PQVault.leafKeyId */
export function leafKeyId(vault: Address, index: number): Hex {
  return keccak256(encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "uint256" }], ["PQVault.Leaf", vault, BigInt(index)]));
}

const leafNode = (pk: Hex) => keccak256(concat(["0x00", pk]));
const innerNode = (a: Hex, b: Hex) => keccak256(concat(["0x01", a, b]));

/**
 * The owner's quantum-safe key: 2^height one-time WOTS keys under one Merkle root.
 * Leaf key ids depend on the vault address, so the vault address must be known first
 * (predict it from deployer + nonce).
 */
export class OwnerKeyTree {
  readonly levels: Hex[][];

  constructor(
    private readonly seed: Hex,
    readonly vault: Address,
    readonly height: number,
  ) {
    const leaves: Hex[] = [];
    for (let i = 0; i < 1 << height; i++) leaves.push(leafNode(wotsPublicKey(seed, leafKeyId(vault, i))));
    this.levels = [leaves];
    while (this.levels.at(-1)!.length > 1) {
      const lv = this.levels.at(-1)!;
      const next: Hex[] = [];
      for (let i = 0; i < lv.length; i += 2) next.push(innerNode(lv[i]!, lv[i + 1]!));
      this.levels.push(next);
    }
  }

  get root(): Hex {
    return this.levels.at(-1)![0]!;
  }

  proof(index: number): Hex[] {
    const p: Hex[] = [];
    for (let k = 0; k < this.height; k++) {
      p.push(this.levels[k]![(index >> k) ^ 1]!);
    }
    return p;
  }

  sign(index: number, digest: Hex): { sig: Hex[]; proof: Hex[] } {
    return { sig: wotsSign(this.seed, leafKeyId(this.vault, index), digest), proof: this.proof(index) };
  }
}

// ------------------------------------------------------------------ seller allow-list

/** Sorted-pair Merkle tree over keccak256(seller), matching PQVault._sellerAllowed. */
export function sellerTree(sellers: Address[]): { root: Hex; proof: (s: Address) => Hex[] } {
  const sortPair = (a: Hex, b: Hex) => (BigInt(a) < BigInt(b) ? keccak256(concat([a, b])) : keccak256(concat([b, a])));
  let level = sellers.map((s) => keccak256(s));
  const levels = [level];
  while (level.length > 1) {
    const next: Hex[] = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? sortPair(level[i]!, level[i + 1]!) : level[i]!);
    levels.push((level = next));
  }
  return {
    root: level[0]!,
    proof(s) {
      let idx = sellers.findIndex((x) => x.toLowerCase() === s.toLowerCase());
      if (idx < 0) return [];
      const p: Hex[] = [];
      for (let k = 0; k < levels.length - 1; k++) {
        const sib = idx ^ 1;
        if (sib < levels[k]!.length) p.push(levels[k]![sib]!);
        idx >>= 1;
      }
      return p;
    },
  };
}
