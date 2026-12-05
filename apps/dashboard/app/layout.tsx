import type { Metadata, Viewport } from "next";
import SiteFooter from "@/components/SiteFooter";
import SiteNav from "@/components/SiteNav";
import { SITE } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: `${SITE.name}: pay per API call with a hash chain`, template: `%s · ${SITE.name}` },
  description: SITE.description,
  applicationName: SITE.name,
  openGraph: { title: SITE.name, description: SITE.tagline, type: "website", siteName: SITE.name },
  twitter: { card: "summary", title: SITE.name, description: SITE.tagline },
};

export const viewport: Viewport = {
  themeColor: "#14120f",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark">
      <body>
        <SiteNav />
        <div id="main">{children}</div>
        <SiteFooter />
      </body>
    </html>
  );
}
