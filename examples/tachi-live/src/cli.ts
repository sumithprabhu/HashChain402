/**
 * Live run on Tachi Signet, pretty-printed.
 *
 *   npm run demo:tachi                 # 100 agent calls + 20-unit slice
 *   npm run demo:tachi -- --calls 50 --slice 10 --no-reject --json
 *
 * --json prints raw NDJSON events instead. The event log (public data only) is saved to
 * examples/tachi-live/last-run.json.
 */
import fs from "node:fs";
import path from "node:path";
import { runLiveDemo, type LiveDemoOptions, type LiveEvent, type LiveSummary } from "./run.ts";

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const num = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? Number(argv[i + 1]) : undefined;
};
const opts: LiveDemoOptions = { calls: num("calls"), sliceUnits: num("slice"), rejectedAction: !flag("no-reject") };
const json = flag("json");
const out = path.join(import.meta.dirname, "../last-run.json");

const tty = process.stdout.isTTY;
const c = (code: number, s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const colour: Record<LiveEvent["type"], number> = { setup: 90, grant: 35, open: 36, pay: 32, slice: 34, refused: 33, claim: 36, rejected: 31, summary: 1, error: 31 };

const events: LiveEvent[] = [];
const started = new Date().toISOString();

function print(e: LiveEvent) {
  events.push(e);
  if (json) return void console.log(JSON.stringify(e));
  if (e.type === "summary") return;
  const time = e.t.slice(11, 19);
  const extra = [e.gas !== undefined ? `gas ${e.gas.toLocaleString("en-US")}` : "", e.tx ?? ""].filter(Boolean).join("  ");
  console.log(`${c(90, time)} ${c(colour[e.type], e.type.padEnd(8))} ${e.msg}${extra ? `\n${" ".repeat(18)}${c(90, extra)}` : ""}`);
}

function printSummary(s: LiveSummary) {
  const row = (k: string, v: string) => console.log(`${k.padEnd(26)}${v}`);
  console.log(`\n================ summary (live, Tachi Signet) ================`);
  row("seller (ENS, Sepolia)", `${s.ens.name} → ${s.ens.endpoint}, payTo ${s.ens.payTo}`);
  row("spoofed 402", s.ens.spoofRefused ? `refused (${s.ens.spoofRefused}): impostor payTo did not match the name; nothing paid` : "not run");
  row("paid calls", `${s.paidCalls}  (agent ${s.agentCalls}, sub-agent ${s.subAgentCalls}); refused: ${s.refusedCalls} (sub-agent call ${s.subAgentCalls + 1}, HTTP 402)`);
  row("payment-path txs", `${s.paymentPathTxs}  (channel open + claim) vs ${s.perCallX402Txs} for per-call x402 "exact"`);
  row("all on-chain txs", `${s.onchainTxs.length}  (incl. owner grant and the deliberately rejected action)`);
  for (const t of s.onchainTxs) console.log(`  - ${t.status ? "ok " : "REV"} ${t.step}  gas ${t.gas?.toLocaleString("en-US") ?? "?"}  ${t.ms ?? "?"} ms\n        ${t.tx}`);
  row("units claimed", `${s.unitsClaimed} of ${s.channelUnits}  (channel ${s.channelId.slice(0, 18)}…)`);
  row("seller earned", `${s.sellerTokenEarned} mUSD units (${Number(s.sellerTokenEarned) / 1e6} mUSD); balance now ${s.sellerTokenBalance}`);
  row("sats spent on gas", `${s.satsSpent.total}  (relayer ${s.satsSpent.relayer}, agent ${s.satsSpent.agent}, seller ${s.satsSpent.seller})`);
  row("HTTP per paid call", `${s.httpMsPerCall} ms (402 probe + paid retry, localhost)`);
  row("signatures per payment", "0 (each payment is one keccak256 preimage)");
  row("wall time", `${(s.wallMs / 1000).toFixed(1)} s`);
}

try {
  const summary = await runLiveDemo(opts, print);
  if (!json) printSummary(summary);
  fs.writeFileSync(out, JSON.stringify({ started, finished: new Date().toISOString(), options: opts, summary, events }, null, 2) + "\n");
  if (!json) console.log(`\nevent log → ${path.relative(process.cwd(), out)}\nLIVE DEMO OK`);
  process.exit(0);
} catch (e) {
  fs.writeFileSync(out.replace(/\.json$/, ".failed.json"), JSON.stringify({ started, options: opts, error: (e as Error).message, events }, null, 2) + "\n");
  console.error(`\nLIVE DEMO FAILED: ${(e as Error).message}`);
  process.exit(1);
}
