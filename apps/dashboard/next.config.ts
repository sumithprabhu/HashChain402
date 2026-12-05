import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
