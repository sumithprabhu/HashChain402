/**
 * In-memory model of ChannelHub with the same checks and the same hashing (via @hashchain402/core).
 * For unit tests and offline development only; it moves no real funds.
 */
import { keccak256, toHex, type Address, type Hex } from "viem";
import { channelIdOf, channelTag, hashForward } from "@hashchain402/core";
import { MAX_STEPS_PER_CLAIM, type OnchainChannel } from "./channel.ts";

export class HubError extends Error {}

export class MemoryHub {
  readonly channels = new Map<string, OnchainChannel>();
  readonly balances = new Map<string, bigint>();
  readonly txs: { kind: string; channelId: Hex; hash: Hex }[] = [];
  /** Unix seconds; tests move it forward. */
  now = Math.floor(Date.now() / 1000);

  constructor(
    readonly address: Address = "0x00000000000000000000000000000000000000AB",
    readonly chainId = 31337,
  ) {}

  balanceOf(a: Address): bigint {
    return this.balances.get(a.toLowerCase()) ?? 0n;
  }
  private move(from: Address, to: Address, amt: bigint) {
    this.balances.set(from.toLowerCase(), this.balanceOf(from) - amt);
    this.balances.set(to.toLowerCase(), this.balanceOf(to) + amt);
  }
  private tx(kind: string, channelId: Hex): Hex {
    const hash = keccak256(toHex(`${kind}:${channelId}:${this.txs.length}`));
    this.txs.push({ kind, channelId, hash });
    return hash;
  }

  tagFor(buyer: Address, seller: Address, token: Address, salt: Hex): Hex {
    return channelTag({ chainId: BigInt(this.chainId), hub: this.address, buyer, seller, token, salt });
  }

  open(
    buyer: Address,
    p: { seller: Address; token: Address; unitPrice: bigint; maxUnits: number; anchor: Hex; expiry: number; salt: Hex },
  ): { channelId: Hex; txHash: Hex } {
    if (p.unitPrice <= 0n || p.maxUnits <= 0 || p.expiry <= this.now) throw new HubError("BadParams");
    const tag = this.tagFor(buyer, p.seller, p.token, p.salt);
    const channelId = channelIdOf(tag, p.anchor);
    if (this.channels.has(channelId)) throw new HubError("ChannelExists");
    const deposit = p.unitPrice * BigInt(p.maxUnits);
    if (this.balanceOf(buyer) < deposit) throw new HubError("balance");
    this.move(buyer, this.address, deposit);
    this.channels.set(channelId, {
      channelId,
      buyer,
      seller: p.seller,
      token: p.token,
      unitPrice: p.unitPrice,
      maxUnits: p.maxUnits,
      claimedUnits: 0,
      expiry: p.expiry,
      tag,
      tip: p.anchor,
      closed: false,
    });
    return { channelId, txHash: this.tx("open", channelId) };
  }

  read(channelId: Hex): OnchainChannel | null {
    const c = this.channels.get(channelId);
    return c ? { ...c } : null;
  }

  claim(channelId: Hex, preimage: Hex, steps: number): { txHash: Hex } {
    const c = this.channels.get(channelId);
    if (!c) throw new HubError("UnknownChannel");
    if (c.closed) throw new HubError("ChannelClosed");
    if (this.now >= c.expiry) throw new HubError("Expired");
    if (steps === 0 || steps > MAX_STEPS_PER_CLAIM) throw new HubError("TooManySteps");
    if (c.claimedUnits + steps > c.maxUnits) throw new HubError("ExceedsDeposit");
    if (hashForward(preimage, c.tag, steps).toLowerCase() !== c.tip.toLowerCase()) throw new HubError("BadPreimage");
    c.tip = preimage;
    c.claimedUnits += steps;
    this.move(this.address, c.seller, c.unitPrice * BigInt(steps));
    return { txHash: this.tx("claim", channelId) };
  }

  close(caller: Address, channelId: Hex, preimage: Hex, steps: number): { txHash: Hex } {
    const c = this.channels.get(channelId);
    if (!c) throw new HubError("UnknownChannel");
    if (caller.toLowerCase() !== c.seller.toLowerCase()) throw new HubError("NotSeller");
    if (steps > 0) this.claim(channelId, preimage, steps);
    this.finish(c);
    return { txHash: this.tx("close", channelId) };
  }

  reclaim(caller: Address, channelId: Hex): { txHash: Hex } {
    const c = this.channels.get(channelId);
    if (!c) throw new HubError("UnknownChannel");
    if (caller.toLowerCase() !== c.buyer.toLowerCase()) throw new HubError("NotBuyer");
    if (this.now < c.expiry) throw new HubError("NotExpired");
    this.finish(c);
    return { txHash: this.tx("reclaim", channelId) };
  }

  private finish(c: OnchainChannel) {
    if (c.closed) throw new HubError("ChannelClosed");
    c.closed = true;
    this.move(this.address, c.buyer, c.unitPrice * BigInt(c.maxUnits - c.claimedUnits));
  }
}
