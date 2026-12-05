import { zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { channelHubAbi } from "./abi.ts";

/** A ChannelHub channel as stored on-chain (ChannelHub.channels getter). */
export interface OnchainChannel {
  channelId: Hex;
  buyer: Address;
  seller: Address;
  token: Address;
  unitPrice: bigint;
  maxUnits: number;
  claimedUnits: number;
  /** Unix seconds. Claims revert at or after this; the buyer may reclaim from then on. */
  expiry: number;
  tag: Hex;
  /** Last proven chain value (the anchor until the first claim). */
  tip: Hex;
  closed: boolean;
}

/** ChannelHub.MAX_STEPS_PER_CLAIM */
export const MAX_STEPS_PER_CLAIM = 4000;

/** Read one channel through viem; null if it does not exist. */
export async function readChannelViem(pub: PublicClient, hub: Address, channelId: Hex): Promise<OnchainChannel | null> {
  const [buyer, expiry, seller, maxUnits, token, claimedUnits, unitPrice, tag, tip, closed] = await pub.readContract({
    address: hub,
    abi: channelHubAbi,
    functionName: "channels",
    args: [channelId],
  });
  if (buyer === zeroAddress) return null;
  return {
    channelId,
    buyer,
    seller,
    token,
    unitPrice,
    maxUnits: Number(maxUnits),
    claimedUnits: Number(claimedUnits),
    expiry: Number(expiry),
    tag,
    tip,
    closed,
  };
}
