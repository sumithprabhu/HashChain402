// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title ChannelHub — hash-chain (PayWord-style) payment channels for x402 scheme `hashchain`
/// @notice A buyer locks `unitPrice * maxUnits` tokens and commits to the end (`anchor`) of a
///         hash chain. Each paid request reveals the next preimage off-chain. The seller claims
///         by submitting its latest preimage and the number of steps since the last claim.
///         No signature is ever verified for a payment: the only check is keccak256 preimages.
/// @dev    Chain step: H(x) = keccak256(abi.encodePacked(x, tag)), with a per-channel tag that
///         binds the chain to this hub, this chain id, buyer, seller, token and a salt.
contract ChannelHub {
    struct Channel {
        address buyer;
        uint40 expiry;        // seller must claim before this; buyer may reclaim after
        address seller;
        uint64 maxUnits;      // chain length n
        address token;
        uint64 claimedUnits;  // units already paid out
        uint128 unitPrice;    // token atomic units per chain step
        bytes32 tag;          // domain separator for the hash step
        bytes32 tip;          // last proven chain value; starts at the anchor
        bool closed;
    }

    /// @notice Upper bound on hash steps per claim, so a claim always fits Tachi's
    ///         1,000,000 gas per-transaction cap. Sellers claim incrementally.
    uint256 public constant MAX_STEPS_PER_CLAIM = 4000;

    mapping(bytes32 => Channel) public channels;

    event Opened(
        bytes32 indexed channelId,
        address indexed buyer,
        address indexed seller,
        address token,
        uint128 unitPrice,
        uint64 maxUnits,
        uint40 expiry,
        bytes32 anchor
    );
    event Claimed(bytes32 indexed channelId, uint64 steps, uint64 claimedUnits, uint256 amount, bytes32 tip);
    event Closed(bytes32 indexed channelId, uint256 refunded, bool byBuyer);

    error ChannelExists();
    error UnknownChannel();
    error ChannelClosed();
    error BadParams();
    error TooManySteps();
    error ExceedsDeposit();
    error BadPreimage();
    error NotSeller();
    error NotBuyer();
    error NotExpired();
    error Expired();
    error TransferFailed();

    // ---------------------------------------------------------------- views / helpers

    /// @notice Tag that every hash step of a channel is bound to. Buyers compute this
    ///         off-chain before generating the chain.
    function channelTag(address buyer, address seller, address token, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), buyer, seller, token, salt));
    }

    function channelIdOf(bytes32 tag, bytes32 anchor) public pure returns (bytes32) {
        return keccak256(abi.encode(tag, anchor));
    }

    /// @notice Hash `x` forward `steps` times under `tag`.
    function hashForward(bytes32 x, bytes32 tag, uint256 steps) public pure returns (bytes32) {
        assembly ("memory-safe") {
            let p := mload(0x40)
            mstore(add(p, 0x20), tag)
            for { let i := 0 } lt(i, steps) { i := add(i, 1) } {
                mstore(p, x)
                x := keccak256(p, 0x40)
            }
        }
        return x;
    }

    function remainingUnits(bytes32 channelId) external view returns (uint64) {
        Channel storage c = channels[channelId];
        return c.maxUnits - c.claimedUnits;
    }

    // ---------------------------------------------------------------- lifecycle

    /// @notice Open a channel. Caller is the buyer and must have approved this hub.
    function open(
        address seller,
        address token,
        uint128 unitPrice,
        uint64 maxUnits,
        bytes32 anchor,
        uint40 expiry,
        bytes32 salt
    ) external returns (bytes32 channelId) {
        if (seller == address(0) || token == address(0) || unitPrice == 0 || maxUnits == 0) revert BadParams();
        if (expiry <= block.timestamp) revert BadParams();

        bytes32 tag = channelTag(msg.sender, seller, token, salt);
        channelId = channelIdOf(tag, anchor);
        if (channels[channelId].buyer != address(0)) revert ChannelExists();

        channels[channelId] = Channel({
            buyer: msg.sender,
            expiry: expiry,
            seller: seller,
            maxUnits: maxUnits,
            token: token,
            claimedUnits: 0,
            unitPrice: unitPrice,
            tag: tag,
            tip: anchor,
            closed: false
        });

        uint256 deposit = uint256(unitPrice) * maxUnits;
        if (!IERC20(token).transferFrom(msg.sender, address(this), deposit)) revert TransferFailed();

        emit Opened(channelId, msg.sender, seller, token, unitPrice, maxUnits, expiry, anchor);
    }

    /// @notice Pay the seller for `steps` units. Permissionless: anyone may submit, but funds
    ///         always go to the channel's seller, so a preimage seen in the mempool is useless
    ///         to anyone else. `preimage` must hash forward `steps` times to the current tip.
    function claim(bytes32 channelId, bytes32 preimage, uint64 steps) public returns (uint256 amount) {
        Channel storage c = channels[channelId];
        if (c.buyer == address(0)) revert UnknownChannel();
        if (c.closed) revert ChannelClosed();
        if (block.timestamp >= c.expiry) revert Expired();
        if (steps == 0 || steps > MAX_STEPS_PER_CLAIM) revert TooManySteps();
        uint64 newClaimed = c.claimedUnits + steps;
        if (newClaimed > c.maxUnits) revert ExceedsDeposit();
        if (hashForward(preimage, c.tag, steps) != c.tip) revert BadPreimage();

        c.tip = preimage;
        c.claimedUnits = newClaimed;
        amount = uint256(c.unitPrice) * steps;
        if (!IERC20(c.token).transfer(c.seller, amount)) revert TransferFailed();

        emit Claimed(channelId, steps, newClaimed, amount, preimage);
    }

    /// @notice Seller finishes early: optional final claim, then refund the rest to the buyer.
    function close(bytes32 channelId, bytes32 preimage, uint64 steps) external {
        Channel storage c = channels[channelId];
        if (c.buyer == address(0)) revert UnknownChannel();
        if (msg.sender != c.seller) revert NotSeller();
        if (steps > 0) claim(channelId, preimage, steps);
        _close(channelId, c, false);
    }

    /// @notice Buyer recovers whatever was not claimed once the channel has expired.
    function reclaim(bytes32 channelId) external {
        Channel storage c = channels[channelId];
        if (c.buyer == address(0)) revert UnknownChannel();
        if (msg.sender != c.buyer) revert NotBuyer();
        if (block.timestamp < c.expiry) revert NotExpired();
        _close(channelId, c, true);
    }

    function _close(bytes32 channelId, Channel storage c, bool byBuyer) internal {
        if (c.closed) revert ChannelClosed();
        c.closed = true;
        uint256 refund = uint256(c.unitPrice) * (c.maxUnits - c.claimedUnits);
        if (refund > 0 && !IERC20(c.token).transfer(c.buyer, refund)) revert TransferFailed();
        emit Closed(channelId, refund, byBuyer);
    }
}
