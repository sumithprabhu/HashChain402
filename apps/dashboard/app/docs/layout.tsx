import DocsSidebar, { type SidebarGroup } from "@/components/docs/DocsSidebar";
import { DOCS, docHref } from "@/content/docs";

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  const groups: SidebarGroup[] = [];
  for (const d of DOCS) {
    let g = groups.find((x) => x.group === d.group);
    if (!g) groups.push((g = { group: d.group, items: [] }));
    g.items.push({ href: docHref(d.slug), title: d.title });
  }
  return (
    <main className="wrap docs-shell">
      <DocsSidebar groups={groups} />
      <div className="docs-main">{children}</div>
    </main>
  );
}
