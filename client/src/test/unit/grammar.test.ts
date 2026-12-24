import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

import { highlight, Span } from "./highlight";
import { lex } from "./lexer";

const fixtures = path.resolve(__dirname, "../../../testFixture/grammar");

const KEYWORDS = new Set(
  (
    "import export extern from inline test mod fn const type struct enum let if else for match " +
    "return assert raise debug is as super project"
  ).split(" ")
);

/** Whether a token has a scope that starts with one of the prefixes. */
function has(span: Span | undefined, ...prefixes: string[]): boolean {
  return !!span?.scopes.some((scope) =>
    scope
      .split(" ")
      .some((name) => prefixes.some((prefix) => name.startsWith(prefix)))
  );
}

const isKeyword = (span: Span) =>
  has(
    span,
    "keyword.control",
    "keyword.other",
    "keyword.declaration",
    "storage."
  );

/** What's wrong with the scopes of the token at the index, or `undefined` if they're right. */
function problem(
  source: string,
  tokens: ReturnType<typeof lex>,
  index: number,
  spans: Span[]
): string | undefined {
  const { kind, text, start } = tokens[index];
  const every = (...prefixes: string[]) =>
    spans.every((span) => has(span, ...prefixes));

  if (kind === "comment" || kind === "string") {
    return every(`${kind}.`) ? undefined : `isn't a ${kind}`;
  }

  if (spans.some((span) => has(span, "comment.", "string.", "invalid."))) {
    return "is in a comment, in a string or invalid";
  }

  if (kind === "number") {
    return every("constant.numeric.") ? undefined : "isn't a number";
  }

  if (kind === "word") {
    if (/^(nil|true|false)$/.test(text)) {
      return every("constant.language.") ? undefined : "isn't a constant";
    }

    const previous = tokens[index - 1]?.text;
    const next = tokens[index + 1]?.text;

    // `in` and `fold` are only keywords in the header of a `for`, which the tests below check
    if (text === "in" || text === "fold") {
      return undefined;
    }

    const keyword =
      KEYWORDS.has(text) ||
      (text === "tree" && (next === "struct" || next === "enum"));

    if (keyword !== spans.every(isKeyword)) {
      return keyword ? "isn't a keyword" : "is a keyword";
    }

    if (previous === "fn" && !every("entity.name.function.")) {
      return "isn't a function name";
    }

    if (
      /^(struct|enum|type)$/.test(previous ?? "") &&
      !every("entity.name.type.")
    ) {
      return "isn't a type name";
    }

    return undefined;
  }

  if (!every("keyword.operator.", "punctuation.")) {
    return "has no scope";
  }

  // The fixtures are formatted, so an operator has whitespace on both sides, and the brackets of
  // generics never do
  if (/^[<>]$/.test(text) && !/[-=<>]/.test(source[start - 1])) {
    const after = source.slice(start).match(/^[<>=]+/)?.[0].length ?? 1;
    const operator =
      /\s/.test(source[start - 1]) && /\s/.test(source[start + after]);
    const scope = operator ? "keyword.operator." : "punctuation.brackets.angle";
    return every(scope) ? undefined : `isn't ${scope}`;
  }

  return undefined;
}

suite("Grammar on real files", () => {
  const files = (
    fs.readdirSync(fixtures, { recursive: true }) as string[]
  ).filter((file) => file.endsWith(".rue"));

  assert.ok(files.length > 15);

  for (const file of files) {
    // Most of the strings in this one are invalid, which the escape tests below check
    if (file.endsWith("string_escapes.rue")) {
      continue;
    }

    test(file, async () => {
      const source = fs.readFileSync(path.join(fixtures, file), "utf8");
      const spans = await highlight(source);
      const tokens = lex(source);
      const problems = tokens.flatMap((token, index) => {
        const covered = spans.filter(
          (span) => span.start < token.end && span.end > token.start
        );
        const found = problem(source, tokens, index, covered);
        const line = source.slice(0, token.start).split("\n").length;
        return found ? [`${file}:${line}: \`${token.text}\` ${found}`] : [];
      });

      assert.deepStrictEqual(problems, []);
    });
  }
});

