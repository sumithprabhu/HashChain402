import Link from "next/link";
import { REPO_URL } from "@/lib/site";
import { Wordmark } from "./Logo";
import NavMenu from "./NavMenu";
import ThemeToggle from "./ThemeToggle";

const LINKS = [
  { href: "/#how", label: "How it works" },
  { href: "/#sdk", label: "SDK" },
  { href: "/demo", label: "Demo" },
  { href: "/docs", label: "Docs" },
];

/** Floating pill navigation, shared by every page. */
export default function SiteNav() {
  return (
    <header className="nav-shell">
      <a href="#main" className="skip">
        Skip to content
      </a>
      <nav className="nav-pill" aria-label="Main">
        <Link href="/" className="nav-brand" aria-label="Hashchain402 home">
          <Wordmark />
        </Link>
        <ul className="nav-links">
          {LINKS.map((l) => (
            <li key={l.href}>
              <Link href={l.href}>{l.label}</Link>
            </li>
          ))}
          <li>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </li>
        </ul>
        <div className="nav-actions">
          <ThemeToggle />
          <Link href="/docs" className="pill-btn primary nav-cta">
            Read the docs
          </Link>
          <NavMenu>
            <ul>
              {LINKS.map((l) => (
                <li key={l.href}>
                  <Link href={l.href}>{l.label}</Link>
                </li>
              ))}
              <li>
                <a href={REPO_URL} target="_blank" rel="noreferrer">
                  GitHub
                </a>
              </li>
              <li>
                <Link href="/docs" className="pill-btn primary">
                  Read the docs
                </Link>
              </li>
            </ul>
          </NavMenu>
        </div>
      </nav>
    </header>
  );
}
