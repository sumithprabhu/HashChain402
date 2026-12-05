import Link from "next/link";
import type { ReactNode } from "react";

/** Heading with a self-link anchor. */
export function H2({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id}>
      <a href={`#${id}`} className="anchor">
        {children}
      </a>
    </h2>
  );
}

export function H3({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h3 id={id}>
      <a href={`#${id}`} className="anchor">
        {children}
      </a>
    </h3>
  );
}

export function Callout({ kind = "note", title, children }: { kind?: "note" | "warn" | "tip"; title?: string; children: ReactNode }) {
  return (
    <aside className={`callout ${kind}`}>
      {title && <p className="callout-title">{title}</p>}
      {children}
    </aside>
  );
}

export function DocLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href}>{children}</Link>;
}

/** A compact reference table: rows of [name, description] or more columns. */
export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
