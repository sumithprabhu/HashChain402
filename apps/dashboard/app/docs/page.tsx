import type { Metadata } from "next";
import DocArticle from "@/components/docs/DocArticle";
import { findDoc } from "@/content/docs";

const doc = findDoc("")!;

export const metadata: Metadata = { title: "Docs", description: doc.description };

export default function DocsIndex() {
  return <DocArticle doc={doc} />;
}
