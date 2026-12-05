import { EXPLORER, loadDeployment } from "@/lib/data";

const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;

/** Live Tachi Signet contracts, read from examples/tachi/deployment.json at build time. */
export default function ContractsTable({ compact = false }: { compact?: boolean }) {
  const dep = loadDeployment();
  if (!dep) return <p className="muted">Deployment file examples/tachi/deployment.json not found at build time.</p>;
  const rows = [
    ["ChannelHub", "Holds deposits, verifies hash chains, pays sellers, refunds buyers", dep.hub, dep.txs.deployChannelHub],
    ["PQVault", "Owner funds and agent grants; owner key = Merkle tree of WOTS one-time keys", dep.vault, dep.txs.deployPQVault],
    ["MockUSD", "Test ERC-20, anyone can mint (Tachi contracts cannot hold native value)", dep.token, dep.txs.deployMockUSD],
  ] as const;
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Contract</th>
              <th scope="col">Address</th>
              <th scope="col">Deploy</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, what, addr, tx]) => (
              <tr key={name}>
                <td>
                  <strong>{name}</strong>
                  {!compact && (
                    <>
                      <br />
                      <span className="muted small">{what}</span>
                    </>
                  )}
                </td>
                <td>
                  <a href={`${EXPLORER}/address/${addr}`} target="_blank" rel="noreferrer" title={addr}>
                    <code>{short(addr)}</code>&nbsp;↗
                  </a>
                </td>
                <td>
                  {tx ? (
                    <a href={tx} target="_blank" rel="noreferrer">
                      tx&nbsp;↗
                    </a>
                  ) : (
                    "–"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Network <code>{dep.network}</code>, chain id <code>{dep.chainId}</code> (CAIP-2 <code>eip155:{dep.chainId}</code>). Owner key root <code>{short(dep.ownerRoot)}</code>, tree height {dep.ownerTreeHeight} ({1 << dep.ownerTreeHeight} one-time keys
        {dep.leavesUsed?.length ? `, leaves ${dep.leavesUsed.join(", ")} recorded as used in deployment.json` : ""}).
      </p>
    </>
  );
}
