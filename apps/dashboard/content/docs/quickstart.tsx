import CodeBlock from "@/components/CodeBlock";
import { Callout, DocLink, H2 } from "@/components/docs/Doc";
import { INSTALL, INSTALL_FROM_REPO, MEMORY_SNIPPET } from "@/content/snippets";
import { REPO_URL } from "@/lib/site";

export default function Quickstart() {
  return (
    <>
      <p className="lead">Two ways in: run the end-to-end demo from the repository, or pay an in-memory seller from your own code in one file.</p>

      <H2 id="requirements">Requirements</H2>
      <ul>
        <li>
          Node.js <strong>22.13 or newer</strong>. The seller store uses the built-in <code>node:sqlite</code>; it prints an ExperimentalWarning, which <code>--disable-warning=ExperimentalWarning</code>{" "}
          silences.
        </li>
        <li>
          <a href="https://book.getfoundry.sh/">Foundry</a> (<code>forge</code>, <code>anvil</code>) for the contracts and the local demo.
        </li>
        <li>ESM only.</li>
      </ul>

      <H2 id="demo">Run the local demo</H2>
      <p>
        Clone <a href={REPO_URL}>the repository</a>, then:
      </p>
      <CodeBlock
        lang="sh"
        code={`
npm install
(cd contracts && forge build)   # ABIs and bytecode into contracts/out
npm test                        # TypeScript tests: core, protocol, seller, buyer
(cd contracts && forge test)    # Foundry tests: ChannelHub, PQVault/WOTS
npm run demo                    # spawns anvil on a free port, runs the demo, stops anvil
# or against your own anvil:  anvil &  RPC_URL=http://127.0.0.1:8545 npm run demo
`}
      />
      <p>
        The demo deploys the contracts on anvil, has the owner grant the agent a budget with a WOTS signature, serves a toy paid endpoint, makes 200 paid calls through one vault-opened channel, hands a 30-unit
        slice to a wallet-less sub-agent (call 31 is refused with a 402, and a forged payment gets <code>invalid_hashchain_evm_bad_preimage</code>), lets the seller claim, and reclaims the rest after expiry. One
        recorded run printed 230 paid calls, 6 on-chain transactions (grant, open, 3 claims, reclaim) and 0 signatures per payment.
      </p>

      <H2 id="install">Install the SDK</H2>
      <Callout kind="warn" title="Not on npm yet">
        <p>
          The package <code>hashchain402</code> is not published to npm yet. Once it is, this will work:
        </p>
        <CodeBlock lang="sh" code={INSTALL} />
        <p>Until then, build and pack it from the repository and install the tarball:</p>
        <CodeBlock lang="sh" code={INSTALL_FROM_REPO} />
      </Callout>
      <p>
        <code>viem</code> is a required peer dependency; <code>hono</code> is only needed by sellers. <code>hashchain402/tachi</code> also needs the optional peers <code>@tachibtc/tachi-sdk-ts</code>,{" "}
        <code>@tachibtc/taurus-vault-core</code> and <code>@noble/curves</code>; <code>/seller</code> and <code>/buyer</code> never load them.
      </p>

      <H2 id="first-payment">Your first paid call, in memory</H2>
      <p>
        No chain needed: <code>MemoryHub</code> models <code>ChannelHub</code> with the same checks and hashing, and moves no real funds. Twenty-five paid calls cost one channel open; one claim settles them all.
      </p>
      <CodeBlock code={MEMORY_SNIPPET} title="first-payment.ts" />
      <p>
        On a real chain, swap <code>MemoryChainAdapter</code> for <code>ViemChainAdapter</code> (or <code>TachiChainAdapter</code>) and <code>MemoryBuyerChain</code> for <code>DirectBuyerChain</code>,{" "}
        <code>VaultBuyerChain</code> or the Tachi chains. Nothing else changes.
      </p>

      <H2 id="next">Next</H2>
      <ul>
        <li>
          <DocLink href="/docs/seller">Seller guide</DocLink>: middleware options, claims, adapters.
        </li>
        <li>
          <DocLink href="/docs/buyer">Agent guide</DocLink>: budgets, delegation, reclaim.
        </li>
        <li>
          <DocLink href="/docs/tachi">Tachi guide</DocLink>: fund keys, deploy and run on Tachi Signet.
        </li>
      </ul>
    </>
  );
}
