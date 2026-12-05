/**
 * ENSv2 on Sepolia: contract addresses and the ABI fragments the scripts use.
 * Source: ensdomains/contracts-v2 contracts/deployments/sepolia (deployment of 2026-10-01,
 * ref 07e55a05), the same addresses ensdomains/ens-cli uses (src/lib/contracts.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { encodeAbiParameters, keccak256, parseAbi, stringToBytes, type Address } from "viem";
import { namehash } from "viem/ens";

export const RPC = process.env.SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com";
export const EXPLORER = "https://sepolia.etherscan.io";
export const ENS_APP = "https://sepolia.app.ens.domains";

export const V2 = {
  universalResolver: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe",
  ethRegistrar: "0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3",
  ethRegistry: "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4",
  verifiableFactory: "0xDa70306C98E97eCe36F997a21368e53298572991",
  permissionedResolverImpl: "0x115eb53F0c60696633855F90b138178Fb40b2b2C",
  userRegistryImpl: "0x9BD8a88719068D09ecee662f36C0E3856708366a",
  /** ENSv2 beta payment token on Sepolia: MockUSDC (6 decimals), `mint` is open. */
  mockUsdc: "0x240b0316Df57887DBBE58b586508b19e633a14aa",
} as const satisfies Record<string, Address>;

export const registrarAbi = parseAbi([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function commit(bytes32 commitment)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)",
]);
export const registryAbi = parseAbi([
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function getSubregistry(string label) view returns (address)",
  "function setSubregistry(uint256 tokenId, address registry)",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expires) returns (uint256 tokenId)",
  "function initialize((address account, uint256 roleBitmap)[] grants)",
]);
export const factoryAbi = parseAbi(["function proxyLogic() view returns (address)", "function deployProxy(address implementation, uint256 salt, bytes data) returns (address)"]);
export const resolverAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function setData(bytes name, string key, bytes value)",
  "function multicall(bytes[] calls) returns (bytes[] results)",
]);
export const erc20Abi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

export const Status = { AVAILABLE: 0, RESERVED: 1, REGISTERED: 2 } as const;

/** EnhancedAccessControl: all roles (one bit per nybble). */
export const ALL_ROLES = BigInt(`0x${"1".repeat(64)}`);
const ROLE_UNREGISTER = 1n << 12n;
const ROLE_RENEW = 1n << 16n;
const ROLE_SET_SUBREGISTRY = 1n << 20n;
const ROLE_SET_RESOLVER = 1n << 24n;
const ROLE_CAN_TRANSFER_ADMIN = (1n << 28n) << 128n;
/** ens-cli's default roles for a name's owner (v2.ts V2_DEFAULT_OWNER_ROLE_BITMAP). */
export const OWNER_ROLES = (() => {
  const base = ROLE_UNREGISTER | ROLE_RENEW | ROLE_SET_SUBREGISTRY | ROLE_SET_RESOLVER;
  return base | (base << 128n) | ROLE_CAN_TRANSFER_ADMIN;
})();

/** Salts ens-cli uses, so `ens` can rediscover what these scripts deploy. */
export const ownedResolverSalt = (owner: Address) =>
  BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "address" }, { type: "uint256" }], [keccak256(stringToBytes("OwnedResolver")), owner, 0n])));
export const userRegistrySalt = (name: string) =>
  BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }], [keccak256(stringToBytes("UserRegistry")), namehash(name), 0n])));

export const ROOT = path.resolve(import.meta.dirname, "../../..");
export const ENS_JSON = path.join(ROOT, "examples/ens/ens.json");

/** What register.ts wrote: the names, contracts and transactions (public data only). */
export interface EnsDeployment {
  network: "sepolia";
  owner: Address;
  parent: string;
  sellers: { name: string; payTo: Address; endpoint: string }[];
  resolver: Address;
  subregistry: Address;
  expiry: number;
  txs: { step: string; tx: string }[];
}

export function readEnsDeployment(): EnsDeployment | undefined {
  return fs.existsSync(ENS_JSON) ? (JSON.parse(fs.readFileSync(ENS_JSON, "utf8")) as EnsDeployment) : undefined;
}
