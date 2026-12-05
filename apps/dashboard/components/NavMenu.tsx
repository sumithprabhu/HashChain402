"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Mobile menu: a <details> dropdown that closes itself after navigation (re-keyed on the path). */
export default function NavMenu({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <details
      className="nav-menu"
      key={path}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a")) e.currentTarget.open = false;
      }}
    >
      <summary aria-label="Open menu">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </summary>
      {children}
    </details>
  );
}
