// Event schema shared with the producer `runLiveDemo(opts, onEvent)` in examples/tachi-live/src/run.ts.

export const EVENT_TYPES = ["setup", "grant", "open", "pay", "slice", "refused", "claim", "rejected", "summary", "error"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface RunEvent {
  t: string; // ISO timestamp
  type: EventType;
  msg: string;
  tx?: string; // explorer URL
  gas?: number;
  data?: Record<string, unknown>;
}

/** A run log as the page consumes it, whatever file it came from. */
export interface RunLog {
  events: RunEvent[];
  /** true for the hand-assembled sample; never presented as a live run. */
  sample: boolean;
  source: string; // repo path the log was read from
  note?: string;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
const pick = (d: Record<string, unknown> | undefined, ...keys: string[]): number | undefined => {
  if (!d) return undefined;
  for (const k of keys) {
    const v = num(d[k]);
    if (v !== undefined) return v;
  }
  return undefined;
};

export function isRunEvent(x: unknown): x is RunEvent {
  if (!x || typeof x !== "object") return false;
  const e = x as Record<string, unknown>;
  return typeof e.type === "string" && (EVENT_TYPES as readonly string[]).includes(e.type) && typeof e.msg === "string";
}

/** Accepts an array of events, `{ events: [...] }`, or NDJSON text. */
export function parseRunLog(raw: unknown): { events: RunEvent[]; meta: Record<string, unknown> } {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    try {
      const whole = JSON.parse(trimmed) as unknown;
      if (Array.isArray(whole) || (whole && typeof whole === "object" && "events" in whole)) return parseRunLog(whole);
      if (isRunEvent(whole)) return { events: [whole], meta: {} };
    } catch {
      /* not a single JSON document: treat as NDJSON */
    }
    const events = trimmed
      .split("\n")
      .map((l) => {
        try {
          return JSON.parse(l) as unknown;
        } catch {
          return undefined;
        }
      })
      .filter(isRunEvent);
    return { events, meta: {} };
  }
  if (Array.isArray(raw)) return { events: raw.filter(isRunEvent), meta: {} };
  if (raw && typeof raw === "object" && Array.isArray((raw as { events?: unknown }).events)) {
    const { events, ...meta } = raw as { events: unknown[] };
    return { events: events.filter(isRunEvent), meta };
  }
  return { events: [], meta: {} };
}

export interface Summary {
  paidCalls?: number;
  refusedCalls?: number;
  /** payment-path transactions (channel open + claims) */
  onchainTxs?: number;
  /** every on-chain transaction of the run, including the owner grant and the rejected action */
  allTxs?: number;
  perCallX402?: number;
  unitsClaimed?: number;
  satsSpent?: number;
  wallMs?: number;
  links: { label: string; url: string }[];
}

export interface RunState {
  events: RunEvent[];
  paidCalls: number;
  /** transactions in the payment path: channel open and claims (as the producer's `paymentPathTxs`) */
  paymentTxs: number;
  /** other on-chain transactions shown in the run: owner grant, the deliberately rejected action, setup */
  otherTxs: number;
  slice?: { units: number; used: number; refusedAt?: number };
  refused: number;
  rejected: number;
  unitsClaimed: number;
  summary?: Summary;
  error?: string;
  totalMs: number;
}

export const emptyState = (): RunState => ({ events: [], paidCalls: 0, paymentTxs: 0, otherTxs: 0, refused: 0, rejected: 0, unitsClaimed: 0, totalMs: 0 });

function normalizeLinks(v: unknown): { label: string; url: string }[] {
  if (!v) return [];
  if (Array.isArray(v)) {
    return v.flatMap((x, i) => {
      if (typeof x === "string") return [{ label: `link ${i + 1}`, url: x }];
      if (x && typeof x === "object") {
        const o = x as Record<string, unknown>;
        const url = o.url ?? o.tx ?? o.href;
        if (typeof url === "string") return [{ label: String(o.label ?? o.step ?? o.what ?? o.name ?? `link ${i + 1}`), url }];
      }
      return [];
    });
  }
  if (typeof v === "object") {
    return Object.entries(v as Record<string, unknown>).flatMap(([k, u]) => (typeof u === "string" ? [{ label: k, url: u }] : normalizeLinks(u).map((l) => ({ ...l, label: `${k} ${l.label}` }))));
  }
  return [];
}

/** Pure reducer: folds one event into the panel state. */
export function reduce(s: RunState, e: RunEvent): RunState {
  const n: RunState = { ...s, events: [...s.events, e] };
  const d = e.data;
  if (e.tx && e.type !== "summary") {
    if (e.type === "open" || e.type === "claim") n.paymentTxs++;
    else n.otherTxs++;
  }
  switch (e.type) {
    case "pay": {
      const total = pick(d, "total", "paidTotal", "cumulative");
      const calls = pick(d, "calls", "count", "n") ?? 0;
      n.paidCalls = total !== undefined ? Math.max(total, s.paidCalls) : s.paidCalls + calls;
      n.totalMs += pick(d, "ms") ?? 0;
      const agent = d?.agent ?? d?.by ?? d?.who;
      if (n.slice && (agent === "sub" || agent === "sub-agent" || agent === "subagent" || d?.slice === true)) {
        const used = pick(d, "sliceUsed", "used");
        n.slice = { ...n.slice, used: used ?? n.slice.used + calls };
      }
      break;
    }
    case "slice": {
      const units = pick(d, "units", "cap", "budget", "sliceUnits");
      const paid = pick(d, "paid", "calls", "count");
      if (units !== undefined && paid === undefined) {
        // delegation: a new slice
        n.slice = { units, used: 0 };
      } else if (paid !== undefined) {
        // sub-agent spending report: `paid` is cumulative within the slice
        const prev = n.slice?.used ?? 0;
        n.slice = { units: units ?? n.slice?.units ?? paid, used: Math.max(prev, paid) };
        n.paidCalls = s.paidCalls + Math.max(0, paid - prev);
        n.totalMs += pick(d, "ms") ?? 0;
      }
      break;
    }
    case "refused": {
      n.refused++;
      if (n.slice) n.slice = { ...n.slice, used: Math.max(n.slice.used, n.slice.units), refusedAt: pick(d, "call", "index") };
      break;
    }
    case "rejected":
      n.rejected++;
      break;
    case "claim":
      n.unitsClaimed += pick(d, "units", "steps", "claimed") ?? 0;
      break;
    case "summary": {
      const sm: Summary = {
        paidCalls: pick(d, "paidCalls", "paid", "calls"),
        refusedCalls: pick(d, "refusedCalls", "refused"),
        onchainTxs: pick(d, "paymentPathTxs", "onchainTxCount", "txCount"),
        allTxs: Array.isArray(d?.onchainTxs) ? d.onchainTxs.length : pick(d, "onchainTxs", "allTxs"),
        perCallX402: pick(d, "perCallX402Txs", "perCallX402", "x402Equivalent"),
        unitsClaimed: pick(d, "unitsClaimed", "claimed"),
        satsSpent: pick((d?.satsSpent as Record<string, unknown> | undefined) ?? undefined, "total") ?? pick(d, "satsSpent"),
        wallMs: pick(d, "wallMs"),
        links: normalizeLinks(d?.links ?? d?.onchainTxs),
      };
      n.summary = sm;
      if (sm.paidCalls !== undefined) n.paidCalls = sm.paidCalls;
      if (sm.onchainTxs !== undefined) n.paymentTxs = sm.onchainTxs;
      if (sm.unitsClaimed !== undefined) n.unitsClaimed = sm.unitsClaimed;
      break;
    }
    case "error":
      n.error = e.msg;
      break;
  }
  return n;
}

/** What plain per-call x402 (`exact`) would have needed: one settlement transaction per paid call. */
export const x402Equivalent = (s: RunState) => s.summary?.perCallX402 ?? s.paidCalls;
