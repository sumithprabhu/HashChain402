// Builds the publishable `hashchain402` package into dist/:
//  1. esbuild bundles every subpath entry (src/*.ts) as ESM with code splitting, inlining the
//     private @hashchain402/* workspace packages. viem, hono, @tachibtc/* and @noble/* stay
//     external (peer dependencies), so only dist/tachi.js ever imports the Tachi packages.
//  2. tsc emits .d.ts for the workspace packages into dist/types/<pkg>/src, then the
//     specifiers are rewritten (".ts" → ".js", "@hashchain402/x" → relative path) so the
//     declarations resolve without the private packages.
//  3. dist/<entry>.d.ts files re-export from those declarations.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const pkgDir = path.resolve(import.meta.dirname, "..");
const dist = path.join(pkgDir, "dist");
const entries = ["index", "core", "protocol", "seller", "buyer", "tachi", "ens"];
const inner = ["core", "protocol", "seller", "buyer", "tachi", "ens"];

fs.rmSync(dist, { recursive: true, force: true });

await build({
  absWorkingDir: pkgDir,
  entryPoints: Object.fromEntries(entries.map((e) => [e, `src/${e}.ts`])),
  outdir: "dist",
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "node",
  target: "node22",
  chunkNames: "chunks/[name]-[hash]",
  external: ["viem", "viem/*", "hono", "hono/*", "@tachibtc/*", "@noble/*"],
  legalComments: "none",
  logLevel: "warning",
});

const tsc = path.join(pkgDir, "../../node_modules/.bin/tsc");
execFileSync(tsc, ["-p", path.join(pkgDir, "tsconfig.build.json")], { stdio: "inherit" });

const typesDir = path.join(dist, "types");
const rewrite = (file) => {
  const dir = path.dirname(file);
  const src = fs.readFileSync(file, "utf8");
  const out = src
    .replace(/(["'])(\.{1,2}\/[^"']+)\.ts\1/g, "$1$2.js$1")
    .replace(/(["'])@hashchain402\/([a-z]+)\1/g, (_m, q, name) => {
      if (!inner.includes(name)) throw new Error(`unknown workspace import @hashchain402/${name} in ${file}`);
      let rel = path.relative(dir, path.join(typesDir, name, "src", "index.js")).split(path.sep).join("/");
      if (!rel.startsWith(".")) rel = `./${rel}`;
      return `${q}${rel}${q}`;
    });
  fs.writeFileSync(file, out);
};
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
for (const f of walk(typesDir)) if (f.endsWith(".d.ts")) rewrite(f);

for (const e of entries) {
  const target = path.join(dist, `${e}.d.ts`);
  fs.writeFileSync(target, fs.readFileSync(path.join(pkgDir, "src", `${e}.ts`), "utf8"));
  rewrite(target);
}

// Fail the build if any declaration still points at a private package.
for (const f of walk(dist)) {
  const s = fs.readFileSync(f, "utf8");
  if (/["']@hashchain402\//.test(s)) throw new Error(`${path.relative(pkgDir, f)} still references @hashchain402/*`);
}

const size = (f) => fs.statSync(f).size;
for (const f of walk(dist).filter((f) => f.endsWith(".js")).sort()) console.log(`${path.relative(pkgDir, f).padEnd(40)} ${(size(f) / 1024).toFixed(1)} kB`);
