"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface SidebarGroup {
  group: string;
  items: { href: string; title: string }[];
}

export default function DocsSidebar({ groups }: { groups: SidebarGroup[] }) {
  const path = usePathname();
  const current = groups.flatMap((g) => g.items).find((i) => i.href === path);
  const list = (
    <>
      {groups.map((g) => (
        <div key={g.group} className="side-group">
          <span className="mono-label">{g.group}</span>
          <ul>
            {g.items.map((i) => (
              <li key={i.href}>
                <Link href={i.href} aria-current={i.href === path ? "page" : undefined}>
                  {i.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
  return (
    <nav className="docs-side" aria-label="Documentation">
      <details className="side-mobile" key={path}>
        <summary>
          <span className="mono-label">Docs</span> {current?.title ?? "Menu"}
        </summary>
        {list}
      </details>
      <div className="side-desktop">{list}</div>
    </nav>
  );
}
