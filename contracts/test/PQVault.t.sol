// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ChannelHub} from "../src/ChannelHub.sol";
import {MockUSD} from "../src/MockUSD.sol";
import {PQVault, IERC20Like} from "../src/PQVault.sol";
import {WOTS} from "../src/WOTS.sol";

/// Exposes the internal WOTS signer so tests can produce real signatures.
contract WotsHarness {
    function sign(bytes32 seed, bytes32 keyId, bytes32 digest) external pure returns (bytes32[67] memory) {
        return WOTS.sign(seed, keyId, digest);
    }

    function pk(bytes32 seed, bytes32 keyId) external pure returns (bytes32) {
        return WOTS.publicKey(seed, keyId);
    }
}

contract PQVaultTest is Test {
    uint8 constant H = 3; // 8 one-time keys, enough for tests
    bytes32 constant OWNER_SEED = keccak256("owner quantum-safe seed");

    ChannelHub hub;
    MockUSD usd;
    PQVault vault;
    WotsHarness wots;

    address agent = makeAddr("agent");
    address seller = makeAddr("seller");
    address badSeller = makeAddr("badSeller");
    address otherSeller = makeAddr("otherSeller");
    address owner = makeAddr("ownerPayout");

    bytes32[] leaves;      // hashed leaf nodes
    bytes32 sellerRoot;

    function setUp() public {
        hub = new ChannelHub();
        usd = new MockUSD();
        wots = new WotsHarness();

        // The vault address is needed for per-leaf key ids, so predict it.
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        for (uint256 i; i < (1 << H); i++) {
            bytes32 keyId = keccak256(abi.encode("PQVault.Leaf", predicted, i));
            leaves.push(keccak256(abi.encodePacked(bytes1(0x00), wots.pk(OWNER_SEED, keyId))));
        }
        vault = new PQVault(_root(), H, hub, IERC20Like(address(usd)));
        assertEq(address(vault), predicted);
        usd.mint(address(vault), 1_000_000);

        // seller allow-list of two: seller, otherSeller
        sellerRoot = _pairHash(keccak256(abi.encodePacked(seller)), keccak256(abi.encodePacked(otherSeller)));
    }

    // ------------------------------------------------------------ merkle helpers

    function _root() internal view returns (bytes32) {
        bytes32[] memory level = leaves;
        while (level.length > 1) {
            bytes32[] memory next = new bytes32[](level.length / 2);
            for (uint256 i; i < next.length; i++) {
                next[i] = keccak256(abi.encodePacked(bytes1(0x01), level[2 * i], level[2 * i + 1]));
            }
            level = next;
        }
        return level[0];
    }

    function _proof(uint256 index) internal view returns (bytes32[] memory p) {
        p = new bytes32[](H);
        bytes32[] memory level = leaves;
        for (uint256 k; k < H; k++) {
            p[k] = level[index ^ 1];
            bytes32[] memory next = new bytes32[](level.length / 2);
            for (uint256 i; i < next.length; i++) {
                next[i] = keccak256(abi.encodePacked(bytes1(0x01), level[2 * i], level[2 * i + 1]));
            }
            level = next;
            index >>= 1;
        }
    }

    function _pairHash(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _sellerProof(address s) internal view returns (bytes32[] memory p) {
        p = new bytes32[](1);
        p[0] = s == seller ? keccak256(abi.encodePacked(otherSeller)) : keccak256(abi.encodePacked(seller));
    }

    function _slip(PQVault.Kind kind, address who, uint256 amount, uint32 leaf) internal view returns (PQVault.Slip memory) {
        return PQVault.Slip({kind: kind, agent: who, amount: amount, expiry: uint40(block.timestamp + 1 days), sellerRoot: sellerRoot, leafIndex: leaf});
    }

    function _exec(PQVault.Slip memory s) internal {
        bytes32[67] memory sig = wots.sign(OWNER_SEED, vault.leafKeyId(s.leafIndex), vault.slipDigest(s));
        vault.execute(s, sig, _proof(s.leafIndex));
    }

    function _grant(uint256 budget, uint32 leaf) internal {
        _exec(_slip(PQVault.Kind.Grant, agent, budget, leaf));
    }

    function _open(address s, uint64 units) internal returns (bytes32) {
        vm.prank(agent);
        return vault.openChannel(s, 100, units, keccak256(abi.encode(units, s)), uint40(block.timestamp + 1 hours), bytes32(0), _sellerProof(s));
    }

    // ------------------------------------------------------------ owner path

    function test_GrantWithHashSignatureThenOpen() public {
        _grant(50_000, 0);
        bytes32 id = _open(seller, 100);
        (address buyer,, address sellerOut,,,,,,,) = hub.channels(id);
        assertEq(buyer, address(vault), "vault is the buyer, so refunds return to the vault");
        assertEq(sellerOut, seller);
        (uint256 budget,,) = vault.grants(agent);
        assertEq(budget, 50_000 - 100 * 100);
    }

    function test_GasExecuteGrant() public {
        PQVault.Slip memory s = _slip(PQVault.Kind.Grant, agent, 50_000, 0);
        bytes32[67] memory sig = wots.sign(OWNER_SEED, vault.leafKeyId(0), vault.slipDigest(s));
        bytes32[] memory p = _proof(0);
        uint256 g = gasleft();
        vault.execute(s, sig, p);
        uint256 used = g - gasleft();
        emit log_named_uint("execute(Grant) gas, WOTS verify + merkle", used);
        assertLt(used, 1_000_000, "must fit Tachi per-tx cap");
    }

    function test_RevertLeafReuse() public {
        _grant(50_000, 0);
        PQVault.Slip memory s = _slip(PQVault.Kind.Grant, agent, 999_999, 0);
        bytes32[67] memory sig = wots.sign(OWNER_SEED, vault.leafKeyId(0), vault.slipDigest(s));
        bytes32[] memory p = _proof(0);
        vm.expectRevert(PQVault.LeafSpent.selector);
        vault.execute(s, sig, p);
    }

    function test_RevertTamperedSlip() public {
        PQVault.Slip memory s = _slip(PQVault.Kind.Grant, agent, 50_000, 1);
        bytes32[67] memory sig = wots.sign(OWNER_SEED, vault.leafKeyId(1), vault.slipDigest(s));
        s.amount = 900_000; // attacker raises the budget after signing
        bytes32[] memory p = _proof(1);
        vm.expectRevert(PQVault.BadSignature.selector);
        vault.execute(s, sig, p);
    }

    function test_RevertSignatureForOtherLeaf() public {
        PQVault.Slip memory s = _slip(PQVault.Kind.Grant, agent, 50_000, 2);
        // signed with leaf 3's key but claims to be leaf 2
        bytes32[67] memory sig = wots.sign(OWNER_SEED, vault.leafKeyId(3), vault.slipDigest(s));
        bytes32[] memory p = _proof(2);
        vm.expectRevert(PQVault.BadSignature.selector);
        vault.execute(s, sig, p);
    }

    function test_WithdrawNeedsOwnerSignature() public {
        _exec(_slip(PQVault.Kind.Withdraw, owner, 1234, 4));
        assertEq(usd.balanceOf(owner), 1234);
    }

    function test_RevokeStopsAgent() public {
        _grant(50_000, 0);
        _exec(_slip(PQVault.Kind.Revoke, agent, 0, 5));
        vm.prank(agent);
        vm.expectRevert(PQVault.NoGrant.selector);
        vault.openChannel(seller, 100, 1, bytes32(uint256(1)), uint40(block.timestamp + 1 hours), bytes32(0), _sellerProof(seller));
    }

    // ------------------------------------------------------------ agent path (allowed vs rejected)

    function test_RevertOverBudget() public {
        _grant(5_000, 0);
        vm.prank(agent);
        vm.expectRevert(PQVault.OverBudget.selector);
        vault.openChannel(seller, 100, 51, bytes32(uint256(1)), uint40(block.timestamp + 1 hours), bytes32(0), _sellerProof(seller));
    }

    function test_RevertSellerNotAllowed() public {
        _grant(50_000, 0);
        vm.prank(agent);
        vm.expectRevert(PQVault.SellerNotAllowed.selector);
        vault.openChannel(badSeller, 100, 1, bytes32(uint256(1)), uint40(block.timestamp + 1 hours), bytes32(0), _sellerProof(seller));
    }

    function test_RevertStrangerWithoutGrant() public {
        _grant(50_000, 0);
        vm.prank(badSeller); // an attacker holding some other key
        vm.expectRevert(PQVault.NoGrant.selector);
        vault.openChannel(badSeller, 100, 1, bytes32(uint256(1)), uint40(block.timestamp + 1 hours), bytes32(0), new bytes32[](0));
    }

    function test_RevertGrantExpired() public {
        _grant(50_000, 0);
        vm.warp(block.timestamp + 2 days);
        vm.prank(agent);
        vm.expectRevert(PQVault.GrantExpired.selector);
        vault.openChannel(seller, 100, 1, bytes32(uint256(1)), uint40(block.timestamp + 1 hours), bytes32(0), _sellerProof(seller));
    }

    function test_ReclaimReturnsToVaultAndBudget() public {
        _grant(50_000, 0);
        bytes32 id = _open(seller, 100);
        uint256 vaultBefore = usd.balanceOf(address(vault));
        vm.warp(block.timestamp + 2 hours);
        vault.reclaim(id);
        assertEq(usd.balanceOf(address(vault)), vaultBefore + 100 * 100);
        (uint256 budget,,) = vault.grants(agent);
        assertEq(budget, 50_000);
    }

    function test_RevertStaleSlip() public {
        PQVault.Slip memory s = _slip(PQVault.Kind.Grant, agent, 50_000, 6);
        bytes32[67] memory sig = wots.sign(OWNER_SEED, vault.leafKeyId(6), vault.slipDigest(s));
        bytes32[] memory p = _proof(6);
        vm.warp(block.timestamp + 2 days); // slip deadline was +1 day
        vm.expectRevert(PQVault.SlipExpired.selector);
        vault.execute(s, sig, p);
    }

    function test_RevertChannelOutlivesGrant() public {
        _grant(50_000, 0); // grant ends at +1 day
        vm.prank(agent);
        vm.expectRevert(PQVault.ChannelOutlivesGrant.selector);
        vault.openChannel(seller, 100, 1, bytes32(uint256(1)), uint40(block.timestamp + 2 days), bytes32(0), _sellerProof(seller));
    }

    // ------------------------------------------------------------ WOTS unit checks

    function test_WotsDigitsChecksum() public pure {
        uint8[67] memory d = WOTS.digits(bytes32(0));
        // all-zero digest → checksum 64*15 = 960 = 0x3C0
        assertEq(d[64], 3);
        assertEq(d[65], 12);
        assertEq(d[66], 0);
    }
}
