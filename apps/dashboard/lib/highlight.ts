/**
 * A small static syntax highlighter, run at build time in Server Components.
 * Good enough for the snippets on this site (TypeScript, shell, Solidity, JSON); not a full lexer.
 */

export type Lang = "ts" | "sh" | "sol" | "json" | "text";
export type TokenKind = "kw" | "str" | "num" | "com" | "fn" | "type" | "prop" | "punc" | "plain" | "cmd" | "lit";
export interface Token {
  k: TokenKind;
  v: string;
}

const TS_KW = new Set(
  "import export from as const let var function return await async new class extends implements interface type if else for of in while do break continue throw try catch finally default switch case typeof instanceof void readonly private public protected static get set yield keyof satisfies".split(
    " ",
  ),
);
const TS_LIT = new Set(["true", "false", "null", "undefined", "this"]);
const SOL_KW = new Set(
  "contract struct mapping function returns return external public view pure internal private event error emit revert if else for uint256 uint128 uint64 uint40 uint32 uint8 address bytes32 bool calldata memory storage indexed constant immutable enum".split(" "),
);
const SH_CMD = new Set(["npm", "npx", "node", "git", "cd", "forge", "anvil", "export", "cp", "curl"]);

function push(out: Token[], k: TokenKind, v: string) {
  const last = out[out.length - 1];
  if (last && last.k === k && (k === "plain" || k === "punc")) last.v += v;
  else out.push({ k, v });
}

function tokenizeCLike(src: string, lang: "ts" | "sol"): Token[] {
  const out: Token[] = [];
  const kw = lang === "sol" ? SOL_KW : TS_KW;
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const rest = src.slice(i);
    let m: RegExpMatchArray | null;
    if (rest.startsWith("//")) {
      const end = src.indexOf("\n", i);
      const v = end < 0 ? rest : src.slice(i, end);
      push(out, "com", v);
      i += v.length;
    } else if (rest.startsWith("/*")) {
      const end = src.indexOf("*/", i + 2);
      const v = end < 0 ? rest : src.slice(i, end + 2);
      push(out, "com", v);
      i += v.length;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      push(out, "str", src.slice(i, j + 1));
      i = j + 1;
    } else if ((m = rest.match(/^(0x[0-9a-fA-F]+|\d[\d_]*(\.\d+)?n?)/))) {
      push(out, "num", m[0]);
      i += m[0].length;
    } else if ((m = rest.match(/^[A-Za-z_$][\w$]*/))) {
      const w = m[0];
      const after = src.slice(i + w.length);
      const prev = out[out.length - 1];
      if (kw.has(w)) push(out, "kw", w);
      else if (TS_LIT.has(w)) push(out, "lit", w);
      else if (/^\s*\(/.test(after)) push(out, "fn", w);
      else if (/^[A-Z]/.test(w)) push(out, "type", w);
      else if (prev && prev.k === "punc" && prev.v.endsWith(".")) push(out, "prop", w);
      else if (/^\??:/.test(after) && !/^::/.test(after)) push(out, "prop", w);
      else push(out, "plain", w);
      i += w.length;
    } else if (/\s/.test(c)) {
      push(out, "plain", c);
      i++;
    } else {
      push(out, "punc", c);
      i++;
    }
  }
  return out;
}

function tokenizeSh(src: string): Token[] {
  const out: Token[] = [];
  for (const [n, line] of src.split("\n").entries()) {
    if (n > 0) push(out, "plain", "\n");
    let i = 0;
    let first = true;
    while (i < line.length) {
      const rest = line.slice(i);
      let m: RegExpMatchArray | null;
      if (rest.startsWith("#")) {
        push(out, "com", rest);
        break;
      } else if ((m = rest.match(/^("[^"]*"|'[^']*')/))) {
        push(out, "str", m[0]);
        i += m[0].length;
        first = false;
      } else if ((m = rest.match(/^\s+/))) {
        push(out, "plain", m[0]);
        i += m[0].length;
      } else if ((m = rest.match(/^(&&|\||;|\(|\))/))) {
        push(out, "punc", m[0]);
        i += m[0].length;
        if (m[0] !== ")") first = true;
      } else {
        m = rest.match(/^[^\s"'|;&()]+/)!;
        const w = m[0];
        if (first && (SH_CMD.has(w) || /^[A-Z_]+=/.test(w))) push(out, /=/.test(w) ? "prop" : "cmd", w);
        else if (w.startsWith("-")) push(out, "kw", w);
        else push(out, "plain", w);
        if (!/^[A-Z_]+=/.test(w)) first = false;
        i += w.length;
      }
    }
  }
  return out;
}

function tokenizeJson(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/^"(?:[^"\\]|\\.)*"/))) {
      const isKey = /^\s*:/.test(src.slice(i + m[0].length));
      push(out, isKey ? "prop" : "str", m[0]);
      i += m[0].length;
    } else if ((m = rest.match(/^-?\d+(\.\d+)?/))) {
      push(out, "num", m[0]);
      i += m[0].length;
    } else if ((m = rest.match(/^(true|false|null)\b/))) {
      push(out, "lit", m[0]);
      i += m[0].length;
    } else {
      push(out, /\s/.test(src[i]!) ? "plain" : "punc", src[i]!);
      i++;
    }
  }
  return out;
}

export function highlight(src: string, lang: Lang): Token[] {
  switch (lang) {
    case "ts":
      return tokenizeCLike(src, "ts");
    case "sol":
      return tokenizeCLike(src, "sol");
    case "sh":
      return tokenizeSh(src);
    case "json":
      return tokenizeJson(src);
    default:
      return [{ k: "plain", v: src }];
  }
}
