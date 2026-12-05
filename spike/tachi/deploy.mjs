// Usage: node deploy.mjs <Contract.sol | bytecode.hex> [--contract Name] [--dry-run] [--increment]
//   .sol is compiled with solc (evmVersion cancun). --dry-run only estimates gas via evmCall.
//   --increment: after deploying, call increment() once and read count() (Counter spike).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { encodeFunctionData, decodeFunctionResult } from "viem";
import { client, me, pubKey, sendDeploy, sendCall, read, estimateGas, listVtxos, EXPLORER } from "./tachi.mjs";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const flag = (f) => args.includes(f);
const nameIdx = args.indexOf("--contract");
const wantName = nameIdx >= 0 ? args[nameIdx + 1] : undefined;
if (!file) { console.error("usage: node deploy.mjs <file.sol|bytecode.hex> [--contract Name] [--dry-run] [--increment]"); process.exit(2); }

export function compileSol(p, contractName) {
  const solc = require("solc");
  const src = fs.readFileSync(p, "utf8");
  const input = {
    language: "Solidity",
    sources: { [path.basename(p)]: { content: src } },
    settings: { evmVersion: "cancun", optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter((e) => e.severity === "error");
  if (errs.length) throw new Error(errs.map((e) => e.formattedMessage).join("\n"));
  const contracts = out.contracts[path.basename(p)];
  const name = contractName || Object.keys(contracts).find((n) => contracts[n].evm.bytecode.object.length) ;
  const c = contracts[name];
  return { name, abi: c.abi, bytecode: c.evm.bytecode.object };
}

let bytecode, abi, name;
if (file.endsWith(".sol")) ({ bytecode, abi, name } = compileSol(file, wantName));
else { bytecode = fs.readFileSync(file, "utf8").trim().replace(/^0x/, ""); name = path.basename(file); }
console.log(`contract ${name}: ${bytecode.length / 2} bytes init code; sender ${me} (pubkey ${pubKey})`);

const { gasLimit, sim } = await estimateGas({ from: me, data: "0x" + bytecode });
console.log(`evmCall estimate: gas_used=${sim.gas_used} -> gasLimit=${gasLimit} (max fee ${(gasLimit + 999n) / 1000n} sats at gasPrice 1)`);
if (flag("--dry-run")) {
  const vs = await listVtxos();
  console.log(`spendable VTXOs for ${pubKey}: ${vs.length} (${vs.reduce((s, v) => s + v.amount, 0)} sats)`);
  process.exit(0);
}

const d = await sendDeploy(bytecode);
console.log(`DEPLOYED ${name}`);
console.log(`  contract address: ${d.contractAddress}`);
console.log(`  tx hash:          ${d.hash}`);
console.log(`  explorer:         ${d.explorer}`);
console.log(`  status=${d.receipt.status} gas_used=${d.receipt.gas_used} nonce=${d.nonce} submit->receipt ${d.submitToReceiptMs}ms`);
fs.writeFileSync(`deployed-${name}.json`, JSON.stringify({ name, address: d.contractAddress, tx: d.hash, abi }, null, 2));

if (flag("--increment") && abi) {
  const c = await sendCall(d.contractAddress, encodeFunctionData({ abi, functionName: "increment" }));
  console.log(`increment(): tx ${c.hash} status=${c.receipt.status} gas_used=${c.receipt.gas_used} submit->receipt ${c.submitToReceiptMs}ms`);
  console.log(`  explorer: ${c.explorer}`);
  const raw = await read(d.contractAddress, encodeFunctionData({ abi, functionName: "count" }));
  console.log(`count() = ${decodeFunctionResult({ abi, functionName: "count", data: raw })}`);
}
