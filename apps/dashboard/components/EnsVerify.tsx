"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPublicClient, http, toCoinType, type Address, type Hex } from "viem";
import { sepolia } from "viem/chains";
import { getEnsResolver, normalize } from "viem/ens";
import type { RecordedOffer } from "@/lib/data";
import { EXPLORER, repoFile } from "@/lib/site";
import {
  EnsKeys,
  EnsRecordError,
  EnsSellerResolver,
  PaymentBindingError,
  decodeInteropList,
  parseCaip10,
  requireBinding,
  viemEnsReader,
  type EnsReader,
  type EnsSeller,
  type PaymentRequirements,
  type PaymentTerms,
} from "@/lib/sdk";

/** Public Sepolia RPC (no key). Override with NEXT_PUBLIC_SEPOLIA_RPC at build time. */
const RPC = process.env.NEXT_PUBLIC_SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";
const ENS_APP = "https://sepolia.app.ens.domains";
const SEPOLIA_SCAN = "https://sepolia.etherscan.io";
const TACHI_CHAIN_ID = 1413695561;
const EXAMPLES = ["riskdesk.hashchain402.eth", "hashchain402.eth", "no-such-seller-hc402.eth"];

interface ReadLog {
  texts: Record<string, string | null>;
  data: Record<string, Hex | null>;
  addr: { coinType: bigint; value: Address | null }[];
}

type Result =
  | { status: "idle" }
  | { status: "loading"; name: string }
  | { status: "invalid"; name: string; message: string }
  | { status: "done"; name: string; ms: number; resolver: Address | null; log: ReadLog; seller?: EnsSeller; recordError?: string; rpcError?: string };

/** Wrap the SDK's reader so the page can show every record the resolver read, as it read it. */
function recording(inner: EnsReader): { reader: EnsReader; log: ReadLog } {
  const log: ReadLog = { texts: {}, data: {}, addr: [] };
  return {
    log,
    reader: {
      text: async (n, k) => (log.texts[k] = await inner.text(n, k)),
      data: async (n, k) => (log.data[k] = await inner.data(n, k)),
      async addr(n, coinType) {
        const value = await inner.addr(n, coinType);
        log.addr.push({ coinType, value });
        return value;
      },
    },
  };
}

type Verdict = { ok: true } | { ok: false; code: string; message: string };

/** The SDK's own check (packages/buyer/src/binding.ts), exactly as paidFetch(name) runs it on a 402. */
function bind(offer: PaymentRequirements, terms: PaymentTerms, name: string): Verdict {
  try {
    requireBinding([offer], terms, name);
    return { ok: true };
  } catch (e) {
    if (e instanceof PaymentBindingError) return { ok: false, code: e.code, message: e.message };
    return { ok: false, code: "error", message: (e as Error).message };
  }
}

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function Addr({ a, chainId, kind = "address" }: { a: string; chainId?: number; kind?: "address" | "token" }) {
  const code = <code className="ens-hex">{a}</code>;
  if (chainId === TACHI_CHAIN_ID)
    return (
      <a href={`${EXPLORER}/address/${a}`} target="_blank" rel="noreferrer" title="Open in the Tachi Signet explorer">
        {code}&nbsp;↗
      </a>
    );
  if (chainId === sepolia.id)
    return (
      <a href={`${SEPOLIA_SCAN}/address/${a}`} target="_blank" rel="noreferrer" title="Open on Sepolia Etherscan">
        {code}&nbsp;↗
      </a>
    );
  return code;
}

const unset = <span className="muted">not set</span>;

