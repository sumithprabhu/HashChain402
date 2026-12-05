/**
 * Tachi implementations of the seller's ChainAdapter and the buyer's BuyerChain.
 * Same contracts as every other chain; only transport and signing differ.
 */
import { zeroAddress, type Address, type Hex } from "viem";
import { channelIdOf, channelTag } from "@hashchain402/core";
import { channelHubAbi, mockUsdAbi, pqVaultAbi, type OnchainChannel } from "@hashchain402/protocol";
import { TACHI_SIGNET, type TachiAccount } from "./account.ts";

const ZERO32 = `0x${"00".repeat(32)}` as Hex;

export async function readChannelTachi(acct: TachiAccount, hub: Address, channelId: Hex): Promise<OnchainChannel | null> {
  const [buyer, expiry, seller, maxUnits, token, claimedUnits, unitPrice, tag, tip, closed] = await acct.read<
    readonly [Address, number, Address, bigint, Address, bigint, bigint, Hex, Hex, boolean]
  >(hub, channelHubAbi as never, "channels", [channelId]);
  if (buyer === zeroAddress) return null;
  return { channelId, buyer, seller, token, unitPrice, maxUnits: Number(maxUnits), claimedUnits: Number(claimedUnits), expiry: Number(expiry), tag, tip, closed };
}

/** Seller side (matches packages/seller ChainAdapter). */
export class TachiChainAdapter {
  constructor(
    private readonly acct: TachiAccount,
    private readonly hub: Address,
  ) {}
  readChannel(channelId: Hex) {
    return readChannelTachi(this.acct, this.hub, channelId);
  }
  async claim(channelId: Hex, preimage: Hex, steps: number) {
    const r = await this.acct.write(this.hub, channelHubAbi as never, "claim", [channelId, preimage, BigInt(steps)]);
    return { txHash: r.hash };
  }
  async close(channelId: Hex, preimage: Hex = ZERO32, steps = 0) {
    const r = await this.acct.write(this.hub, channelHubAbi as never, "close", [channelId, preimage, BigInt(steps)]);
    return { txHash: r.hash };
  }
  explorerTx(txHash: string) {
    return TACHI_SIGNET.explorerTx + txHash;
  }
}

interface OpenParams {
  seller: Address;
  token: Address;
  unitPrice: bigint;
  maxUnits: number;
  anchor: Hex;
  expiry: number;
  salt: Hex;
}

abstract class TachiBuyerBase {
  readonly chainId = TACHI_SIGNET.chainId;
  constructor(
    protected readonly acct: TachiAccount,
    readonly hub: Address,
  ) {}
  abstract get buyerAddress(): Address;
  readChannel(channelId: Hex) {
    return readChannelTachi(this.acct, this.hub, channelId);
  }
  /** Tachi exposes no block-timestamp read through the SDK client; wall clock is close enough for expiries in minutes. */
  async now() {
    return Math.floor(Date.now() / 1000);
  }
  protected idFor(p: OpenParams) {
    return channelIdOf(channelTag({ chainId: BigInt(this.chainId), hub: this.hub, buyer: this.buyerAddress, seller: p.seller, token: p.token, salt: p.salt }), p.anchor);
  }
}

/** The agent's own key is the channel's buyer. */
export class TachiDirectBuyerChain extends TachiBuyerBase {
  get buyerAddress() {
    return this.acct.address;
  }
  async open(p: OpenParams) {
    const deposit = p.unitPrice * BigInt(p.maxUnits);
    const allowance = await this.acct.read<bigint>(p.token, mockUsdAbi as never, "allowance", [this.acct.address, this.hub]);
    if (allowance < deposit) await this.acct.write(p.token, mockUsdAbi as never, "approve", [this.hub, 2n ** 256n - 1n]);
    const r = await this.acct.write(this.hub, channelHubAbi as never, "open", [p.seller, p.token, p.unitPrice, BigInt(p.maxUnits), p.anchor, p.expiry, p.salt]);
    return { channelId: this.idFor(p), txHash: r.hash };
  }
  async reclaim(channelId: Hex) {
    return { txHash: (await this.acct.write(this.hub, channelHubAbi as never, "reclaim", [channelId])).hash };
  }
}

/** The agent opens channels inside a PQVault grant; the vault is the buyer. */
export class TachiVaultBuyerChain extends TachiBuyerBase {
  constructor(
    acct: TachiAccount,
    hub: Address,
    readonly vault: Address,
    readonly token: Address,
    private readonly sellerProof: (seller: Address) => Hex[],
  ) {
    super(acct, hub);
  }
  get buyerAddress() {
    return this.vault;
  }
  async open(p: OpenParams) {
    const r = await this.acct.write(this.vault, pqVaultAbi as never, "openChannel", [p.seller, p.unitPrice, BigInt(p.maxUnits), p.anchor, p.expiry, p.salt, this.sellerProof(p.seller)]);
    return { channelId: this.idFor(p), txHash: r.hash };
  }
  async reclaim(channelId: Hex) {
    return { txHash: (await this.acct.write(this.vault, pqVaultAbi as never, "reclaim", [channelId])).hash };
  }
}
