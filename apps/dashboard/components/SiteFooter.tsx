import Link from "next/link";
import { EXPLORER, REPO_URL, repoFile, repoTree } from "@/lib/site";
import { Wordmark } from "./Logo";

export default function SiteFooter() {
  return (
    <footer className="site-foot">
      <div className="wrap foot-grid">
        <div className="foot-brand">
          <Wordmark />
          <p className="muted small">
            An x402 payment scheme, shipped as an SDK plus contracts. Testnet software, not audited. Built for ETHGlobal Agentic Markets.
          </p>
        </div>
        <nav aria-label="Product" className="foot-col">
          <span className="mono-label">Product</span>
          <Link href="/#how">How it works</Link>
          <Link href="/demo">Live demo</Link>
          <Link href="/docs/quickstart">Quickstart</Link>
          <Link href="/docs/security">Security &amp; limitations</Link>
        </nav>
        <nav aria-label="Reference" className="foot-col">
          <span className="mono-label">Reference</span>
          <Link href="/docs/protocol">Protocol spec</Link>
          <Link href="/docs/contracts">Contracts</Link>
          <a href={repoTree("spec")}>Spec on GitHub</a>
          <a href={repoFile("docs/DESIGN.md")}>Design notes</a>
        </nav>
        <nav aria-label="Elsewhere" className="foot-col">
          <span className="mono-label">Elsewhere</span>
          <a href={REPO_URL}>GitHub</a>
          <a href={EXPLORER}>Tachi Signet explorer</a>
        </nav>
      </div>
    </footer>
  );
}
