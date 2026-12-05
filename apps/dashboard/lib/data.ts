// Server-side only (uses node:fs); imported from Server Components.
import fs from "node:fs";
import path from "node:path";
import { parseRunLog, type RunLog } from "./events";

/** Repo root: apps/dashboard is two levels down. `next build`/`next dev` run with cwd = apps/dashboard. */
export const REPO_ROOT = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "../..");

const LAST_RUN = "examples/tachi-live/last-run.json";
const SAMPLE_RUN = "apps/dashboard/data/sample-run.json";

function readJson(rel: string): unknown | undefined {
  const p = path.join(/*turbopackIgnore: true*/ REPO_ROOT, rel); // read at build time (the page is static)
  if (!fs.existsSync(p)) return undefined;
  const text = fs.readFileSync(p, "utf8");
  try {
    return JSON.parse(text);
  } catch {
    return text; // maybe NDJSON
  }
}

/** The committed record of the last real Tachi run if present, otherwise the labelled sample. */
export function loadReplay(): RunLog {
  // DASHBOARD_REPLAY=sample forces the labelled sample (for testing the fallback).
  const real = process.env.DASHBOARD_REPLAY === "sample" ? undefined : readJson(LAST_RUN);
  if (real !== undefined) {
    const { events, meta } = parseRunLog(real);
    if (events.length > 0) return { events, sample: meta.sample === true, source: LAST_RUN, note: typeof meta.note === "string" ? meta.note : undefined };
  }
  const { events, meta } = parseRunLog(readJson(SAMPLE_RUN));
  return { events, sample: true, source: SAMPLE_RUN, note: typeof meta.note === "string" ? meta.note : undefined };
}

export interface Deployment {
  network: string;
  chainId: number;
  deployer: string;
  hub: string;
  token: string;
  vault: string;
  ownerRoot: string;
  ownerTreeHeight: number;
  leavesUsed: number[];
  txs: Record<string, string>;
}

export function loadDeployment(): Deployment | undefined {
  return readJson("examples/tachi/deployment.json") as Deployment | undefined;
}

export { EXPLORER } from "./site";

/** The `summary` block of examples/tachi-live/last-run.json (the last real Tachi Signet run). */
export interface RunSummary {
  network: string;
  chainId: number;
  channelUnits: number;
  ownerLeaf: number;
  paidCalls: number;
  agentCalls: number;
  subAgentCalls: number;
  refusedCalls: number;
  onchainTxs: { step: string; tx: string; gas: number; status: number; ms: number; from: string }[];
  paymentPathTxs: number;
  perCallX402Txs: number;
  unitsClaimed: number;
  satsSpent: { total: number; relayer?: number; seller?: number; agent?: number };
  httpMsPerCall: number;
  wallMs: number;
  started?: string;
}

export function loadRunSummary(): RunSummary | undefined {
  const raw = readJson(LAST_RUN) as { summary?: RunSummary; started?: string } | undefined;
  if (!raw || typeof raw !== "object" || !raw.summary || typeof raw.summary.paidCalls !== "number") return undefined;
  return { ...raw.summary, started: raw.started };
}

/** A 402 offer the demo seller served, rebuilt from the recorded run (for the ENS binding check on /demo). */
export interface RecordedOffer {
  /** The hashchain PaymentRequirements the seller's 402 carried in the recorded run. */
  genuine: {
    scheme: "hashchain";
    network: string;
    amount: string;
    asset: `0x${string}`;
    payTo: `0x${string}`;
    maxTimeoutSeconds: number;
    extra: { hub: `0x${string}`; unitPrice: string; minUnits: number; hash: "keccak256-tagged-v1"; paymentFlow: string };
  };
  /** payTo the impostor endpoint put in its 402 in the same run. */
  impostorPayTo: `0x${string}`;
  endpoint: string;
  ensName?: string;
  recorded?: string;
  source: string;
}

/**
 * The seller's real 402 offer, from examples/tachi-live/last-run.json: network, hub and token from the
 * run summary, payTo and unit price from the seller's "serving" event, the impostor payTo from the
 * spoofed-402 event. maxTimeoutSeconds and minUnits are the seller middleware defaults the run used.
 */
export function loadRecordedOffer(): RecordedOffer | undefined {
  const raw = readJson(LAST_RUN) as { started?: string; summary?: { network?: string; contracts?: { hub?: string; token?: string }; ens?: { name?: string } }; events?: unknown[] } | undefined;
  if (!raw || typeof raw !== "object" || !raw.summary?.network || !raw.summary.contracts?.hub || !raw.summary.contracts.token) return undefined;
  const events = (Array.isArray(raw.events) ? raw.events : []) as { data?: Record<string, unknown> }[];
  const serving = events.find((e) => typeof e.data?.unitPrice === "string" && typeof e.data?.payTo === "string" && typeof e.data?.endpoint === "string")?.data;
  const spoof = events.find((e) => e.data?.kind === "ens-refused")?.data;
  if (!serving || typeof spoof?.offeredPayTo !== "string") return undefined;
  const hex = (v: unknown) => v as `0x${string}`;
  return {
    genuine: {
      scheme: "hashchain",
      network: raw.summary.network,
      amount: String(serving.unitPrice), // one unit per call
      asset: hex(raw.summary.contracts.token),
      payTo: hex(serving.payTo),
      maxTimeoutSeconds: 60,
      extra: { hub: hex(raw.summary.contracts.hub), unitPrice: String(serving.unitPrice), minUnits: 100, hash: "keccak256-tagged-v1", paymentFlow: "authorization" },
    },
    impostorPayTo: hex(spoof.offeredPayTo),
    endpoint: String(serving.endpoint),
    ensName: raw.summary.ens?.name,
    recorded: raw.started,
    source: LAST_RUN,
  };
}