export default function EnsVerify({ offer }: { offer?: RecordedOffer }) {
  const defaultName = offer?.ensName ?? "riskdesk.hashchain402.eth";
  const [input, setInput] = useState(defaultName);
  const [result, setResult] = useState<Result>({ status: "idle" });
  const seq = useRef(0);

  const resolve = useCallback(async (raw: string) => {
    const id = ++seq.current;
    const trimmed = raw.trim();
    let name: string;
    try {
      if (!trimmed) throw new Error("Type an ENS name, for example riskdesk.hashchain402.eth.");
      name = normalize(trimmed);
      if (!name.includes(".")) throw new Error(`"${trimmed}" is not a full ENS name (expected something like name.eth).`);
    } catch (e) {
      setResult({ status: "invalid", name: trimmed, message: (e as Error).message.split("\n")[0] ?? "Invalid ENS name." });
      return;
    }
    setResult({ status: "loading", name });
    const t0 = performance.now();
    const client = createPublicClient({ chain: sepolia, transport: http(RPC, { retryCount: 1, timeout: 15_000 }) });
    const { reader, log } = recording(viemEnsReader(client));
    // ttlMs 0: every click reads Sepolia again, nothing cached in the page.
    const names = new EnsSellerResolver({ reader, ttlMs: 0 });
    const [resolverAddr, outcome] = await Promise.all([
      getEnsResolver(client, { name }).then((a) => (BigInt(a) === 0n ? null : a), () => null),
      names.resolveSeller(name).then(
        (seller) => ({ seller }),
        (e: unknown) => (e instanceof EnsRecordError ? { recordError: e.message } : { rpcError: (e as Error).message.split("\n")[0] }),
      ),
    ]);
    if (id !== seq.current) return; // a newer lookup started
    setResult({ status: "done", name, ms: Math.round(performance.now() - t0), resolver: resolverAddr, log, ...outcome });
  }, []);

  // Resolve the seller name once on load, so the page shows live records without a click.
  useEffect(() => {
    void resolve(defaultName);
  }, [resolve, defaultName]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void resolve(input);
  };

  const impostor: PaymentRequirements | undefined = offer && { ...offer.genuine, payTo: offer.impostorPayTo };

  return (
    <section className="panel ens-panel" id="ens" aria-labelledby="ens-h">
      <div className="panel-head">
        <h2 id="ens-h">Verify a seller by its ENS name</h2>
        <span className="tag live-tag">live · Sepolia ENSv2</span>
      </div>
      <p className="hint">
        x402 has no payee check: whoever answers the endpoint names the <code>payTo</code>. The agent instead calls the seller by name. This panel reads the name&apos;s records from Sepolia right now, in your
        browser, with the SDK&apos;s <code>EnsSellerResolver</code>, then runs the SDK&apos;s <code>requireBinding</code> (what <code>paidFetch(name)</code> runs on every 402) against two offers.
      </p>

      <form className="ens-form" onSubmit={onSubmit} role="search">
        <label htmlFor="ens-name" className="sr-only">
          ENS name
        </label>
        <input id="ens-name" className="ens-input" value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder="name.eth" />
        <button type="submit" className="btn primary" disabled={result.status === "loading"}>
          {result.status === "loading" ? "Resolving…" : "Resolve"}
        </button>
      </form>
      <p className="ens-try small muted">
        Try:{" "}
        {EXAMPLES.map((n, i) => (
          <span key={n}>
            {i > 0 && " · "}
            <button
              type="button"
              className="linkish"
              onClick={() => {
                setInput(n);
                void resolve(n);
              }}
            >
              {n}
            </button>
          </span>
        ))}
      </p>

      <div aria-live="polite">
        {result.status === "loading" && <p className="banner">Reading {result.name} from Sepolia through the ENS Universal Resolver…</p>}
        {result.status === "invalid" && <p className="banner warn">{result.message}</p>}
        {result.status === "done" && <Resolved r={result} offer={offer} impostor={impostor} />}
      </div>

      <p className="small muted ens-foot">
        Runs <a href={repoFile("packages/ens/src/resolver.ts")}>packages/ens/src/resolver.ts</a>, <a href={repoFile("packages/ens/src/records.ts")}>records.ts</a> and{" "}
        <a href={repoFile("packages/buyer/src/binding.ts")}>packages/buyer/src/binding.ts</a> unchanged, bundled into this page, over the public RPC <code>{new URL(RPC).host}</code>. No key, no server call.{" "}
        <Link href="/docs/ens">How the records work →</Link>
      </p>
    </section>
  );
}

