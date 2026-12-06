/** Site-wide constants. Safe to import from client and server components. */

/** GitHub repository. Set NEXT_PUBLIC_REPO_URL at build time; the fallback is a placeholder until the repo is public. */
export const REPO_URL = process.env.NEXT_PUBLIC_REPO_URL ?? "https://github.com/sumithprabhu/HashChain402";

/** Link to a file or folder on the default branch. */
export const repoFile = (p: string) => `${REPO_URL}/blob/main/${p}`;
export const repoTree = (p: string) => `${REPO_URL}/tree/main/${p}`;

/**
 * Demo video. Leave empty to show the "coming soon" placeholder.
 * Accepts a YouTube watch/share/embed URL or a direct video file URL (.mp4, .webm).
 */
export const DEMO_VIDEO_URL = "https://youtu.be/YlRtVGLpxnM";

export const EXPLORER = "https://signet.tachibtcscan.com";

export const SITE = {
  name: "Hashchain402",
  tagline: "Per-call payments for AI agents, paid by revealing the next hash.",
  description:
    "Hashchain402 is an x402 payment scheme, shipped as an SDK plus contracts: AI agents pay per API call by revealing the next value of a keccak256 hash chain. No signature per call, a built-in spending limit, budgets delegated with one hash, and a post-quantum owner vault. Live on Tachi Signet.",
};
