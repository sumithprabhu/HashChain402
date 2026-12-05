import { TachiClient } from "@tachibtc/tachi-sdk-ts";
for (const url of ["https://rpc-regtest.tachibtc.com","https://rpc-signet.tachibtc.com"]) {
  const c = new TachiClient({ baseUrl: url });
  try { const ni = await c.getNodeInfo(); console.log(url, ni.network, "h", ni.latest_block_height, "evm", ni.features.find(f=>f.name==="evm")?.active); } catch(e){ console.log(url, "nodeInfo ERR", e.message.slice(0,150)); }
  for (const m of [["getblockchaininfo",[]],["generatetoaddress",[1,"bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080"]],["getbalance",[]]]) {
    try { const r = await c.bitcoinRPC({ method: m[0], params: m[1] }); console.log("  ", m[0], JSON.stringify(r.error ?? r.result).slice(0,160)); }
    catch(e){ console.log("  ", m[0], "ERR", e.message.slice(0,160)); }
  }
}
