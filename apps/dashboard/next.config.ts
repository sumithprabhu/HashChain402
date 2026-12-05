import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The /demo ENS panel bundles the SDK's own source (packages/ens, packages/buyer) for the browser.
  // Those files import sibling workspace packages by name; a Vercel install of this app does not
  // link workspaces, so point the names at their source (viem is a dependency of this app).
  turbopack: {
    resolveAlias: {
      "@hashchain402/protocol": "../../packages/protocol/src/index.ts",
      "@hashchain402/core": "../../packages/core/src/index.ts",
      "@hashchain402/buyer": "../../packages/buyer/src/index.ts",
    },
  },
  // tsx loads the live-run module (TypeScript in the workspace) at request time; keep it out of the bundle.
  serverExternalPackages: ["tsx"],
  // The /api/run route imports examples/tachi-live at runtime, outside the traced graph.
  // Include it and the workspace packages it uses so a Vercel deployment can find them.
  outputFileTracingIncludes: {
    "/api/run": [
      "../../examples/tachi-live/**/*",
      "../../examples/tachi/deployment.json",
      "../../packages/*/src/**/*",
      "../../packages/*/package.json",
      "../../contracts/out/**/*.json",
      "../../node_modules/tsx/**/*",
      "../../node_modules/esbuild/**/*",
      "../../node_modules/@esbuild/**/*",
    ],
  },
};

export default nextConfig;
