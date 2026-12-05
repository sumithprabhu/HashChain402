import type { ComponentType } from "react";
import BuyerGuide from "./buyer";
import Concepts from "./concepts";
import EnsDoc from "./ens";
import ContractsDoc from "./contracts";
import Introduction from "./introduction";
import PQVaultDoc from "./pqvault";
import ProtocolDoc from "./protocol";
import Quickstart from "./quickstart";
import SecurityDoc from "./security";
import SellerGuide from "./seller";
import TachiGuide from "./tachi";

export interface DocPage {
  /** "" for the docs index (/docs). */
  slug: string;
  title: string;
  description: string;
  group: "Getting started" | "Guides" | "Reference";
  Body: ComponentType;
}

export const DOCS: DocPage[] = [
  { slug: "", title: "Introduction", group: "Getting started", Body: Introduction, description: "What Hashchain402 is, why it exists, and what is in the SDK." },
  { slug: "quickstart", title: "Quickstart", group: "Getting started", Body: Quickstart, description: "Run the local demo, install the SDK and make a first paid call in memory." },
  { slug: "concepts", title: "Concepts", group: "Getting started", Body: Concepts, description: "Hash chain, channel, payment, claim, slice, grant and vault." },
  { slug: "seller", title: "Seller guide", group: "Guides", Body: SellerGuide, description: "The hashchain402() middleware, the channel store, the claim scheduler and chain adapters." },
  { slug: "buyer", title: "Agent guide", group: "Guides", Body: BuyerGuide, description: "paidFetch, budgets, funding sources, delegating a slice and reclaiming expired channels." },
  { slug: "ens", title: "ENS seller names", group: "Guides", Body: EnsDoc, description: "Publish a seller's endpoint and payment terms under an ENS name; agents pay by name and refuse a 402 that pays anyone else." },
  { slug: "pqvault", title: "PQVault", group: "Guides", Body: PQVaultDoc, description: "The owner's hash-based key tree, slips, grants, revoke, withdraw and limits." },
  { slug: "tachi", title: "Tachi guide", group: "Guides", Body: TachiGuide, description: "Fund keys, deploy the contracts and run Hashchain402 on Tachi Signet." },
  { slug: "contracts", title: "Contracts", group: "Reference", Body: ContractsDoc, description: "ChannelHub and PQVault functions, events and errors, with Tachi Signet addresses." },
  { slug: "protocol", title: "Protocol spec", group: "Reference", Body: ProtocolDoc, description: "The x402 hashchain scheme and its EVM binding, summarised." },
  { slug: "security", title: "Security & limitations", group: "Reference", Body: SecurityDoc, description: "Threat model, key custody, spending controls and known limitations." },
];

export const docHref = (slug: string) => (slug ? `/docs/${slug}` : "/docs");
export const findDoc = (slug: string) => DOCS.find((d) => d.slug === slug);