/** Checks the last scope of each of the texts, which are found in the source in order. */
async function check(source: string, expected: [string, string][]) {
  const spans = await highlight(source);
  let offset = 0;

  const actual = expected.map(([text]) => {
    const start = source.indexOf(text, offset);
    assert.notStrictEqual(start, -1, `\`${text}\` isn't in the source`);
    offset = start + text.length;

    const scopes = new Set(
      spans
        .filter((span) => span.start < offset && span.end > start)
        .map((span) => span.scopes.at(-1))
    );
    return [text, [...scopes].join(" & ")];
  });

  assert.deepStrictEqual(actual, expected);
}

const angle = "punctuation.brackets.angle.rue";
const compare = "keyword.operator.comparison.rue";
const bitwise = "keyword.operator.bitwise.rue";
const control = "keyword.control.rue";
const variable = "variable.other.rue";
const modifier = "storage.modifier.rue";
const func = "entity.name.function.rue";
const escape = "constant.character.escape.rue";
const invalid = "invalid.illegal.escape.rue";
const line = "comment.line.double-slash.rue";
const documentation = "comment.line.documentation.rue";
const block = "comment.block.rue";

suite("Grammar", () => {
  test("every operator", () =>
    check(
      "a + b - c * d / e % f == g != h < i > j <= k >= l && !m || ~n & o | p ^ q << r >> s >>> t.u = v[1..2]; ...w -> x => y",
      [
        ["+", "keyword.operator.math.rue"],
        ["-", "keyword.operator.math.rue"],
        ["*", "keyword.operator.math.rue"],
        ["/", "keyword.operator.math.rue"],
        ["%", "keyword.operator.math.rue"],
        ["==", compare],
        ["!=", compare],
        ["<", compare],
        [">", compare],
        ["<=", compare],
        [">=", compare],
        ["&&", "keyword.operator.logical.rue"],
        ["!", "keyword.operator.logical.rue"],
        ["||", "keyword.operator.logical.rue"],
        ["~", bitwise],
        ["&", bitwise],
        ["|", bitwise],
        ["^", bitwise],
        ["<<", bitwise],
        [">>", bitwise],
        [">>>", bitwise],
        [".", "keyword.operator.access.dot.rue"],
        ["=", "keyword.operator.assignment.equal.rue"],
        ["..", "keyword.operator.range.rue"],
        ["...", "keyword.operator.ellipsis.rue"],
        ["->", "keyword.operator.arrow.skinny.rue"],
        ["=>", "keyword.operator.arrow.fat.rue"],
      ]
    ));

  test("operators without whitespace, or at the ends of lines", () =>
    check("a<b; MAX<3; a>>b; x\n    > y; x <\n    y; (a) < (b); a < -1", [
      ["<", compare],
      ["<", compare],
      [">>", bitwise],
      [">", compare],
      ["<", compare],
      ["<", compare],
      ["<", compare],
    ]));

  test("generics", () =>
    check(
      "fn wrap<T>(a: List<List<T>>) -> Map<(A, fn(a: A) -> B), [C]> { cast::<List<Int>>(a) > fn<U>(u: U) => u }",
      [
        ["wrap", func],
        ["<", angle],
        [">", angle],
        ["<", angle],
        ["<", angle],
        [">", angle],
        [">", angle],
        ["->", "keyword.operator.arrow.skinny.rue"],
        ["<", angle],
        ["->", "keyword.operator.arrow.skinny.rue"],
        [">", angle],
        ["cast", func],
        ["<", angle],
        ["<", angle],
        [">", angle],
        [">", angle],
        [">", compare],
        ["<", angle],
        [">", angle],
      ]
    ));

  test("generic arguments of types in capital letters", () =>
    check("let a: ABC<Int> = MAX<3 && b > c; f(MAX<a); fn g() -> ABC<A> {}", [
      ["ABC", "entity.name.type.rue"],
      ["<", angle],
      [">", angle],
      ["<", compare],
      [">", compare],
      ["<", compare],
      ["<", angle],
      [">", angle],
    ]));

  for (const rest of [
    "> && y {",
    "> + 1",
    "> - 1",
    '> from "x";',
    "> // comment",
    "\n    Int,\n>;",
  ]) {
    test(`\`ABC<Int${rest}\``, () => {
      const type = rest.startsWith("\n") ? "ABC<" : "ABC<Int";
      return check(`x is ${type}${rest}`, [
        ["<", angle],
        [">", angle],
      ]);
    });
  }

  test("generic arguments of types in expressions", () =>
    check("shapes::Pair::<Int> { x: List::<Int> {}, y: pair::<Int> }", [
      ["Pair", "entity.name.type.rue"],
      ["<", angle],
      ["List", "entity.name.type.primitive.rue"],
      ["pair", func],
    ]));

  test("generics on several lines, before an `=`", () =>
    check("let x: List<\n    Int,\n>= a > b;", [
      ["<", angle],
      [">", angle],
      ["=", "keyword.operator.assignment.equal.rue"],
      [">", compare],
    ]));

  test("generics that aren't closed yet don't reach the code after them", () =>
    check("fn f(a: List<) -> Int { a > b }\nlet x: List<; a > b", [
      ["<", angle],
      [">", "keyword.operator.arrow.skinny.rue"],
      [">", compare],
      ["<", angle],
      [">", compare],
    ]));

  test("`tree` is only a keyword before `struct` or `enum`", () =>
    check(
      "tree struct tree {} export tree enum E {} let tree = tree(tree.tree);",
      [
        ["tree", modifier],
        ["tree", "entity.name.type.struct.rue"],
        ["tree", modifier],
        ["tree", variable],
        ["tree", func],
        ["tree", variable],
        ["tree", variable],
      ]
    ));

  test("`in` and `fold` are only keywords in the header of a `for`", () =>
    check(
      "in; fold; for { x }, rest in f((a, b), P { x: 1 }), y in ys if x > 0 fold sum = 0 { in + fold }",
      [
        ["in", variable],
        ["fold", variable],
        ["for", control],
        ["in", control],
        ["in", control],
        ["if", control],
        ["fold", control],
        ["in", variable],
        ["fold", variable],
      ]
    ));

  test("comments", () =>
    check(
      "/// a\n//// b\n// c\n/**/ x /* d /* e */ f */ y /* g\n h */ z",
      [
        ["/// a", documentation],
        ["//// b", line],
        ["// c", line],
        ["/**/", block],
        ["x", variable],
        ["/* d /* e */ f */", block],
        ["y", variable],
        ["/* g\n h */", block],
        ["z", variable],
      ]
    ));

  test("literals", () =>
    check("0xFf_0 0b10_1 0o7_1 1_000 nil true false \"a'b\" 'a\"b'", [
      ["0xFf_0", "constant.numeric.decimal.rue"],
      ["0b10_1", "constant.numeric.decimal.rue"],
      ["0o7_1", "constant.numeric.decimal.rue"],
      ["1_000", "constant.numeric.decimal.rue"],
      ["nil", "constant.language.null.rue"],
      ["true", "constant.language.bool.rue"],
      ["false", "constant.language.bool.rue"],
      ["\"a'b\"", "string.quoted.double.rue"],
      ["'a\"b'", "string.quoted.single.rue"],
    ]));

  test("escapes", () =>
    check(
      String.raw`"\n \x41 \u{1F_600} \" \q \x80 \u{}" '\'' ` + '"a\\\nb" c',
      [
        ["\\n", escape],
        ["\\x41", escape],
        ["\\u{1F_600}", escape],
        ['\\"', escape],
        ["\\q", invalid],
        ["\\x", invalid],
        ["\\u", invalid],
        ["\\'", escape],
        ["\\", escape],
        ["b", "string.quoted.double.rue"],
        ["c", variable],
      ]
    ));

  test("attributes", () =>
    check("#![allow(a)] #[test_only] # [deny(b)] !c", [
      ["#", "punctuation.definition.attribute.rue"],
      ["!", "punctuation.definition.attribute.inner.rue"],
      ["allow", "entity.name.function.attribute.rue"],
      ["test_only", "entity.name.function.attribute.rue"],
      ["#", "punctuation.definition.attribute.rue"],
      ["deny", "entity.name.function.attribute.rue"],
      ["b", variable],
      ["!", "keyword.operator.logical.rue"],
    ]));
});
