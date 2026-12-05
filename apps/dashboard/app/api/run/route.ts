/**
 * POST /api/run  streams NDJSON RunEvents from a real run on Tachi Signet.
 * GET  /api/run  reports whether a live run is possible right now (no side effects).
 *
 * The producer is examples/tachi-live/src/run.ts:
 *   runLiveDemo(opts: LiveDemoOptions, onEvent: (e: LiveEvent) => void): Promise<LiveSummary>
 * It is TypeScript importing workspace packages that ship .ts sources, so it is loaded at request
 * time through tsx's loader instead of being bundled by Next.
 *
 * Secrets the producer needs, each from env or from its git-ignored file in the repo:
 *   relayer (funded deploy key)  TACHI_KEY             or spike/tachi/.key
 *   PQVault owner seed           TACHI_OWNER_SEED      or examples/tachi/.owner-seed
 *   seller and agent keys        TACHI_SELLER_KEY + TACHI_AGENT_KEY  or examples/tachi-live/.keys.json
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { RunEvent } from "@/lib/events";

export const runtime = "nodejs";
export const maxDuration = 300; // seconds; a run sends several Tachi transactions (about 30 s observed)

const MIN_INTERVAL_MS = Number(process.env.RUN_MIN_INTERVAL_SECONDS ?? 60) * 1000;

// Abuse protection, per server instance: one run at a time and a cool-down between runs,
// because every run spends real testnet sats. (The producer also refuses concurrent runs.)
const g = globalThis as unknown as { __hc402Run?: { running: boolean; lastStart: number } };
const lock = (g.__hc402Run ??= { running: false, lastStart: 0 });

const repoRoot = () => {
  for (const base of [path.resolve(/*turbopackIgnore: true*/ process.cwd(), "../.."), process.cwd()]) {
    if (fs.existsSync(path.join(/*turbopackIgnore: true*/ base, "examples/tachi-live/src/run.ts"))) return base;
  }
  return undefined;
};

function modulePath(): string | undefined {
  if (process.env.LIVE_RUN_MODULE) return fs.existsSync(process.env.LIVE_RUN_MODULE) ? process.env.LIVE_RUN_MODULE : undefined;
  const root = repoRoot();
  return root ? path.join(/*turbopackIgnore: true*/ root, "examples/tachi-live/src/run.ts") : undefined;
}

