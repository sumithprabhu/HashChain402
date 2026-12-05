import { concat, encodeAbiParameters, keccak256, type Address, type Hex } from "viem";

/** One chain step, identical to ChannelHub: keccak256(abi.encodePacked(x, tag)). */
export function step(x: Hex, tag: Hex): Hex {
  return keccak256(concat([x, tag]));
}

export function hashForward(x: Hex, tag: Hex, steps: number): Hex {
  for (let i = 0; i < steps; i++) x = step(x, tag);
  return x;
}

/** ChannelHub.channelTag */
export function channelTag(p: {
  chainId: bigint;
  hub: Address;
  buyer: Address;
  seller: Address;
  token: Address;
  salt: Hex;
}): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "bytes32" }],
      [p.chainId, p.hub, p.buyer, p.seller, p.token, p.salt],
    ),
  );
}

/** ChannelHub.channelIdOf */
export function channelIdOf(tag: Hex, anchor: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [tag, anchor]));
}

/**
 * Buyer-side hash chain. Position 0 is the secret seed, position n is the public anchor.
 * Paying cumulative `units` reveals the value at position n - units.
 * Checkpoints every `every` positions keep any lookup under `every` hashes.
 */
export class HashChain {
  readonly anchor: Hex;
  private readonly checkpoints: Hex[] = [];

  constructor(
    private readonly seed: Hex,
    readonly tag: Hex,
    readonly length: number,
    private readonly every = 256,
  ) {
    let x = seed;
    for (let pos = 0; pos <= length; pos++) {
      if (pos % every === 0) this.checkpoints.push(x);
      if (pos < length) x = step(x, tag);
    }
    this.anchor = x;
  }

  /** Value at chain position `pos` (0 = seed, length = anchor). */
  at(pos: number): Hex {
    if (pos < 0 || pos > this.length) throw new RangeError(`position ${pos} outside 0..${this.length}`);
    const cp = Math.floor(pos / this.every);
    return hashForward(this.checkpoints[cp]!, this.tag, pos - cp * this.every);
  }

  /** Preimage that proves cumulative payment of `units`. */
  payment(units: number): Hex {
    if (units < 1 || units > this.length) throw new RangeError(`units ${units} outside 1..${this.length}`);
    return this.at(this.length - units);
  }
}

/**
 * Seller-side check: does `preimage` advance the channel from (lastIndex, lastValue) to `index`?
 * Cost is (index - lastIndex) hashes.
 */
export function verifyAdvance(p: { tag: Hex; lastIndex: number; lastValue: Hex; index: number; preimage: Hex; maxUnits: number }): boolean {
  if (!Number.isInteger(p.index) || p.index <= p.lastIndex || p.index > p.maxUnits) return false;
  return hashForward(p.preimage, p.tag, p.index - p.lastIndex).toLowerCase() === p.lastValue.toLowerCase();
}

/**
 * A delegated budget: whoever holds `value` (the chain value at cumulative `capIndex`)
 * can pay any cumulative index from `fromIndex + 1` up to `capIndex`, and nothing beyond.
 */
export interface Slice {
  channelId: Hex;
  tag: Hex;
  fromIndex: number;
  capIndex: number;
  value: Hex;
}

/** Payment value for cumulative `index`, computed by a slice holder without the seed. */
export function slicePayment(s: Slice, index: number): Hex {
  if (index <= s.fromIndex || index > s.capIndex) throw new RangeError(`index ${index} outside slice (${s.fromIndex}, ${s.capIndex}]`);
  return hashForward(s.value, s.tag, s.capIndex - index);
}
