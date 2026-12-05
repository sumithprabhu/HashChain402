// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {WOTS} from "./WOTS.sol";
import {ChannelHub} from "./ChannelHub.sol";

interface IERC20Like {
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @title PQVault — funds an agent's payment channels under a quantum-safe owner key
/// @notice The owner key is a Merkle tree of 2^h one-time WOTS keys; only the root is stored.
///         Every owner decision (grant an agent a budget, revoke it, withdraw funds) is a
///         "slip" signed with one unused leaf. The agent's ordinary key can then only open
///         channels inside that grant: to allow-listed sellers, within budget, before expiry,
///         and always with this vault as the buyer, so refunds come back here.
///         A stolen or quantum-broken agent key can at worst spend the granted budget on
///         sellers the owner approved; it cannot redirect funds.
contract PQVault {
    enum Kind {
        Grant,
        Revoke,
        Withdraw
    }

    struct Slip {
        Kind kind;
        address agent;        // Grant/Revoke: the agent; Withdraw: recipient
        uint256 amount;       // Grant: budget; Withdraw: amount
        uint40 expiry;        // every slip: deadline to execute it; Grant: also last moment the agent may use it
        bytes32 sellerRoot;   // Grant: Merkle root of allowed seller addresses
        uint32 leafIndex;     // which one-time key signed this slip
    }

    struct Grant {
        uint256 budget;       // remaining
        uint40 expiry;
        bytes32 sellerRoot;
    }

    bytes32 public immutable ownerRoot;
    uint8 public immutable treeHeight;
    ChannelHub public immutable hub;
    IERC20Like public immutable token;

    mapping(uint256 => uint256) private spentBitmap;
    mapping(address => Grant) public grants;
    mapping(bytes32 => address) public channelAgent; // channelId => agent that opened it

    event SlipExecuted(uint32 indexed leafIndex, Kind kind, address indexed agent, uint256 amount);
    event ChannelOpened(bytes32 indexed channelId, address indexed agent, address indexed seller, uint256 deposit);

    error LeafSpent();
    error LeafOutOfRange();
    error BadSignature();
    error BadMerkleProof();
    error NoGrant();
    error GrantExpired();
    error OverBudget();
    error SellerNotAllowed();
    error SlipExpired();
    error ChannelOutlivesGrant();
    error TransferFailed();

    constructor(bytes32 _ownerRoot, uint8 _treeHeight, ChannelHub _hub, IERC20Like _token) {
        ownerRoot = _ownerRoot;
        treeHeight = _treeHeight;
        hub = _hub;
        token = _token;
        _token.approve(address(_hub), type(uint256).max);
    }

    // ------------------------------------------------------------ owner (hash-based) path

    /// @notice Digest a slip is signed over. Bound to chain, vault and the leaf used.
    function slipDigest(Slip calldata s) public view returns (bytes32) {
        return keccak256(abi.encode("PQVault.Slip.v1", block.chainid, address(this), s));
    }

    /// @notice keyId used inside WOTS hashing for leaf `i` (domain separation per leaf).
    function leafKeyId(uint256 i) public view returns (bytes32) {
        return keccak256(abi.encode("PQVault.Leaf", address(this), i));
    }

    function isLeafSpent(uint256 i) public view returns (bool) {
        return spentBitmap[i >> 8] & (1 << (i & 0xff)) != 0;
    }

    /// @notice Execute an owner decision. Anyone may relay it; only the signature matters.
    function execute(Slip calldata s, bytes32[67] calldata sig, bytes32[] calldata proof) external {
        uint256 i = s.leafIndex;
        if (i >= (uint256(1) << treeHeight)) revert LeafOutOfRange();
        if (isLeafSpent(i)) revert LeafSpent();
        if (block.timestamp > s.expiry) revert SlipExpired(); // a leaked, unexecuted slip goes stale

        bytes32 pk = WOTS.recoverPk(slipDigest(s), sig, leafKeyId(i));
        if (!_verifyLeaf(pk, i, proof)) revert BadSignature();
        spentBitmap[i >> 8] |= 1 << (i & 0xff);

        if (s.kind == Kind.Grant) {
            grants[s.agent] = Grant({budget: s.amount, expiry: s.expiry, sellerRoot: s.sellerRoot});
        } else if (s.kind == Kind.Revoke) {
            delete grants[s.agent];
        } else {
            if (!token.transfer(s.agent, s.amount)) revert TransferFailed();
        }
        emit SlipExecuted(s.leafIndex, s.kind, s.agent, s.amount);
    }

    function _verifyLeaf(bytes32 leafPk, uint256 index, bytes32[] calldata proof) internal view returns (bool) {
        if (proof.length != treeHeight) revert BadMerkleProof();
        bytes32 node = keccak256(abi.encodePacked(bytes1(0x00), leafPk));
        for (uint256 k; k < proof.length; k++) {
            node = (index >> k) & 1 == 0
                ? keccak256(abi.encodePacked(bytes1(0x01), node, proof[k]))
                : keccak256(abi.encodePacked(bytes1(0x01), proof[k], node));
        }
        return node == ownerRoot;
    }

    // ------------------------------------------------------------ agent path (bounded by grant)

    /// @notice Agent opens a hash-chain channel funded by the vault, inside its grant.
    function openChannel(
        address seller,
        uint128 unitPrice,
        uint64 maxUnits,
        bytes32 anchor,
        uint40 expiry,
        bytes32 salt,
        bytes32[] calldata sellerProof
    ) external returns (bytes32 channelId) {
        Grant storage g = grants[msg.sender];
        if (g.expiry == 0) revert NoGrant();
        if (block.timestamp > g.expiry) revert GrantExpired();
        if (expiry > g.expiry) revert ChannelOutlivesGrant(); // budget cannot be parked past the grant
        if (!_sellerAllowed(g.sellerRoot, seller, sellerProof)) revert SellerNotAllowed();
        uint256 deposit = uint256(unitPrice) * maxUnits;
        if (deposit > g.budget) revert OverBudget();
        g.budget -= deposit;

        channelId = hub.open(seller, address(token), unitPrice, maxUnits, anchor, expiry, salt);
        channelAgent[channelId] = msg.sender;
        emit ChannelOpened(channelId, msg.sender, seller, deposit);
    }

    /// @notice Pull back the unspent part of an expired channel. Anyone may trigger it; the
    ///         refund lands in the vault (the channel's buyer) and is credited back to the
    ///         agent's remaining budget if its grant is still live.
    function reclaim(bytes32 channelId) external {
        uint256 beforeBal = _balance();
        hub.reclaim(channelId);
        uint256 refunded = _balance() - beforeBal;
        Grant storage g = grants[channelAgent[channelId]];
        if (g.expiry != 0 && block.timestamp <= g.expiry) g.budget += refunded;
    }

    function _sellerAllowed(bytes32 root, address seller, bytes32[] calldata proof) internal pure returns (bool) {
        bytes32 node = keccak256(abi.encodePacked(seller));
        for (uint256 k; k < proof.length; k++) {
            bytes32 p = proof[k];
            node = node < p ? keccak256(abi.encodePacked(node, p)) : keccak256(abi.encodePacked(p, node));
        }
        return node == root;
    }

    function _balance() internal view returns (uint256 b) {
        (bool ok, bytes memory r) = address(token).staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        if (ok && r.length >= 32) b = abi.decode(r, (uint256));
    }
}
