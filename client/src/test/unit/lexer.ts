export interface Token {
  kind: "comment" | "string" | "number" | "word" | "symbol";
  text: string;
  start: number;
  end: number;
}

/** Splits Rue source into tokens the way `rue-lexer` does, without the whitespace. */
export function lex(source: string): Token[] {
  const pattern =
    /(?<comment>\/\/[^\n]*|\/\*)|(?<string>"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*')|(?<number>0x[\da-fA-F_]*|0b[01_]*|0o[0-7_]*|\d[\d_]*)|(?<word>[a-zA-Z_]\w*)|(?<symbol>\S)/g;
  const tokens: Token[] = [];

  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    const kind = Object.entries(match.groups!).find(
      ([, text]) => text !== undefined
    )![0] as Token["kind"];

    if (match[0] === "/*") {
      pattern.lastIndex = blockCommentEnd(source, match.index);
    }

    const [start, end] = [match.index, pattern.lastIndex];
    tokens.push({ kind, text: source.slice(start, end), start, end });
  }

  return tokens;
}

/** The end of the block comment that starts at the offset, which can have others inside of it. */
function blockCommentEnd(source: string, start: number): number {
  const pattern = /\/\*|\*\//g;
  pattern.lastIndex = start;
  let depth = 0;

  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    depth += match[0] === "/*" ? 1 : -1;

    if (depth === 0) {
      return pattern.lastIndex;
    }
  }

  return source.length;
}
