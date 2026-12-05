// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ChannelHub} from "../src/ChannelHub.sol";
import {MockUSD} from "../src/MockUSD.sol";

contract ChannelHubTest is Test {
    ChannelHub hub;
    MockUSD usd;
    address buyer = makeAddr("buyer");
    address seller = makeAddr("seller");
    address stranger = makeAddr("stranger");

    uint128 constant PRICE = 100; // 0.0001 mUSD per call
    bytes32 constant SALT = bytes32(uint256(42));

    function setUp() public {
        hub = new ChannelHub();
        usd = new MockUSD();
        usd.mint(buyer, 1_000_000_000);
        vm.prank(buyer);
        usd.approve(address(hub), type(uint256).max);
    }

    // ------------------------------------------------------------ helpers

    function _h(bytes32 x, bytes32 tag) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(x, tag));
    }

    /// value at position `pos` of a chain of length n built from `seed` (pos 0 = seed, n = anchor)
    function _chainAt(bytes32 seed, bytes32 tag, uint256 pos) internal pure returns (bytes32 x) {
        x = seed;
        for (uint256 i; i < pos; i++) x = _h(x, tag);
    }

    /// preimage that pays cumulative `units` on a chain of length n
    function _pay(bytes32 seed, bytes32 tag, uint256 n, uint256 units) internal pure returns (bytes32) {
        return _chainAt(seed, tag, n - units);
    }

    function _open(bytes32 seed, uint64 n) internal returns (bytes32 id, bytes32 tag) {
        tag = hub.channelTag(buyer, seller, address(usd), SALT);
        bytes32 anchor = _chainAt(seed, tag, n);
        vm.prank(buyer);
        id = hub.open(seller, address(usd), PRICE, n, anchor, uint40(block.timestamp + 1 days), SALT);
    }

    // ------------------------------------------------------------ happy path

    function test_OpenPullsDeposit() public {
        (bytes32 id,) = _open(keccak256("seed"), 1000);
        assertEq(usd.balanceOf(address(hub)), PRICE * 1000);
        assertEq(hub.remainingUnits(id), 1000);
    }

    function test_ClaimPaysSeller() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id, bytes32 tag) = _open(seed, 1000);
        hub.claim(id, _pay(seed, tag, 1000, 37), 37);
        assertEq(usd.balanceOf(seller), PRICE * 37);
        assertEq(hub.remainingUnits(id), 963);
    }

    function test_IncrementalClaimsEqualOneBigClaim() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id, bytes32 tag) = _open(seed, 1000);
        hub.claim(id, _pay(seed, tag, 1000, 10), 10);
        hub.claim(id, _pay(seed, tag, 1000, 250), 240);
        hub.claim(id, _pay(seed, tag, 1000, 1000), 750);
        assertEq(usd.balanceOf(seller), PRICE * 1000);
        assertEq(hub.remainingUnits(id), 0);
    }

    function test_ClaimIsPermissionlessButPaysSeller() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id, bytes32 tag) = _open(seed, 100);
        vm.prank(stranger);
        hub.claim(id, _pay(seed, tag, 100, 5), 5);
        assertEq(usd.balanceOf(seller), PRICE * 5);
        assertEq(usd.balanceOf(stranger), 0);
    }

    function test_SellerCloseRefundsBuyer() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id, bytes32 tag) = _open(seed, 100);
        uint256 before = usd.balanceOf(buyer);
        vm.prank(seller);
        hub.close(id, _pay(seed, tag, 100, 30), 30);
        assertEq(usd.balanceOf(seller), PRICE * 30);
        assertEq(usd.balanceOf(buyer), before + PRICE * 70);
        assertEq(usd.balanceOf(address(hub)), 0);
    }

    function test_BuyerReclaimAfterExpiry() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id, bytes32 tag) = _open(seed, 100);
        hub.claim(id, _pay(seed, tag, 100, 20), 20);
        uint256 before = usd.balanceOf(buyer);
        vm.warp(block.timestamp + 1 days);
        vm.prank(buyer);
        hub.reclaim(id);
        assertEq(usd.balanceOf(buyer), before + PRICE * 80);
    }

    // ------------------------------------------------------------ delegation (sub-agent slice)

    /// A sub-agent given the value at cumulative position `cap` can pay up to `cap` units
    /// and cannot produce any value further back in the chain.
    function test_SliceHolderCanSpendUpToCapOnly() public {
        bytes32 seed = keccak256("seed");
        uint64 n = 500;
        (bytes32 id, bytes32 tag) = _open(seed, n);
        uint256 cap = 50;
        bytes32 slice = _pay(seed, tag, n, cap); // all the sub-agent holds

        // sub-agent pays unit 1..cap by hashing *forward* from its slice
        bytes32 atUnit10 = _chainAt(slice, tag, cap - 10);
        hub.claim(id, atUnit10, 10);
        hub.claim(id, slice, uint64(cap - 10));
        assertEq(usd.balanceOf(seller), PRICE * cap);

        // unit cap+1 would need a preimage of `slice` — the only honest source is the seed.
        // Any value derivable from the slice is already spent, so every attempt reverts.
        bytes32 forged = _h(slice, tag);
        vm.expectRevert(ChannelHub.BadPreimage.selector);
        hub.claim(id, forged, 1);
    }

    // ------------------------------------------------------------ rejections

    function test_RevertWrongPreimage() public {
        (bytes32 id,) = _open(keccak256("seed"), 100);
        vm.expectRevert(ChannelHub.BadPreimage.selector);
        hub.claim(id, keccak256("garbage"), 1);
    }

    function test_RevertWrongStepCount() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id, bytes32 tag) = _open(seed, 100);
        // value for 5 units, but claims 6 → hashes one step too many
        bytes32 p = _pay(seed, tag, 100, 5);
        vm.expectRevert(ChannelHub.BadPreimage.selector);
        hub.claim(id, p, 6);
    }

    function test_RevertReplayOldPreimage() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id, bytes32 tag) = _open(seed, 100);
        bytes32 p = _pay(seed, tag, 100, 5);
        hub.claim(id, p, 5);
        vm.expectRevert(ChannelHub.BadPreimage.selector);
        hub.claim(id, p, 5);
    }

    function test_RevertBeyondDeposit() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id,) = _open(seed, 10);
        vm.expectRevert(ChannelHub.ExceedsDeposit.selector);
        hub.claim(id, seed, 11);
    }

    function test_RevertTooManySteps() public {
        (bytes32 id,) = _open(keccak256("seed"), 10_000);
        uint64 tooMany = uint64(hub.MAX_STEPS_PER_CLAIM() + 1);
        vm.expectRevert(ChannelHub.TooManySteps.selector);
        hub.claim(id, bytes32(0), tooMany);
    }

    function test_RevertCrossChannelReplay() public {
        bytes32 seed = keccak256("seed");
        (bytes32 idA, bytes32 tagA) = _open(seed, 100);
        // same seed, different salt → different tag → different chain
        bytes32 tagB = hub.channelTag(buyer, seller, address(usd), bytes32(uint256(7)));
        vm.prank(buyer);
        bytes32 idB = hub.open(seller, address(usd), PRICE, 100, _chainAt(seed, tagB, 100), uint40(block.timestamp + 1 days), bytes32(uint256(7)));
        bytes32 validForA = _pay(seed, tagA, 100, 3);
        vm.expectRevert(ChannelHub.BadPreimage.selector);
        hub.claim(idB, validForA, 3);
        hub.claim(idA, validForA, 3); // still valid where it belongs
    }

    function test_RevertClaimAfterExpiry() public {
        bytes32 seed = keccak256("seed");
        (bytes32 id, bytes32 tag) = _open(seed, 100);
        vm.warp(block.timestamp + 1 days);
        bytes32 p = _pay(seed, tag, 100, 1);
        vm.expectRevert(ChannelHub.Expired.selector);
        hub.claim(id, p, 1);
    }

    function test_RevertReclaimBeforeExpiry() public {
        (bytes32 id,) = _open(keccak256("seed"), 100);
        vm.prank(buyer);
        vm.expectRevert(ChannelHub.NotExpired.selector);
        hub.reclaim(id);
    }

    function test_RevertNonSellerClose() public {
        (bytes32 id,) = _open(keccak256("seed"), 100);
        vm.prank(stranger);
        vm.expectRevert(ChannelHub.NotSeller.selector);
        hub.close(id, bytes32(0), 0);
    }

    function test_RevertDoubleClose() public {
        (bytes32 id,) = _open(keccak256("seed"), 100);
        vm.prank(seller);
        hub.close(id, bytes32(0), 0);
        vm.prank(seller);
        vm.expectRevert(ChannelHub.ChannelClosed.selector);
        hub.close(id, bytes32(0), 0);
    }

    function test_RevertDuplicateOpen() public {
        bytes32 seed = keccak256("seed");
        _open(seed, 100);
        bytes32 tag = hub.channelTag(buyer, seller, address(usd), SALT);
        bytes32 anchor = _chainAt(seed, tag, 100);
        vm.prank(buyer);
        vm.expectRevert(ChannelHub.ChannelExists.selector);
        hub.open(seller, address(usd), PRICE, 100, anchor, uint40(block.timestamp + 1 days), SALT);
    }

    // ------------------------------------------------------------ fuzz: conservation of funds

    function testFuzz_SplitsConserveFunds(bytes32 seed, uint8 a, uint8 b, uint8 n8) public {
        uint64 n = uint64(n8) + 2;
        uint64 x = uint64(a) % n + 1;              // first claim: 1..n
        uint64 y = uint64(b) % (n - x + 1);        // second claim: 0..n-x
        (bytes32 id, bytes32 tag) = _open(seed, n);
        hub.claim(id, _pay(seed, tag, n, x), x);
        if (y > 0) hub.claim(id, _pay(seed, tag, n, x + y), y);
        uint256 before = usd.balanceOf(buyer);
        vm.prank(seller);
        hub.close(id, bytes32(0), 0);
        assertEq(usd.balanceOf(seller), PRICE * (x + y));
        assertEq(usd.balanceOf(buyer) - before, PRICE * (n - x - y));
        assertEq(usd.balanceOf(address(hub)), 0);
    }

    // ------------------------------------------------------------ gas profile

    function test_GasPerClaimSize() public {
        uint64[4] memory sizes = [uint64(1), 100, 1000, 4000];
        for (uint256 i; i < sizes.length; i++) {
            bytes32 seed = keccak256(abi.encode("gas", i));
            (bytes32 id, bytes32 tag) = _open(seed, sizes[i]);
            bytes32 p = _pay(seed, tag, sizes[i], sizes[i]);
            uint256 g = gasleft();
            hub.claim(id, p, sizes[i]);
            uint256 used = g - gasleft();
            emit log_named_uint(string.concat("claim gas, steps=", vm.toString(sizes[i])), used);
            assertLt(used, 1_000_000, "claim must fit Tachi per-tx cap");
        }
    }
}
