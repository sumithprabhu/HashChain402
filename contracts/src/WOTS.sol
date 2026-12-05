// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title WOTS — Winternitz one-time signatures over keccak256 (w = 16)
/// @notice Hash-based, so security rests only on keccak256 preimage resistance (post-quantum).
///         A 256-bit digest is split into 64 base-16 digits plus a 3-digit checksum: 67 chains.
///         Every hash is domain-separated by (keyId, chain, step), which blocks multi-target
///         attacks across keys, chains and positions.
/// @dev    Public key = keccak256 of the 67 chain ends. Signature = 67 bytes32 values.
///         Verify cost: ~67 * 7.5 hashes on average plus 2,144 bytes of calldata.
library WOTS {
    uint256 internal constant W = 16;           // Winternitz parameter
    uint256 internal constant L1 = 64;          // message digits (256 / 4)
    uint256 internal constant L2 = 3;           // checksum digits
    uint256 internal constant L = L1 + L2;      // 67 chains

    /// @dev one chain step: keccak256(x ‖ keyId ‖ chain ‖ step)
    function _f(bytes32 x, bytes32 keyId, uint256 chain, uint256 step) private pure returns (bytes32 r) {
        assembly ("memory-safe") {
            let p := mload(0x40)
            mstore(p, x)
            mstore(add(p, 0x20), keyId)
            mstore(add(p, 0x40), chain)
            mstore(add(p, 0x60), step)
            r := keccak256(p, 0x80)
        }
    }

    /// @notice Split a digest into 67 base-16 digits (64 message + 3 checksum).
    function digits(bytes32 digest) internal pure returns (uint8[L] memory d) {
        uint256 v = uint256(digest);
        uint256 csum;
        for (uint256 i; i < L1; i++) {
            uint8 x = uint8((v >> (252 - 4 * i)) & 0xf);
            d[i] = x;
            csum += (W - 1) - x;
        }
        // csum <= 64 * 15 = 960 < 16^3
        d[64] = uint8((csum >> 8) & 0xf);
        d[65] = uint8((csum >> 4) & 0xf);
        d[66] = uint8(csum & 0xf);
    }

    /// @notice Recover the public key a signature commits to for `digest`.
    ///         Caller compares it with the expected public key.
    function recoverPk(bytes32 digest, bytes32[L] calldata sig, bytes32 keyId) internal pure returns (bytes32) {
        uint8[L] memory d = digits(digest);
        bytes32[L] memory ends;
        for (uint256 i; i < L; i++) {
            bytes32 x = sig[i];
            for (uint256 s = d[i]; s < W - 1; s++) {
                x = _f(x, keyId, i, s);
            }
            ends[i] = x;
        }
        return keccak256(abi.encodePacked(ends));
    }

    // ---- reference signer helpers (used by tests; off-chain signer mirrors these exactly)

    function secretAt(bytes32 seed, bytes32 keyId, uint256 chain) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("WOTS-SK", seed, keyId, chain));
    }

    function chainEnd(bytes32 seed, bytes32 keyId, uint256 chain) internal pure returns (bytes32 x) {
        x = secretAt(seed, keyId, chain);
        for (uint256 s; s < W - 1; s++) x = _f(x, keyId, chain, s);
    }

    function publicKey(bytes32 seed, bytes32 keyId) internal pure returns (bytes32) {
        bytes32[L] memory ends;
        for (uint256 i; i < L; i++) ends[i] = chainEnd(seed, keyId, i);
        return keccak256(abi.encodePacked(ends));
    }

    function sign(bytes32 seed, bytes32 keyId, bytes32 digest) internal pure returns (bytes32[L] memory sig) {
        uint8[L] memory d = digits(digest);
        for (uint256 i; i < L; i++) {
            bytes32 x = secretAt(seed, keyId, i);
            for (uint256 s; s < d[i]; s++) x = _f(x, keyId, i, s);
            sig[i] = x;
        }
    }
}
