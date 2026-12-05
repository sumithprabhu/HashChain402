"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { emptyState, isRunEvent, reduce, x402Equivalent, type RunEvent, type RunLog, type RunState } from "@/lib/events";

type Mode = "idle" | "replay" | "live" | "done";

function useAnimatedNumber(target: number, ms = 600): number {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = Math.round(a + (target - a) * eased);
      setValue(v);
      from.current = v;
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

const LABEL: Record<RunEvent["type"], string> = {
  setup: "setup",
  grant: "grant",
  open: "open",
  pay: "pay",
  slice: "slice",
  refused: "refused",
  claim: "claim",
  rejected: "rejected",
  summary: "summary",
  error: "error",
};

const shortTx = (url: string) => {
  const h = url.split("/").pop() ?? url;
  return h.length > 14 ? `${h.slice(0, 8)}…${h.slice(-4)}` : h;
};

function offset(first: string | undefined, t: string): string {
  const a = first ? Date.parse(first) : NaN;
  const b = Date.parse(t);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "";
  const s = Math.max(0, (b - a) / 1000);
  return s < 60 ? `+${s.toFixed(1)}s` : `+${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s`;
}

export default function LiveRun({ replay }: { replay: RunLog }) {
  const [state, setState] = useState<RunState>(emptyState);
  const [mode, setMode] = useState<Mode>("idle");
  const [source, setSource] = useState<"replay" | "live">("replay");
  const [speed, setSpeed] = useState(1);
  const [live, setLive] = useState<{ available: boolean; reason?: string } | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const cancel = useRef<() => void>(() => {});
  const timeline = useRef<HTMLOListElement>(null);
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const push = useCallback((e: RunEvent) => setState((s) => reduce(s, e)), []);

  const startReplay = useCallback(
    (why?: string) => {
      cancel.current();
      setNotice(why);
      setSource("replay");
      setState(emptyState());
      setMode("replay");
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      cancel.current = () => {
        stopped = true;
        if (timer) clearTimeout(timer);
      };
      const evs = replay.events;
      let i = 0;
      const next = () => {
        if (stopped) return;
        if (i >= evs.length) {
          setMode("done");
          return;
        }
        const e = evs[i]!;
        push(e);
        const nxt = evs[i + 1];
        i++;
        const real = nxt ? Date.parse(nxt.t) - Date.parse(e.t) : 0;
        const base = Number.isFinite(real) ? Math.min(1400, Math.max(nxt?.type === "pay" ? 450 : 700, real)) : 700;
        timer = setTimeout(next, base / speedRef.current);
      };
      timer = setTimeout(next, 250);
    },
    [replay.events, push],
  );

  const startLive = useCallback(async () => {
    cancel.current();
    setNotice(undefined);
    setSource("live");
    setState(emptyState());
    setMode("live");
    const ctrl = new AbortController();
    cancel.current = () => ctrl.abort();
    let failed: string | undefined;
    try {
      const res = await fetch("/api/run", { method: "POST", signal: ctrl.signal });
      if (!res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      let sawEvent = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const raw = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!raw) continue;
          let e: unknown;
          try {
            e = JSON.parse(raw);
          } catch {
            continue;
          }
          if (!isRunEvent(e)) continue;
          if (e.type === "error" && !sawEvent) {
            // refused before anything ran (not configured, busy, rate limited): fall back to replay
            failed = e.msg;
            continue;
          }
          sawEvent = true;
          push(e);
        }
      }
      if (!res.ok && !failed) failed = `Live run unavailable (HTTP ${res.status}).`;
    } catch (e) {
      if (ctrl.signal.aborted) return;
      failed = `Live run failed: ${(e as Error).message}`;
    }
    if (failed) {
      startReplay(`${failed} Showing the replay instead.`);
      return;
    }
    setMode("done");
  }, [push, startReplay]);

  useEffect(() => {
    fetch("/api/run", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { available: boolean; reason?: string }) => setLive(j))
      .catch(() => setLive({ available: false, reason: "Live-run endpoint unreachable." }));
    startReplay();
    return () => cancel.current();
  }, [startReplay]);

  useEffect(() => {
    const el = timeline.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.events.length]);

  const paid = useAnimatedNumber(state.paidCalls);
  const x402 = useAnimatedNumber(x402Equivalent(state));
  const onchain = state.paymentTxs;
  const first = state.events[0]?.t;
  const running = mode === "replay" || mode === "live";
  const isSample = source === "replay" && replay.sample;
  const ratio = onchain > 0 && state.paidCalls > 0 ? state.paidCalls / onchain : 0;

  return (
    <section className="panel" id="live" aria-labelledby="live-h">
      <div className="panel-head">
        <h2 id="live-h">{source === "live" ? "Live run on Tachi Signet" : isSample ? "Replay: sample run" : "Replay: last real run"}</h2>
        <div className="controls">
          <button className="btn" onClick={() => startReplay()} disabled={mode === "live"}>
            {replay.sample ? "Replay sample run" : "Replay last real run"}
          </button>
          <button
            className="btn primary"
            onClick={startLive}
            disabled={running && mode === "live"}
            title={live && !live.available ? live.reason : "Runs a real buyer agent against the live seller with a server-side funded wallet"}
          >
            {mode === "live" ? "Running on Tachi…" : "Run live on Tachi"}
          </button>
          <label className="speed">
            speed
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} disabled={mode === "live"}>
              <option value={0.5}>0.5×</option>
              <option value={1}>1×</option>
              <option value={2}>2×</option>
              <option value={4}>4×</option>
            </select>
          </label>
        </div>
      </div>

      {isSample && (
        <p className="banner sample" role="note">
          <strong>Sample data, not a live run.</strong> {replay.note ?? "Built from the real Tachi smoke-test transactions."} Every explorer link below is a real Tachi Signet transaction.
        </p>
      )}
      {source === "replay" && !replay.sample && (
        <p className="banner" role="note">
          Replaying the recorded events of the last real run on Tachi Signet (<code>{replay.source}</code>). Explorer links are the real transactions.
        </p>
      )}
      {source === "live" && (
        <p className="banner live" role="status">
          Streaming events from a real run on Tachi Signet. Each on-chain step waits for a Bitcoin-anchored block, so this takes a few minutes.
        </p>
      )}
      {notice && (
        <p className="banner warn" role="alert">
          {notice}
        </p>
      )}
      {live && !live.available && !notice && mode !== "live" && <p className="hint">Live button: {live.reason} The replay above shows the same flow.</p>}

      <div className="stats">
        <div className="stat big">
          <span className="stat-label">Paid API calls</span>
          <span className="stat-value">{paid.toLocaleString()}</span>
          <span className="stat-sub">0 signatures per call: each payment is one keccak256 preimage</span>
        </div>
        <div className="stat good">
          <span className="stat-label">On-chain transactions (Hashchain402)</span>
          <span className="stat-value">{onchain}</span>
          <span className="stat-sub">
            payment path: channel open + claim{state.otherTxs ? ` (plus ${state.otherTxs} other: owner grant, rejected demo${source === "replay" && replay.sample ? ", deploys" : ""})` : ""}
          </span>
        </div>
        <div className="stat bad">
          <span className="stat-label">Per-call x402 would need</span>
          <span className="stat-value">{x402.toLocaleString()}</span>
          <span className="stat-sub">transactions: one settlement per paid call</span>
        </div>
      </div>

      <div className="bars" aria-hidden="true">
        <div className="bar-row">
          <span>x402 exact</span>
          <div className="bar">
            <div className="fill bad" style={{ width: x402Equivalent(state) > 0 ? "100%" : "0%" }} />
          </div>
          <span className="bar-n">{x402}</span>
        </div>
        <div className="bar-row">
          <span>hashchain</span>
          <div className="bar">
            <div className="fill good" style={{ width: x402Equivalent(state) > 0 ? `${Math.max(1, (onchain / x402Equivalent(state)) * 100)}%` : "0%" }} />
          </div>
          <span className="bar-n">{onchain}</span>
        </div>
        {ratio >= 2 && <p className="ratio">{Math.round(ratio)}× fewer transactions</p>}
      </div>

      <div className="grid2">
        <div className="slice card">
          <h3>Sub-agent slice</h3>
          {state.slice ? (
            <>
              <p className="muted">Budget delegated by handing over one hash value: it can pay up to {state.slice.units} units and no further.</p>
              <div className={`meter ${state.slice.refusedAt !== undefined || state.refused > 0 ? "exhausted" : ""}`}>
                <div className="meter-fill" style={{ width: `${Math.min(100, (state.slice.used / Math.max(1, state.slice.units)) * 100)}%` }} />
              </div>
              <p className="meter-label">
                {Math.min(state.slice.used, state.slice.units)} / {state.slice.units} units spent
                {state.refused > 0 && <span className="tag bad">call {state.slice.refusedAt ?? state.slice.units + 1} refused (HTTP 402)</span>}
              </p>
            </>
          ) : (
            <p className="muted">Waiting for the buyer to delegate a slice…</p>
          )}
        </div>
        <div className="card">
          <h3>Rejected actions</h3>
          <ul className="checks">
            <li className={state.refused > 0 ? "on" : ""}>Sub-agent overspend refused off-chain {state.refused > 0 ? "✓" : "…"}</li>
            <li className={state.rejected > 0 ? "on" : ""}>Unauthorized action rejected by the contract {state.rejected > 0 ? "✓" : "…"}</li>
          </ul>
          <p className="muted small">Units claimed on-chain: {state.unitsClaimed}</p>
        </div>
      </div>

      <h3 className="tl-h">Event timeline</h3>
      <ol className="timeline" ref={timeline} aria-live="polite">
        {state.events.map((e, i) => (
          <li key={i} className={`ev ev-${e.type}`}>
            <span className="ev-time">{offset(first, e.t)}</span>
            <span className={`ev-type t-${e.type}`}>{LABEL[e.type]}</span>
            <span className="ev-msg">
              {e.msg}
              {e.gas !== undefined && <span className="gas"> · gas {e.gas.toLocaleString()}</span>}
              {e.tx && (
                <>
                  {" "}
                  <a href={e.tx} target="_blank" rel="noreferrer" className="tx">
                    tx {shortTx(e.tx)} ↗
                  </a>
                </>
              )}
            </span>
          </li>
        ))}
        {running && <li className="ev pending">…</li>}
      </ol>

      {state.summary && (
        <div className="summary card">
          <h3>Summary</h3>
          <dl>
            <div>
              <dt>Paid calls</dt>
              <dd>{state.summary.paidCalls ?? state.paidCalls}</dd>
            </div>
            <div>
              <dt>Refused calls</dt>
              <dd>{state.summary.refusedCalls ?? state.refused}</dd>
            </div>
            <div>
              <dt>Payment-path txs</dt>
              <dd>{state.summary.onchainTxs ?? onchain}</dd>
            </div>
            {state.summary.allTxs !== undefined && (
              <div>
                <dt>All on-chain txs</dt>
                <dd>{state.summary.allTxs}</dd>
              </div>
            )}
            <div>
              <dt>Per-call x402 equivalent</dt>
              <dd>{x402Equivalent(state)}</dd>
            </div>
            <div>
              <dt>Units claimed</dt>
              <dd>{state.summary.unitsClaimed ?? state.unitsClaimed}</dd>
            </div>
            {state.summary.satsSpent !== undefined && (
              <div>
                <dt>Gas, sats</dt>
                <dd>{state.summary.satsSpent.toLocaleString()}</dd>
              </div>
            )}
            {state.summary.wallMs !== undefined && (
              <div>
                <dt>Wall time</dt>
                <dd>{(state.summary.wallMs / 1000).toFixed(1)} s</dd>
              </div>
            )}
          </dl>
          {state.summary.links.length > 0 && (
            <p className="links">
              {state.summary.links.map((l) => (
                <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className={/^REJECTED/i.test(l.label) ? "bad-link" : undefined}>
                  {l.label} ↗
                </a>
              ))}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
