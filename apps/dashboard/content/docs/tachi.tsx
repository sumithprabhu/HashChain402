import CodeBlock from "@/components/CodeBlock";
import { Callout, DocLink, H2 } from "@/components/docs/Doc";
import { EXPLORER } from "@/lib/site";

export default function TachiGuide() {
  return (
    <>
      <p className="lead">
        Tachi is an EVM on Bitcoin. It has its own SDK (no <code>eth_*</code> JSON-RPC), Schnorr-signed transactions, gas paid in sats from VTXOs, and a 1,000,000 gas cap per transaction. The same contracts run
        there unchanged; <code>hashchain402/tachi</code> handles transport and signing.
      </p>
      <Callout kind="warn" title="Real testnet sats">
        <p>Every step below sends Tachi Signet transactions that cost signet sats. Reverted transactions are charged too; the SDK simulates first and checks receipt status.</p>
      </Callout>

      <H2 id="network">Network</H2>
      <ul>
        <li>
          Chain id <code>1413695561</code>, CAIP-2 <code>eip155:1413695561</code> (<code>TACHI_SIGNET.caip2</code>).
        </li>
        <li>
          RPC <code>https://rpc-signet.tachibtc.com</code>; explorer <a href={EXPLORER}>signet.tachibtcscan.com</a>.
        </li>
        <li>
          Contracts cannot hold native value, so channels are denominated in an ERC-20 (<code>MockUSD</code> on Signet).
        </li>
        <li>
          The public RPC rate-limits <code>evmCall</code> (about 60 per minute in our experience): cache channel reads (<code>cacheTtlMs</code>).
        </li>
      </ul>

      <H2 id="funding">1. Funding (one-time)</H2>
      <p>You need signet BTC from a faucet. The scripts in the repository&apos;s <code>spike/tachi</code> create the keys and move funds into a Tachi VTXO owned by your EVM key:</p>
      <CodeBlock
        lang="sh"
        code={`
cd spike/tachi && npm install
node keygen.mjs   # creates .key (Tachi EVM key, git-ignored), prints the EVM address
node wallet.mjs   # creates .mnemonic (signet BTC wallet, git-ignored), prints the faucet address
node fund.mjs     # resumable: signet BTC -> TAURUS vault -> Tachi VTXO -> owned by the EVM key
cd ../..
`}
      />

      <H2 id="deploy">2. Deploy</H2>
      <CodeBlock
        lang="sh"
        code={`
(cd contracts && forge build)
npx tsx examples/tachi/deploy.ts          # key from TACHI_KEY or spike/tachi/.key
`}
      />
      <p>
        Deploys <code>ChannelHub</code>, <code>MockUSD</code> and <code>PQVault</code>, runs a WOTS-signed grant, and writes <code>examples/tachi/deployment.json</code>. The owner seed comes from{" "}
        <code>TACHI_OWNER_SEED</code> or <code>examples/tachi/.owner-seed</code> (git-ignored).
      </p>

      <H2 id="run">3. Run</H2>
      <CodeBlock
        lang="sh"
        code={`
# Open a channel via the vault, pay 120 units off-chain, claim once, try a forged claim
npx tsx examples/tachi/channel-smoke.ts   # writes examples/tachi/smoke-result.json

# Full live run: grant, HTTP payments, slice, rejected action, claim
npm run demo:tachi                         # options: -- --calls 50 --slice 10 --no-reject --json
`}
      />
      <p>
        The live run creates separate agent and seller keys in <code>examples/tachi-live/.keys.json</code> (git-ignored), funds their gas from the deploy key, and records its events in{" "}
        <code>examples/tachi-live/last-run.json</code>, which the <DocLink href="/demo">demo page</DocLink> replays. Each run uses one more owner leaf.
      </p>

      <H2 id="sdk">Using the SDK on Tachi</H2>
      <CodeBlock
        code={`
import { TACHI_SIGNET, TachiAccount, TachiChainAdapter, TachiVaultBuyerChain } from "hashchain402/tachi";

// Seller
const sellerAcct = new TachiAccount(process.env.SELLER_KEY!);       // rpc defaults to TACHI_SIGNET.rpc
const adapter = new TachiChainAdapter(sellerAcct, HUB);              // pass to hashchain402() and ClaimScheduler

// Agent, funded by a PQVault grant
const agentAcct = new TachiAccount(process.env.AGENT_KEY!);
const chain = new TachiVaultBuyerChain(agentAcct, HUB, VAULT, MUSD, (s) => allowList.proof(s));

await agentAcct.balanceSats();                                       // gas left, in sats
`}
      />
      <p>
        <code>TachiAccount.write</code> simulates with <code>evmCall</code>, sends, and waits for the receipt (up to 180 s), throwing on revert unless <code>force</code> is set. Transactions from one account
        are serialised. <code>transferSats</code> funds another key&apos;s gas by ledger transfer. <code>TachiDirectBuyerChain</code> uses the agent&apos;s own key as buyer. Tachi buyer chains use wall-clock
        time for expiries, because the SDK exposes no block-timestamp read.
      </p>

      <H2 id="dashboard">This website&apos;s live button</H2>
      <p>
        The <DocLink href="/demo">demo page</DocLink>&apos;s <strong>Run live on Tachi</strong> button calls <code>/api/run</code>, which runs the same live demo server-side and streams its events. It needs{" "}
        <code>TACHI_KEY</code>, <code>TACHI_OWNER_SEED</code>, <code>TACHI_SELLER_KEY</code> and <code>TACHI_AGENT_KEY</code> (or the git-ignored key files), allows one run at a time with a 60 s cool-down, and
        falls back to replay when keys are missing. Set <code>LIVE_RUN_DISABLED=1</code> to turn it off.
      </p>
    </>
  );
}
