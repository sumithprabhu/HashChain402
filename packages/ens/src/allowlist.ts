/**
 * Owner side: build a PQVault grant's seller allow-list from ENS names, so the grant the owner
 * signs names sellers a human can read ("riskdesk.hashchain402.eth"), and the Merkle root
 * commits to the addresses those names publish for the vault's chain.
 */
import type { Address, Hex } from "viem";
import { sellerTree } from "@hashchain402/core";
import type { NameResolver, PaymentTerms } from "@hashchain402/buyer";

export interface NamedSellerTree {
  root: Hex;
  proof: (seller: Address) => Hex[];
  /** Each name with the payment terms it resolved to, in input order. */
  sellers: { name: string; address: Address; terms: PaymentTerms }[];
  /** Address a name resolved to. */
  addressOf: (name: string) => Address | undefined;
}

/**
 * Resolve `names` to their payTo addresses and build `sellerTree` over them. With `expect`,
 * every name must settle on that network / hub / asset (the vault's), or this throws: a name
 * that settles elsewhere could not be paid through the vault anyway.
 */
export async function sellerTreeFromNames(
  resolver: NameResolver,
  names: string[],
  expect?: Partial<Pick<PaymentTerms, "network" | "hub" | "asset">>,
): Promise<NamedSellerTree> {
  const sellers = await Promise.all(
    names.map(async (name) => {
      const s = await resolver.resolveSeller(name);
      for (const k of ["network", "hub", "asset"] as const) {
        const want = expect?.[k];
        if (want !== undefined && want.toLowerCase() !== s.terms[k].toLowerCase()) {
          throw new Error(`${name} settles with ${k} ${s.terms[k]}, the vault uses ${want}`);
        }
      }
      return { name, address: s.terms.payTo, terms: s.terms };
    }),
  );
  const tree = sellerTree(sellers.map((s) => s.address));
  return { root: tree.root, proof: tree.proof, sellers, addressOf: (n) => sellers.find((s) => s.name === n)?.address };
}