function Resolved({ r, offer, impostor }: { r: Extract<Result, { status: "done" }>; offer?: RecordedOffer; impostor?: PaymentRequirements }) {
  const hubText = r.log.texts[EnsKeys.hub];
  let hub: ReturnType<typeof parseCaip10> | undefined;
  try {
    hub = hubText ? parseCaip10(hubText) : undefined;
  } catch {
    hub = undefined;
  }
  const pref = r.log.data[EnsKeys.paymentPreference];
  let prefs: ReturnType<typeof decodeInteropList> | undefined;
  try {
    prefs = pref ? decodeInteropList(pref) : undefined;
  } catch {
    prefs = undefined;
  }
  const payToRead = r.log.addr[0];
  const anyRecord = Object.values(r.log.texts).some(Boolean) || !!pref || !!payToRead?.value;

  const rows: [ReactNode, ReactNode, ReactNode][] = [
    [<code key="k">text {EnsKeys.endpoint}</code>, "ENSIP-26", r.log.texts[EnsKeys.endpoint] ? <code className="ens-hex">{r.log.texts[EnsKeys.endpoint]}</code> : unset],
    [<code key="k">text {EnsKeys.context}</code>, "ENSIP-26", r.log.texts[EnsKeys.context] ?? unset],
    [<code key="k">text {EnsKeys.schemes}</code>, "hashchain402", r.log.texts[EnsKeys.schemes] ? <code>{r.log.texts[EnsKeys.schemes]}</code> : unset],
    [
      <code key="k">text {EnsKeys.hub}</code>,
      "CAIP-10",
      hubText ? (
        <>
          <code className="ens-hex">{hubText}</code>
          {hub && (
            <span className="ens-sub">
              ChannelHub <Addr a={hub.address} chainId={hub.chainId} /> on {hub.network}
            </span>
          )}
        </>
      ) : (
        unset
      ),
    ],
    [
      <code key="k">data {EnsKeys.paymentPreference}</code>,
      "ENSIP-31 / ERC-7930",
      pref ? (
        <>
          <code className="ens-hex">{pref}</code>
          {prefs?.map((p, i) => (
            <span className="ens-sub" key={i}>
              decoded: {p.address ? <>token <Addr a={p.address} chainId={p.chainId} kind="token" /></> : "native asset"} on {p.network}
            </span>
          ))}
        </>
      ) : (
        unset
      ),
    ],
    [
      <code key="k">addr({payToRead ? payToRead.coinType.toString() : hub ? toCoinType(hub.chainId).toString() : "coinType"})</code>,
      "ENSIP-9/11",
      payToRead?.value ? (
        <>
          <Addr a={payToRead.value} chainId={hub?.chainId} />
          <span className="ens-sub">payTo: the address for {hub?.network ?? "the hub's chain"} (coinType 0x80000000 | chainId)</span>
        </>
      ) : (
        <span className="muted">{hub ? "not set" : "not read (needs the hub record to pick the coinType)"}</span>
      ),
    ],
  ];

  return (
    <div className="ens-result">
      <p className="ens-meta small muted">
        <a href={`${ENS_APP}/${r.name}`} target="_blank" rel="noreferrer">
          {r.name} in the Sepolia ENS app ↗
        </a>
        {r.resolver && (
          <>
            {" · "}resolver <Addr a={r.resolver} chainId={sepolia.id} />
          </>
        )}
        {" · "}read in {r.ms} ms
      </p>

      {r.rpcError && <p className="banner warn">Could not read Sepolia: {r.rpcError}. The public RPC may be rate-limiting; try again in a moment.</p>}
      {!r.rpcError && !anyRecord && (
        <p className="banner warn">
          <strong>{r.name}</strong> has no hashchain402 seller records on Sepolia{r.resolver ? "" : " (no resolver: the name is not registered, or has no resolver set)"}. An agent calling{" "}
          <code>paidFetch(&quot;{r.name}&quot;)</code> stops here and pays nothing.
        </p>
      )}

      {anyRecord && (
        <div className="table-wrap">
          <table className="ens-table">
            <thead>
              <tr>
                <th scope="col">Record (live from ENS)</th>
                <th scope="col">Standard</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([k, std, v], i) => (
                <tr key={i}>
                  <td>{k}</td>
                  <td className="small muted">{std}</td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {r.recordError && anyRecord && (
        <p className="banner warn">
          Not a usable seller: <code>{r.recordError}</code>. The resolver throws <code>EnsRecordError</code>, so <code>paidFetch</code> stops before any request is paid.
        </p>
      )}

      {r.seller && (
        <p className="banner live">
          ⇒ The agent pays <code className="ens-hex">{r.seller.endpoint}</code> only via <code>{r.seller.schemes.join(",")}</code> on <code>{r.seller.terms.network}</code>, to payTo{" "}
          <code className="ens-hex">{r.seller.terms.payTo}</code>.
        </p>
      )}

      {r.seller && offer && impostor && <Binding seller={r.seller} offer={offer} impostor={impostor} />}
    </div>
  );
}

function Binding({ seller, offer, impostor }: { seller: EnsSeller; offer: RecordedOffer; impostor: PaymentRequirements }) {
  const t = seller.terms;
  const genuine = offer.genuine as PaymentRequirements;
  const offers = [
    { key: "genuine", title: "Genuine 402", sub: `served by the seller in the recorded Tachi run${offer.recorded ? ` (${offer.recorded.slice(0, 10)})` : ""}`, req: genuine },
    { key: "impostor", title: "Impostor 402", sub: "the same offer with payTo swapped, as the run's impostor endpoint served it", req: impostor },
  ];
  const fields: { label: string; ens: string; get: (r: PaymentRequirements) => string; chainId?: number; kind?: "token" }[] = [
    { label: "payTo", ens: t.payTo, get: (r) => r.payTo, chainId: hubChain(t.network) },
    { label: "network", ens: t.network, get: (r) => r.network },
    { label: "extra.hub", ens: t.hub, get: (r) => r.extra.hub, chainId: hubChain(t.network) },
    { label: "asset", ens: t.asset, get: (r) => r.asset, chainId: hubChain(t.network), kind: "token" },
  ];
  const verdicts = offers.map((o) => ({ ...o, v: bind(o.req, t, seller.name) }));
  const isAddr = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);

  return (
    <div className="ens-binding">
      <h3>Binding check: two 402 offers for this endpoint</h3>
      <p className="small muted">
        Left column: live from ENS, just now. Offer columns: the x402 <code>PaymentRequirements</code> rebuilt from <code>{offer.source}</code> (price {genuine.amount} units per call). The check compares payTo,
        network, hub and asset; any difference refuses the 402 before a channel is opened or a preimage revealed.
      </p>
      <div className="table-wrap">
        <table className="ens-table ens-cmp">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Published by {seller.name} (ENS)</th>
              {offers.map((o) => (
                <th scope="col" key={o.key}>
                  {o.title} (offer)
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.label}>
                <td>
                  <code>{f.label}</code>
                </td>
                <td>{isAddr(f.ens) ? <Addr a={f.ens} chainId={f.chainId} kind={f.kind} /> : <code>{f.ens}</code>}</td>
                {offers.map((o) => {
                  const v = f.get(o.req);
                  const ok = f.label === "network" ? v === f.ens : same(v, f.ens);
                  return (
                    <td key={o.key} className={ok ? "cell-ok" : "cell-bad"}>
                      <span aria-label={ok ? "matches" : "differs"}>{ok ? "✓ " : "✗ "}</span>
                      {isAddr(v) ? <Addr a={v} chainId={f.chainId} kind={f.kind} /> : <code>{v}</code>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid2 ens-verdicts">
        {verdicts.map((o) => (
          <div key={o.key} className={`card verdict ${o.v.ok ? "ok" : "no"}`}>
            <span className="mono-label">{o.title}</span>
            <p className="small muted">{o.sub}</p>
            {o.v.ok ? (
              <p className="verdict-line good-text">
                <strong>Would pay.</strong> Every field matches what the name publishes.
              </p>
            ) : (
              <>
                <p className="verdict-line bad-text">
                  <strong>Refused:</strong> <code>{o.v.code}</code>
                </p>
                <p className="small ens-msg">
                  <code>PaymentBindingError</code>: {o.v.message}
                </p>
              </>
            )}
          </div>
        ))}
      </div>
      {seller.name !== offer.ensName && (
        <p className="small muted">
          Both offers are {offer.ensName ?? "the demo seller"}&apos;s. Checked against {seller.name}&apos;s terms, a genuine refusal means this name would never pay that seller&apos;s endpoint.
        </p>
      )}
    </div>
  );
}

function hubChain(network: string): number | undefined {
  const m = /^eip155:(\d+)$/.exec(network);
  return m ? Number(m[1]) : undefined;
}
