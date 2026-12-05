import Link from "next/link";
import { DOCS, docHref, type DocPage } from "@/content/docs";
import { repoFile } from "@/lib/site";

export default function DocArticle({ doc }: { doc: DocPage }) {
  const i = DOCS.indexOf(doc);
  const prev = DOCS[i - 1];
  const next = DOCS[i + 1];
  const file = `apps/dashboard/content/docs/${doc.slug || "introduction"}.tsx`;
  return (
    <article className="prose">
      <header className="doc-head">
        <span className="mono-label">{doc.group}</span>
        <h1>{doc.title}</h1>
      </header>
      <doc.Body />
      <nav className="doc-pager" aria-label="Previous and next page">
        {prev ? (
          <Link href={docHref(prev.slug)} className="pager prev">
            <span className="mono-label">Previous</span>
            {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link href={docHref(next.slug)} className="pager next">
            <span className="mono-label">Next</span>
            {next.title}
          </Link>
        )}
      </nav>
      <p className="muted small edit-link">
        <a href={repoFile(file)}>Edit this page on GitHub</a>
      </p>
    </article>
  );
}
