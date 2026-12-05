import CodeBlock from "@/components/CodeBlock";
import { Callout, DocLink, H2, H3, Table } from "@/components/docs/Doc";

export default function SellerGuide() {
  return (
    <>
      <p className="lead">
        A seller adds one Hono middleware to a route. Unpaid requests get a 402 with a <code>hashchain</code> offer; paid requests are verified locally, recorded, then served. A scheduler claims on-chain in the
        background.
      </p>

      <H2 id="setup">Setup</H2>
      <CodeBlock
        title="server.ts"
        code={`
import { Hono } from "hono";
import { caip2 } from "hashchain402";
import { ChannelStore, ClaimScheduler, ViemChainAdapter, hashchain402, serve } from "hashchain402/seller";

const store = new ChannelStore("./seller.db");
const adapter = new ViemChainAdapter({ publicClient, walletClient, hub }); // walletClient = the seller's key
const scheduler = new ClaimScheduler({ store, adapter });
scheduler.start(); // checks every channel every 15 s (expiry-driven claims)

const app = new Hono();
app.get(
  "/quote",
  hashchain402({ adapter, store, scheduler, network: caip2(chainId), hub, asset: usdc, payTo: walletClient.account.address, unitPrice: 1000n }),
  (c) => c.json({ quote: 42 }),
);
await serve(app.fetch, { port: 3000 }); // or export app.fetch to any fetch-compatible server
`}
      />
      <p>
        <code>serve(fetchHandler, {`{ port?, hostname? }`})</code> is a minimal <code>node:http</code> bridge (defaults: <code>127.0.0.1</code>, a random free port) so you do not need{" "}
        <code>@hono/node-server</code>.
      </p>

      <H2 id="middleware">The middleware: <code>hashchain402(options)</code></H2>
      <Table
        head={["Option", "Type", "Default", "Meaning"]}
        rows={[
          [<code key="k">adapter</code>, <code key="t">ChainAdapter</code>, "required", "Reads channels; the scheduler uses it to claim."],
          [<code key="k">store</code>, <code key="t">ChannelStore</code>, "required", "Durable channel state."],
          [<code key="k">network</code>, <code key="t">string</code>, "required", <>CAIP-2 id, e.g. <code>caip2(31337)</code> = <code>&quot;eip155:31337&quot;</code>.</>],
          [<code key="k">hub</code>, <code key="t">Address</code>, "required", "ChannelHub address."],
          [<code key="k">asset</code>, <code key="t">Address</code>, "required", "ERC-20 the channel must be denominated in."],
          [<code key="k">payTo</code>, <code key="t">Address</code>, "required", "Seller address; channels must name it as seller."],
          [<code key="k">unitPrice</code>, <code key="t">bigint</code>, "required", "Token atomic units per chain step."],
          [<code key="k">units</code>, <code key="t">number | (c) =&gt; number</code>, "1", "Units charged per request, fixed or computed per request."],
          [<code key="k">minUnits</code>, <code key="t">number</code>, "100", <>Smallest channel advertised in <code>extra.minUnits</code>. Advisory.</>],
          [<code key="k">maxTimeoutSeconds</code>, <code key="t">number</code>, "60", "Advertised; also part of the expiry check."],
          [<code key="k">expiryMarginSeconds</code>, <code key="t">number</code>, "120", <>A channel needs more than <code>maxTimeoutSeconds + expiryMarginSeconds</code> left, else <code>channel_expiring</code>.</>],
          [<code key="k">cacheTtlMs</code>, <code key="t">number</code>, "30000", "Re-read the channel from chain when the cached row is older."],
          [<code key="k">maxStepsPerPayment</code>, <code key="t">number</code>, "4000", "Largest single advance accepted (bounds hashing per request)."],
          [<code key="k">scheduler</code>, <code key="t">ClaimScheduler</code>, "none", "Notified after each accepted payment; never blocks the response."],
          [<code key="k">description</code>, <code key="t">string</code>, "none", <><code>resource.description</code> in the 402.</>],
          [<code key="k">mimeType</code>, <code key="t">string</code>, "none", <><code>resource.mimeType</code> in the 402.</>],
          [<code key="k">now</code>, <code key="t">() =&gt; number</code>, "wall clock", "Unix seconds."],
        ]}
      />
      <p>
        The advertised requirement has <code>amount = unitPrice × units</code> and <code>extra = {`{ hub, unitPrice, minUnits, hash: "keccak256-tagged-v1", paymentFlow: "authorization" }`}</code>.
      </p>

      <H3 id="verification">What it checks, in order</H3>
      <ol>
        <li>Envelope: base64 JSON, 32-byte <code>channelId</code> and <code>preimage</code>, positive integer <code>index</code>, x402 version 2, scheme, network, hub.</li>
        <li>Load the channel (cached; read from chain on first sight or when stale).</li>
        <li>The channel names this seller and asset, is open, and does not expire too soon.</li>
        <li>
          <code>index</code> advances and pays at least the price; it stays within <code>maxUnits</code> and <code>maxStepsPerPayment</code>.
        </li>
        <li>The preimage hashes forward to the last accepted value.</li>
        <li>Persist (conditional SQLite write), then run the handler and set <code>PAYMENT-RESPONSE</code>.</li>
      </ol>
      <p>
        Payments on one channel are serialised with a per-channel lock. A rejected payment gets a 402 whose <code>error</code> is one of the <DocLink href="/docs/protocol#errors">error codes</DocLink>, plus a
        human-readable <code>message</code> in the body.
      </p>

      <H2 id="store">The store: <code>ChannelStore</code></H2>
      <p>
        SQLite through Node&apos;s built-in <code>node:sqlite</code>, one row per channel. Every write is synchronous and durable (WAL and <code>synchronous = FULL</code> for file databases) before the caller
        continues, so a payment is on disk before the paid response is produced. <code>new ChannelStore()</code> uses <code>:memory:</code> for tests.
      </p>
      <p>
        Methods: <code>get</code>, <code>list</code>, <code>syncFromChain</code> (never moves local progress backwards), <code>recordPayment</code>, <code>markClaimed</code>, <code>markClosed</code>,{" "}
        <code>claims</code> (history), <code>close</code>.
      </p>
      <Callout kind="note" title="Lost your database?">
        <p>
          The store resyncs from the on-chain tip. The buyer&apos;s next payment hashes forward to that tip, so it re-proves every unclaimed unit. Revenue is lost only if the buyer never pays again before expiry.
        </p>
      </Callout>

      <H2 id="scheduler">Claims: <code>ClaimScheduler</code></H2>
      <p>Claims a channel when any trigger holds, strictly one transaction at a time across all channels (one signer, no nonce races):</p>
      <Table
        head={["Policy field", "Default", "Trigger"]}
        rows={[
          [<code key="k">thresholdUnits</code>, "500", "Unclaimed units reach this."],
          [<code key="k">maxStepsPerClaim</code>, "4000", <><code>ChannelHub.MAX_STEPS_PER_CLAIM</code>.</>],
          [<code key="k">stepsMargin</code>, "400", <>Unclaimed steps reach <code>maxStepsPerClaim − stepsMargin</code>.</>],
          [<code key="k">expiryMarginSeconds</code>, "600", "A channel with anything unclaimed is this close to expiry."],
        ]}
      />
      <CodeBlock
        code={`
const scheduler = new ClaimScheduler({
  store,
  adapter,
  policy: { thresholdUnits: 2_000 },
  onClaim: (e) => console.log(e.reason, e.steps, e.explorer),
  onError: (channelId, err) => console.error(channelId, err),
});
scheduler.start();                 // tick() every 15 s
await scheduler.flush();           // claim every channel with unclaimed units now
await scheduler.close(channelId);  // final claim + ChannelHub.close: buyer refunded at once
await scheduler.idle();            // wait for queued claims
`}
      />
      <p>
        A backlog above 4,000 steps is claimed in chunks; each chunk&apos;s value is obtained by hashing the latest value forward, so the seller never needs anything but its latest value. Claims revert at or after{" "}
        <code>expiry</code>.
      </p>

      <H2 id="adapter">Chain adapters</H2>
      <p>
        Everything the seller needs from a chain is the small <code>ChainAdapter</code> interface:
      </p>
      <CodeBlock
        code={`
interface ChainAdapter {
  readChannel(channelId: Hex): Promise<OnchainChannel | null>;            // null if it does not exist
  claim(channelId: Hex, preimage: Hex, steps: number): Promise<{ txHash: string }>;
  close(channelId: Hex, preimage?: Hex, steps?: number): Promise<{ txHash: string }>;
  explorerTx(txHash: string): string;
}
`}
      />
      <ul>
        <li>
          <code>ViemChainAdapter</code>: any standard EVM JSON-RPC. Writes simulate, send, wait for the receipt and throw on revert. Optional <code>explorerTxBase</code>.
        </li>
        <li>
          <code>TachiChainAdapter</code> (from <code>hashchain402/tachi</code>): Tachi Signet, Schnorr-signed transactions, gas in sats.
        </li>
        <li>
          <code>MemoryChainAdapter</code>: over a <code>MemoryHub</code>, for tests.
        </li>
      </ul>
      <p>
        Implementers: <code>claim</code> and <code>close</code> must resolve only once the transaction is included <em>and succeeded</em>; the scheduler marks units claimed only after <code>claim</code> resolves.
      </p>
      <Callout kind="tip" title="Rate-limited RPCs">
        <p>
          The Tachi public RPC rate-limits <code>evmCall</code>. The live Tachi run sets <code>cacheTtlMs: 10 * 60_000</code>; the seller&apos;s own store is authoritative between claims.
        </p>
      </Callout>
    </>
  );
}
