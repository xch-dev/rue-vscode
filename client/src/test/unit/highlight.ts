import * as fs from "fs";
import * as path from "path";
import { createOnigScanner, createOnigString, loadWASM } from "vscode-oniguruma";
import { INITIAL, parseRawGrammar, Registry } from "vscode-textmate";

/** A part of the source with the scopes that VS Code gives it, from the outermost one. */
export interface Span {
  start: number;
  end: number;
  scopes: string[];
}

const root = path.resolve(__dirname, "../../../..");

const registry = new Registry({
  onigLib: loadWASM(
    fs.readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"))
  ).then(() => ({ createOnigScanner, createOnigString })),
  loadGrammar: async () => {
    const file = path.join(root, "syntaxes/rue.tmGrammar.json");
    return parseRawGrammar(fs.readFileSync(file, "utf8"), file);
  },
});

/** Highlights the source with the library that VS Code uses, leaving out the whitespace. */
export async function highlight(source: string): Promise<Span[]> {
  const grammar = await registry.loadGrammar("source.rue");
  const spans: Span[] = [];
  let state = INITIAL;
  let offset = 0;

  for (const line of source.split("\n")) {
    const result = grammar!.tokenizeLine(line, state);
    state = result.ruleStack;

    for (const { startIndex, endIndex, scopes } of result.tokens) {
      if (line.slice(startIndex, endIndex).trim()) {
        const [start, end] = [offset + startIndex, offset + endIndex];
        spans.push({ start, end, scopes: scopes.slice(1) });
      }
    }

    offset += line.length + 1;
  }

  return spans;
}
