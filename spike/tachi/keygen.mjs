import { schnorr } from "@noble/curves/secp256k1.js";
import { evmAddressFromPubKey } from "@tachibtc/tachi-sdk-ts";
import { bech32m } from "@scure/base";
import fs from "node:fs";
let sk;
if (fs.existsSync(".key")) sk = Buffer.from(fs.readFileSync(".key","utf8").trim(),"hex");
else { sk = Buffer.from(schnorr.utils.randomSecretKey()); fs.writeFileSync(".key", sk.toString("hex"), {mode:0o600}); }
const pk = Buffer.from(schnorr.getPublicKey(sk));
console.log("xonly pubkey", pk.toString("hex"));
console.log("evm address ", evmAddressFromPubKey(pk.toString("hex")));
// note: raw-key P2TR address (no BIP-86 tweak) — only for display; Tachi accepts raw pubkey hex
console.log("tb1p (untweaked, raw key)", bech32m.encode("tb", [1, ...bech32m.toWords(pk)]));
