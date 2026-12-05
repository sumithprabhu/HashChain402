import { TachiClient } from "@tachibtc/tachi-sdk-ts";
const c = new TachiClient({ baseUrl: "https://rpc-signet.tachibtc.com" });
const ni = await c.getNodeInfo();
console.log(JSON.stringify(ni, null, 1).slice(0, 2500));
console.log("fee", JSON.stringify(await c.getFeeEstimate()));
console.log("counter code len", (await c.getEvmCode("0x44569176fb95c275d3f7334327f12c9c795fe850")).code?.length);
