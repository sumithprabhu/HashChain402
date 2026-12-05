import Link from "next/link";
import CodeBlock from "@/components/CodeBlock";
import ContractsTable from "@/components/ContractsTable";
import HeroScene from "@/components/HeroScene";
import HowItWorks from "@/components/HowItWorks";
import VideoSection from "@/components/VideoSection";
import { AGENT_SNIPPET, SELLER_SNIPPET } from "@/content/snippets";
import { loadDeployment, loadRunSummary } from "@/lib/data";
import { REPO_URL } from "@/lib/site";

const n = (x: number) => x.toLocaleString("en-US");

export default function Home() {
  const run = loadRunSummary();
  const dep = loadDeployment();
  const claim = run?.onchainTxs.find((t) => /claim/i.test(t.step) && t.status === 1);
  const open = run?.onchainTxs.find((t) => /open/i.test(t.step) && t.status === 1);
  const grant = run?.onchainTxs.find((t) => /grant/i.test(t.step));
  const rejected = run?.onchainTxs.find((t) => t.status === 0);
  const leaves = dep ? 1 << dep.ownerTreeHeight : undefined;

  return (
    <main>
      {/* ---------------------------------------------------------------- hero */}
      <section className="hero" aria-labelledby="hero-h">
        <div className="wrap hero-copy">
          <span className="pill-label">
            <span className="dot" aria-hidden="true" /> New x402 scheme · live on Tachi Signet
          </span>
          <h1 id="hero-h">
            AI agents pay per API call by revealing <em>the next hash.</em>
          </h1>
          <p className="lede">
            Hashchain402 is an x402 payment scheme, shipped as an SDK plus contracts. No signature per call, a spending limit built in, budgets handed to sub-agents as one hash, and an owner vault with a
            post-quantum key.
          </p>
          <div className="cta-row">
            <Link href="/demo" className="pill-btn primary lg">
              Try the demo
            </Link>
            <Link href="/docs" className="pill-btn ghost lg">
              Read the docs
            </Link>
          </div>
        </div>
        <HeroScene />
      </section>

      {/* ---------------------------------------------------------------- video */}
      <section className="section" aria-labelledby="video-h">
        <div className="wrap">
          <div className="section-head">
            <span className="pill-label">Demo</span>
            <h2 id="video-h">
              {run ? (
                <>
                  {run.paidCalls} paid calls, <em>{run.paymentPathTxs} transactions.</em>
                </>
              ) : (
                <>
                  Many paid calls, <em>two transactions.</em>
                </>
              )}
            </h2>
            <p className="muted">An agent, a wallet-less sub-agent and a seller, on Tachi Signet. A walkthrough video is on its way.</p>
          </div>
          <VideoSection />
        </div>
      </section>

      {/* ---------------------------------------------------------------- how */}
      <section className="section" id="how" aria-labelledby="how-h">
        <div className="wrap">
          <div className="section-head">
            <span className="pill-label">How it works</span>
            <h2 id="how-h">
              From a quantum-safe key <em>to one hash per call.</em>
            </h2>
            <p className="muted">
              PayWord (Rivest and Shamir, 1996) carried over x402. The agent hashes a secret seed n times and locks the last value on-chain with a deposit. Paying one more unit means revealing the value one step
              further back; nobody can compute it ahead of time without inverting keccak256.
            </p>
          </div>
          <HowItWorks />
        </div>
      </section>

      {/* ---------------------------------------------------------------- bento */}
      <section className="section" id="why" aria-labelledby="why-h">
        <div className="wrap">
          <div className="section-head">
            <span className="pill-label">Why it is different</span>
            <h2 id="why-h">
              Fewer signatures, <em>tighter budgets.</em>
            </h2>
          </div>
          <div className="bento">
            <article className="bento-card span-2">
              <span className="mono-label">No signature per call</span>
              <h3>Each payment is one 32-byte value.</h3>
              <p className="muted">
                The funding key signs once, to open the channel. Every request then carries a keccak256 preimage in the standard <code>PAYMENT-SIGNATURE</code> header. The seller verifies it locally by hashing
                forward: no signature check, no facilitator.
              </p>
              <CodeBlock lang="json" title="PAYMENT-SIGNATURE payload" code={`{ "channelId": "0x6d37…dc7d", "index": 37, "preimage": "0x<32 bytes>" }`} />
            </article>
            <article className="bento-card">
              <span className="mono-label">Spending limit built in</span>
              <h3>The deposit is the cap.</h3>
              <p className="muted">
                A channel locks <code>n × unitPrice</code>. The contract never pays out beyond <code>maxUnits</code>, and the agent recovers whatever was not claimed after expiry.
              </p>
            </article>
            <article className="bento-card">
              <span className="mono-label">Delegate with one hash</span>
              <h3>Sub-agents get a slice, not a key.</h3>
              <p className="muted">
                The value at index b lets its holder pay up to b and no further.
                {run ? ` In the Tachi run the agent handed a ${run.subAgentCalls}-unit slice to a sub-agent with no wallet; its call ${run.subAgentCalls + 1} was refused with a 402.` : ""}
              </p>
              {run && (
                <div className="mini-meter" aria-hidden="true">
                  <div style={{ width: "100%" }} />
                  <span>
                    {run.subAgentCalls}/{run.subAgentCalls} · call {run.subAgentCalls + 1} → 402
                  </span>
                </div>
              )}
            </article>
            <article className="bento-card">
              <span className="mono-label">Quantum-safe owner key</span>
              <h3>PQVault: a tree of one-time keys.</h3>
              <p className="muted">
                The owner key is a Merkle tree{leaves ? ` of ${leaves}` : ""} hash-based WOTS keys. Every grant, revoke and withdraw is signed with one unused leaf. The chain&apos;s own transaction signatures stay
                classical.
              </p>
            </article>
            <article className="bento-card">
              <span className="mono-label">Verified locally</span>
              <h3>No facilitator, no oracle.</h3>
              <p className="muted">
                The seller checks each payment with keccak256 against state it holds, records it durably, then serves. The chain is only used to open, claim and reclaim.
              </p>
            </article>
            <article className="bento-card span-3">
              <span className="mono-label">Sellers by ENS name</span>
              <h3>The agent pays a name, not whatever a 402 says.</h3>
              <p className="muted">
                A seller publishes its endpoint, ChannelHub, token and payTo under an ENS name (ENSIP-26, ENSIP-31, ENSIP-11). <code>paidFetch(&quot;riskdesk.hashchain402.eth&quot;)</code> resolves them and
                refuses a 402 that pays anyone else, before a channel opens. The owner&apos;s grant allow-list is built from names too.{" "}
                <Link href="/demo#ens">Resolve it live →</Link>
              </p>
            </article>
            <article className="bento-card span-3 dark">
              <span className="mono-label">Settles in {run?.paymentPathTxs ?? 2} transactions</span>
              <h3>Open once, claim once.</h3>
              {run ? (
                <>
                  <p>
                    {run.paidCalls} paid calls on Tachi Signet needed {run.paymentPathTxs} payment-path transactions (channel open, one claim). Per-call x402 would have sent {run.perCallX402Txs}.
                  </p>
                  <div className="cmp-bars" aria-hidden="true">
                    <div>
                      <span>x402 exact</span>
                      <i style={{ width: "100%" }} />
                      <b>{run.perCallX402Txs}</b>
                    </div>
                    <div>
                      <span>hashchain</span>
                      <i className="hot" style={{ width: `${Math.max(2, (run.paymentPathTxs / run.perCallX402Txs) * 100)}%` }} />
                      <b>{run.paymentPathTxs}</b>
                    </div>
                  </div>
                </>
              ) : (
                <p>One channel open and one claim settle every paid call in between.</p>
              )}
            </article>
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- numbers */}
      {run && (
        <section className="section" aria-labelledby="num-h">
          <div className="wrap">
            <div className="section-head">
              <span className="pill-label">By the numbers</span>
              <h2 id="num-h">
                One real run on <em>Tachi Signet.</em>
              </h2>
              <p className="muted">
                Testnet figures from <code>examples/tachi-live/last-run.json</code>
                {run.started ? ` (recorded ${run.started.slice(0, 10)})` : ""}. The token is a test ERC-20; payments went over HTTP on localhost.
              </p>
            </div>
            <div className="stat-grid">
              <div className="stat-card">
                <span className="mono-label">Paid API calls</span>
                <strong>{run.paidCalls}</strong>
                <span className="muted small">
                  {run.agentCalls} by the agent, {run.subAgentCalls} by a sub-agent
                </span>
              </div>
              <div className="stat-card">
                <span className="mono-label">Payment-path txs</span>
                <strong>
                  {run.paymentPathTxs}
                  <small> vs {run.perCallX402Txs}</small>
                </strong>
                <span className="muted small">open + claim, vs one per call for x402 exact</span>
              </div>
              <div className="stat-card">
                <span className="mono-label">Gas for the whole run</span>
                <strong>
                  {n(run.satsSpent.total)}
                  <small> sats</small>
                </strong>
                <span className="muted small">grant, open, rejected action and claim together</span>
              </div>
              {claim && (
                <div className="stat-card">
                  <span className="mono-label">Claim of {run.unitsClaimed} units</span>
                  <strong>
                    {n(claim.gas)}
                    <small> gas</small>
                  </strong>
                  <span className="muted small">one transaction settles every call</span>
                </div>
              )}
              <div className="stat-card">
                <span className="mono-label">Per HTTP call</span>
                <strong>
                  {run.httpMsPerCall}
                  <small> ms</small>
                </strong>
                <span className="muted small">pay + verify + serve, localhost</span>
              </div>
              <div className="stat-card">
                <span className="mono-label">Overspend attempts</span>
                <strong>
                  {run.refusedCalls + (rejected ? 1 : 0)}
                  <small> stopped</small>
                </strong>
                <span className="muted small">sub-agent past its slice (402){rejected ? "; agent to an unlisted seller (reverted on-chain)" : ""}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ---------------------------------------------------------------- sdk */}
      <section className="section" id="sdk" aria-labelledby="sdk-h">
        <div className="wrap">
          <div className="section-head">
            <span className="pill-label">SDK</span>
            <h2 id="sdk-h">
              A middleware for sellers, <em>a fetch for agents.</em>
            </h2>
            <p className="muted">
              Not a hosted service: you install the SDK and point it at the contracts. Sellers add one middleware to a route; agents swap <code>fetch</code> for <code>paidFetch</code>. The npm package{" "}
              <code>hashchain402</code> is not published yet; until it is, install from the repository (see the{" "}
              <Link href="/docs/quickstart">Quickstart</Link>).
            </p>
          </div>
          <div className="code-grid">
            <div>
              <h3 className="code-h">
                <span className="mono-label">Seller</span> charge per request
              </h3>
              <CodeBlock code={SELLER_SNIPPET} title="server.ts" />
            </div>
            <div>
              <h3 className="code-h">
                <span className="mono-label">Agent</span> pay and delegate
              </h3>
              <CodeBlock code={AGENT_SNIPPET} title="agent.ts" />
            </div>
          </div>
          <p className="center">
            <Link href="/docs/seller" className="pill-btn ghost">
              Seller guide
            </Link>{" "}
            <Link href="/docs/buyer" className="pill-btn ghost">
              Agent guide
            </Link>
          </p>
        </div>
      </section>

      {/* ---------------------------------------------------------------- live */}
      <section className="section" id="live" aria-labelledby="live-h">
        <div className="wrap">
          <div className="section-head">
            <span className="pill-label">Live on Bitcoin</span>
            <h2 id="live-h">
              Deployed on <em>Tachi Signet.</em>
            </h2>
            <p className="muted">Tachi is an EVM on Bitcoin: transactions are Schnorr-signed and gas is paid in sats. The same contracts work on any EVM with Cancun rules.</p>
          </div>
          <div className="live-grid">
            <div className="bento-card">
              <span className="mono-label">Contracts</span>
              <ContractsTable compact />
            </div>
            {run && (
              <div className="bento-card">
                <span className="mono-label">Last run, on-chain</span>
                <ul className="tx-list">
                  {[grant, open, rejected, claim].filter(Boolean).map((t) => (
                    <li key={t!.tx} className={t!.status === 0 ? "bad" : undefined}>
                      <span>{t!.step}</span>
                      <a href={t!.tx} target="_blank" rel="noreferrer">
                        tx ↗
                      </a>
                    </li>
                  ))}
                </ul>
                <Link href="/demo" className="pill-btn primary">
                  Replay this run
                </Link>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- limits */}
      <section className="section" id="limits" aria-labelledby="limits-h">
        <div className="wrap">
          <div className="section-head">
            <span className="pill-label">Honest limitations</span>
            <h2 id="limits-h">
              What it does <em>not</em> do yet.
            </h2>
          </div>
          <ul className="limit-grid">
            <li>
              <strong>Testnet only, not audited.</strong> The token is MockUSD, which anyone can mint.
            </li>
            <li>
              <strong>Post-quantum is partial.</strong> Payments and owner slips are hash-only; every transaction on Tachi is still Schnorr-signed, and the agent and seller keys are classical.
            </li>
            <li>
              <strong>Proves payment, not delivery.</strong> The seller records a payment before serving, so a dishonest seller can keep the price of one request.
            </li>
            <li>
              <strong>Fixed unit price.</strong> Prices are multiples of one unit; one buyer and one seller per channel; no top-up.
            </li>
            <li>
              <strong>Seller must stay online.</strong> It has to claim before expiry; after that the buyer reclaims everything unclaimed.
            </li>
            <li>
              <strong>Slice tokens are bearer credentials.</strong> Anyone who copies one can spend it, up to its cap.
            </li>
          </ul>
          <p>
            <Link href="/docs/security">Full security note and threat model →</Link>
          </p>
        </div>
      </section>

      {/* ---------------------------------------------------------------- cta */}
      <section className="section">
        <div className="wrap">
          <div className="cta-band">
            <h2>
              Give your agent a budget, <em>not a key.</em>
            </h2>
            <div className="cta-row">
              <Link href="/docs/quickstart" className="pill-btn primary lg">
                Quickstart
              </Link>
              <a href={REPO_URL} className="pill-btn ghost lg">
                View on GitHub
              </a>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
