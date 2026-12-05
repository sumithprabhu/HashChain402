import type { Metadata } from "next";
import Link from "next/link";
import ContractsTable from "@/components/ContractsTable";
import EnsVerify from "@/components/EnsVerify";
import LiveRun from "@/components/LiveRun";
import { loadRecordedOffer, loadReplay } from "@/lib/data";

export const metadata: Metadata = {
  title: "Live demo",
  description:
    "Resolve a seller's ENS name live from Sepolia and see the agent refuse an impostor 402, then replay the last real Hashchain402 run on Tachi Signet: owner grant, channel open, per-call hash payments, a delegated slice, a rejected action and one claim.",
};

export default function DemoPage() {
  const replay = loadReplay();
  const offer = loadRecordedOffer();
  return (
    <main className="wrap page">
      <div className="section-head">
        <span className="pill-label">Demo</span>
        <h1>
          Watch an agent pay <em>call by call.</em>
        </h1>
        <p className="muted">
          A buyer agent pays a toy &quot;BTC risk signal&quot; API per call, hands a capped slice to a sub-agent with no wallet, and the seller settles everything in one claim. The agent knows the seller only by its ENS
          name: below, your browser resolves that name live from Sepolia and runs the SDK&apos;s check on a genuine and an impostor 402. Then the page replays the last real run on Tachi Signet; the live
          button runs it again when the server has funded keys.
        </p>
      </div>

      <ol className="demo-steps" aria-label="What the run does">
        <li>
          <b>Grant.</b> The owner signs a budget for the agent with a one-time hash-based key, allow-listing the seller by its ENS name; a relayer with no authority submits it.
        </li>
        <li>
          <b>Open.</b> The agent calls the seller by its ENS name; the first 402 is checked against the name&apos;s published terms, then its SDK opens a channel through the vault.
        </li>
        <li>
          <b>Pay.</b> Each call reveals the next hash. No transaction, no signature.
        </li>
        <li>
          <b>Slice.</b> The agent delegates a few units to a sub-agent; one call past the cap gets a 402.
        </li>
        <li>
          <b>Reject.</b> The agent tries to open a channel to a seller outside its allow-list; the vault reverts on-chain.
        </li>
        <li>
          <b>Claim.</b> The seller claims every unit in one transaction.
        </li>
      </ol>

      <EnsVerify offer={offer} />

      <LiveRun replay={replay} />

      <section className="panel" id="contracts" aria-labelledby="contracts-h">
        <h2 id="contracts-h">Contracts on Tachi Signet</h2>
        <ContractsTable />
      </section>

      <section className="panel" aria-labelledby="notes-h">
        <h2 id="notes-h">About this demo</h2>
        <ul className="limits">
          <li>Testnet only, not audited. Payments are in MockUSD, a test ERC-20 anyone can mint.</li>
          <li>The agents are scripted TypeScript, not an LLM loop. Buyer, sub-agent and seller run in one process and talk HTTP on localhost.</li>
          <li>Relayer, agent and seller are separate Tachi accounts. Their transaction signatures (Schnorr) are classical; the owner grant and every payment are hash-based.</li>
          <li>A live run uses a pre-funded server-side wallet, allows one run at a time with a cool-down, and spends real testnet sats. Without keys the page replays the recorded run.</li>
        </ul>
        <p className="small">
          <Link href="/docs/tachi">Run it yourself on Tachi Signet →</Link>
        </p>
      </section>
    </main>
  );
}
