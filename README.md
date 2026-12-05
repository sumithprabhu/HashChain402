# hashchain402

x402 payment scheme `hashchain`: pay per HTTP call by revealing the next value of a hash chain. Design: [docs/DESIGN.md](docs/DESIGN.md).

| Path | What |
|---|---|
| `contracts/` | `ChannelHub`, `PQVault`, `WOTS`, `MockUSD` (Foundry) |
| `packages/core` | Hash chain, verification, slices, WOTS owner key tree |
| `packages/protocol` | x402 v2 wire types/codec, error codes, ABIs, in-memory hub for tests |
| `packages/seller` | `hashchain402()` Hono middleware, SQLite channel store, claim scheduler, `ChainAdapter` |
| `packages/buyer` | `HashchainBuyer.paidFetch`, budgets, `delegate()` slices, `SliceClient`, `reclaimExpired()` |
| `examples/local-demo` | End-to-end demo on anvil |

```sh
npm install
(cd contracts && forge build)   # ABIs/bytecode into contracts/out
npm test                        # node --test over all packages
npm run demo                    # spawns anvil on a free port, runs the demo, stops anvil
# or against your own anvil:  anvil &  RPC_URL=http://127.0.0.1:8545 npm run demo
```

Node 22.13+ (uses the built-in `node:sqlite`; scripts pass `--disable-warning=ExperimentalWarning`).
If `contracts/` ABIs change, regenerate `packages/protocol/src/abi.ts` with `node packages/protocol/scripts/gen-abi.cjs`.
