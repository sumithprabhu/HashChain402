import { highlight, type Lang } from "@/lib/highlight";
import CopyButton from "./CopyButton";

const LANG_LABEL: Record<Lang, string> = { ts: "TypeScript", sh: "Shell", sol: "Solidity", json: "JSON", text: "Text" };

/** Highlighted code block, rendered on the server. `code` is trimmed of one leading/trailing newline. */
export default function CodeBlock({ code, lang = "ts", title }: { code: string; lang?: Lang; title?: string }) {
  const src = code.replace(/^\n/, "").replace(/\n\s*$/, "");
  const tokens = highlight(src, lang);
  return (
    <figure className="code">
      <figcaption className="code-head">
        <span className="code-title">{title ?? LANG_LABEL[lang]}</span>
        <CopyButton text={src} />
      </figcaption>
      <pre tabIndex={0}>
        <code>
          {tokens.map((t, i) =>
            t.k === "plain" ? (
              t.v
            ) : (
              <span key={i} className={`tk-${t.k}`}>
                {t.v}
              </span>
            ),
          )}
        </code>
      </pre>
    </figure>
  );
}