const writable = (p: string) => {
  try {
    fs.accessSync(p, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/** Which secrets are missing (env var or the producer's default file). */
function missingSecrets(root: string): string[] {
  const has = (env: string, rel: string) => !!process.env[env] || fs.existsSync(path.join(/*turbopackIgnore: true*/ root, rel));
  const missing: string[] = [];
  if (!has("TACHI_KEY", "spike/tachi/.key")) missing.push("TACHI_KEY");
  if (!has("TACHI_OWNER_SEED", "examples/tachi/.owner-seed")) missing.push("TACHI_OWNER_SEED");
  const keysFile = path.join(/*turbopackIgnore: true*/ root, "examples/tachi-live/.keys.json");
  const roleKeys = (!!process.env.TACHI_SELLER_KEY && !!process.env.TACHI_AGENT_KEY) || fs.existsSync(keysFile);
  if (!roleKeys) missing.push("TACHI_SELLER_KEY", "TACHI_AGENT_KEY");
  return missing;
}

type Availability = { ok: true; module: string; root: string } | { ok: false; reason: string; retryAfter?: number };

function availability(): Availability {
  if (process.env.LIVE_RUN_DISABLED === "1") return { ok: false, reason: "Live runs are disabled on this deployment." };
  const mod = modulePath();
  if (!mod) return { ok: false, reason: "The live-run module (examples/tachi-live/src/run.ts) is not available on this server." };
  const root = path.resolve(path.dirname(mod), "../../..");
  const missing = missingSecrets(root);
  if (missing.length) return { ok: false, reason: `Live runs are not configured on this server (missing ${missing.join(", ")}).` };
  if (lock.running) return { ok: false, reason: "A live run is already in progress. Try again when it finishes.", retryAfter: 30 };
  const wait = lock.lastStart + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) return { ok: false, reason: `Runs spend real testnet sats, so they are rate limited. Next run allowed in ${Math.ceil(wait / 1000)} s.`, retryAfter: Math.ceil(wait / 1000) };
  return { ok: true, module: mod, root };
}

/**
 * Options for runLiveDemo. Where the repo files are read-only (serverless), seller/agent keys from env
 * and a scratch copy of deployment.json (the producer records spent owner leaves in it; the vault's
 * on-chain isLeafSpent check is what actually prevents one-time key reuse) go to the temp dir.
 */
function runOptions(root: string): { opts: Record<string, unknown>; tmp: string } {
  const opts: Record<string, unknown> = {};
  const n = (k: string) => (process.env[k] ? Number(process.env[k]) : undefined);
  if (n("LIVE_RUN_CALLS")) opts.calls = n("LIVE_RUN_CALLS");
  if (n("LIVE_RUN_SLICE")) opts.sliceUnits = n("LIVE_RUN_SLICE");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hc402-run-"));
  if (process.env.TACHI_SELLER_KEY && process.env.TACHI_AGENT_KEY) {
    const keysPath = path.join(tmp, "keys.json");
    fs.writeFileSync(keysPath, JSON.stringify({ seller: process.env.TACHI_SELLER_KEY, agent: process.env.TACHI_AGENT_KEY }), { mode: 0o600 });
    opts.keysPath = keysPath;
  }
  const dep = path.join(/*turbopackIgnore: true*/ root, "examples/tachi/deployment.json");
  if (fs.existsSync(dep) && !writable(dep)) {
    const copy = path.join(tmp, "deployment.json");
    fs.copyFileSync(dep, copy);
    opts.deploymentPath = copy;
  }
  return { opts, tmp };
}

const now = () => new Date().toISOString();
const line = (e: RunEvent) => JSON.stringify(e) + "\n";
const NDJSON = { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" };

function errorResponse(msg: string, status: number, retryAfter?: number) {
  const headers: Record<string, string> = { ...NDJSON };
  if (retryAfter) headers["retry-after"] = String(retryAfter);
  return new Response(line({ t: now(), type: "error", msg, data: { fallback: "replay" } }), { status, headers });
}

export async function GET() {
  const a = availability();
  return Response.json(a.ok ? { available: true } : { available: false, reason: a.reason, retryAfter: a.retryAfter }, { headers: { "cache-control": "no-store" } });
}

type Producer = { runLiveDemo?: (opts: Record<string, unknown>, onEvent: (e: RunEvent) => void) => Promise<unknown> };

export async function POST() {
  const pre = availability();
  if (!pre.ok) return errorResponse(pre.reason, pre.retryAfter ? 429 : 503, pre.retryAfter);

  // Take the lock before any await so two concurrent requests cannot both start.
  lock.running = true;
  lock.lastStart = Date.now();
  const release = (failedToStart: boolean) => {
    lock.running = false;
    if (failedToStart) lock.lastStart = 0;
  };

  let run: NonNullable<Producer["runLiveDemo"]>;
  let opts: Record<string, unknown>;
  let tmp: string | undefined;
  try {
    const { tsImport } = (await import("tsx/esm/api")) as { tsImport: (specifier: string, parentURL: string) => Promise<unknown> };
    const url = pathToFileURL(pre.module).href;
    const producer = (await tsImport(url, url)) as Producer;
    if (typeof producer.runLiveDemo !== "function") throw new Error("module does not export runLiveDemo(opts, onEvent)");
    run = producer.runLiveDemo;
    ({ opts, tmp } = runOptions(pre.root));
  } catch (e) {
    release(true);
    return errorResponse(`Could not load the live-run module: ${(e as Error).message.split("\n")[0]}`, 503);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      let sawError = false;
      const send = (e: RunEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(line(e)));
        } catch {
          open = false; // client went away; the run itself continues to completion
        }
      };
      try {
        await run(opts, (e) => {
          if (e.type === "error") sawError = true;
          send({ ...e, t: e.t ?? now() });
        });
      } catch (e) {
        // the producer emits its own "error" event before throwing; add one only if it did not
        if (!sawError) send({ t: now(), type: "error", msg: `Live run failed: ${(e as Error).message.split("\n")[0]}` });
      } finally {
        release(false);
        if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); // scratch keys file
        if (open) {
          open = false;
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      }
    },
  });
  return new Response(stream, { headers: NDJSON });
}
