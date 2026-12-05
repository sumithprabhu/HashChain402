import type { Metadata } from "next";
import { notFound } from "next/navigation";
import DocArticle from "@/components/docs/DocArticle";
import { DOCS, findDoc } from "@/content/docs";

export const dynamicParams = false;

export function generateStaticParams() {
  return DOCS.filter((d) => d.slug).map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const doc = findDoc((await params).slug);
  return doc ? { title: `${doc.title} · Docs`, description: doc.description } : {};
}

export default async function DocPageRoute({ params }: { params: Promise<{ slug: string }> }) {
  const doc = findDoc((await params).slug);
  if (!doc || !doc.slug) notFound();
  return <DocArticle doc={doc} />;
}
