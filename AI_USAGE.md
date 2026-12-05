# AI usage

ETHGlobal asks teams to document how AI was used. In short: this project was designed and built with AI, under human direction.

## Tools

- **Claude Code** (Anthropic's coding agent, running a Claude Opus model), including **sub-agents** that worked on separate parts in parallel (for example contracts, TypeScript packages, Tachi integration, documentation).
- No other code-generation tools.

## Who did what

**The human team member:**

- chose the idea (a hash-chain payment scheme for x402 aimed at agents) and the prize tracks;
- directed the work, set priorities and constraints, and reviewed the results;
- ran the steps that needed a person: getting signet BTC from the faucet and funding the Tachi account.

**Claude Code (AI):**

- the research and design in [docs/DESIGN.md](docs/DESIGN.md);
- effectively all code: Solidity contracts and Foundry tests, the TypeScript packages (`core`, `protocol`, `seller`, `buyer`, `tachi`), the local demo, the Tachi spike, funding and deploy scripts;
- running the tests, the deployments to Tachi Signet and the smoke test;
- the commit history and commit messages;
- all documentation: README.md, spec/scheme_hashchain.md, spec/scheme_hashchain_evm.md, SECURITY.md and this file.

We do not claim human authorship of the code or documents beyond that direction and review. Commits made by the agent carry a `Co-Authored-By: Claude` trailer.

## Planning artifact

[docs/DESIGN.md](docs/DESIGN.md) is the plan and spec the build followed: prior-art research, the honest assessment of what is new, contract and wire design, threat model and build plan. It is kept in the repository as the planning artifact of a spec-driven workflow. Where the code later diverged, the differences are listed at the end of that file ("Changes during build") and in [spec/scheme_hashchain_evm.md](spec/scheme_hashchain_evm.md#differences-from-docsdesignmd).

## How AI output was checked

- Contracts: 35 Foundry tests, including fuzzed fund conservation and gas measurements against Tachi's per-transaction cap.
- TypeScript: 35 tests covering the wire format, seller verification, the claim scheduler, the buyer SDK and delegation, plus a WOTS checksum vector shared with the Solidity tests and a local end-to-end script against anvil.
- On-chain: the contracts were deployed to Tachi Signet and the payment path was run there; transaction links are in the README.

Tests reduce but do not remove the risk of mistakes in AI-written code. The code is not audited (see [SECURITY.md](SECURITY.md)).
