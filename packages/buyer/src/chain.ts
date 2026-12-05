/**
 * How the buyer opens and reclaims channels. Two viem implementations:
 *  - DirectBuyerChain: the wallet is the channel's buyer; approves the hub and calls ChannelHub.open.
 *  - VaultBuyerChain:  the agent key calls PQVault.openChannel inside an owner grant; the vault is
 *                      the channel's buyer, so refunds go back to the vault.
 * Plus MemoryBuyerChain over a MemoryHub for tests.
 */
import { maxUint256, type Account, type Address, type Chain, type Hex, type PublicClient, type Transport, type WalletClient } from "viem";
import { channelIdOf, channelTag } from "@hashchain402/core";
import { channelHubAbi, mockUsdAbi, pqVaultAbi, readChannelViem, type MemoryHub, type OnchainChannel } from "@hashchain402/protocol";

export interface OpenParams {
  seller: Address;
  token: Address;
  unitPrice: bigint;
  maxUnits: number;
  anchor: Hex;
  /** Unix seconds. */
  expiry: number;
  salt: Hex;
}

export interface BuyerChain {
  readonly chainId: number;
  readonly hub: Address;
  /** Address ChannelHub records as the buyer (wallet or vault). Part of every channel tag. */
  readonly buyerAddress: Address;
  /** If set, the only token this funding source can open channels in. */
  readonly token?: Address;
  open(p: OpenParams): Promise<{ channelId: Hex; txHash: string }>;
  reclaim(channelId: Hex): Promise<{ txHash: string }>;
  readChannel(channelId: Hex): Promise<OnchainChannel | null>;
  /** Chain time, unix seconds. */
  now(): Promise<number>;
}

export function tagFor(chain: BuyerChain, seller: Address, token: Address, salt: Hex): Hex {
  return channelTag({ chainId: BigInt(chain.chainId), hub: chain.hub, buyer: chain.buyerAddress, seller, token, salt });
}

type Wallet = WalletClient<Transport, Chain, Account>;

abstract class ViemBase {
  constructor(
    protected readonly pub: PublicClient,
    protected readonly wallet: Wallet,
    readonly hub: Address,
  ) {}
  get chainId() {
    return this.wallet.chain.id;
  }
  readChannel(channelId: Hex) {
    return readChannelViem(this.pub, this.hub, channelId);
  }
  async now() {
    return Number((await this.pub.getBlock()).timestamp);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  protected async send(address: Address, abi: any, functionName: string, args: readonly unknown[]): Promise<Hex> {
    const { request } = await this.pub.simulateContract({ account: this.wallet.account, address, abi, functionName, args });
    const hash = await this.wallet.writeContract(request);
    const r = await this.pub.waitForTransactionReceipt({ hash });
    if (r.status !== "success") throw new Error(`${functionName} reverted in ${hash}`);
    return hash;
  }
}

export class DirectBuyerChain extends ViemBase implements BuyerChain {
  constructor(o: { publicClient: PublicClient; walletClient: Wallet; hub: Address }) {
    super(o.publicClient, o.walletClient, o.hub);
  }
  get buyerAddress() {
    return this.wallet.account.address;
  }
  async open(p: OpenParams) {
    const deposit = p.unitPrice * BigInt(p.maxUnits);
    const allowance = await this.pub.readContract({ address: p.token, abi: mockUsdAbi, functionName: "allowance", args: [this.buyerAddress, this.hub] });
    if (allowance < deposit) await this.send(p.token, mockUsdAbi, "approve", [this.hub, maxUint256]);
    const txHash = await this.send(this.hub, channelHubAbi, "open", [p.seller, p.token, p.unitPrice, BigInt(p.maxUnits), p.anchor, p.expiry, p.salt]);
    return { channelId: channelIdOf(tagFor(this, p.seller, p.token, p.salt), p.anchor), txHash };
  }
  async reclaim(channelId: Hex) {
    return { txHash: await this.send(this.hub, channelHubAbi, "reclaim", [channelId]) };
  }
}

export class VaultBuyerChain extends ViemBase implements BuyerChain {
  readonly vault: Address;
  readonly token: Address;
  private readonly sellerProof: (seller: Address) => Hex[];
  constructor(o: {
    publicClient: PublicClient;
    /** The agent's wallet: the address the owner's grant names. */
    walletClient: Wallet;
    hub: Address;
    vault: Address;
    /** The vault's token (PQVault.token). */
    token: Address;
    /** Merkle proof that a seller is in the grant's allow-list (core's sellerTree(...).proof). */
    sellerProof: (seller: Address) => Hex[];
  }) {
    super(o.publicClient, o.walletClient, o.hub);
    this.vault = o.vault;
    this.token = o.token;
    this.sellerProof = o.sellerProof;
  }
  get buyerAddress() {
    return this.vault;
  }
  async open(p: OpenParams) {
    const txHash = await this.send(this.vault, pqVaultAbi, "openChannel", [p.seller, p.unitPrice, BigInt(p.maxUnits), p.anchor, p.expiry, p.salt, this.sellerProof(p.seller)]);
    return { channelId: channelIdOf(tagFor(this, p.seller, p.token, p.salt), p.anchor), txHash };
  }
  /** PQVault.reclaim: refund lands in the vault and is credited back to the agent's grant. */
  async reclaim(channelId: Hex) {
    return { txHash: await this.send(this.vault, pqVaultAbi, "reclaim", [channelId]) };
  }
}

export class MemoryBuyerChain implements BuyerChain {
  constructor(
    readonly mem: MemoryHub,
    readonly buyerAddress: Address,
    readonly token?: Address,
  ) {}
  get chainId() {
    return this.mem.chainId;
  }
  get hub() {
    return this.mem.address;
  }
  async open(p: OpenParams) {
    return this.mem.open(this.buyerAddress, p);
  }
  async reclaim(channelId: Hex) {
    return this.mem.reclaim(this.buyerAddress, channelId);
  }
  async readChannel(channelId: Hex) {
    return this.mem.read(channelId);
  }
  async now() {
    return this.mem.now;
  }
}
