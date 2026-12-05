/**
 * Print what a buyer resolves for a seller name on Sepolia, record by record.
 *
 *   npm run ens:resolve                               # the seller(s) in examples/ens/ens.json
 *   npm run ens:resolve -- riskdesk.hashchain402.eth
 */
import { createPublicClient, http, toCoinType } from "viem";
import { sepolia } from "viem/chains";
import { getEnsResolver, normalize } from "viem/ens";
import { EnsKeys, EnsSellerResolver, TEXT_KEYS, decodeInteropList, parseCaip10, viemEnsReader } from "@hashchain402/ens";
import { RPC, ENS_APP, readEnsDeployment } from "./sepolia.ts";

const client = createPublicClient({ chain: sepolia, transport: http(RPC) });
const reader = viemEnsReader(client);
const names = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!names.length) names.push(...(readEnsDeployment()?.sellers.map((s) => s.name) ?? []));
if (!names.length) throw new Error("no name given and examples/ens/ens.json has none (run npm run ens:register)");

for (const raw of names) {
  const name = normalize(raw);
  console.log(`\n${name}  (Sepolia, universal resolver ${client.chain.contracts.ensUniversalResolver.address})`);
  console.log(`  resolver                     ${await getEnsResolver(client, { name })}`);
  for (const k of TEXT_KEYS) console.log(`  text ${k.padEnd(24)}${(await reader.text(name, k)) ?? "—"}`);
  const pref = await reader.data(name, EnsKeys.paymentPreference);
  console.log(`  data ${EnsKeys.paymentPreference.padEnd(24)}${pref ?? "—"}`);
  if (pref) for (const p of decodeInteropList(pref)) console.log(`       ↳ ERC-7930 entry          ${p.network} ${p.address ?? "(native)"}`);
  const hub = await reader.text(name, EnsKeys.hub);
  if (hub) {
    const coinType = toCoinType(parseCaip10(hub).chainId);
    console.log(`  addr(${coinType}) ${" ".repeat(Math.max(0, 22 - String(coinType).length))}${(await reader.addr(name, coinType)) ?? "—"}   (coinType of ${parseCaip10(hub).network})`);
  }
  console.log(`  addr(60)                     ${(await reader.addr(name, 60n)) ?? "—"}`);
  try {
    const s = await new EnsSellerResolver({ reader }).resolveSeller(name);
    console.log(`  ⇒ buyer pays ${s.endpoint} only via ${s.schemes.join(",")} on ${s.terms.network}`);
    console.log(`    payTo ${s.terms.payTo}  hub ${s.terms.hub}  asset ${s.terms.asset}`);
  } catch (e) {
    console.log(`  ⇒ not a usable seller: ${(e as Error).message}`);
  }
  console.log(`  ${ENS_APP}/${name}`);
}
