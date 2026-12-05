import LiveRun from "@/components/LiveRun";
import { EXPLORER, loadDeployment, loadReplay } from "@/lib/data";

const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL ?? "https://github.com/OWNER/hashchain402"; // placeholder until the repo is public

const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;

export default function Page() {
  const replay = loadReplay();
  const dep = loadDeployment();

  return (
    <>
      <header className="top">
        <div className="wrap top-inner">
          <span className="logo">
            Hashchain<b>402</b>
          </span>
          <nav>
            <a href="#live">Live run</a>
            <a href="#contracts">Contracts</a>
            <a href="#limits">Limitations</a>
          </nav>
        </div>
      </header>

      <main className="wrap">
        <section className="hero">
          <p className="eyebrow">x402 payment scheme · live on Tachi Signet (EVM on Bitcoin)</p>
          <h1>Pay per API call by revealing the next hash.</h1>
          <p className="pitch">
            An AI agent pays for each call by revealing the next value of a keccak256 hash chain: no signature per request, a spending limit built in, budgets delegated to
            sub-agents by handing over a single hash, and an owner key made of post-quantum, hash-based one-time signatures.
          </p>

          <ol className="flow" aria-label="How it works">
            <li className="step">
              <span className="step-n">1</span>
              <strong>Owner hash-key</strong>
              <span>PQVault holds funds. Its owner key is a Merkle tree of WOTS one-time keys, post-quantum.</span>
            </li>
            <li className="arrow" aria-hidden="true">
              <span>grant</span>
            </li>
            <li className="step">
              <span className="step-n">2</span>
              <strong>Agent budget</strong>
              <span>The owner signs one permission slip with one leaf: amount, expiry, allowed sellers.</span>
            </li>
            <li className="arrow" aria-hidden="true">
              <span>open</span>
            </li>
            <li className="step">
              <span className="step-n">3</span>
              <strong>Channel</strong>
              <span>The agent locks n units in ChannelHub and publishes the chain anchor h<sub>n</sub>. One transaction.</span>
            </li>
            <li className="arrow" aria-hidden="true">
              <span>pay</span>
            </li>
            <li className="step accent">
              <span className="step-n">4</span>
              <strong>Per-call hash payments</strong>
              <span>
                Call j reveals h<sub>n−j</sub>. The seller checks it with one hash. The seller settles many calls in one claim.
              </span>
            </li>
          </ol>
        </section>

        <LiveRun replay={replay} />

        <section className="panel" id="contracts" aria-labelledby="contracts-h">
          <h2 id="contracts-h">Contracts on Tachi Signet</h2>
          {dep ? (
            <>
              <p className="muted">
                Network <code>{dep.network}</code>, chain id <code>{dep.chainId}</code>. Owner key: root <code>{short(dep.ownerRoot)}</code>, tree height {dep.ownerTreeHeight} ({1 << dep.ownerTreeHeight}{" "}
                one-time keys, {dep.leavesUsed.length} used).
              </p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Contract</th>
                      <th>Address</th>
                      <th>Deploy tx</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        ["ChannelHub", "Holds deposits, verifies hash chains, pays sellers, refunds buyers", dep.hub, dep.txs.deployChannelHub],
                        ["PQVault", "Funds and agent grants, owner key = WOTS Merkle tree", dep.vault, dep.txs.deployPQVault],
                        ["MockUSD", "Test ERC-20 (Tachi contracts cannot hold native value)", dep.token, dep.txs.deployMockUSD],
                      ] as const
                    ).map(([name, what, addr, tx]) => (
                      <tr key={name}>
                        <td>
                          <strong>{name}</strong>
                          <br />
                          <span className="muted small">{what}</span>
                        </td>
                        <td>
                          <a href={`${EXPLORER}/address/${addr}`} target="_blank" rel="noreferrer">
                            <code>{short(addr)}</code> ↗
                          </a>
                        </td>
                        <td>{tx ? <a href={tx} target="_blank" rel="noreferrer">tx ↗</a> : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {dep.txs.grant && (
                <p className="muted small">
                  Owner grant signed with a hash-based one-time key:{" "}
                  <a href={dep.txs.grant} target="_blank" rel="noreferrer">
                    PQVault.execute tx ↗
                  </a>
                </p>
              )}
            </>
          ) : (
            <p className="muted">Deployment file examples/tachi/deployment.json not found at build time.</p>
          )}
        </section>

        <section className="panel" id="limits" aria-labelledby="limits-h">
          <h2 id="limits-h">Limitations, stated plainly</h2>
          <ul className="limits">
            <li>Testnet only, not audited. The token is a test ERC-20 (MockUSD).</li>
            <li>One buyer and one seller per channel; the deposit is locked while the channel is open.</li>
            <li>Prices are multiples of a fixed unit.</li>
            <li>The seller must be online to claim before expiry, and loses unclaimed revenue if it loses its state.</li>
            <li>A delegated slice is per channel, and parent and sub-agent must not spend on the same channel at the same time.</li>
            <li>It proves payment, not the quality of the service delivered.</li>
            <li>Post-quantum scope: per-call payments and the vault owner key are hash-based; Tachi&apos;s own transaction signatures (the agent opening the channel, the seller claiming) remain classical.</li>
            <li>A live run uses a pre-funded server-side wallet and is rate limited; when it is not configured, the page replays a recorded run.</li>
          </ul>
        </section>
      </main>

      <footer className="foot">
        <div className="wrap foot-inner">
          <span>Hashchain402 · ETHGlobal Agentic Markets</span>
          <nav>
            <a href={REPO_URL}>GitHub</a>
            <a href={`${REPO_URL}/tree/main/spec`}>Spec</a>
            <a href={`${REPO_URL}#readme`}>README</a>
            <a href={`${REPO_URL}/blob/main/docs/DESIGN.md`}>Design</a>
            <a href={EXPLORER}>Tachi explorer</a>
          </nav>
        </div>
      </footer>
    </>
  );
}
