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

export const EXPLORER = "https://signet.tachibtcscan.com";
