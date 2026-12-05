import CodeBlock from "@/components/CodeBlock";
import { Callout, DocLink, H2, H3, Table } from "@/components/docs/Doc";
import { repoFile, repoTree } from "@/lib/site";

export default function EnsDoc() {
  return (
    <>
      <p className="lead">
        A seller publishes its paid endpoint and where it gets paid under an ENS name. An agent calls the name, not a URL: <code>paidFetch(&quot;riskdesk.hashchain402.eth&quot;)</code> resolves the endpoint
        and terms from ENS and refuses any 402 that pays someone else. The owner builds the vault&apos;s seller allow-list from names too. Shipped as <code>hashchain402/ens</code>.
      </p>
      <p>
        <DocLink href="/demo#ens">Try it on the demo page</DocLink>: your browser resolves <code>riskdesk.hashchain402.eth</code> live from Sepolia with this package and runs the binding check on a genuine and an
        impostor 402.
      </p>

      <H2 id="why">Why</H2>
      <p>
        An x402 402 response says who to pay, and nothing in x402 checks that payee. Anyone who can answer for an endpoint (a hijacked host, a spoofed DNS record, a proxy, a look-alike URL) can put their own{" "}
        <code>payTo</code> in it, and an agent that pays whatever 402 it receives pays them. x402 has no discovery either: the agent needs the URL from somewhere.
      </p>
      <p>
        ENS gives the seller one human-readable identity that it alone controls, and binds that identity to its payment terms: endpoint, scheme, ChannelHub, token and payTo. The agent checks every 402 against the
        name before it opens a channel or reveals a preimage. The owner approves sellers by name, and the grant&apos;s allow-list commits to the addresses those names publish.
      </p>

      <H2 id="records">Record layout</H2>
      <p>
        Defined in <a href={repoFile("packages/ens/src/records.ts")}>packages/ens/src/records.ts</a> (<code>EnsKeys</code>). Standard records where a standard exists; two <code>x402-*</code> text keys where none
        does.
      </p>
      <Table
        head={["Record", "Standard", "Value"]}
        rows={[
          [<code key="k">text agent-endpoint[x402]</code>, <>ENSIP-26 (<code>agent-endpoint[&lt;protocol&gt;]</code>, protocol value <code>x402</code>)</>, "URL of the paid endpoint (x402 over HTTP)"],
          [<code key="k">text agent-context</code>, "ENSIP-26", "Free text: what the agent sells"],
          [<code key="k">text x402-schemes</code>, "this package", <>Comma-separated x402 schemes accepted; must include <code>hashchain</code></>],
          [<code key="k">text x402-hashchain-hub</code>, "this package", <>CAIP-10 of the ChannelHub: <code>eip155:&lt;chainId&gt;:&lt;hub&gt;</code></>],
          [<code key="k">data payment-preference</code>, "ENSIP-31 (ENSIP-24 data record)", "ERC-7930 list; the entry on the hub's chain is the token"],
          [<code key="k">addr(coinType)</code>, "ENSIP-9/11", <>payTo, at <code>coinType = toCoinType(chainId)</code> of the hub&apos;s chain (<code>0x80000000 | chainId</code>)</>],
        ]}
      />
      <p>
        ENSIP-26 lists <code>mcp</code>, <code>a2a</code> and <code>web</code> and allows further protocol values; <code>x402</code> marks an HTTP endpoint that answers 402 with x402 payment requirements. ENSIP-31
        names the asset and chain; the recipient is the name&apos;s address for that chain, resolved separately, as ENSIP-31 says. The scheme and the ChannelHub have no standard record, hence the two{" "}
        <code>x402-*</code> keys.
      </p>
      <p>What the demo seller publishes (the hub, token and payTo are the live Tachi Signet deployment, chain id 1413695561):</p>
      <CodeBlock
        lang="text"
        title="riskdesk.hashchain402.eth (Sepolia)"
        code={`
text agent-endpoint[x402]   http://127.0.0.1:4020/signal/btc-risk
text agent-context          hashchain402 demo seller: BTC risk signal, paid per call …
text x402-schemes           hashchain
text x402-hashchain-hub     eip155:1413695561:0xD8232d175930e0ddf72103eB8296afFF58e586aC
data payment-preference     0x00010000045443484914561a05d34e611fc3648ce13c5e4c840b9f897b0e
                            ↳ ERC-7930: eip155:1413695561, token 0x561a05D34e611FC3648cE13C5E4c840b9f897B0E
addr(3561179209)            0xBB7Af8Fa15Ed5162809c05f20e5f9A0ca7440708   (0x80000000 | 1413695561)
`}
      />
      <p>
        A lookup reads the four text records and <code>payment-preference</code> in parallel, then the address for the coinType of the hub&apos;s chain. All reads go through the chain&apos;s ENS Universal Resolver
        (viem&apos;s default <code>0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe</code> on mainnet and Sepolia), so ENSv2 names resolve. A missing or malformed record throws <code>EnsRecordError</code> naming it.
      </p>

      <H2 id="seller">Seller setup</H2>
      <p>
        <code>encodeSellerRecords</code> turns a seller&apos;s endpoint and terms into the records above, ready for the resolver&apos;s <code>setText</code>, <code>setData</code> and <code>setAddress</code>:
      </p>
      <CodeBlock
        title="records.ts"
        code={`
import { encodeSellerRecords } from "hashchain402/ens";
import { TACHI_SIGNET } from "hashchain402/tachi";

const records = encodeSellerRecords({
  endpoint: "https://riskdesk.example/signal/btc-risk",
  context: "BTC risk signal, paid per call with x402 hashchain",
  terms: { network: TACHI_SIGNET.caip2, hub, asset: token, payTo: sellerAddress },
});
// records.texts     { "agent-endpoint[x402]", "x402-schemes", "x402-hashchain-hub", "agent-context" }
// records.data      { "payment-preference": 0x0001… }      (ERC-7930)
// records.addresses [{ coinType: toCoinType(1413695561), address: sellerAddress }]
`}
      />
      <p>
        <a href={repoFile("examples/ens/src/register.ts")}>examples/ens/src/register.ts</a> registers the demo names on Sepolia and writes these records (<code>npm run ens:register</code>; idempotent, every step
        checks chain state first):
      </p>
      <ol>
        <li>
          Deploy an owned <code>PermissionedResolver</code> (a proxy from ENS&apos;s <code>VerifiableFactory</code>).
        </li>
        <li>
          Register <code>hashchain402.eth</code> through the ENSv2 <code>ETHRegistrar</code>: <code>commit</code>, wait the 60 s commitment age, <code>register</code>.
        </li>
        <li>
          Deploy a <code>UserRegistry</code>, set it as the parent&apos;s subregistry, and register <code>riskdesk.hashchain402.eth</code> in it.
        </li>
        <li>Write all records in one resolver multicall (10 records).</li>
      </ol>
      <Callout kind="note" title="ENSv2 on Sepolia">
        <p>
          Registration is paid in the registrar&apos;s test token, MockUSDC (open mint; 8 MockUSDC a year for names of 5+ characters); ETH is not accepted. Subnames live in a <code>UserRegistry</code> set as the
          parent&apos;s subregistry; records sit on an owned <code>PermissionedResolver</code>, written with <code>setText</code>, <code>setData</code> (ENSIP-24) and <code>setAddress</code>. Every transaction of
          the demo registration is linked in <a href={repoFile("examples/ens/ens.json")}>examples/ens/ens.json</a>.
        </p>
      </Callout>
      <CodeBlock
        lang="sh"
        code={`
npm run ens:register    # (re)register hashchain402.eth + riskdesk.hashchain402.eth and set records
npm run ens:resolve     # print what a buyer resolves, record by record
`}
      />

      <H2 id="buyer">Buyer usage</H2>
      <p>
        Give the buyer an <code>EnsSellerResolver</code> as <code>names</code>, then pass a name where a URL would go:
      </p>
      <CodeBlock
        title="agent.ts"
        code={`
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { HashchainBuyer, PaymentBindingError } from "hashchain402/buyer";
import { EnsSellerResolver } from "hashchain402/ens";

const names = new EnsSellerResolver({ client: createPublicClient({ chain: sepolia, transport: http() }) });
const buyer = new HashchainBuyer({ chain, names });

const res = await buyer.paidFetch("riskdesk.hashchain402.eth"); // endpoint + terms from ENS

try {
  await buyer.paidFetch(someUrl, { ens: "riskdesk.hashchain402.eth" }); // URL input, bound to the name
} catch (e) {
  if (e instanceof PaymentBindingError) console.log(e.code); // "ens_payto_mismatch": nothing was paid
}
`}
      />
      <ul>
        <li>
          A seller name is any scheme-less <code>label.label</code> string. It is resolved to its endpoint and <code>PaymentTerms</code> (<code>network</code>, <code>payTo</code>, <code>hub</code>,{" "}
          <code>asset</code>), and the endpoint is fetched.
        </li>
        <li>
          <code>init.ens</code> applies the same check to a URL input; <code>init.expect</code> binds to explicit <code>PaymentTerms</code> without any resolver.
        </li>
        <li>
          Resolutions are cached per name for <code>ttlMs</code> (default 5 minutes; 0 disables); failures are never cached. <code>invalidate(name?)</code> drops entries.
        </li>
        <li>
          <code>names</code> takes any <code>NameResolver</code> (<code>{`{ resolveSeller(name): Promise<ResolvedSeller> }`}</code>); <code>EnsSellerResolver</code> is the ENS one.
        </li>
      </ul>
      <H3 id="errors">Binding errors</H3>
      <p>
        A 402 is payable only if one of its <code>hashchain</code> requirements matches the published terms exactly. Otherwise <code>paidFetch</code> throws <code>PaymentBindingError</code> before any channel is
        opened or any preimage is revealed (<code>requireBinding</code> in <a href={repoFile("packages/buyer/src/binding.ts")}>packages/buyer/src/binding.ts</a>). Fields are checked in this order:
      </p>
      <Table
        head={["Code", "When"]}
        rows={[
          [<code key="c">ens_payto_mismatch</code>, <>The 402&apos;s <code>payTo</code> is not the name&apos;s address for the hub&apos;s chain</>],
          [<code key="c">ens_network_mismatch</code>, <>The 402&apos;s <code>network</code> (CAIP-2) differs from the hub record&apos;s chain</>],
          [<code key="c">ens_hub_mismatch</code>, <>The 402&apos;s <code>extra.hub</code> is not the published ChannelHub</>],
          [<code key="c">ens_asset_mismatch</code>, <>The 402&apos;s <code>asset</code> is not the token in <code>payment-preference</code></>],
          [<code key="c">ens_scheme_not_offered</code>, <>The 402 offers no <code>hashchain</code> requirement at all</>],
        ]}
      />
      <p>
        The error carries <code>code</code>, <code>sellerName</code>, <code>expected</code> (the published terms) and <code>offered</code> (the requirement that failed). A name without usable records fails earlier,
        with <code>EnsRecordError</code>.
      </p>

      <H2 id="allowlist">Owner allow-list from names</H2>
      <p>
        The PQVault grant&apos;s <code>sellerRoot</code> is a Merkle root over seller addresses. <code>sellerTreeFromNames</code> resolves names to their payTo addresses and builds that tree, so the owner approves
        names a human can read and the root commits to what those names publish. With <code>expect</code>, every name must settle on the vault&apos;s network, hub and asset, or it throws.
      </p>
      <CodeBlock
        title="owner.ts"
        code={`
import { sellerTreeFromNames } from "hashchain402/ens";
import { VaultBuyerChain } from "hashchain402/buyer";

const allow = await sellerTreeFromNames(names, ["riskdesk.hashchain402.eth"], { network: TACHI_SIGNET.caip2, hub, asset: token });
// owner: sign the grant slip with sellerRoot = allow.root
const chain = new VaultBuyerChain({ publicClient, walletClient, hub, vault, token, sellerProof: (s) => allow.proof(s) });
allow.addressOf("riskdesk.hashchain402.eth"); // the payTo the root commits to
`}
      />
      <p>
        The live Tachi run (<code>npm run demo:tachi</code>, <a href={repoTree("examples/tachi-live")}>examples/tachi-live</a>) does all three: it resolves the name on Sepolia, builds the grant allow-list from it,
        starts the seller where the name says, pays 100 calls by name, and sends the agent to an impostor endpoint whose 402 swaps <code>payTo</code>, which is refused with <code>ens_payto_mismatch</code> and
        nothing paid.
      </p>

      <H2 id="limits">Limits</H2>
      <ul>
        <li>
          <strong>Two chains.</strong> The records live on Sepolia (ENSv2); settlement is on Tachi Signet. The name is read over a Sepolia RPC, so the agent trusts that RPC&apos;s answer the way it trusts any RPC;
          nothing on Tachi checks ENS.
        </li>
        <li>
          <strong>The demo endpoint is loopback.</strong> <code>agent-endpoint[x402]</code> is <code>http://127.0.0.1:4020/signal/btc-risk</code> because the demo seller runs on the developer&apos;s machine during{" "}
          <code>npm run demo:tachi</code>; <code>agent-context</code> says so. payTo, hub and token are the live Tachi deployment.
        </li>
        <li>
          <strong>Binding, not trust.</strong> The check proves a 402 pays whoever controls the name. It does not make the seller honest, and a compromised name (or resolver) can publish new terms.
        </li>
        <li>
          <strong>Cache window.</strong> Resolutions are cached for 5 minutes by default, so changed records take up to that long to reach a running agent (<code>ttlMs: 0</code> or <code>invalidate()</code> to
          avoid it).
        </li>
        <li>
          <strong>Testnet only.</strong> The names are on Sepolia and the token is a mock; nothing here is audited.
        </li>
      </ul>
    </>
  );
}
