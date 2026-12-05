// Regenerates src/abi.ts from Foundry artifacts. Run after `cd contracts && forge build`:
//   node packages/protocol/scripts/gen-abi.cjs
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../../..");
const read = (f, n) => JSON.parse(fs.readFileSync(path.join(root, "contracts/out", f, `${n}.json`), "utf8")).abi;
let s = "// Generated from contracts/out (forge build) — do not edit by hand.\n// Regenerate: node packages/protocol/scripts/gen-abi.cjs\n\n";
for (const [name, f, n] of [
  ["channelHubAbi", "ChannelHub.sol", "ChannelHub"],
  ["pqVaultAbi", "PQVault.sol", "PQVault"],
  ["mockUsdAbi", "MockUSD.sol", "MockUSD"],
]) s += `export const ${name} = ${JSON.stringify(read(f, n), null, 2)} as const;\n\n`;
fs.writeFileSync(path.join(root, "packages/protocol/src/abi.ts"), s);
console.log("wrote packages/protocol/src/abi.ts");
